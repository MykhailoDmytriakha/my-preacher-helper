import { record, request, seedRequest } from '@test-utils/checkpointFixtures';

import { createIndexedDbCheckpoints } from '../checkpoint.client';
import { studyNoteReturnKey } from '../checkpointStorage.client';
import { packPendingNoteText } from '../pendingNoteText';
import { checkpointCommitReferences, commitProjectionKey, commitRowKey, commitSnapshotKey, createCommitCollectionWindow } from '../retention.client';
import { snapshotSchema } from '../transport.client';

import { installStorageHarness } from './storageHarness';

jest.mock('idb-keyval', () => ({ createStore: jest.fn() }));

// BUG-20261213-long-offline-queue-reread-on-every-write. IndexedDB clones a repeated object
// only once. Inspect the actual input to put, before the harness makes a JSON copy of it.
it('writes a shared note opening once but keeps the deletion, return and their clocks independently readable', async () => {
  const storage = installStorageHarness();
  const words = ['Bread for everyone', 'Bread', 'Bread for everyone', 'Last line'];
  const changes = words.map((content, index) => {
    const save = request('edit-' + index, 'editor', index + 1);
    const value = { ...save.value, content };
    return { ...save, value, intended: value };
  });
  const input = record('still typing', 'editor', changes);
  for (const [i, save] of changes.entries()) {
    seedRequest(storage, save);
    const at = 1_800_000_000_000 + i;
    input.checkpoint.pending[save.id].studyNoteContentAction = {
      before: { exists: true, value: i === 3 ? 'A different opening' : words[i - 1] ?? 'base' },
      after: { exists: true, value: words[i] },
      observedRevision: 1, time: { earliestMs: at, latestMs: at, provisionalOffsetMs: 5 },
      ...(i && { predecessorOperationId: changes[i - 1].id }),
    };
  }
  const expected = JSON.parse(JSON.stringify(input.checkpoint.pending));
  const writes: typeof input[] = [];
  storage.writeFailureFor = (key, value) => {
    if (Array.isArray(key) && key[0] === 'checkpoint') writes.push(value as typeof input);
    return false;
  };
  const store = createIndexedDbCheckpoints();
  await store.put(input);
  expect(input.checkpoint.pending).toEqual(expected);
  expect((await store.read('owner', 'editor'))?.checkpoint.pending).toEqual(expected);
  expect(writes).toHaveLength(1);
  const [first, deleted, restored, other] = changes.map(save => writes[0].checkpoint.pending[save.id].studyNoteContentAction!);
  expect(other.before).toEqual({ exists: true, value: 'A different opening' });
  expect(deleted.before).toBe(first.after);
  expect(restored.before).toBe(deleted.after);
});

const saves = Array.from({ length: 60 }, (_, i) => request('save-' + i, 'editor', i + 1));

function setup(unrelated = 0) {
  const storage = installStorageHarness();
  for (let i = 0; i < unrelated; i++) seedRequest(storage, request('other-' + i, 'another', i + 1));
  saves.forEach(save => seedRequest(storage, save));
  const checkpoints = createIndexedDbCheckpoints();
  return { storage, checkpoints, type: () => checkpoints.put(record('one more letter', 'editor', saves)) };
}

it.each([
  ['editor', saves],
  ['reopened', saves],
  ['halfway', saves.slice(29)],
] as const)('checks pending Saves in bounded key batches without reading their document bodies (%s)', async (editorId, pending) => {
  const { storage, checkpoints } = setup();
  const bodies: unknown[] = [];
  storage.onFullRead = kind => { if (kind === 'request') bodies.push(kind); };
  storage.onGet = (key, keyOnly) => {
    if (!keyOnly && Array.isArray(key) && key[0] === 'request') bodies.push(key);
  };
  await checkpoints.put(record('one more letter', editorId, pending));
  expect(storage.counts.gets + storage.counts.enumerations).toBeLessThanOrEqual(4);
  expect(bodies).toEqual([]);
  const saved = await checkpoints.read('owner', editorId);
  expect(saved?.checkpoint.draft?.content).toBe('one more letter');
  expect(Object.keys(saved!.checkpoint.pending)).toEqual(pending.map(save => save.id));
});

