import { isDateOnlyKey, shownDayOf } from '@/utils/dateOnly';

import { isChurchValue } from './churchFieldValue';
import { existingRowDate, PREACH_DATE_TARGET, replaceExistingDate } from './datedRowAction';
import { equalValues, object } from './fieldValues';
import { PREACH_ROW_BIRTH, preachDateFieldTarget } from './preachDateFieldAction';
import { PREACH_STATUS_TARGET } from './preachStatusAction';
import { boundedRowId, existingRowField, rowConflictPath } from './rowFieldAction';
import { fillExistingSermonDate, isSermonChurchFill } from './sermonChurchFill';

import type { ConflictDetail, FieldChange, FieldValue, Json } from './types';

export type ClosedSermonCalendarRow = { id: string; createdAt: string; field: 'date' | 'church' | 'status' };

export function closedCalendarField(row: Omit<ClosedSermonCalendarRow, 'field'>, field: ClosedSermonCalendarRow['field'], value: Json) {
  const target = field === 'date' ? PREACH_DATE_TARGET : field === 'church' ? preachDateFieldTarget('church') : PREACH_STATUS_TARGET;
  return { path: rowConflictPath(row.id, target), after: { exists: true, value }, calendarRow: { ...row, field } };
}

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

/** The sermon form appends one planned entry with these defaults and leaves every earlier row intact. */
export function closedAddedSermonDate(change: FieldChange) {
  const before = change.before.exists ? change.before.value : [];
  const after = change.after.value;
  if (!change.after.exists || !Array.isArray(before) || !Array.isArray(after)
    || after.length !== before.length + 1 || !equalValues(after.slice(0, -1), before)) return;
  const entry = after[after.length - 1];
  if (!object(entry) || !boundedRowId(entry.id) || !entry.createdAt || typeof entry.createdAt !== 'string'
    || typeof entry.date !== 'string' || !isDateOnlyKey(entry.date) || entry.status !== 'planned' || !isChurchValue(entry.church)
    || before.some(row => object(row) && row.id === entry.id)) return;
  const { id, createdAt, date, status, church } = entry;
  if (!equalValues(entry, { id, createdAt, date, status, church })) return;
  return { row: { id, createdAt }, day: date, status, church };
}

export function matchesAddedSermonChurch(entry: NonNullable<ReturnType<typeof closedAddedSermonDate>>, church: FieldValue, fill: unknown): boolean {
  return isSermonChurchFill(fill) && fill.rowId === entry.row.id && fill.rowCreatedAt === entry.row.createdAt
    && equalValues(fill.church, entry.church) && equalValues(church, { exists: true, value: fill.church });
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
  if (row.field === 'date') {
    const day = existingRowDate(rows, row.id, PREACH_DATE_TARGET);
    return day === undefined ? { exists: false } : { exists: true, value: shownDayOf(day) };
  }
  const value = row.field === 'church' ? existingRowField(rows, row.id, preachDateFieldTarget('church'))
    : existingRowField(rows, row.id, PREACH_STATUS_TARGET);
  return value === undefined ? { exists: false } : { exists: true, value };
}
