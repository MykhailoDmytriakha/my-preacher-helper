import { themeLists, type ThemeList } from './hardQuestionThemeOrder';
import { metadataAfterRowMoves, planRowMoves, retainedRowMoves, returnedRowOrder, rowOrderComparison, seesRowOrder, type MovedList, type RowMoveWrite } from './movedRows.server';
import { placementSteps, retainedStepOrderChanged } from './serviceOrderStepPlacement';

import type { ConflictDetail, DataCommand, ResourceSnapshot } from './types';

export const THEME_ROW_HISTORY = '_themeRowPlacementHistory';
const collection = 'hardQuestionThemes';
const themeRows = (list: ThemeList): MovedList => ({ collection, field: list, path: [list],
  proofs: { placement: `theme-${list}-placement`, crossings: `theme-${list}-crossings`, order: `theme-${list}-order` } });

/**
 * With known times the later move of a row stands, whichever is delivered first. Without them, and for a page that names neither its moves nor the
 * copy it saw, an order that has been left and returned to is compared by the person: it would otherwise give way without a word.
 */
export function orderHardQuestionThemeRows(command: DataCommand, current: ResourceSnapshot, raw: unknown, serverMs: number) {
  const uncertain: ConflictDetail[] = [], moves = new Map<ThemeList, RowMoveWrite>();
  const { metadata } = current;
  if (command.kind !== 'update' || command.resource.collection !== collection || !metadata || metadata.deleted
    || command.generation !== metadata.generation) return { command, uncertain, moves };
  const changes = command.changes.map(change => {
    const list = themeLists.find(name => change.path.length === 1 && change.path[0] === name);
    const before = placementSteps(change.before.value), mine = placementSteps(change.after.value), stored = list && placementSteps(current.value?.[list]);
    if (!list || !before || !mine || !stored || !retainedStepOrderChanged(before, mine)) return change;
    const rows = themeRows(list), seen: unknown = command.hardQuestionThemeOrderSeen?.[list];
    const plan = planRowMoves(rows, command.hardQuestionThemeMoves?.[list], command, change, current, raw, serverMs);
    if (plan && 'writes' in plan) {
      moves.set(list, plan);
      return plan.change;
    }
    const comparison = plan ? plan.conflict
      : seen === undefined ? returnedRowOrder(rows, before, mine, stored, raw, metadata.revision)
        : seesRowOrder(rows, seen, before, stored, raw, metadata.revision) ? undefined : rowOrderComparison(rows, before, mine, stored);
    if (comparison) uncertain.push(comparison);
    return change;
  });
  return { command: moves.size ? { ...command, changes } : command, uncertain, moves };
}

export function metadataAfterHardQuestionThemeRows(snapshot: ResourceSnapshot, raw: Record<string, unknown> | undefined,
  moves?: ReadonlyMap<ThemeList, RowMoveWrite>) {
  if (snapshot.resource.collection !== collection) return snapshot.metadata;
  return themeLists.reduce((metadata, list) => metadataAfterRowMoves(themeRows(list), { ...snapshot, metadata }, raw ?? {}, moves?.get(list)), snapshot.metadata);
}

/** The places that gave way, for the history of the theme. */
export function displacedThemeRows(snapshot: ResourceSnapshot, moves: ReadonlyMap<ThemeList, RowMoveWrite> | undefined) {
  return themeLists.flatMap(list => retainedRowMoves(placementSteps(snapshot.value?.[list]), moves?.get(list)?.writes ?? [])
    .map(displaced => ({ list, ...displaced })));
}
