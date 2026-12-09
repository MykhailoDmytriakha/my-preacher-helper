/**
 * Where a thought stands on the structure board, and what has to be stored for it to stand there.
 *
 * A thought's place is kept in three forms at once: the saved list of its section (order), the pair
 * «point / sub-point» (which lane), and an optional number (`position`). They answer different questions:
 *
 *  - THE LIST carries the order of thoughts inside a lane. The board and the plan read it in a point without
 *    sub-points, in a sub-point, among unassigned thoughts.
 *  - THE NUMBER says one thing the list cannot: how high one of a point's OWN thoughts stands among the headings
 *    of its sub-points (a heading is not in the list). A thought without a number stands below them, in list order.
 *
 * A place is named the way a hand shows it — the lane and the two neighbours — and this module is the only
 * translation of that into the stored forms. A stored number is kept growing along the list inside a lane, so a
 * build that still sorts a lane by number shows the same order.
 */
import { buildSubPointRenderableEntries } from '@/utils/subPoints';
import { canonicalizeStructure, normalizeStructure, removeThoughtIdFromStructure } from '@/utils/thoughtOrdering';

import type { Sermon, SermonOutline, SermonPoint, ThoughtsBySection } from '@/models/models';

export type BoardSection = 'introduction' | 'main' | 'conclusion' | 'ambiguous';
export const BOARD_SECTIONS: readonly BoardSection[] = ['introduction', 'main', 'conclusion', 'ambiguous'];

/** A lane holds thoughts: a section's unassigned thoughts, a point's own thoughts, or a sub-point's. */
export interface ThoughtLane {
  section: BoardSection;
  pointId: string | null;
  subPointId: string | null;
}

/**
 * A lane and the two things the thought stands between. A neighbour is a thought of the lane or — in a point's own
 * lane — one of its sub-points; `null` is the lane's edge.
 */
export interface ThoughtPlace extends ThoughtLane {
  previous: string | null;
  next: string | null;
}

/** The hand moved one card. These other rows only need their existing lane recorded in the section list. */
export interface ThoughtBoardRepairCapture {
  movedId: string;
  lane: ThoughtLane & { pointId: string };
  previous: string | null;
  next: string | null;
  anchors: { id: string; date: string }[];
}

/** What the board keeps per thought; the board's own item type has more fields, and they are carried untouched. */
export interface PlacedThought {
  id: string;
  outlinePointId?: string | null;
  subPointId?: string | null;
  position?: number;
}

export type ThoughtBoard<T extends PlacedThought> = Record<string, T[]>;

/** One thing standing in a lane, top to bottom: a thought, or the heading of a sub-point. */
export interface LaneEntry {
  kind: 'thought' | 'subPoint';
  id: string;
  /** The number that orders it among numbered entries; a thought without a stored number has none. */
  position?: number;
}

const POSITION_STEP = 1000;

const numbered = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);

function pointOf(outline: SermonOutline | undefined, section: BoardSection, pointId: string | null): SermonPoint | undefined {
  if (!pointId || section === 'ambiguous') return undefined;
  return outline?.[section]?.find(point => point.id === pointId);
}

/** The lane a thought belongs to, as the board draws it: a link to a point or sub-point that is not there counts as none. */
export function thoughtLaneOf<T extends PlacedThought>(thought: T, section: BoardSection, outline: SermonOutline | undefined): ThoughtLane {
  const point = pointOf(outline, section, thought.outlinePointId ?? null);
  if (!point) return { section, pointId: null, subPointId: null };
  const subPoint = thought.subPointId ? point.subPoints?.find(sub => sub.id === thought.subPointId) : undefined;
  return { section, pointId: point.id, subPointId: subPoint?.id ?? null };
}

const sameLane = (a: ThoughtLane, b: ThoughtLane): boolean =>
  a.section === b.section && a.pointId === b.pointId && a.subPointId === b.subPointId;

export const sameThoughtPlace = (a: ThoughtPlace, b: ThoughtPlace): boolean =>
  sameLane(a, b) && a.previous === b.previous && a.next === b.next;

export function captureThoughtBoardRepair(sermon: Pick<Sermon, 'thoughts' | 'outline' | 'structure' | 'thoughtsBySection'>,
  movedId: string, place: ThoughtPlace): ThoughtBoardRepairCapture | undefined {
  const { section, pointId, subPointId } = place;
  if (!pointId) return;
  const lane = { section, pointId, subPointId };
  const stored = normalizeStructure(sermon.structure ?? sermon.thoughtsBySection);
  const listed = new Set(stored[section]);
  const inferred = new Map(sermon.thoughts.filter(thought => thought.id !== movedId && !listed.has(thought.id)
    && typeof thought.date === 'string' && sameLane(thoughtLaneOf(thought, section, sermon.outline), lane))
    .map(thought => [thought.id, thought]));
  if (!BOARD_SECTIONS.some(other => other !== section && stored[other]?.some(id => inferred.has(id)))) return;
  // Use the order the board gave the unlisted cards together, including any that are absent from every saved list.
  const anchors = (canonicalizeStructure(sermon)[section] ?? []).flatMap(id => {
    const thought = inferred.get(id);
    return thought ? [{ id, date: thought.date }] : [];
  });
  return { movedId, lane, previous: place.previous, next: place.next, anchors };
}

