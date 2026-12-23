import { createIndexedDbCheckpoints } from '../checkpoint.client';
import { createIndexedDbCommitStore } from '../commits.client';
import { createCommitCollectionWindow } from '../retention.client';
import { DataSession } from '../session';
import { installStorageHarness } from './storageHarness';

import type { CommitRequest } from '../commits';
import type { EditorRecord } from '../controller';

jest.mock('idb-keyval', () => ({ createStore: jest.fn() }));

/**
 * BUG-20261213-long-offline-queue-reread-on-every-write. A person without a connection leaves one queued Save per
 * pause in typing. Every write that only advances a Save used to sweep the whole queue; the sweep now runs once for
 * such a burst, and again as soon as something can be collected.
 */
const snapshot = { resource: { collection: 'sermons', id: 'sermon' }, value: { userId: 'owner', title: 'base' }, metadata: null };
const request = (id: string, editorId = 'editor', editGeneration = 1): CommitRequest => ({ id, owner: 'owner', editorId, editGeneration,
  baseline: snapshot, value: { ...snapshot.value, title: id }, predecessor: null, revision: 0, initialized: true, working: snapshot,
  intended: { ...snapshot.value, title: id }, command: null, submitted: null, sequence: 0, state: 'queued', result: null, unfinalized: [] });
const acknowledge = (saved: CommitRequest): CommitRequest => ({ ...saved, state: 'acknowledged',
  result: { kind: 'acknowledged', operationId: saved.id, snapshot: { ...snapshot, value: saved.value } } });
const record = (saved: CommitRequest): EditorRecord => {
  const session = new DataSession(snapshot); session.edit(saved.value); session.registerCommit(saved.id, saved.editGeneration, saved.value);
  return { owner: 'owner', editorId: saved.editorId, checkpoint: session.checkpoint(), prepared: null, unfinalized: [] };
};
const ids = async (commits: ReturnType<typeof createIndexedDbCommitStore>) => (await commits.list('owner')).map(row => row.id);
let storage: ReturnType<typeof installStorageHarness>;
let sweeps: number;
beforeEach(() => {
  jest.clearAllMocks();
  storage = installStorageHarness();
  sweeps = 0;
  storage.onFullRead = (kind, mode) => { if (kind === 'request' && mode === 'readwrite') sweeps++; };
});

it('sweeps a long run of Saves that only advance once, not once per Save', async () => {
  const window = createCommitCollectionWindow();
  const commits = createIndexedDbCommitStore(window.collect);
  const rows: CommitRequest[] = [];
  for (let index = 0; index < 40; index++) rows.push(await commits.create(request('save-' + index, 'editor', index + 1)));
  for (const row of rows) await commits.compareAndSet(row, { ...row, state: 'prepared' });
  expect(sweeps).toBeLessThanOrEqual(1);
  expect(await ids(commits)).toEqual(rows.map(row => row.id));
});

it('reads the whole queue a bounded number of times for the sweeps, whatever its length', async () => {
  const reads = async (length: number) => {
    storage = installStorageHarness();
    const window = createCommitCollectionWindow();
    const commits = createIndexedDbCommitStore(window.collect);
    const rows: CommitRequest[] = [];
    for (let index = 0; index < length; index++) rows.push(await commits.create(request('save-' + index, 'editor', index + 1)));
    let sweptRows = 0;
    storage.onFullRead = (kind, mode, count) => { if (kind === 'request' && mode === 'readwrite') sweptRows += count; };
    for (const row of rows) await commits.compareAndSet(row, { ...row, state: 'prepared' });
    return sweptRows;
  };
  const small = await reads(10), large = await reads(40);
  // One sweep over the queue costs its length; four times the Saves must not cost sixteen times the reads.
  expect(large).toBeLessThanOrEqual(small * 6);
});

it('sweeps again as soon as an answer can be collected, and collects it', async () => {
  const window = createCommitCollectionWindow();
  const commits = createIndexedDbCommitStore(window.collect);
  const first = await commits.create(request('first', 'one'));
  const second = await commits.create(request('second', 'two'));
  await commits.compareAndSet(second, { ...second, state: 'prepared' });
  const before = sweeps;
  await commits.compareAndSet(first, acknowledge(first));
  expect(sweeps).toBe(before + 1);
  await commits.releaseProjection!('owner', [first.id]);
  expect(await ids(commits)).toEqual(['second']);
});

it('finishes the sweep of an interrupted page on the first write of the next one', async () => {
  const interrupted = createCommitCollectionWindow();
  const commits = createIndexedDbCommitStore(interrupted.collect);
  const answered = await commits.create(request('answered', 'one'));
  const later = await commits.create(request('later', 'two'));
  await commits.compareAndSet(answered, acknowledge(answered));
  const abandoned = interrupted.begin('owner');
  await commits.releaseProjection!('owner', [answered.id]);
  expect(await ids(commits)).toEqual(['answered', 'later']);
  // The page is closed here: a new page starts, and its first Save write collects what was left.
  const next = createCommitCollectionWindow();
  const reopened = createIndexedDbCommitStore(next.collect);
  await reopened.compareAndSet(later, { ...later, state: 'prepared' });
  expect(await ids(reopened)).toEqual(['later']);
  await abandoned();
});

