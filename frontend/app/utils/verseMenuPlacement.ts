/**
 * WHERE THE MENU OF A VERSE STANDS. One rule for the finger, the Pencil and the mouse: the menu is whole in the part of the page in sight, it
 * never lies under the contact that opened it, and it leaves the grips of the chosen verses free. Coordinates are those of `clientX` and of a
 * `fixed` box. Pure: the menu measures, this decides.
 */
export type Box = { left: number; top: number; right: number; bottom: number };
export type Size = { width: number; height: number };
export type MenuSpot = { menuTop: number; menuLeft: number; menuMaxHeight?: number };

export const EDGE = 8;
/** How far a held menu stands from the contact that opened it: a fingertip's width, so no word of it is under the finger. */
const CONTACT_GAP = 16;
const GRIP_GAP = 8;
/** Three rows of a finger's menu. A free strip lower than that is no place for it: better over a grip than unreadable. */
const LEAST_ROOM = 144;

export const clamp = (value: number, low: number, high: number): number => Math.max(low, Math.min(value, high));

/** The part of the page in sight: all of the window, or what a pinch has left of it. */
export function visibleArea(view: Pick<Window, 'innerWidth' | 'innerHeight' | 'visualViewport'> = window): Box {
  const seen = view.visualViewport;
  if (!seen || seen.scale <= 1.01) return { left: 0, top: 0, right: view.innerWidth, bottom: view.innerHeight };
  return { left: seen.offsetLeft, top: seen.offsetTop, right: seen.offsetLeft + seen.width, bottom: seen.offsetTop + seen.height };
}

const isFree = (left: number, top: number, { width, height }: Size, grips: readonly Box[]): boolean => grips.every((grip) =>
  left >= grip.right + GRIP_GAP || left + width <= grip.left - GRIP_GAP || top >= grip.bottom + GRIP_GAP || top + height <= grip.top - GRIP_GAP);

/** The free place in this column nearest to the wanted one: there, or just under or over a grip. */
function nearestFreeTop(left: number, wanted: number, menu: Size, area: Box, grips: readonly Box[]): number | undefined {
  return [wanted, ...grips.flatMap((grip) => [grip.bottom + GRIP_GAP, grip.top - GRIP_GAP - menu.height])
    .filter((top) => top >= area.top + EDGE && top + menu.height <= area.bottom - EDGE)]
    .filter((top) => isFree(left, top, menu, grips))
    .sort((one, other) => Math.abs(one - wanted) - Math.abs(other - wanted))[0];
}

type Strip = { from: number; to: number; under: boolean };
const roomOf = ({ from, to }: Strip): number => to - from;

/** What the grips leave of a strip of the screen. */
const withoutGrips = (strip: Strip, left: number, width: number, grips: readonly Box[]): Strip[] => grips
  .filter((grip) => left < grip.right + GRIP_GAP && left + width > grip.left - GRIP_GAP)
  .reduce<Strip[]>((strips, grip) => strips.flatMap((part) => [
    { ...part, to: Math.min(part.to, grip.top - GRIP_GAP) }, { ...part, from: Math.max(part.from, grip.bottom + GRIP_GAP) },
  ].filter((rest) => roomOf(rest) > 0)), [strip]);

/**
 * A menu a hold opened stands beside the contact, never under it, as the system's own menus do: the finger or the Pencil is
 * still down when it opens, and iPadOS then selects whatever words lie under the contact — the menu's own, even with
 * `user-select: none` — and drags that selection over the page as the Pencil moves (the owner's iPad, 2026-12-17). Right of
 * the contact if the menu fits there, else left; on a screen too narrow for either, under the contact or over it, whichever
 * has more room, the menu scrolling within that room (Codex review, 18.12: a phone held near its top).
 */
export function besideContact(contact: { x: number; y: number }, menu: Size, area: Box, grips: readonly Box[] = []): MenuSpot {
  // The contact where it is on this screen: a screen turned since the hold leaves the press's point beyond its edge (Codex review, 18.12).
  const x = clamp(contact.x, area.left + EDGE, area.right - EDGE);
  const y = clamp(contact.y, area.top + EDGE, area.bottom - EDGE);
  const beside = clamp(y, area.top + EDGE, area.bottom - menu.height - EDGE);
  const sides = [x + CONTACT_GAP, x - CONTACT_GAP - menu.width].filter((left) => left >= area.left + EDGE && left + menu.width <= area.right - EDGE);
  for (const left of sides) {
    const top = nearestFreeTop(left, beside, menu, area, grips);
    if (top !== undefined) return { menuLeft: left, menuTop: top };
  }
  const left = clamp(x, area.left + EDGE, area.right - menu.width - EDGE);
  const under: Strip = { from: y + CONTACT_GAP, to: area.bottom - EDGE, under: true };
  const over: Strip = { from: area.top + EDGE, to: y - CONTACT_GAP, under: false };
  const roomiest = (strips: readonly Strip[]): Strip => strips.reduce((best, strip) => roomOf(strip) > roomOf(best) ? strip : best);
  const free = [under, over].flatMap((strip) => withoutGrips(strip, left, menu.width, grips));
  const best = free.length ? roomiest(free) : undefined;
  if (sides.length && (!best || roomOf(best) < LEAST_ROOM)) return { menuLeft: sides[0], menuTop: beside };
  const strip = best && roomOf(best) >= LEAST_ROOM ? best : roomiest([under, over]);
  const room = Math.min(menu.height, roomOf(strip));
  return { menuLeft: left, menuTop: strip.under ? strip.from : strip.to - room, menuMaxHeight: roomOf(strip) < menu.height ? roomOf(strip) : undefined };
}

/** A menu a mouse or a key opened stands at its point, or at the nearest place that leaves the grips free. */
export function atPoint(point: { x: number; y: number }, menu: Size, area: Box, grips: readonly Box[] = []): MenuSpot {
  const left = clamp(point.x, area.left + EDGE, area.right - menu.width - EDGE);
  const top = clamp(point.y, area.top + EDGE, area.bottom - menu.height - EDGE);
  const columns = [left, ...grips.flatMap((grip) => [grip.right + GRIP_GAP, grip.left - GRIP_GAP - menu.width])
    .filter((edge) => edge >= area.left + EDGE && edge + menu.width <= area.right - EDGE)];
  const places = columns.flatMap((edge) => {
    const free = nearestFreeTop(edge, top, menu, area, grips);
    return free === undefined ? [] : [{ menuLeft: edge, menuTop: free }];
  });
  const distance = (spot: MenuSpot) => Math.hypot(spot.menuLeft - left, spot.menuTop - top);
  return places.sort((one, other) => distance(one) - distance(other))[0] ?? { menuLeft: left, menuTop: top };
}
