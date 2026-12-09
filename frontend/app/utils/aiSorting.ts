import { Item } from "@/models/models";

export const MAX_AI_SORT_ITEMS = 25;

/**
 * Why AI sorting of a point cannot start. Not the connection icon: pressing makes the request, and
 * a failed one says so (owner, 2026-10-10).
 */
export type AiSortDisabledReason =
  | "quotaExhausted"
  | "sorting"
  | "review"
  | "tooMany"
  | "insufficientUnlocked";

export type OutlinePointAiSortState = {
  disabledReason: AiSortDisabledReason | null;
  totalCount: number;
  unlockedStableCount: number;
};

export const getOutlinePointAiSortState = ({
  items,
  outlinePointId,
  aiBlocked = false,
  isSorting,
  isDiffModeActive,
}: {
  items: Item[];
  outlinePointId: string;
  aiBlocked?: boolean;
  isSorting: boolean;
  isDiffModeActive: boolean;
}): OutlinePointAiSortState => {
  const pointItems = items.filter((item) => item.outlinePointId === outlinePointId);
  const totalCount = pointItems.length;
  const unlockedStableCount = pointItems.filter(
    (item) => !item.isLocked,
  ).length;

  let disabledReason: AiSortDisabledReason | null = null;

  if (aiBlocked) {
    disabledReason = "quotaExhausted";
  } else if (isSorting) {
    disabledReason = "sorting";
  } else if (isDiffModeActive) {
    disabledReason = "review";
  } else if (totalCount > MAX_AI_SORT_ITEMS) {
    disabledReason = "tooMany";
  } else if (unlockedStableCount < 2) {
    disabledReason = "insufficientUnlocked";
  }

  return {
    disabledReason,
    totalCount,
    unlockedStableCount,
  };
};

export const hasLockedThoughtAnchorsPreserved = (
  originalItems: Item[],
  sortedItems: Item[],
): boolean => {
  if (originalItems.length !== sortedItems.length) {
    return false;
  }

  return originalItems.every((item, index) => {
    if (!item.isLocked) {
      return true;
    }

    return sortedItems[index]?.id === item.id;
  });
};

/** An old proposal cannot replace the places or words of thoughts changed after the request. */
export const isAiSortScopeCurrent = (requestedItems: Item[], currentItems: Item[]): boolean => {
  const requestedIds = new Set(requestedItems.map(item => item.id));
  const currentScope = currentItems.filter(item => requestedIds.has(item.id));
  return currentScope.length === requestedItems.length && requestedItems.every((item, index) => {
    const current = currentScope[index];
    return item.id === current.id
      && (item.outlinePointId ?? null) === (current.outlinePointId ?? null)
      && (item.subPointId ?? null) === (current.subPointId ?? null)
      && item.position === current.position
      && Boolean(item.isLocked) === Boolean(current.isLocked)
      && item.content === current.content
      && JSON.stringify(item.customTagNames ?? []) === JSON.stringify(current.customTagNames ?? [])
      && JSON.stringify(item.requiredTags ?? []) === JSON.stringify(current.requiredTags ?? []);
  });
};

export const replaceScopedItemsInColumn = ({
  columnItems,
  scopedItemIds,
  sortedScopedItems,
}: {
  columnItems: Item[];
  scopedItemIds: string[];
  sortedScopedItems: Item[];
}): Item[] => {
  const scopedIds = new Set(scopedItemIds);
  let sortedIndex = 0;

  return columnItems.map((item) => {
    if (!scopedIds.has(item.id)) {
      return item;
    }

    const replacement = sortedScopedItems[sortedIndex];
    sortedIndex += 1;
    return replacement ?? item;
  });
};
