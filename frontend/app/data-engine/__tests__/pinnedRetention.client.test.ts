import { acknowledge, record, request, seedRequest } from '@test-utils/checkpointFixtures';

import { checkpointKey } from '../checkpointKeys';
import { collectCommitRows, commitGenerationKey, commitRowKey } from '../retention.client';
import { createEngineStorageTransaction } from '../storage.client';
import { installStorageHarness } from './storageHarness';

jest.mock('idb-keyval', () => ({ createStore: jest.fn() }));

// BUG-20261219-long-note-queue-slow-after-reconnect. The closed page can still hold
// the whole note while the reopened page works its way through the replies.
function restoredNote(size = 48) {
  const storage = installStorageHarness();
  const saves = Array.from({ length: size }, (_, i) => acknowledge(request('edit-' + i, 'original', i + 1)));
  for (const save of saves) seedRequest(storage, save);
  const closed = checkpointKey('owner', 'original');
  storage.rows.set(JSON.stringify(closed), record('last words', 'original', saves));
  storage.rows.set(JSON.stringify(checkpointKey('owner', 'reopened')), record('last words', 'reopened', saves.slice(8)));
  const transaction = createEngineStorageTransaction();
  let payloads = 0;
  storage.onFullRead = (kind, mode, count) => { if (kind === 'request' && mode === 'readwrite') payloads += count; };
  storage.onGet = (key, keyOnly) => { if (!keyOnly && Array.isArray(key) && key[0] === 'request') payloads++; };
  const sweep = () => transaction<void>('readwrite', (store, read, done) => {
    collectCommitRows(store, read, 'owner', () => done(undefined));
  });
  const retained = () => saves.filter(save => storage.rows.has(JSON.stringify(commitRowKey(save))));
  return { storage, saves, closed, sweep, retained, reads: () => payloads };
}

it.each([24, 96])('does not read %i pinned note payloads and sees a release by another tab on the next sweep', async size => {
  const { storage, saves, closed, sweep, retained, reads } = restoredNote(size);
  const foreign = { ...saves[0], owner: 'other' };
  seedRequest(storage, foreign);
  await sweep();
  expect(retained()).toEqual(saves);
  expect(reads()).toBe(0);

  await createEngineStorageTransaction()<void>('readwrite', (store, _read, done) => {
    store.delete(closed);
    done(undefined);
  });
  await sweep();
  expect(retained()).toEqual(saves.slice(8));
  expect(storage.rows.get(JSON.stringify(commitGenerationKey(saves[0])))).toEqual({ through: 8 });
  expect(storage.rows.has(JSON.stringify(commitRowKey(foreign)))).toBe(true);
});

it.each(['missing', 'duplicate', 'foreign', 'dangling'])('checks the actual rows for a %s identity target', async fault => {
  const { storage, saves, sweep, retained, reads } = restoredNote();
  const first = saves[0];
  const identity = JSON.stringify(['identity', first.owner, first.id]);
  if (fault === 'missing') storage.rows.delete(identity);
  if (fault === 'duplicate') storage.rows.set(identity, commitRowKey(saves[1]));
  if (fault === 'foreign') storage.rows.set(identity, commitRowKey({ ...first, owner: 'other' }));
  if (fault === 'dangling') storage.rows.set(identity, commitRowKey({ ...first, editGeneration: saves.length + 1 }));
  await sweep();
  expect(reads()).toBe(saves.length);
  expect(retained()).toEqual(saves);
});

it.each(['request', 'ordered-delete-request'])('collects an unindexed %s outside the pinned note', async kind => {
  const { storage, saves, sweep, retained } = restoredNote();
  const legacy = acknowledge({ ...request('released', 'other-editor'), ...(kind === 'request' ? {} : { deleteAfter: [] }) });
  const key = JSON.stringify(commitRowKey(legacy));
  storage.rows.set(key, legacy);
  await sweep();
  expect(storage.rows.has(key)).toBe(false);
  expect(storage.rows.get(JSON.stringify(commitGenerationKey(legacy)))).toEqual({ through: 1 });
  expect(retained()).toEqual(saves);
});

it('collects a released answer even when the new checkpoint has just as many references', async () => {
  const { storage, saves, closed, sweep, retained } = restoredNote();
  const replacement = request('other-journal', 'original', saves.length + 1);
  storage.rows.set(JSON.stringify(closed), record('last words', 'original', [...saves.slice(1), replacement]));
  await sweep();
  expect(retained()).toEqual(saves.slice(1));
  expect(storage.rows.get(JSON.stringify(commitGenerationKey(saves[0])))).toEqual({ through: 1 });
});
