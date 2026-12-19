import { readPlanText } from '@/utils/planTextStorage';

import { equalValues, object } from './fieldValues';
import { matchesRowDetailBirth } from './rowDetailAction';
import { captureRowDetailActions } from './rowDetailCapture';
import { boundedRowId, existingRowField, matchesRowAction } from './rowFieldAction';

import type { ActionTime } from './actionClock';
import type { CommitRequest } from './commits';
import type { RowDetailObservation, RowDetailPolicy } from './rowDetailAction';
import type { RowFieldTarget } from './rowFieldAction';
import type { DocumentData, FieldChange, ResourceSnapshot } from './types';
import type { Sermon } from '@/models/models';

/**
 * THE TEXT OF ONE POINT OF THE PLAN. All cells live in one map (`planText`), each under the id of its point, and are ordered by the rule of every
 * timed row (`rowDetailOrder.server.ts`). The id of a point is never given to another one, so it says which cell this is; a cell nobody has written
 * in yet is an empty one.
 */
const cells = {
  rows: (value: unknown): DocumentData[] => object(value)
    ? Object.entries(value).flatMap(([id, text]) => typeof text === 'string' ? [{ id, text }] : []) : [],
  blank: (id: string): DocumentData => ({ id, text: '' }),
};
const path = { conflictPath: (id: string) => ['planText', id],
  conflictRowId: (conflict: readonly string[]) => conflict.length === 2 && conflict[0] === 'planText' ? conflict[1] : undefined };
export const PLAN_CELL: RowFieldTarget<string> = { field: 'planText', leaf: 'text', missing: '', ...path, accepts: (value): value is string => typeof value === 'string',
  container: { ...cells, replace: (stored, id, text) => ({ ...(object(stored) ? stored : {}), [id]: text }) } };
export const PLAN_CELL_POLICY: RowDetailPolicy<'text', string> = {
  collection: 'sermons', fields: ['text'],
  birth: { field: 'planText', leaf: 'id', accepts: boundedRowId, container: { ...cells, replace: stored => stored } },
  target: () => PLAN_CELL,
  proofs: 'planCellProofs', actions: 'planCellActions', history: '_planCellHistory',
  repeatedFields: ['text'], allowUnclocked: true, atomicChoice: true, rememberOpenings: true, seedOpeningFromStoredValue: true,
};

export const planTextOf = (value: DocumentData | null) => readPlanText(value as unknown as Sermon | null);
const holdsParts = (text: unknown) => typeof text === 'string' && text.includes('### ');

/**
 * THE ONE GATE OF THIS RULE: the text of the cell was whole when the edit was made, and it is whole now. Only then does the time decide, on the page, in the
 * queue and on the server alike. An older plan keeps the words of the sub-points inside the text of their point («### …»), and the server divides such a text
 * once a sub-point becomes a point. What an edit of one form means for the other is not a matter of time, so where either side holds parts the edit goes the
 * way it went before this rule: the merge lays it over the parts, puts it after them or asks. Words pass here once, when they are typed, and only words that
 * passed have a moment: without one nothing of the new rule applies to them. `plans`: the plan the edit saw, and the plan that stands. A cell without words in
 * a plan that holds parts elsewhere can itself be such a part.
 */
export function wasAndIsWhole(id: string, { before, after }: { before: string; after: string }, ...plans: readonly Readonly<Record<string, unknown>>[]): boolean {
  return ![before, after, ...plans.map(plan => plan[id])].some(holdsParts)
    && !plans.some(plan => !plan[id] && Object.values(plan).some(holdsParts));
}

export type PlanCellAction = RowDetailObservation<string>;
/** When a cell was written and over which version of the sermon. Without the version the words of an older page are compared as before. */
export type PlanCellStamp = { time: ActionTime | null; observedRevision?: number | null; follows?: string };

export function capturePlanCellActions(baseline: ResourceSnapshot, predecessor: CommitRequest | undefined, draft: DocumentData | null,
  stamps: Readonly<Record<string, PlanCellStamp>>, records: readonly CommitRequest[]): PlanCellAction[] | undefined {
  const actions = Object.entries(stamps).flatMap(([rowId, { time, observedRevision, follows }]) => {
    const after = existingRowField(draft?.planText, rowId, PLAN_CELL), [saved, seen, plan] = [baseline.value, predecessor ? predecessor.value : baseline.value, draft].map(planTextOf);
    if (!observedRevision || after === undefined || !wasAndIsWhole(rowId, { before: seen[rowId] ?? '', after }, saved, seen, plan)) return [];
    const action = captureRowDetailActions(baseline, predecessor, draft, { text: { rowId, rowCreatedAt: rowId, after, time } }, records,
      PLAN_CELL_POLICY, request => ({ text: request.planCellActions?.find(item => item.rowId === rowId) }))?.text;
    // The own Save before this one may have left the queue by now: the draft remembers it.
    return action ? [{ ...action, observedRevision, ...(follows && !action.predecessorOperationId && { predecessorOperationId: follows }) }] : [];
  });
  return actions.length ? actions : undefined;
}

export function matchingPlanCellActions(changes: FieldChange[], actions: readonly PlanCellAction[] | undefined): PlanCellAction[] | undefined {
  const matching = actions?.filter(action => matchesRowDetailBirth(changes, action, PLAN_CELL_POLICY.birth) && matchesRowAction(changes, action, PLAN_CELL));
  return matching?.length ? matching : undefined;
}

/** The change says what was in the cell and what is there now; the stamp says only when and over what. */
export function planCellWords(change: FieldChange, id: string): { before: string; after: string } | undefined {
  const before = existingRowField(change.before.value, id, PLAN_CELL), after = existingRowField(change.after.value, id, PLAN_CELL);
  return before === undefined || after === undefined || equalValues(before, after) ? undefined : { before, after };
}