it.each(['editor', 'reopened'])('persists a letter without loading the previous draft when all Saves are retained (%s)', async editorId => {
  const { storage, checkpoints } = setup();
  await checkpoints.put(record('before', editorId, saves));
  const own = JSON.stringify(studyNoteReturnKey('owner', 'note', editorId));
  const other = JSON.stringify(studyNoteReturnKey('owner', 'note', 'other-editor'));
  storage.rows.set(own, true);
  storage.rows.set(other, true);
  const bodies: unknown[] = [];
  storage.onGet = (key, keyOnly) => {
    if (!keyOnly && Array.isArray(key) && key[0] === 'checkpoint') bodies.push(key);
  };
  await checkpoints.put(record('latest words', editorId, saves));
  expect(bodies).toEqual([]);
  expect(storage.rows.has(own)).toBe(false);
  expect(storage.rows.has(other)).toBe(true);
  const saved = await createIndexedDbCheckpoints().read('owner', editorId);
  expect(saved?.checkpoint.draft?.content).toBe('latest words');
  expect(Object.keys(saved!.checkpoint.pending)).toEqual(saves.map(save => save.id));
});

it('persists the letter without loading a previous draft when another note is waiting', async () => {
  const { storage, checkpoints, type } = setup(1);
  await type();
  const reads: unknown[] = [];
  storage.onGet = (key, keyOnly) => {
    if (!keyOnly && Array.isArray(key) && key[0] === 'checkpoint') reads.push(key);
  };
  await checkpoints.put(record('last letter', 'editor', saves));
  expect(reads).toEqual([]);
  expect((await checkpoints.read('owner', 'editor'))?.checkpoint.draft?.content).toBe('last letter');
});

it('does not move a mixed queue scan from typing to the maintenance pass after every pause', async () => {
  const { storage } = setup(1);
  const window = createCommitCollectionWindow();
  const checkpoints = createIndexedDbCheckpoints(window.collect);
  const sizes: number[] = [];
  storage.onFullRead = (kind, _mode, count) => { if (kind === 'request') sizes.push(count); };
  for (let i = 0; i < 6; i++) {
    const finish = window.begin('owner');
    await checkpoints.put(record('latest words ' + i, 'editor', saves));
    await finish();
  }
  expect(sizes).toEqual([61]);
});

it('stores the common text once across many pauses and recovers every exact action including clocks and undo', async () => {
  const { storage, checkpoints } = setup();
  const text = 'Слово 🙌 '.repeat(1600);
  const draft = record(text + '!', 'editor', saves);
  let previous = text;
  for (const [index, { id }] of saves.entries()) {
    const words = index === 31 ? text : text.slice(0, 401) + index + text.slice(401);
    const intent = draft.checkpoint.pending[id];
    intent.value = { ...intent.value, content: words };
    if (index !== 17) intent.studyNoteContentAction = {
      before: { exists: true, value: previous }, after: { exists: true, value: words },
      observedRevision: 1, time: { earliestMs: 1800000000000 + index, latestMs: 1800000000001 + index, provisionalOffsetMs: 5 },
      ...(index > 0 && { predecessorOperationId: saves[index - 1].id }),
    };
    previous = words;
  }
  const expected = JSON.parse(JSON.stringify(draft.checkpoint.pending));
  const linked = { ...draft, recoveryOrigins: [{ id: 'previous-editor', version: 'initial' }] };
  expect(packPendingNoteText(linked)).toBe(linked);
  await checkpoints.put(draft);
  const raw = storage.rows.get(JSON.stringify(['checkpoint', 'owner', 'editor']));
  expect((await createIndexedDbCheckpoints().read('owner', 'editor'))?.checkpoint.pending).toEqual(expected);
  expect(draft.checkpoint.pending).toEqual(expected);
  expect(JSON.stringify(raw).length).toBeLessThan(text.length * 10);
  expect(checkpointCommitReferences(raw)).toEqual(saves.map(save => save.id));
  const disk = raw as typeof draft;
  const packed = disk.checkpoint.pending[saves[1].id].value;
  // The previous reader uses this schema. It must never accept a partial document.
  expect(snapshotSchema.safeParse({ ...draft.checkpoint.confirmed, value: packed }).success).toBe(false);
  expect(disk.checkpoint.draft).toEqual(draft.checkpoint.draft);
  if (!Array.isArray(packed)) throw new Error('Expected a packed change');
  packed[1] = 'wrong-opening';
  await expect(checkpoints.read('owner', 'editor')).rejects.toThrow('Unreadable pending note change');
  expect(checkpointCommitReferences(raw)).toHaveLength(60);
});

