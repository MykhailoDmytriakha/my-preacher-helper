/**
 * The structure board's thoughts on the mover (`frontend/app/mover/`): how a lane is named on the page, and how the
 * place the hand reports becomes a place of a thought (`utils/thoughtPlace.ts`).
 *
 * The mover knows containers by a string and cards by their ids. A lane of thoughts is a section, a point or none,
 * a sub-point or none; its container id carries the three, so the place read off the page needs no lookup.
 */
import { moverGapIndex, useMoverCarried, useMoverGap, type MoverPlace } from '@/mover/react';
import { BOARD_SECTIONS, thoughtLaneEntries, type BoardSection, type PlacedThought, type ThoughtBoard, type ThoughtLane, type ThoughtPlace } from '@/utils/thoughtPlace';

import type { SermonOutline } from '@/models/models';

/** The kind of thing a thought card is to the mover: lanes accept it, point lists do not. */
export const THOUGHT_KIND = 'thought';

const PREFIX = 'thoughts';

/** The container id of a lane: `thoughts/<section>/<point id>/<sub-point id>`, an empty part for none. */
export function thoughtLaneId(lane: ThoughtLane): string {
  return [PREFIX, lane.section, encodeURIComponent(lane.pointId ?? ''), encodeURIComponent(lane.subPointId ?? '')].join('/');
}

/** The lane a container id names; `null` for any other container (a list of points, a foreign board). */
export function parseThoughtLaneId(id: string): ThoughtLane | null {
  const parts = id.split('/');
  if (parts.length !== 4 || parts[0] !== PREFIX || !(BOARD_SECTIONS as readonly string[]).includes(parts[1])) return null;
  try {
    const pointId = decodeURIComponent(parts[2]) || null;
    const subPointId = decodeURIComponent(parts[3]) || null;
    // A sub-point lane stands under a point; the ambiguous section has neither.
    if (subPointId && !pointId) return null;
    if (parts[1] === 'ambiguous' && pointId) return null;
    return { section: parts[1] as BoardSection, pointId, subPointId };
  } catch {
    return null;
  }
}

/**
 * The place of a thought the hand let go at, read against the lane as it is NOW, the way the lane draws its gap
 * (`moverGapIndex`): on the named `next` when it is still there, else right after the named `previous`. The lane may
 * have changed under the hand — a thought arrived by audio after `previous` — or hold an entry the page does not draw
 * (a thought linked to a point that is not in its section counts as unassigned): the thought lands where the gap
 * stood, between the entries now standing there. `undefined` when the container is not a lane of thoughts, or
 * neither named neighbour is in the lane any more.
 *
 * A container that shows none of its cards — a COLLAPSED point, whose shell stands for its own lane — reports a
 * place with no neighbours although the lane holds thoughts. The person put the thought into that point without
 * seeing where: it goes to the end of the lane, after the last entry the lane has without the carried thought.
 */
export function thoughtPlaceFromMover<T extends PlacedThought>(
  board: ThoughtBoard<T>, outline: SermonOutline | undefined, place: MoverPlace, carriedId: string,
): ThoughtPlace | undefined {
  const lane = parseThoughtLaneId(place.container);
  if (!lane) return undefined;
  const entries = thoughtLaneEntries(board, outline, lane, carriedId).map(entry => entry.id);
  if (place.previous === null && place.next === null) {
    return { ...lane, previous: entries[entries.length - 1] ?? null, next: null };
  }
  const index = moverGapIndex(entries, place);
  if (index === undefined) return undefined;
  return { ...lane, previous: entries[index - 1] ?? null, next: entries[index] ?? null };
}

export interface ThoughtLaneView {
  /**
   * Where the lane draws the open gap while a thought is in the hand: right before the rendered entry `before`, or
   * after the last one when `before` is null. `null` while the gap is in another lane, or its neighbours are gone.
   */
  gap: { before: string | null; height: number } | null;
  /** The lane shows nothing but, perhaps, the thought in the hand: it draws its invitation, or the gap instead. */
  empty: boolean;
}

/**
 * What a lane draws for the hand. `entryIds` are the lane's entries in the order it renders them, the carried thought
 * included: it stays rendered, hidden by the mover, and the gap stands for it.
 */
export function useThoughtLane(laneId: string, entryIds: readonly string[]): ThoughtLaneView {
  const target = useMoverGap(laneId);
  const carried = useMoverCarried();
  const shown = carried?.kind === THOUGHT_KIND ? entryIds.filter(id => id !== carried.id) : [...entryIds];
  const index = target ? moverGapIndex(shown, target) : undefined;
  const gap = target && index !== undefined ? { before: shown[index] ?? null, height: target.height } : null;
  return { gap, empty: shown.length === 0 };
}
