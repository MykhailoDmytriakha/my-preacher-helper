import { equalValues } from './fieldValues';
import { existingRowField, isRowChange, proofRevision, rowConflictPath, rowConflictValue } from './rowFieldAction';

import type { ActionTime } from './actionClock';
import type { DisplacedRowField, RowFieldEvidence, RowFieldObservation, RowFieldTarget, RowValue } from './rowFieldAction';
import type { ConflictDetail, DataCommand, FieldChange, ResourceSnapshot } from './types';

export type RowDetailObservation<Value extends RowValue> = RowFieldObservation<Value> & {
  rowCreatedAt: string;
  predecessorOperationId?: string;
  unseenRevision?: number;
};
export type RowDetailAction<Value extends RowValue> = RowFieldEvidence<Value> & RowDetailObservation<Value>;
export type RowTextStamp = Omit<RowDetailObservation<string | null>, 'before' | 'after'>;

export function compactRowTextStamps(actions: readonly RowDetailObservation<RowValue>[]): RowTextStamp[] {
  return actions.map(({ rowId, rowCreatedAt, observedRevision, time, predecessorOperationId, unseenRevision }) => ({
    rowId, rowCreatedAt, observedRevision, time, ...(predecessorOperationId && { predecessorOperationId }),
    ...(unseenRevision && { unseenRevision }),
  }));
}

// The editor displays an absent optional string as an empty field.
export const sameRowText = (left: RowValue | undefined, right: RowValue | undefined): boolean =>
  equalValues(left, right) || ((left === null || left === '') && (right === null || right === ''));

export function hasUnseenRowText(proof: Record<string, unknown>, revision: number): boolean {
  const { observedRevision, unseenRevision } = proof;
  return proofRevision(observedRevision) && proofRevision(unseenRevision)
    && observedRevision < unseenRevision && unseenRevision <= revision;
}

export type RowDetailHistoryEntry<Field extends string, Value extends RowValue> = Omit<DisplacedRowField<Value>, 'actionTime'> & { actionTime: ActionTime | null; field: Field; rowCreatedAt: string; scope?: RowValue };
export type RowDetailActions<Field extends string, Value extends RowValue, Time extends ActionTime | null = ActionTime> =
  Partial<Record<Field, RowDetailObservation<Value> & { time: Time }>>;

export type RowDetailPolicy<Field extends string, Value extends RowValue> = {
  collection: string;
  fields: readonly Field[];
  birth: RowFieldTarget<string>;
  target: (field: Field) => RowFieldTarget<Value>;
  proofs: string;
  actions: string;
  repeatedFields?: readonly Field[];
  submissions?: (command: Extract<DataCommand, { kind: 'update' }>, field: Field) => readonly unknown[];
  acceptsRowId?: (value: unknown) => value is string;
  proofRowId?: (rowId: string) => string;
  allowUnclocked?: boolean;
  atomicChoice?: true;
  requireObserved?: true;
  compareUnseenText?: true;
  rememberOpenings?: true;
  /** A delayed gesture may rely on the preceding value having held since a particular version. */
  rememberPreviousRevision?: true;
  rememberReaffirmations?: true;
  rememberLegacyReaffirmations?: true;
  seedOpeningFromStoredValue?: true;
  mergesIndependently?: (before: Value, after: Value, stored: Value) => boolean;
  causalScopeEntry?: boolean;
  allowUnchanged?: (field: Field, value: Value) => boolean;
  validAfter?: (field: Field, value: Value) => boolean;
  history: string;
  scopes?: (rows: unknown, field: Field) => ReadonlyMap<string, RowValue | undefined> | undefined;
  needsChoice?: (field: Field, before: Value, after: Value, current: Value) => boolean;
};

export function matchesRowDetailBirth(changes: FieldChange[], action: { rowId: string; rowCreatedAt: string }, birth: RowFieldTarget<string>): boolean {
  const change = changes.find(item => isRowChange(item, birth));
  return existingRowField(change?.before.value, action.rowId, birth) === action.rowCreatedAt
    && existingRowField(change?.after.value, action.rowId, birth) === action.rowCreatedAt;
}

export function replacedRowDetail<Value extends RowValue>(current: ResourceSnapshot, action: RowDetailObservation<Value>,
  target: RowFieldTarget<Value>, birth: RowFieldTarget<string>): ConflictDetail | undefined {
  const rows = current.value?.[target.field];
  const born = existingRowField(rows, action.rowId, birth);
  if (born === undefined || born === action.rowCreatedAt) return undefined;
  const value = existingRowField(rows, action.rowId, target);
  if (equalValues(value, action.after)) return undefined;
  return rowDetailConflict(action, target, value);
}

export function rowDetailConflict<Value extends RowValue>(action: RowDetailObservation<Value>, target: RowFieldTarget<Value>,
  current: Value | undefined): ConflictDetail {
  return { path: rowConflictPath(action.rowId, target), base: rowConflictValue(action.before),
    mine: rowConflictValue(action.after), theirs: rowConflictValue(current ?? null) };
}
