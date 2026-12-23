'use client';

import { REQUEST_STATE_INDEX, REQUEST_STATE_REVISION_INDEX } from './acceptedProjectionIndex';
import { isPreparedHead, type WaitingNoteQueue } from './blockedNoteQueue';
import { engineOwnerRange, readIndexEntries, type StorageRead } from './storage.client';
import { readDraftActionTimes } from './storedActionTimes';

import type { CommitRequest } from './commits';

function matches(key: IDBValidKey, owner: string, editorId: string, generation: number): boolean {
  return Array.isArray(key) && key.length === 4 && key[0] === 'request' && key[1] === owner
    && key[2] === editorId && key[3] === generation;
}

/** In one fresh transaction, prove that every successor is still blocked by a pending predecessor.
 * Only the head can advance. Its current command still has to see any answer in the journal. */
export function readWaitingNoteRoot(store: IDBObjectStore, read: StorageRead, owner: string, candidate: WaitingNoteQueue,
  done: (root: CommitRequest | null, mixed?: boolean) => void, purpose: 'prepare' | 'capture' = 'prepare'): void {
  const index = purpose === 'capture' ? REQUEST_STATE_REVISION_INDEX : REQUEST_STATE_INDEX;
  const indexed = store.indexNames?.contains(index);
  const { editorId, rows } = candidate;
  const requested = new Map(rows.map(({ id, generation }, i) => [id, { generation, i }]));
  if (rows.length < 2 || requested.size !== rows.length) { done(null); return; }

  const first = rows[0];
  let checks = 4, valid = true, mixed = false, head: CommitRequest | null = null;
  const checked = (ok: boolean) => {
    valid = valid && ok;
    if (!--checks) done(valid ? head : null, mixed);
  };
  read(store.get(['request', owner, editorId, first.generation]), (raw: CommitRequest | undefined) => {
    const root = readDraftActionTimes(raw, 'commit');
    if (root && root.owner === owner && root.id === first.id && root.editorId === editorId
      && root.editGeneration === first.generation && isPreparedHead(root)) head = root;
    checked(head !== null);
  });

  // The identity table includes every request kind, including requests made by other tabs.
  readIndexEntries<IDBValidKey>(store, engineOwnerRange('identity', owner), read, entries => {
    const own = entries.filter(([key]) => Array.isArray(key) && typeof key[2] === 'string' && requested.has(key[2]));
    mixed = own.length !== entries.length;
    checked((!mixed || purpose === 'capture') && own.length === rows.length && own.every(([identity, primary]) => {
      const id = Array.isArray(identity) && identity.length === 3 ? identity[2] : undefined;
      const target = typeof id === 'string' ? requested.get(id) : undefined;
      return !!target && matches(primary, owner, editorId, target.generation);
    }));
  }, purpose === 'capture' ? undefined : rows.length + 1);

  // IndexedDB keeps these keys current even for a write by an older tab.
  const scope = purpose === 'capture' ? [owner, 'queued', 0] : [owner, 'queued'];
  const keys = indexed ? store.index(index).getAllKeys(IDBKeyRange.bound(scope, scope))
    : store.getAllKeys(engineOwnerRange('request', owner, editorId));
  read(keys, all => {
    const own = all.filter(key => Array.isArray(key) && key[2] === editorId);
    const expected = indexed ? rows.slice(1) : rows;
    checked(own.length === expected.length && own.every((key, i) => matches(key, owner, editorId, expected[i].generation)));
  });

  // Without the index the link witnesses a fresh capture. Every transition replaces or
  // deletes it in the same transaction, including older writers which omit the witness.
  readIndexEntries<{ commitReferences?: string[]; waitingNoteGeneration?: number }>(store, engineOwnerRange('reference', owner, 'dependency'), read, entries => {
    const own = entries.filter(([key]) => Array.isArray(key) && typeof key[3] === 'string' && requested.has(key[3]));
    checked(own.length === rows.length - 1 && own.every(([key, envelope]) => {
      const id = Array.isArray(key) && key.length === 4 ? key[3] : undefined;
      const target = typeof id === 'string' ? requested.get(id) : undefined;
      const links = envelope?.commitReferences;
      return !!target && target.i > 0 && (indexed || envelope?.waitingNoteGeneration === target.generation)
        && Array.isArray(links) && links.length === 1 && links[0] === rows[target.i - 1].id;
    }));
  }, purpose === 'capture' ? undefined : rows.length);
}
