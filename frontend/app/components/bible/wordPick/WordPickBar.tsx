'use client';

import { MagnifyingGlassIcon, XMarkIcon } from '@heroicons/react/24/outline';
import { useDeferredValue, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type RefObject } from 'react';

import { BIBLES, type BibleId } from '@/utils/bibles';
import { useSearchIndex } from '@/utils/bibleSearch/searchIndexStore';
import { searchVerseWords } from '@/utils/bibleSearch/verseWords';
import { useTranslation } from '@locales/useTranslation';

import { booksOf, bookSequence } from '../bookOrder';
import { verseKey } from '../verseCopy/selectedVerses';

import type { WordPick } from './useWordPick';

/** How far under the verse's light the bar stands. */
const GAP_PX = 12;

/**
 * THE BAR OF THE WORDS BEING TAKEN, right under their verse as on the owner's canvas: what is taken, and
 * the search with the number of verses it will show; of several words, how many verses have them all: those stand first in the list. It lies in the text's card, so it goes with the verse
 * when the text is scrolled. The words are buttons here too, out of sight until the keyboard reaches them.
 */
export function WordPickBar({ pick, root, bible, place, drawn, onSearch }: {
  pick: WordPick;
  /** The text card the ribbon is drawn in (`position: relative`). */
  root: RefObject<HTMLElement | null>;
  bible: BibleId;
  /** The verses as the interface names them. */
  place: string;
  drawn?: unknown;
  onSearch: (terms: readonly string[]) => void;
}) {
  const { t } = useTranslation();
  const { picking, verses, words, taken, toggle, byKeyboard, close, leave } = pick;
  const order = useMemo(() => bookSequence(booksOf(bible)), [bible]);
  const { index, indexed, total, loading, wordFormsReady } = useSearchIndex(bible, order, picking);
  // The word lights at the press; its count follows when the search is done.
  const asked = useDeferredValue(taken);
  // `indexed` grows as books arrive in the same index: the counts are worked out again with each.
  const counts = useMemo(() => {
    if (!asked.length || !wordFormsReady || !indexed) return null;
    const answer = searchVerseWords(index, { words: asked.map((term) => ({ term })), language: BIBLES[bible].language });
    return { of: asked, all: answer.hits.length, together: answer.together };
  }, [asked, bible, index, indexed, wordFormsReady]);
  const now = counts?.of === taken ? counts : null;
  const several = taken.length > 1;

  const barRef = useRef<HTMLDivElement | null>(null);
  const [spot, setSpot] = useState<{ top: number; left: number } | null>(null);
  const top = spot?.top ?? null;
  const last = verses?.[verses.length - 1];
  const lastKey = last ? verseKey(last) : null;
  useLayoutEffect(() => {
    const card = root.current;
    if (!card || !lastKey) { setSpot(null); return undefined; }
    const measure = () => {
      const row = card.querySelector(`[data-verse="${lastKey}"]`);
      const words = row?.querySelector('[data-verse-text]');
      const box = card.getBoundingClientRect();
      // Under the verse's light, in line with its words.
      setSpot(row ? { top: row.getBoundingClientRect().bottom - box.top - card.clientTop + GAP_PX, left: (words ?? row).getBoundingClientRect().left - box.left - card.clientLeft } : null);
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return undefined;
    const observer = new ResizeObserver(measure);
    observer.observe(card);
    return () => observer.disconnect();
  }, [drawn, lastKey, root]);
  // A verse at the foot of the screen: its bar is brought into sight once, as it opens.
  const brought = useRef(false);
  useLayoutEffect(() => {
    if (!picking) { brought.current = false; return; }
    if (brought.current || top === null) return;
    brought.current = true;
    barRef.current?.scrollIntoView?.({ block: 'nearest' });
    if (byKeyboard) barRef.current?.querySelector<HTMLElement>('[data-word-choice]')?.focus({ preventScroll: true });
  }, [byKeyboard, picking, top]);
  if (!picking || top === null) return null;
  const count = now?.all;
  const shownWords = taken.map((term) => `«${words.find((word) => word.term === term)?.shown ?? term}»`).join(' ');
  const unique = words.filter((word, at) => words.findIndex((one) => one.term === word.term) === at);
  return (
    <div
      ref={barRef}
      role="region"
      aria-label={t('bible.wordPick.group', { place })}
      data-word-bar=""
      style={{ top, '--words-left': `${spot?.left ?? 0}px` } as CSSProperties}
      className="absolute inset-x-3 z-20 flex scroll-mb-6 flex-col gap-3 rounded-2xl bg-white p-3 shadow-2xl ring-1 ring-gray-900/10 md:left-[var(--words-left)] md:right-auto md:w-[28.75rem] dark:bg-gray-800 dark:ring-white/10"
    >
      <div className="flex items-center justify-between gap-2">
        <span aria-live="polite" className="min-w-0 text-sm text-gray-700 dark:text-gray-200">{taken.length ? shownWords : t('bible.wordPick.hint')}</span>
        <button type="button" onClick={leave} aria-label={t('bible.wordPick.close')} className="-my-1 inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-lg text-gray-600 hover:bg-gray-100 dark:text-gray-300 dark:hover:bg-white/10">
          <XMarkIcon className="h-5 w-5" aria-hidden="true" />
        </button>
      </div>
      <div className="contents">
        {unique.map((word) => (
          <button key={word.term} type="button" data-word-choice="" aria-pressed={taken.includes(word.term)} onClick={() => toggle(word.term)} className="sr-only focus:not-sr-only focus:rounded-lg focus:px-2 focus:py-1 focus:text-left focus:text-sm focus:text-gray-900 focus:outline-none focus:ring-2 focus:ring-indigo-500 dark:focus:text-white">
            {word.shown}
          </button>
        ))}
      </div>
      {several && now ? <p className="-mb-1 text-[13px] text-gray-600 dark:text-gray-300">{t(now.together ? 'bible.wordPick.togetherFirst' : 'bible.wordPick.togetherNone', { count: now.together })}</p> : null}
      <button
        type="button"
        disabled={!taken.length}
        aria-busy={Boolean(taken.length) && !now}
        onClick={(event) => {
          // A press of a key has no clicks to count.
          const keyboard = byKeyboard || event.detail === 0;
          onSearch(taken);
          close();
          // The bar is gone with the focus that was in it: the keyboard goes on in the list.
          if (keyboard) requestAnimationFrame(() => document.querySelector<HTMLElement>('[data-found-panel] button')?.focus({ preventScroll: true }));
        }}
        className="inline-flex h-12 w-full items-center justify-center gap-2 rounded-xl bg-indigo-600 px-4 text-base font-semibold text-white hover:bg-indigo-700 disabled:bg-gray-200 disabled:text-gray-500 dark:bg-indigo-500 dark:hover:bg-indigo-600 dark:disabled:bg-gray-700 dark:disabled:text-gray-300"
      >
        <MagnifyingGlassIcon className="h-5 w-5 shrink-0" aria-hidden="true" />
        {t('bible.wordPick.search')}{count === undefined ? null : ` · ${t('bible.search.verses', { count })}`}
      </button>
      {taken.length && loading ? <p className="-mt-1 text-center text-xs text-gray-500 dark:text-gray-400">{t('bible.search.stillLoading', { done: indexed, total })}</p> : null}
    </div>
  );
}
