import { projectServiceOrderStep, stepGap } from '@/utils/serviceOrderStepPlacement';

import { equalValues } from './fieldValues';
import { placementSteps, retainedStepOrderChanged } from './serviceOrderStepPlacement';

import type { ActionTime } from './actionClock';
import type { CommitRequest } from './commits';
import type { ResourceSnapshot, ServiceOrderStepGap, ServiceOrderStepPlacement } from './types';

/**
 * ROWS A PERSON PUTS IN ORDER INSIDE A LIST THAT IS OTHERWISE MERGED ROW BY ROW. The command keeps the whole rows, as before, and names each
 * carried row beside them: between which neighbours it stood, where it was put, what version was on the screen, and when. A server that does
 * not know the moves still merges the rows.
 */
export type RowMove = ServiceOrderStepPlacement & { queueId: string };
export type RowGesture = { stepId: string; opening: ServiceOrderStepGap; destination: ServiceOrderStepGap };
type Row = { id: string };

export const MAX_ROW_MOVES = 32;
const ids = (rows: readonly Row[]) => rows.map(row => row.id);

/** A set of gestures certifies only the retained relative order it exactly reproduces. */
export function matchesRowMoves(before: unknown, after: unknown, moves: readonly RowGesture[]): boolean {
  const original = placementSteps(before), proposed = placementSteps(after);
  if (!original || !proposed || !moves.length || moves.length > MAX_ROW_MOVES || !retainedStepOrderChanged(original, proposed)) return false;
  const incoming = new Set(ids(proposed)), opening = new Set(ids(original));
  let projected = original.filter(row => incoming.has(row.id));
  for (const move of moves) {
    if (equalValues(move.opening, move.destination) || !equalValues(stepGap(projected, move.stepId), move.opening)) return false;
    const next = projectServiceOrderStep(projected, move.stepId, move.destination);
    if (!next || !equalValues(stepGap(next, move.stepId), move.destination)) return false;
    projected = next;
  }
  return equalValues(ids(projected), ids(proposed.filter(row => opening.has(row.id))));
}

/** Apply an exact relative order while leaving unmentioned rows in their original slots. */
export function carryRowOrder<Item extends Row>(rows: Item[], order: readonly Row[], retained: ReadonlySet<string>): Item[] {
  const original = new Map(rows.filter(row => retained.has(row.id)).map(row => [row.id, row]));
  const sorted = order.flatMap(({ id }) => original.get(id) ?? []);
  let index = 0;
  return rows.map(row => retained.has(row.id) ? sorted[index++] ?? row : row);
}

/** How a request shows one list and the moves it carries of it. */
export interface RequestRows { rows(value: CommitRequest['value']): Row[] | undefined; moves(request: CommitRequest): readonly RowMove[] | undefined }

/** Stamp the gestures of one Save, continuing the person's own earlier move of the same row when it still stands. */
export function stampRowMoves(gestures: readonly RowGesture[], { baseline, predecessor, records, time, newQueueId }: {
  baseline: ResourceSnapshot; predecessor: CommitRequest | undefined; records: readonly CommitRequest[]; time: ActionTime | null; newQueueId: () => string;
}, list: RequestRows): RowMove[] {
  const byId = new Map(records.map(record => [record.id, record]));
  const previous = gestures.map(move => precedingRowMove(predecessor, byId, baseline, move, list));
  const queueId = previous.find(Boolean)?.queueId ?? newQueueId();
  return gestures.map((move, index) => {
    const prior = previous[index];
    return { ...move, queueId, observedRevision: baseline.metadata!.revision, time,
      ...(prior?.queueId === queueId && { predecessorOperationId: prior.operationId }) };
  });
}

function precedingRowMove(predecessor: CommitRequest | undefined, requests: ReadonlyMap<string, CommitRequest>, baseline: ResourceSnapshot,
  { stepId, opening }: RowGesture, list: RequestRows): { operationId: string; queueId: string } | undefined {
  const visited = new Set<string>();
  for (let request = predecessor; request && !visited.has(request.id); request = requests.get(request.predecessor ?? '')) {
    const rows = list.rows(request.value);
    if (request.owner !== predecessor?.owner || !equalValues(request.baseline.resource, baseline.resource)
      || request.baseline.metadata?.generation !== baseline.metadata?.generation || ['cancelled', 'refused', 'conflict'].includes(request.state)
      || !rows || !equalValues(stepGap(rows, stepId), opening)) break;
    const action = list.moves(request)?.filter(move => move.stepId === stepId).at(-1);
    if (action) return equalValues(action.destination, opening) ? { operationId: request.id, queueId: action.queueId } : undefined;
    visited.add(request.id);
  }
}

/** A preceding ACK can already show the order this Save chose. Put the rows back where the person found them, so the moves still fit. */
export function restoreRowOpening<Item extends Row>(live: Item[], intended: Item[], moves: readonly RowMove[]): Item[] {
  const current = new Map(live.map(row => [row.id, row]));
  let opening = intended.filter(row => current.has(row.id));
  for (const move of [...moves].reverse()) {
    if (!equalValues(stepGap(opening, move.stepId), move.destination)) return live;
    const previous = projectServiceOrderStep(opening, move.stepId, move.opening);
    if (!previous || !equalValues(stepGap(previous, move.stepId), move.opening)) return live;
    opening = previous;
  }
  const known = new Set(opening.map(row => row.id));
  const ordered = opening.flatMap(row => current.get(row.id) ?? []);
  let index = 0;
  return live.map(row => known.has(row.id) ? ordered[index++] ?? row : row);
}
