import { useEffect, useRef, type RefObject } from 'react';

import { hasExternalDialogFocus, isTopmostLayer } from '@/utils/modalLayerRegistry';

import { takesMove } from './beside/frameTouch';

/** Pulled this far, or flicked this fast (px a ms), it goes; let go sooner, it comes back. */
const GOES_AFTER = 110;
/** A low sheet goes sooner: two rows of buttons have not so far to be pulled. */
const GOES_AFTER_SHARE = 0.4;
const FLICK = 0.55;
/** A flick is a move, not a touch that shook. */
const FLICKED = 24;
const BACK_MS = 220;
const AWAY_MS = 180;
/** Still here this long after it was asked to close, it was not let go: it is shown again. */
const KEPT_MS = 400;

/**
 * A SHEET FROM THE BOTTOM EDGE GOES WITH THE FINGER. The bar at its top says it can be pulled down, and it now can: by the bar, by its head, by a
 * list that is at its top already (the owner's iPad, 2026-12-26: the sheet stood still and the page beside it scrolled instead). `bar` — that
 * bar: where the window shows none, on a wide screen, the sheet is a card and stays. `open` — for a window that keeps its hooks while closed.
 */
export function useSheetPull(sheet: RefObject<HTMLElement | null>, bar: RefObject<HTMLElement | null>, onClose: () => void, open = true): void {
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    const own = sheet.current;
    if (!own) return undefined;
    let start: { x: number; y: number; on: Element } | null = null;
    let pulled: number | null = null;
    let seen = { y: 0, at: 0 };
    let speed = 0;
    let leaving = 0;
    const still = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
    // The place of a window in the middle of a wide screen is a transform too: only the one set here is taken away.
    let set = '';
    const put = (by: number, ms: number) => {
      own.style.transition = ms && !still() ? `transform ${ms}ms cubic-bezier(0.25, 0.8, 0.3, 1)` : 'none';
      if (!by && own.style.transform !== set) return;
      own.style.transform = by ? `translateY(${by}px)` : '';
      set = own.style.transform;
    };
    /** Something opened over it meanwhile is not closed from under the person. */
    const onTop = () => {
      const layer = own.closest<HTMLElement>('[data-modal-layer]');
      return !layer || isTopmostLayer(layer) && !hasExternalDialogFocus(layer);
    };
    /** Words being chosen in it: the finger drags their end, not the sheet. */
    const choosing = () => {
      const chosen = window.getSelection();
      return Boolean(chosen && !chosen.isCollapsed && own.contains(chosen.anchorNode));
    };
    // A second finger ends the pull, wherever it comes down.
    const another = (event: TouchEvent) => {
      if (event.touches.length < 2) return;
      if (pulled !== null) put(0, BACK_MS);
      start = null;
      pulled = null;
    };
    const down = (event: TouchEvent) => {
      const [finger] = event.touches;
      const shown = bar.current?.getClientRects().length;
      pulled = null;
      speed = 0;
      seen = { y: finger.clientY, at: event.timeStamp };
      start = event.touches.length === 1 && shown && !leaving && event.target instanceof Element ? { x: finger.clientX, y: finger.clientY, on: event.target } : null;
    };
    const move = (event: TouchEvent) => {
      if (!start) return;
      const [finger] = event.touches;
      const dx = finger.clientX - start.x;
      const dy = finger.clientY - start.y;
      if (pulled === null) {
        if (!dx && !dy) return;
        // A list with something above it scrolls; a move to the side or up is not a pull.
        if (dy <= 0 || Math.abs(dx) > dy || choosing() || takesMove(start.on, dx, dy) || start.on.closest('input, textarea, [contenteditable="true"]')) {
          start = null;
          return;
        }
      }
      pulled = Math.max(0, dy);
      const ms = event.timeStamp - seen.at;
      if (ms > 0) speed = (finger.clientY - seen.y) / ms;
      seen = { y: finger.clientY, at: event.timeStamp };
      if (event.cancelable) event.preventDefault();
      put(pulled, 0);
    };
    const up = (event: TouchEvent) => {
      if (pulled === null) return;
      const goes = event.type === 'touchend' && onTop() && (pulled > Math.min(GOES_AFTER, (own.offsetHeight || Infinity) * GOES_AFTER_SHARE) || pulled > FLICKED && speed > FLICK && event.timeStamp - seen.at < 80);
      start = null;
      pulled = null;
      if (!goes) {
        put(0, BACK_MS);
        return;
      }
      put(own.offsetHeight, AWAY_MS);
      const comeBack = () => {
        leaving = 0;
        put(0, BACK_MS);
      };
      leaving = window.setTimeout(() => {
        if (!onTop()) {
          comeBack();
          return;
        }
        leaving = window.setTimeout(comeBack, KEPT_MS);
        close.current();
      }, still() ? 0 : AWAY_MS);
    };
    window.addEventListener('touchstart', another, { passive: true, capture: true });
    own.addEventListener('touchstart', down, { passive: true });
    own.addEventListener('touchmove', move, { passive: false });
    own.addEventListener('touchend', up);
    own.addEventListener('touchcancel', up);
    return () => {
      window.clearTimeout(leaving);
      put(0, 0);
      window.removeEventListener('touchstart', another, { capture: true });
      own.removeEventListener('touchstart', down);
      own.removeEventListener('touchmove', move);
      own.removeEventListener('touchend', up);
      own.removeEventListener('touchcancel', up);
    };
  }, [bar, open, sheet]);
}
