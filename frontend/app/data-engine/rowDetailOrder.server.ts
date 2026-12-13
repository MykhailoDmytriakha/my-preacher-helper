import { createHash } from 'node:crypto';

import { boundedActionTime, compareActionTime } from './actionClock';
import { documentProofHeadroom } from './documentProofBudget.server';
import { commandFingerprint, equalValues, object } from './fieldValues';
import { hasUnseenRowText, matchesRowDetailBirth, replacedRowDetail, rowDetailConflict, sameRowText } from './rowDetailAction';
import { boundedRowId, existingRowField, existingRowFields, isRowChange, proofRevision, replaceExistingRowField } from './rowFieldAction';
import { orderConcurrentRowField, readRowObservation, uncertainRowChange } from './rowFieldOrder.server';

import type { ActionTime } from './actionClock';
import type { RowDetailAction, RowDetailHistoryEntry, RowDetailPolicy } from './rowDetailAction';
import type { RowFieldTarget, RowValue } from './rowFieldAction';
import type { ConflictDetail, DataCommand, ResourceSnapshot } from './types';

const MAX_PROOFS = 32;
/** Evidence written after this one may need up to 256 KiB, see tagProofStorage. The times of evicted writes yield to it. */
const EVICTED_TIME_RESERVE = 256 * 1024;

type Update = Extract<DataCommand, { kind: 'update' }>;
type RepairSource = { digest: string; revision: number };
type Proof = RepairSource & {
  rowId: string;
  time: ActionTime | null;
  retainedChoiceTime?: ActionTime;
  /** Two saves put this value here in an unknown order, both within this interval. Neither may be followed as the writer. */
  repeatTime?: ActionTime;
  operationId: string;
  causal?: true;
  repairs?: RepairSource[];
  valueRevision?: number;
  previousRevision?: number;
  queueDigest?: string;
  /** A section was added by this queue. It has not had a result entered or cleared since. */
  creationQueueDigest?: string;
  priorFrames?: string[];
};
type RowRepair<Value extends RowValue> = { before: Value; after: Value };
const MAX_REPAIR_SOURCES = 4;
const MAX_PRIOR_FRAMES = 8;
const proofDigest = (value: unknown): value is string => typeof value === 'string' && /^[a-zA-Z0-9_-]{43}$/.test(value);
type FieldPlan<Field extends string, Value extends RowValue> = {
  command: Update;
  stamp?: RowDetailAction<Value>;
  displaced?: RowDetailHistoryEntry<Field, Value>;
  uncertain?: ConflictDetail;
  sameValueWithoutOrder?: string;
  /**
   * The edit repeats the saved value, but neither saw nor followed the save that put it there, and the clocks leave their order
   * unknown. The repeat is recorded at its new revision without giving either operation authority over a queued continuation.
   * See BUG-20261204-own-chain-accepts-older-words-over-identical-later-edit.
   */
  ambiguousSameValue?: true;
  timedSameValue?: RowDetailAction<Value>;
  reaffirmedWithoutTime?: string;
  supersededSameValue?: string;
  rebasedRepair?: string;
};

function digest(born: string, value: RowValue, scope?: RowValue): string {
  // The original group proof has this exact wire digest. New scoped or object values use a stable key.
  const key = scope === undefined && !object(value) ? JSON.stringify([born, value]) : commandFingerprint([born, value, scope ?? null]);
  return createHash('sha256').update(key).digest('base64url');
}

