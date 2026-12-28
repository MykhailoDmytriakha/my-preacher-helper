'use client';

import { useCallback, useEffect, useRef, type RefObject } from 'react';

import { endSearch, leaveSearch, type LineNow } from './liveSearch';
import { keepOverReload, takeOverReload, whenOwnerChanges } from './overReload';

const WRITE_AFTER_MS = 200;
const HANDS = ['pointerdown', 'wheel', 'touchstart', 'keydown'] as const;

/** What scrolls the results: the window they are in, else the page. */
export function scrollerOf(root: HTMLElement | null): Element | null {
  for (let pane = root?.parentElement ?? null; pane && pane !== document.body; pane = pane.parentElement) {
    if (/auto|scroll/.test(window.getComputedStyle(pane).overflowY)) return pane;
  }
  return document.scrollingElement;
}

/**
 * Keeps the search line `part` for a reload (`overReload.ts`), opens it on the live search (`start`) and leaves that search as it stood
 * (`liveSearch.ts`). What it had is written back once, by `onBack`. The results come in parts, book by book:
 * the place scrolled to is taken as soon as they reach it and held until they are `settled` — or until the person moves them himself.
 * `forgotten` — he took this search out of the history: a reload does not bring it back either.
 */
export function useLineOverReload(part: 'line' | 'window' | null, root: RefObject<HTMLElement | null>, now: Omit<LineNow, 'top'>, settled: boolean, rows: number, forgotten: boolean, life: { found: boolean; start: LineNow | null; opened: RefObject<string | null> } | null, onBack: (was: LineNow) => void, onForget: () => void): void {
  const latest = useRef(now);
  latest.current = now;
  const unkept = useRef(forgotten);
  unkept.current = forgotten;
  const lives = useRef(life);
  lives.current = life;
  const back = useRef(onBack);
  back.current = onBack;
  const forget = useRef(onForget);
  forget.current = onForget;
  /** Another account has come: what stood here is not theirs, though it is still on the screen. */
  const notTheirs = useRef(false);
  const wanted = useRef<number | null>(null);

  /** Asked as the window is taken away, it would say nothing. */
  const topNow = useRef(0);

  const keep = useCallback(() => {
    if (!part) return;
    const { line } = latest.current;
    const top = wanted.current ?? scrollerOf(root.current)?.scrollTop ?? 0;
    keepOverReload(part, line.trim() && !unkept.current && !notTheirs.current ? { ...latest.current, top } satisfies LineNow : null);
  }, [part, root]);

  // Asked first: what follows writes over the copy.
  useEffect(() => {
    const was = part && takeOverReload<LineNow>(part);
    const from = was?.line && was.bible === latest.current.bible ? was : lives.current?.start ?? null;
    if (from) {
      wanted.current = from.top;
      back.current(from);
    }
    const stopForgetting = whenOwnerChanges(() => {
      notTheirs.current = true;
      forget.current();
    });
    let timer: ReturnType<typeof setTimeout> | undefined;
    const scrolled = () => {
      topNow.current = scrollerOf(root.current)?.scrollTop ?? 0;
      timer ??= setTimeout(() => { timer = undefined; keep(); }, WRITE_AFTER_MS);
    };
    const leaving = () => {
      keep();
      // Reloaded over an emptied line: nothing is taken away then, and the search has ended all the same.
      if (lives.current && from && !latest.current.line.trim()) endSearch(latest.current.bible);
    };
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
      if (lives.current && !notTheirs.current) leaveSearch({
        ...latest.current,
        // How far the page is scrolled says nothing to the window that opens on this search: there its verse is brought into sight.
        top: part === 'line' ? null : wanted.current ?? topNow.current,
      }, { found: lives.current.found, reopened: from !== null, forgotten: unkept.current, opened: lives.current.opened.current });
      // Put away by the person: a reload opens only a window that was open.
      if (part) keepOverReload(part, null);
    };
  }, [keep, part, root]);

  const { line, asWords, limit, chosen, at, circle, unfolded, unread } = now;
  const first = useRef(true);
  useEffect(() => {
    // The line written back is not in this first pass yet.
    if (first.current) first.current = false;
    else keep();
  }, [keep, line, asWords, limit, chosen, at, circle, unfolded, unread, forgotten]);

  useEffect(() => {
    if (wanted.current === null || !rows) return;
    const pane = scrollerOf(root.current);
    if (pane) pane.scrollTop = wanted.current;
    // The first hundred are drawn before those «Показать ещё» had brought: short of the place, it waits for the rest.
    const isThere = !pane || Math.abs(pane.scrollTop - wanted.current) < 2;
    if (settled && isThere) wanted.current = null;
  }, [rows, settled, root]);
}
