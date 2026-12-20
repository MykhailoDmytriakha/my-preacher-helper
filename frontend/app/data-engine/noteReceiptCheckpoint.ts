import { isOrdinaryStudyNote } from '@/utils/studyNoteType';

import { addsOnlyStored } from './manualChoice';

import type { CommitRequest } from './commits';
import type { EditorRecord } from './controller';

// Bound the number of answers that recovery may have to apply to the last checkpoint.
const checkpointInterval = 8;

/** The stored checkpoint pins every request in pending, including its durable
 * answer. Only a continuous run of already submitted text can use that copy.
 * A new edit, a decision or the end of the run must be checkpointed now. */
export function canReplayNoteReceipt(record: EditorRecord, request: CommitRequest, opening: ReadonlySet<string>, cleared: number): boolean {
  const { checkpoint, completedCommits = [] } = record;
  const { confirmed, draft, pending } = checkpoint;
  const answered = completedCommits.length - cleared;
  if (answered < 1 || answered >= checkpointInterval || completedCommits.at(-1) !== request.id) return false;
  if (record.prepared || record.unfinalized.length || record.recoveryOrigins?.length || record.recoverySources?.length
    || record.resumedQuestionId || checkpoint.remoteCandidate || checkpoint.conflicts.length
    || checkpoint.studyNoteContentDraft || checkpoint.studyNoteContentReturn || !draft) return false;
  if (!isOrdinaryStudyNote(draft) || !isOrdinaryStudyNote(confirmed.value) || confirmed.metadata?.deleted
    || request.owner !== record.owner || confirmed.resource.collection !== 'studyNotes'
    || request.baseline.resource.id !== confirmed.resource.id || !opening.has(request.id)
    || request.atomic || request.transferredFrom || request.transferredTo || !request.studyNoteContentAction
    || request.result?.kind !== 'acknowledged' || request.result.operationId !== request.id
    || confirmed.metadata?.operationId !== request.id || confirmed.metadata.generation !== request.baseline.metadata?.generation
    || request.result.snapshot.metadata?.operationId !== request.id) return false;

  const remaining = Object.keys(pending);
  if (!remaining.length || remaining.length + answered < checkpointInterval) return false;
  // The original editor counts keystrokes. A new opening numbers its Saves
  // afresh. Link the two by operation id and compare generations only locally.
  let prior = request.id, generation = 0;
  for (const id of remaining) {
    const intent = pending[id];
    if (!opening.has(id) || intent.generation <= generation || !intent.value || intent.screen || intent.borrowedManualScope
      || intent.studyNoteContentAction?.predecessorOperationId !== prior) return false;
    prior = id;
    generation = intent.generation;
  }
  return generation === checkpoint.editGeneration && addsOnlyStored(pending[prior].value, draft, confirmed.value);
}
