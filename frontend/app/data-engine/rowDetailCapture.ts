import { boundedCapturedActionTime } from './actionClock';
import { isAuthoredStringList } from './authoredStringList';
import { provesStandaloneCreation } from './deletionOrdering';
import { equalValues, object } from './fieldValues';
import { carriesUntouched, openedOn } from './ownSaveLine';
import { matchesRowDetailBirth } from './rowDetailAction';
import { boundedRowId, existingRowField, matchesRowAction, proofRevision } from './rowFieldAction';

import type { ActionTime } from './actionClock';
import type { CommitRequest } from './commits';
import type { RowDetailActions, RowDetailObservation, RowDetailPolicy } from './rowDetailAction';
import type { RowFieldTarget, RowValue } from './rowFieldAction';
import type { DocumentData, FieldChange, ResourceSnapshot } from './types';

export type RowDetailCaptures<Field extends string, Value extends RowValue, Time extends ActionTime | null = ActionTime> = Partial<Record<Field, {
  rowId: string; rowCreatedAt: string; after: Value; time: Time;
}>>;

/** Crossing the creation ACK requires every request, including the create, known to this opening. */
export function followsAcknowledgedCreation(request: CommitRequest, requests: ReadonlyMap<string, CommitRequest>,
  baseline: ResourceSnapshot, knows: (request: CommitRequest) => boolean): boolean {
  const generation = baseline.metadata?.generation;
  if (!generation || baseline.metadata?.deleted || baseline.value?.userId !== request.owner) return false;
  const visited = new Set<string>();
  for (let prior: CommitRequest | undefined = request; prior && !visited.has(prior.id); prior = requests.get(prior.predecessor ?? '')) {
    if (!knows(prior) || prior.owner !== request.owner || !equalValues(prior.baseline.resource, baseline.resource) || prior.atomic
      || prior.baseline.value !== null || prior.baseline.metadata !== null || !prior.value
      || ['cancelled', 'refused', 'conflict'].includes(prior.state)) return false;
    if (prior.predecessor === null) return prior.id === generation && prior.state === 'acknowledged'
      && provesStandaloneCreation(prior);
    visited.add(prior.id);
  }
  return false;
}

export function knownRowDetailPredecessor<Field extends string, Value extends RowValue>(predecessor: CommitRequest | undefined,
  requests: ReadonlyMap<string, CommitRequest>, baseline: ResourceSnapshot, policy: RowDetailPolicy<Field, Value>,
  actionFor: (request: CommitRequest, bridged: boolean) => Pick<RowDetailObservation<Value>, 'rowId' | 'rowCreatedAt' | 'after'> | undefined,
  field: Field, rowId: string, rowCreatedAt: string, value: Value, scope: RowValue | undefined,
  rowsAt: (value: CommitRequest['value']) => unknown = draft => draft?.[policy.target(field).field],
  knows?: (request: CommitRequest) => boolean): string | undefined {
  const visited = new Set<string>();
  const target = policy.target(field);
  let checkedCreation = false;
  // Every row field may follow its own chain across the creation answer; `knows` admits only this opening's requests.
  let bridgeKnows = knows;
  for (let request = predecessor; request && !visited.has(request.id);
    request = request.predecessor ? requests.get(request.predecessor) : undefined) {
    const saved = request.baseline;
    const rows = rowsAt(request.value);
    if (saved.resource.collection !== baseline.resource.collection || saved.resource.id !== baseline.resource.id
      || request.state === 'cancelled' || request.state === 'refused') break;
    if (carriesUntouched(request, document => {
      const carried = rowsAt(document);
      return [existingRowField(carried, rowId, policy.birth), existingRowField(carried, rowId, target), policy.scopes?.(carried, field)?.get(rowId)];
    }) && !actionFor(request, checkedCreation)) {
      visited.add(request.id);
      continue;
    }
    if (existingRowField(rows, rowId, policy.birth) !== rowCreatedAt || !equalValues(existingRowField(rows, rowId, target), value)
      || !equalValues(policy.scopes?.(rows, field)?.get(rowId), scope)) break;
    if (bridgeKnows && (!bridgeKnows(request) || request.atomic || request.owner !== baseline.value?.userId
      || request.state === 'conflict')) bridgeKnows = undefined;
    if (saved.metadata?.generation !== baseline.metadata?.generation) {
      if (!bridgeKnows || (!checkedCreation && !followsAcknowledgedCreation(request, requests, baseline, bridgeKnows))) break;
      checkedCreation = true;
    }
    const authored = actionFor(request, checkedCreation);
    if (authored?.rowId === rowId) return authored.rowCreatedAt === rowCreatedAt && equalValues(authored.after, value) ? request.id : undefined;
    visited.add(request.id);
  }
}