/** The thoughts of a lane in the order of the section's list. */
function laneThoughts<T extends PlacedThought>(items: T[], lane: ThoughtLane, outline: SermonOutline | undefined): T[] {
  return items.filter(item => sameLane(thoughtLaneOf(item, lane.section, outline), lane));
}

/**
 * What stands in a lane, top to bottom — the same reading the board and the plan use (`buildSubPointRenderableEntries`).
 * `without` leaves one thought out: the one in the hand.
 */
export function thoughtLaneEntries<T extends PlacedThought>(
  board: ThoughtBoard<T>, outline: SermonOutline | undefined, lane: ThoughtLane, without?: string,
): LaneEntry[] {
  const items = (board[lane.section] ?? []).filter(item => item.id !== without);
  const point = pointOf(outline, lane.section, lane.pointId);
  if (lane.pointId && !point) return [];
  if (point && !lane.subPointId && point.subPoints?.length) {
    const ofPoint = items.filter(item => thoughtLaneOf(item, lane.section, outline).pointId === point.id);
    return buildSubPointRenderableEntries(ofPoint, point.subPoints).map(entry => entry.type === 'item'
      ? { kind: 'thought' as const, id: entry.item.id, ...(numbered(entry.item.position) && { position: entry.item.position }) }
      : { kind: 'subPoint' as const, id: entry.subPoint.id, position: entry.subPoint.position });
  }
  if (lane.subPointId && !point?.subPoints?.some(sub => sub.id === lane.subPointId)) return [];
  return laneThoughts(items, lane, outline).map(item => ({ kind: 'thought' as const, id: item.id, ...(numbered(item.position) && { position: item.position }) }));
}

function findThought<T extends PlacedThought>(board: ThoughtBoard<T>, thoughtId: string): { section: BoardSection; item: T } | undefined {
  for (const section of BOARD_SECTIONS) {
    const item = board[section]?.find(candidate => candidate.id === thoughtId);
    if (item) return { section, item };
  }
  return undefined;
}

/** The place a thought stands in now. */
export function thoughtPlaceOf<T extends PlacedThought>(board: ThoughtBoard<T>, outline: SermonOutline | undefined, thoughtId: string): ThoughtPlace | undefined {
  const found = findThought(board, thoughtId);
  if (!found) return undefined;
  const lane = thoughtLaneOf(found.item, found.section, outline);
  const entries = thoughtLaneEntries(board, outline, lane);
  const index = entries.findIndex(entry => entry.kind === 'thought' && entry.id === thoughtId);
  if (index < 0) return undefined;
  return { ...lane, previous: entries[index - 1]?.id ?? null, next: entries[index + 1]?.id ?? null };
}

/**
 * Where among the lane's entries the place is: the index the thought would take, counted without the thought itself.
 * `undefined` when a named neighbour is not in the lane any more, or the two named neighbours do not stand together.
 */
function placeIndex(entries: LaneEntry[], place: ThoughtPlace): number | undefined {
  const previous = place.previous === null ? -1 : entries.findIndex(entry => entry.id === place.previous);
  const next = place.next === null ? entries.length : entries.findIndex(entry => entry.id === place.next);
  if (place.previous !== null && previous < 0) return undefined;
  if (place.next !== null && next < 0) return undefined;
  return next === previous + 1 ? next : undefined;
}

/**
 * The number to store for a thought put at `index` of `entries` (which do not hold the thought), or `undefined`
 * when it must carry none.
 *
 * In a point's own lane among sub-point headings a thought without a number stands below every numbered entry, in
 * list order. So a thought put right after such a thought must carry no number either — a number would lift it
 * above its neighbour. Everywhere else the number only has to keep growing along the lane.
 */
function numberAt(entries: LaneEntry[], index: number, amongHeadings: boolean): number | undefined {
  if (amongHeadings && index > 0 && !numbered(entries[index - 1].position)) return undefined;
  let before: number | undefined;
  for (let i = index - 1; i >= 0 && before === undefined; i -= 1) if (numbered(entries[i].position)) before = entries[i].position;
  let after: number | undefined;
  for (let i = index; i < entries.length && after === undefined; i += 1) if (numbered(entries[i].position)) after = entries[i].position;
  if (before !== undefined && after !== undefined) return before < after ? (before + after) / 2 : undefined;
  if (before !== undefined) return before + POSITION_STEP;
  if (after !== undefined) return after - POSITION_STEP;
  return undefined;
}

/**
 * Where in the section's list the thought goes: right after the nearest thought above it in the lane, else right
 * before the nearest one below it, else after the last thought of the same point, else at the end.
 */
