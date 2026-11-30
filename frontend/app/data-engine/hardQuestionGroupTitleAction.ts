import { captureSeenRowDetail } from './rowDetailCapture';
import { boundedRowId, existingRowField, existingRowFields } from './rowFieldAction';

import type { CommitRequest } from './commits';
import type { RowDetailObservation, RowDetailPolicy } from './rowDetailAction';
import type { SeenRowDetail } from './rowDetailCapture';
import type { RowFieldTarget } from './rowFieldAction';
import type { SessionCheckpoint } from './session';
import type { DocumentData, ResourceSnapshot } from './types';

export const HARD_QUESTION_GROUP_TITLE_REVIEW = 'hard-question-group-title-review';
export type HardQuestionGroupTitleOpening = Omit<SeenRowDetail<string>, 'after' | 'time'> & { shownOperationId?: string };
export type HardQuestionGroupTitleCapture = SeenRowDetail<string> & { reviewed?: true; shownOperationId?: string };
export type HardQuestionGroupTitleActions = { title: RowDetailObservation<string> & { reviewed?: true } };

export const HARD_QUESTION_GROUP_TITLE: RowFieldTarget<string> = {
  field: 'groups', leaf: 'title', accepts: (value): value is string => typeof value === 'string' && value.trim().length > 0,
};
export const HARD_QUESTION_GROUP_TITLE_POLICY: RowDetailPolicy<'title', string> = {
  collection: 'hardQuestionThemes', fields: ['title'],
  birth: { field: 'groups', leaf: 'id', accepts: boundedRowId },
  target: () => HARD_QUESTION_GROUP_TITLE, actions: 'hardQuestionGroupTitleActions',
  proofs: 'hardQuestionGroupTitleProofs', history: '_groupTitleHistory',
  allowUnclocked: true, atomicChoice: true, rememberOpenings: true, rememberReaffirmations: true, seedOpeningFromStoredValue: true,
  allowUnchanged: () => true,
};

export function hardQuestionGroupTitleRow(path: readonly string[]) {
  if (path.length !== 3 || path[0] !== 'groups' || !path[1].startsWith('id:') || path[2] !== 'title') return;
  const id = path[1].slice(3);
  return boundedRowId(id) ? id : undefined;
}

export function hardQuestionGroupTitleOpenings(value: DocumentData | null, saved: ResourceSnapshot | undefined,
  checkpoint?: SessionCheckpoint, requests: readonly CommitRequest[] = []): Record<string, HardQuestionGroupTitleOpening> | undefined {
  if (!value) return;
  const storedTitles = existingRowFields(saved?.value?.groups, HARD_QUESTION_GROUP_TITLE);
  const byId = new Map(requests.map(request => [request.id, request]));
  const pending = Object.keys(checkpoint?.pending ?? {}).flatMap(id => {
    const request = byId.get(id);
    return request && request.sequence === 0 && !['acknowledged', 'conflict', 'refused', 'cancelled'].includes(request.state) ? [request] : [];
  });
  const entries = [...existingRowFields(value.groups, HARD_QUESTION_GROUP_TITLE)].flatMap(([rowId, before]) => {
    if (before === undefined) return [];
    const submitted = pending.findLast(request => {
      const title = request.hardQuestionGroupTitleActions?.title;
      if (title?.rowId === rowId) return title.after === before;
      const previous = request.predecessor ? byId.get(request.predecessor)?.value : request.baseline.value;
      return previous !== undefined && existingRowField(previous?.groups, rowId, HARD_QUESTION_GROUP_TITLE) !== before
        && existingRowField(request.value?.groups, rowId, HARD_QUESTION_GROUP_TITLE) === before;
    });
    const metadata = submitted?.baseline.metadata ?? (storedTitles.get(rowId) === before ? saved?.metadata : undefined);
    return metadata && !metadata.deleted
      ? [[rowId, { generation: metadata.generation, observedRevision: metadata.revision, rowId, before,
        ...(submitted && { shownOperationId: submitted.id }) }]] as const : [];
  });
  return entries.length ? Object.fromEntries(entries) : undefined;
}

export function captureHardQuestionGroupTitle(baseline: ResourceSnapshot, predecessor: CommitRequest | undefined,
  draft: DocumentData | null, capture: HardQuestionGroupTitleCapture | undefined, records: readonly CommitRequest[]): HardQuestionGroupTitleActions | undefined {
  const title = captureSeenRowDetail(baseline, predecessor, draft, capture, records, 'title', HARD_QUESTION_GROUP_TITLE_POLICY,
    request => request.hardQuestionGroupTitleActions?.title, boundedRowId, capture?.reviewed);
  if (!title) return;
  const { predecessorOperationId: _inferred, ...shown } = title;
  const predecessorOperationId = capture?.shownOperationId;
  return { title: { ...shown, ...(capture?.reviewed && { reviewed: true }),
    ...(predecessorOperationId && boundedRowId(predecessorOperationId) && { predecessorOperationId }) } };
}