function readProofs(raw: unknown, key: string, field: string) {
  const all = object(raw) ? raw[key] : undefined;
  const stored = object(all) ? all[field] : undefined;
  const floor = object(stored) && proofRevision(stored.floor) ? stored.floor : 0;
  const proofs = object(stored) && Array.isArray(stored.proofs) ? stored.proofs : [];
  const values = proofs.slice(0, MAX_PROOFS).flatMap((item): Proof[] => {
    if (!object(item) || !boundedRowId(item.rowId) || !proofRevision(item.revision)
      || typeof item.operationId !== 'string' || !proofDigest(item.digest)) return [];
    const time = item.time === null ? null : boundedActionTime(item.time);
    const retainedChoiceTime = time === null ? boundedActionTime(item.retainedChoiceTime) : undefined;
    const repeatTime = time === null ? boundedActionTime(item.repeatTime) : undefined;
    const repairs = Array.isArray(item.repairs) ? item.repairs.slice(0, MAX_REPAIR_SOURCES).flatMap(repair =>
      object(repair) && proofDigest(repair.digest) && proofRevision(repair.revision) ? [{ digest: repair.digest, revision: repair.revision }] : []) : [];
    return time !== undefined ? [{ rowId: item.rowId, digest: item.digest, revision: item.revision, time, operationId: item.operationId,
      ...(retainedChoiceTime && { retainedChoiceTime }), ...(repeatTime && { repeatTime }),
      ...(item.causal === true && { causal: true as const }), ...(repairs.length && { repairs }),
      ...(proofRevision(item.previousRevision) && item.previousRevision < item.revision && { previousRevision: item.previousRevision }),
      ...(proofRevision(item.valueRevision) && item.valueRevision <= item.revision && { valueRevision: item.valueRevision }),
      ...(proofDigest(item.queueDigest) && { queueDigest: item.queueDigest }),
      ...(proofDigest(item.creationQueueDigest) && { creationQueueDigest: item.creationQueueDigest }),
      ...(Array.isArray(item.priorFrames) && item.priorFrames.length <= MAX_PRIOR_FRAMES && item.priorFrames.every(proofDigest)
        && { priorFrames: item.priorFrames }) }] : [];
  });
  return { values, floor, evicted: rowEvictions(object(stored) ? stored.evictions : undefined, floor) };
}
type StoredProofs = ReturnType<typeof readProofs>;

/**
 * The last write of a row whose full proof made room for newer rows. `operationId` names it when its order was known. A known
 * time stays with the digest of the value it left, and they are only evidence together: the time says when this value was
 * written, and nothing about a value that replaced it without a proof. A time without a name is the `repeatTime` of equal saves.
 * An untimed choice does not keep its `retainedChoiceTime` here: a late edit of it still asks.
 */
type Eviction = { revision: number; operationId?: string; time?: ActionTime; digest?: string };
type EvictedRow = Eviction & { rowId: string };

/** Old metadata only recorded a field-wide floor. Keep that uncertainty until an opening has seen it. */
function rowEvictions(value: unknown, floor: number) {
  const rows = new Map<string, Eviction>();
  if (!object(value) || !Array.isArray(value.rows) || (value.untracked !== 0 && !proofRevision(value.untracked))
    || value.untracked > floor) return { untracked: floor, rows };
  for (const entry of value.rows) {
    if (!object(entry) || !boundedRowId(entry.rowId) || !proofRevision(entry.revision) || entry.revision > floor) {
      return { untracked: floor, rows: new Map<string, Eviction>() };
    }
    const time = boundedActionTime(entry.time);
    if (entry.revision >= (rows.get(entry.rowId)?.revision ?? 0)) rows.set(entry.rowId, { revision: entry.revision,
      ...(typeof entry.operationId === 'string' && { operationId: entry.operationId }),
      ...(time && proofDigest(entry.digest) && { time, digest: entry.digest }) });
  }
  return { untracked: value.untracked, rows };
}

function retainRowEvictions(evicted: StoredProofs['evicted'], dropped: readonly Proof[], active: readonly Proof[], live: Set<string>) {
  const rows = new Map(evicted.rows);
  for (const { rowId, revision, operationId, time: written, repeatTime, causal, digest: value } of dropped) {
    const time = written ?? repeatTime;
    if (revision >= (rows.get(rowId)?.revision ?? 0)) {
      rows.set(rowId, { revision, ...((written || causal) && { operationId }), ...(time && { time, digest: value }) });
    }
  }
  for (const { rowId } of active) rows.delete(rowId);
  return { untracked: evicted.untracked,
    rows: [...rows].filter(([id]) => live.has(id)).map(([rowId, eviction]): EvictedRow => ({ rowId, ...eviction })) };
}

const withoutTime = ({ rowId, revision, operationId }: EvictedRow): EvictedRow => ({ rowId, revision, ...(operationId !== undefined && { operationId }) });