it('never removes an answered request that a copy of the document still holds, nor a request waiting for a decision', async () => {
  const window = createCommitCollectionWindow();
  const commits = createIndexedDbCommitStore(window.collect);
  const checkpoints = createIndexedDbCheckpoints(window.collect);
  const held = await commits.create(request('held', 'held-editor'));
  const asked = await commits.create(request('asked', 'asked-editor'));
  const others = [];
  for (let index = 0; index < 5; index++) others.push(await commits.create(request('other-' + index, 'editor-' + index)));
  await checkpoints.create(record(held));
  await commits.compareAndSet(held, acknowledge(held));
  await commits.compareAndSet(asked, { ...asked, state: 'conflict', result: { kind: 'conflict', operationId: asked.id, snapshot, conflicts: [] } });
  for (const row of others) await commits.compareAndSet(row, { ...row, state: 'prepared' });
  const finish = window.begin('owner');
  await commits.releaseProjection!('owner', [held.id]);
  await finish();
  const left = await ids(commits);
  expect(left).toContain('held');
  expect(left).toContain('asked');
  expect(left).toEqual(expect.arrayContaining(others.map(row => row.id)));
});

it('lets two pages of one device write meanwhile without removing each other\'s Saves, in order', async () => {
  const mine = createIndexedDbCommitStore(createCommitCollectionWindow().collect);
  const theirs = createIndexedDbCommitStore(createCommitCollectionWindow().collect);
  const first = await mine.create(request('a-1', 'a', 1));
  const second = await theirs.create(request('b-1', 'b', 1));
  const third = await mine.create(request('a-2', 'a', 2));
  await mine.compareAndSet(first, { ...first, state: 'prepared' });
  await theirs.compareAndSet(second, { ...second, state: 'prepared' });
  await mine.compareAndSet(third, { ...third, state: 'prepared' });
  expect(await ids(mine)).toEqual(await ids(theirs));
  expect(await ids(mine)).toEqual(['a-1', 'b-1', 'a-2']);
});

it('retries an aborted sweep and keeps the waiting Save intact', async () => {
  const window = createCommitCollectionWindow();
  const commits = createIndexedDbCommitStore(window.collect);
  const first = await commits.create(request('first', 'a'));
  const later = await commits.create(request('later', 'b'));
  await commits.compareAndSet(first, acknowledge(first));
  const finish = window.begin('owner');
  await commits.releaseProjection!('owner', [first.id]);
  storage.writeFailureFor = key => Array.isArray(key) && key[0] === 'generation';
  await expect(finish()).rejects.toThrow('disk full');
  expect(await ids(commits)).toEqual(['first', 'later']);
  storage.writeFailureFor = undefined;
  await commits.compareAndSet(later, { ...later, state: 'prepared' });
  expect(await ids(commits)).toEqual(['later']);
});

it('collects an answer when the next Save no longer depends on it', async () => {
  const window = createCommitCollectionWindow();
  const commits = createIndexedDbCommitStore(window.collect);
  const original = await commits.create(request('prior'));
  const later = await commits.create({ ...request('later', 'editor', 2), initialized: false, predecessor: original.id });
  await commits.compareAndSet(original, acknowledge(original));
  await commits.releaseProjection!('owner', [original.id]);
  expect(await ids(commits)).toEqual(['prior', 'later']);
  await commits.compareAndSet(later, { ...later, initialized: true });
  expect(await ids(commits)).toEqual(['later']);
});

it('keeps an unfinalized answer and collects only once its delivery and projection both finish', async () => {
  const window = createCommitCollectionWindow();
  const commits = createIndexedDbCommitStore(window.collect);
  const saved = await commits.create(request('unfinished'));
  const accepted = await commits.compareAndSet(saved, { ...acknowledge(saved), unfinalized: ['local-journal'] });
  await commits.releaseProjection!('owner', [saved.id]);
  await window.begin('owner')();
  expect(await ids(commits)).toEqual([saved.id]);
  await commits.compareAndSet(accepted, { ...accepted, unfinalized: [] });
  expect(await ids(commits)).toEqual([saved.id]);
  await commits.releaseProjection!('owner', [saved.id]);
  expect(await ids(commits)).toEqual([]);
});

