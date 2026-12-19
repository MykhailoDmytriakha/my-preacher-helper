import { sortSubPointsByPosition } from '@/utils/subPoints';

import type { OutlinePoint, SermonOutline, SubPoint } from '@/models/models';

/**
 * The four moves a plan can make — as pure functions, so the rules are testable
 * without a drag library and stay identical whether the move came from a pointer,
 * a keyboard or a button.
 *
 * THE PLAN IS TWO LEVELS DEEP: points, and sub-points under them. That is the
 * whole model, and these functions are what keeps a drag from inventing a third
 * one. When a point that HAS sub-points is nested into another point, its
 * children travel with it and land beside it — the alternative (refusing the
 * move, or dropping the children) either blocks a natural gesture or destroys
 * text, and the interface says so during the drag rather than surprising anyone.
 *
 * Every function returns a NEW outline and leaves the input untouched; a move
 * that cannot be made returns the outline unchanged rather than a half-applied one.
 */

export type SectionKey = 'introduction' | 'main' | 'conclusion';

export type OutlinePointGap = { section: SectionKey; previous: string | null; next: string | null };
export type OutlineSubpointGap = { parentId: string; previous: string | null; next: string | null };
export type OutlinePointOrder = Record<SectionKey, { id: string }[]>;

export const SECTION_KEYS: SectionKey[] = ['introduction', 'main', 'conclusion'];

const listOf = (outline: SermonOutline, section: SectionKey): OutlinePoint[] =>
  outline[section] ?? [];

const withList = (
  outline: SermonOutline,
  section: SectionKey,
  next: OutlinePoint[]
): SermonOutline => ({ ...outline, [section]: next });

/** Sub-points carry a fractional `position`; after any reorder it is renumbered. */
const renumber = (subPoints: SubPoint[]): SubPoint[] =>
  subPoints.map((sp, index) => ({ ...sp, position: index }));

const SPOKEN_LIMIT = 60;
export const shortSpokenText = (text: string) => (text.length > SPOKEN_LIMIT ? `${text.slice(0, SPOKEN_LIMIT - 3).trimEnd()}…` : text);

/**
 * A point's or sub-point's own words; '' when it is gone. Spoken labels are shortened by default.
 * Two points that would sound alike get their order among them ("Grace (2)"): a live region does
 * not repeat a sentence it has just said, so the second place would go silent
 * (BUG-20261006-drag-announcement-place-imprecise).
 */
export function outlinePointText(outline: SermonOutline, id: string, { fullText = false } = {}): string {
  const entries: { id: string; label: string }[] = [];
  const labelOf = (text: string) => fullText ? text : shortSpokenText(text);
  for (const section of ['introduction', 'main', 'conclusion'] as const) {
    for (const point of outline[section] ?? []) {
      entries.push({ id: point.id, label: labelOf(point.text) });
      for (const sub of sortSubPointsByPosition(point.subPoints)) entries.push({ id: sub.id, label: labelOf(sub.text) });
    }
  }
  if (!entries.some(entry => entry.id === id)) return '';
  // Every final label is unique: a number for words said alike skips any label already taken,
  // including a point whose own words happen to read "Grace (1)".
  const count = new Map<string, number>();
  entries.forEach(entry => count.set(entry.label, (count.get(entry.label) ?? 0) + 1));
  const taken = new Set(entries.filter(entry => count.get(entry.label) === 1).map(entry => entry.label));
  const next = new Map<string, number>();
  for (const entry of entries) {
    let label = entry.label;
    if (count.get(entry.label)! > 1) {
      let n = next.get(entry.label) ?? 1;
      while (taken.has(`${entry.label} (${n})`)) n += 1;
      label = `${entry.label} (${n})`;
      next.set(entry.label, n + 1);
      taken.add(label);
    }
    if (entry.id === id) return label;
  }
  return '';
}

export const findPointSection = (
  outline: SermonOutline,
  pointId: string
): SectionKey | null => {
  for (const section of SECTION_KEYS) {
    if (listOf(outline, section).some((p) => p.id === pointId)) return section;
  }
  return null;
};

export const findSubPointParent = (
  outline: SermonOutline,
  subPointId: string
): { section: SectionKey; point: OutlinePoint; index: number } | null => {
  for (const section of SECTION_KEYS) {
    for (const point of listOf(outline, section)) {
      const index = point.subPoints?.findIndex((sp) => sp.id === subPointId) ?? -1;
      if (index >= 0) return { section, point, index };
    }
  }
  return null;
};

