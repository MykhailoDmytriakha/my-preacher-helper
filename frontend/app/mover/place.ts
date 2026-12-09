/**
 * Which place the hand is over — plain geometry, kept away from the DOM and React so it can be tested as functions.
 *
 * A board is a set of CONTAINERS (a lane of thoughts, a list of points), possibly one inside another, each holding
 * CARDS top to bottom. The hand names a place the way a person sees it: the container and the two cards it stands
 * between. The rule is the sketch board's (`utils/boardDnd.ts`): the deepest container under the hand wins, inside
 * it the nearest card decides and its half says before or after, and a hand resting on the open gap keeps it.
 */
import { rectContains, resolveNoteSlot, type Point, type Rect } from '@/utils/boardDnd';

export type { Point, Rect };

/** A place among the cards of a container: `previous` and `next` are card ids, `null` is the container's edge. */
export interface MoverPlace {
  container: string;
  previous: string | null;
  next: string | null;
}

export interface MoverCardBox {
  id: string;
  rect: Rect;
}

/** A container as measured: where it is, how deep it is nested, and its cards WITHOUT the one in the hand. */
export interface MoverContainerBox {
  id: string;
  rect: Rect;
  depth: number;
  cards: MoverCardBox[];
  /** The cards stand side by side in rows (`data-mover-layout="grid"`): left or right half says before or after. */
  grid?: boolean;
  /** The hand must be at least this far right of the container's left edge. */
  leftOffset?: number;
}

/**
 * Whether a grid container lays its cards out as a grid right now: a grid that fits one card per row (a narrow
 * screen) reads as a list, where the upper or lower half of a card is what the hand means.
 */
const standsSideBySide = (cards: MoverCardBox[]): boolean =>
  cards.some(card => Math.abs(card.rect.left - cards[0].rect.left) > 1);

export const sameMoverPlace = (a: MoverPlace | null, b: MoverPlace | null): boolean =>
  a === b || Boolean(a && b && a.container === b.container && a.previous === b.previous && a.next === b.next);

/**
 * The place under the hand.
 *
 * `current` is the place shown now and `gap` the rectangle of its open gap: a hand inside the gap keeps the place
 * (neighbours have just moved apart for it — reading the nearest card there would send them back). A hand over no
 * container at all keeps the place too: the edge of a lane is not a decision to leave it.
 */
export function resolveMoverPlace(input: {
  pointer: Point;
  containers: MoverContainerBox[];
  current: MoverPlace | null;
  gap: Rect | null;
  /** A carry that started in a band can bring the boundary closer to the left edge. */
  maxBandOffset?: number;
}): MoverPlace | null {
  const { pointer, containers, current, gap, maxBandOffset = Infinity } = input;
  const open = current && containers.find(box => box.id === current.container);
  const rightOfBoundary = (box: MoverContainerBox) => box.leftOffset === undefined
    || pointer.x >= box.rect.left + Math.min(box.leftOffset, maxBandOffset);
  let deepest: MoverContainerBox | null = null;
  for (const box of containers) {
    if (rightOfBoundary(box) && rectContains(box.rect, pointer) && (!deepest || box.depth > deepest.depth)) deepest = box;
  }
  const stays = !open || rightOfBoundary(open);
  // An open gap keeps its place unless the hand leaves its band or reaches a deeper right-band container.
  const entersBand = deepest?.leftOffset !== undefined && (!open || deepest.depth > open.depth);
  if (current && gap && rectContains(gap, pointer) && stays && !entersBand) return current;
  if (!deepest) return stays ? current : null;
  const { cards } = deepest;
  const grid = Boolean(deepest.grid) && standsSideBySide(cards);
  // Below every card of a grid — the strip under the last row — is its end, not the side of the nearest card.
  if (grid && cards.every(card => pointer.y > card.rect.top + card.rect.height)) {
    return { container: deepest.id, previous: cards[cards.length - 1].id, next: null };
  }
  const { index } = resolveNoteSlot(pointer, cards.map(card => card.rect), grid);
  return { container: deepest.id, previous: cards[index - 1]?.id ?? null, next: cards[index]?.id ?? null };
}

/** How fast the page rolls when the hand is near an edge: nothing in the middle, up to `max` px a frame at the edge. */
export function edgeScrollSpeed(pointerY: number, top: number, bottom: number, edge = 80, max = 16): number {
  if (pointerY < top + edge) return -Math.min(max, (top + edge - pointerY) / 5);
  if (pointerY > bottom - edge) return Math.min(max, (pointerY - (bottom - edge)) / 5);
  return 0;
}
