'use client';

import { get } from 'idb-keyval';

import { watchedStore } from '@/utils/deviceStorage';
import { TechnicalFailure } from '@/utils/failureCode';
import { createStorageTransaction, type StorageRead } from '@/utils/storageTransaction';
import { updateStoredValue } from '@/utils/storageUpdate';


import { membershipStageChanged } from './membershipStageKey';
import { equalValues } from './protocol';
import { canReplaceSnapshot, storesNewCopy } from './snapshotFreshness';
import { snapshotBelongsToOwner } from './snapshotIdentity';
import { hasStableResourceAddress, isStableResourceReplacement } from './stableResourceReplacement';
import { snapshotSchema } from './transport.client';

import type { CollectionSnapshotStore } from './collections';
import type { ResourceRef, ResourceSnapshot } from './types';

function validate(owner: string, resource: ResourceRef, value: unknown): ResourceSnapshot {
  const snapshot = snapshotSchema.parse(value);
  if (snapshot.resource.collection !== resource.collection || snapshot.resource.id !== resource.id
    || !snapshotBelongsToOwner(owner, snapshot)) {
    throw new Error('Cached snapshot identity mismatch');
  }
  return snapshot;
}

type SnapshotListener = (resource: ResourceRef) => void;
const listeners = new Map<string, Set<SnapshotListener>>();

/** Local accepted-cache changes, shared by document and collection adapters; carries no draft data. */
export function subscribeSnapshotChanges(owner: string, listener: SnapshotListener): () => void {
  let subscriptions = listeners.get(owner);
  if (!subscriptions) listeners.set(owner, subscriptions = new Set());
  subscriptions.add(listener);
  return () => {
    subscriptions.delete(listener);
    if (!subscriptions.size && listeners.get(owner) === subscriptions) listeners.delete(owner);
  };
}

function notifySnapshotChange(owner: string, resource: ResourceRef): void {
  for (const listener of [...(listeners.get(owner) ?? [])]) {
    try { listener({ ...resource }); } catch { /* Rendering cannot fail an accepted cache write. */ }
  }
}

function readCollectionRows(store: IDBObjectStore, read: StorageRead, owner: string, collection: string,
  done: (snapshots: ResourceSnapshot[]) => void): void {
  // The bound ends just before the next code unit after the canonical key prefix.
  const prefix = JSON.stringify([owner, collection]).slice(0, -1) + ',';
  const range = IDBKeyRange.bound(prefix, prefix.slice(0, -1) + '-', false, true);
  let keys: IDBValidKey[] | undefined, values: unknown[] | undefined;
  const pair = () => {
    if (!keys || !values) return;
    if (keys.length !== values.length) throw new TechnicalFailure('Snapshot storage returned mismatched keys and values');
    const snapshots: ResourceSnapshot[] = [];
    for (const [index, storedKey] of keys.entries()) {
      if (typeof storedKey !== 'string') continue;
      let identity: unknown;
      try { identity = JSON.parse(storedKey); } catch { continue; }
      if (!Array.isArray(identity) || identity.length !== 3 || identity[0] !== owner || identity[1] !== collection
        || typeof identity[2] !== 'string' || JSON.stringify(identity) !== storedKey) continue;
      snapshots.push(validate(owner, { collection, id: identity[2] }, values[index]));
    }
    done(snapshots);
  };
  read(store.getAllKeys(range), result => { keys = result; pair(); });
  read(store.getAll(range), result => { values = result; pair(); });
}

// The native read also delays other snapshot writes. Hold it only for the local choice,
// and release before the browser's storage watchdog could treat the hold as a stall.
const SERIES_CHOICE_STORAGE_MS = 2_000;

