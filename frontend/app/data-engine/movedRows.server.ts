import { projectServiceOrderStep, stepGap } from '@/utils/serviceOrderStepPlacement';

import { boundedActionTime } from './actionClock';
import { trackAnchoredRows } from './anchoredRowTracking.server';
import { equalValues, object } from './fieldValues';
import { crossedHomileticPairs, effectiveHomileticPairs, homileticCrossingLineage, metadataAfterHomileticCrossings, readHomileticCrossings, type CrossingWrite } from './homileticCrossings.server';
import { carryRowOrder, matchesRowMoves, MAX_ROW_MOVES, type RowMove } from './movedRows';
import { isValidIdentifier, validServiceOrderStepGap } from './protocol';
import { metadataAfterRowDetails, needsLegacyRowDetailOpeningReview, readRowDetailProof, rowDetailPreviousValues } from './rowDetailOrder.server';
import { placementSteps, retainedStepOrderChanged } from './serviceOrderStepPlacement';
import { planStepPlacement } from './stepPlacement.server';

import type { RowDetailPolicy } from './rowDetailAction';
import type { PlacementStep, StepPlacementWrite } from './stepPlacement.server';
import type { ConflictDetail, DataCommand, DocumentData, EngineMetadata, FieldChange, ResourceSnapshot } from './types';

type Update = Extract<DataCommand, { kind: 'update' }>;
/** One list whose rows the person puts in order. `field` names the list in the snapshot it is planned on, `path` in the document. */
export interface MovedList {
  collection: string;
  field: string;
  path: string[];
  /** The code of its comparison. A list without one is compared by the ordinary comparison of the list. */
  review?: string;
  proofs: { placement: string; crossings: string; order: string };
}
export type RowMoveWrite = { writes: StepPlacementWrite[]; crossings: CrossingWrite[] };
type PlannedMoves = ({ change: FieldChange; order: PlacementStep[] } & RowMoveWrite) | { conflict: ConflictDetail };

const tracking = (list: MovedList) => trackAnchoredRows({ collection: list.collection, field: list.field, proofKey: list.proofs.placement,
  read: placementSteps, rowIdentity: row => row.id });

function readMoves(input: unknown, revision: number, before: PlacementStep[], after: PlacementStep[]): RowMove[] | undefined {
  if (!Array.isArray(input) || !input.length || input.length > MAX_ROW_MOVES) return;
  const moves: RowMove[] = [];
  for (const move of input) {
    if (!object(move) || !isValidIdentifier(move.stepId) || !isValidIdentifier(move.queueId)
      || !validServiceOrderStepGap(move.opening, move.stepId) || !validServiceOrderStepGap(move.destination, move.stepId)
      || !Number.isSafeInteger(move.observedRevision) || (move.observedRevision as number) < 1 || (move.observedRevision as number) > revision) return;
    const time = move.time === null ? null : boundedActionTime(move.time);
    if (time === undefined) return;
    moves.push({ stepId: move.stepId, queueId: move.queueId, opening: move.opening, destination: move.destination,
      time, observedRevision: move.observedRevision as number,
      ...(isValidIdentifier(move.predecessorOperationId) && { predecessorOperationId: move.predecessorOperationId }) });
  }
  const first = moves[0];
  if (moves.some(move => move.queueId !== first.queueId || move.observedRevision !== first.observedRevision || !equalValues(move.time, first.time))) return;
  return matchesRowMoves(before, after, moves) ? moves : undefined;
}

/** Order the moves of one Save against the moves already accepted. Only relative positions are rewritten, the rows take the ordinary merge. */
export function planRowMoves(list: MovedList, input: unknown, command: Update, change: FieldChange, current: ResourceSnapshot,
  raw: unknown, serverMs: number, projected = change): PlannedMoves | undefined {
  const before = placementSteps(change.before.value), mine = placementSteps(change.after.value);
  const stored = placementSteps(current.value?.[list.field]);
  if (!current.metadata || !before || !mine || !stored) return;
  const moves = readMoves(input, current.metadata.revision, before, mine);
  if (!moves) return;
  const tracker = tracking(list);
  const evidence = readHomileticCrossings(raw, list.proofs.crossings, current.metadata.revision);
  const known = new Set(before.map(row => row.id));
  const submitted = new Set(mine.map(row => row.id));
  const kept = new Set(stored.map(row => row.id));
  const retained = new Set(before.filter(row => submitted.has(row.id) && kept.has(row.id)).map(row => row.id));
  let opening = before.filter(row => submitted.has(row.id));
  let live = stored;
  let local: PlacementStep[] | undefined = stored;
  let needsReview = false;
  const writes: StepPlacementWrite[] = [];
  const crossings: CrossingWrite[] = [];
  for (const move of moves) {
    const after = projectServiceOrderStep(opening, move.stepId, move.destination)!;
    const pairs = crossedHomileticPairs(opening, after, move.stepId);
    const planFor = (rows: PlacementStep[]) => planStepPlacement({
      collection: list.collection, field: list.field, proofKey: '', read: placementSteps, project: projectServiceOrderStep, title: (_doc, row) => row.title,
      lineage: (metadata, _snapshot, _rows, seen) => {
        const lineage = tracker.lineage(metadata, current, stored, seen, move);
        const effective = effectiveHomileticPairs(pairs, rows, move);
        if (effective.some(pair => !known.has(pair.first) || !known.has(pair.second))) return { ...lineage, trusted: false };
        return homileticCrossingLineage(lineage, evidence, effective, rows, move, stepGap(rows, move.stepId), serverMs);
      },
    }, move, { ...command, changes: [{ path: [list.field], before: { exists: true, value: opening }, after: { exists: true, value: after } }] },
    { ...current, value: { [list.field]: rows } }, raw, serverMs);
    const plan = planFor(live);
    const localPlan: ReturnType<typeof planStepPlacement> | undefined = local === live ? plan : local && planFor(local);
    if (local && localPlan) {
      local = 'conflict' in localPlan ? (localPlan.comparison.available ? projectServiceOrderStep(local, move.stepId, move.destination) : undefined)
        : placementSteps(localPlan.steps);
    }
    if ('conflict' in plan) needsReview = true;
    else {
      const applied = placementSteps(plan.steps);
      if (!applied) return;
      writes.push(plan.write);
      const proof = plan.write.proof;
      if (proof) for (const pair of effectiveHomileticPairs(pairs, live, move)) {
        crossings.push({ ...pair, operationId: proof.operationId, time: proof.time,
          ...(proof.queueDigest && { queueDigest: proof.queueDigest }) });
      }
      live = applied;
    }
    opening = after;
  }
  if (needsReview) return { conflict: rowOrderComparison(list, before, local, live) };
  return { change: { ...projected, before: { ...projected.before, value: carryRowOrder(placementSteps(projected.before.value) ?? before, stored, retained) },
    after: { ...projected.after, value: carryRowOrder(placementSteps(projected.after.value) ?? mine, live, retained) } }, order: live, writes, crossings };
}

