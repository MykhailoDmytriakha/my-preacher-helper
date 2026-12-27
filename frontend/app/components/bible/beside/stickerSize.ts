import { RIBBON_INSET, type StickerPlace } from './geometry';

/**
 * WHERE THE STICKER STANDS (the owner, 2026-12-27). It has one size everywhere: small, it was not seen. It keeps the place the person gave it.
 * Over words, a picture or a card it stays there, dimmed; over a button, a link or a field it stands at the nearest place along the same edge
 * where there is none, and is back in its own place as soon as that is free. An edge with buttons all along keeps it in its place, dimmed.
 */
export type Box = { left: number; top: number; width: number; height: number };
export type Area = { width: number; height: number };

const SIZE = { side: [28, 128], ribbon: [32, 58] } as const;
/** The page's things keep this much air. */
const AIR = 2;
/** Looked at just short of that: what begins where the air ends does not count. */
const REACH = AIR - 0.5;

/** What a thing of the page takes in the same pixels as the box. */
export type Span = { left: number; right: number; top: number; bottom: number };
/** `loose` — it answers past its own edge, how far is not known: it is passed in strides. */
export type Pressed = Span & { of?: Element; loose?: boolean };
const STRIDE = 8;

/** The sticker at its place. `scrollbar` — what stands at that side and is not to be covered. */
export function stickerBox({ edge, side, tx, ty }: StickerPlace, area: Area, scrollbar = 0): Box {
  const [width, height] = SIZE[edge === 'side' ? 'side' : 'ribbon'];
  const within = (at: number, most: number) => Math.max(0, Math.min(most, Math.round(at)));
  if (edge !== 'side') {
    return { left: within(RIBBON_INSET + (area.width - 2 * RIBBON_INSET) * tx - width / 2, area.width - width), top: edge === 'top' ? 0 : area.height - height, width, height };
  }
  return { left: side === 'left' ? 0 : area.width - width - scrollbar, top: within(area.height * ty - height / 2, area.height - height), width, height };
}

/** Its own place, or the nearest along the edge that nothing `blocks`; its own when there is none. */
export function findSpot(place: StickerPlace, area: Area, blocks: (box: Box) => Pressed | null, scrollbar = 0): Box {
  const own = stickerBox(place, area, scrollbar);
  const upright = place.edge === 'side';
  const ends = (box: Box) => (upright ? [box.top, box.top + box.height, area.height] : [box.left, box.left + box.width, area.width]);
  const moved = (shift: number): Box => (upright ? { ...own, top: own.top + shift } : { ...own, left: own.left + shift });
  // From one blocking thing to just past it, and so on: the narrowest gap that holds the sticker is found.
  const along = (way: 1 | -1): { box: Box; by: number } | null => {
    let shift = 0;
    let box = own;
    for (let thing = blocks(box); thing; thing = blocks(box)) {
      const [from, to, length] = ends(box);
      const past = way > 0 ? Math.ceil((upright ? thing.bottom : thing.right) + AIR - from) : Math.ceil(to - (upright ? thing.top : thing.left) + AIR);
      const step = Math.max(thing.loose ? STRIDE : 1, past);
      if (way > 0 ? to + step > length : from - step < 0) return null;
      shift += way * step;
      box = moved(shift);
      const next = thing.loose ? blocks(box) : null;
      if (next && next.of !== thing.of) {
        // Strode from one thing onto another: a narrow gap between them may lie behind.
        for (let back = 1; back < step; back += 1) {
          const between = moved(shift - way * back);
          if (!blocks(between)) return { box: between, by: Math.abs(shift) - back };
        }
      }
    }
    return { box, by: Math.abs(shift) };
  };
  const [back, on] = [along(-1), along(1)];
  if (back && on) return back.by <= on.by ? back.box : on.box;
  return (back ?? on)?.box ?? own;
}

/** What a person presses or types in: the sticker makes way for it. */
const PRESSED = 'a, button, input, textarea, select, summary, label, [role="button"], [role="link"], [role="tab"], [role="checkbox"], [contenteditable="true"]';
const PICTURE = 'img, video, canvas, svg';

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

/** The page's elements under the box (in the window's pixels), each once, with a point of it. `own` — the Bible's own controls. */
function* thingsUnder(box: Box, own: Element | null): Generator<{ element: Element; x: number; y: number }> {
  const looked = new Set<Element>();
  const across = Math.max(1, Math.ceil(box.width / 8));
  const down = Math.max(1, Math.ceil(box.height / 8));
  for (let i = 0; i <= across; i += 1) {
    for (let j = 0; j <= down; j += 1) {
      const x = box.left - REACH + ((box.width + 2 * REACH) * i) / across;
      const y = box.top - REACH + ((box.height + 2 * REACH) * j) / down;
      for (const element of document.elementsFromPoint?.(x, y) ?? []) {
        // What a window of the page covers is not there to press or to read.
        if (element.matches('[data-modal-layer]')) break;
        if (looked.has(element) || own?.contains(element)) continue;
        looked.add(element);
        // The app's bar is over the sticker, never under it; over a window the sticker itself is met here.
        if (!element.closest('[data-whole-window], [data-sticker]')) yield { element, x, y };
      }
    }
  }
}

/** Something to press under the box, and the room it takes: a button may answer a finger past its own edge, where it was found is its too. */
export function pressedUnder(box: Box, own: Element | null): Pressed | null {
  for (const { element, x, y } of thingsUnder(box, own)) {
    const control = element.closest(PRESSED);
    const rect = control?.getBoundingClientRect();
    const loose = rect && (x < rect.left || x > rect.right || y < rect.top || y > rect.bottom);
    if (control && rect) return { of: control, ...(loose && { loose }), left: Math.min(rect.left, x), right: Math.max(rect.right, x), top: Math.min(rect.top, y), bottom: Math.max(rect.bottom, y) };
  }
  return null;
}

/** Whether the page has something to see under the box. */
export function seenUnder(box: Box, own: Element | null): boolean {
  for (const { element } of thingsUnder(box, own)) {
    if (element.closest(PRESSED) || element.matches(PICTURE) || wordsUnder(element, box) || (touches(box, element.getBoundingClientRect()) && drawnThing(element))) return true;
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
