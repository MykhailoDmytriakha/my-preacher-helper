import { equalValues } from './fieldValues';
import { HARD_QUESTION_GROUP_TITLE as target, HARD_QUESTION_GROUP_TITLE_POLICY as policy, HARD_QUESTION_GROUP_TITLE_REVIEW } from './hardQuestionGroupTitleAction';
import { matchesRowDetailBirth, rowDetailConflict } from './rowDetailAction';
import { needsLegacyRowDetailOpeningReview, orderRowDetails, readRowDetailProof } from './rowDetailOrder.server';
import { boundedRowId, existingRowField, existingRowFields, isRowChange } from './rowFieldAction';
import { readRowObservation } from './rowFieldOrder.server';

import type { DataCommand, ResourceSnapshot } from './types';

function legacyRenames(command: Extract<DataCommand, { kind: 'update' }>, current: ResourceSnapshot, raw: unknown,
  revision: number, observed: string | undefined) {
  const change = command.changes.find(item => isRowChange(item, target));
  if (!change) return [];
  const before = existingRowFields(change.before.value, target);
  const after = existingRowFields(change.after.value, target);
  const saved = existingRowFields(current.value?.groups, target);
  return [...before].flatMap(([rowId, from]) => {
    const to = after.get(rowId), live = saved.get(rowId);
    if (!boundedRowId(rowId) || rowId === observed || from === undefined || to === undefined
      || equalValues(from, to) || !equalValues(from, live)) return [];
    return needsLegacyRowDetailOpeningReview(raw, policy, 'title', rowId, rowId, from, revision)
      ? [rowDetailConflict({ rowId, rowCreatedAt: rowId, before: from, after: to, time: null, observedRevision: 0 }, target, live)] : [];
  });
}

export function orderHardQuestionGroupTitle(command: DataCommand, current: ResourceSnapshot, raw: unknown, serverMs: number) {
  const ordered = orderRowDetails(command, current, raw, serverMs, policy);
  if (command.resource.collection !== policy.collection || command.kind !== 'update' || !current.metadata || current.metadata.deleted
    || command.generation !== current.metadata.generation) return ordered;
  const submitted = command.hardQuestionGroupTitleActions?.title;
  const evidence = submitted && readRowObservation(command, submitted, target, serverMs, {
    allowUnclocked: true, allowUnchanged: () => submitted.reviewed === true,
  });
  const { revision } = current.metadata;
  const observed = evidence && evidence.observedRevision <= revision && matchesRowDetailBirth(command.changes, submitted, policy.birth)
    ? evidence.rowId : undefined;
  const uncertain = [...ordered.uncertain, ...legacyRenames(command, current, raw, revision, observed)];
  if (observed && submitted?.reviewed && evidence) {
    const live = existingRowField(current.value?.groups, observed, target);
    const proof = live === undefined ? undefined : readRowDetailProof(raw, policy, 'title', observed, observed, live, undefined, revision);
    if (live === submitted.after && evidence.time === null) {
      const plans = ordered.fields.get('title') ?? [];
      ordered.fields.set('title', plans.map(plan => plan.sameValueWithoutOrder === observed
        ? { ...plan, reaffirmedWithoutTime: observed } : plan));
    } else if (live !== submitted.after && (live !== submitted.before || (submitted.observedRevision !== revision
      && (!proof || proof.revision > submitted.observedRevision)))) {
      uncertain.push(rowDetailConflict(submitted, target, live));
    }
  }
  return { ...ordered, uncertain: uncertain.map(conflict => ({ ...conflict, code: HARD_QUESTION_GROUP_TITLE_REVIEW })) };
}
