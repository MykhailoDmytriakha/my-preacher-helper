import { HARD_QUESTION_GROUP_CREATE } from './hardQuestionGroupCreation';
import { HARD_QUESTION_REORDER } from './hardQuestionRankOrder';

import type { StorageRead } from '@/utils/storageTransaction';

export const REQUEST_STATE_INDEX = 'request-owner-state';
export const REQUEST_STATE_REVISION_INDEX = 'request-owner-state-revision';
export const REQUEST_ATOMIC_KIND_INDEX = 'request-owner-atomic-kind';
export const ATOMIC_PROJECTION_KINDS: readonly string[] = [
  'council-carry', 'analysis-reshape', HARD_QUESTION_GROUP_CREATE, HARD_QUESTION_REORDER,
];

export function initializeAcceptedProjectionIndexes(store: IDBObjectStore): void {
  if (!store.indexNames.contains(REQUEST_STATE_INDEX)) store.createIndex(REQUEST_STATE_INDEX, ['owner', 'state']);
  if (!store.indexNames.contains(REQUEST_STATE_REVISION_INDEX)) {
    store.createIndex(REQUEST_STATE_REVISION_INDEX, ['owner', 'state', 'revision']);
  }
  if (!store.indexNames.contains(REQUEST_ATOMIC_KIND_INDEX)) store.createIndex(REQUEST_ATOMIC_KIND_INDEX, ['owner', 'atomic.kind']);
}

/** Only a proven empty result skips the full queue. Existing databases keep their scan. */
export function hasAcceptedProjectionCandidates(store: IDBObjectStore, read: StorageRead, owner: string,
  done: (possible: boolean) => void): void {
  hasIndexedCandidates(store, read, owner, ['acknowledged', 'cancelled'], ATOMIC_PROJECTION_KINDS, done);
}

/** The workspace banner needs the queue if even one request could require a decision. */
export function hasDocumentAnswerCandidates(store: IDBObjectStore, read: StorageRead, owner: string,
  done: (possible: boolean) => void): void {
  hasIndexedCandidates(store, read, owner, ['conflict', 'refused'], [], done);
}

function hasIndexedCandidates(store: IDBObjectStore, read: StorageRead, owner: string,
  states: readonly string[], kinds: readonly string[], done: (possible: boolean) => void): void {
  if (!store.indexNames?.contains(REQUEST_STATE_INDEX) || (kinds.length && !store.indexNames.contains(REQUEST_ATOMIC_KIND_INDEX))) {
    done(true);
    return;
  }
  let remaining = states.length + kinds.length;
  let possible = false;
  const check = (index: IDBIndex, value: string) => {
    const key = [owner, value];
    read(index.getAllKeys(IDBKeyRange.bound(key, key), 1), keys => {
      possible ||= keys.length > 0;
      if (!--remaining) done(possible);
    });
  };
  const byState = store.index(REQUEST_STATE_INDEX);
  states.forEach(state => check(byState, state));
  if (kinds.length) {
    const byAtomicKind = store.index(REQUEST_ATOMIC_KIND_INDEX);
    kinds.forEach(kind => check(byAtomicKind, kind));
  }
}
