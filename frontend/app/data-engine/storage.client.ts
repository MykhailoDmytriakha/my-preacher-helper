'use client';

import { watchedStore } from '@/utils/deviceStorage';
import { createStorageTransaction, type StorageRead, type StorageTransaction } from '@/utils/storageTransaction';

import { initializeCollectionCommitIndex } from './collectionCommitIndex';
import { initializeMembershipScopeIndex } from './membershipStageKey';

export type { StorageRead, StorageTransaction } from '@/utils/storageTransaction';

export const engineOwnerRange = (kind: string, owner: string, ...path: string[]): IDBKeyRange => {
  const prefix = [kind, owner, ...path];
  return IDBKeyRange.bound(prefix, [...prefix, []]);
};

/** Shared transactions make checkpoint/recovery references atomic with request retention. */
export function createEngineStorageTransaction(): StorageTransaction {
  let database: ReturnType<typeof watchedStore> | undefined;
  return createStorageTransaction(() => database ??= watchedStore('preacher-data-engine-state-v1', 'records', 'engine-state', store => {
    initializeCollectionCommitIndex(store);
    initializeMembershipScopeIndex(store);
  }));
}

/** The values and primary keys are read in the same native transaction. */
export function readIndexEntries<Row>(index: IDBIndex, range: IDBKeyRange, read: StorageRead,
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