/** The proof of the write that put this value here: the full one, or what its eviction kept of it. */
function matchingProof({ values, evicted }: StoredProofs, rowId: string, born: string, value: RowValue, scope: RowValue | undefined,
  revision: number): Proof | undefined {
  const key = digest(born, value, scope);
  const proof = values.find(item => item.rowId === rowId && item.revision <= revision && item.digest === key);
  if (proof || values.some(item => item.rowId === rowId)) return proof;
  const last = evicted.rows.get(rowId);
  if (!last?.time || last.digest !== key || last.revision > revision) return undefined;
  const { time, operationId } = last;
  return { rowId, digest: key, revision: last.revision,
    // Equal saves in an unknown order have no writer to follow. Only an edit outside their interval is ordered.
    ...(operationId === undefined ? { time: null, repeatTime: time, operationId: '' } : { time, operationId }) };
}

type ProofIdentity = Pick<RowDetailPolicy<string, RowValue>, 'proofs' | 'proofRowId'>;
const proofRowId = (policy: ProofIdentity, rowId: string) => policy.proofRowId?.(rowId) ?? rowId;

export function readRowDetailProofState(raw: unknown, policy: ProofIdentity, field: string,
  rowId: string, born: string, value: RowValue, scope: RowValue | undefined, revision: number) {
  const stored = readProofs(raw, policy.proofs, field);
  const id = proofRowId(policy, rowId);
  const proof = matchingProof(stored, id, born, value, scope, revision);
  if (!proof && stored.values.some(item => item.rowId === id)) return { proof, floor: Math.min(stored.floor, revision) };
  const { untracked, rows } = stored.evicted;
  const last = rows.get(id);
  return { proof, floor: Math.min(Math.max(untracked, last?.revision ?? 0), revision), evictedOperationId: last?.operationId };
}

export function readRowDetailProof(raw: unknown, policy: ProofIdentity, field: string,
  rowId: string, born: string, value: RowValue, scope: RowValue | undefined, revision: number) {
  return readRowDetailProofState(raw, policy, field, rowId, born, value, scope, revision).proof;
}

/**
 * Whether the write that left this row at `current` was a server repair of the value `source`, and nobody has written the row since.
 * The proof of the row names the digest of the value it stands at; a repair keeps the digest of the value it took the row away from.
 * A proof that made room for newer rows keeps no repairs: then nothing is known, and the answer is no.
 */
export function wasRepairedFrom(raw: unknown, policy: ProofIdentity, field: string, rowId: string, born: string,
  current: RowValue, source: RowValue, revision: number): boolean {
  const proof = readRowDetailProof(raw, policy, field, rowId, born, current, undefined, revision);
  const key = digest(born, source);
  return Boolean(proof?.repairs?.some(repair => repair.digest === key && repair.revision <= revision));
}

export function rowDetailPreviousValues(raw: unknown, policy: { proofs: string }, field: string,
  rowId: string, born: string, value: RowValue, revision: number) {
  const proof = readRowDetailProof(raw, policy, field, rowId, born, value, undefined, revision);
  return proof?.priorFrames && ((earlier: RowValue) => proof.priorFrames!.includes(digest(born, earlier))
    ? { revision: proof.revision, time: null } : undefined);
}

export function followsQueuedRowDetail(proof: Proof, predecessorOperationId: unknown, queueDigest: string | undefined): boolean {
  return Boolean(queueDigest && proof.queueDigest === queueDigest && proof.causal && proof.operationId === predecessorOperationId);
}

/** An old request showing a never-repeated frame must have opened during that frame. */
export function continuousRowDetailFrame(proof: Proof | undefined): boolean {
  const previous = proof?.priorFrames;
  return Boolean(proof && previous && !previous.includes(proof.digest));
}

export function needsLegacyRowDetailOpeningReview(raw: unknown, policy: ProofIdentity, field: string,
  rowId: string, born: string, value: RowValue, revision: number): boolean {
  const stored = readProofs(raw, policy.proofs, field);
  const proof = matchingProof(stored, proofRowId(policy, rowId), born, value, undefined, revision);
  // An evicted creation proof alone cannot hide a change back to the opening.
  return proof ? !continuousRowDetailFrame(proof) : stored.floor > 1;
}

