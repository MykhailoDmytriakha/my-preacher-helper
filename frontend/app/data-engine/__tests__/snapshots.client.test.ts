import { createStore, get, update } from 'idb-keyval';
import { createStorageTransaction } from '@/utils/storageTransaction';
import { createIndexedDbSnapshots, subscribeSnapshotChanges } from '../snapshots.client';
import { installStorageHarness } from './storageHarness';
import type { ResourceSnapshot } from '../types';

jest.mock('idb-keyval', () => ({ createStore: jest.fn(() => 'snapshots'), get: jest.fn(), update: jest.fn() }));
// The watch is proven in deviceStorage.test.ts; here the store contract is what matters.
jest.mock('@/utils/deviceStorage', () => ({ watchedStore: (database: string, store: string) => jest.requireMock('idb-keyval').createStore(database, store) }));
jest.mock('@/services/ownerHttpTransport.client', () => ({ requestOwnerJson: jest.fn() }));
jest.mock('@/utils/queryKeys', () => ({ resolveOwnerUid: jest.fn() }));
const resource = { collection: 'studyNotes', id: 'note' };
const snapshot = (revision: number): ResourceSnapshot => ({ resource, value: { userId: 'owner', content: String(revision) }, metadata: { protocol: 1, generation: 'g', revision, deleted: false } });

const originalKeyRange = Object.getOwnPropertyDescriptor(globalThis, 'IDBKeyRange');
afterEach(() => {
  if (originalKeyRange) Object.defineProperty(globalThis, 'IDBKeyRange', originalKeyRange);
  else Reflect.deleteProperty(globalThis, 'IDBKeyRange');
});

/** Deliver request answers asynchronously, then let the test decide when the transaction ends. */
function installListRead(rows: Array<[IDBValidKey, unknown]>, valuesFirst = false) {
  const request = (result: unknown) => ({ result, onsuccess: null as (() => void) | null, onerror: null });
  const keys = request(rows.map(([key]) => key)), values = request(rows.map(([, value]) => value));
  const transaction = { oncomplete: null as (() => void) | null, onabort: null as (() => void) | null,
    onerror: null, error: null, abort: jest.fn() };
  const getAllKeys = jest.fn(() => keys), getAll = jest.fn(() => values);
  const database = jest.fn((_mode, action) => {
    const result = action({ transaction, getAllKeys, getAll });
    void Promise.resolve().then(() => {
      for (const answer of valuesFirst ? [values, keys] : [keys, values]) answer.onsuccess?.();
    });
    return result;
  });
  jest.mocked(createStore).mockReturnValueOnce(database as ReturnType<typeof createStore>);
  return { transaction, keys, values, getAllKeys, getAll, database };
}

