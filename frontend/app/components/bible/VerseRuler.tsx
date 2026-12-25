'use client';

import { ChevronLeftIcon, ChevronRightIcon } from '@heroicons/react/20/solid';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent, type WheelEvent } from 'react';

import { pulledRun, stretchRun, type PickedPassage, type VerseRun } from '@/utils/passagePick';
import { verseLine } from '@/utils/scriptureNeighbours';
import { useTranslation } from '@locales/useTranslation';

import type { BibleId } from '@/utils/bibles';
import type { VerseSpot } from '@/utils/scriptureNeighbours';

/** How near the ruler's edge a pull scrolls it on, by how much a frame, and how far towards that edge it must have gone first. */
const SCROLL_EDGE = 36;
const SCROLL_STEP = 4;
const SCROLL_INTENT = 6;
/** A finger's rest is not a pull. */
const PULL_FROM = 4;
/** Verses drawn beyond each edge of what is seen: a book's line is long (the Psalter, 2 500 verses). */
const DRAWN_BEYOND = 16;
/** Verses left in sight before the passage when the ruler brings it into view. */
const LEAD = 1.5;

type Hold = 'first' | 'last' | 'whole';
type Pull = { hold: Hold; pointerId: number; from: VerseRun; startAt: number; startX: number; x: number; moved: boolean };

const sameRun = (a: VerseRun, b: VerseRun) => a.first === b.first && a.last === b.last;

/**
 * THE VERSES OF A PASSAGE ON A RULER (the owner's choice on the canvas «Правка стихов абзаца», 2026-12-25): the book's
 * verses in one line, chapter after chapter, the passage a band on it. A grip at each end moves that end, the band's middle
 * moves the whole passage; a verse pressed follows the reader's own rule (`stretchRun`), an end pulled past the other flips
 * the passage as the reader's grips do (`pulledRun`). `onPull` says the passage under the finger, `onChange` the one let go of.
 */
