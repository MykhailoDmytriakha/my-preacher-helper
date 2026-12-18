'use client';

import { useEffect, useRef, useState, type MouseEvent, type PointerEvent } from 'react';

import { isPointerCaptured } from '@/utils/pointerCapture';
import { dropSystemSelection, LIFT_SELECTION_HOLD_MS, watchLifts } from '@/utils/systemSelection';
import { isStylus } from '@/utils/touchInput';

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
  /** Marks a button whose hold changes the screen: a Pencil's touch on it is the app's from its start (`takePencilOnHoldButtons`). */
  'data-long-press'?: '';
};

/**
 * A PENCIL'S TOUCH ON A HOLD BUTTON IS THE APP'S FROM ITS START. Pressed and held, a Pencil makes iPadOS select the
 * button's own label and show its menu (Copy, Look Up, Translate), whatever `select-none` says (the owner's iPad, 18.12:
 * the chapter 30 in the place window). A cancelled `touchstart` stops it, as on the Bible's text
 * (`VerseHoldSurface`); pointer events still come. Price: a Pencil started on such a button scrolls nothing — a finger does.
 * No click follows a cancelled touch: the hook judges the Pencil's tap at its lift (`onPointerUp`).
 */
let pencilTakenAt = Number.NEGATIVE_INFINITY;
/** Hold buttons on the page now: the non-passive listener lives only while there is one (Codex review, 18.12). */
let holdButtons = 0;
function takePencil(event: TouchEvent) {
  if (!event.cancelable || !Array.from(event.changedTouches).some(isStylus)) return;
  const target = event.target instanceof Element ? event.target : null;
  if (!target?.closest('[data-long-press]')) return;
  event.preventDefault();
  pencilTakenAt = event.timeStamp;
}
/** Counts a hold button in; says how to count it out. */
function takePencilOnHoldButtons(): () => void {
  if (holdButtons === 0) window.addEventListener('touchstart', takePencil, { capture: true, passive: false });
  holdButtons += 1;
  return () => {
    holdButtons -= 1;
    if (holdButtons === 0) window.removeEventListener('touchstart', takePencil, { capture: true });
  };
}

/** How long after the lift the rest of a contact whose hold changed the screen stays quiet: its click and its selection. */
const QUIET_AFTER_LIFT_MS = Math.max(CLICK_AFTER_HOLD_MS, LIFT_SELECTION_HOLD_MS) + 100;
/** A contact whose lift is never heard (its element gone with the screen it was on) stops being quieted after this. */
const QUIET_AT_MOST_MS = 15_000;

/**
 * THE REST OF A CONTACT WHOSE HOLD CHANGED THE SCREEN TOUCHES NOTHING. Opened while the finger or the Pencil is still down,
 * another screen comes under it: iPadOS selects the words there and shows its menu (simulator, 18.12: in 5 of 6 chapter
 * holds), the browser may send the contact's next events and its lift's click to whatever is under it now. Until the
 * contact lifts, and a moment after, its own pointer events reach nothing on the page, a pointer's click and the system's
 * menu call do nothing, and the system's selection goes by the page's rule (`dropSystemSelection`). Another finger is its own;
 * a new press after the lift, a mouse's next press, the page losing focus or 15 s end it.
 */
