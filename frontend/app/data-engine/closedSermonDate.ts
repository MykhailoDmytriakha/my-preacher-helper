import { isDateOnlyKey, shownDayOf } from '@/utils/dateOnly';

import { isChurchValue } from './churchFieldValue';
import { existingRowDate, isCapturedDateConflict, matchesDatedRowChange, PREACH_DATE_TARGET, replaceExistingDate } from './datedRowAction';
import { equalValues, object, readField } from './fieldValues';
import { churchIdentity, expandPreachDateNotes, isCapturedPreachDateFieldConflict, PREACH_DATE_FIELDS, PREACH_ROW_BIRTH, preachDateFieldTarget } from './preachDateFieldAction';
import { PREACH_STATUS_TARGET } from './preachStatusAction';
import { boundedRowId, existingRowField, replaceExistingRowField, rowConflictPath } from './rowFieldAction';
import { fillExistingSermonDate, isSermonChurchFill } from './sermonChurchFill';

import type { CommitRequest } from './commits';
import type { PreachDateField } from './preachDateFieldAction';
import type { ConflictDetail, DataCommand, DocumentData, FieldChange, FieldValue, Json } from './types';

type CalendarRowIdentity = { id: string; createdAt: string };

export type ClosedSermonCalendarRow = CalendarRowIdentity & (
  { field: 'date' | 'status' | Exclude<PreachDateField, 'churchCity'> } | { field: 'churchCity'; churchOpening: DocumentData }
);

function confirmedCalendarValue(field: ClosedSermonCalendarRow['field'], value: string | DocumentData | null) {
  // The editor displays absent optional text as an empty input on the same existing row.
  return value === null && (field === 'audience' || field === 'notes' || field === 'churchCity') ? '' : value;
}

export function closedCalendarField(row: ClosedSermonCalendarRow, value: string | DocumentData | null) {
  const { field } = row;
  const target = field === 'date' ? PREACH_DATE_TARGET : field === 'status' ? PREACH_STATUS_TARGET : preachDateFieldTarget(field);
  return { path: rowConflictPath(row.id, target), after: { exists: true, value: confirmedCalendarValue(field, value) }, calendarRow: row };
}