it('a deferred checkpoint can release its last request without sweeping in the typing transaction', async () => {
  const window = createCommitCollectionWindow();
  const commits = createIndexedDbCommitStore(window.collect);
  const checkpoints = createIndexedDbCheckpoints(window.collect);
  const first = await commits.create(request('prior'));
  await checkpoints.put(record(first));
  await commits.compareAndSet(first, acknowledge(first));
  await commits.releaseProjection!('owner', [first.id]);
  const priorSweeps = sweeps;
  const editing = new DataSession(snapshot);
  editing.edit({ ...snapshot.value, title: 'more words' });
  await checkpoints.put({ ...record(first), checkpoint: editing.checkpoint() });
  expect(sweeps).toBe(priorSweeps);
  expect(await ids(commits)).toEqual(['prior']);
  await window.begin('owner')();
  expect(await ids(commits)).toEqual([]);
  expect((await checkpoints.read('owner', first.editorId))?.checkpoint.draft?.title).toBe('more words');
});

it('eventually collects what another tab released even if this tab only prepares pending work', async () => {
  const tab = createCommitCollectionWindow();
  const other = createCommitCollectionWindow();
  const current = createIndexedDbCommitStore(tab.collect);
  const previous = createIndexedDbCommitStore(other.collect);
  const waiting = await current.create(request('pending'));
  const saved = await previous.create(request('answered', 'other'));
  await previous.compareAndSet(saved, acknowledge(saved));
  await tab.begin('owner')();
  const interrupted = other.begin('owner');
  await previous.releaseProjection!('owner', [saved.id]);
  expect(await ids(current)).toEqual(['pending', 'answered']);
  const start = sweeps;
  for (let index = 0; index < 128; index++) await tab.begin('owner')();
  expect(sweeps - start).toBe(1);
  expect(await current.list('owner')).toEqual([waiting]);
  await interrupted();
});

it('starts a fresh sweep for a different account', async () => {
  const tab = createCommitCollectionWindow();
  await tab.begin('owner')();
  await tab.begin('second')();
  expect(sweeps).toBe(2);
});

it('checks each held Save by key without reading its body when the checkpoint only needs proof it still exists', async () => {
  const bodies = async (length: number) => {
    storage = installStorageHarness();
    const window = createCommitCollectionWindow();
    const commits = createIndexedDbCommitStore(window.collect);
    const checkpoints = createIndexedDbCheckpoints(window.collect);
    const session = new DataSession(snapshot);
    for (let index = 0; index < length; index++) {
      const value = { ...snapshot.value, title: 'x'.repeat(2000) + index };
      const saved = await commits.create({ ...request('save-' + index, 'editor', index + 1), value, intended: value });
      session.edit(saved.value); session.registerCommit(saved.id, saved.editGeneration, saved.value);
    }
    const copy: EditorRecord = { owner: 'owner', editorId: 'editor', checkpoint: session.checkpoint(), prepared: null, unfinalized: [] };
    await checkpoints.put(copy);
    let read = 0;
    const keys = new Set<string>();
    storage.onGet = (key, keyOnly) => {
      if (!Array.isArray(key) || key[0] !== 'request') return;
      if (keyOnly) keys.add(JSON.stringify(key));
      else read++;
    };
    storage.onKeyBatch = batch => {
      for (const key of batch) if (Array.isArray(key) && key[0] === 'request') keys.add(JSON.stringify(key));
    };
    storage.onFullRead = (kind, _mode, count) => { if (kind === 'request') read += count; };
    await checkpoints.put(copy);
    return { bodies: read, keys: keys.size };
  };
  expect(await bodies(5)).toEqual({ bodies: 0, keys: 5 });
  expect(await bodies(20)).toEqual({ bodies: 0, keys: 20 });
});

it('keeps the existing copy on a failed write and refuses a dangling key even if its identity still exists', async () => {
  const window = createCommitCollectionWindow();
  const commits = createIndexedDbCommitStore(window.collect);
  const checkpoints = createIndexedDbCheckpoints(window.collect);
  const first = await commits.create(request('first'));
  const second = await commits.create(request('second', 'editor', 2));
  const current = record(first);
  await checkpoints.put(current);
  const before = await checkpoints.read('owner', 'editor');
  expect(before?.checkpoint.draft).toEqual(first.value);
  const session = new DataSession(snapshot);
  for (const request of [first, second]) {
    session.edit(request.value);
    session.registerCommit(request.id, request.editGeneration, request.value);
  }
  const next = { ...current, checkpoint: session.checkpoint() };
  storage.writeFailure = true;
  await expect(checkpoints.put(next)).rejects.toThrow('disk full');
  storage.writeFailure = false;
  expect(await checkpoints.read('owner', 'editor')).toEqual(before);
  const key = storage.rows.get(JSON.stringify(['identity', 'owner', second.id]));
  expect(storage.rows.delete(JSON.stringify(key))).toBe(true);
  await expect(checkpoints.put(next)).rejects.toMatchObject({ code: 'commit-reference-changed' });
  expect(await checkpoints.read('owner', 'editor')).toEqual(before);
});