function quietTheRestOf(pointerId: number, pointerType: string): void {
  let lifted = false;
  /** Another contact has pressed: a click, a menu call that names no pointer, and the selection may be its own from now. */
  let othersPressed = false;
  const timers: number[] = [];
  const swallow = (event: Event) => {
    event.preventDefault();
    event.stopPropagation();
  };
  /** The event is this contact's, as far as it says: a click or a menu call that names no pointer is taken for it. */
  const ours = (event: Event) => {
    const { pointerId: id, pointerType: type } = event as globalThis.PointerEvent;
    return typeof id !== 'number' || !type || (id === pointerId && type === pointerType);
  };
  const end = () => {
    timers.forEach((timer) => window.clearTimeout(timer));
    window.removeEventListener('pointerdown', onPointer, true);
    window.removeEventListener('pointermove', onPointer, true);
    window.removeEventListener('pointerup', onPointer, true);
    window.removeEventListener('pointercancel', onPointer, true);
    window.removeEventListener('click', onClick, true);
    window.removeEventListener('contextmenu', onMenu, true);
    window.removeEventListener('blur', end);
    window.removeEventListener('pagehide', end);
    document.removeEventListener('selectionchange', onSelection);
  };
  function onPointer(event: globalThis.PointerEvent) {
    const own = event.pointerId === pointerId && event.pointerType === pointerType;
    if (event.type === 'pointerdown') {
      // A press after the lift is the person's next act. So is a press with the held contact's own pointer: a contact presses
      // once, so its lift was lost — a mouse's, released outside the window, shares the id (Codex review, 18.12).
      if (lifted || own) {
        end();
        return;
      }
      // Another finger meanwhile is its own: the held contact's events stay quiet until it lifts, but a click that names no
      // pointer may be the new one's — and if the held contact's lift was never heard, the page must not stay deaf.
      othersPressed = true;
      return;
    }
    if (!own) return;
    swallow(event);
    if ((event.type === 'pointerup' || event.type === 'pointercancel') && !lifted) {
      lifted = true;
      timers.push(window.setTimeout(end, QUIET_AFTER_LIFT_MS));
    }
  }
  /** A pointer's click or menu call of this contact: one that names its pointer, or, before another press, any. */
  const contacts = (event: globalThis.MouseEvent) => {
    const named = typeof (event as globalThis.PointerEvent).pointerId === 'number' && Boolean((event as globalThis.PointerEvent).pointerType);
    return named ? ours(event) : !othersPressed;
  };
  function onClick(event: globalThis.MouseEvent) {
    if (event.detail > 0 && contacts(event)) swallow(event);
  }
  function onMenu(event: globalThis.MouseEvent) {
    // The menu key or Shift+F10 asks with no point: the reader's own keyboard menu (`VerseHoldSurface`).
    const keyboard = event.clientX === 0 && event.clientY === 0;
    if (!keyboard && contacts(event)) swallow(event);
  }
  function onSelection() {
    // After another hand's press the selection may be its own — a trackpad's, a mouse's (Codex review, 18.12).
    if (!othersPressed) dropSystemSelection();
  }
  window.addEventListener('pointerdown', onPointer, true);
  window.addEventListener('pointermove', onPointer, true);
  window.addEventListener('pointerup', onPointer, true);
  window.addEventListener('pointercancel', onPointer, true);
  window.addEventListener('click', onClick, true);
  window.addEventListener('contextmenu', onMenu, true);
  // The page left — another app, a tab — may never hear the lift.
  window.addEventListener('blur', end);
  window.addEventListener('pagehide', end);
  document.addEventListener('selectionchange', onSelection);
  timers.push(window.setTimeout(end, QUIET_AT_MOST_MS));
  dropSystemSelection();
}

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
 * does it again. An action that changes the screen under the pointer says so (`changesScreen`): the rest of that contact
 * then touches nothing on the page (`quietTheRestOf`) — the place window opens a chapter or a book the moment its square has
 * filled (the owner, 2026-12-18: once the square has filled, the chapter opens at once, without waiting for the finger or
 * the Pencil to lift). Moving away after the square filled no longer gives the hold up: the place is already open.
 */
export function useLongPress({ onPress, onLongPress, onArm, onRefused, openAt = 'lift', changesScreen = false }: {
  onPress: () => void;
  onLongPress?: () => void;
  /** When the long action is done: when the pointer lifts (default) or the moment the hold's time runs. */
  openAt?: 'lift' | 'hold';
  /** With `openAt: 'hold'`: the long action puts another screen under the pointer still down. */
  changesScreen?: boolean;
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
  /** When this press began, by its event's time: a Pencil's touch taken after it belongs to it. */
  const pressedAt = useRef(Number.POSITIVE_INFINITY);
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
  // Before any press: a hold's own contacts are counted, and a Pencil's touch on a button whose hold changes the screen is
  // taken at its start — only while such a button is on the page.
  const holds = Boolean(onLongPress);
  const takesPencil = holds && changesScreen;
  useEffect(() => {
    if (holds && openAt === 'hold') watchLifts();
  }, [holds, openAt]);
  useEffect(() => (takesPencil ? takePencilOnHoldButtons() : undefined), [takesPencil]);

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
        pressedAt.current = event.timeStamp;
        const heldType = event.pointerType;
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
          if (changesScreen && pointer.current !== null) {
            // The page under the contact changes now: its lift never reaches this button, so the press ends here.
            const held = pointer.current;
            reset();
            abandoned.current = true;
            quietTheRestOf(held, heldType);
          }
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
        // A Pencil's tap whose touch was taken at its start sends no click: it is judged here, by the click's own rule.
        if (!armed.current && origin.current && event.pointerType === 'pen' && pencilTakenAt >= pressedAt.current) {
          if (movedBeyondHold(event)) return;
          reset();
          heldLiftTime.current = event.timeStamp;
          onPress();
          return;
        }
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
      ...(takesPencil ? { 'data-long-press': '' as const } : {}),
    },
  };
}
