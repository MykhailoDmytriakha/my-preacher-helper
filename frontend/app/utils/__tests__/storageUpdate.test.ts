import { createStore, type UseStore } from 'idb-keyval';
import { createIndexedDbCollectionCursors } from '@/data-engine/collectionCursors.client';
import { createIndexedDbJournal } from '@/data-engine/journal.client';
import { createIndexedDbSnapshots } from '@/data-engine/snapshots.client';
import { isStorageSilent, resetDeviceStorageForTests, STORAGE_SILENCE_MS, STORAGE_WAKE_GRACE_MS } from '@/utils/deviceStorage';
import { saveRecordingDraftText } from '@/utils/recordingDraftStore';

jest.mock('idb-keyval', () => ({ ...jest.requireActual('idb-keyval'), createStore: jest.fn() }));
jest.mock('@/services/ownerHttpTransport.client', () => ({ requestOwnerJson: jest.fn() }));
jest.mock('@/utils/queryKeys', () => ({ resolveOwnerUid: jest.fn() }));
const rows = new Map<string, unknown>();
let fault: 'abort-read' | 'abort-second-read' | 'abort-write' | 'put-error' | 'get-error' | 'none' | 'hold' = 'none';
const controls: { finish?: () => void; aborted: number; puts: number } = { aborted: 0, puts: 0 };
const address = (db: string, key: IDBValidKey) => JSON.stringify([db, key]);
const flush = async () => { for (let i = 0; i < 30; i += 1) await Promise.resolve(); };

// Model the transaction queue: success handlers may add requests before the one terminal event.
const database = (name: string): UseStore => async (_mode, callback) => {
  const pending = new Map(rows), events = new EventTarget();
  let active = true, requests = 0, reads = 0;
  const assertActive = () => {
    if (!active) throw new DOMException('Transaction has finished', 'InvalidStateError');
  };
  const tx = Object.assign(events, {
    error: null as Error | null, oncomplete: null as (() => void) | null,
    onabort: null as (() => void) | null, onerror: null as (() => void) | null,
    abort() {
      assertActive();
      active = false;
      controls.aborted += 1;
      tx.error = new DOMException('Write cancelled', 'AbortError');
      events.dispatchEvent(new Event('abort'));
      tx.onabort?.();
    },
  });
  const complete = () => {
    if (!active || requests) return;
    active = false;
    rows.clear();
    pending.forEach((value, key) => rows.set(key, value));
    events.dispatchEvent(new Event('complete'));
    tx.oncomplete?.();
  };
  const enqueue = (onRequest: () => void) => {
    assertActive();
    requests += 1;
    void Promise.resolve().then(() => {
      requests -= 1;
      if (!active) return;
      onRequest();
      if (!active || requests) return;
      if (fault === 'hold') controls.finish = complete;
      else void Promise.resolve().then(complete);
    });
  };
  const store = {
    transaction: tx,
    get(key: IDBValidKey) {
      if (fault === 'get-error') throw new DOMException('Store closed', 'InvalidStateError');
      const number = ++reads;
      const request = { result: undefined as unknown, error: null as Error | null,
        onsuccess: null as (() => void) | null, onerror: null as (() => void) | null };
      enqueue(() => {
        if ((fault === 'abort-read' && number === 1) || (fault === 'abort-second-read' && number === 2)) {
          request.error = new DOMException('Read aborted', 'AbortError');
          request.onerror?.();
          if (active) tx.abort();
          return;
        }
        request.result = pending.get(address(name, key));
        request.onsuccess?.call(request);
      });
      return request;
    },
    put(value: unknown, key: IDBValidKey) {
      if (fault === 'put-error') throw new DOMException('Disk full', 'QuotaExceededError');
      controls.puts += 1;
      enqueue(() => {
        pending.set(address(name, key), value);
        if (fault === 'abort-write') tx.abort();
      });
    },
  } as unknown as IDBObjectStore;
  return callback(store);
};
const snapshot = { resource: { collection: 'studyNotes', id: 'note' }, value: { userId: 'owner', content: 'original' },
  metadata: { protocol: 1 as const, generation: 'g', revision: 1, deleted: false } };
const journal = { command: { protocol: 1 as const, operationId: 'op', owner: 'owner', resource: { collection: 'studies', id: 'one' },
  generation: null, dependsOn: [], kind: 'create' as const, value: { text: 'mine' } }, state: 'queued' as const, attempts: 0, createdAt: 1 };
