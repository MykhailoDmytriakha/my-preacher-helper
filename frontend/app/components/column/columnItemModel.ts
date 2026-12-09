import type { Item, SermonPoint } from '@/models/models';

/** Keep the board's order. A thought with a missing point belongs in the unassigned lane. */
export function buildColumnItemIndex(items: readonly Item[], points: readonly Pick<SermonPoint, 'id'>[]) {
  const pointIds = new Set(points.map(point => point.id));
  const byPoint = new Map<string, { items: Item[]; isLocked: boolean }>();
  const unassigned: Item[] = [];
  for (const item of items) {
    if (!item.outlinePointId || !pointIds.has(item.outlinePointId)) {
      unassigned.push(item);
      continue;
    }
    let group = byPoint.get(item.outlinePointId);
    if (!group) {
      group = { items: [], isLocked: true };
      byPoint.set(item.outlinePointId, group);
    }
    group.items.push(item);
    group.isLocked = group.isLocked && Boolean(item.isLocked);
  }
  return { byPoint, unassigned };
}