export function captureRowDetailActions<Field extends string, Value extends RowValue, Time extends ActionTime | null>(baseline: ResourceSnapshot, predecessor: CommitRequest | undefined,
  draft: DocumentData | null, captures: RowDetailCaptures<Field, Value, Time> | undefined, records: readonly CommitRequest[],
  policy: RowDetailPolicy<Field, Value>, actionsFor: (request: CommitRequest) => RowDetailActions<Field, Value, Time> | undefined): RowDetailActions<Field, Value, Time> | undefined {
  if (!captures || baseline.resource.collection !== policy.collection || !baseline.metadata || baseline.metadata.deleted) return undefined;
  const { revision: observedRevision } = baseline.metadata;
  const ancestor = predecessor ? predecessor.value : baseline.value;
  const requests = new Map(records.map(request => [request.id, request]));
  const actions = policy.fields.flatMap(field => {
    const capture = captures[field];
    if (!object(capture) || !boundedRowId(capture.rowId)) return [];
    const { rowId } = capture;
    const time = capture.time === null && policy.allowUnclocked ? null : boundedCapturedActionTime(capture.time);
    const target = policy.target(field);
    const beforeRows = ancestor?.[target.field], afterRows = draft?.[target.field];
    const before = existingRowField(beforeRows, rowId, target), after = existingRowField(afterRows, rowId, target);
    const rowCreatedAt = existingRowField(beforeRows, rowId, policy.birth);
    const scopes = policy.scopes?.(beforeRows, field);
    const scope = scopes?.get(rowId);
    if (time === undefined || before === undefined || after === undefined || equalValues(before, after) || !equalValues(after, capture.after) || !rowCreatedAt
      || rowCreatedAt !== capture.rowCreatedAt || rowCreatedAt !== existingRowField(afterRows, rowId, policy.birth)
      || (scopes && (scope === undefined || !equalValues(scope, policy.scopes?.(afterRows, field)?.get(rowId))))) return [];
    const predecessorOperationId = knownRowDetailPredecessor(predecessor, requests, baseline, policy, request => actionsFor(request)?.[field], field, rowId, rowCreatedAt, before, scope);
    return [[field, { rowId, rowCreatedAt, before, after, time, observedRevision,
      ...(predecessorOperationId && { predecessorOperationId }) }]] as const;
  });
  return actions.length ? Object.fromEntries(actions) as RowDetailActions<Field, Value, Time> : undefined;
}

export function matchingRowDetailActions<Field extends string, Value extends RowValue, Time extends ActionTime | null>(changes: FieldChange[],
  actions: RowDetailActions<Field, Value, Time> | undefined, policy: RowDetailPolicy<Field, Value>): RowDetailActions<Field, Value, Time> | undefined {
  if (!actions) return undefined;
  const matching = policy.fields.flatMap(field => {
    const action = actions[field];
    return action && matchesRowDetailBirth(changes, action, policy.birth) && matchesRowAction(changes, action, policy.target(field))
      ? [[field, action]] as const : [];
  });
  return matching.length ? Object.fromEntries(matching) as RowDetailActions<Field, Value, Time> : undefined;
}

/**
 * The rebased copy still carries this edit. A list of items can hold more than the person left in it: another device added beside them.
 * A version chosen in a comparison is exact.
 */
function keepsEdit<Value extends RowValue>(value: Value | undefined, action: RowDetailObservation<Value>, target: RowFieldTarget<Value>): boolean {
  const { before, after } = action;
  if (!target.items || 'reviewed' in action || !isAuthoredStringList(value) || !isAuthoredStringList(before) || !isAuthoredStringList(after)) {
    return equalValues(value, after);
  }
  return after.every(item => before.includes(item) || value.includes(item)) && before.every(item => after.includes(item) || !value.includes(item));
}

