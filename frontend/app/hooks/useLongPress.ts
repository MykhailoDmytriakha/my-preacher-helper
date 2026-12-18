'use client';

import { useEffect, useRef, useState, type MouseEvent, type PointerEvent } from 'react';

import { isPointerCaptured } from '@/utils/pointerCapture';

/** How long a button is held to do its long action — about the time Android and iOS take for their own. */
export const LONG_PRESS_MS = 500;
/** A finger that moves this far before the hold's time has run is scrolling (a Pencil, drawing), not holding. */
const MOVE_TOLERANCE_PX = 10;
/**
 * Once the hold's time has run, the hand that lifts drifts. In the owner's iPad reports (15.12–18.12) a Pencil held about
 * a second gave the hold up at 10.1–14.4 px, every time as it lifted. A hold already counted is given up by a move beyond
 * this, or by leaving the button; a Pencil that goes farther draws its stroke as before. A mouse does not drift as it is
 * let go, nor does a pointer that does not say what it is: they keep the first limit (Codex review, 17.12).
 */
const HELD_TOLERANCE_PX = 24;
/** The click a browser may send after the lift that ended a hold is not a press. */
const CLICK_AFTER_HOLD_MS = 400;

/** idle · holding (pressed, the time not yet run) · armed (held long enough: lifting does the long action). */
export type LongPressState = 'idle' | 'holding' | 'armed';

type PointerPoint = Pick<PointerEvent<HTMLElement>, 'clientX' | 'clientY'>;
export type HoldStillAt = (point: PointerPoint) => boolean;

const distanceFrom = (from: { x: number; y: number }, point: PointerPoint) =>
  Math.hypot(point.clientX - from.x, point.clientY - from.y);

type LongPressHandlers = {
  onClick: (event: MouseEvent<HTMLElement>) => void;
  onPointerDown?: (event: PointerEvent<HTMLElement>) => void;
  onPointerMove?: (event: PointerEvent<HTMLElement>) => void;
  onPointerUp?: (event: PointerEvent<HTMLElement>) => void;
  onPointerLeave?: (event?: PointerEvent<HTMLElement>) => void;
  onPointerCancel?: (event?: PointerEvent<HTMLElement>) => void;
  onContextMenu?: (event: MouseEvent<HTMLElement>) => void;
};

/**
 * A PRESS AND A HOLD ON ONE BUTTON (the owner, 2026-10-23: «нажал — следующий шаг, нажал и держишь —
 * открывается сразу»). A press — a tap, a click, Enter or Space — does `onPress`. A hold without moving
 * fills the button (`holding`, then `armed`) and does `onLongPress` when the finger lifts: the place opens
 * once the finger is off the screen, so the text that comes under it is not touched by the end of the hold,
 * and a hold can still be given up by sliding off. Moving (past a shake before the hold's time, past the drift of a
 * lifting hand after it), leaving the button or a scroll taking the touch cancels it, and the click a browser still sends after a press given up so is no press: moved away is changed mind. The system's own long press — Android's menu, Safari's callout — is off on the button; the
 * button's classes also turn off text selection and the callout (`select-none [-webkit-touch-callout:none]`).
 * Without `onLongPress` the button is an ordinary one.
 *
 * `openAt: 'hold'` does the long action the moment the hold's time runs, the pointer still down, as the system's own
 * context menus open (the owner, 2026-12-17: «должно сразу показать контекстное меню, пока ещё даже Pencil касается, а не
 * на отрыве… тогда сдвиг не имеет смысла никакого»): after it nothing the pointer does — moving, lifting — undoes it or
 * does it again. Only for an action that does not move the page from under the pointer (a menu over the text, which
 * itself takes no press but a new one); a hold that opens another screen keeps the lift.
 */
