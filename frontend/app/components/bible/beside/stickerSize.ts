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
const STEP = 12;

/** The sticker at its place, moved along its edge by `shift`. `scrollbar` — what stands at that side and is not to be covered. */
export function stickerBox({ edge, side, tx, ty }: StickerPlace, area: Area, scrollbar = 0, shift = 0): Box {
  const [width, height] = SIZE[edge === 'side' ? 'side' : 'ribbon'];
  const within = (at: number, most: number) => Math.max(0, Math.min(most, Math.round(at)));
  if (edge !== 'side') {
    return { left: within(RIBBON_INSET + (area.width - 2 * RIBBON_INSET) * tx - width / 2 + shift, area.width - width), top: edge === 'top' ? 0 : area.height - height, width, height };
  }
  return { left: side === 'left' ? 0 : area.width - width - scrollbar, top: within(area.height * ty - height / 2 + shift, area.height - height), width, height };
}

/** Its own place, or the nearest along the edge that is `free`; its own when none is. */
export function findSpot(place: StickerPlace, area: Area, free: (box: Box) => boolean, scrollbar = 0): Box {
  const own = stickerBox(place, area, scrollbar);
  if (free(own)) return own;
  const length = place.edge === 'side' ? area.height : area.width;
  const start = place.edge === 'side' ? length * place.ty : length * place.tx;
  for (let shift = STEP; shift < length + STEP; shift += STEP) {
    for (const by of [-shift, shift]) {
      if (start + by < -STEP || start + by > length + STEP) continue;
      const box = stickerBox(place, area, scrollbar, by);
      if (free(box)) return box;
    }
  }
  return own;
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

/** What of the page lies under the box (in the window's pixels): something to press, something to see, or nothing. `own` — the Bible's own controls. */
export function underneath(box: Box, own: Element | null): 'button' | 'content' | null {
  const looked = new Set<Element>();
  const across = Math.max(1, Math.ceil(box.width / 8));
  const down = Math.max(1, Math.ceil(box.height / 8));
  let content = false;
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
        if (control && touches(box, control.getBoundingClientRect())) return 'button';
        content ||= element.matches(PICTURE) || wordsUnder(element, box) || (touches(box, element.getBoundingClientRect()) && drawnThing(element));
      }
    }
  }
  return content ? 'content' : null;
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