function nextPriorFrames(prior: Proof | undefined, hasOpening: boolean, changed: boolean): string[] | undefined {
  if (!hasOpening) return [];
  const frames = prior?.priorFrames;
  if (!prior || !frames || !changed || frames.includes(prior.digest)) return frames;
  // Once the complete history is unknown, an old request cannot prove when it saw this frame.
  return frames.length < MAX_PRIOR_FRAMES ? [...frames, prior.digest] : undefined;
}

function orderField<Field extends string, Value extends RowValue>(command: Update, current: ResourceSnapshot, raw: unknown, serverMs: number,
  field: Field, policy: RowDetailPolicy<Field, Value>, submitted: unknown, queueDigest?: string, knownOpeningRow?: string): FieldPlan<Field, Value> {
  const target = policy.target(field);
  const revision = current.metadata!.revision;
  const unseen = policy.compareUnseenText && object(submitted) && hasUnseenRowText(submitted, revision);
  const evidence = readRowObservation(command, submitted, target, serverMs, {
    allowUnclocked: policy.allowUnclocked,
    acceptsRowId: policy.acceptsRowId,
    allowUnchanged: after => Boolean(unseen || policy.allowUnchanged?.(field, after)),
  });
  if (!evidence || policy.validAfter?.(field, evidence.after) === false || evidence.observedRevision > revision || !object(submitted) || !policy.birth.accepts(submitted.rowCreatedAt)) return { command };
  const action = { ...evidence, rowCreatedAt: submitted.rowCreatedAt };
  if (!matchesRowDetailBirth(command.changes, action, policy.birth)) return { command };
  const replacement = replacedRowDetail(current, action, target, policy.birth);
  if (replacement) return { command, uncertain: replacement };
  const rows = current.value?.[target.field];
  const value = existingRowField(rows, action.rowId, target);
  if (value === undefined || existingRowField(rows, action.rowId, policy.birth) !== action.rowCreatedAt) return { command };
  const scopes = policy.scopes?.(rows, field);
  const scope = scopes?.get(action.rowId);
  if (scopes) {
    const change = command.changes.find(item => isRowChange(item, target));
    const beforeScope = policy.scopes?.(change?.before.value, field)?.get(action.rowId);
    const afterScope = policy.scopes?.(change?.after.value, field)?.get(action.rowId);
    if (beforeScope === undefined || !equalValues(beforeScope, afterScope)) return { command };
    if (!equalValues(beforeScope, scope)) {
      return { command, ...(!equalValues(value, action.after) && { uncertain: rowDetailConflict(action, target, value) }) };
    }
  }
  if (policy.mergesIndependently?.(action.before, action.after, value)) return { command };
  if (unseen && sameRowText(action.before, action.after)) {
    // Undo to the displayed opening leaves the already received field alone.
    const changes = command.changes.map(change => isRowChange(change, target) ? {
      ...change, after: { ...change.after, value: replaceExistingRowField(change.after.value, action.rowId, action.before, target) },
    } : change);
    return { command: { ...command, changes } };
  }
  if (policy.needsChoice?.(field, action.before, action.after, value)) {
    return { command, uncertain: rowDetailConflict(action, target, value) };
  }
  const { proof: previous, floor, evictedOperationId } = readRowDetailProofState(raw, policy, field, action.rowId, action.rowCreatedAt, value, scope, revision);
  const unobserved = previous && previous.revision > action.observedRevision;
  const matchesOpening = equalValues(value, action.before);
  // The full proof made room for other rows, but the write this edit continues is still known to be the last one.
  const followsEvicted = !previous && matchesOpening && evictedOperationId !== undefined && evictedOperationId === submitted.predecessorOperationId;
  const proofEvicted = !previous && !followsEvicted && action.observedRevision < floor;
  if (unseen && !sameRowText(value, action.before) && !sameRowText(value, action.after)) {
    const previousTime = previous?.time ?? previous?.retainedChoiceTime;
    const storedWins = unobserved && action.time && previousTime && compareActionTime(action.time, previousTime) < 0;
    if (!storedWins) return { command, uncertain: rowDetailConflict(action, target, value) };
  }
  const followsPredecessor = unobserved && (previous.time || (policy.allowUnclocked && previous.causal)) && matchesOpening
    && previous.operationId === submitted.predecessorOperationId;
  if (policy.requireObserved) {
    // The row revision still detects a competing write that returned to the opening value.
    const unknown = !previous && action.observedRevision < revision;
    const continues = previous && followsQueuedRowDetail(previous, submitted.predecessorOperationId, queueDigest);
    return unknown || !matchesOpening || (unobserved && !continues)
      ? { command, uncertain: rowDetailConflict(action, target, value) } : { command };
  }

  const sameIntent = equalValues(action.before, action.after);
  const openingDigest = previous?.repairs && digest(action.rowCreatedAt, action.before, scope);
  const throughRepair = openingDigest && previous?.repairs?.some(repair =>
    repair.digest === openingDigest && repair.revision > action.observedRevision && repair.revision <= revision);
  const followsRepair = throughRepair && unobserved && previous.operationId === submitted.predecessorOperationId;
  if (throughRepair && (!unobserved || followsRepair)) {
    // The exact shown link was transformed by the outline. The transform has no action time of its own.
    const changes = command.changes.map(change => isRowChange(change, target) ? {
      ...change,
      before: { ...change.before, value: replaceExistingRowField(change.before.value, action.rowId, value, target) },
    } : change);
    return { command: { ...command, changes }, rebasedRepair: action.rowId,
      ...(action.time ? { stamp: { ...action, time: action.time } } : equalValues(value, action.after) && { sameValueWithoutOrder: action.rowId }) };
  }

  if (policy.atomicChoice && !unobserved && !equalValues(value, action.before) && !equalValues(value, action.after)) {
    return { command, uncertain: rowDetailConflict(action, target, value) };
  }
  if (proofEvicted && equalValues(value, action.before) && !equalValues(value, action.after)) {
    return { command, uncertain: uncertainRowChange(action, target) };
  }
  if (sameIntent && !unobserved && !equalValues(value, action.after)) {
    return { command, uncertain: rowDetailConflict(action, target, value) };
  }
  if (proofEvicted && equalValues(value, action.after)) {
    // The same words again, after the proof of their last write made room for other rows. Whoever wrote them last, that earlier
    // operation is no longer the only one: record the repeat, so that nothing queued behind either of them continues in silence.
    return { command, sameValueWithoutOrder: action.rowId, ambiguousSameValue: true,
      ...(action.time && { timedSameValue: { ...action, time: action.time } }) };
  }
  if (!action.time) {
    if (followsPredecessor) return { command, ...(sameIntent && { sameValueWithoutOrder: action.rowId }) };
    if ((unobserved || proofEvicted) && !equalValues(value, action.after)) {
      return { command, uncertain: rowDetailConflict(action, target, value) };
    }
    return { command, ...((unobserved || sameIntent) && equalValues(value, action.after) && { sameValueWithoutOrder: action.rowId,
      ...(unobserved && { ambiguousSameValue: true as const }) }) };
  }
  const timed = { ...action, time: action.time };
  if (unobserved) {
    if (followsPredecessor) return { command, stamp: timed };
    return orderUnobservedRowDetail(command, timed, field, target, value, previous, scope, policy.atomicChoice);
  }
  // The edit saw the last write of this row, though its full proof is gone: it becomes the writer others have to follow.
  const sawEvicted = matchesOpening && evictedOperationId !== undefined && action.observedRevision >= floor;
  const matchesKnownOpening = knownOpeningRow === action.rowId && matchesOpening;
  return { command, ...((sameIntent || !equalValues(value, action.after))
    && (previous || followsEvicted || sawEvicted || action.observedRevision === revision || matchesKnownOpening) ? { stamp: timed } : {}) };
}