it('notices a reference released after another tab adds a Save between letters', async () => {
  const { storage, checkpoints } = setup();
  const released = jest.fn();
  const typing = createIndexedDbCheckpoints(Object.assign(jest.fn(), { released }));
  await typing.put(record('first', 'editor', saves));
  expect(released).not.toHaveBeenCalled();
  const extra = request('other-save', 'editor', saves.length + 1);
  seedRequest(storage, extra);
  await checkpoints.put(record('intervening words', 'editor', [...saves, extra]));
  await typing.put(record('latest words', 'editor', saves));
  expect(released).toHaveBeenCalledWith('owner');
  expect(storage.rows.has(JSON.stringify(commitRowKey(extra)))).toBe(true);
});

it('does not substitute an equal generation in a reopened editor for a missing original Save', async () => {
  const { storage, checkpoints } = setup();
  const original = saves[23];
  storage.rows.delete(JSON.stringify(commitRowKey(original)));
  seedRequest(storage, request('same-generation', 'reopened', original.editGeneration));
  await expect(checkpoints.put(record('one more letter', 'reopened', saves)))
    .rejects.toMatchObject({ code: 'commit-reference-changed' });
});

it.each(['identity', 'request', 'different editor'] as const)('rejects a dangling link in the middle of a batch (%s)', async missing => {
  const { storage, checkpoints, type } = setup();
  await type();
  const saved = saves[23];
  const identity = JSON.stringify(['identity', saved.owner, saved.id]);
  if (missing === 'identity') storage.rows.delete(identity);
  if (missing === 'request') storage.rows.delete(JSON.stringify(commitRowKey(saved)));
  if (missing === 'different editor') storage.rows.set(identity, commitRowKey({ ...saved, editorId: 'gone' }));
  // A key with the same generation in another editor or account is never evidence.
  seedRequest(storage, { ...saved, owner: 'other-owner' });
  seedRequest(storage, { ...saved, editorId: 'other-editor', id: 'other-save' });
  await expect(checkpoints.put(record('must not replace the last draft', 'editor', saves)))
    .rejects.toMatchObject({ code: 'commit-reference-changed' });
  expect((await checkpoints.read('owner', 'editor'))?.checkpoint.draft?.content).toBe('one more letter');
});

it('falls back to the exact identities when a bounded batch cannot cover this editor', async () => {
  const { storage, checkpoints, type } = setup(500);
  await type();
  expect(storage.counts.rows).toBeLessThanOrEqual(6 * saves.length);
  expect((await checkpoints.read('owner', 'editor'))?.checkpoint.draft?.content).toBe('one more letter');
});

// BUG-20261219-long-note-queue-slow-after-reconnect. A closed editor can still refer to
// the answered prefix, so those keys remain in the store as the new editor drains the tail.
it.each([36, 48])('still checks keys in bulk after %i of sixty replies', async answered => {
  const { storage, checkpoints } = setup();
  const pending = saves.slice(answered);
  const completedCommits = saves.slice(0, answered).map(save => save.id);
  const copy = { ...record('latest words', 'reopened', pending), completedCommits };
  await checkpoints.put(copy);
  expect(storage.counts.gets + storage.counts.enumerations).toBeLessThanOrEqual(4);
  expect(storage.counts.rows).toBeLessThanOrEqual(3 * saves.length);
  const stored = await checkpoints.read('owner', 'reopened');
  expect(Object.keys(stored!.checkpoint.pending)).toEqual(pending.map(save => save.id));
  expect(stored?.completedCommits).toEqual(completedCommits);

  // Neither the previous check nor the number of replies vouches for any waiting Save.
  storage.rows.delete(JSON.stringify(commitRowKey(pending.at(-1)!)));
  await expect(checkpoints.put({ ...copy, checkpoint: { ...copy.checkpoint, draft: null } }))
    .rejects.toMatchObject({ code: 'commit-reference-changed' });
  expect((await checkpoints.read('owner', 'reopened'))?.checkpoint.draft?.content).toBe('latest words');
});

