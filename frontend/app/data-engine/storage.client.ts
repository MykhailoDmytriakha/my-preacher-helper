'use client';

import { watchedStore } from '@/utils/deviceStorage';
import { createStorageTransaction, type CancellableStorageTransaction, type StorageAction, type StorageRead } from '@/utils/storageTransaction';

import { initializeAcceptedProjectionIndexes } from './acceptedProjectionIndex';
import { initializeCollectionCommitIndex } from './collectionCommitIndex';
import { initializeMembershipScopeIndex } from './membershipStageKey';

export type { StorageRead, StorageTransaction } from '@/utils/storageTransaction';

export const engineOwnerRange = (kind: string, owner: string, ...path: string[]): IDBKeyRange => {
  const prefix = [kind, owner, ...path];
  return IDBKeyRange.bound(prefix, [...prefix, []]);
};

/** Shared transactions make checkpoint/recovery references atomic with request retention. */
export function createEngineStorageTransaction(): CancellableStorageTransaction {
  let database: ReturnType<typeof watchedStore> | undefined;
  const transaction = createStorageTransaction(() => database ??= watchedStore('preacher-data-engine-state-v1', 'records', 'engine-state', store => {
    initializeCollectionCommitIndex(store);
    initializeAcceptedProjectionIndexes(store);
    initializeMembershipScopeIndex(store);
  }));
  return <T,>(mode: IDBTransactionMode, action: StorageAction<T>, signal?: AbortSignal): Promise<T> => {
    if (!signal) return transaction(mode, action);
    // An unopened database can stay silent. Once its action starts, only the native outcome settles the caller.
    let began = false;
    const native = transaction<T>(mode, (store, read, done) => {
      began = true;
      action(store, read, done);
    }, signal);
    return new Promise((resolve, reject) => {
      const unopened = () => { if (!began) reject(signal.reason); };
      if (signal.aborted) unopened();
      else signal.addEventListener('abort', unopened, { once: true });
      const cleanup = () => signal.removeEventListener('abort', unopened);
      void native.then(value => { cleanup(); resolve(value); }, error => { cleanup(); reject(error); });
    });
  };
}

/** The values and primary keys are read in the same native transaction. */
export function readIndexEntries<Row>(index: Pick<IDBIndex, 'getAllKeys' | 'getAll'>, range: IDBKeyRange, read: StorageRead,
  done: (entries: Array<[IDBValidKey, Row]>) => void): void {
  let keys: IDBValidKey[] | undefined, rows: Row[] | undefined;
  const finish = () => {
    if (!keys || !rows) return;
    const values = rows;
    if (keys.length !== values.length) throw new Error('Indexed records do not match their keys');
    done(keys.map((key, position) => [key, values[position]]));
  };
  read(index.getAllKeys(range), result => { keys = result; finish(); });
  read(index.getAll(range), result => { rows = result; finish(); });
}

/** Choose by primary key before loading payloads. Bulk reads are cheaper when every key can match. */
export function readMatchingStoreEntries<Row>(store: IDBObjectStore, range: IDBKeyRange, read: StorageRead,
  done: (entries: Array<[IDBValidKey, Row]>) => void, matches?: (key: IDBValidKey) => boolean): void {
  if (!matches) { readIndexEntries(store, range, read, done); return; }
  read(store.getAllKeys(range), keys => {
    const selected = keys.filter(matches);
    if (!selected.length) { done([]); return; }
    if (selected.length === keys.length) {
      read(store.getAll(range), (values: Row[]) => {
        if (selected.length !== values.length) throw new Error('Stored records do not match their keys');
        done(selected.map((key, index) => [key, values[index]]));
      });
      return;
    }
    const entries: Array<[IDBValidKey, Row]> = [];
    let remaining = selected.length;
    selected.forEach((key, index) => read(store.get(key), (value: Row) => {
      entries[index] = [key, value];
      if (!--remaining) done(entries);
    }));
  });
}

/** A stale recovery read must retry before it can create a dangling durable reference. */
export function validateCommitReferences(store: IDBObjectStore, read: StorageRead, owner: string, ids: readonly string[], proceed: () => void,
  activePredecessor?: string): void {
  const references = [...new Set(ids)];
  if (!references.length) { proceed(); return; }
  let remaining = references.length;
  for (const id of references) {
    read(store.get(['identity', owner, id]), (key: IDBValidKey | undefined) => {
      if (!key) throw Object.assign(new Error('Saved request reference changed'), { code: 'commit-reference-changed' });
      read(store.get(key), (value: { state?: string } | undefined) => {
        if (!value || (id === activePredecessor && value.state === 'cancelled')) {
          throw Object.assign(new Error('Saved request reference changed'), { code: 'commit-reference-changed' });
        }
        remaining -= 1;
        if (!remaining) proceed();
      });
    });
  }
}