function orderUnobservedRowDetail<Field extends string, Value extends RowValue>(command: Update, action: RowDetailAction<Value>,
  field: Field, target: RowFieldTarget<Value>, value: Value, previous: Proof, scope?: RowValue, atomicChoice?: true): FieldPlan<Field, Value> {
  // An untimed choice of the same value cannot authorize a later overwrite by time.
  // A proved earlier edit still loses to the known action that chose this value.
  const retained = previous.retainedChoiceTime;
  const time = retained && compareActionTime(action.time, retained) < 0 ? retained : previous.time ?? previous.repeatTime ?? null;
  const ordered = orderConcurrentRowField(command, action, target, { value, time });
  if (ordered.displaced) return { command: ordered.command, displaced: { ...ordered.displaced, field, rowCreatedAt: action.rowCreatedAt, ...(scope != null && { scope }) },
    ...(ordered.chronology > 0 ? { stamp: action } : {}) };
  if (ordered.chronology > 0) return { command, stamp: action };
  if (ordered.chronology < 0 && equalValues(value, action.after)) return { command, supersededSameValue: action.rowId };
  if (!ordered.chronology && equalValues(value, action.after)) {
    return { command, sameValueWithoutOrder: action.rowId, timedSameValue: action, ambiguousSameValue: true };
  }
  if (!ordered.chronology && (atomicChoice || equalValues(action.before, action.after))) return { command, uncertain: rowDetailConflict(action, target, value) };
  if (!ordered.chronology && equalValues(value, action.before)) return { command, uncertain: uncertainRowChange(action, target) };
  return { command };
}

