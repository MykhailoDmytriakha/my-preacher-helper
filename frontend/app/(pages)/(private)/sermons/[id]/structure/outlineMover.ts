/**
 * The structure board's points and sub-points on the mover (`frontend/app/mover/`): how their lists are named on the
 * page, and how the place the hand reports becomes a gap of the plan (`utils/outlineDnd.ts`) — the same gap the
 * «Переместить…» commands name, so a command and a hand put a point in one way.
 *
 * A point goes between the points of a section; a sub-point among the sub-points of a point. A change of level
 * (a point under another point, a sub-point among points) is not made here.
 */
import { moverGapIndex, type MoverPlace } from '@/mover/react';
import { SECTION_KEYS, findPointSection, findSubPointParent, type OutlinePointGap, type OutlineSubpointGap, type SectionKey } from '@/utils/outlineDnd';
import { sortSubPointsByPosition } from '@/utils/subPoints';

import { parseThoughtLaneId } from './thoughtMover';

import type { SermonOutline } from '@/models/models';

/** The kind of thing a point is to the mover: the lists of points take it, lanes of thoughts do not. */
export const POINT_KIND = 'point';

const SUBPOINT_KIND = 'subpoint:';

/**
 * The kind of thing a sub-point of this point is. A sub-point carried by hand is put among the sub-points of its own
 * point, so each list takes its own kind only and the gap never opens under another point: the hand is not shown a
 * place it cannot have. (Under another point a sub-point goes by the «Переместить…» command.)
 */
export const subPointKind = (pointId: string): string => `${SUBPOINT_KIND}${encodeURIComponent(pointId)}`;
export const isSubPointKind = (kind: string): boolean => kind.startsWith(SUBPOINT_KIND);

const POINTS = 'points';
const SUBPOINTS = 'subpoints';

/** The container id of a section's list of points. */
export const pointListId = (section: SectionKey): string => `${POINTS}/${section}`;

/** The container id of a point's list of sub-points. */
export const subPointListId = (pointId: string): string => `${SUBPOINTS}/${encodeURIComponent(pointId)}`;

/**
 * The section a container takes points into: its list of points, or — while the section has no points — its one
 * lane of thoughts, which is the whole body of the column. `null` for any other container.
 */
export function pointListSection(containerId: string): { section: SectionKey; list: boolean } | null {
  const parts = containerId.split('/');
  if (parts.length === 2 && parts[0] === POINTS && (SECTION_KEYS as readonly string[]).includes(parts[1])) {
    return { section: parts[1] as SectionKey, list: true };
  }
  const lane = parseThoughtLaneId(containerId);
  return lane && lane.section !== 'ambiguous' && !lane.pointId ? { section: lane.section, list: false } : null;
}

/** The point whose list of sub-points a container is; `null` for any other container. */
export function subPointListParent(containerId: string): string | null {
  const parts = containerId.split('/');
  if (parts.length !== 2 || parts[0] !== SUBPOINTS) return null;
  try {
    return decodeURIComponent(parts[1]) || null;
  } catch {
    return null;
  }
}

/**
 * The gap of the plan a point was let go at, read against the plan as it is NOW, the way the list draws its gap
 * (`moverGapIndex`): on the named `next` when it is still there, else right after the named `previous`.
 * `undefined` when the container takes no points, or neither named neighbour is among the section's points any more.
 *
 * The body of a section without points names thoughts as neighbours, or nothing: the point is the section's first.
 * Should the plan have got points there meanwhile, the point goes after the last of them — the hand saw none.
 */
export function pointGapFromMover(outline: SermonOutline, place: MoverPlace, pointId: string): OutlinePointGap | undefined {
  const target = pointListSection(place.container);
  if (!target) return undefined;
  const ids = (outline[target.section] ?? []).map(point => point.id).filter(id => id !== pointId);
  const index = target.list ? moverGapIndex(ids, place) : ids.length;
  if (index === undefined) return undefined;
  return { section: target.section, previous: ids[index - 1] ?? null, next: ids[index] ?? null };
}

/** A point's sub-points in the order its list shows them. */
export function shownSubPointIds(outline: SermonOutline, pointId: string): string[] | undefined {
  const section = findPointSection(outline, pointId);
  const point = section && (outline[section] ?? []).find(candidate => candidate.id === pointId);
  return point ? sortSubPointsByPosition(point.subPoints ?? []).map(sub => sub.id) : undefined;
}

/**
 * The gap among a point's sub-points a sub-point was let go at, read against the plan as it is NOW. `undefined` when
 * the container is not a list of sub-points, its point is gone, the sub-point no longer stands under that point
 * (a release never moves it under another one), or neither named neighbour stands there any more.
 */
export function subPointGapFromMover(outline: SermonOutline, place: MoverPlace, subPointId: string): OutlineSubpointGap | undefined {
  const parentId = subPointListParent(place.container);
  const shown = parentId ? shownSubPointIds(outline, parentId) : undefined;
  if (!parentId || !shown || findSubPointParent(outline, subPointId)?.point.id !== parentId) return undefined;
  const ids = shown.filter(id => id !== subPointId);
  const index = moverGapIndex(ids, place);
  if (index === undefined) return undefined;
  return { parentId, previous: ids[index - 1] ?? null, next: ids[index] ?? null };
}