export function pendingRowDetailRebases<Field extends string, Value extends RowValue>(record: CommitRequest,
  actions: Partial<Record<Field, RowDetailObservation<Value>>> | undefined, policy: RowDetailPolicy<Field, Value>) {
  if (record.sequence !== 0 || !actions || !record.working.value
    || record.working.metadata?.generation !== record.baseline.metadata?.generation) return [];
  return policy.fields.flatMap(field => {
    const action = actions[field], target = policy.target(field);
    const current = record.working.value?.[target.field], intended = record.intended?.[target.field];
    return action && existingRowField(current, action.rowId, target) !== undefined
      && existingRowField(current, action.rowId, policy.birth) === action.rowCreatedAt
      && existingRowField(intended, action.rowId, policy.birth) === action.rowCreatedAt
      && keepsEdit(existingRowField(intended, action.rowId, target), action, target)
      && equalValues(policy.scopes?.(current, field)?.get(action.rowId), policy.scopes?.(intended, field)?.get(action.rowId))
      ? [{ action, target }] : [];
  });
}

export type SeenRowDetail<Value extends RowValue> = { generation: string; observedRevision: number; rowId: string; before: Value; after: Value; time: ActionTime | null };

/** Preserve the exact displayed row and action even if its current value already matches the click. */
export function captureSeenRowDetail<Field extends string, Value extends RowValue>(baseline: ResourceSnapshot,
  predecessor: CommitRequest | undefined, draft: DocumentData | null, capture: SeenRowDetail<Value> | undefined, records: readonly CommitRequest[],
  field: Field, policy: RowDetailPolicy<Field, Value>, actionFor: (request: CommitRequest) => RowDetailObservation<Value> | undefined,
  acceptsRowId: (value: unknown) => value is string = boundedRowId, allowUnchanged = false): RowDetailObservation<Value> | undefined {
  if (!capture || baseline.resource.collection !== policy.collection || !baseline.metadata || baseline.metadata.deleted
    || capture.generation !== baseline.metadata.generation || !proofRevision(capture.observedRevision)
    || capture.observedRevision > baseline.metadata.revision || !acceptsRowId(capture.rowId)) return undefined;
  const { rowId, before, after, observedRevision } = capture;
  const target = policy.target(field);
  const time = capture.time === null ? null : boundedCapturedActionTime(capture.time);
  if (time === undefined || !target.accepts(before) || !target.accepts(after) || (!allowUnchanged && equalValues(before, after))) return undefined;
  const ancestor = predecessor ? predecessor.value : baseline.value;
  const born = existingRowField(ancestor?.[target.field], rowId, policy.birth);
  if (!born || existingRowField(ancestor?.[target.field], rowId, target) === undefined
    || existingRowField(draft?.[target.field], rowId, policy.birth) !== born
    || !equalValues(existingRowField(draft?.[target.field], rowId, target), after)) return undefined;
  const byId = new Map(records.map(request => [request.id, request]));
  const scope = policy.scopes?.(ancestor?.[target.field], field)?.get(rowId);
  const predecessorOperationId = knownRowDetailPredecessor(predecessor, byId, baseline, policy, request => {
    const action = actionFor(request);
    if (action?.rowId === rowId) return action;
    const opening = openedOn(request, byId);
    const openingRows = opening?.[target.field];
    const sameBirth = existingRowField(request.value?.[target.field], rowId, policy.birth) === born;
    const created = existingRowField(openingRows, rowId, policy.birth) === undefined;
    const enteredScope = policy.causalScopeEntry && scope !== undefined && policy.scopes?.(openingRows, field)?.get(rowId) === undefined;
    return sameBirth && (created || enteredScope) ? { rowId, rowCreatedAt: born, after: before } : undefined;
  }, field, rowId, born, before, scope);
  return { rowId, rowCreatedAt: born, before, after, observedRevision, time, ...(predecessorOperationId && { predecessorOperationId }) };
}
