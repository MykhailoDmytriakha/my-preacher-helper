import { isAiSortScopeCurrent } from '@/utils/aiSorting';
import { applyScopedThoughtPlacement, removeThoughtIdFromStructure } from '@/utils/thoughtOrdering';

import { buildStructureFromContainers } from './structure';

import type { Item, Sermon } from '@/models/models';

type Board = Record<string, Item[]>;

// Board items omit the creation date. A replacement can even show exactly the same words.
function replacedThoughtIds(before: Sermon, after: Sermon): Set<string> {
  const dates = new Map(before.thoughts.map(item => [item.id, item.date]));
  return new Set(after.thoughts.filter(item => dates.has(item.id) && dates.get(item.id) !== item.date).map(item => item.id));
}

/** A gesture can hold the visible board while the engine accepts a more recent edit. */
export function hasNewerCapturedSortScope(
  columnId: string,
  requested: Item[],
  before: Sermon | null | undefined,
  latest: Sermon | null | undefined,
  projectBoard: ((sermon: Sermon) => Board) | undefined,
): boolean {
  if (!before || !latest || before === latest || !projectBoard) return false;
  const replaced = replacedThoughtIds(before, latest);
  if (requested.some(item => replaced.has(item.id))) return true;
  const latestItems = projectBoard(latest)[columnId] ?? [];
  if (isAiSortScopeCurrent(requested, latestItems)) return false;
  const requestedIds = new Set(requested.map(item => item.id));
  const previousItems = (projectBoard(before)[columnId] ?? []).filter(item => requestedIds.has(item.id));
  return !isAiSortScopeCurrent(previousItems, latestItems);
}

/** Advance only a captured decision, retaining the original state of pending proposals. */
export function advanceReviewBaseline(baseline: Board, board: Board, thoughtIds: readonly string[]): Board {
  const selected = new Set(thoughtIds);
  const stored = { ...board, ...baseline };
  const proposed = buildStructureFromContainers(board);
  const alive = new Set(Object.values(proposed).flat());
  const retained = thoughtIds.reduce((placement, id) => alive.has(id) ? placement : removeThoughtIdFromStructure(placement, id), buildStructureFromContainers(stored));
  const placement = applyScopedThoughtPlacement(retained, proposed, thoughtIds);
  const known = new Map(Object.values(stored).flat().map(item => [item.id, item]));
  for (const item of Object.values(board).flat()) if (selected.has(item.id)) known.set(item.id, item);
  return Object.fromEntries(Object.keys(baseline).map(section => [section,
    (placement[section as keyof typeof placement] ?? []).flatMap(id => known.has(id) ? [known.get(id)!] : []),
  ]));
}

/** The saved card's words are independent of the placement shown in a proposal. */
export function capturedReviewChanges(before: Sermon, after: Sermon, projectBoard: (sermon: Sermon) => Board) {
  const replaced = replacedThoughtIds(before, after);
  const captured = projectBoard(after);
  const previous = new Map(Object.entries(projectBoard(before)).flatMap(([section, items]) =>
    items.map(item => [item.id, { section, item }] as const)));
  const words = new Map<string, Item>();
  const placements: string[] = [];
  for (const [section, items] of Object.entries(captured)) {
    for (const item of items) {
      const old = previous.get(item.id);
      if (!old || replaced.has(item.id) || old.section !== section
        || (old.item.outlinePointId ?? null) !== (item.outlinePointId ?? null)
        || (old.item.subPointId ?? null) !== (item.subPointId ?? null)) {
        placements.push(item.id);
      } else if (old.item.content !== item.content || JSON.stringify(old.item.customTagNames) !== JSON.stringify(item.customTagNames)) {
        words.set(item.id, item);
      }
    }
  }
  return { captured, words, placements };
}

export function reflectCapturedReviewChanges(board: Board, changes: ReturnType<typeof capturedReviewChanges>): Board {
  const painted = changes.words.size ? Object.fromEntries(Object.entries(board).map(([section, items]) => [section, items.map(item => {
    const updated = changes.words.get(item.id);
    return updated ? { ...item, content: updated.content, customTagNames: updated.customTagNames } : item;
  })])) : board;
  return changes.placements.length ? advanceReviewBaseline(painted, changes.captured, changes.placements) : painted;
}
