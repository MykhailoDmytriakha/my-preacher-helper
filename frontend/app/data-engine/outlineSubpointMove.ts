import { outlineSubpointGap, SECTION_KEYS } from '@/utils/outlineDnd';
import { sortSubPointsByPosition } from '@/utils/subPoints';

import { equalValues } from './fieldValues';
import { templateOutline } from './templateOutlineMerge';

import type { ActionTime } from './actionClock';
import type { OutlineSubpointMove } from './types';
import type { SermonOutline } from '@/models/models';

export const MAX_OUTLINE_SUBPOINT_MOVES = 32;
export const OUTLINE_SUBPOINT_REVIEW = 'outline-subpoint-review';

export type OutlineSubpointInput = { outlineSubpoint: { subPointId: string; time: ActionTime | null } };

/** Which sub-points each point holds, in order. A point's own place on the board is not part of it. */
export function outlineSubpointTopology(outline: SermonOutline, skip: ReadonlySet<string> = new Set(), order: 'stored' | 'displayed' = 'stored') {
  return SECTION_KEYS.flatMap(section => outline[section].map(point => {
    const children = point.subPoints ?? [];
    const rows = order === 'displayed' && children.every(child => Number.isFinite(child.position))
      ? sortSubPointsByPosition(children) : children;
    return [point.id, rows.map(child => child.id).filter(id => !skip.has(id))] as const;
  }))
    .sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0);
}

/**
 * Whether a saved plan shows every sub-point where a gesture found it. Only then has the hand
 * seen that saved copy, and only then may the gesture name its revision as the one it observed.
 */
export function showsOutlineSubpoints(saved: unknown, shown: unknown, order: 'stored' | 'displayed' = 'displayed'): boolean {
  const stored = templateOutline(saved) as unknown as SermonOutline | undefined;
  const seen = templateOutline(shown) as unknown as SermonOutline | undefined;
  return Boolean(stored && seen)
    && equalValues(outlineSubpointTopology(stored!, undefined, order), outlineSubpointTopology(seen!, undefined, order));
}

export function captureOutlineSubpointMove(before: unknown, after: unknown, subPointId: string,
  observedRevision: number, time: ActionTime | null): OutlineSubpointMove | undefined {
  const original = templateOutline(before) as unknown as SermonOutline | undefined;
  const proposed = templateOutline(after) as unknown as SermonOutline | undefined;
  const opening = original && outlineSubpointGap(original, subPointId);
  const destination = proposed && outlineSubpointGap(proposed, subPointId);
  if (opening && destination && !equalValues(opening, destination)) return { subPointId, opening, destination, observedRevision, time };
}
