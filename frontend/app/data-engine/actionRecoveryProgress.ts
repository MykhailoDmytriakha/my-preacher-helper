import { isOrdinaryStudyNote } from '@/utils/studyNoteType';

import type { CommitRequest } from './commits';
import type { JournalEntry } from './types';

/** Only routine progress on a standalone note can wait for the delivery pass.
 * A change to an action, its failure or an uncertain result must stay visible. */
export function isNoteProgress(request: CommitRequest): boolean {
  return request.baseline.resource.collection === 'studyNotes' && !request.atomic && !request.retentionScope
    && !request.deleteAfter && !request.removalLineage
    && isOrdinaryStudyNote(request.baseline.value) && isOrdinaryStudyNote(request.value)
    && (request.state === 'queued' || request.state === 'prepared' || request.state === 'acknowledged')
    && (!request.command || request.command.kind === 'update')
    && (!request.result || (request.result.kind === 'acknowledged' && !request.result.affected?.length
      && isOrdinaryStudyNote(request.result.snapshot.value)));
}

export function isNoteDelivery(entry: JournalEntry, requests: ReadonlyMap<string, CommitRequest>): boolean {
  const { command, state, result } = entry;
  if (command.resource.collection !== 'studyNotes' || command.kind !== 'update'
    || (state !== 'queued' && state !== 'sending' && state !== 'acknowledged')
    || (result && (result.kind !== 'acknowledged' || result.affected?.length))) return false;
  const request = requests.get(command.operationId);
  return !!request && request.owner === command.owner && request.baseline.resource.id === command.resource.id
    && isNoteProgress(request);
}