export function VerseRuler({ bible, book, passage, cell, marked, fit, onPull, onChange }: {
  /** The Bible the passage is counted in. */
  bible: BibleId;
  book: string;
  passage: PickedPassage;
  /** A verse's width, px. */
  cell: number;
  /** Whether another comment stands on this verse. */
  marked?: (at: VerseSpot) => boolean;
  /** Where an end moved may stand (the paragraphs' rule), given the passage before it. The whole passage goes anywhere: it passes over what stands in its way. */
  fit?: (passage: PickedPassage, end: 'first' | 'last', before: PickedPassage) => PickedPassage;
  onPull: (passage: PickedPassage) => void;
  /** Null — let go of where it was taken, or broken off with the ruler itself: nothing changed. */
  onChange: (passage: PickedPassage | null) => void;
}) {
  const { t } = useTranslation();
  const line = useMemo(() => verseLine(bible, book), [bible, book]);
  const run = useMemo<VerseRun>(() => ({
    first: line.indexOf({ chapter: passage.chapter, verse: passage.fromVerse }),
    last: line.indexOf({ chapter: passage.toChapter, verse: passage.toVerse }),
  }), [line, passage.chapter, passage.fromVerse, passage.toChapter, passage.toVerse]);
  const pane = useRef<HTMLDivElement | null>(null);
  const [seen, setSeen] = useState({ left: Math.max(0, (run.first - LEAD) * cell), width: 0 });
  const pull = useRef<Pull | null>(null);
  const unlisten = useRef<(() => void) | null>(null);
  const frame = useRef<number | null>(null);
  // What this ruler last said: a passage that comes from elsewhere is brought into view, its own is where the finger is.
  const said = useRef<VerseRun>(run);
  const live = useRef({ run, fit, onPull, onChange });
  useLayoutEffect(() => { live.current = { run, fit, onPull, onChange }; });

  const look = useCallback(() => {
    const el = pane.current;
    if (el) setSeen((was) => (was.left === el.scrollLeft && was.width === el.clientWidth ? was : { left: el.scrollLeft, width: el.clientWidth }));
  }, []);
  const show = useCallback((index: number, side: 'start' | 'end') => {
    const el = pane.current;
    if (!el) return;
    el.scrollLeft = side === 'start' ? Math.max(0, (index - LEAD) * cell) : Math.max(0, (index + 1 + LEAD) * cell - el.clientWidth);
    look();
  }, [cell, look]);

  /** The passage brought into view: both its ends where it fits, else its beginning. */
  const bring = useCallback(({ first, last }: VerseRun) => {
    const el = pane.current;
    if (!el) return;
    const spare = el.clientWidth / cell - (last - first + 1);
    el.scrollLeft = Math.max(0, (first - (spare > 0 ? Math.min(LEAD, spare / 2) : LEAD)) * cell);
    look();
  }, [cell, look]);

  useLayoutEffect(() => { bring(live.current.run); }, [bring, line]);
  useLayoutEffect(() => {
    if (sameRun(said.current, run)) return;
    said.current = run;
    bring(run);
  }, [run, bring]);
  // The window steps aside while the verses are chosen in the text, and a hidden pane forgets where it was scrolled.
  useEffect(() => {
    const el = pane.current;
    if (!el || typeof ResizeObserver === 'undefined') return undefined;
    let width = el.clientWidth;
    const observer = new ResizeObserver(() => {
      if (!width && el.clientWidth) bring(live.current.run); else look();
      width = el.clientWidth;
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, [look, bring]);
  useEffect(() => () => {
    unlisten.current?.();
    if (pull.current?.moved) live.current.onChange(null);
    pull.current = null;
    if (frame.current !== null) cancelAnimationFrame(frame.current);
  }, []);

  const passageOf = ({ first, last }: VerseRun): PickedPassage => {
    const from = line.at(first);
    const to = line.at(last);
    return { chapter: from.chapter, fromVerse: from.verse, toChapter: to.chapter, toVerse: to.verse };
  };
  const fitted = (next: VerseRun, end: 'first' | 'last' | null): VerseRun => {
    if (!end || !live.current.fit || sameRun(next, said.current)) return next;
    const stands = live.current.fit(passageOf(next), end, passageOf(said.current));
    return { first: line.indexOf({ chapter: stands.chapter, verse: stands.fromVerse }), last: line.indexOf({ chapter: stands.toChapter, verse: stands.toVerse }) };
  };
  const inBook = (index: number) => Math.max(0, Math.min(line.count - 1, index));
  const say = (next: VerseRun, done: boolean) => {
    said.current = next;
    if (done) live.current.onChange(passageOf(next)); else live.current.onPull(passageOf(next));
  };
  const press = (index: number) => {
    const { first, last, end } = stretchRun(live.current.run, inBook(index));
    if (end) say(fitted({ first, last }, end), true);
  };

  /** Where a pointer stands on the line, in verses from the book's first. */
  const along = (x: number) => {
    const el = pane.current;
    return el ? (x - el.getBoundingClientRect().left + el.scrollLeft) / cell : 0;
  };
  /** The passage as pulled so far: by as many verses as the pointer went, whichever side of the edge it was taken by. */
  const pulledTo = ({ hold, from, startAt, x }: Pull): VerseRun => {
    const by = Math.round(along(x) - startAt);
    if (hold !== 'whole') {
      const next = pulledRun(from, hold, inBook(from[hold] + by));
      // Past the other end the passage has flipped, and it is its other end that moves now.
      const other = hold === 'first' ? from.last : from.first;
      return fitted(next, next.last > other ? 'last' : next.first < other ? 'first' : hold);
    }
    const shift = Math.max(-from.first, Math.min(line.count - 1 - from.last, by));
    return { first: from.first + shift, last: from.last + shift };
  };
  const follow = (now: Pull) => {
    const next = pulledTo(now);
    if (!sameRun(next, said.current)) say(next, false);
  };
  const tick = () => {
    frame.current = null;
    const now = pull.current;
    const el = pane.current;
    if (!now?.moved || !el) return;
    const box = el.getBoundingClientRect();
    const went = now.x - now.startX;
    const by = now.x > box.right - SCROLL_EDGE && went > SCROLL_INTENT ? SCROLL_STEP : now.x < box.left + SCROLL_EDGE && went < -SCROLL_INTENT ? -SCROLL_STEP : 0;
    const before = el.scrollLeft;
    if (by) el.scrollLeft += by;
    look();
    follow(now);
    // Held at the edge, the line runs on under a still finger until the book ends.
    if (by && el.scrollLeft !== before) frame.current = requestAnimationFrame(tick);
  };
  const take = (hold: Hold) => (event: PointerEvent<HTMLElement>) => {
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();
    // One finger at a time; the same one pressing again was let go of where the page did not see it.
    const lost = pull.current;
    if (lost && lost.pointerId !== event.pointerId) return;
    unlisten.current?.();
    // That pull ended as last shown, like one the system breaks off: left open, it would hold «Готово» shut.
    if (lost?.moved) live.current.onChange(sameRun(said.current, lost.from) ? null : passageOf(said.current));
    event.currentTarget.setPointerCapture?.(event.pointerId);
    if (hold !== 'whole') event.currentTarget.focus({ preventScroll: true });
    pull.current = { hold, pointerId: event.pointerId, from: live.current.run, startAt: along(event.clientX), startX: event.clientX, x: event.clientX, moved: false };
    said.current = live.current.run;
    const move = (moved: globalThis.PointerEvent) => {
      const now = pull.current;
      if (!now || now.pointerId !== moved.pointerId) return;
      // The button let go of outside the window: the pull ended there.
      if (moved.pointerType === 'mouse' && moved.buttons === 0) { release(moved); return; }
      now.x = moved.clientX;
      if (Math.abs(now.x - now.startX) > PULL_FROM) now.moved = true;
      if (now.moved && frame.current === null) frame.current = requestAnimationFrame(tick);
    };
    function release(released: globalThis.PointerEvent) {
      const now = pull.current;
      if (!now || now.pointerId !== released.pointerId) return;
      unlisten.current?.();
      unlisten.current = null;
      pull.current = null;
      if (frame.current !== null) { cancelAnimationFrame(frame.current); frame.current = null; }
      if (now.moved) {
        // Broken off by the system, the pull leaves the passage as it was last shown; let go of, where the pointer was.
        if (released.type === 'pointerup') now.x = released.clientX;
        const stands = released.type === 'pointerup' ? pulledTo(now) : said.current;
        if (sameRun(stands, now.from)) { said.current = stands; live.current.onChange(null); } else say(stands, true);
        // Pulled along the edge, a passage may stop beyond it: it is brought back under the hand.
        const box = pane.current;
        if (box?.clientWidth && (stands.first * cell >= box.scrollLeft + box.clientWidth || (stands.last + 1) * cell <= box.scrollLeft)) bring(stands);
      } else if (now.hold === 'whole' && released.type === 'pointerup') press(Math.floor(now.startAt));
    }
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', release);
    window.addEventListener('pointercancel', release);
    unlisten.current = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', release);
      window.removeEventListener('pointercancel', release);
    };
  };
  const reach = (at: number, by: number) => {
    const el = pane.current;
    if (el && (at * cell < el.scrollLeft || (at + 1) * cell > el.scrollLeft + el.clientWidth)) show(at, by < 0 ? 'start' : 'end');
  };
  const onKeyDown = (end: 'first' | 'last') => (event: KeyboardEvent<HTMLButtonElement>) => {
    const by = { ArrowLeft: -1, ArrowDown: -1, ArrowRight: 1, ArrowUp: 1 }[event.key];
    if (!by) return;
    event.preventDefault();
    // With Shift the whole passage moves, as its middle does under a finger.
    if (event.shiftKey) {
      if (run.first + by < 0 || run.last + by >= line.count) return;
      const next = { first: run.first + by, last: run.last + by };
      say(next, true);
      reach(next[end], by);
      return;
    }
    let at = run[end] + by;
    // An arrow stops at the other end: a flip would leave the focus on the end that no longer moves.
    const free = () => at >= 0 && at < line.count && (end === 'first' ? at <= run.last : at >= run.first);
    if (!free()) return;
    said.current = run;
    // A paragraph taken whole brings the end back where it stood: the arrow goes on past that paragraph.
    let next = fitted({ ...run, [end]: at }, end);
    for (at += by; sameRun(next, run) && free(); at += by) next = fitted({ ...run, [end]: at }, end);
    if (sameRun(next, run)) return;
    say(next, true);
    reach(next[end], by);
  };
  // A wheel with no sideways turn moves the line too; a trackpad's own sideways move is the browser's.
  const onWheel = (event: WheelEvent<HTMLDivElement>) => {
    if (Math.abs(event.deltaY) > Math.abs(event.deltaX)) event.currentTarget.scrollLeft += event.deltaY;
  };

  const from = Math.max(0, Math.floor(seen.left / cell) - DRAWN_BEYOND);
  const to = Math.min(line.count - 1, Math.ceil((seen.left + seen.width) / cell) + DRAWN_BEYOND);
  const verses = Array.from({ length: Math.max(0, to - from + 1) }, (_, index) => ({ index: from + index, ...line.at(from + index) }));
  const nameOf = ({ chapter, verse }: VerseSpot) => `${chapter}:${verse}`;
  const firstName = nameOf(line.at(run.first));
  const lastName = nameOf(line.at(run.last));
  const firstHidden = seen.width > 0 && run.first * cell < seen.left;
  const lastHidden = seen.width > 0 && (run.last + 1) * cell > seen.left + seen.width;
  // Said at the left edge while its first verse is out of sight, so the numbers always have their chapter.
  const chapterSeen = line.at(Math.ceil(seen.left / cell));

  const grip = (end: 'first' | 'last') => (
    <button
      type="button"
      role="slider"
      aria-label={t(end === 'first' ? 'comment.ruler.first' : 'comment.ruler.last')}
      aria-valuemin={1}
      aria-valuemax={line.count}
      aria-valuenow={run[end] + 1}
      aria-keyshortcuts="Shift+ArrowLeft Shift+ArrowRight"
      aria-valuetext={end === 'first' ? firstName : lastName}
      data-ruler-grip={end}
      onPointerDown={take(end)}
      onKeyDown={onKeyDown(end)}
      className={`group absolute top-0 flex h-11 w-7 cursor-ew-resize touch-none items-center focus:outline-none ${end === 'first' ? '-left-4 justify-end pr-2' : '-right-4 pl-2'}`}
    >
      <span className="h-9 w-2.5 rounded-full border-2 border-white bg-indigo-600 shadow-md group-focus-visible:ring-2 group-focus-visible:ring-indigo-400 dark:border-gray-900 dark:bg-indigo-300" />
    </button>
  );
  const jump = (end: 'first' | 'last') => (
    <button
      type="button"
      onClick={() => show(run[end], end === 'first' ? 'start' : 'end')}
      aria-label={t(end === 'first' ? 'comment.ruler.toFirst' : 'comment.ruler.toLast', { verse: end === 'first' ? firstName : lastName })}
      className={`absolute top-0 z-10 inline-flex h-7 items-center rounded-lg bg-indigo-50 px-1.5 text-xs font-semibold tabular-nums text-indigo-700 after:absolute after:-inset-y-2 after:inset-x-0 dark:bg-indigo-950 dark:text-indigo-300 ${end === 'first' ? 'left-0' : 'right-0'}`}
    >
      {end === 'first' ? <ChevronLeftIcon className="h-4 w-4" aria-hidden="true" /> : null}
      {end === 'first' ? firstName : lastName}
      {end === 'last' ? <ChevronRightIcon className="h-4 w-4" aria-hidden="true" /> : null}
    </button>
  );

  return (
    <div role="group" aria-label={t('comment.ruler.label')} data-testid="verse-ruler" className="relative select-none overflow-hidden rounded-xl border border-gray-200 bg-white dark:border-gray-700 dark:bg-gray-950">
      {firstHidden ? jump('first') : null}
      {lastHidden ? jump('last') : null}
      {!firstHidden && chapterSeen.verse > 2 ? (
        <span className="pointer-events-none absolute left-2 top-1.5 z-[1] text-xs font-semibold text-gray-600 dark:text-gray-400">{t(book === 'Psalms' ? 'bible.psalm' : 'bible.chapter', { number: chapterSeen.chapter })}</span>
      ) : null}
      <div ref={pane} onScroll={look} onWheel={onWheel} className="overflow-x-auto overscroll-x-contain pb-2 pt-7 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
        <div className="relative h-11" style={{ width: line.count * cell }}>
          <div className="absolute top-0 h-11 rounded-lg bg-[#dfe3fc] dark:bg-indigo-600" style={{ left: run.first * cell, width: (run.last - run.first + 1) * cell }} aria-hidden="true" />
          {verses.map(({ index, chapter, verse }) => {
            const inside = index >= run.first && index <= run.last;
            const mark = marked?.({ chapter, verse });
            return (
              <button
                key={index}
                type="button"
                tabIndex={-1}
                aria-pressed={inside}
                aria-label={mark ? `${chapter}:${verse}, ${t('comment.placeTaken')}` : `${chapter}:${verse}`}
                onClick={() => press(index)}
                style={{ left: index * cell, width: cell }}
                className={`absolute top-0 h-11 text-[13px] font-semibold tabular-nums ${inside ? 'text-indigo-950 dark:text-white' : 'text-gray-600 dark:text-gray-400'}`}
              >
                {verse === 1 ? <span aria-hidden="true" className="absolute -top-[22px] left-2 whitespace-nowrap text-xs text-gray-600 dark:text-gray-400">{t(book === 'Psalms' ? 'bible.psalm' : 'bible.chapter', { number: chapter })}</span> : null}
                {verse}
                {mark ? <span aria-hidden="true" className="absolute bottom-1 left-1/2 h-1 w-1 -translate-x-1/2 rounded-full bg-current" /> : null}
              </button>
            );
          })}
          <div className="absolute top-0 h-11 cursor-grab touch-none" style={{ left: run.first * cell, width: (run.last - run.first + 1) * cell }} onPointerDown={take('whole')} data-testid="ruler-band">
            {grip('first')}
            {grip('last')}
          </div>
        </div>
      </div>
    </div>
  );
}
