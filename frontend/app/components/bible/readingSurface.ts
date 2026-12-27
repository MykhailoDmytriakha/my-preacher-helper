/**
 * WHAT THE READER SCROLLS (owner, 2026-10-16, iPad): on a phone the page itself; on a screen wide
 * enough for the minimap, the text's own pane beside it. A page coasting under its own momentum
 * takes a finger put on any scroller nested inside it — the minimap went on scrolling the text until
 * the text stopped — so there the page never scrolls and the two panes are siblings, as a study's
 * are (BUG-20260905-ipad-study-scroll-handoff). One description of the reading position for all that
 * reads or moves it: the reader, its room under the book, the place it keeps, the minimap.
 */
import { pinnedPageScrollTop, scrollPinnedPageBy } from '@/hooks/useScrollLock';
import { pageWidth } from '@/utils/pageWidth';

import { insideBeside } from './beside/frame';

export type ReadingSurface = {
  /** Where its scroll events come from. */
  target: Window | HTMLElement;
  /** How far it is scrolled. */
  top: () => number;
  scrollTo: (top: number) => void;
  /** How much of it shows, and how tall is all it holds. */
  height: () => number;
  contentHeight: () => number;
  /** Where its visible part starts and ends on the screen. */
  edge: () => number;
  bottom: () => number;
  /**
   * Whether the browser may scroll it by itself to keep what shows in place while the text above grows
   * (scroll anchoring, `overflow-anchor`). Off while a verse jumped to holds: the reader keeps that verse
   * itself, and the browser's own scroll was taken for the person's (BUG-20261020-ipad-arrival-place-verse-early).
   */
  anchoring: (on: boolean) => void;
  /**
   * Ends what is left of the person's throw, the pane still gliding: a position set by script does not — Safari stops
   * only the scrolls scripts animate, and the glide goes on from the new position (`carriedOn`).
   */
  stopGlide: () => void;
};

/**
 * Both axes: with either left `auto`, Safari keeps the pane a scroller of its own, and its glide. For two frames: the browser
 * must draw it once without one.
 */
function holdStill(scroller: HTMLElement): void {
  if (scroller.style.overflow === 'hidden') return;
  scroller.style.overflow = 'hidden';
  window.requestAnimationFrame(() => window.requestAnimationFrame(() => { scroller.style.overflow = ''; }));
}

/**
 * The pane when the text has one, else the page. `pageMoved` hears of each move the reader makes of the
 * page itself: a phone's header folds for the person reading, not for the reader keeping its place.
 */
export function readingSurface(pane: HTMLElement | null, pageMoved?: () => void): ReadingSurface {
  if (!pane) {
    return {
      target: window,
      top: () => pinnedPageScrollTop() ?? window.scrollY,
      scrollTo: (top) => {
        const pinned = pinnedPageScrollTop();
        if (pinned !== null) {
          scrollPinnedPageBy(top - pinned);
          return;
        }
        const was = window.scrollY;
        window.scrollTo({ top });
        if (window.scrollY !== was) pageMoved?.();
      },
      height: () => window.innerHeight,
      contentHeight: () => document.documentElement.scrollHeight,
      edge: () => 0,
      bottom: () => window.innerHeight,
      anchoring: (on) => {
        document.documentElement.style.overflowAnchor = on ? '' : 'none';
      },
      // The page is only put back: Chrome ends its fling at that, and an iPad or iPhone ends a page's glide at the press itself.
      // The Bible beside a page glides on under a press outside its frame.
      stopGlide: () => {
        if (insideBeside() && pageWidth() === document.documentElement.clientWidth) holdStill(document.documentElement);
      },
    };
  }
  return {
    target: pane,
    top: () => pane.scrollTop,
    scrollTo: (top) => {
      pane.scrollTop = top;
    },
    height: () => pane.clientHeight,
    contentHeight: () => pane.scrollHeight,
    edge: () => pane.getBoundingClientRect().top,
    bottom: () => pane.getBoundingClientRect().bottom,
    anchoring: (on) => {
      pane.style.overflowAnchor = on ? '' : 'none';
    },
    stopGlide: () => {
      // A scrollbar that takes room would leave for that moment and wrap the text anew: there the page is only put back.
      if (pane.offsetWidth !== pane.clientWidth) return;
      holdStill(pane);
    },
  };
}

/** How long after the reader moved the page a report of an earlier position may be the browser's echo (traced at 10 ms). */
export const SCROLL_ECHO_MS = 1000;

/**
 * Whether a position the page reports is the browser's echo, not the person (BUG-20261107-ipad-safari-arrival-drifts-under-late-text):
 * Safari on iPad scrolls apart from the page and, after the reader set a new position, may send one it set before — traced in
 * the simulator: 5531 set, 5407 reported 10 ms later, 5531 again 22 ms after. A hold the reader keeps (`scrollY` — where it put
 * the page, `at` — when; `earlier` — where it put it before, and where the page stood then) takes such a report for no scroll,
 * for a moment only (`SCROLL_ECHO_MS`) and only while the person has given no input (`input` — a touch, wheel, press or key):
 * after it, a move back is the person's or the browser's on their behalf (find in page, Home).
 */
export function echoedPosition(top: number, hold: { scrollY: number; earlier: readonly number[]; input: boolean; at: number }, now = performance.now()): boolean {
  return !hold.input && now - hold.at < SCROLL_ECHO_MS && Math.abs(top - hold.scrollY) >= 1 && hold.earlier.some((y) => Math.abs(top - y) < 1);
}

/**
 * Whether the page was carried on from where a jump put it by what is left of the person's throw
 * (BUG-20261219-found-column-jumps): the text thrown, then a verse pressed beside it while the text still glides — the jump
 * lands, and the glide goes on from there, three verses past the one pressed. `glidesUntil` — when such a glide is over at the
 * latest (`GLIDE_MS`), for a jump made within a moment of a finger's throw; 0 for any other. A move that comes within a moment of
 * the jump, or of the last such move, with no input from the person since (`input`), is that glide, not reading; without a
 * throw before it a move is the person's or the browser's on their behalf.
 */
export function carriedOn(top: number, hold: { scrollY: number; glidesUntil: number; input: boolean; at: number }, now = performance.now()): boolean {
  return now < hold.glidesUntil && !hold.input && now - hold.at < SCROLL_ECHO_MS && Math.abs(top - hold.scrollY) >= 1;
}

/** No throw glides longer: an iPad's strongest slows to a stop in some three seconds. */
export const GLIDE_MS = 4000;
