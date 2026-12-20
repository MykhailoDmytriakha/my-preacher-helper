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
  done: (root: CommitRequest | null) => void, purpose: 'prepare' | 'capture' = 'prepare'): void {
  const index = purpose === 'capture' ? REQUEST_STATE_REVISION_INDEX : REQUEST_STATE_INDEX;
  if (!store.indexNames?.contains(index)) { done(null); return; }
  const { editorId, rows } = candidate;
  const requested = new Map(rows.map(({ id, generation }, i) => [id, { generation, i }]));
  if (rows.length < 2 || requested.size !== rows.length) { done(null); return; }

  const first = rows[0];
  let checks = 4, valid = true, head: CommitRequest | null = null;
  const checked = (ok: boolean) => {
    valid = valid && ok;
    if (!--checks) done(valid ? head : null);
  };
  read(store.get(['request', owner, editorId, first.generation]), (raw: CommitRequest | undefined) => {
    const root = readDraftActionTimes(raw, 'commit');
    if (root && root.owner === owner && root.id === first.id && root.editorId === editorId
      && root.editGeneration === first.generation && isPreparedHead(root)) head = root;
    checked(head !== null);
  });

  // The identity table includes every request kind, including requests made by other tabs.
  readIndexEntries<IDBValidKey>(store, engineOwnerRange('identity', owner), read, entries => {
    checked(entries.length === rows.length && entries.every(([identity, primary]) => {
      const id = Array.isArray(identity) && identity.length === 3 ? identity[2] : undefined;
      const target = typeof id === 'string' ? requested.get(id) : undefined;
      return !!target && matches(primary, owner, editorId, target.generation);
    }));
  }, rows.length + 1);

  // Equal index values are ordered by primary key, here the strictly increasing editor generations.
  // A queued request can change in place. Only revision zero still has the captured
  // history. IndexedDB updates this index even for writes from an older tab.
  const scope = purpose === 'capture' ? [owner, 'queued', 0] : [owner, 'queued'];
  read(store.index(index).getAllKeys(IDBKeyRange.bound(scope, scope), rows.length), keys => {
    checked(keys.length === rows.length - 1 && keys.every((key, i) => matches(key, owner, editorId, rows[i + 1].generation)));
  });

  // A plain Save drops this link on initialization, even when its state is still queued.
  readIndexEntries<{ commitReferences?: string[] }>(store, engineOwnerRange('reference', owner, 'dependency'), read, entries => {
    checked(entries.length === rows.length - 1 && entries.every(([key, envelope]) => {
      const id = Array.isArray(key) && key.length === 4 ? key[3] : undefined;
      const target = typeof id === 'string' ? requested.get(id) : undefined;
      const links = envelope?.commitReferences;
      return !!target && target.i > 0 && Array.isArray(links) && links.length === 1 && links[0] === rows[target.i - 1].id;
    }));
  }, rows.length);
}
