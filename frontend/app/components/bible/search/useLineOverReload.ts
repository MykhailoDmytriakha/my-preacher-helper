'use client';

import { useCallback, useEffect, useRef, type RefObject } from 'react';

import { keepOverReload, takeOverReload, whenOwnerChanges } from './overReload';

import type { Circle } from './searchModel';
import type { BibleId } from '@/utils/bibles';

/** The line as it stood: its results as many as were shown, the verse chosen in them, and how far they were scrolled. */
export type LineNow = { bible: BibleId; line: string; asWords: boolean; limit: number; chosen: string | null; circle: Circle | null; unread: number; top: number };

const WRITE_AFTER_MS = 200;
const HANDS = ['pointerdown', 'wheel', 'touchstart', 'keydown'] as const;

/** What scrolls the results: the window they are in, else the page. */
function scrollerOf(root: HTMLElement | null): Element | null {
  for (let pane = root?.parentElement ?? null; pane && pane !== document.body; pane = pane.parentElement) {
    if (/auto|scroll/.test(window.getComputedStyle(pane).overflowY)) return pane;
  }
  return document.scrollingElement;
}

/**
 * Keeps the search line `part` for a reload (`overReload.ts`) and writes it back once, by `onBack`. The results come in parts, book by book:
 * the place scrolled to is taken as soon as they reach it and held until they are `settled` — or until the person moves them himself.
 * `forgotten` — he took this search out of the history: a reload does not bring it back either.
 */
export function useLineOverReload(part: 'line' | 'window' | null, root: RefObject<HTMLElement | null>, now: Omit<LineNow, 'top'>, settled: boolean, rows: number, forgotten: boolean, onBack: (was: LineNow) => void, onForget: () => void): void {
  const latest = useRef(now);
  latest.current = now;
  const unkept = useRef(forgotten);
  unkept.current = forgotten;
  const back = useRef(onBack);
  back.current = onBack;
  const forget = useRef(onForget);
  forget.current = onForget;
  const wanted = useRef<number | null>(null);

  const keep = useCallback(() => {
    if (!part) return;
    const { line } = latest.current;
    const top = wanted.current ?? scrollerOf(root.current)?.scrollTop ?? 0;
    keepOverReload(part, line.trim() && !unkept.current ? { ...latest.current, top } satisfies LineNow : null);
  }, [part, root]);

  // Asked first: what follows writes over the copy.
  useEffect(() => {
    if (!part) return undefined;
    const was = takeOverReload<LineNow>(part);
    if (was?.line && was.bible === latest.current.bible) {
      wanted.current = was.top;
      back.current(was);
    }
    const stopForgetting = whenOwnerChanges(() => forget.current());
    let timer: ReturnType<typeof setTimeout> | undefined;
    const scrolled = () => { timer ??= setTimeout(() => { timer = undefined; keep(); }, WRITE_AFTER_MS); };
    const leaving = () => keep();
    const byHand = () => { wanted.current = null; };
    window.addEventListener('scroll', scrolled, { passive: true, capture: true });
    window.addEventListener('pagehide', leaving);
    HANDS.forEach((name) => window.addEventListener(name, byHand, { passive: true, capture: true }));
    return () => {
      clearTimeout(timer);
      stopForgetting();
      window.removeEventListener('scroll', scrolled, { capture: true });
      window.removeEventListener('pagehide', leaving);
      HANDS.forEach((name) => window.removeEventListener(name, byHand, { capture: true }));
      // Put away by the person: a reload brings back only what is on the screen.
      keepOverReload(part, null);
    };
  }, [keep, part]);

  const { line, asWords, limit, chosen, circle, unread } = now;
  const first = useRef(true);
  useEffect(() => {
    // The line written back is not in this first pass yet.
    if (first.current) first.current = false;
    else keep();
  }, [keep, line, asWords, limit, chosen, circle, unread, forgotten]);

  useEffect(() => {
    if (wanted.current === null || !rows) return;
    const pane = scrollerOf(root.current);
    if (pane) pane.scrollTop = wanted.current;
    if (settled) wanted.current = null;
  }, [rows, settled, root]);
}
