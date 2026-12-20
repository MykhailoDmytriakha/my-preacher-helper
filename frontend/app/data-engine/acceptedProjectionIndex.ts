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
  if (!store.indexNames?.contains(REQUEST_STATE_INDEX) || !store.indexNames.contains(REQUEST_ATOMIC_KIND_INDEX)) {
    done(true);
    return;
  }
  const states = ['acknowledged', 'cancelled'];
  let remaining = states.length + ATOMIC_PROJECTION_KINDS.length;
  let possible = false;
  const check = (index: IDBIndex, value: string) => {
    const key = [owner, value];
    read(index.getAllKeys(IDBKeyRange.bound(key, key), 1), keys => {
      possible ||= keys.length > 0;
      if (!--remaining) done(possible);
    });
  };
  const byState = store.index(REQUEST_STATE_INDEX);
  const byAtomicKind = store.index(REQUEST_ATOMIC_KIND_INDEX);
  states.forEach(state => check(byState, state));
  ATOMIC_PROJECTION_KINDS.forEach(kind => check(byAtomicKind, kind));
}