it('does not scan unrelated history on the strength of a long list of old receipts', async () => {
  const { storage, checkpoints } = setup(1100);
  const completedCommits = Array.from({ length: 2000 }, (_, i) => 'older-' + i);
  await checkpoints.put({ ...record('latest words', 'reopened', saves.slice(48)), completedCommits });
  expect(storage.counts.rows).toBeLessThanOrEqual(2 * 512);
  expect((await checkpoints.read('owner', 'reopened'))?.checkpoint.draft?.content).toBe('latest words');
});

it('releases only existing answered holds, even if an older tab restores one between writes', async () => {
  const { storage, checkpoints } = setup();
  const completedCommits = saves.slice(0, 48).map(save => save.id);
  const copy = { ...record('last words', 'reopened', saves.slice(48)), completedCommits };
  await checkpoints.put(record('earlier words', 'reopened', saves));
  const hold = (id: string) => JSON.stringify(commitProjectionKey('owner', id));
  const protectedKeys = [
    hold(saves[48].id), JSON.stringify(commitProjectionKey('other', saves[0].id)),
    JSON.stringify(commitSnapshotKey('owner', saves[0].id)),
    JSON.stringify(studyNoteReturnKey('owner', 'note', 'other-editor')),
  ];
  const witness = JSON.stringify(studyNoteReturnKey('owner', 'note', copy.editorId));
  for (const key of [...protectedKeys, witness, hold(saves[0].id)]) storage.rows.set(key, true);
  const removed: string[] = [];
  let previousCopies = 0;
  storage.onGet = (key, keyOnly) => {
    if (!keyOnly && Array.isArray(key) && key[0] === 'checkpoint') previousCopies++;
  };
  storage.writeFailureFor = (key, value) => {
    if (value === undefined && Array.isArray(key) && key[2] === 'projection') removed.push(key[3]);
    return false;
  };
  await checkpoints.put(copy);
  expect(storage.rows.has(hold(saves[0].id))).toBe(false);
  storage.rows.set(hold(saves[0].id), true);
  await checkpoints.put(copy);
  expect(storage.rows.has(hold(saves[0].id))).toBe(false);
  expect({ deletes: removed.length, previousCopies, staleWitness: storage.rows.has(witness) })
    .toEqual({ deletes: 2, previousCopies: 0, staleWitness: false });
  for (const key of protectedKeys) expect(storage.rows.get(key)).toBe(true);
  expect(removed).toEqual([saves[0].id, saves[0].id]);
});

it('still releases a hold beyond the first page without reading the entire account', async () => {
  const { storage, checkpoints } = setup();
  const hold = (id: string) => JSON.stringify(commitProjectionKey('owner', id));
  for (let i = 0; i < 800; i++) storage.rows.set(hold('another-' + i), true);
  storage.rows.set(hold(saves[0].id), true);
  const completedCommits = saves.slice(0, 48).map(save => save.id);
  await checkpoints.put({ ...record('last words', 'reopened', saves.slice(48)), completedCommits });
  expect(storage.rows.has(hold(saves[0].id))).toBe(false);
  expect(storage.rows.has(hold('another-0'))).toBe(true);
  expect(storage.counts.rows).toBeLessThanOrEqual(512 + 3 * saves.length);
});

it('keeps the previous draft and all holds on duplicate creation or a failed release', async () => {
  const { storage, checkpoints } = setup();
  await checkpoints.put(record('unsent words', 'editor', saves));
  const completedCommits = saves.slice(0, 2).map(save => save.id);
  const copy = { ...record('last words', 'editor', saves.slice(2)), completedCommits };
  for (const id of completedCommits) storage.rows.set(JSON.stringify(commitProjectionKey('owner', id)), true);
  const before = new Map(storage.rows);
  await expect(checkpoints.create(copy)).rejects.toThrow('already exists');
  expect(storage.rows).toEqual(before);
  storage.writeFailureFor = (key, value) => value === undefined && Array.isArray(key)
    && key[2] === 'projection' && key[3] === completedCommits[1];
  await expect(checkpoints.put(copy)).rejects.toThrow('disk full');
  expect(storage.rows).toEqual(before);
});