/** Reorder within a section, or move to another one. */
export function movePoint(
  outline: SermonOutline,
  pointId: string,
  toSection: SectionKey,
  toIndex: number
): SermonOutline {
  const fromSection = findPointSection(outline, pointId);
  if (!fromSection) return outline;

  const fromList = [...listOf(outline, fromSection)];
  const currentIndex = fromList.findIndex((p) => p.id === pointId);
  const [moved] = fromList.splice(currentIndex, 1);
  if (!moved) return outline;

  if (fromSection === toSection) {
    // The index was measured against the list WITH the point still in it, so an
    // insert further down has to account for the gap the removal just left.
    const target = Math.max(0, Math.min(toIndex > currentIndex ? toIndex - 1 : toIndex, fromList.length));
    fromList.splice(target, 0, moved);
    return withList(outline, fromSection, fromList);
  }

  const toList = [...listOf(outline, toSection)];
  toList.splice(Math.max(0, Math.min(toIndex, toList.length)), 0, moved);
  return withList(withList(outline, fromSection, fromList), toSection, toList);
}

/** A move needs the displayed order, with no copy of the words. */
export function outlinePointOrder(outline: SermonOutline): OutlinePointOrder {
  const ids = (section: SectionKey) => listOf(outline, section).map(({ id }) => ({ id }));
  return { introduction: ids('introduction'), main: ids('main'), conclusion: ids('conclusion') };
}

/** Whether an observed document shows the same point order, ignoring the words. */
export function hasOutlinePointOrder(value: unknown, expected: OutlinePointOrder): boolean {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false;
  const outline = value as Partial<Record<SectionKey, unknown>>;
  return SECTION_KEYS.every(section => {
    const points = outline[section] ?? [];
    return Array.isArray(points) && points.length === expected[section].length && points.every((point, index) =>
      point !== null && typeof point === 'object' && 'id' in point && point.id === expected[section][index].id);
  });
}

/** The same points with their own words, in another shown order. Undefined when the two do not hold the same points. */
export function inOutlinePointOrder(outline: SermonOutline, order: OutlinePointOrder): SermonOutline | undefined {
  const rows = SECTION_KEYS.flatMap(section => listOf(outline, section));
  const points = new Map(rows.map(point => [point.id, point]));
  if (points.size !== rows.length) return undefined;
  const ids = SECTION_KEYS.flatMap(section => order[section]).map(({ id }) => id);
  if (new Set(ids).size !== ids.length || ids.length !== points.size || !ids.every(id => points.has(id))) return undefined;
  return SECTION_KEYS.reduce((result, section) => withList(result, section, order[section].map(({ id }) => points.get(id)!)), outline);
}

/** Read the same neighbours the rows displayed. Leave unrelated points and the original plan untouched. */
function inDisplayedOrder(outline: SermonOutline, ...parents: string[]): SermonOutline {
  let result = outline;
  for (const section of SECTION_KEYS) {
    const points = listOf(outline, section);
    const needsSort = (point: OutlinePoint) => parents.includes(point.id)
      && point.subPoints?.some((sub, i, all) => i > 0 && sub.position < all[i - 1].position);
    if (points.some(needsSort)) {
      result = withList(result, section, points.map(point => needsSort(point)
        ? { ...point, subPoints: sortSubPointsByPosition(point.subPoints) } : point));
    }
  }
  return result;
}

export function outlineSubpointGap(outline: SermonOutline, subPointId: string): OutlineSubpointGap | undefined {
  const home = findSubPointParent(outline, subPointId);
  if (!home) return undefined;
  const siblings = sortSubPointsByPosition(home.point.subPoints);
  const index = siblings.findIndex(sub => sub.id === subPointId);
  return { parentId: home.point.id, previous: siblings[index - 1]?.id ?? null, next: siblings[index + 1]?.id ?? null };
}

function outlineGapBounds(rows: readonly { id: string }[], gap: { previous: string | null; next: string | null }) {
  const previous = gap.previous === null ? -1 : rows.findIndex(row => row.id === gap.previous);
  const next = gap.next === null ? rows.length : rows.findIndex(row => row.id === gap.next);
  if ((gap.previous !== null && previous < 0) || next < 0 || previous >= next) return undefined;
  return { previous, next, insertAt: gap.next === null ? previous + 1 : next };
}