const scenarios = [
  { name: 'confirmed snapshot', write: () => createIndexedDbSnapshots().put('owner', { ...snapshot, metadata: { ...snapshot.metadata, revision: 2 } }) },
  { name: 'collection cursor', write: () => createIndexedDbCollectionCursors().put('owner', 'studyNotes', undefined, { version: 0, initialized: false }) },
  { name: 'command journal', write: () => createIndexedDbJournal().put(journal) },
  { name: 'recording transcript', write: () => saveRecordingDraftText('take', 'owner', 'new words') },
];
beforeEach(() => {
  jest.useFakeTimers(); resetDeviceStorageForTests(); rows.clear(); controls.finish = undefined; controls.aborted = 0; controls.puts = 0;
  fault = 'none'; jest.mocked(createStore).mockImplementation(name => database(name));
  Object.defineProperty(globalThis, 'indexedDB', { configurable: true, value: {} });
  Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'visible' });
  rows.set(address('preacher-data-engine-snapshots-v1', JSON.stringify(['owner', 'studyNotes', 'note'])), snapshot);
  rows.set(address('recording-drafts', 'take'), { id: 'take', ownerId: 'owner', blob: new Blob(['source']), transcript: 'original words' });
});
afterEach(() => { jest.clearAllTimers(); resetDeviceStorageForTests(); jest.useRealTimers(); });

it.each(scenarios)('rejects $name when its first read aborts, preserving the old copy', async ({ write }) => {
  const before = new Map(rows); fault = 'abort-read'; let outcome = 'pending';
  void write().then(() => { outcome = 'resolved'; }, () => { outcome = 'rejected'; }); await flush();
  expect(controls.aborted).toBe(1); expect(outcome).toBe('rejected');
  expect(rows).toEqual(before); expect(controls.puts).toBe(0);
  jest.advanceTimersByTime(STORAGE_SILENCE_MS + STORAGE_WAKE_GRACE_MS + 1); expect(isStorageSilent()).toBe(false);
});
it('still waits for durable completion and protects an actually unfinished write', async () => {
  fault = 'hold'; let outcome = 'pending';
  const saving = scenarios[0].write().then(() => { outcome = 'resolved'; });
  await flush(); expect(controls.puts).toBe(1); expect(outcome).toBe('pending');
  expect(rows.get(address('preacher-data-engine-snapshots-v1', JSON.stringify(['owner', 'studyNotes', 'note'])))).toEqual(snapshot);
  jest.advanceTimersByTime(STORAGE_SILENCE_MS + STORAGE_WAKE_GRACE_MS + 1);
  expect(isStorageSilent()).toBe(true); expect(outcome).toBe('pending');
  controls.finish!(); await saving; expect(outcome).toBe('resolved');
});

it.each(scenarios)('rejects $name after put if the transaction then aborts, without publishing it', async ({ write }) => {
  const before = new Map(rows); fault = 'abort-write'; let failure: unknown;
  const saving = write().catch(error => { failure = error; });
  await flush(); await saving;
  expect(controls.puts).toBe(1); expect(controls.aborted).toBe(1);
  expect(failure).toMatchObject({ name: 'AbortError' }); expect(rows).toEqual(before);
});
it('keeps a protected journal entry intact when its second lookup aborts', async () => {
  const protectedEntry = {
    ...journal,
    command: { protocol: 1 as const, operationId: 'proof', owner: 'owner', resource: { collection: 'hardQuestions', id: 'one' },
      generation: 'question-birth', dependsOn: [], kind: 'update' as const, changes: [],
      hardQuestionFieldActions: { title: { observedRevision: 1, time: null } } },
  };
  const store = createIndexedDbJournal();
  await store.put(protectedEntry);
  const before = new Map(rows); fault = 'abort-second-read'; controls.puts = 0;
  await expect(store.put({ ...protectedEntry, attempts: 1 })).rejects.toMatchObject({ name: 'AbortError' });
  expect(controls.aborted).toBe(1);
  expect(controls.puts).toBe(0);
  expect(rows).toEqual(before);
});

it.each(['put-error', 'get-error'] as const)('propagates an original synchronous %s without claiming completion', async value => {
  const before = new Map(rows); fault = value;
  await expect(scenarios[0].write()).rejects.toMatchObject({ name: value === 'put-error' ? 'QuotaExceededError' : 'InvalidStateError' });
  expect(rows).toEqual(before);
  jest.advanceTimersByTime(STORAGE_SILENCE_MS + STORAGE_WAKE_GRACE_MS + 1); expect(isStorageSilent()).toBe(false);
});