/** A shared confirmed cache; editor drafts always live in the separate checkpoint store. */
export function createIndexedDbSnapshots(locks = typeof navigator === 'undefined' ? undefined : navigator.locks): CollectionSnapshotStore {
  const seriesLock = (owner: string) => JSON.stringify(['preacher-data-engine', 'series-snapshots', owner]);
  const write = <T,>(owner: string, includesSeries: boolean, run: () => Promise<T>): Promise<T> =>
    includesSeries && locks ? locks.request(seriesLock(owner), run) : run();
  let store: ReturnType<typeof watchedStore> | undefined;
  const database = () => (store ??= watchedStore('preacher-data-engine-snapshots-v1', 'snapshots', 'engine-snapshots'));
  const key = (owner: string, resource: ResourceRef) => JSON.stringify([owner, resource.collection, resource.id]);
  const transaction = createStorageTransaction(database);

  async function withStoredSeries<T>(owner: string, seriesId: string | null,
    decide: (rows: ResourceSnapshot[], signal: AbortSignal) => Promise<T>): Promise<T | undefined> {
    const page = typeof document === 'undefined' ? undefined : document;
    const view = page?.defaultView;
    if (page?.visibilityState === 'hidden') return undefined;
    const guarded = new AbortController(), records = new AbortController();
    const attempt: { decision?: Promise<T> } = {};
    const deadline = Date.now() + SERIES_CHOICE_STORAGE_MS;
    const interrupt = () => {
      const failure = membershipStageChanged();
      records.abort(failure);
      guarded.abort(failure);
    };
    const visibility = () => { if (page?.visibilityState === 'hidden') interrupt(); };
    page?.addEventListener('visibilitychange', visibility);
    page?.addEventListener('freeze', interrupt);
    view?.addEventListener('pagehide', interrupt);
    const timeout = setTimeout(interrupt, SERIES_CHOICE_STORAGE_MS);
    try {
      try {
        await transaction<void>('readonly', (store, read, done) => {
          const choose = (rows: ResourceSnapshot[]) => {
            if (Date.now() >= deadline) { interrupt(); return; }
            let pending = true;
            attempt.decision = Promise.resolve().then(() => {
              if (records.signal.aborted) throw records.signal.reason;
              return decide(rows, records.signal);
            });
            void attempt.decision.then(() => { pending = false; }, () => { pending = false; });
            // A read transaction blocks old-bundle writes to this same store as well.
            // Keep one key-only request alive until the separate records transaction answers.
            const hold = () => {
              if (!pending) done(undefined);
              else if (Date.now() >= deadline) interrupt();
              else read(store.getKey('series-choice-fence'), hold);
            };
            hold();
          };
          if (seriesId === null) readCollectionRows(store, read, owner, 'series', choose);
          else {
            const resource = { collection: 'series', id: seriesId };
            read(store.get(key(owner, resource)), value => choose(value === undefined ? [] : [validate(owner, resource, value)]));
          }
        }, guarded.signal);
      } catch (error) {
        records.abort(error);
        // The native cancellation may already have committed before the snapshot
        // transaction was interrupted. Its outcome still decides what to show.
        if (!attempt.decision) throw error;
      }
      return await attempt.decision;
    } finally {
      clearTimeout(timeout);
      page?.removeEventListener('visibilitychange', visibility);
      page?.removeEventListener('freeze', interrupt);
      view?.removeEventListener('pagehide', interrupt);
    }
  }

  return {
    subscribe: subscribeSnapshotChanges,
    ...(locks && {
      withSeriesChoiceFence: <T,>(owner: string, seriesId: string | null,
        decide: (rows: ResourceSnapshot[], signal: AbortSignal) => Promise<T>) =>
        locks.request(seriesLock(owner), { ifAvailable: true }, lock => lock ? withStoredSeries(owner, seriesId, decide) : undefined),
    }),
    async read(owner, resource) {
      const value = await get<unknown>(key(owner, resource), database());
      return value === undefined ? undefined : validate(owner, resource, value);
    },
    async readMany(owner, resources) {
      if (!resources.length) return [];
      return transaction<Array<ResourceSnapshot | undefined>>('readonly', (store, read, done) => {
        const rows = new Array<ResourceSnapshot | undefined>(resources.length);
        let remaining = resources.length;
        resources.forEach((resource, index) => {
          read(store.get(key(owner, resource)), value => {
            rows[index] = value === undefined ? undefined : validate(owner, resource, value);
            if (!--remaining) done(rows);
          });
        });
      });
    },
    list: (owner, collection) => transaction<ResourceSnapshot[]>('readonly', (store, read, done) => {
      readCollectionRows(store, read, owner, collection, done);
    }),
    async put(owner, snapshot) {
      const frozen = validate(owner, snapshot.resource, snapshot);
      let changed = false;
      await write(owner, frozen.resource.collection === 'series', () => (
        updateStoredValue<ResourceSnapshot>(key(owner, frozen.resource), current => {
          const stored = current === undefined ? undefined : validate(owner, frozen.resource, current);
          if (!canReplaceSnapshot(stored, frozen)) return stored!;
          changed = !equalValues(stored, frozen);
          return frozen;
        }, database())));
      // Only a completed transaction is evidence. A refused/unchanged candidate wakes nobody.
      if (changed) notifySnapshotChange(owner, frozen.resource);
    },
    async replaceGeneration(owner, expected, snapshot, stillCurrent) {
      const resource = snapshot.resource;
      if (!hasStableResourceAddress(resource)) throw new Error('Invalid snapshot generation replacement');
      const previous = expected && validate(owner, resource, expected);
      const incoming = validate(owner, resource, snapshot);
      const rowKey = key(owner, resource);
      let changed = false;
      const stored = await write(owner, resource.collection === 'series', () => (
        createStorageTransaction(database)<ResourceSnapshot | undefined>('readwrite', (store, read, done) => {
          read(store.get(rowKey), value => {
            const current = value === undefined ? undefined : validate(owner, resource, value);
            changed = stillCurrent() && equalValues(current, previous)
              && (storesNewCopy(current, incoming) || isStableResourceReplacement(current, incoming));
            if (changed) store.put(incoming, rowKey);
            done(changed ? incoming : current);
          });
        })));
      if (changed) notifySnapshotChange(owner, resource);
      return stored;
    },
    async putPage(owner, snapshots) {
      if (!snapshots.length) return [];
      const frozen = snapshots.map(snapshot => validate(owner, snapshot.resource, snapshot));
      const stored = new Array<ResourceSnapshot>(frozen.length);
      const changed: ResourceRef[] = [];
      await write(owner, frozen.some(snapshot => snapshot.resource.collection === 'series'), () => (
        createStorageTransaction(database)('readwrite', (store, read, done) => {
          frozen.forEach((incoming, index) => {
            const resource = incoming.resource;
            const rowKey = key(owner, resource);
            read(store.get(rowKey), value => {
              const current = value === undefined ? undefined : validate(owner, resource, value);
              if (storesNewCopy(current, incoming)) {
                store.put(incoming, rowKey);
                stored[index] = incoming;
                changed.push(resource);
              } else stored[index] = current!;
            });
          });
          done(undefined);
        })));
      changed.forEach(resource => notifySnapshotChange(owner, resource));
      return stored;
    },
  };
}
