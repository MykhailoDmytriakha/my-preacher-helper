import { manualConflictPath, projectManualSelection, sameManualSelection } from './manualScope';
import { equalValues, mergeDocumentFields } from './protocol';

import type { CommitRequest } from './commits';
import type { ConflictDetail, DocumentData } from './types';

/** A gesture or a separately reviewed text keeps its own comparison and its own copy. */
export const keepsOwnReview = (request: CommitRequest) => Boolean(request.groupFlowStepPlacement || request.councilTopicPlacement || request.outlinePointPlacement
  || request.outlineSubpointMoves?.length || request.serviceOrderPlacement || request.serviceOrderStepPlacement || request.scratchPlacement
  || request.hardQuestionPlacement || request.homileticMoveActions || request.thoughtBoardRepair || request.sourceNoteLink
  // A sketch or a reminder queued before these words carried their time is answered alone, as the page that wrote it promised.
  || (request.sermonNoteText && !request.scratchTextActions?.length && !request.outlineNoteActions?.length)
  || request.commentPlaceAction || request.commentTextOpening || request.councilTopicTextActions?.length);

/**
 * The answered Save may be followed by later words of the same person, and one person works in turn, so the latest wording of
 * every compared field is the one to show and keep, even when it returns to the opening words. A later edit that meets another
 * device's change nobody has compared yet stays out: it goes to the retained copies with its own question.
 *
 * `opening` is returned too. A field typed back to its opening words would look untouched in a merge, so for that field the
 * answered Save stands as the opening: it is what those later words continue.
 */
export function latestOwnWords({ opening, submitted, latest, stored, conflicts }: {
  opening: DocumentData | null; submitted: DocumentData | null; latest: DocumentData | null; stored: DocumentData | null;
  conflicts: readonly ConflictDetail[];
}): { draft: DocumentData; opening: DocumentData; conflicts: ConflictDetail[] } | undefined {
  if (!opening || !submitted || !latest || !stored || !conflicts.length) return undefined;
  const compared = conflicts.map(({ path }) => path);
  const isCompared = (path: readonly string[]) => compared.some(item => equalValues(item, path));
  const unseen = mergeDocumentFields(opening, latest, stored).conflicts.map(({ path }) => path).filter(path => !isCompared(path));
  const draft = projectManualSelection(latest, submitted, unseen.map(manualConflictPath));
  const returned = compared.map(manualConflictPath).filter(path => sameManualSelection(opening, draft, path));
  const base = projectManualSelection(opening, submitted, returned);
  const questions = mergeDocumentFields(base, draft, stored).conflicts;
  // The answered Save may itself hold a field that the other device changed too and that is not asked about: the server knows its order. It changes nothing here.
  const settledElsewhere = mergeDocumentFields(opening, submitted, stored).conflicts.map(({ path }) => path);
  if (questions.some(({ path }) => !isCompared(path) && !settledElsewhere.some(item => equalValues(item, path)))) return undefined;
  return { draft, opening: base, conflicts: conflicts.map(conflict => {
    const question = questions.find(({ path }) => equalValues(path, conflict.path));
    return question ? { ...conflict, base: question.base, mine: question.mine } : { ...conflict, mine: conflict.theirs };
  }) };
}
