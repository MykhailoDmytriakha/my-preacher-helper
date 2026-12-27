/**
 * THE BIBLE BESIDE A PAGE: its numbers, as in the layout the owner accepted (2026-12-26). `ratio` is the Bible's part of
 * the window without the divider; `side` is where the Bible stands.
 */
export type BesideSide = 'left' | 'right';
export type StickerEdge = 'side' | 'top' | 'bottom';
/** Where the sticker rests: on a side of the window at `ty`, or as a ribbon at the top or the bottom at `tx`. */
export type StickerPlace = { edge: StickerEdge; side: BesideSide; tx: number; ty: number };

export const DIVIDER = 8;
/** Narrower windows have no room for two halves: a phone, a tablet held upright. */
export const LEAST_WINDOW = 900;
export const LAYOUTS = [1 / 4, 1 / 3, 1 / 2, 2 / 3, 3 / 4] as const;
export const LEAST = 0.2;
export const MOST = 0.8;
/** Let go narrower than this, the Bible closes. */
export const CLOSES_UNDER = 0.13;
const STICKS_WITHIN = 0.012;
/** This near the top or the bottom the sticker turns into a ribbon. */
const RIBBON_ZONE = 84;
const CORNER = 70;
/** A ribbon's middle goes from this far of one side of the window to this far of the other. */
export const RIBBON_INSET = 20;
const KEY_STEP = 0.02;

const between = (value: number, least: number, most: number) => Math.min(most, Math.max(least, value));

export const allowed = (ratio: number) => between(ratio, LEAST, MOST);
export const willClose = (ratio: number) => ratio < CLOSES_UNDER;
export const sameLayout = (one: number, other: number) => Math.abs(one - other) < 0.005;

/** The Bible's part after the pointer moved by `dx` from where the drag began at `from`; it holds lightly at a layout. */
export function draggedRatio(from: number, dx: number, side: BesideSide, windowWidth: number): number {
  const ratio = between(from + (side === 'right' ? -dx : dx) / (windowWidth - DIVIDER), 0, MOST);
  return LAYOUTS.find((layout) => Math.abs(layout - ratio) < STICKS_WITHIN) ?? ratio;
}

export function steppedRatio(ratio: number, key: 'ArrowLeft' | 'ArrowRight', side: BesideSide): number {
  const towardsRight = key === 'ArrowRight' ? KEY_STEP : -KEY_STEP;
  return allowed(ratio + (side === 'right' ? -towardsRight : towardsRight));
}

/** The sticker carried to a point of the area under the app's bar; `off` — how far from the sticker's middle it is held. */
export function stickerAt(x: number, y: number, width: number, height: number, off = { x: 0, y: 0 }): StickerPlace {
  return {
    edge: y < RIBBON_ZONE ? 'top' : y > height - RIBBON_ZONE ? 'bottom' : 'side',
    side: x < width / 2 ? 'left' : 'right',
    tx: x < CORNER ? 0 : x > width - CORNER ? 1 : between((x - off.x - RIBBON_INSET) / (width - 2 * RIBBON_INSET), 0, 1),
    ty: between((y - off.y) / height, 0.1, 0.9),
  };
}

export const otherSide = (side: BesideSide): BesideSide => (side === 'right' ? 'left' : 'right');

/** The Bible's width in whole pixels: both halves then start on a pixel. */
export const bibleWidth = (ratio: number, windowWidth: number) => Math.round((windowWidth - DIVIDER) * ratio);
