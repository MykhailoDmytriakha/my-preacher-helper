'use client';

import { answerWithin } from '@/utils/deviceStorage';

import { COLLECTION_COMMIT_INDEX } from './collectionCommitIndex';
import { editorResourceFromIdentity } from './editorIdentity';
import { COMMIT_ROW_KINDS } from './retention.client';
import { engineOwnerRange } from './storage.client';

import type { CommitRequest } from './commits';
import type { StorageRead } from './storage.client';
import type { ResourceRef } from './types';
import type { StorageTransaction } from '@/utils/storageTransaction';

type CollectionsByKey = ReadonlyMap<string, string>;
type CollectionRead = { rows: CommitRequest[]; collections?: CollectionsByKey };

function collectionOf(owner: string, key: IDBValidKey, request: CommitRequest | undefined): string {
  const collection = request?.baseline?.resource?.collection;
  if (!request || request.owner !== owner || !Array.isArray(key) || key.length !== 4 || key[1] !== owner
    || key[2] !== request.editorId || key[3] !== request.editGeneration || typeof collection !== 'string') {
    throw new Error('Stored request identity changed');
  }
  return collection;
}

function readRowsWithKeys(source: Pick<IDBObjectStore, 'getAll' | 'getAllKeys'>, range: IDBKeyRange, read: StorageRead,
  done: (keys: IDBValidKey[], rows: CommitRequest[]) => void): void {
  let keys: IDBValidKey[] | undefined, rows: CommitRequest[] | undefined;
  const finish = () => {
    if (!keys || !rows) return;
    if (keys.length !== rows.length) throw new Error('Stored requests do not match their keys');
    done(keys, rows);
  };
  read(source.getAllKeys(range), result => { keys = result; finish(); });
  read(source.getAll(range), result => { rows = result; finish(); });
}

function readIndexedRows(index: IDBIndex, read: StorageRead, owner: string, collection: string,
  done: (result: CollectionRead) => void): void {
  const scope = [owner, collection];
  readRowsWithKeys(index, IDBKeyRange.bound(scope, scope), read, (keys, rows) => {
    // Index duplicates are returned by primary key. Group the recognized kinds in the same
    // order the unindexed reader used. Other records sharing these fields are not requests.
    const kinds = new Map<string, CommitRequest[]>(COMMIT_ROW_KINDS.map(kind => [kind, []]));
    rows.forEach((request, position) => {
      const key = keys[position];
      if (!Array.isArray(key) || key[1] !== owner || typeof key[0] !== 'string') return;
      const batch = kinds.get(key[0]);
      if (!batch) return;
      if (collectionOf(owner, key, request) !== collection) throw new Error('Stored request identity changed');
      batch.push(request);
    });
    done({ rows: [...kinds.values()].flat() });
  });
}

function resourceFromRequestKey(owner: string, key: IDBValidKey) {
  if (Array.isArray(key) && key.length === 4 && key[1] === owner && typeof key[2] === 'string') {
    return editorResourceFromIdentity(key[2]);
  }
}

/** Preserve the same native kind and key order as a full queue read. */
function readMatchingRows(store: IDBObjectStore, read: StorageRead, owner: string, collection: string, known: CollectionsByKey | undefined,
  done: (result: CollectionRead) => void): void {
  const batches: (CommitRequest | undefined)[][] = [];
  const collections = new Map<string, string>();
  let remaining = COMMIT_ROW_KINDS.length;
  const finish = () => { if (!--remaining) done({ rows: batches.flatMap(batch => batch.filter(row => row !== undefined)), collections }); };
  COMMIT_ROW_KINDS.forEach((kind, index) => {
    const range = engineOwnerRange(kind, owner);
    read(store.getAllKeys(range), keys => {
      const batch: (CommitRequest | undefined)[] = batches[index] = [];
      const scoped = keys.map(key => {
        const encoded = JSON.stringify(key);
        const remembered = known?.get(encoded);
        const resource = remembered === undefined ? resourceFromRequestKey(owner, key) : undefined;
        return { key, encoded, resource, scope: remembered ?? resource?.collection };
      });
      const include = ({ key, encoded, resource }: { key: IDBValidKey; encoded: string; resource?: ResourceRef },
        request: CommitRequest, position: number) => {
        const scope = collectionOf(owner, key, request);
        if (resource && (resource.collection !== scope || resource.id !== request.baseline.resource.id)) {
          throw new Error('Stored request identity changed');
        }
        collections.set(encoded, scope);
        if (scope === collection) batch[position] = request;
      };
      if (!known && scoped.length > 0 && scoped.every(item => item.scope === undefined || item.scope === collection)) {
        // The cold range may all belong to this collection. One bulk request avoids per-row reads.
        read(store.getAll(range), (rows: CommitRequest[]) => {
          if (keys.length !== rows.length) throw new Error('Stored requests do not match their keys');
          scoped.forEach((item, position) => include(item, rows[position], position));
          finish();
        });
        return;
      }
      let reading = 1;
      const finishKind = () => { if (!--reading) finish(); };
      scoped.forEach((item, position) => {
        if (item.scope !== undefined && item.scope !== collection) {
          collections.set(item.encoded, item.scope);
          return;
        }
        reading++;
        read(store.get(item.key), (request: CommitRequest) => {
          include(item, request, position);
          finishKind();
        });
      });
      finishKind();
    });
  });
}

/** Exact request keys remain visible to old writers without a schema change. A capture's baseline
 * cannot change under its key, and collection of that key permanently retires its generation. */
export function createCollectionCommitReads(transaction: StorageTransaction) {
  let previous: { owner: string; collections: CollectionsByKey } | undefined;
  let hasIndex = false;
  const coldReads = new Map<string, Promise<void>>();
  return async (owner: string, collection: string): Promise<CommitRequest[]> => {
    const pending = coldReads.get(owner);
    // A page can miss an old completion even while fresh storage calls already work.
    if (pending && previous?.owner !== owner) {
      const completion = await answerWithin(pending);
      if (!completion.answered && coldReads.get(owner) === pending) coldReads.delete(owner);
    }
    const known = previous?.owner === owner ? previous.collections : undefined;
    let release: (() => void) | undefined;
    const classification = !known && !hasIndex && !coldReads.has(owner)
      ? new Promise<void>(resolve => { release = resolve; })
      : undefined;
    if (classification) coldReads.set(owner, classification);
    const finishClassification = () => {
      if (!release) return;
      if (coldReads.get(owner) === classification) coldReads.delete(owner);
      release();
      release = undefined;
    };
    try {
      const current = await transaction<CollectionRead>('readonly', (store, read, done) => {
        hasIndex = store.indexNames?.contains(COLLECTION_COMMIT_INDEX) === true;
        if (hasIndex) {
          // Indexed reads have independent native ranges. They can proceed without the initial scan.
          finishClassification();
          readIndexedRows(store.index(COLLECTION_COMMIT_INDEX), read, owner, collection, done);
        } else readMatchingRows(store, read, owner, collection, known, done);
      });
      previous = current.collections ? { owner, collections: current.collections } : undefined;
      return current.rows;
    } finally {
      // Other readers reuse only immutable key classifications. Each still rereads its own values.
      finishClassification();
    }
  };
}
