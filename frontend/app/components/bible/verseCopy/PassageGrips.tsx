'use client';

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type MouseEvent, type PointerEvent, type RefObject } from 'react';

import { recordDiagnostic } from '@/utils/appDiagnostics';
import { useTranslation } from '@locales/useTranslation';

import { bookIndex, piecesOf, pulledRow, verseAfter, verseBefore, type ChosenPiece } from './passagePick';
import { verseKey, type VerseAt } from './selectedVerses';

import type { VerseCopy } from './useVerseCopy';
import type { BookText } from '@/utils/bibleText';

type End = 'first' | 'last';
type Spot = { x: number; y: number };
/**
 * A grip held: which end of which piece, by which pointer, where that pointer last was (px in the viewport), the verse the
 * pulled end was last sent to and which end of the piece it is now, and the grip's own key — the button pulled stays the
 * same element however the pieces change. `pressedY` — where it was taken; `scrolls` — the edges that may scroll the text
 * by now (`scrollNear`). `touchId` — the finger's or the Pencil's touch beside the pointer; `byTouch` — the browser broke the
 * pointer off and the touch leads the pull on (`onPointerDown`). `startedAt` — for the technical report.
 */
type Pull = { end: End; piece: ChosenPiece; anchor: VerseAt; pointerId: number; clientY: number; pressedY: number; scrolls: { up: boolean; down: boolean }; at: VerseAt; moving: End; key: string; element: HTMLButtonElement; touchId?: number; byTouch?: boolean; startedAt: number };
/** A grip on the screen: its end, the piece it belongs to, the verse it stands at. */
type Grip = { key: string; end: End; piece: ChosenPiece; at: VerseAt };
type MovedEnd = { end: End; at: VerseAt; anchor: VerseAt };

/** How near the text's edge a pulled grip scrolls it, and by how much a step. */
const SCROLL_EDGE = 48;
const SCROLL_STEP = 14;
/** How far towards an edge a grip taken beside it goes before that edge scrolls: more than a resting finger's shake. */
const SCROLL_INTENT = 10;

const gripKey = (end: End, at: VerseAt) => `${end}:${verseKey(at)}`;
const same = (a: VerseAt, b: VerseAt) => a.chapter === b.chapter && a.verse === b.verse;

/** The edge of the resulting piece, which may join a neighbour, split at a press or stop short of the pointer. */
function movedGrip(text: BookText, grips: readonly Grip[], { end, at, anchor }: MovedEnd): Grip | undefined {
  const point = bookIndex(text, at);
  const fixed = bookIndex(text, anchor);
  const min = Math.min(point, fixed);
  const max = Math.max(point, fixed);
  let fallback: Grip | undefined;
  // Walk from the moving side of the piece. If the target was removed, use the nearest remaining run within the pull.
  const ordered = end === 'last' ? [...grips].reverse() : grips;
  for (const grip of ordered) {
    if (grip.end !== end) continue;
    const first = bookIndex(text, grip.piece.first);
    const last = bookIndex(text, grip.piece.last);
    if (first <= point && point <= last) return grip;
    if (!fallback && first <= max && min <= last) fallback = grip;
  }
  return fallback;
}

/**
 * THE GRIPS OF THE VERSES CHOSEN (the owner, 01.11: «было понятно, что можно его протянуть вверх или вниз, и тогда было
 * понятно, что это диапазон»; 30.11, canvas «Ручки на краях выбранных стихов»: «Ручки у каждого куска», «Ручки меняются
 * местами»): every piece of the choice — one verse or a run — has a pill on the top edge of its first verse and one on the
 * bottom edge of its last, for any choice: a copy's, an analysis's, a comment's. Pulled, a grip follows the mouse or the
 * finger itself, frame by frame, and its piece takes a verse once the pointer is past that verse's middle (01.11); pulled
 * past the piece's other end, the piece flips and the same rule holds the other way; pulled into a neighbour, the pieces
 * join. Let go, the grip sits on its piece's edge. Held at the pane's edge, the text scrolls on under a still finger. One
 * grip is pulled at a time; a choice let go of mid-pull ends the pull. The arrow keys move an end a verse at a time, to a
 * verse on screen. A pull keeps the choice's rule as a press does (`useVerseCopy().moveEnd`). Measured from the rows.
 */