describe('Confirmed snapshot cache', () => {
  beforeEach(() => jest.clearAllMocks());

  it('keeps a second tab from writing series for the same owner during the final choice', async () => {
    const pending = new Map<string, Promise<unknown>>();
    const locks = { request: jest.fn((name: string, options: LockOptions | ((lock: Lock) => Promise<unknown>),
      callback?: (lock: Lock | null) => Promise<unknown> | undefined) => {
      const held = pending.get(name), work = typeof options === 'function' ? options : callback!;
      if (typeof options !== 'function' && options.ifAvailable && held) return Promise.resolve(callback!(null));
      const running = Promise.resolve(held).then(() => work({ name, mode: 'exclusive' }));
      pending.set(name, running);
      return running.finally(() => { if (pending.get(name) === running) pending.delete(name); });
    }) } as unknown as LockManager;
    const originalStore = jest.mocked(createStore).getMockImplementation()!;
    installStorageHarness();
    const first = createIndexedDbSnapshots(locks), second = createIndexedDbSnapshots(locks);
    let release!: () => void, entered!: () => void;
    const holding = new Promise<void>(resolve => { release = resolve; });
    const started = new Promise<void>(resolve => { entered = resolve; });
    const fence = first.withSeriesChoiceFence!('owner', 'series', async () => { entered(); await holding; return true; });
    const makeSeries = (owner: string) => ({ ...snapshot(2), resource: { collection: 'series', id: 'series' },
      value: { userId: owner, title: owner } });
    jest.mocked(update).mockResolvedValueOnce(undefined).mockResolvedValueOnce(undefined);
    await started;
    try {
      const queued = second.put('owner', makeSeries('owner'));
      await second.put('other-owner', makeSeries('other-owner'));
      expect(jest.mocked(update).mock.calls.map(([key]) => key)).toEqual([JSON.stringify(['other-owner', 'series', 'series'])]);
      const duplicate = jest.fn(async () => true);
      await expect(second.withSeriesChoiceFence!('owner', 'series', duplicate)).resolves.toBeUndefined();
      expect(duplicate).not.toHaveBeenCalled();
      release();
      await expect(fence).resolves.toBe(true);
      await queued;
      expect(jest.mocked(update).mock.calls.map(([key]) => key)).toContain(JSON.stringify(['owner', 'series', 'series']));
    } finally {
      release();
      await fence.catch(() => undefined);
      jest.mocked(createStore).mockImplementation(originalStore);
    }
  });

  it('reads requested copies and misses in order in one native transaction', async () => {
    const originalStore = jest.mocked(createStore).getMockImplementation()!;
    const storage = installStorageHarness();
    const from = { ...snapshot(2), resource: { collection: 'series', id: 'from' } };
    const to = { ...snapshot(3), resource: { collection: 'series', id: 'to' } };
    [from, to].forEach(row => storage.rows.set(JSON.stringify(JSON.stringify(['owner', 'series', row.resource.id])), row));
    try {
      const adapter = createIndexedDbSnapshots();
      const miss = { collection: 'series', id: 'missing' };
      expect(await adapter.readMany!('owner', [to.resource, miss, from.resource])).toEqual([to, undefined, from]);
      expect(storage.counts).toMatchObject({ transactions: 1, gets: 3, enumerations: 0 });
    } finally { jest.mocked(createStore).mockImplementation(originalStore); }
  });

  it('observes an earlier native write and defers a legacy write that starts during the decision', async () => {
    const originalStore = jest.mocked(createStore).getMockImplementation()!;
    const storage = installStorageHarness();
    const available = { request: (_: string, _options: LockOptions, enter: (lock: object) => Promise<unknown>) => enter({}) } as unknown as LockManager;
    const snapshots = createIndexedDbSnapshots(available);
    const resource = { collection: 'series', id: 'catalog-series' };
    const byRevision = (revision: number) => ({ ...snapshot(revision), resource, value: { userId: 'owner', title: 'Series' } });
    const key = JSON.stringify(['owner', 'series', resource.id]);
    const legacy = createStorageTransaction(() => createStore('preacher-data-engine-snapshots-v1', 'snapshots'));
    const write = (revision: number) => legacy<void>('readwrite', (store, _read, done) => {
      store.put(byRevision(revision), key);
      done(undefined);
    });
    let reached!: () => void, finish!: () => void;
    const entered = new Promise<void>(resolve => { reached = resolve; });
    const pending = new Promise<void>(resolve => { finish = resolve; });
    try {
      const earlier = write(2);
      const choice = snapshots.withSeriesChoiceFence!('owner', resource.id, async rows => {
        reached();
        await pending;
        return rows;
      });
      try {
        await Promise.all([earlier, entered]);
        const during = write(3);
        await Promise.resolve();
        expect(storage.rows.get(JSON.stringify(key))).toEqual(byRevision(2));
        finish();
        expect(await choice).toEqual([byRevision(2)]);
        await during;
        expect(storage.rows.get(JSON.stringify(key))).toEqual(byRevision(3));
      } finally { finish(); await choice.catch(() => undefined); }
    } finally { jest.mocked(createStore).mockImplementation(originalStore); }
  });

  it.each(['pagehide', 'timeout'] as const)('releases both transactions on %s', async stop => {
    const originalStore = jest.mocked(createStore).getMockImplementation()!;
    const storage = installStorageHarness();
    const locks = { request: (_: string, _options: LockOptions, enter: (lock: object) => Promise<unknown>) => enter({}) } as unknown as LockManager;
    const snapshots = createIndexedDbSnapshots(locks);
    const legacy = createStorageTransaction(() => createStore('preacher-data-engine-snapshots-v1', 'snapshots'));
    let started!: () => void;
    const entered = new Promise<void>(resolve => { started = resolve; });
    const received = jest.fn();
    if (stop === 'timeout') jest.useFakeTimers();
    try {
      const choice = snapshots.withSeriesChoiceFence!('owner', 'series', (_rows, signal) => new Promise<void>((_resolve, reject) => {
        signal.addEventListener('abort', () => { received(); reject(signal.reason); }, { once: true });
        started();
      }));
      await entered;
      const waiting = legacy<void>('readwrite', (store, _read, done) => { store.put('later', 'sample'); done(undefined); });
      if (stop === 'pagehide') window.dispatchEvent(new Event('pagehide'));
      else jest.advanceTimersByTime(2100);
      await expect(choice).rejects.toMatchObject({ code: 'membership-stage-changed' });
      await waiting;
      expect(received).toHaveBeenCalledTimes(1);
      expect(storage.rows.get(JSON.stringify('sample'))).toBe('later');
    } finally {
      jest.useRealTimers();
      jest.mocked(createStore).mockImplementation(originalStore);
    }
  });

  it('compares atomically against another tab and never regresses revisions or tombstones', async () => {
    const store = createIndexedDbSnapshots();
    let modify!: (current?: ResourceSnapshot) => ResourceSnapshot;
    let commit!: () => void;
    jest.mocked(update).mockImplementationOnce((_key, callback) => {
      modify = callback as typeof modify;
      return new Promise(resolve => { commit = resolve; });
    });
    let done = false;
    const writing = store.put('owner', snapshot(2)).then(() => { done = true; });
    expect(done).toBe(false);
    expect(modify()).toEqual(snapshot(2));
    expect(modify(snapshot(3))).toEqual(snapshot(3));
    const deleted = { ...snapshot(3), value: null, metadata: { ...snapshot(3).metadata!, deleted: true } };
    expect(modify(deleted)).toEqual(deleted);
    commit(); await writing; expect(done).toBe(true);
  });

  it('replaces the exact earlier birth atomically and only publishes on completed storage', async () => {
    const originalStore = jest.mocked(createStore).getMockImplementation()!;
    const storage = installStorageHarness();
    const store = createIndexedDbSnapshots();
    const profile = { collection: 'users', id: 'owner' };
    const old = { ...snapshot(9), resource: profile, value: { language: 'en' } };
    const replacement = { ...old, metadata: { ...old.metadata!, generation: 'new', revision: 1 } };
    const raced = { ...old, metadata: { ...old.metadata!, revision: 10 } };
    const key = JSON.stringify(JSON.stringify(['owner', 'users', 'owner']));
    const changed = jest.fn();
    const unsubscribe = subscribeSnapshotChanges('owner', changed);
    try {
      storage.rows.set(key, raced);
      await expect(store.replaceGeneration!('owner', old, replacement, () => true)).resolves.toEqual(raced);
      expect(storage.rows.get(key)).toEqual(raced);
      expect(changed).not.toHaveBeenCalled();
      storage.holdCompletionAfterCommit = (_rows, mode) => mode === 'readwrite';
      const writing = store.replaceGeneration!('owner', raced, replacement, () => true);
      for (let index = 0; index < 30; index++) await Promise.resolve();
      expect(storage.rows.get(key)).toEqual(replacement);
      expect(changed).not.toHaveBeenCalled();
      storage.finishCompletion();
      await expect(writing).resolves.toEqual(replacement);
      expect(changed).toHaveBeenCalledWith(profile);
    } finally {
      jest.mocked(createStore).mockImplementation(originalStore);
      unsubscribe();
    }
  });

  it('uses owner/resource partitions and distinguishes a cache miss from a stored tombstone', async () => {
    const store = createIndexedDbSnapshots();
    jest.mocked(get).mockResolvedValueOnce(undefined);
    expect(await store.read('owner', resource)).toBeUndefined();
    const deleted = { ...snapshot(3), value: null, metadata: { ...snapshot(3).metadata!, deleted: true } };
    jest.mocked(get).mockResolvedValueOnce(deleted);
    expect(await store.read('owner', resource)).toEqual(deleted);
    expect(get).toHaveBeenLastCalledWith('["owner","studyNotes","note"]', 'snapshots');
    expect(createStore).toHaveBeenCalledTimes(1);
  });

  it('rejects mismatched owner/resource metadata and propagates storage failures', async () => {
    const store = createIndexedDbSnapshots();
    await expect(store.put('other', snapshot(1))).rejects.toThrow('identity mismatch');
    await expect(store.put('owner', { resource: { collection: 'users', id: 'other' }, value: {}, metadata: null })).rejects.toThrow('identity mismatch');
    jest.mocked(get).mockResolvedValueOnce({ ...snapshot(1), resource: { ...resource, id: 'wrong' } });
    await expect(store.read('owner', resource)).rejects.toThrow('identity mismatch');
    jest.mocked(update).mockRejectedValueOnce(new Error('quota'));
    await expect(store.put('owner', snapshot(1))).rejects.toThrow('quota');
  });
});

  it('lists only the requested owner collection, retaining tombstones and validating matching rows', async () => {
    const range = { lower: '["owner","studyNotes",', upper: '["owner","studyNotes"-', lowerOpen: false, upperOpen: true };
    Object.defineProperty(globalThis, 'IDBKeyRange', { configurable: true, value: { bound: jest.fn(() => range) } });
    const store = createIndexedDbSnapshots();
    const deleted = { ...snapshot(3), value: null, metadata: { ...snapshot(3).metadata!, deleted: true } };
    const read = installListRead([
      ['["owner","studyNotes","note"]', deleted],
      ['["other","studyNotes","note"]', { invalid: true }],
      ['["owner","sermons","note"]', { invalid: true }],
      ['invalid-json', {}], ['null', {}], ['["owner","studyNotes",42]', {}],
      ['["owner","studyNotes","note","extra"]', {}],
      ['["owner","studyNotes", "note"]', {}], [42, {}],
    ]);
    const listing = store.list('owner', 'studyNotes');
    expect(IDBKeyRange.bound).toHaveBeenCalledWith('["owner","studyNotes",', '["owner","studyNotes"-', false, true);
    expect(read.database).toHaveBeenCalledWith('readonly', expect.any(Function));
    expect(read.getAllKeys).toHaveBeenCalledWith(range);
    expect(read.getAll).toHaveBeenCalledWith(range);
    expect(read.getAllKeys).toHaveBeenCalledTimes(1);
    expect(read.getAll).toHaveBeenCalledTimes(1);
    await Promise.resolve(); read.transaction.oncomplete!();
    expect(await listing).toEqual([deleted]);
    read.values.result = [{ ...snapshot(1), value: { userId: 'other' } }];
    read.keys.result = ['["owner","studyNotes","note"]'];
    const invalid = store.list('owner', 'studyNotes');
    await Promise.resolve(); read.transaction.oncomplete!();
    await expect(invalid).rejects.toThrow('identity mismatch');
  });

  it('checks derived share-link ownerId instead of accepting an unrelated userId', async () => {
    const store = createIndexedDbSnapshots();
    const link = { resource: { collection: 'studyNoteShareLinks', id: 'link' }, value: { ownerId: 'other', userId: 'owner' }, metadata: null };
    await expect(store.put('owner', link)).rejects.toThrow('identity mismatch');
    jest.mocked(get).mockResolvedValueOnce({ ...link, value: { ownerId: 'owner' } });
    expect(await store.read('owner', link.resource)).toMatchObject({ value: { ownerId: 'owner' } });
  });

  it('notifies the matching owner across adapter instances only after a changed snapshot commits', async () => {
    const notify = jest.fn(), other = jest.fn();
    const stop = subscribeSnapshotChanges('owner', notify), stopOther = subscribeSnapshotChanges('other', other);
    try {
      let commit!: () => void;
      jest.mocked(update).mockImplementationOnce((_key, callback) => {
        callback(undefined);
        return new Promise(resolve => { commit = resolve; });
      });
      const write = createIndexedDbSnapshots().put('owner', snapshot(2));
      expect(notify).not.toHaveBeenCalled();
      commit(); await write;
      expect(notify).toHaveBeenCalledTimes(1);
      expect(notify).toHaveBeenCalledWith(resource);
      expect(other).not.toHaveBeenCalled();
      stop();
      jest.mocked(update).mockImplementationOnce(async (_key, callback) => { callback(snapshot(2)); });
      await createIndexedDbSnapshots().put('owner', snapshot(3));
      expect(notify).toHaveBeenCalledTimes(1);
    } finally { stop(); stopOther(); }
  });

  it('does not notify for unchanged, stale, invalid or failed cache writes', async () => {
    const notify = jest.fn(), stop = subscribeSnapshotChanges('owner', notify);
    const store = createIndexedDbSnapshots();
    try {
      jest.mocked(update).mockImplementationOnce(async (_key, callback) => { callback(snapshot(2)); });
      await store.put('owner', snapshot(2));
      jest.mocked(update).mockImplementationOnce(async (_key, callback) => { callback(snapshot(3)); });
      await store.put('owner', snapshot(2));
      await expect(store.put('owner', { ...snapshot(2), value: { userId: 'other' } })).rejects.toThrow('identity mismatch');
      jest.mocked(update).mockImplementationOnce(async (_key, callback) => { callback(undefined); throw new Error('abort'); });
      await expect(store.put('owner', snapshot(2))).rejects.toThrow('abort');
      expect(notify).not.toHaveBeenCalled();
    } finally { stop(); }
  });

  it('isolates notification failures from a completed durable write and later listeners', async () => {
    const notify = jest.fn();
    const stopThrowing = subscribeSnapshotChanges('owner', () => { throw new Error('UI failed'); });
    const stop = subscribeSnapshotChanges('owner', notify);
    try {
      jest.mocked(update).mockImplementationOnce(async (_key, callback) => { callback(undefined); });
      await expect(createIndexedDbSnapshots().put('owner', snapshot(1))).resolves.toBeUndefined();
      expect(notify).toHaveBeenCalledWith(resource);
    } finally { stopThrowing(); stop(); }
  });

  it('keeps a new subscription when an old cleanup is called twice', async () => {
    const stopOld = subscribeSnapshotChanges('owner', jest.fn());
    stopOld();
    const notify = jest.fn(), stopNew = subscribeSnapshotChanges('owner', notify);
    try {
      stopOld();
      jest.mocked(update).mockImplementationOnce(async (_key, callback) => { callback(undefined); });
      await createIndexedDbSnapshots().put('owner', snapshot(1));
      expect(notify).toHaveBeenCalledWith(resource);
    } finally { stopNew(); }
  });

  it.each([false, true])('rejects unequal key/value counts with valuesFirst=%s', async valuesFirst => {
    Object.defineProperty(globalThis, 'IDBKeyRange', { configurable: true, value: { bound: jest.fn(() => ({})) } });
    const read = installListRead([['["owner","studyNotes","note"]', snapshot(1)]], valuesFirst);
    // Either side of an inconsistent pairing must reject rather than publish a partial list.
    if (valuesFirst) read.keys.result = [];
    else read.values.result = [];
    await expect(createIndexedDbSnapshots().list('owner', 'studyNotes')).rejects.toThrow('mismatched keys and values');
    expect(read.transaction.abort).toHaveBeenCalledTimes(1);
  });

  it('waits after both request answers and rejects an abort before completion', async () => {
    Object.defineProperty(globalThis, 'IDBKeyRange', { configurable: true, value: { bound: jest.fn(() => ({})) } });
    const read = installListRead([['["owner","studyNotes","note"]', snapshot(1)]], true);
    let answered = false;
    const listing = createIndexedDbSnapshots().list('owner', 'studyNotes');
    const checked = expect(listing).rejects.toThrow('Data storage aborted');
    void listing.then(() => { answered = true; }, () => undefined);
    await Promise.resolve(); await Promise.resolve();
    expect(answered).toBe(false);
    read.transaction.onabort!();
    await checked;
  });