/** A missing anchor or parent leaves the gesture unresolved. */
export function projectOutlineSubpoint(outline: SermonOutline, subPointId: string, gap: OutlineSubpointGap): SermonOutline | undefined {
  const home = findSubPointParent(outline, subPointId);
  const section = findPointSection(outline, gap.parentId);
  if (!home || !section || gap.previous === subPointId || gap.next === subPointId) return undefined;
  const ordered = inDisplayedOrder(outline, home.point.id, gap.parentId);
  const siblings = listOf(ordered, section).find(point => point.id === gap.parentId)?.subPoints ?? [];
  const bounds = outlineGapBounds(siblings, gap);
  if (!bounds) return undefined;
  if (home.point.id === gap.parentId) {
    const index = siblings.findIndex(sub => sub.id === subPointId);
    if (index > bounds.previous && index < bounds.next) return outline;
  }
  return moveSubPoint(ordered, subPointId, gap.parentId, bounds.insertAt);
}

/** The section and adjacent points visible when the person placed this point. */
export function outlinePointGap(outline: Partial<Record<SectionKey, readonly { id: string }[]>>, pointId: string): OutlinePointGap | undefined {
  const section = SECTION_KEYS.find(key => outline[key]?.some(point => point.id === pointId));
  if (!section) return undefined;
  const points = outline[section] ?? [];
  const index = points.findIndex(point => point.id === pointId);
  return { section, previous: points[index - 1]?.id ?? null, next: points[index + 1]?.id ?? null };
}

/** Project a deliberate placement onto the current outline without rewriting other points. */
export function projectOutlinePoint(outline: SermonOutline, pointId: string, gap: OutlinePointGap): SermonOutline | undefined {
  const opening = findPointSection(outline, pointId);
  if (!opening || gap.previous === pointId || gap.next === pointId) return undefined;
  const points = listOf(outline, gap.section);
  const bounds = outlineGapBounds(points, gap);
  if (!bounds) return undefined;
  const current = points.findIndex(point => point.id === pointId);
  if (current > bounds.previous && current < bounds.next) return outline;
  return movePoint(outline, pointId, gap.section, bounds.insertAt);
}

/** One place a sub-point may be put under a point: the gap, the sub-point it would stand after, and whether it stands there now. */
export type OutlineSubpointPlace = { gap: OutlineSubpointGap; after: { id: string; text: string } | null; current: boolean };

/**
 * Every place this sub-point can take: section by section, point by point, each gap among that point's other
 * sub-points. The same gap a drag records (`outlineSubpointGap`), so a command and a gesture name a place in one way.
 */
export function outlineSubpointPlaces(outline: SermonOutline, subPointId: string): { section: SectionKey; point: { id: string; text: string }; places: OutlineSubpointPlace[] }[] {
  const now = outlineSubpointGap(outline, subPointId);
  if (!now) return [];
  return subpointPlaces(outline, { subPointId, now });
}

function subpointPlaces(outline: SermonOutline, source: { subPointId: string; now: OutlineSubpointGap } | { point: OutlinePoint }) {
  const arrivingPoint = 'point' in source ? source.point : undefined;
  return SECTION_KEYS.flatMap(section => listOf(outline, section)
    .filter(point => point.id !== arrivingPoint?.id)
    .map(point => {
      const others = sortSubPointsByPosition(point.subPoints).filter(sub => !('subPointId' in source) || sub.id !== source.subPointId);
      const places = Array.from({ length: others.length + 1 }, (_, index): OutlineSubpointPlace => {
        const previous = others[index - 1], next = others[index];
        const gap = { parentId: point.id, previous: previous?.id ?? null, next: next?.id ?? null };
        const now = 'now' in source ? source.now : undefined;
        return { gap, after: previous ? { id: previous.id, text: previous.text } : null,
          current: now?.parentId === gap.parentId && now.previous === gap.previous && now.next === gap.next };
      });
      const available = places.filter((place, index) => arrivingPoint
        ? subpointInsertionPositions(others, index, 1 + (arrivingPoint.subPoints?.length ?? 0))
        : place.current || subpointMovePosition(others[index - 1]?.position, others[index]?.position) !== undefined);
      return { section, point: { id: point.id, text: point.text }, places: available };
    }));
}