export function rowOrderComparison({ path, review }: MovedList, before: PlacementStep[], mine: PlacementStep[] | undefined, stored: PlacementStep[]): ConflictDetail {
  return { path, ...(review && { code: review }), base: { exists: true, value: before },
    mine: mine ? { exists: true, value: mine } : { exists: false }, theirs: { exists: true, value: stored } };
}

/** The moves whose result the list still shows: only those have an earlier place worth keeping in the history. */
export function retainedRowMoves(rows: readonly { id: string }[] | undefined, writes: readonly StepPlacementWrite[]) {
  return !rows ? [] : writes.flatMap(({ displaced }) => {
    if (!displaced) return [];
    const kept = { previous: displaced.kept.previous?.id ?? null, next: displaced.kept.next?.id ?? null };
    return equalValues(stepGap(rows, displaced.stepId), kept) ? [displaced] : [];
  });
}

const layoutId = 'layout';
const isIds = (value: unknown): value is string[] => Array.isArray(value) && value.every(item => typeof item === 'string');
const rowIds = (rows: readonly { id: string }[]) => rows.map(row => row.id);
/** The whole order as one value: it shows whether an order the person saw has been left and returned to since. */
export function rowOrderPolicy({ collection, field, proofs }: MovedList): RowDetailPolicy<'order', string[]> {
  return { collection, fields: ['order'], birth: { field, leaf: 'id', accepts: (value): value is string => typeof value === 'string' },
    target: () => ({ field, leaf: 'order', accepts: isIds }), proofs: proofs.order, actions: '', rememberOpenings: true, history: '' };
}
const orderFrame = (list: MovedList, rows: PlacementStep[] | undefined): DocumentData =>
  rows ? { [list.field]: [{ id: layoutId, order: rowIds(rows) }] } : {};

/** An order chosen on the copy of `observed` stands if nobody has put the rows in another order since. */
export function seesRowOrder(list: MovedList, observed: unknown, before: PlacementStep[], stored: PlacementStep[], raw: unknown, revision: number): boolean {
  if (typeof observed !== 'number' || !Number.isSafeInteger(observed) || observed <= 0 || observed > revision || !equalValues(rowIds(before), rowIds(stored))) return false;
  if (observed === revision) return true;
  const proof = readRowDetailProof(raw, rowOrderPolicy(list), 'order', layoutId, layoutId, rowIds(stored), undefined, revision);
  return Boolean(proof && proof.revision <= observed);
}

/** A page that names neither its moves nor the copy it saw cannot tell a first look at this order from a look before it was left and returned to. */
export function returnedRowOrder(list: MovedList, before: PlacementStep[], mine: PlacementStep[], stored: PlacementStep[], raw: unknown, revision: number): ConflictDetail | undefined {
  if (!retainedStepOrderChanged(before, mine) || !retainedStepOrderChanged(stored, mine)) return;
  const original = rowIds(before), live = rowIds(stored), policy = rowOrderPolicy(list);
  const unknownOpening = !retainedStepOrderChanged(before, stored) && needsLegacyRowDetailOpeningReview(raw, policy, 'order', layoutId, layoutId, live, revision);
  const returned = unknownOpening || (!equalValues(original, live)
    && rowDetailPreviousValues(raw, policy, 'order', layoutId, layoutId, live, revision)?.(original));
  if (returned) return rowOrderComparison(list, before, mine, stored);
}

/** `snapshot` and `raw` hold the list under its `field`. */
export function metadataAfterRowMoves(list: MovedList, snapshot: ResourceSnapshot, raw: Record<string, unknown>, moves?: RowMoveWrite): EngineMetadata | null {
  const rows = placementSteps(snapshot.value?.[list.field]), before = placementSteps(raw[list.field]);
  if (!snapshot.metadata || !rows) return snapshot.metadata;
  const placed = tracking(list).metadataAfter(snapshot, raw, moves?.writes) ?? snapshot.metadata;
  const metadata = { ...placed, ...metadataAfterHomileticCrossings(raw._dataEngine, list.proofs.crossings, placed.revision, rows, moves?.crossings) };
  return metadataAfterRowDetails({ ...snapshot, metadata, value: orderFrame(list, rows) }, { ...orderFrame(list, before), _dataEngine: raw._dataEngine },
    rowOrderPolicy(list)) ?? metadata;
}