function submissions<Field extends string, Value extends RowValue>(command: Update, field: Field, policy: RowDetailPolicy<Field, Value>): readonly unknown[] {
  if (policy.submissions) return policy.submissions(command, field);
  const raw: unknown = Reflect.get(command, policy.actions);
  if (policy.repeatedFields?.includes(field)) {
    if (!Array.isArray(raw)) return [];
    const byId = new Map<string, unknown>();
    for (const action of raw) {
      if (!object(action) || !(policy.acceptsRowId ?? boundedRowId)(action.rowId)) continue;
      // Ambiguous intent for one row is never evidence of its chronology.
      byId.set(action.rowId, byId.has(action.rowId) ? undefined : action);
    }
    return [...byId.values()].filter(action => action !== undefined);
  }
  const single = object(raw) ? raw[field] : undefined;
  return single === undefined ? [] : [single];
}

export function orderRowDetails<Field extends string, Value extends RowValue>(command: DataCommand, current: ResourceSnapshot,
  raw: unknown, serverMs: number, policy: RowDetailPolicy<Field, Value>, queueDigest?: string, knownOpeningRow?: string) {
  const fields = new Map<Field, FieldPlan<Field, Value>[]>();
  if (command.resource.collection === policy.collection && command.kind === 'update' && current.metadata && !current.metadata.deleted
    && command.generation === current.metadata.generation) {
    let ordered: Update = command;
    for (const field of policy.fields) {
      const plans: FieldPlan<Field, Value>[] = [];
      for (const submitted of submissions(ordered, field, policy)) {
        const plan: FieldPlan<Field, Value> = orderField(ordered, current, raw, serverMs, field, policy, submitted, queueDigest, knownOpeningRow);
        plans.push(plan);
        ordered = plan.command;
      }
      if (plans.length) fields.set(field, plans);
    }
    command = ordered;
  }
  const plans = [...fields.values()].flat();
  return { command, fields, displaced: plans.flatMap(plan => plan.displaced ?? []), uncertain: plans.flatMap(plan => plan.uncertain ?? []) };
}

export type RowDetailOrder<Field extends string, Value extends RowValue> = ReturnType<typeof orderRowDetails<Field, Value>>;