/** A point can become a sub-point in any gap under another point, including one with no sub-points yet. */
export function outlinePointNestingPlaces(outline: SermonOutline, pointId: string) {
  const section = findPointSection(outline, pointId);
  const point = section && listOf(outline, section).find(candidate => candidate.id === pointId);
  return point ? subpointPlaces(outline, { point }) : [];
}

/** Give the arrivals room between their neighbours, or use the board's usual spacing at the end. */
function subpointArrivalPositions(before: number | undefined, after: number | undefined, count: number): number[] {
  if (count === 1) {
    if (before !== undefined && after !== undefined) return [(before + after) / 2];
    if (before !== undefined) return [before + 1000];
    return [after === undefined ? 1000 : after > 0 ? after / 2 : after - 1000];
  }
  const start = before ?? (after === undefined || after > 0 ? 0 : after - (count + 1) * 1000);
  const step = after === undefined ? 1000 : (after - start) / (count + 1);
  return Array.from({ length: count }, (_, index) => start + (index + 1) * step);
}

export function subpointInsertionPositions(siblings: readonly SubPoint[], at: number, count: number): number[] | undefined {
  return positionsBetween(siblings[at - 1]?.position, siblings[at]?.position, count);
}

function positionsBetween(before: number | undefined, after: number | undefined, count: number): number[] | undefined {
  const positions = subpointArrivalPositions(before, after, count);
  // A gap too narrow for the entire block stays unavailable; its neighbours keep their positions.
  const fits = positions.every((position, index) => {
    const previous = index === 0 ? before : positions[index - 1];
    return Number.isFinite(position) && (previous === undefined || position > previous) && (after === undefined || position < after);
  });
  return fits ? positions : undefined;
}

function subpointMovePosition(before?: number, after?: number, preferred?: number) {
  if (preferred !== undefined && Number.isFinite(preferred)
    && (before === undefined || preferred > before) && (after === undefined || preferred < after)) return preferred;
  // Existing ties need the board's legacy repair. Never create a tie by rounding an exhausted gap.
  if (before !== undefined && before === after) return before;
  return positionsBetween(before, after, 1)?.[0];
}

/**
 * A sub-point put into a gap the way the structure page keeps its plan. The order is the one
 * `projectOutlineSubpoint` gives — the order a signed move is checked by — while every other sub-point keeps the
 * position it had, and the moved one takes a position between its new neighbours.
 *
 * The page spaces sub-points widely and lays a point's own thoughts between them by position. The plan editor's
 * board numbers both points anew from zero after a move, which lifts every sub-point above those thoughts.
 * Existing ties are repaired as before. An exhausted gap between distinct positions is unavailable.
 *
 * `position`: the position to give it, when it lies between the neighbours — the way back of a move puts the
 * sub-point at the very height it had among the point's own thoughts, not merely between the same two sub-points.
 */
export function placeOutlineSubpoint(outline: SermonOutline, subPointId: string, gap: OutlineSubpointGap, position?: number): SermonOutline | undefined {
  const moved = projectOutlineSubpoint(outline, subPointId, gap);
  const home = findSubPointParent(outline, subPointId);
  if (!moved || moved === outline || !home) return moved;
  const was = new Map(SECTION_KEYS.flatMap(section => listOf(outline, section)).flatMap(point => (point.subPoints ?? []).map(sub => [sub.id, sub.position] as const)));
  const arrival = findSubPointParent(moved, subPointId)!;
  const rows = arrival.point.subPoints!;
  const newPosition = subpointMovePosition(was.get(rows[arrival.index - 1]?.id), was.get(rows[arrival.index + 1]?.id), position);
  if (newPosition === undefined) return undefined;
  const spaced = (point: SermonOutline['main'][number]) => {
    if (!point.subPoints || (point.id !== home.point.id && point.id !== gap.parentId)) return point;
    const kept = point.subPoints.map(sub => sub.id === subPointId ? sub : { ...sub, position: was.get(sub.id) ?? sub.position });
    if (point.id !== gap.parentId) return { ...point, subPoints: kept };
    const placed = kept.map(sub => sub.id === subPointId ? { ...sub, position: newPosition } : sub);
    const rising = placed.every((sub, index) => index === 0 || sub.position > placed[index - 1].position);
    return { ...point, subPoints: rising ? placed : placed.map((sub, index) => ({ ...sub, position: (index + 1) * 1000 })) };
  };
  return { introduction: moved.introduction.map(spaced), main: moved.main.map(spaced), conclusion: moved.conclusion.map(spaced) };
}