export function PassageGrips({ root, copy, text, drawn }: {
  /** The text card the ribbon is drawn in (`position: relative`). */
  root: RefObject<HTMLElement | null>;
  copy: VerseCopy;
  text: BookText | null;
  /** The chapters drawn of a big book: rows come and go. */
  drawn?: unknown;
}) {
  const { t } = useTranslation();
  const picked = copy.picked;
  const pieces = useMemo(() => (text && picked?.length ? piecesOf(text, picked) : []), [picked, text]);
  const grips = useMemo<Grip[]>(() => pieces.flatMap((run) => {
    const piece = { first: run[0], last: run[run.length - 1] };
    return [
      { key: gripKey('first', piece.first), end: 'first' as const, piece, at: piece.first },
      { key: gripKey('last', piece.last), end: 'last' as const, piece, at: piece.last },
    ];
  }), [pieces]);
  // Measure again when the endpoints or the window of drawn chapters change.
  const shape = grips.map((one) => one.key).join(' ');
  const layout = useMemo(() => ({ shape, drawn }), [shape, drawn]);
  const [geometry, setGeometry] = useState<{ layout: typeof layout; spots: Map<string, Spot> } | null>(null);
  const spots = geometry?.spots;
  const pull = useRef<Pull | null>(null);
  // Takes the pull's listeners off the window.
  const unlisten = useRef<(() => void) | null>(null);
  // While a grip is pulled, where the pointer is (px in the card) and which end of its piece it now moves.
  const [drag, setDrag] = useState<(Spot & { end: End; at: VerseAt }) | null>(null);
  const frame = useRef<number | null>(null);
  // What a frame works with: the latest picker, not that of the render that asked for the frame.
  const live = useRef({ copy });
  useLayoutEffect(() => { live.current = { copy }; });
  // The grip's key can change after a pull or an arrow. Give focus to its replacement during that commit.
  const [refocus, setRefocus] = useState<(MovedEnd & { source: HTMLElement }) | null>(null);
  const layer = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    const card = root.current;
    if (!card || !layout.shape) { setGeometry({ layout, spots: new Map() }); return undefined; }
    const measure = () => {
      const box = card.getBoundingClientRect();
      const next = new Map<string, Spot>();
      for (const key of layout.shape.split(' ')) {
        const end: End = key.startsWith('first:') ? 'first' : 'last';
        const row = card.querySelector<HTMLElement>(`[data-verse="${key.slice(end.length + 1)}"]`)?.getBoundingClientRect();
        // On the edge of the row's light, which stands 6 px beyond the row (`CHOSEN_CLASSES`, `-inset-1.5`).
        if (row) next.set(key, { x: row.left + row.width / 2 - box.left - card.clientLeft, y: (end === 'first' ? row.top - 6 : row.bottom + 6) - box.top - card.clientTop });
      }
      setGeometry({ layout, spots: next });
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return undefined;
    const observer = new ResizeObserver(measure);
    observer.observe(card);
    return () => observer.disconnect();
  }, [root, layout]);

  useLayoutEffect(() => {
    if (!refocus || geometry?.layout !== layout) return;
    // Consume the request even when the end is outside the chapter window. A later scroll or resize cannot take focus.
    setRefocus(null);
    const active = document.activeElement;
    if (!text || (active !== refocus.source && active !== document.body)) return;
    const holder = movedGrip(text, grips, refocus);
    const target = holder && layer.current?.querySelector<HTMLElement>(`[data-grip-key="${holder.key}"]`);
    if (target && active !== target) target.focus({ preventScroll: true });
  }, [geometry, grips, layout, refocus, text]);

  const stop = useCallback(() => {
    unlisten.current?.();
    unlisten.current = null;
    pull.current = null;
    if (frame.current !== null) { cancelAnimationFrame(frame.current); frame.current = null; }
    setDrag(null);
  }, []);
  const now = pull.current;
  const moving = text && now && drag ? movedGrip(text, grips, { end: drag.end, at: drag.at, anchor: now.anchor }) : undefined;
  useLayoutEffect(() => {
    // A new passage or the removal of the entire moving run ends the gesture, leaving any other runs alone.
    if (!now) return;
    const active = copy.isPulling();
    if (!active || (drag && !moving)) {
      if (active) copy.pullEnded(null);
      stop();
    }
  }, [copy, drag, moving, now, stop]);
  useEffect(() => () => {
    unlisten.current?.();
    if (frame.current !== null) cancelAnimationFrame(frame.current);
  }, []);

  /*
   * A FINGER'S OR A PENCIL'S TOUCH ON A GRIP IS THE APP'S FROM ITS START, as the Pencil's on the words is (`VerseHoldSurface`):
   * `touch-action: none` alone did not keep it — on the owner's iPad (Safari 27.2, 2026-12-24) the system took the touch over
   * within 150 ms and the pull ended. React's own touch listeners are passive and cannot refuse it.
   */
  const standing = Boolean(grips.length && text);
  useEffect(() => {
    const element = layer.current;
    if (!standing || !element) return undefined;
    const onTouchStart = (event: TouchEvent) => {
      const target = event.target instanceof Element ? event.target.closest('[data-passage-grip]') : null;
      if (!target) return;
      if (event.cancelable) event.preventDefault();
      const now = pull.current;
      // The pointer's press comes before its touch: the pull of this very grip takes the touch.
      if (now && now.element === target && now.touchId === undefined) now.touchId = event.changedTouches[0]?.identifier;
    };
    element.addEventListener('touchstart', onTouchStart, { passive: false });
    return () => element.removeEventListener('touchstart', onTouchStart);
  }, [standing]);

  if (!grips.length || !text) return null;

  const rowsOf = () => [...(root.current?.querySelectorAll<HTMLElement>('[data-verse]') ?? [])];
  const middleOf = (row: HTMLElement) => { const box = row.getBoundingClientRect(); return (box.top + box.bottom) / 2; };
  // The verse a pulled end stands at: past a row's middle, that row's verse (`pulledRow`).
  const verseAt = (rows: HTMLElement[], y: number, end: End): VerseAt | null => {
    const row = rows[pulledRow(rows.map(middleOf), y, end)];
    const [chapter, verse] = (row?.dataset.verse ?? '').split(':').map(Number);
    return row ? { chapter, verse } : null;
  };
  // The end follows the pointer: above the piece's other end it is the piece's first end, below it the last — so a piece
  // flipped takes a verse past its middle the other way too. Nothing is asked of the picker when it already stands there.
  const follow = (now: Pull) => {
    const rows = rowsOf();
    const anchorRow = rows.find((row) => row.dataset.verse === verseKey(now.anchor));
    const end: End = anchorRow ? (now.clientY < middleOf(anchorRow) ? 'first' : 'last') : now.moving;
    const verse = verseAt(rows, now.clientY, end);
    if (!verse) return;
    now.moving = end;
    if (!same(verse, now.at)) {
      now.at = verse;
      live.current.copy.moveEnd(now.end, verse, 'pull', now.piece);
    }
  };
  /** What the text scrolls in, and the two edges of what is read of it now. */
  const edgesNow = () => {
    const pane = root.current?.closest<HTMLElement>('.overflow-y-auto');
    // The upper edge is where the reading starts: under the phone's sticky header, the reader's measured top
    // (`--reading-top`, `BibleBookReader`), as `readerSight` takes it (Codex review 30.11: held under the header, nothing).
    const inset = root.current ? Number.parseFloat(getComputedStyle(root.current).getPropertyValue('--reading-top')) || 0 : 0;
    const top = (pane ? pane.getBoundingClientRect().top : 0) + inset;
    const bar = document.querySelector<HTMLElement>('[data-verse-bar]')?.getBoundingClientRect();
    const paneBottom = pane ? pane.getBoundingClientRect().bottom : window.innerHeight;
    const bottom = bar && bar.top > top + SCROLL_EDGE && bar.top < paneBottom ? bar.top : paneBottom;
    return { pane, top, bottom };
  };
  /**
   * A step of the text towards the pointer near the pane's edge; whether the text moved — at its end it does not. The bar of
   * the verses chosen stands over the text's lower part, so its top is the lower edge (as `readerSight` keeps a chosen
   * verse above it): on a phone the bar is a quarter of the screen, and a grip held over it left the text still (live check
   * 30.11: 58 px in 1.2 s).
   *
   * A grip may already stand beside an edge when it is taken: that edge scrolls only once the grip has left it or been pulled
   * further towards it. Scrolling from the first touch, the text ran from under the finger to earlier verses, and the piece
   * turned over although the finger went down (the owner's iPad, 2026-12-24: every pull of his report ended higher).
   */
  const scrollNear = (now: Pull) => {
    const y = now.clientY;
    const { pane, top, bottom } = edgesNow();
    const nearBottom = y > bottom - SCROLL_EDGE;
    const nearTop = y < top + SCROLL_EDGE;
    if (!nearBottom || y >= now.pressedY + SCROLL_INTENT) now.scrolls.down = true;
    if (!nearTop || y <= now.pressedY - SCROLL_INTENT) now.scrolls.up = true;
    const by = nearBottom && now.scrolls.down ? SCROLL_STEP : nearTop && now.scrolls.up ? -SCROLL_STEP : 0;
    if (!by) return false;
    const before = pane ? pane.scrollTop : window.scrollY;
    if (pane) pane.scrollTop += by; else window.scrollBy(0, by);
    return (pane ? pane.scrollTop : window.scrollY) !== before;
  };
  // One frame: the text scrolls first, then the grip is placed and the end found — measured after the scroll, so the grip
  // stays under the pointer (Codex review r3: measured before, it lagged a step behind at the edge).
  const tick = () => {
    frame.current = null;
    const now = pull.current;
    const card = root.current;
    if (!now || !card) return;
    const scrolled = scrollNear(now);
    follow(now);
    const box = card.getBoundingClientRect();
    const anchorRow = card.querySelector<HTMLElement>(`[data-verse="${verseKey(now.anchor)}"]`)?.getBoundingClientRect();
    setDrag((was) => ({
      end: now.moving,
      at: now.at,
      y: now.clientY - box.top - card.clientTop,
      x: anchorRow ? anchorRow.left + anchorRow.width / 2 - box.left - card.clientLeft : was?.x ?? 0,
    }));
    if (scrolled) frame.current = requestAnimationFrame(tick);
  };
  const onPointerDown = (grip: Grip, spot: Spot) => (event: PointerEvent<HTMLButtonElement>) => {
    // A mouse's other buttons do not pull: the right one asks for the menu (`onContextMenu`).
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    // The grip's own press: no verse is pressed under it, and the page does not scroll or select while it is pulled.
    event.preventDefault();
    event.stopPropagation();
    // One grip at a time: a second finger on another grip does not take the first one's pull.
    if (pull.current) return;
    // The default taken away, the press would not focus the grip: the arrows go on from the grip pressed.
    event.currentTarget.focus({ preventScroll: true });
    event.currentTarget.setPointerCapture?.(event.pointerId);
    pull.current = {
      end: grip.end, piece: grip.piece, anchor: grip.end === 'first' ? grip.piece.last : grip.piece.first,
      pointerId: event.pointerId, clientY: event.clientY, pressedY: event.clientY, scrolls: { up: false, down: false }, at: grip.at, moving: grip.end, key: grip.key, element: event.currentTarget, startedAt: performance.now(),
    };
    // An edge the grip does not stand beside may scroll from the first move (Codex review, 2026-12-24).
    const { top, bottom } = edgesNow();
    pull.current.scrolls = { up: event.clientY >= top + SCROLL_EDGE, down: event.clientY <= bottom - SCROLL_EDGE };
    copy.pullStarted();
    setDrag({ ...spot, end: grip.end, at: grip.at });
    // Follow the pull on the window so it can finish even if its original verse scrolls out of the drawn chapters.
    // The listeners read the current pull and picker through refs.
    const move = (moved: globalThis.PointerEvent) => {
      const now = pull.current;
      if (!now || now.pointerId !== moved.pointerId) return;
      now.clientY = moved.clientY;
      // One state change a frame, however fast the pointer moves.
      if (frame.current === null) frame.current = requestAnimationFrame(tick);
    };
    // Let go (`lift`), or broken off by the system (null): then the end stays where the pointer was last seen — the event of a
    // pull broken off carries no place, and Safari's zeros sent the end to the top of the screen (the owner's iPad, 2026-12-24).
    const finish = (now: Pull, lift: { x: number; y: number; time: number } | null) => {
      if (lift && frame.current !== null) now.clientY = lift.y;
      // Let go before the frame came: the end still goes where the pointer was. A press with no move moves nothing.
      if (frame.current !== null) follow(now);
      // The click the browser may send after the lift is this pull's, not a press on a verse (`useVerseCopy().pullEnded`);
      // a pull the browser broke off sends none.
      live.current.copy.pullEnded(lift?.time ?? null, { at: now.at, x: lift?.x ?? 0, y: lift?.y ?? now.clientY });
      // The pulled end may be the piece's other end now, at another verse: the focus goes to the grip drawn there.
      setRefocus({ end: now.moving, anchor: now.anchor, at: now.at, source: now.element });
      stop();
    };
    const say = (now: Pull, result: string) => recordDiagnostic('verse-pick', { source: `pull-${now.end}`, result, elapsedMs: performance.now() - now.startedAt });
    const release = (released: globalThis.PointerEvent) => {
      const now = pull.current;
      if (!now || now.byTouch || now.pointerId !== released.pointerId) return;
      if (released.type === 'pointerup') { finish(now, { x: released.clientX, y: released.clientY, time: released.timeStamp }); return; }
      // The browser gave the pointer up, but the finger is on the glass: its touch leads the pull on until it ends.
      if (now.touchId !== undefined) { now.byTouch = true; say(now, 'pointer-lost-touch-goes-on'); return; }
      say(now, 'broken-off');
      finish(now, null);
    };
    const touched = (event: TouchEvent) => {
      const now = pull.current;
      if (!now || now.touchId === undefined) return;
      if (event.type === 'touchstart') {
        // A touch that ended unheard does not lock the grips: another begins, and it is no longer on the glass.
        if (now.byTouch && !Array.from(event.touches).some((one) => one.identifier === now.touchId)) finish(now, null);
        return;
      }
      const touch = Array.from(event.changedTouches).find((one) => one.identifier === now.touchId);
      if (!touch) return;
      // The pointer still leads: a touch over before it only stops being there to go on by (Codex review, 2026-12-24).
      if (!now.byTouch) { if (event.type !== 'touchmove') now.touchId = undefined; return; }
      if (event.type === 'touchmove') {
        now.clientY = touch.clientY;
        if (frame.current === null) frame.current = requestAnimationFrame(tick);
      } else if (event.type === 'touchend') finish(now, { x: touch.clientX, y: touch.clientY, time: event.timeStamp });
      else { say(now, 'broken-off'); finish(now, null); }
    };
    const heard = [['pointermove', move], ['pointerup', release], ['pointercancel', release], ['touchstart', touched], ['touchmove', touched], ['touchend', touched], ['touchcancel', touched]] as [string, EventListener][];
    for (const [type, listener] of heard) window.addEventListener(type, listener, { passive: true });
    unlisten.current = () => { for (const [type, listener] of heard) window.removeEventListener(type, listener); };
  };
  const onKeyDown = (grip: Grip) => (event: KeyboardEvent<HTMLButtonElement>) => {
    if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return;
    event.preventDefault();
    const next = event.key === 'ArrowUp' ? verseBefore(text, grip.at) : verseAfter(text, grip.at);
    // To a verse on screen only: one of a chapter not drawn (a big book) would take the grip, and the focus, off the page.
    if (!next || !root.current?.querySelector(`[data-verse="${verseKey(next)}"]`)) return;
    const anchor = grip.end === 'first' ? grip.piece.last : grip.piece.first;
    // Past the piece's other end the piece flips: the end moved is then the other one.
    const end: End = bookIndex(text, next) < bookIndex(text, anchor) ? 'first' : bookIndex(text, next) > bookIndex(text, anchor) ? 'last' : grip.end;
    setRefocus({ end, anchor, at: next, source: event.currentTarget });
    copy.moveEnd(grip.end, next, 'arrow', grip.piece);
  };
  // The right button on a grip of verses chosen to copy is the right button on the choice: its menu, by the grip's verse
  // (the owner, 2026-12-14). A grip being pulled takes no menu; a passage chosen for an analysis or a comment keeps the browser's.
  const onContextMenu = (grip: Grip) => (event: MouseEvent<HTMLButtonElement>) => {
    event.stopPropagation();
    if (pull.current) { event.preventDefault(); return; }
    if (!copy.picking || copy.purpose !== 'copy') return;
    const row = root.current?.querySelector<HTMLElement>(`[data-verse="${verseKey(grip.at)}"]`);
    if (!row) return;
    event.preventDefault();
    const keyboard = event.clientX === 0 && event.clientY === 0;
    copy.openChosenMenu(grip.at, row, keyboard ? undefined : { x: event.clientX, y: event.clientY, touch: false, held: false });
  };
  const button = (grip: Grip, spot: Spot, pulled: boolean, element = grip.key) => (
    <button
      key={element}
      type="button"
      data-passage-grip={grip.end}
      data-grip-key={grip.key}
      aria-label={t(grip.end === 'first' ? 'bible.passageGripFirst' : 'bible.passageGripLast')}
      title={t(grip.end === 'first' ? 'bible.passageGripFirst' : 'bible.passageGripLast')}
      onPointerDown={onPointerDown(grip, spot)}
      onContextMenu={onContextMenu(grip)}
      onKeyDown={onKeyDown(grip)}
      onClick={(event) => event.stopPropagation()}
      style={{ left: spot.x, top: spot.y }}
      className={`pointer-events-auto absolute h-3 w-11 -translate-x-1/2 -translate-y-1/2 cursor-ns-resize touch-none rounded-full border-2 border-white bg-indigo-600 shadow-md focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-400 dark:border-gray-900 dark:bg-indigo-400 ${pulled ? 'scale-110' : 'transition-transform hover:scale-110'}`}
    />
  );
  const drawnGrips = grips.flatMap((grip) => {
    // The captured button takes the place of the actual edge, even if the pointer is inside a joined run.
    if (grip.key === moving?.key) return [];
    const spot = spots?.get(grip.key);
    return spot ? [button(grip, spot, false, now && grip.key === now.key ? `${grip.key}~standing` : grip.key)] : [];
  });
  const pulledGrip = now && drag && moving ? button(moving, drag, true, now.key) : null;
  // One keyed list, the grip pulled first: the others are placed around it, so its element — the focus, the pointer held —
  // is never drawn anew, however its piece changes.
  return (
    <div ref={layer} className="pointer-events-none absolute inset-0 z-[5]" data-testid="passage-grips">
      {pulledGrip ? [pulledGrip, ...drawnGrips] : drawnGrips}
    </div>
  );
}