export function useLongPress({ onPress, onLongPress, onArm, onRefused, openAt = 'lift' }: {
  onPress: () => void;
  onLongPress?: () => void;
  /** When the long action is done: when the pointer lifts (default) or the moment the hold's time runs. */
  openAt?: 'lift' | 'hold';
  /**
   * Called when the hold's time has run. Return false if a different gesture owns the pointer.
   * A native handler can use stillHeldAt before React receives the lift. A returned function
   * can confirm the same gesture still owns the input when the hold ends.
   */
  onArm?: (stillHeldAt: HoldStillAt) => boolean | void | (() => boolean);
  /** The gate that gave up the hold and the farthest observed displacement up to that point. */
  onRefused?: (reason: 'movement' | 'arm', driftPx: number) => void;
}): { state: LongPressState; handlers: LongPressHandlers } {
  const [state, setState] = useState<LongPressState>('idle');
  const checks = useRef({ onArm, onRefused, onLongPress });
  checks.current = { onArm, onRefused, onLongPress };
  const timer = useRef<number | null>(null);
  const origin = useRef<{ x: number; y: number; driftPx: number; heldLimitPx: number } | null>(null);
  const armed = useRef(false);
  const confirm = useRef<(() => boolean) | null>(null);
  /** The long action is already done for this press (`openAt: 'hold'`): the rest of the press is no gesture. */
  const spent = useRef(false);
  /** The press was given up — moved away or left the button: the click that may follow it does nothing. */
  const abandoned = useRef(false);
  const heldLiftTime = useRef<number | null>(null);
  // The pointer the press is held by: another finger lifted or moved meanwhile is not this press's end (Codex review, 01.11:
  // a grip let go over the text completed a hold a second finger had armed on another verse).
  const pointer = useRef<number | null>(null);
  const stranger = (event?: { pointerId?: number }) => event?.pointerId !== undefined && pointer.current !== null && event.pointerId !== pointer.current;

  const stopTimer = () => {
    if (timer.current !== null) window.clearTimeout(timer.current);
    timer.current = null;
  };
  const reset = () => {
    stopTimer();
    origin.current = null;
    armed.current = false;
    confirm.current = null;
    spent.current = false;
    pointer.current = null;
    setState('idle');
  };
  const refuse = (reason: 'movement' | 'arm') => {
    checks.current.onRefused?.(reason, origin.current?.driftPx ?? 0);
    abandoned.current = true;
    reset();
  };
  const movedBeyondHold = (point: PointerPoint) => {
    const from = origin.current;
    // An event that carries no place says nothing about where the pointer went; a hold already done is past moving.
    if (!from || spent.current || !Number.isFinite(point.clientX) || !Number.isFinite(point.clientY)) return false;
    from.driftPx = Math.max(from.driftPx, distanceFrom(from, point));
    if (from.driftPx <= (armed.current ? from.heldLimitPx : MOVE_TOLERANCE_PX)) return false;
    refuse('movement');
    return true;
  };
  useEffect(() => stopTimer, []);

  if (!onLongPress) return { state: 'idle', handlers: { onClick: () => onPress() } };

  return {
    state,
    handlers: {
      onClick: (event) => {
        // Enter or Space clicks with no pointer behind it (`detail` 0): always a press, whatever a pointer did
        // before — a press dragged off the button sends no click, and its mark must not eat a key's (Codex review).
        const byPointer = event.detail > 0;
        const sinceLift = heldLiftTime.current === null ? Infinity : event.timeStamp - heldLiftTime.current;
        const ignored = byPointer && (abandoned.current || (sinceLift >= 0 && sinceLift < CLICK_AFTER_HOLD_MS));
        abandoned.current = false;
        if (ignored) {
          event.preventDefault();
          return;
        }
        onPress();
      },
      onPointerDown: (event) => {
        if (event.pointerType === 'mouse' && event.button !== 0) return;
        // A new press owns its own click; only the previous hold's trailing click is ignored.
        heldLiftTime.current = null;
        stopTimer();
        armed.current = false;
        confirm.current = null;
        spent.current = false;
        abandoned.current = false;
        const heldLimitPx = event.pointerType === 'pen' || event.pointerType === 'touch' ? HELD_TOLERANCE_PX : MOVE_TOLERANCE_PX;
        const from = { x: event.clientX, y: event.clientY, driftPx: 0, heldLimitPx };
        // This press's own record: a stroke asking after the press has ended still learns that its hold was done.
        const thisPress = { spent: false };
        origin.current = from;
        pointer.current = event.pointerId;
        setState('holding');
        timer.current = window.setTimeout(() => {
          timer.current = null;
          const stillHeldAt: HoldStillAt = (point) => thisPress.spent
            || (armed.current && origin.current === from && distanceFrom(from, point) <= from.heldLimitPx);
          const result = checks.current.onArm?.(stillHeldAt);
          if (result === false) {
            refuse('arm');
            return;
          }
          confirm.current = typeof result === 'function' ? result : null;
          if (openAt === 'hold' && confirm.current && !confirm.current()) {
            refuse('arm');
            return;
          }
          armed.current = true;
          setState('armed');
          if (openAt !== 'hold') return;
          spent.current = true;
          thisPress.spent = true;
          checks.current.onLongPress?.();
        }, LONG_PRESS_MS);
      },
      onPointerMove: (event) => {
        if (stranger(event)) return;
        movedBeyondHold(event);
      },
      onPointerUp: (event) => {
        if (stranger(event)) return;
        if (spent.current) {
          reset();
          heldLiftTime.current = event.timeStamp;
          return;
        }
        // A move that only the lift reports counts too (Codex review, 17.12: a 30 px jump in the lift alone went through).
        if (armed.current && movedBeyondHold(event)) return;
        if (armed.current && confirm.current) {
          if (!confirm.current()) {
            refuse('arm');
            return;
          }
        }
        const held = armed.current;
        reset();
        if (!held) return;
        // The browser can dispatch the lift's click after the page was busy. Compare when the events occurred.
        heldLiftTime.current = event.timeStamp;
        onLongPress();
      },
      // A touch leaves its button right after the lift, before the click: only a press still held is given up.
      onPointerLeave: (event) => {
        if (stranger(event) || (event && isPointerCaptured(event))) return;
        if (origin.current) abandoned.current = true;
        reset();
      },
      onPointerCancel: (event) => {
        if (stranger(event)) return;
        // A press whose long action is done is over: a click that still comes after it is not a press.
        if (spent.current) abandoned.current = true;
        reset();
      },
      onContextMenu: (event) => event.preventDefault(),
    },
  };
}
