import { RIBBON_INSET, type StickerPlace } from './geometry';

/**
 * WHERE THE STICKER STANDS SO THAT IT COVERS NOTHING (the owner, 2026-12-26). It keeps the place the person gave it, in the largest
 * size that fits there; where none fits it stands at the nearest free place along the same edge. A ribbon is always whole, its sign and
 * its notch seen, only narrower. What the person chose is never rewritten: on a page with room there the sticker is back in its place.
 */
export type StickerSize = 'whole' | 'slim' | 'small' | 'edge';
export type Box = { left: number; top: number; width: number; height: number };
export type Area = { width: number; height: number };
export type Spot = Box & { size: StickerSize };

const SIZES: Record<StickerSize, { side: [number, number]; ribbon: [number, number] }> = {
  whole: { side: [28, 128], ribbon: [32, 58] },
  slim: { side: [20, 108], ribbon: [22, 42] },
  small: { side: [16, 34], ribbon: [16, 32] },
  // Only where the page has something along the whole edge: a thin line that takes no presses.
  edge: { side: [5, 88], ribbon: [32, 5] },
};
const FITTING: readonly StickerSize[] = ['whole', 'slim', 'small'];
/** The page's things keep this much air. */
const AIR = 2;
const STEP = 12;

/** The sticker of a size at its place, moved along its edge by `shift`. `scrollbar` — what stands at that side and is not to be covered. */
export function stickerBox({ edge, side, tx, ty }: StickerPlace, size: StickerSize, area: Area, scrollbar = 0, shift = 0): Box {
  const [width, height] = SIZES[size][edge === 'side' ? 'side' : 'ribbon'];
  const within = (at: number, most: number) => Math.max(0, Math.min(most, Math.round(at)));
  if (edge !== 'side') {
    return { left: within(RIBBON_INSET + (area.width - 2 * RIBBON_INSET) * tx - width / 2 + shift, area.width - width), top: edge === 'top' ? 0 : area.height - height, width, height };
  }
  return { left: side === 'left' ? 0 : area.width - width - scrollbar, top: within(area.height * ty - height / 2 + shift, area.height - height), width, height };
}

/**
 * The nearest free place. `settled` — the page is scrolling under it: a ribbon then goes to the page's margin, where nothing comes,
 * rather than from gap to gap.
 */
export function findSpot(place: StickerPlace, area: Area, free: (box: Box) => boolean, { scrollbar = 0, settled = false } = {}): Spot {
  const length = place.edge === 'side' ? area.height : area.width;
  const start = place.edge === 'side' ? length * place.ty : length * place.tx;
  const ends = [-start, length - start].sort((one, other) => Math.abs(one) - Math.abs(other));
  const shifts = settled && place.edge !== 'side' ? ends : [0];
  for (let shift = STEP; shift < length; shift += STEP) shifts.push(-shift, shift);
  shifts.push(...ends);
  for (const shift of shifts) {
    if (start + shift < -STEP || start + shift > length + STEP) continue;
    for (const size of FITTING) {
      const box = stickerBox(place, size, area, scrollbar, shift);
      if (free(box)) return { ...box, size };
    }
  }
  return { ...stickerBox(place, 'edge', area, scrollbar), size: 'edge' };
}

const PRESSED = 'a, button, input, textarea, select, summary, label, img, video, canvas, svg, [role="button"], [role="link"], [role="tab"], [role="checkbox"], [contenteditable="true"]';

const touches = (box: Box, rect: { left: number; right: number; top: number; bottom: number }) => rect.right > rect.left && rect.bottom > rect.top
  && rect.left < box.left + box.width + AIR && rect.right > box.left - AIR && rect.top < box.top + box.height + AIR && rect.bottom > box.top - AIR;

function wordsUnder(element: Element, box: Box): boolean {
  for (const node of element.childNodes) {
    if (node.nodeType !== Node.TEXT_NODE || !node.textContent?.trim()) continue;
    const range = document.createRange();
    range.selectNodeContents(node);
    if (typeof range.getClientRects === 'function' && [...range.getClientRects()].some((rect) => touches(box, rect))) return true;
  }
  return false;
}

const seen = (colour: string) => colour !== '' && colour !== 'transparent' && !/^rgba\(.*,\s*0\)$/.test(colour);

/** A card, a line, a coloured field: what is drawn as a thing of its own. What spans the window is the page itself. */
function drawnThing(element: Element): boolean {
  const rect = element.getBoundingClientRect();
  if (rect.left <= 0 && rect.right >= document.documentElement.clientWidth) return false;
  const style = window.getComputedStyle(element);
  if (seen(style.backgroundColor) || style.backgroundImage !== 'none' && style.backgroundImage !== '') return true;
  return (['Top', 'Right', 'Bottom', 'Left'] as const).some((side) => parseFloat(style[`border${side}Width`]) > 0 && seen(style[`border${side}Color`]));
}

/** Whether something of the page lies under the box (in the window's pixels). `own` — the Bible's own controls. */
export function coversPage(box: Box, own: Element | null): boolean {
  const looked = new Set<Element>();
  const across = Math.max(1, Math.ceil(box.width / 8));
  const down = Math.max(1, Math.ceil(box.height / 8));
  for (let i = 0; i <= across; i += 1) {
    for (let j = 0; j <= down; j += 1) {
      const x = box.left - AIR + ((box.width + 2 * AIR) * i) / across;
      const y = box.top + ((box.height + AIR) * j) / down;
      for (const element of document.elementsFromPoint?.(x, y) ?? []) {
        if (looked.has(element) || own?.contains(element)) continue;
        looked.add(element);
        // The app's bar is over the sticker, never under it.
        if (element.closest('[data-whole-window]')) continue;
        const control = element.closest(PRESSED);
        if (control && touches(box, control.getBoundingClientRect())) return true;
        if (wordsUnder(element, box) || (touches(box, element.getBoundingClientRect()) && drawnThing(element))) return true;
      }
    }
  }
  return false;
}

/** The width of a scroll bar drawn at that side of the window by a pane of the page; one laid over the page has none. */
export function scrollbarAt(side: 'left' | 'right', y: number, own: Element | null): number {
  if (side === 'left') return 0;
  const edge = document.documentElement.clientWidth;
  for (const element of document.elementsFromPoint?.(edge - 1, y) ?? []) {
    if (own?.contains(element) || !(element instanceof HTMLElement)) continue;
    const bar = element.offsetWidth - element.clientWidth;
    if (bar > 0 && bar < 24 && element.scrollHeight > element.clientHeight && element.getBoundingClientRect().right >= edge - 1) return bar;
  }
  return 0;
}
