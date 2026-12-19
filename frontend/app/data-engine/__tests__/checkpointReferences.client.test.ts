import { record, request, seedRequest } from '@test-utils/checkpointFixtures';

import { createIndexedDbCheckpoints } from '../checkpoint.client';
import { commitRowKey } from '../retention.client';

import { installStorageHarness } from './storageHarness';

jest.mock('idb-keyval', () => ({ createStore: jest.fn() }));

const saves = Array.from({ length: 60 }, (_, i) => request('save-' + i, 'editor', i + 1));

function setup(unrelated = 0) {
  const storage = installStorageHarness();
  for (let i = 0; i < unrelated; i++) seedRequest(storage, request('other-' + i, 'another', i + 1));
  saves.forEach(save => seedRequest(storage, save));
  const checkpoints = createIndexedDbCheckpoints();
  return { storage, checkpoints, type: () => checkpoints.put(record('one more letter', 'editor', saves)) };
}

it('checks sixty pending Saves in bounded key batches without reading their document bodies', async () => {
  const { storage, checkpoints, type } = setup();
  const bodies: unknown[] = [];
  storage.onFullRead = kind => { if (kind === 'request') bodies.push(kind); };
  storage.onGet = (key, keyOnly) => {
    if (!keyOnly && Array.isArray(key) && key[0] === 'request') bodies.push(key);
  };
  await type();
  expect(storage.counts.gets + storage.counts.enumerations).toBeLessThanOrEqual(4);
  expect(bodies).toEqual([]);
  const saved = await checkpoints.read('owner', 'editor');
  expect(saved?.checkpoint.draft?.content).toBe('one more letter');
  expect(Object.keys(saved!.checkpoint.pending)).toHaveLength(saves.length);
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
