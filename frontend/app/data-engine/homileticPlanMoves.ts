import { projectServiceOrderStep, stepGap } from '@/utils/serviceOrderStepPlacement';

import { equalValues } from './fieldValues';
import { homileticLists, readHomileticList } from './homileticPlan';
import { matchesRowMoves, MAX_ROW_MOVES } from './movedRows';

import type { HomileticList, HomileticMoveGesture, HomileticMoveInput } from './homileticPlan';
import type { DocumentData } from './types';

export const MAX_HOMILETIC_MOVES = MAX_ROW_MOVES;
/** The shared rule under the name the plan knows it by. */
export const matchesHomileticMoveSequence = matchesRowMoves;
const ids = (rows: readonly { id: string }[]) => rows.map(row => row.id);

export function stageHomileticMove(before: DocumentData, after: DocumentData, input: HomileticMoveInput['homileticMove']): HomileticMoveGesture | undefined {
  if (!homileticLists.includes(input.list)) return;
  const original = readHomileticList(before.preparation, input.list), proposed = readHomileticList(after.preparation, input.list);
  const opening = original && stepGap(original, input.rowId), destination = proposed && stepGap(proposed, input.rowId);
  if (!opening || !destination || !original || !proposed || equalValues(opening, destination)) return;
  const projected = projectServiceOrderStep(original, input.rowId, destination);
  if (projected && equalValues(ids(projected), ids(proposed))) return { ...input, opening, destination, visibleOrder: ids(original) };
}

export function homileticMovesInList(moves: readonly HomileticMoveGesture[], list: HomileticList,
  original: readonly { id: string }[], proposed: readonly { id: string }[]) {
  const incoming = new Set(ids(proposed));
  const retained = new Set(ids(original).filter(id => incoming.has(id)));
  return moves.filter(move => move.list === list).flatMap(({ rowId, opening, destination, visibleOrder }) => {
    if (!visibleOrder) return [{ stepId: rowId, opening, destination }];
    if (!retained.has(rowId)) return [];
    const visible = visibleOrder.map(id => ({ id }));
    const after = projectServiceOrderStep(visible, rowId, destination);
    if (!after) return [];
    const from = stepGap(visible.filter(row => retained.has(row.id)), rowId);
    const to = stepGap(after.filter(row => retained.has(row.id)), rowId);
    return from && to && !equalValues(from, to) ? [{ stepId: rowId, opening: from, destination: to }] : [];
  });
}

/** Replay only the relative pairs this choice changes. A cycle means the fresh order needs another decision. */
export function rebaseHomileticOrder<Row extends { id: string }>(rows: Row[],
  compared: readonly { id: string }[], chosen: readonly { id: string }[]): Row[] | undefined {
  const index = (items: readonly { id: string }[]) => new Map(items.map((row, position) => [row.id, position]));
  const before = index(compared), after = index(chosen), live = index(rows);
  const compare = (a: Row, b: Row) => {
    const opening = (before.get(a.id) ?? NaN) - (before.get(b.id) ?? NaN);
    const desired = (after.get(a.id) ?? NaN) - (after.get(b.id) ?? NaN);
    return opening * desired < 0 ? desired : live.get(a.id)! - live.get(b.id)!;
  };
  const ordered = [...rows].sort(compare);
  // Sort alone cannot detect contradictory pair constraints.
  for (let i = 0; i < ordered.length; i++) {
    for (let j = i + 1; j < ordered.length; j++) {
      if (compare(ordered[i], ordered[j]) > 0) return;
    }
  }
  return ordered;
}
