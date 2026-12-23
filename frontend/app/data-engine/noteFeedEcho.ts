import { isOrdinaryStudyNote } from '@/utils/studyNoteType';

import { equalValues } from './protocol';

import type { CommitRequest } from './commits';
import type { SessionCheckpoint } from './session';
import type { ResourceSnapshot } from './types';

/** A live note update can arrive just before its durable receipt. The feed is
 * never proof of delivery. Only the matching receipt can complete the Save. */
export function noteFeedEcho(snapshot: ResourceSnapshot, before: SessionCheckpoint) {
  const id = snapshot.metadata?.operationId;
  if (!id || !Object.hasOwn(before.pending, id) || before.conflicts.length
    || snapshot.resource.collection !== 'studyNotes' || !isOrdinaryStudyNote(snapshot.value)
    || !isOrdinaryStudyNote(before.confirmed.value)
    || snapshot.metadata?.generation !== before.confirmed.metadata?.generation
    || before.remoteCandidate?.metadata?.operationId === id) return;

  let finish: (receipt?: CommitRequest) => boolean;
  const next = new Promise<CommitRequest | undefined>(resolve => {
    let waiting = true;
    const timer = setTimeout(() => finish(), 40);
    finish = receipt => {
      if (!waiting) return false;
      waiting = false;
      clearTimeout(timer);
      resolve(receipt);
      return true;
    };
  });
  return {
    next,
    release: () => finish(),
    take(request: CommitRequest) {
      if (request.id !== id || request.atomic || request.state !== 'acknowledged'
        || request.result?.kind !== 'acknowledged' || request.result.operationId !== id
        || !equalValues(request.result.snapshot, snapshot)) return false;
      return finish(request);
    },
  };
}
