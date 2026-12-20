import { request, snapshot } from '@test-utils/checkpointFixtures';

import { NoteProjectionReleases } from '../noteProjectionReleases';

import type { CommitRequest } from '../commits';

function accepted(id: string, generation = 'original', note = 'note'): CommitRequest {
  const baseline = { ...snapshot, resource: { ...snapshot.resource, id: note },
    metadata: { protocol: 1 as const, generation, revision: 1, deleted: false } };
  return { ...request(id), baseline, revision: 3, state: 'acknowledged',
    result: { kind: 'acknowledged', operationId: id, snapshot: baseline } };
}

it('bounds the number of revision checks and flushes the tail even on failed delivery', async () => {
  const groups = new NoteProjectionReleases(), pass = Promise.withResolvers<void>();
  const release = jest.fn(async (_revisions: ReadonlyMap<string, number>) => undefined);
  const jobs = Array.from({ length: 9 }, (_, i) => groups.add('owner', accepted(String(i)), pass.promise, release));
  await jobs[0];
  expect(release).toHaveBeenCalledTimes(1);
  expect([...release.mock.calls[0][0]]).toEqual(Array.from({ length: 8 }, (_, i) => [String(i), 3]));
  pass.reject(new Error('offline'));
  await Promise.all(jobs);
  expect(release.mock.calls[1][0]).toEqual(new Map([['8', 3]]));
});

it('separates editors, documents, generations, repeated ids and later delivery passes', async () => {
  const groups = new NoteProjectionReleases(), pass = Promise.withResolvers<void>(), next = Promise.withResolvers<void>();
  const release = jest.fn(async (_revisions: ReadonlyMap<string, number>) => undefined);
  const rows = [
    { ...accepted('a'), editorId: 'other' }, accepted('b'), accepted('c', 'replacement'),
    accepted('d', 'replacement', 'second'), { ...accepted('d', 'replacement', 'second'), revision: 4 },
  ];
  const jobs = rows.map(row => groups.add('owner', row, pass.promise, release));
  const later = groups.add('owner', accepted('e', 'replacement', 'second'), next.promise, release);
  pass.resolve();
  await Promise.all(jobs);
  expect(release.mock.calls.map(([revisions]) => [...revisions])).toEqual(rows.map(row => [[row.id, row.revision]]));
  next.resolve();
  await later;
  expect(release).toHaveBeenCalledTimes(6);
});

it('reports a failed transaction to every member and permits another attempt', async () => {
  const groups = new NoteProjectionReleases(), pass = Promise.withResolvers<void>();
  const fail = jest.fn(async () => { throw new Error('disk full'); });
  const jobs = ['a', 'b'].map(id => groups.add('owner', accepted(id), pass.promise, fail));
  pass.resolve();
  await Promise.all(jobs.map(job => expect(job).rejects.toThrow('disk full')));
  expect(fail).toHaveBeenCalledTimes(1);
  const retry = jest.fn(async () => undefined);
  await groups.add('owner', accepted('a'), Promise.resolve(), retry);
  expect(retry).toHaveBeenCalledWith(new Map([['a', 3]]));
});

it('leaves transferred work to its own immediate release', async () => {
  const groups = new NoteProjectionReleases(), pass = Promise.withResolvers<void>();
  const release = jest.fn(async () => undefined);
  const pending = groups.add('owner', accepted('ordinary'), pass.promise, release);
  const transferredFrom = { source: { ...snapshot.resource, id: 'old' }, requestIds: ['previous'], value: snapshot.value };
  await groups.add('owner', { ...accepted('moved'), transferredFrom }, pass.promise, release);
  expect(release).toHaveBeenCalledTimes(1);
  expect(release).toHaveBeenCalledWith(new Map([['moved', 3]]));
  pass.resolve();
  await pending;
});
