import { createStore } from 'idb-keyval';

import type { OrdinaryEditorLeases } from '../ordinaryEditorLeases.client';

const clone = <T,>(value: T): T => value === undefined ? value : JSON.parse(JSON.stringify(value)) as T;

/** Transactional fake: native commit and the application's completion callback are separate boundaries. */
export function installStorageHarness(indexes: Record<string, (value: unknown) => unknown> = {}) {
  const freshCounts = () => ({ transactions: 0, enumerations: 0, rows: 0, gets: 0, puts: 0, deletes: 0 });
  const completionCallbacks: Array<() => void> = [];
  const harness = { counts: freshCounts(), resetCounts: () => { harness.counts = freshCounts(); }, rows: new Map<string, unknown>(), holdCommit: false, finishCommit: undefined as (() => void) | undefined,
    readFailure: false, writeFailure: false,
    onGet: undefined as ((key: unknown, keyOnly: boolean) => void) | undefined,
    onKeyBatch: undefined as ((keys: readonly unknown[]) => void) | undefined,
    onEnumeration: undefined as ((keys: boolean, count: number, wholeStore: boolean) => void) | undefined,
    writeFailureFor: undefined as ((key: unknown, value: unknown) => boolean) | undefined,
    onFullRead: undefined as ((kind: unknown, mode: IDBTransactionMode, count: number) => void) | undefined,
    holdCompletionAfterCommit: undefined as ((rows: ReadonlyMap<string, unknown>, mode: IDBTransactionMode) => boolean) | undefined,
    finishCompletion: () => { completionCallbacks.shift()?.(); } };
  Object.defineProperty(globalThis, 'IDBKeyRange', { configurable: true, value: { bound: (lower: unknown, upper: unknown, lowerOpen = false, upperOpen = false) => ({ lower, upper, lowerOpen, upperOpen }) } });
  let queue: Promise<unknown> = Promise.resolve();
  const useStore: ReturnType<typeof createStore> = (mode, action) => {
    const beginning = queue.catch(() => undefined).then(() => {
      harness.counts.transactions += 1;
      const draft = new Map(harness.rows); let pending = 0, aborted = false, completed = false;
      let releaseNative!: () => void;
      const finished = new Promise<void>(resolve => { releaseNative = resolve; });
      const tx = Object.assign(new EventTarget(), { oncomplete: null as (() => void) | null, onabort: null as (() => void) | null,
        onerror: null, error: null, abort: () => {
          aborted = true; releaseNative(); tx.onabort?.(); tx.dispatchEvent(new Event('abort'));
        } });
      const complete = () => {
        if (aborted || completed || pending) return;
        completed = true;
        if (mode === 'readwrite') harness.rows = draft;
        // A completed IndexedDB transaction releases its locks even if page JavaScript stops here.
        releaseNative();
        if (harness.holdCompletionAfterCommit?.(harness.rows, mode)) completionCallbacks.push(() => tx.oncomplete?.());
        else tx.oncomplete?.();
      };
      const read = (value: unknown) => {
        pending += 1;
        const request = { result: undefined as unknown, error: new Error('read failed'), onsuccess: null as (() => void) | null, onerror: null as (() => void) | null };
        void Promise.resolve().then(() => {
          if (aborted) return;
          if (harness.readFailure) request.onerror?.(); else { request.result = clone(value); request.onsuccess?.(); }
          pending -= 1;
          if (harness.holdCommit) harness.finishCommit = complete; else void Promise.resolve().then(complete);
        });
        return request;
      };
      type KeyRange = { lower: unknown[] | string; upper: unknown[] | string; lowerOpen?: boolean; upperOpen?: boolean };
      const inRange = (range?: KeyRange) => [...draft].sort(([a], [b]) => {
        const left: unknown = JSON.parse(a), right: unknown = JSON.parse(b);
        // JS string comparison uses UTF-16 code units, as IndexedDB string keys do.
        if (typeof left === 'string' && typeof right === 'string') return left < right ? -1 : left > right ? 1 : 0;
        // Keep numbers before strings and arrays after them, including mixed-key fixtures.
        const rank = (value: unknown) => typeof value === 'number' ? 0 : typeof value === 'string' ? 1 : 2;
        // Preserve the existing array-key fake used by the engine's other stores.
        return rank(left) - rank(right);
      }).filter(([key]) => {
        if (!range) return true;
        const { lower, upper } = range;
        const parsed = JSON.parse(key);
        if (typeof lower === 'string' && typeof upper === 'string') {
          return typeof parsed === 'string' && (range.lowerOpen ? parsed > lower : parsed >= lower)
            && (range.upperOpen ? parsed < upper : parsed <= upper);
        }
        if (typeof lower === 'string' || typeof upper === 'string') throw new Error('Mixed range bounds');
        const first = lower.at(-1), last = upper.at(-1);
        if (lower.length === upper.length && typeof first === 'string' && typeof last === 'string' && first !== last) {
          const value = parsed[lower.length - 1];
          return lower.slice(0, -1).every((part, index) => parsed[index] === part)
            && typeof value === 'string' && value >= first && value <= last;
        }
        return lower.every((part, index) => parsed[index] === part);
      });
      const store = {
        transaction: tx,
        indexNames: { contains: (name: string) => Object.hasOwn(indexes, name) },
        index: (name: string) => {
          const entries = (range: KeyRange) => inRange().filter(([, value]) =>
            JSON.stringify(indexes[name](value)) === JSON.stringify(range.lower)
            && JSON.stringify(range.lower) === JSON.stringify(range.upper));
          const scan = (range: KeyRange, keys: boolean) => {
            const rows = entries(range).map(([key, value]) => keys ? JSON.parse(key) : value);
            harness.counts.enumerations += 1; harness.counts.rows += rows.length;
            harness.onEnumeration?.(keys, rows.length, false);
            return read(rows);
          };
          return { getAll: (range: KeyRange) => scan(range, false), getAllKeys: (range: KeyRange) => scan(range, true) };
        },
        get: (key: unknown) => { harness.counts.gets += 1; harness.onGet?.(key, false); return read(draft.get(JSON.stringify(key))); },
        getKey: (key: unknown) => { harness.counts.gets += 1; harness.onGet?.(key, true); return read(draft.has(JSON.stringify(key)) ? key : undefined); },
        put: (value: unknown, key: unknown) => {
          harness.counts.puts += 1;
          if (harness.writeFailure || harness.writeFailureFor?.(key, value)) throw new Error('disk full');
          draft.set(JSON.stringify(key), clone(value));
        },
        delete: (key: unknown) => {
          harness.counts.deletes += 1;
          if (harness.writeFailureFor?.(key, undefined)) throw new Error('disk full');
          draft.delete(JSON.stringify(key));
        },
        getAll: (range?: KeyRange, limit?: number) => {
          const rows = inRange(range).slice(0, limit).map(([, value]) => value);
          harness.counts.enumerations += 1; harness.counts.rows += rows.length;
          harness.onFullRead?.(range?.lower[0], mode, rows.length);
          harness.onEnumeration?.(false, rows.length, !range);
          return read(rows);
        },
        getAllKeys: (range?: KeyRange, limit?: number) => {
          const keys = inRange(range).slice(0, limit).map(([key]) => JSON.parse(key));
          harness.onKeyBatch?.(keys);
          harness.counts.enumerations += 1; harness.counts.rows += keys.length;
          harness.onEnumeration?.(true, keys.length, !range);
          return read(keys);
        },
      } as unknown as IDBObjectStore;
      const result = action(store);
      void Promise.resolve().then(() => { if (harness.holdCommit) harness.finishCommit = complete; else complete(); });
      return { result, finished };
    });
    queue = beginning.then(({ finished }) => finished);
    return beginning.then(({ result }) => result);
  };
  jest.mocked(createStore).mockReturnValue(useStore);
  return harness;
}

export function createTestEditorLeases(): OrdinaryEditorLeases {
  const held = new Set<string>();
  let next = 0;
  return {
    async acquire() {
      const id = 'test-writer-lock-' + ++next;
      held.add(id);
      return { id, release: async () => { held.delete(id); } };
    },
    async runIfFree(id, work) {
      if (!held.has(id)) await work();
    },
  };
}
