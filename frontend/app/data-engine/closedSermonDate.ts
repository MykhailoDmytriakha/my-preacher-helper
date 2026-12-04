import { isDateOnlyKey, shownDayOf } from '@/utils/dateOnly';

import { existingRowDate, PREACH_DATE_TARGET, replaceExistingDate } from './datedRowAction';
import { equalValues, object } from './fieldValues';
import { PREACH_ROW_BIRTH } from './preachDateFieldAction';
import { boundedRowId, existingRowField } from './rowFieldAction';

import type { FieldChange, FieldValue, Json } from './types';

export type ClosedDateRow = { id: string; createdAt: string };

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

export function readClosedSermonDate(rows: Json | undefined, row: ClosedDateRow): FieldValue {
  if (existingRowField(rows, row.id, PREACH_ROW_BIRTH) !== row.createdAt) return { exists: false };
  const day = existingRowDate(rows, row.id, PREACH_DATE_TARGET);
  return day === undefined ? { exists: false } : { exists: true, value: shownDayOf(day) };
}
