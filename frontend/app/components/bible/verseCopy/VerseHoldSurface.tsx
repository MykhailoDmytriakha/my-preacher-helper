'use client';

import { useEffect, useRef, type KeyboardEvent, type MouseEvent, type PointerEvent, type ReactNode, type RefObject } from 'react';

import { LONG_PRESS_MS, useLongPress } from '@/hooks/useLongPress';
import { recordDiagnostic } from '@/utils/appDiagnostics';
import { isPointerCaptured } from '@/utils/pointerCapture';
import { dropSystemSelection, inEditable, TEXT_UNSELECTABLE, watchLifts } from '@/utils/systemSelection';
import { isStylus } from '@/utils/touchInput';

import { verseOfRow, verseRowAt, type VerseAt } from './selectedVerses';

import type { VerseCopy } from './useVerseCopy';
import type { TakeForHold } from '../marks/useMarkStrokes';

type Press = VerseAt & { x: number; y: number; touch: boolean; row: HTMLElement };
type PenPress = { pointerId: number; startedAt: number };
type PenRefusal = PenPress & { result: 'movement-refused' | 'stroke-refused'; driftPx: number; elapsedMs: number };

/** How late a click may still be the one a Pencil's tap, judged at its lift, sends all the same. */
const PEN_TAP_CLICK_MS = 800;
/** How far a Pencil's tap may travel between its press and its lift and still be a tap: the hold's own shake allowance. */
const PEN_TAP_SLOP_PX = 10;

/** A control drawn in a verse — its number, its chip (a `span` with the role of a button), a badge, a link. */
const CONTROL = 'button, a, [role="button"]';
const onControl = (target: EventTarget | null) => target instanceof Element && Boolean(target.closest(CONTROL));


/**
 * THE READER'S TEXT, ANSWERING A HOLD — the hold of `useLongPress`, the app's one rule of pressing and holding,
 * on the whole text at once: the verse under the press is taken when it starts, and the hold opens that verse's
 * menu the moment its time runs, the finger or the Pencil still down (`openAt: 'hold'`, the owner, 2026-12-17); what the
 * pointer does after that — moving, lifting — changes nothing, and the menu takes no press but a new one. A computer's right button opens the same menu at once, unless text is selected —
 * then the browser's own menu stays; while verses are chosen to copy, it opens the menu of all of them. A press on a
 * control of a verse (its number, its chip) is that control's.
 *
 * Choosing several, every press on a verse — its words, its number or its chip — is the hook's to judge: a press
 * chooses the verse (with Shift, the passage up to it), a hold chooses the passage, and a press given up by moving
 * or the click after a hold chooses nothing. A mark tool in hand draws: a finger's press here is not taken.
 *
 * An Apple Pencil paints, and its hold is the verse's like a finger's (the owner, 2026-11-02: «ручкой выделить нельзя»): held
 * still on a verse for the hold's time — a tool in hand or not — the stroke it began is dropped and the menu opens (`onPenHold`
 * reserves its own stroke when the time runs). Moving before the hold's time leaves it a stroke; after it, the stroke stays
 * dropped however far the Pencil goes (the owner's reports, 15–18.12: every failed hold was a Pencil that moved after the
 * verse lit, a step behind the system starting its own text selection).
 */
