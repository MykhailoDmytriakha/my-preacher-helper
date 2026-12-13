import { shownDayOf } from '@/utils/dateOnly';
import { explicitPreachedFlag } from '@/utils/preachDateStatus';

import { closedAddedSermonDate, closedCalendarField, closedDirectCalendarProof } from './closedSermonDate';
import { existingRowDate, PREACH_DATE_TARGET } from './datedRowAction';
import { equalValues, readField } from './fieldValues';
import { isCapturedPreachStatusConflict, matchingPreachStatusActions, replacePreachStatuses } from './preachStatusAction';

import type { CommitRequest } from './commits';
import type { plainPreachDateSave } from './datedRowAction';
import type { PreachStatusAction } from './preachStatusAction';
import type { ConflictDetail, DataCommand, FieldChange, FieldValue } from './types';

type CalendarAction = NonNullable<ReturnType<typeof plainPreachDateSave>>;
type Update = Extract<DataCommand, { kind: 'update' }>;
const withoutTime = ({ time: _time, ...action }: PreachStatusAction) => action;

function hasDayOrDetailActions(command: Update) {
  return command.preachDateAction !== undefined || command.preachDateFieldActions !== undefined || command.sermonTextObservedRevision !== undefined;
}

function closedStatusSave(action: CalendarAction, change: FieldChange, request: CommitRequest, command: Update) {
  const actions = command.preachStatusActions;
  const before = change.before.value;
  if (!actions?.length || !Array.isArray(before) || !request.preachStatusActions
    || !equalValues(actions.map(withoutTime), request.preachStatusActions.map(withoutTime))
    || actions.some(item => item.predecessorOperationId || !item.rowCreatedAt || item.observedRevision !== request.baseline.metadata?.revision)
    || matchingPreachStatusActions([change], actions).length !== actions.length) return;
  // Unmark covers every opening entry, even one that was already planned. An added day belongs to a later Save.
  if (action.kind === 'unmark') {
    if (actions.length !== before.length || new Set(actions.map(item => item.rowId)).size !== actions.length
      || actions.some(item => item.after !== 'planned')) return;
  } else if (action.kind !== 'mark' || actions.length !== 1 || actions[0].after !== 'preached'
    || (action.rowId !== 'new' && action.rowId !== actions[0].rowId)) return;
  const projected = replacePreachStatuses({ preachDates: before }, actions, 'after').preachDates;
  const details = action.kind === 'mark'
    ? closedDirectCalendarProof(actions[0].rowId, { ...change, before: { exists: true, value: projected } }, request, command)
    : undefined;
  if (action.kind === 'mark' && !details) return;
  if (action.kind === 'unmark' && (!equalValues(projected, change.after.value) || hasDayOrDetailActions(command))) return;

  const fields = [];
  for (const { rowId: id, rowCreatedAt: createdAt, after } of actions) {
    const day = existingRowDate(change.after.value, id, PREACH_DATE_TARGET);
    if (day === undefined || (day === '' && after === 'preached')) return;
    // A preached status on a rescheduled day is not confirmation of the day the person saw.
    fields.push(closedCalendarField({ id, createdAt, field: 'date' }, shownDayOf(day)),
      closedCalendarField({ id, createdAt, field: 'status' }, after));
  }
  fields.push(...(details?.fields ?? []).filter(item => item.calendarRow.field !== 'date'));
  const timePaths = [...actions.map((_, index) => ['preachStatusActions', String(index), 'time']), ...(details?.timePaths ?? [])];
  const matchesConflict = (conflict: ConflictDetail) => isCapturedPreachStatusConflict(conflict, actions) || details?.matchesConflict(conflict);
  return { fields, timePaths, matchesConflict };
}

/** The legacy flag is a projection of the dates. Prove the submitted projection, then compare only the affected entries. */
export function closedCalendarSave(action: CalendarAction, stage: readonly FieldValue[], changes: FieldChange[], request: CommitRequest, command: Update) {
  const change = changes.find(item => equalValues(item.path, ['preachDates']));
  const flag = changes.find(item => equalValues(item.path, ['isPreached']));
  if (!change || changes.length !== (flag ? 2 : 1) || !equalValues(stage[0], change.after)
    || !equalValues(stage[1], readField(request.value ?? {}, ['isPreached']))
    || (flag && (!flag.after.exists || flag.after.value !== explicitPreachedFlag(change.after.value, false)))) return;
  if (command.preachStatusActions !== undefined) return closedStatusSave(action, change, request, command);
  if (action.kind === 'edit') return closedDirectCalendarProof(action.rowId, change, request, command);
  if (action.kind !== 'add' && !(action.kind === 'mark' && action.rowId === 'new')) return;
  if (hasDayOrDetailActions(command)) return;
  const added = closedAddedSermonDate(change, action.kind === 'add' ? 'planned' : 'preached');
  if (added) return { fields: added.fields, timePaths: [], matchesConflict: () => false };
}
