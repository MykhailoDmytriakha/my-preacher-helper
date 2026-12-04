import { isDateOnlyKey, shownDayOf } from '@/utils/dateOnly';

import { isChurchValue } from './churchFieldValue';
import { existingRowDate, PREACH_DATE_TARGET, replaceExistingDate } from './datedRowAction';
import { equalValues, object } from './fieldValues';
import { PREACH_ROW_BIRTH, preachDateFieldTarget } from './preachDateFieldAction';
import { boundedRowId, existingRowField, rowConflictPath } from './rowFieldAction';
import { fillExistingSermonDate, isSermonChurchFill } from './sermonChurchFill';

import type { ConflictDetail, FieldChange, FieldValue, Json } from './types';

export type ClosedSermonCalendarRow = { id: string; createdAt: string; field: 'date' | 'church' };

/** A reschedule or clearance can cover one existing entry. A new or replaced row requires recovery. */
export function closedSermonDate(change: FieldChange) {
  const before = change.before.value, after = change.after.value;
  if (!change.before.exists || !change.after.exists || !Array.isArray(before) || !Array.isArray(after)
    || before.length !== after.length) return;
  const changed = before.filter((row, index) => !equalValues(row, after[index]));
  const row = changed[0];
  if (changed.length !== 1 || !object(row) || !boundedRowId(row.id)) return;
  const id = row.id;
  const createdAt = existingRowField(before, id, PREACH_ROW_BIRTH);
  const oldDay = existingRowDate(before, id, PREACH_DATE_TARGET), day = existingRowDate(after, id, PREACH_DATE_TARGET);
  if (!createdAt || oldDay === undefined || day === undefined || oldDay === day || (day !== '' && !isDateOnlyKey(day))
    || !equalValues(replaceExistingDate(before, id, day, PREACH_DATE_TARGET), after)) return;
  return { row: { id, createdAt }, day };
}

/** Only the church inferred into a previously unnamed existing entry belongs to this proof. */
export function closedSermonCalendarChurch(change: FieldChange, church: FieldValue | undefined, fill: unknown) {
  if (!change.before.exists || !change.after.exists || !church?.exists
    || !isSermonChurchFill(fill) || !equalValues(church.value, fill.church)) return;
  const projected = fillExistingSermonDate(change.before.value, fill);
  if (projected === undefined || !equalValues(projected, change.after.value)) return;
  const row = { id: fill.rowId, createdAt: fill.rowCreatedAt };
  const opening = readClosedSermonCalendarField(change.before.value, { ...row, field: 'church' });
  return { row, church: fill.church, opening };
}

export function isClosedCalendarChurchConflict(conflict: ConflictDetail, fill: NonNullable<ReturnType<typeof closedSermonCalendarChurch>>): boolean {
  return equalValues(conflict.path, rowConflictPath(fill.row.id, preachDateFieldTarget('church')))
    && equalValues(conflict.base, fill.opening) && equalValues(conflict.mine, { exists: true, value: fill.church })
    && conflict.theirs.exists && isChurchValue(conflict.theirs.value);
}

export function readClosedSermonCalendarField(rows: Json | undefined, row: ClosedSermonCalendarRow): FieldValue {
  if (existingRowField(rows, row.id, PREACH_ROW_BIRTH) !== row.createdAt) return { exists: false };
  if (row.field === 'church') {
    const church = existingRowField(rows, row.id, preachDateFieldTarget('church'));
    return church === undefined ? { exists: false } : { exists: true, value: church };
  }
  const day = existingRowDate(rows, row.id, PREACH_DATE_TARGET);
  return day === undefined ? { exists: false } : { exists: true, value: shownDayOf(day) };
}
