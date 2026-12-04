'use client';

import { answerWithin } from '@/utils/deviceStorage';

import { COLLECTION_COMMIT_INDEX } from './collectionCommitIndex';
import { editorResourceFromIdentity } from './editorIdentity';
import { COMMIT_ROW_KINDS, readCommitRows } from './retention.client';
import { engineOwnerRange, readIndexEntries } from './storage.client';
import { readDraftActionTimes } from './storedActionTimes';

import type { CommitRequest } from './commits';
import type { StorageRead } from './storage.client';
import type { ResourceRef } from './types';
import type { StorageTransaction } from '@/utils/storageTransaction';

type CollectionsByKey = ReadonlyMap<string, string>;
type CollectionRead = { rows: CommitRequest[]; collections?: CollectionsByKey };

function matchingCollection(owner: string, key: IDBValidKey, request: CommitRequest | undefined): string | undefined {
  const collection = request?.baseline?.resource?.collection;
  if (request?.owner === owner && Array.isArray(key) && key.length === 4 && key[1] === owner
    && key[2] === request.editorId && key[3] === request.editGeneration && typeof collection === 'string') return collection;
}

function collectionOf(owner: string, key: IDBValidKey, request: CommitRequest | undefined): string {
  const collection = matchingCollection(owner, key, request);
  if (collection === undefined) throw new Error('Stored request identity changed');
  return collection;
}

function readIndexedRows(index: IDBIndex, read: StorageRead, owner: string, collection: string,
  done: (result: CollectionRead) => void): void {
  const scope = [owner, collection];
  readIndexEntries<CommitRequest>(index, IDBKeyRange.bound(scope, scope), read, entries => {
    // Index duplicates are returned by primary key. Group the recognized kinds in the same
    // order the unindexed reader used. Other records sharing these fields are not requests.
    const kinds = new Map<string, CommitRequest[]>(COMMIT_ROW_KINDS.map(kind => [kind, []]));
    for (const [key, request] of entries) {
      if (!Array.isArray(key) || key[1] !== owner || typeof key[0] !== 'string') continue;
      const batch = kinds.get(key[0]);
      if (!batch) continue;
      if (collectionOf(owner, key, request) !== collection) throw new Error('Stored request identity changed');
      batch.push(readDraftActionTimes(request, 'commit'));
    }
    done({ rows: [...kinds.values()].flat() });
  });
}

function resourceFromRequestKey(owner: string, key: IDBValidKey) {
  if (Array.isArray(key) && key.length === 4 && key[1] === owner && typeof key[2] === 'string') {
    return editorResourceFromIdentity(key[2]);
  }
}

/** Preserve the same native kind and key order as a full queue read. */
function readMatchingRows(store: IDBObjectStore, read: StorageRead, owner: string, collection: string, readKnown: () => CollectionsByKey | undefined,
  done: (result: CollectionRead) => void): void {
  const batches: (CommitRequest | undefined)[][] = [];
  const collections = new Map<string, string>();
  let remaining = COMMIT_ROW_KINDS.length;
  const finish = () => { if (!--remaining) done({ rows: batches.flatMap(batch => batch.filter(row => row !== undefined)), collections }); };
  COMMIT_ROW_KINDS.forEach((kind, index) => {
    const range = engineOwnerRange(kind, owner);
    read(store.getAllKeys(range), keys => {
      // Startup can finish classifying these same keys while this native read is queued.
      // Values still come from this transaction's own view.
      const known = readKnown();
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
        if (scope === collection) batch[position] = readDraftActionTimes(request, 'commit');
      };
      if (scoped.length > 0 && scoped.every(item => item.scope === undefined || item.scope === collection)) {
        // The entire range may belong to this collection. One bulk request avoids per-row reads.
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
  const knownFor = (owner: string) => previous?.owner === owner ? previous.collections : undefined;
  let hasIndex = false;
  const coldReads = new Map<string, Promise<void>>();
  const fullReadClassifications = new Set<string>();

  function readCurrentCollection(store: IDBObjectStore, read: StorageRead, owner: string, collection: string,
    done: (result: CollectionRead) => void, onIndexed?: () => void): void {
    hasIndex = store.indexNames?.contains(COLLECTION_COMMIT_INDEX) === true;
    if (hasIndex) {
      onIndexed?.();
      readIndexedRows(store.index(COLLECTION_COMMIT_INDEX), read, owner, collection, done);
    } else readMatchingRows(store, read, owner, collection, () => knownFor(owner), done);
  }

  async function listAll(owner: string): Promise<CommitRequest[]> {
    const classify = !hasIndex && previous?.owner !== owner && !coldReads.has(owner) && !fullReadClassifications.has(owner);
    if (classify) fullReadClassifications.add(owner);
    try {
      return await transaction<CommitRequest[]>('readonly', (store, read, done) => {
        hasIndex = store.indexNames?.contains(COLLECTION_COMMIT_INDEX) === true;
        if (!classify || hasIndex) { readCommitRows(store, read, owner, done); return; }
        const collections = new Map<string, string>();
        readCommitRows(store, read, owner, rows => {
          // The read paired immutable keys with their rows. The full queue result
          // still waits for transaction completion; a list can use the key facts now.
          if (!knownFor(owner)) previous = { owner, collections };
          done(rows);
        }, (key, row) => {
          // Addressed keys already disclose their collection and will be checked on selected reads.
          const scope = matchingCollection(owner, key, row);
          if (scope !== undefined && !resourceFromRequestKey(owner, key)) collections.set(JSON.stringify(key), scope);
        });
      });
    } finally {
      if (classify) fullReadClassifications.delete(owner);
    }
  }

  async function listForCollection(owner: string, collection: string): Promise<CommitRequest[]> {
    const pending = coldReads.get(owner);
    // A page can miss an old completion even while fresh storage calls already work.
    if (pending && previous?.owner !== owner) {
      const completion = await answerWithin(pending);
      if (!completion.answered && coldReads.get(owner) === pending) coldReads.delete(owner);
    }
    let release: (() => void) | undefined;
    const classification = !knownFor(owner) && !hasIndex && !coldReads.has(owner)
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
        // Indexed reads have independent native ranges. They can proceed without the initial scan.
        readCurrentCollection(store, read, owner, collection, done, finishClassification);
      });
      previous = current.collections ? { owner, collections: current.collections } : undefined;
      return current.rows;
    } finally {
      // Other readers reuse only immutable key classifications. Each still rereads its own values.
      finishClassification();
    }
  }

  function readForCollectionInTransaction(store: IDBObjectStore, read: StorageRead, owner: string, collection: string,
    done: (requests: CommitRequest[]) => void): void {
    readCurrentCollection(store, read, owner, collection, result => done(result.rows));
  }

  return { listAll, listForCollection, readForCollectionInTransaction };
}
