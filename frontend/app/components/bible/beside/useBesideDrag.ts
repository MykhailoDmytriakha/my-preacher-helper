import { useCallback, useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { flushSync } from 'react-dom';

import { besideChoice } from './besideStore';
import { draggedRatio, stickerAt, willClose, type BesideSide, type StickerEdge } from './geometry';

const STARTS_MOVING = 6;
const HOLD_MS = 500;

type Held = 'divider' | 'sticker';

/**
 * THE POINTER ON THE DIVIDER OR ON THE STICKER. The divider follows it across the window. The sticker pulled towards the
 * middle brings the Bible out; pulled along its edge — or anyhow, once it is a ribbon — it is carried to another place.
 */
export function useBesideDrag({ area, side, edge, ratio, onSettle, onHold }: {
  area: { current: HTMLElement | null };
  side: BesideSide;
  edge: StickerEdge;
  ratio: number;
  /** Let go at `at`: the Bible's new part, or null — it closes. It stands where it was let go until `letGo`, called with the change. */
  onSettle: (ratio: number | null, at: number, letGo: () => void) => void;
  /** A finger held still on the divider. */
  onHold: () => void;
}) {
  /** The Bible's part while the pointer holds it. */
  const [dragged, setDragged] = useState<number | null>(null);
  const [carrying, setCarrying] = useState(false);
  const movedRef = useRef(false);
  const stopRef = useRef<(() => void) | null>(null);
  const stop = useCallback(() => stopRef.current?.(), []);
  useEffect(() => stop, [stop]);

  /** `free` — whether what is held may be drawn at a new width already (`tellDividerHeld`). */
  const begin = (event: ReactPointerEvent<HTMLElement>, held: Held, free: () => boolean = () => true) => {
    if (event.button !== 0 || !area.current) return;
    stop();
    const box = area.current.getBoundingClientRect();
    const { clientX: x0, clientY: y0, pointerId, currentTarget, pointerType } = event;
    const sticker = held === 'sticker';
    const from = sticker ? 0 : ratio;
    let at = from;
    // Carried, it stays under the same point of itself: it does not jump to have its middle there.
    const own = currentTarget.getBoundingClientRect();
    const offX = x0 - own.left - own.width / 2;
    const offY = y0 - own.top - own.height / 2;
    let carry = false;
    movedRef.current = false;
    // The pointer crosses the frame, which would keep its moves to itself.
    try { currentTarget.setPointerCapture(pointerId); } catch { /* the window's listeners still follow it over the page */ }

    const starts = (dx: number, dy: number) => {
      if (Math.max(Math.abs(dx), sticker ? Math.abs(dy) : 0) < STARTS_MOVING) return false;
      carry = sticker && (edge !== 'side' || Math.abs(dy) > Math.abs(dx));
      movedRef.current = true;
      return true;
    };
    const carryTo = ({ clientX, clientY }: PointerEvent) => {
      const x = clientX - box.left;
      const y = clientY - box.top;
      besideChoice.save(stickerAt(x, y, box.width, box.height, { x: offX, y: offY }));
    };
    const move = (moved: PointerEvent) => {
      if (moved.pointerId !== pointerId) return;
      const dx = moved.clientX - x0;
      const taken = !movedRef.current;
      if (taken && !starts(dx, moved.clientY - y0)) return;
      if (taken && carry) {
        // Its new place and that it is held are drawn together: apart, it would be seen once where it no longer is.
        flushSync(() => {
          setCarrying(true);
          carryTo(moved);
        });
      } else if (carry) carryTo(moved);
      else {
        at = draggedRatio(from, dx, side, box.width);
        if (free()) setDragged(at);
      }
    };
    const finish = (settled: number | null) => {
      const dropped = !carry && movedRef.current;
      unlisten();
      if (dropped) onSettle(settled === null || willClose(settled) ? null : settled, at, () => setDragged(null));
      else setDragged(null);
    };
    // Moves are heard, or it was no drag: after a scroll Safari draws the page's scroll bar over the sticker, and a press there moves the bar.
    const up = (ended: PointerEvent) => {
      if (ended.pointerId !== pointerId) return;
      if (carry) carryTo(ended);
      finish(at);
    };
    const cancel = (ended: PointerEvent) => { if (ended.pointerId === pointerId) finish(sticker ? null : from); };
    // Thought better of it: back to where it was. Before any window of the page, which the same key would close.
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || carry || !movedRef.current) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      finish(sticker ? null : from);
    };
    const holding = pointerType === 'touch' && !sticker
      ? window.setTimeout(() => {
        if (movedRef.current) return;
        stop();
        onHold();
      }, HOLD_MS)
      : 0;
    const unlisten = () => {
      stopRef.current = null;
      window.clearTimeout(holding);
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', cancel);
      window.removeEventListener('keydown', onKey, true);
      setCarrying(false);
    };
    stopRef.current = () => {
      unlisten();
      setDragged(null);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', cancel);
    window.addEventListener('keydown', onKey, true);
  };

  /** Whether this click only ends a drag; a key's press counts no clicks. */
  const endedDrag = (event: { detail: number }) => {
    const ended = movedRef.current && event.detail !== 0;
    movedRef.current = false;
    return ended;
  };

  return { dragged, carrying, begin, stop, endedDrag };
}