/** A reschedule or clearance can cover one existing entry. A new or replaced row requires recovery. */
function closedSermonDate(change: FieldChange) {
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

/** Both forms append one entry without rewriting older rows. Only the calendar also accepts words. */
export function closedAddedSermonDate(change: FieldChange, calendarStatus?: 'planned' | 'preached') {
  const before = change.before.exists ? change.before.value : [];
  const after = change.after.value;
  if (!change.after.exists || !Array.isArray(before) || !Array.isArray(after)
    || after.length !== before.length + 1 || !equalValues(after.slice(0, -1), before)) return;
  const entry = after[after.length - 1];
  if (!object(entry) || !boundedRowId(entry.id) || !entry.createdAt || typeof entry.createdAt !== 'string'
    || typeof entry.date !== 'string' || !isDateOnlyKey(entry.date) || entry.status !== (calendarStatus ?? 'planned') || !isChurchValue(entry.church)
    || before.some(row => object(row) && row.id === entry.id)) return;
  const { id, createdAt, date, status, church, ...details } = entry;
  const row = { id, createdAt };
  const fields = [closedCalendarField({ ...row, field: 'date' }, date), closedCalendarField({ ...row, field: 'church' }, church),
    closedCalendarField({ ...row, field: 'status' }, status)];
  for (const [field, words] of Object.entries(details)) {
    if (!calendarStatus || (field !== 'audience' && field !== 'notes') || typeof words !== 'string') return;
    fields.push(closedCalendarField({ ...row, field }, words));
  }
  return { row, church, fields };
}

function matchesAddedSermonChurch(entry: NonNullable<ReturnType<typeof closedAddedSermonDate>>, church: FieldValue, fill: unknown): boolean {
  return isSermonChurchFill(fill) && fill.rowId === entry.row.id && fill.rowCreatedAt === entry.row.createdAt
    && equalValues(fill.church, entry.church) && equalValues(church, { exists: true, value: fill.church });
}

/** The form can also change the day of the entry whose previously unnamed church it fills. */
function closedSermonCalendarChurch(change: FieldChange, church: FieldValue, fill: unknown) {
  if (!change.before.exists || !change.after.exists || !church.exists
    || !isSermonChurchFill(fill) || !equalValues(church.value, fill.church)) return;
  const projected = fillExistingSermonDate(change.before.value, fill);
  if (projected === undefined) return;
  const row = { id: fill.rowId, createdAt: fill.rowCreatedAt };
  const opening = readClosedSermonCalendarField(change.before.value, { ...row, field: 'church' });
  const onlyChurch = equalValues(projected, change.after.value);
  const rescheduled = onlyChurch ? undefined : closedSermonDate({ ...change, before: { exists: true, value: projected } });
  if (!onlyChurch && (!rescheduled || !equalValues(rescheduled.row, row))) return;
  return { row, church: fill.church, opening, rescheduled };
}

function isClosedCalendarChurchConflict(conflict: ConflictDetail, fill: NonNullable<ReturnType<typeof closedSermonCalendarChurch>>): boolean {
  return equalValues(conflict.path, rowConflictPath(fill.row.id, preachDateFieldTarget('church')))
    && equalValues(conflict.base, fill.opening) && equalValues(conflict.mine, { exists: true, value: fill.church })
    && conflict.theirs.exists && isChurchValue(conflict.theirs.value);
}

function matchesClosedCalendarDayAction(command: Extract<DataCommand, { kind: 'update' }>, date: ReturnType<typeof closedSermonDate>): boolean {
  const action = command.preachDateAction;
  return action === undefined || Boolean(date && action && action.rowId === date.row.id
    && !action.predecessorOperationId && matchesDatedRowChange(command.changes, action, PREACH_DATE_TARGET));
}

/** Accept only the calendar effects of one closed sermon form and the wire proofs that belong to them. */
export function closedSermonCalendarProof(change: FieldChange | undefined, request: CommitRequest, command: Extract<DataCommand, { kind: 'update' }>) {
  const { sermonChurchFill: fill, preachDateAction: dateAction, sermonTextObservedRevision: textOpening } = command;
  if (!change) {
    if (fill !== undefined || dateAction !== undefined || textOpening !== undefined) return;
    return { fields: [], matchesConflict: () => false };
  }
  const churchValue = readField(request.value ?? {}, ['church']);
  const matchingFill = equalValues(fill, request.sermonChurchFill) ? fill : undefined;
  const church = closedSermonCalendarChurch(change, churchValue, matchingFill);
  const date = church?.rescheduled ?? closedSermonDate(change);
  const added = closedAddedSermonDate(change);
  if (!date && !church && !added) return;
  if (fill !== undefined && !church && !(added && matchesAddedSermonChurch(added, churchValue, matchingFill))) return;
  if (church ? textOpening !== request.baseline.metadata?.revision : textOpening !== undefined) return;
  if (!matchesClosedCalendarDayAction(command, date)) return;
  const fields = added?.fields ?? [
    ...(date ? [closedCalendarField({ ...date.row, field: 'date' }, date.day)] : []),
    ...(church ? [closedCalendarField({ ...church.row, field: 'church' }, church.church)] : []),
  ];
  const matchesConflict = (conflict: ConflictDetail) => Boolean((church && isClosedCalendarChurchConflict(conflict, church))
    || (date && dateAction && isCapturedDateConflict(conflict, dateAction, PREACH_DATE_TARGET)));
  return { fields, matchesConflict };
}

function calendarChurchIdentity(rows: Json | undefined, id: string) {
  return churchIdentity(existingRowField(rows, id, preachDateFieldTarget('church')));
}

function closedDetailRow(field: PreachDateField, row: CalendarRowIdentity, change: FieldChange): ClosedSermonCalendarRow | undefined {
  if (field === 'audience' || field === 'notes') return { ...row, field };
  const opening = calendarChurchIdentity(change.before.value, row.id);
  const unchanged = Boolean(opening && equalValues(opening, calendarChurchIdentity(change.after.value, row.id)));
  if (field === 'churchCity') return opening && unchanged ? { ...row, field, churchOpening: opening } : undefined;
  if (!unchanged) return { ...row, field };
}

/** Prove the exact field capture before projecting it onto the opening row. */
function directCalendarDetail(field: PreachDateField, change: FieldChange, row: CalendarRowIdentity, request: CommitRequest,
  command: Extract<DataCommand, { kind: 'update' }>) {
  const target = preachDateFieldTarget(field);
  const before = existingRowField(change.before.value, row.id, target), after = existingRowField(change.after.value, row.id, target);
  const saved = request.preachDateFieldActions?.[field];
  const wire = field === 'notes' ? expandPreachDateNotes(command) : command.preachDateFieldActions?.[field];
  if (!saved || !wire || wire.rowId !== row.id || wire.rowCreatedAt !== row.createdAt || wire.predecessorOperationId
    || wire.observedRevision !== request.baseline.metadata?.revision || before === undefined || after === undefined
    || equalValues(before, after) || !equalValues(wire.before, before) || !equalValues(wire.after, after)) return;
  const { time: _wireTime, ...sent } = wire;
  const { time: _savedTime, ...captured } = saved;
  const detailRow = closedDetailRow(field, row, change);
  if (!detailRow || !equalValues(sent, captured)) return;
  return { field: closedCalendarField(detailRow, after),
    project: (rows: Json | undefined) => replaceExistingRowField(rows, row.id, after, target),
    matchesConflict: (conflict: ConflictDetail) => isCapturedPreachDateFieldConflict(conflict, { [field]: wire }) };
}

/** Certify only the fields authored together while editing one existing calendar entry. */
export function closedDirectCalendarProof(rowId: string, change: FieldChange, request: CommitRequest, command: Extract<DataCommand, { kind: 'update' }>) {
  const before = change.before.value, after = change.after.value;
  const createdAt = existingRowField(before, rowId, PREACH_ROW_BIRTH);
  if (!change.before.exists || !change.after.exists || !createdAt || existingRowField(after, rowId, PREACH_ROW_BIRTH) !== createdAt) return;
  const row = { id: rowId, createdAt };
  const details = PREACH_DATE_FIELDS.flatMap(key => {
    const captured = directCalendarDetail(key, change, row, request, command);
    return captured ? [captured] : [];
  });
  if (Object.keys(command.preachDateFieldActions ?? {}).length !== details.length) return;
  const observedRevision = details.length ? request.baseline.metadata?.revision : undefined;
  if (command.sermonTextObservedRevision !== observedRevision) return;
  const projected = details.reduce((rows, detail) => detail.project(rows), before);
  const dateChange = equalValues(projected, after) ? undefined : { ...change, before: { exists: true, value: projected } };
  const date = dateChange && closedSermonDate(dateChange);
  if ((dateChange && date?.row.id !== rowId) || !matchesClosedCalendarDayAction(command, date)) return;
  const fields = [...(date ? [closedCalendarField({ ...row, field: 'date' }, date.day)] : []), ...details.map(({ field }) => field)];
  const timePaths = [
    ...(date ? [['preachDateAction', 'time']] : []),
    ...details.map(({ field }) => ['preachDateFieldActions', field.calendarRow.field, 'time']),
  ];
  const matchesConflict = (conflict: ConflictDetail) => (date && command.preachDateAction
    && isCapturedDateConflict(conflict, command.preachDateAction, PREACH_DATE_TARGET)) || details.some(detail => detail.matchesConflict(conflict));
  return { fields, timePaths, matchesConflict };
}

export function readClosedSermonCalendarField(rows: Json | undefined, row: ClosedSermonCalendarRow): FieldValue {
  if (existingRowField(rows, row.id, PREACH_ROW_BIRTH) !== row.createdAt) return { exists: false };
  if (row.field === 'churchCity' && !equalValues(row.churchOpening, calendarChurchIdentity(rows, row.id))) return { exists: false };
  if (row.field === 'date') {
    const day = existingRowDate(rows, row.id, PREACH_DATE_TARGET);
    return day === undefined ? { exists: false } : { exists: true, value: shownDayOf(day) };
  }
  const value = row.field === 'status' ? existingRowField(rows, row.id, PREACH_STATUS_TARGET)
    : existingRowField(rows, row.id, preachDateFieldTarget(row.field));
  return value === undefined ? { exists: false } : { exists: true, value: confirmedCalendarValue(row.field, value) };
}