function listIndex<T extends PlacedThought>(
  list: T[], entries: LaneEntry[], index: number, lane: ThoughtLane, outline: SermonOutline | undefined,
): number {
  for (let i = index - 1; i >= 0; i -= 1) {
    if (entries[i].kind !== 'thought') continue;
    const at = list.findIndex(item => item.id === entries[i].id);
    if (at >= 0) return at + 1;
  }
  for (let i = index; i < entries.length; i += 1) {
    if (entries[i].kind !== 'thought') continue;
    const at = list.findIndex(item => item.id === entries[i].id);
    if (at >= 0) return at;
  }
  if (lane.pointId) {
    let last = -1;
    list.forEach((item, at) => { if (thoughtLaneOf(item, lane.section, outline).pointId === lane.pointId) last = at; });
    if (last >= 0) return last + 1;
  }
  return list.length;
}

export interface ThoughtPlacement<T extends PlacedThought> {
  /** The board with the thought at its new place; every other thought keeps its list order and its number. */
  board: ThoughtBoard<T>;
  /** The thought as it has to be stored: lane and number. */
  thought: T;
}

/**
 * Puts a thought at a place. Returns `undefined` — nothing to draw and nothing to store — when the thought is not on
 * the board, the place is where it already stands, or the place can no longer be found (a neighbour left the lane).
 */
export function placeThought<T extends PlacedThought>(
  board: ThoughtBoard<T>, outline: SermonOutline | undefined, thoughtId: string, place: ThoughtPlace,
): ThoughtPlacement<T> | undefined {
  const found = findThought(board, thoughtId);
  if (!found) return undefined;
  const current = thoughtPlaceOf(board, outline, thoughtId);
  if (current && sameThoughtPlace(current, place)) return undefined;
  const point = pointOf(outline, place.section, place.pointId);
  if (place.pointId && !point) return undefined;
  if (place.subPointId && !point?.subPoints?.some(sub => sub.id === place.subPointId)) return undefined;

  const lane: ThoughtLane = { section: place.section, pointId: place.pointId, subPointId: place.subPointId };
  const entries = thoughtLaneEntries(board, outline, lane, thoughtId);
  const index = placeIndex(entries, place);
  if (index === undefined) return undefined;

  const amongHeadings = Boolean(point && !place.subPointId && point.subPoints?.length);
  const position = numberAt(entries, index, amongHeadings);
  const { position: _stored, ...rest } = found.item;
  const thought = {
    ...rest,
    outlinePointId: place.pointId,
    subPointId: place.subPointId ?? null,
    ...(position !== undefined && { position }),
  } as T;

  const next: ThoughtBoard<T> = { ...board };
  for (const section of BOARD_SECTIONS) {
    if (board[section]?.some(item => item.id === thoughtId)) next[section] = board[section].filter(item => item.id !== thoughtId);
  }
  const list = [...(next[place.section] ?? [])];
  list.splice(listIndex(list, entries, index, lane, outline), 0, thought);
  next[place.section] = list;
  return { board: next, thought };
}

/** Keep a hand move next to its live neighbour even when the saved list has a different overall order. */
export function placeThoughtInStructure(
  structure: ThoughtsBySection, sermon: Pick<Sermon, 'thoughts' | 'outline' | 'structure' | 'thoughtsBySection'>,
  thoughtId: string, place: ThoughtPlace,
  repair?: ThoughtBoardRepairCapture,
): ThoughtsBySection | undefined {
  const result = removeThoughtIdFromStructure(structure, thoughtId);
  if (repair?.movedId === thoughtId && sameLane(repair.lane, place)) {
    const stored = new Set((sermon.structure ?? sermon.thoughtsBySection)?.[place.section]);
    const rows = new Map(sermon.thoughts.map(thought => [thought.id, thought]));
    const repaired = repair.anchors.filter(anchor => {
      const thought = rows.get(anchor.id);
      return thought && !stored.has(anchor.id) && thought.date === anchor.date
        && sameLane(thoughtLaneOf(thought, place.section, sermon.outline), place);
    }).map(({ id }) => id);
    const repairedIds = new Set(repaired);
    if (repairedIds.size) {
      for (const section of BOARD_SECTIONS) {
        result[section] = (result[section] ?? []).filter(id => !repairedIds.has(id));
      }
      result[place.section]!.push(...repaired);
    }
  }
  const list = result[place.section] ?? [];
  const neighbourIndex = (id: string | null) => {
    if (id === null) return -1;
    const neighbour = sermon.thoughts.find(thought => thought.id === id);
    return neighbour && sameLane(thoughtLaneOf(neighbour, place.section, sermon.outline), place) ? list.indexOf(id) : -1;
  };
  // Follow the board's gap rule when a live change has put another card between the neighbours.
  const next = neighbourIndex(place.next);
  const previous = next < 0 ? neighbourIndex(place.previous) : -1;
  const index = previous >= 0 ? previous + 1 : next;
  if (index < 0) return undefined;
  list.splice(index, 0, thoughtId);
  result[place.section] = list;
  return result;
}