/** One place a point may be put: the gap, the point it would stand after, and whether it stands there now. */
export type OutlinePointPlace = { gap: OutlinePointGap; after: { id: string; text: string } | null; current: boolean };

/**
 * Every place this point can take, section by section, in the order the plan shows them. A place is the pair of
 * neighbours the point would stand between, the point itself left out: the same gap a drag records, so a command
 * and a gesture name a place in one way.
 */
export function outlinePointPlaces(outline: SermonOutline, pointId: string): OutlinePointPlace[] {
  const now = outlinePointGap(outline, pointId);
  if (!now) return [];
  return pointPlaces(outline, pointId, now);
}

/** Every section has a place for a promoted sub-point, even an empty section. */
export function outlineSubpointPromotionPlaces(outline: SermonOutline, subPointId: string): OutlinePointPlace[] {
  return findSubPointParent(outline, subPointId) ? pointPlaces(outline) : [];
}

function pointPlaces(outline: SermonOutline, pointId?: string, now?: OutlinePointGap): OutlinePointPlace[] {
  return SECTION_KEYS.flatMap(section => {
    const others = listOf(outline, section).filter(point => point.id !== pointId);
    return Array.from({ length: others.length + 1 }, (_, index): OutlinePointPlace => {
      const previous = others[index - 1], next = others[index];
      return { gap: { section, previous: previous?.id ?? null, next: next?.id ?? null },
        after: previous ? { id: previous.id, text: previous.text } : null,
        current: section === now?.section && (previous?.id ?? null) === now.previous && (next?.id ?? null) === now.next };
    });
  });
}

/**
 * A point becomes a sub-point of another point. Its own sub-points follow it and
 * land right after it under the new parent — see the note at the top of the file.
 */
export function nestPointUnderPoint(
  outline: SermonOutline,
  pointId: string,
  targetPointId: string
): SermonOutline {
  if (pointId === targetPointId) return outline;
  const fromSection = findPointSection(outline, pointId);
  const targetSection = findPointSection(outline, targetPointId);
  if (!fromSection || !targetSection) return outline;

  const fromList = [...listOf(outline, fromSection)];
  const movedIndex = fromList.findIndex((p) => p.id === pointId);
  const [moved] = fromList.splice(movedIndex, 1);
  if (!moved) return outline;

  let next = withList(outline, fromSection, fromList);
  const targetList = [...listOf(next, targetSection)];
  const targetIndex = targetList.findIndex((p) => p.id === targetPointId);
  if (targetIndex < 0) return outline;

  const target = targetList[targetIndex];
  const arrivals: SubPoint[] = [
    { id: moved.id, text: moved.text, position: 0, ...(moved.note ? { note: moved.note } : {}) },
    ...(moved.subPoints ?? []),
  ];
  targetList[targetIndex] = {
    ...target,
    subPoints: renumber([...(target.subPoints ?? []), ...arrivals]),
  };
  next = withList(next, targetSection, targetList);
  return next;
}

/**
 * A point becomes a sub-point of `targetPointId` AT A CHOSEN SLOT.
 *
 * This is the case the board was showing a line for and then doing nothing about:
 * dropping a point into the seam between two sub-points is a perfectly ordinary
 * intention — "put it under this point, right here" — and it has to land where
 * the line promised, not at the end.
 */
export function nestPointUnderPointAt(
  outline: SermonOutline,
  pointId: string,
  targetPointId: string,
  index: number
): SermonOutline {
  const nested = nestPointUnderPoint(outline, pointId, targetPointId);
  if (nested === outline) return outline;

  const section = findPointSection(nested, targetPointId);
  if (!section) return nested;

  return withList(
    nested,
    section,
    listOf(nested, section).map((point) => {
      if (point.id !== targetPointId) return point;
      const subPoints = [...(point.subPoints ?? [])];
      // `nestPointUnderPoint` appended the arrivals; move them to the requested slot.
      const arrivalsStart = subPoints.findIndex((sp) => sp.id === pointId);
      if (arrivalsStart < 0) return point;
      const arrivals = subPoints.splice(arrivalsStart);
      const at = Math.max(0, Math.min(index, subPoints.length));
      subPoints.splice(at, 0, ...arrivals);
      return { ...point, subPoints: renumber(subPoints) };
    })
  );
}

