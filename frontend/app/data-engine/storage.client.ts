'use client';

import { watchedStore } from '@/utils/deviceStorage';
import { createStorageTransaction, type CancellableStorageTransaction, type StorageRead } from '@/utils/storageTransaction';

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
  return createStorageTransaction(() => database ??= watchedStore('preacher-data-engine-state-v1', 'records', 'engine-state', store => {
    initializeCollectionCommitIndex(store);
    initializeAcceptedProjectionIndexes(store);
    initializeMembershipScopeIndex(store);
  }));
}

/** The values and primary keys are read in the same native transaction. */
export function readIndexEntries<Row>(index: Pick<IDBIndex, 'getAllKeys' | 'getAll'>, range: IDBKeyRange | undefined, read: StorageRead,
  done: (entries: Array<[IDBValidKey, Row]>) => void, limit?: number): void {
  let keys: IDBValidKey[] | undefined, rows: Row[] | undefined;
  const finish = () => {
    if (!keys || !rows) return;
    const values = rows;
    if (keys.length !== values.length) throw new Error('Indexed records do not match their keys');
    done(keys.map((key, position) => [key, values[position]]));
  };
  read(index.getAllKeys(range, limit), result => { keys = result; finish(); });
  read(index.getAll(range, limit), result => { rows = result; finish(); });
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
  const changed = () => Object.assign(new Error('Saved request reference changed'), { code: 'commit-reference-changed' });
  const checked = () => { if (!--remaining) proceed(); };
  for (const id of references) {
    read(store.get(['identity', owner, id]), (key: IDBValidKey | undefined) => {
      if (!key) throw changed();
      // A new Save must never continue a cancelled predecessor. Every other reference only
      // needs its row to exist in this transaction, without copying the whole document.
      if (id === activePredecessor) {
        read(store.get(key), (value: { state?: string } | undefined) => {
          if (!value || value.state === 'cancelled') throw changed();
          checked();
        });
      } else {
        read(store.getKey(key), found => {
          if (found === undefined) throw changed();
          checked();
        });
      }
    });
  }
}