export function metadataAfterRowDetails<Field extends string, Value extends RowValue>(snapshot: ResourceSnapshot,
  raw: Record<string, unknown> | undefined, policy: RowDetailPolicy<Field, Value>, order?: ReturnType<typeof orderRowDetails<Field, Value>>,
  repairs?: ReadonlyMap<string, RowRepair<Value>>, queueDigest?: string) {
  const metadata = snapshot.metadata;
  if (!metadata || !snapshot.value || snapshot.resource.collection !== policy.collection) return metadata;
  const rows = snapshot.value[policy.birth.field], oldRows = raw?.[policy.birth.field];
  const births = existingRowFields(rows, policy.birth), previousBirths = existingRowFields(oldRows, policy.birth);
  const proofs = Object.fromEntries(policy.fields.flatMap(field => {
    const target = policy.target(field);
    const current = existingRowFields(rows, target), previous = existingRowFields(oldRows, target);
    const currentScopes = policy.scopes?.(rows, field), previousScopes = policy.scopes?.(oldRows, field);
    const stored = readProofs(raw?._dataEngine, policy.proofs, field);
    const plans = order?.fields.get(field) ?? [];
    const stamps = new Map(plans.flatMap(plan => plan.stamp ? [[plan.stamp.rowId, plan.stamp] as const] : []));
    const reaffirmations = new Set(plans.map(plan => plan.reaffirmedWithoutTime));
    const timedChoices = new Map(plans.flatMap(({ timedSameValue }) =>
      timedSameValue ? [[timedSameValue.rowId, timedSameValue] as const] : []));
    const unordered = new Set(plans.map(plan => plan.sameValueWithoutOrder ?? plan.reaffirmedWithoutTime));
    const ambiguousRepeats = new Set(plans.filter(plan => plan.ambiguousSameValue).map(plan => plan.sameValueWithoutOrder));
    const proofIds = policy.proofRowId && new Map([...current.keys()].map(rowId => [proofRowId(policy, rowId), rowId]));
    const updated = [...current].flatMap(([rowId, value]): Proof[] => {
      const born = births.get(rowId);
      const proofId = proofRowId(policy, rowId);
      if (value === undefined || born === undefined || !boundedRowId(proofId) || !metadata.operationId) return [];
      const scope = currentScopes?.get(rowId);
      const stamp = stamps.get(rowId);
      const time = stamp?.rowCreatedAt === born && equalValues(stamp.after, value) ? stamp.time : null;
      const changed = !equalValues(previous.get(rowId), value) || previousBirths.get(rowId) !== born;
      const repair = repairs?.get(rowId);
      if (repair && !time && previousBirths.get(rowId) === born && equalValues(previous.get(rowId), repair.before)
        && equalValues(repair.after, value)) {
        const source = digest(born, repair.before, previousScopes?.get(rowId));
        const prior = matchingProof(stored, proofId, born, repair.before, previousScopes?.get(rowId), metadata.revision - 1);
        const repairs = [{ digest: source, revision: metadata.revision }, ...(prior?.repairs ?? []).filter(item => item.digest !== source)]
          .slice(0, MAX_REPAIR_SOURCES);
        return [{
          rowId: proofId, digest: digest(born, value, scope), revision: prior?.revision ?? metadata.revision - 1,
          operationId: prior?.operationId ?? metadata.operationId, time: prior?.time ?? null,
          ...(prior?.causal && { causal: true }), repairs,
        }];
      }
      const oldScope = previousScopes?.get(rowId);
      const scopeChanged = !equalValues(oldScope, scope);
      const enteredScope = policy.causalScopeEntry && scope !== undefined && oldScope === undefined;
      if (!time && !changed && !scopeChanged && !unordered.has(rowId)) return [];
      const oldValue = previousBirths.get(rowId) === born ? previous.get(rowId) : undefined;
      const remembersOpenings = policy.requireObserved || policy.rememberOpenings;
      const retainChoiceTime = !time && !changed && !scopeChanged && reaffirmations.has(rowId);
      const repeated = !time && !changed && !scopeChanged && ambiguousRepeats.has(rowId) ? timedChoices.get(rowId)?.time : undefined;
      const prior = (remembersOpenings || policy.rememberPreviousRevision || retainChoiceTime || repeated) && oldValue !== undefined
        ? matchingProof(stored, proofId, born, oldValue, oldScope, metadata.revision - 1) : undefined;
      const earlierChoiceTime = retainChoiceTime ? prior?.time ?? prior?.retainedChoiceTime : undefined;
      const acceptedChoice = retainChoiceTime ? timedChoices.get(rowId) : undefined;
      const acceptedChoiceTime = acceptedChoice?.rowCreatedAt === born && equalValues(acceptedChoice.after, value)
        ? acceptedChoice.time : undefined;
      const retainedChoiceTime = acceptedChoiceTime && acceptedChoiceTime.earliestMs > (earlierChoiceTime?.earliestMs ?? 0)
        ? acceptedChoiceTime : earlierChoiceTime;
      const saved = repeated && (prior?.time ?? prior?.repeatTime);
      const repeatTime = saved && { earliestMs: Math.max(saved.earliestMs, repeated.earliestMs), latestMs: Math.max(saved.latestMs, repeated.latestMs) };
      // A type change can make a new scoped proof without advancing the outcome itself.
      const valueRevision = policy.requireObserved ? (changed ? metadata.revision : prior?.valueRevision ?? prior?.revision ?? metadata.revision) : undefined;
      const hasOpening = policy.rememberOpenings ? previousBirths.get(rowId) === born : oldValue !== undefined;
      const reselected = Boolean(policy.allowUnchanged?.(field, value))
        && (Boolean(stamp && equalValues(stamp.before, stamp.after)) || unordered.has(rowId));
      const reaffirmed = policy.rememberReaffirmations && !changed && (Boolean(time) || unordered.has(rowId));
      const priorFrames = policy.seedOpeningFromStoredValue && !stored.floor && !prior && oldValue !== undefined && changed
        ? [digest(born, oldValue, oldScope)]
        : remembersOpenings ? nextPriorFrames(prior, hasOpening, changed || scopeChanged || reselected || reaffirmed === true) : undefined;
      const bound = policy.requireObserved && queueDigest && (changed || scopeChanged);
      // Only a section added after the document was created needs this evidence. A type switch changes
      // the scope of its result. It does not change which queue introduced the still untouched result.
      const creationQueueDigest = policy.requireObserved && metadata.revision > 1
        ? !previousBirths.has(rowId) ? queueDigest : !changed && scopeChanged ? prior?.creationQueueDigest : undefined
        : undefined;
      // An unordered repeat advances the proof without authorizing a queued continuation.
      const causalRefresh = policy.rememberOpenings && !ambiguousRepeats.has(rowId)
        && (reselected || (reaffirmed && !unordered.has(rowId)));
      return [{ rowId: proofId, digest: digest(born, value, scope), revision: metadata.revision, time, operationId: metadata.operationId,
        ...(policy.rememberPreviousRevision && changed && time && prior && { previousRevision: prior.revision }),
        ...(valueRevision && { valueRevision }), ...(priorFrames && { priorFrames }), ...(bound && { queueDigest }),
        ...(creationQueueDigest && { creationQueueDigest }),
        ...(retainedChoiceTime && { retainedChoiceTime }), ...(repeatTime && { repeatTime }),
        ...(policy.allowUnclocked && (changed || enteredScope || bound || causalRefresh) && { causal: true as const }) }];
    });
    const newRows = new Set(updated.map(proof => proof.rowId));
    const retained = [...updated, ...stored.values.filter(proof => {
      const rowId = proofIds?.get(proof.rowId) ?? proof.rowId;
      const value = current.get(rowId), born = births.get(rowId);
      return value !== undefined && born !== undefined && !newRows.has(proof.rowId)
        && proof.digest === digest(born, value, currentScopes?.get(rowId));
    })];
    const dropped = retained.slice(MAX_PROOFS);
    const active = retained.slice(0, MAX_PROOFS);
    const floor = dropped.reduce((revision, proof) => Math.max(revision, proof.revision), stored.floor);
    const evictions = floor > 0
      ? retainRowEvictions(stored.evicted, dropped, active, new Set(proofIds?.keys() ?? current.keys()))
      : undefined;
    return retained.length || floor ? [[field, { proofs: active, floor, ...(evictions && { evictions }) }]] : [];
  }));
  if (!Object.keys(proofs).length) return metadata;
  const result = { ...metadata, [policy.proofs]: proofs };
  if (!Object.values(proofs).some(field => field.evictions)) return result;
  if (documentProofHeadroom(snapshot.value, result) >= EVICTED_TIME_RESERVE) return result;
  // Under document pressure the times go first, then the rows. Their floor still makes older writes ask.
  const untimed = { ...metadata, [policy.proofs]: Object.fromEntries(Object.entries(proofs).map(([field, { evictions, ...rest }]) =>
    [field, { ...rest, ...(evictions && { evictions: { ...evictions, rows: evictions.rows.map(withoutTime) } }) }])) };
  if (documentProofHeadroom(snapshot.value, untimed) >= 0) return untimed;
  const coarse = Object.fromEntries(Object.entries(proofs).map(([field, { proofs, floor }]) => [field, { proofs, floor }]));
  return { ...metadata, [policy.proofs]: coarse };
}
