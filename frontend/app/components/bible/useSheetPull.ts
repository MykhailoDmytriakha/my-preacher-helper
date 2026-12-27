import { useEffect, useRef, type RefObject } from 'react';

import { takesMove } from './beside/frameTouch';

/** Pulled this far, or flicked this fast (px a ms), it goes; let go sooner, it comes back. */
const GOES_AFTER = 110;
const FLICK = 0.55;
const BACK_MS = 220;
const AWAY_MS = 180;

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
    const put = (by: number, ms: number) => {
      own.style.transition = ms && !still() ? `transform ${ms}ms cubic-bezier(0.25, 0.8, 0.3, 1)` : 'none';
      own.style.transform = by ? `translateY(${by}px)` : '';
    };
    const down = (event: TouchEvent) => {
      const [finger] = event.touches;
      const shown = bar.current?.getClientRects().length;
      start = event.touches.length === 1 && shown && !leaving && event.target instanceof Element ? { x: finger.clientX, y: finger.clientY, on: event.target } : null;
      pulled = null;
    };
    const move = (event: TouchEvent) => {
      if (!start) return;
      const [finger] = event.touches;
      const dx = finger.clientX - start.x;
      const dy = finger.clientY - start.y;
      if (pulled === null) {
        if (!dx && !dy) return;
        // A list with something above it scrolls; a move to the side or up is not a pull.
        if (dy <= 0 || Math.abs(dx) > dy || takesMove(start.on, dx, dy) || start.on.closest('input, textarea, [contenteditable="true"]')) {
          start = null;
          return;
        }
        seen = { y: finger.clientY, at: event.timeStamp };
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
      const goes = event.type === 'touchend' && (pulled > GOES_AFTER || speed > FLICK && event.timeStamp - seen.at < 80);
      start = null;
      pulled = null;
      if (!goes) {
        put(0, BACK_MS);
        return;
      }
      put(own.offsetHeight, AWAY_MS);
      leaving = window.setTimeout(() => close.current(), still() ? 0 : AWAY_MS);
    };
    own.addEventListener('touchstart', down, { passive: true });
    own.addEventListener('touchmove', move, { passive: false });
    own.addEventListener('touchend', up);
    own.addEventListener('touchcancel', up);
    return () => {
      window.clearTimeout(leaving);
      own.removeEventListener('touchstart', down);
      own.removeEventListener('touchmove', move);
      own.removeEventListener('touchend', up);
      own.removeEventListener('touchcancel', up);
    };
  }, [bar, open, sheet]);
}
