import { record, request, seedRequest } from '@test-utils/checkpointFixtures';

import { createIndexedDbCheckpoints } from '../checkpoint.client';
import { commitRowKey } from '../retention.client';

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
