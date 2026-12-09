/**
 * The structure board's points and sub-points on the mover (`frontend/app/mover/`): how their lists are named on the
 * page, and how the place the hand reports becomes a gap of the plan (`utils/outlineDnd.ts`) — the same gap the
 * «Переместить…» commands name, so a command and a hand put a point in one way.
 *
 * The destination container names the level: a section takes points, and a point takes sub-points.
 */
import { moverGapIndex, type MoverCarried, type MoverPlace } from '@/mover/react';
import {
  SECTION_KEYS, findPointSection, findSubPointParent, placeNestedPoint, placeOutlineSubpoint,
  type OutlinePointGap, type OutlineSubpointGap, type SectionKey,
} from '@/utils/outlineDnd';
import { buildSubPointRenderableEntries, sortSubPointsByPosition } from '@/utils/subPoints';

import { parseThoughtLaneId } from './thoughtMover';

import type { Item, SermonOutline } from '@/models/models';

export const POINT_KIND = 'point';
export const SUBPOINT_KIND = 'subpoint';
export const OUTLINE_KINDS = [POINT_KIND, SUBPOINT_KIND] as const;
export const OUTLINE_ACCEPTS = OUTLINE_KINDS.join(' ');
export const OUTLINE_RIGHT_BAND = { kinds: OUTLINE_ACCEPTS, offset: 56 };
export const isOutlineKind = (kind: string): kind is typeof OUTLINE_KINDS[number] => kind === POINT_KIND || kind === SUBPOINT_KIND;

/** Read the carried node on its opening level, including the parent a sub-point must still belong to. */
export function outlineHandSource(outline: SermonOutline, carried: Pick<MoverCarried, 'id' | 'kind'>) {
  if (carried.kind === POINT_KIND) {
    const section = findPointSection(outline, carried.id);
    return section ? { section, parentId: null } : undefined;
  }
  if (carried.kind !== SUBPOINT_KIND) return undefined;
  const home = findSubPointParent(outline, carried.id);
  return home ? { section: home.section, parentId: home.point.id } : undefined;
}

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

/** The sidebar's sub-point list and the ordinary point's mixed lane name the same destination level. */
export function subPointListParent(containerId: string): string | null {
  const lane = parseThoughtLaneId(containerId);
  if (lane?.pointId && !lane.subPointId) return lane.pointId;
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
 * The gap among a point's sub-points as the list shows them. Only sibling boxes name the gap, even in a mixed lane.
 */
export function subPointGapFromMover(outline: SermonOutline, place: MoverPlace, carriedId: string): OutlineSubpointGap | undefined {
  const parentId = subPointListParent(place.container);
  const shown = parentId ? shownSubPointIds(outline, parentId) : undefined;
  if (!parentId || !shown) return undefined;
  const ids = shown.filter(id => id !== carriedId);
  const index = moverGapIndex(ids, place);
  if (index === undefined) return undefined;
  return { parentId, previous: ids[index - 1] ?? null, next: ids[index] ?? null };
}

/** The same projection admits both the drawn place and its release. An unrepresentable gap never opens. */
export function insideDropFromMover(outline: SermonOutline, place: MoverPlace, carried: Pick<MoverCarried, 'id' | 'kind'>) {
  const gap = subPointGapFromMover(outline, place, carried.id);
  if (!gap || !isOutlineKind(carried.kind)) return undefined;
  const after = carried.kind === POINT_KIND
    ? placeNestedPoint(outline, carried.id, gap)
    : placeOutlineSubpoint(outline, carried.id, gap);
  if (!after) return undefined;
  const section = findPointSection(after, gap.parentId);
  const parent = section && after[section].find(point => point.id === gap.parentId);
  if (!parent) return undefined;
  const source = carried.kind === POINT_KIND && findPointSection(outline, carried.id);
  const movesChildren = Boolean(source && outline[source].find(point => point.id === carried.id)?.subPoints?.length);
  return { gap, after, parent, movesChildren };
}

/**
 * Where the first arrival stands in the mixed lane. Skip the other arrivals when naming an existing entry to
 * draw the gap before: they will appear on release and the one gap carries the note about them.
 */
export function insideDropPreview(
  drop: NonNullable<ReturnType<typeof insideDropFromMover>>, carriedId: string, items: Item[], entryIds: readonly string[],
) {
  const entries = buildSubPointRenderableEntries(items, drop.parent.subPoints);
  const ids = entries.map(entry => entry.type === 'item' ? entry.item.id : entry.subPoint.id);
  const index = ids.indexOf(carriedId);
  if (index < 0) return undefined;
  const original = new Set(entryIds);
  return {
    before: ids.slice(index + 1).find(id => original.has(id)) ?? null,
    order: ids.filter(id => original.has(id)),
  };
}