export function VerseHoldSurface({ copy, articleRef, className, gestureIgnore, penSurface, onPenHold, children }: {
  copy: VerseCopy;
  articleRef: RefObject<HTMLElement | null>;
  /** Offers the Pencil a hold that can be confirmed on lift. */
  onPenHold?: TakeForHold;
  className: string;
  gestureIgnore?: '';
  penSurface?: '';
  children: ReactNode;
}) {
  const pressRef = useRef<Press | null>(null);
  const lastTouch = useRef(false);
  /** The Pencil's pointer while its press is held; null for a finger's or a mouse's. */
  const penPress = useRef<PenPress | null>(null);
  // Another contact can start after refusal while the pen is still down.
  const penRefusal = useRef<PenRefusal | null>(null);
  /** The pointer whose press is being held: another finger touching meanwhile does not take the hold over (Codex, 02.11). */
  const holder = useRef<number | null>(null);
  /** A press turned away because another contact held the text, until it is known whether that contact is still there. */
  const turnedAway = useRef<PointerEvent<HTMLElement> | null>(null);
  /** The click being judged while choosing several: the verse it is on and whether Shift was held. */
  const clickRef = useRef<{ at: VerseAt; shift: boolean } | null>(null);
  const { state, handlers } = useLongPress({
    openAt: 'hold',
    onArm: (stillHeldAt) => {
      // A grip being pulled owns the text: a second finger or a palm resting on a verse meanwhile holds nothing — the hold
      // acts at its own time now, not at its lift, so it would rechoose the passage under the pull.
      if (copy.isPulling()) return false;
      const pen = penPress.current;
      if (pen) return onPenHold?.(pen.pointerId, stillHeldAt);
    },
    onRefused: (reason, driftPx) => {
      const pen = penPress.current;
      if (pen) penRefusal.current = {
        ...pen,
        result: reason === 'movement' ? 'movement-refused' : 'stroke-refused',
        driftPx,
        elapsedMs: performance.now() - pen.startedAt,
      };
    },
    onPress: () => {
      const click = clickRef.current;
      if (!copy.picking || !click) return;
      if (click.shift) copy.rangeTo(click.at);
      else copy.toggle(click.at);
    },
    // A hold chooses (the owner, 2026-11-06: «долгий тап на стихе начинает выбирать, потом долгий тап на стихе — это выбор
    // до текущего стиха, короткий тап — это выбор только одного стиха»): reading, it starts the choice on this verse;
    // choosing, it takes every verse up to this one. Then it opens the menu of the verses chosen — the place of what to do
    // with them since the bar went (the owner, 2026-12-14: «убери это меню… проверь, что для телефона и iPad будет
    // похожее»): a finger or a Pencil has no right button. A passage chosen for an analysis or a comment keeps its own bar.
    onLongPress: () => {
      const press = pressRef.current;
      const pen = penPress.current !== null;
      if (!press || (!copy.enabled && (!pen || !onPenHold))) return;
      if (copy.picking) copy.rangeTo(press);
      else copy.startPicking(press, press.touch);
      if (copy.picking && copy.purpose !== 'copy') return;
      copy.openChosenMenu(press, press.row, { x: press.x, y: press.y, touch: press.touch, held: true });
    },
  });
  /*
   * A FINGER'S OR A PENCIL'S PRESS NEVER STARTS THE SYSTEM'S SELECTION (the owner's iPad, 31.10: its handle stood over the
   * verse's menu). Decided by the press, not by the screen: `(hover: none)` is false on an iPad with a trackpad. A mouse or a
   * trackpad still selects during reading, but never while choosing verses. In Safari this guard is all there is: `user-select: none` on the text would put out the Pencil's
   * lines (`TEXT_UNSELECTABLE`), and before Safari 26.2 it also blinds the word-under-a-point lookups the marks use
   * (`.howto/paint-marks-over-bible-text.md`). A selection that comes all the same is taken off, and the technical report says
   * so once per press. One begun while a finger's or a Pencil's menu is open lands outside the text — the menu stands over it —
   * and the menu takes it off (`VerseMenu`).
   *
   * A Pencil's touch on the words is the app's from its very start (the owner's iPad, 2026-12-18: at every hold iPadOS
   * selected the words under the Pencil around the lift, and their taking-off blinked — «всё выбралось, а потом всё
   * отменилось»). Neither CSS nor a cancelled `pointerdown` stops the system's long press; a non-passive `touchstart`
   * cancelled does, as other Pencil apps on the web found (A-Guy-Web #1549). Its price: a Pencil no longer scrolls the text
   * (the owner chose it; fingers scroll), and the click after a Pencil's tap on the words is gone — the tap is judged at its
   * lift by the same rule a click is (`penTapWithoutClick`). A control in the text keeps its own touch and click.
   */
  const pressCount = useRef(0);
  const pressDown = useRef<(event: PointerEvent<HTMLElement>) => void>(() => undefined);
  const reportedPress = useRef(-1);
  /** When the last Pencil touch on a verse was taken from the system at its start: no click will follow its tap. */
  const penTouchTakenAt = useRef<number | null>(null);
  /** When a Pencil's tap was judged at its lift: a click that comes all the same is that tap's, not a second press. */
  const penTapJudgedAt = useRef<number | null>(null);
  useEffect(() => {
    const article = articleRef.current;
    if (!article) return undefined;
    // Before the first hold: the system's selection at a finger's lift is let go another way than one made under it.
    watchLifts();
    const say = (result: string) => {
      if (reportedPress.current === pressCount.current) return;
      reportedPress.current = pressCount.current;
      recordDiagnostic('verse-pick', { source: 'touch', result });
    };
    const onSelectStart = (event: Event) => {
      if ((!lastTouch.current && !copy.picking) || inEditable(event.target as Node | null)) return;
      event.preventDefault();
      if (lastTouch.current) say('selection-stopped');
    };
    const onSelectionChange = () => {
      if (lastTouch.current && dropSystemSelection(article)) say('selection-cleared');
    };
    const onTouchStart = (event: TouchEvent) => {
      // iPadOS can end a contact without a word to the page. This one alone on the glass says that the holder's is gone, as
      // for the verse's menu (`VerseMenu`): the press turned away a moment ago is taken after all.
      const waiting = turnedAway.current;
      turnedAway.current = null;
      if (waiting && event.touches?.length === 1) {
        holder.current = null;
        pressDown.current(waiting);
      }
      if (!event.cancelable || !Array.from(event.changedTouches).some(isStylus)) return;
      const target = event.target instanceof Element ? event.target : null;
      // A verse's own row only: a comment under it opens on its click, a control keeps its own (Codex review, 18.12).
      if (!target?.closest('[data-verse]') || target.closest(`${CONTROL}, [data-comment]`) || inEditable(target)) return;
      event.preventDefault();
      penTouchTakenAt.current = performance.now();
    };
    article.addEventListener('selectstart', onSelectStart);
    article.addEventListener('touchstart', onTouchStart, { passive: false });
    document.addEventListener('selectionchange', onSelectionChange);
    return () => {
      article.removeEventListener('selectstart', onSelectStart);
      article.removeEventListener('touchstart', onTouchStart);
      document.removeEventListener('selectionchange', onSelectionChange);
    };
  }, [articleRef, copy.picking]);

  // A hold back at rest has no holder, whatever lift or loss of the pointer ended it — a lift taken by another element (a
  // grip's capture) never leaves the next press locked out.
  useEffect(() => {
    if (state === 'idle') holder.current = null;
  }, [state]);

  // The verse lights when the hold has run its time: a touch that only starts a scroll lights nothing.
  const { hold } = copy;
  useEffect(() => {
    const press = pressRef.current;
    hold(state === 'armed' && press ? { chapter: press.chapter, verse: press.verse } : null);
  }, [hold, state]);

  // A tool in hand turns a finger's press into paint (`enabled` off); the Pencil's hold is the verse's all the same.
  const pressAt = (event: PointerEvent<HTMLElement> | MouseEvent<HTMLElement>, pen = false): Press | null => {
    const row = verseRowAt(event.target, articleRef.current);
    const at = row ? verseOfRow(row) : null;
    if (!row || !at || (!copy.enabled && !pen)) return null;
    return { ...at, x: event.clientX, y: event.clientY, touch: lastTouch.current, row };
  };

  const onPointerDown = (event: PointerEvent<HTMLElement>) => {
    // A new press on the text: the click after it is its own, not a grip's pull's (a grip's press never comes here), nor a
    // Pencil's tap judged before it (Codex review, 18.12: a finger's tap right after a Pencil's was swallowed).
    copy.forgetPullClick();
    penTapJudgedAt.current = null;
    const pen = event.pointerType === 'pen';
    pressCount.current += 1;
    turnedAway.current = null;
    if (holder.current !== null && holder.current !== event.pointerId) {
      turnedAway.current = event;
      return;
    }
    // A Pencil's menu stands as a finger's does: the verse lifted, the menu beside it.
    lastTouch.current = event.pointerType !== 'mouse';
    const othersPress = !copy.picking && onControl(event.target);
    pressRef.current = othersPress ? null : pressAt(event, pen);
    if (pen && penRefusal.current?.pointerId === event.pointerId) penRefusal.current = null;
    penPress.current = pen && pressRef.current ? { pointerId: event.pointerId, startedAt: performance.now() } : null;
    holder.current = pressRef.current ? event.pointerId : null;
    if (pressRef.current) handlers.onPointerDown?.(event);
  };
  pressDown.current = onPointerDown;
  // The holder's pointer gone: the next press, of any pointer, may hold.
  const release = (event: PointerEvent<HTMLElement>) => {
    if (event.pointerId === holder.current) holder.current = null;
    if (event.pointerId === turnedAway.current?.pointerId) turnedAway.current = null;
    if (penPress.current?.pointerId === event.pointerId) penPress.current = null;
    const refusal = penRefusal.current;
    if (refusal?.pointerId !== event.pointerId) return;
    penRefusal.current = null;
    // A quick stroke can cross the movement limit too. Keep only presses sustained for a hold.
    if (event.type === 'pointerup' && performance.now() - refusal.startedAt >= LONG_PRESS_MS) {
      recordDiagnostic('pen-hold', { source: 'pen', result: refusal.result, driftPx: refusal.driftPx, elapsedMs: refusal.elapsedMs });
    }
  };
  const onContextMenu = (event: MouseEvent<HTMLElement>) => {
    const press = pressAt(event);
    if (!press) return;
    // The menu key or Shift+F10 asks with no point: the menu then stands by the verse, and the keyboard is its hand.
    const keyboard = event.clientX === 0 && event.clientY === 0;
    // A finger's long press is ours (the hold), never the system's menu or selection.
    if (lastTouch.current && !keyboard) {
      event.preventDefault();
      return;
    }
    const pointer = keyboard ? undefined : { x: press.x, y: press.y, touch: false, held: false };
    // Choosing verses to copy, the right button is the menu of all the verses chosen (the owner, 2026-12-14: «правый клик
    // по выделению должен открывать то же контекстное меню приложения, а не меню браузера»). A passage chosen for an
    // analysis or a comment keeps its own bar and the browser's menu.
    if (copy.picking) {
      if (copy.purpose !== 'copy') return;
      event.preventDefault();
      copy.openChosenMenu(press, press.row, pointer, keyboard);
      return;
    }
    const selection = window.getSelection();
    if (selection && !selection.isCollapsed) return;
    event.preventDefault();
    copy.openMenu(press, press.row, pointer, keyboard);
  };
  // Choosing several, a press on a verse is judged before its number, chip or badge can act on it.
  const onClickCapture = (event: MouseEvent<HTMLElement>) => {
    // While a press holds the text, another contact's click is no press on it (Codex review, 17.12: a finger lifted while the
    // Pencil's hold had opened the menu chose the verse behind it). The holder's own click comes after its lift.
    if (holder.current !== null && copy.picking) {
      event.preventDefault();
      event.stopPropagation();
      return;
    }
    if (!copy.picking) return;
    const judged = penTapJudgedAt.current;
    penTapJudgedAt.current = null;
    if (judged !== null && event.timeStamp - judged < PEN_TAP_CLICK_MS) {
      event.preventDefault();
      event.stopPropagation();
      return;
    }
    const row = verseRowAt(event.target, articleRef.current);
    const at = row ? verseOfRow(row) : null;
    // The click a grip's pull sends after the lift is the pull's — on the grip, or on a verse (Safari on iPad, 01.11, took
    // the first verse off with it): it presses nothing (`useVerseCopy().takesPullClick`).
    if (copy.takesPullClick(Boolean(at), event.timeStamp)) {
      event.preventDefault();
      event.stopPropagation();
      return;
    }
    if (!at) return;
    // Choosing to copy, a verse's keyboard button opens the menu of the verses chosen (`useVerseCopy().ribbonMenu`).
    if (copy.purpose === 'copy' && event.target instanceof Element && event.target.closest('[data-verse-menu]')) return;
    event.preventDefault();
    event.stopPropagation();
    clickRef.current = { at, shift: event.shiftKey };
    handlers.onClick(event);
    clickRef.current = null;
  };
  // Choosing several, a key on a verse's chip (a `span` with the role of a button, which acts on the key itself)
  // chooses the verse; a real button's key becomes a click, judged above.
  const onKeyDownCapture = (event: KeyboardEvent<HTMLElement>) => {
    // A key on the text: the click it makes is its own, not a grip's pull's.
    copy.forgetPullClick();
    if (!copy.picking || (event.key !== 'Enter' && event.key !== ' ')) return;
    const target = event.target instanceof Element ? event.target.closest('[role="button"]') : null;
    const row = target && !(target instanceof HTMLButtonElement) ? verseRowAt(target, articleRef.current) : null;
    const at = row ? verseOfRow(row) : null;
    if (!at) return;
    event.preventDefault();
    event.stopPropagation();
    copy.toggle(at);
  };
  // A Pencil's tap on the words sends no click — its touch was taken from the system at its start: the tap is judged at the lift
  // by the click's own rule (`useLongPress` `onClick`: a hold's lift or a press moved away is no press), with the click's place.
  const penTapWithoutClick = (event: PointerEvent<HTMLElement>) => {
    const takenAt = penTouchTakenAt.current;
    const pen = penPress.current;
    const press = pressRef.current;
    if (event.pointerType !== 'pen' || takenAt === null || !pen || pen.pointerId !== event.pointerId) return;
    penTouchTakenAt.current = null;
    // This press's own touch (WebKit sends the touch's start beside its pointer's), held by no other contact, and not moved:
    // a move first reported at the lift is no tap (Codex review, 18.12).
    if (Math.abs(takenAt - pen.startedAt) > 250 || !copy.picking || !press || holder.current !== event.pointerId) return;
    if (Math.hypot(event.clientX - press.x, event.clientY - press.y) > PEN_TAP_SLOP_PX) return;
    // A lift taken by the text as a whole is a mark's stroke (a Pencil paints a word it presses): it chooses nothing, as its
    // click chose nothing before.
    const row = verseRowAt(event.target, articleRef.current);
    const at = row && row === press.row ? verseOfRow(row) : null;
    if (!at) return;
    clickRef.current = { at, shift: false };
    handlers.onClick({ detail: 1, timeStamp: event.timeStamp, preventDefault: () => undefined } as unknown as MouseEvent<HTMLElement>);
    clickRef.current = null;
    penTapJudgedAt.current = event.timeStamp;
  };
  // Reading, the click after a hold given up or done is no press on the text; a control keeps its own click.
  const onClick = (event: MouseEvent<HTMLElement>) => {
    if (onControl(event.target)) return;
    if (holder.current !== null) return;
    handlers.onClick(event);
  };

  return (
    <article
      ref={articleRef as RefObject<HTMLElement>}
      data-gesture-ignore={gestureIgnore}
      data-pen-surface={penSurface}
      className={`${className} ${copy.picking ? TEXT_UNSELECTABLE : ''}`}
      onPointerDown={onPointerDown}
      onPointerMove={handlers.onPointerMove}
      onPointerUp={(event) => { handlers.onPointerUp?.(event); penTapWithoutClick(event); release(event); }}
      onPointerLeave={(event) => { if (!isPointerCaptured(event)) release(event); handlers.onPointerLeave?.(event); }}
      onPointerCancel={(event) => { if (event.pointerType === 'pen') penTouchTakenAt.current = null; release(event); handlers.onPointerCancel?.(event); }}
      onClick={onClick}
      onClickCapture={onClickCapture}
      onKeyDownCapture={onKeyDownCapture}
      onContextMenu={onContextMenu}
    >
      {children}
    </article>
  );
}