/** A sub-point leaves its parent and becomes a point of its own. */
export function outdentSubPoint(
  outline: SermonOutline,
  subPointId: string,
  toSection: SectionKey,
  toIndex: number
): SermonOutline {
  const found = findSubPointParent(outline, subPointId);
  if (!found) return outline;
  const { section, point, index } = found;

  const subPoints = [...(point.subPoints ?? [])];
  const [moved] = subPoints.splice(index, 1);
  if (!moved) return outline;

  const sourceList = listOf(outline, section).map((p) =>
    p.id === point.id ? { ...p, subPoints: renumber(subPoints) } : p
  );
  let next = withList(outline, section, sourceList);

  const promoted: OutlinePoint = {
    id: moved.id,
    text: moved.text,
    ...(moved.note ? { note: moved.note } : {}),
  };
  const targetList = [...listOf(next, toSection)];
  targetList.splice(Math.max(0, Math.min(toIndex, targetList.length)), 0, promoted);
  next = withList(next, toSection, targetList);
  return next;
}

/** Promote into a named gap and keep the positions of the sub-points left under the old parent. */
export function placePromotedSubpoint(outline: SermonOutline, subPointId: string, gap: OutlinePointGap): SermonOutline | undefined {
  const home = findSubPointParent(outline, subPointId);
  if (!home) return undefined;
  const promoted = outdentSubPoint(outline, subPointId, home.section, listOf(outline, home.section).length);
  const placed = projectOutlinePoint(promoted, subPointId, gap);
  if (!placed) return undefined;
  return withList(placed, home.section, listOf(placed, home.section).map(point => point.id === home.point.id
    ? { ...point, subPoints: home.point.subPoints?.filter(sub => sub.id !== subPointId) } : point));
}

/** Nest the point and its children as one block, keeping the positions of the sub-points already there. */
export function placeNestedPoint(outline: SermonOutline, pointId: string, gap: OutlineSubpointGap): SermonOutline | undefined {
  const section = findPointSection(outline, gap.parentId);
  if (!section) return undefined;
  const ordered = inDisplayedOrder(outline, pointId, gap.parentId);
  const siblings = listOf(ordered, section).find(point => point.id === gap.parentId)?.subPoints ?? [];
  const bounds = outlineGapBounds(siblings, gap);
  if (!bounds) return undefined;
  const { insertAt } = bounds;
  const nested = nestPointUnderPointAt(ordered, pointId, gap.parentId, insertAt);
  if (nested === ordered) return undefined;
  const nestedSiblings = listOf(nested, section).find(point => point.id === gap.parentId)?.subPoints ?? [];
  const count = nestedSiblings.length - siblings.length;
  const positions = subpointInsertionPositions(siblings, insertAt, count);
  if (!positions) return undefined;
  const arrivals = nestedSiblings.slice(insertAt, insertAt + count).map((sub, index) => ({ ...sub, position: positions[index] }));
  const placed = [...siblings.slice(0, insertAt), ...arrivals, ...siblings.slice(insertAt)];
  return withList(nested, section, listOf(nested, section).map(point => point.id === gap.parentId
    ? { ...point, subPoints: placed } : point));
}

/** A sub-point moves under a different point, or to another slot under the same one. */
export function moveSubPoint(
  outline: SermonOutline,
  subPointId: string,
  toPointId: string,
  toIndex: number
): SermonOutline {
  const found = findSubPointParent(outline, subPointId);
  const toSection = findPointSection(outline, toPointId);
  if (!found || !toSection) return outline;

  const moved = found.point.subPoints?.[found.index];
  if (!moved) return outline;

  const sameParent = found.point.id === toPointId;
  const detached = [...(found.point.subPoints ?? [])];
  detached.splice(found.index, 1);

  const withoutMoved = withList(
    outline,
    found.section,
    listOf(outline, found.section).map((p) =>
      p.id === found.point.id ? { ...p, subPoints: renumber(detached) } : p
    )
  );

  const insertAt = sameParent && toIndex > found.index ? toIndex - 1 : toIndex;
  return withList(
    withoutMoved,
    toSection,
    listOf(withoutMoved, toSection).map((p) => {
      if (p.id !== toPointId) return p;
      const list = [...(p.subPoints ?? [])];
      list.splice(Math.max(0, Math.min(insertAt, list.length)), 0, moved);
      return { ...p, subPoints: renumber(list) };
    })
  );
}
