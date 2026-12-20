'use client';

import { ArrowLeftIcon, MagnifyingGlassIcon, XMarkIcon } from '@heroicons/react/24/outline';
import { memo, useCallback, useId, useLayoutEffect, useRef, useState } from 'react';

import { useTranslation } from '@locales/useTranslation';

import { drawnAround, foundListPlace, keepFoundList, type FoundRange, type FoundVerse } from './foundInBible';
import { SHOWN_VERSES, verseRef } from './searchModel';
import { SearchPreparationFailure } from './SearchPreparationFailure';

import type { FoundVerses } from './useFoundVerses';
import type { AppLocale } from '@/utils/appLocale';

/**
 * THE FOUND VERSES BESIDE THE TEXT (`foundInBible.ts`; the owner's choice 30.10): in the trail's place, a column of the
 * verses a search found — the line and «7 из 9» on top, «К поиску» back to the same search window, then each verse with
 * its found words underlined. Exactly what was searched and seen in the window, no places to search wider (the owner,
 * 30.10: «мы видим то, по чём искали»). The verse the reading stands at is said by «7 из 9» and framed in the text; the
 * list itself lights none and stays where the person scrolled it, as the trail does (the owner, 30.10). A press puts the text on that verse; reading on, the verse
 * the reading stands at is framed here as in the text. The words stay underlined only here: over the text a found
 * verse is a frame alone, so the person's marker and pencil show as they are (the owner, 30.10). A word on every
 * page («Господь» finds near seven thousand verses) draws a hundred at a time, as the search window shows them — the
 * hundred around the verse read (`drawnAround`), «Показать … выше» over them and «Показать ещё» under them (Codex
 * review, 30.10). On an arrival — the book opened at a place, a move to one — the found verse arrived at is brought
 * into the list's middle when out of sight, as the trail brings its light; reading on, or a verse pressed in the list,
 * leaves the list as scrolled — in another book too, where the list is made anew (`keepAs`).
 */
/**
 * Where the list stands (`FOUND_LOOKS`): beside the text in the reader's pane (`column`, a computer from 1024 px); beside
 * a phone's text that the page scrolls, held under the header (`sticky`, an open fold from 640 px); or as the content of
 * the narrow screen's sheet over the text (`sheet`, opened from the bar's middle — `FoundBar`).
 */
export type FoundLook = 'column' | 'sticky' | 'sheet';

const FOUND_LOOKS: Record<FoundLook, string> = {
  column: 'mb-4 flex w-[244px] shrink-0 flex-col self-stretch overflow-hidden rounded-2xl border border-gray-200 bg-white dark:border-gray-700 dark:bg-gray-900',
  // Down to the bottom: the phone's tools stand over the text beside it (`PhoneReaderTools` `besideColumn`), not over it.
  sticky: 'sticky top-[var(--reading-top)] flex h-[calc(100dvh-var(--reading-top)-1rem)] w-[244px] shrink-0 flex-col self-start overflow-hidden rounded-2xl border border-gray-200 bg-white dark:border-gray-700 dark:bg-gray-900',
  sheet: 'flex min-h-0 flex-1 flex-col',
};

export function FoundPanel({ line, found, atKey, arrived = null, locale, look = 'column', keepAs, titleId: givenTitleId, onGo, onBack, onClose }: {
  line: string; found: FoundVerses; atKey: string | null;
  /** The found verse of the place last arrived at, and that arrival (`arrival` in the reader): each arrival is its own. */
  arrived?: { key: string; of: object } | null;
  locale: AppLocale;
  look?: FoundLook;
  /** The search whose list this is (`foundListKey`): its place goes on from book to book. Absent, each list starts afresh, as the sheet does. */
  keepAs?: string;
  /** The id of the list's title, for the sheet that names itself by it. */
  titleId?: string;
  onGo: (verse: FoundVerse) => void;
  onBack: () => void; onClose: () => void;
}) {
  const { t } = useTranslation();
  const ownTitleId = useId();
  const titleId = givenTitleId ?? ownTitleId;
  const at = atKey ? found.verses.findIndex((verse) => verse.key === atKey) : -1;
  const [kept] = useState(() => foundListPlace(keepAs));
  const [range, setRange] = useState<FoundRange | null>(kept?.range ?? null);
  const shown = drawnAround(range, at, SHOWN_VERSES, found.verses.length);
  if (shown !== range) setRange(shown);
  const drawn = found.verses.slice(shown.from, shown.to);
  const earlier = Math.min(SHOWN_VERSES, shown.from);
  const more = Math.min(SHOWN_VERSES, found.verses.length - shown.to);

  const listRef = useRef<HTMLOListElement | null>(null);
  const before = useRef<(FoundRange & { height: number }) | null>(null);
  const brought = useRef<object | null>(null);
  const shownOnce = useRef(false);
  // The verse pressed in the list: under the finger it is in sight, though the list's edge cuts it.
  const pressed = useRef(kept?.pressed ?? null);
  // The place kept from the last book, until the list stands at it. Made anew, the list is laid out before the reader's
  // panes are given the screen's height (`useWorkspacePanes`): as tall as its verses, it has nowhere to scroll yet.
  const unplaced = useRef(kept);
  /** The row brought into sight meanwhile: brought again from the place taken. */
  const toBring = useRef<{ key: string; pressed: boolean } | null>(null);
  const takePlace = useCallback(() => {
    const list = listRef.current;
    const place = unplaced.current;
    if (!list || !place) return;
    list.scrollTop = place.top;
    if (Math.abs(list.scrollTop - place.top) < 1) unplaced.current = null;
  }, []);
  const keep = useCallback(() => {
    const drawnNow = before.current;
    if (unplaced.current) return;
    if (keepAs !== undefined && listRef.current && drawnNow) {
      keepFoundList({ of: keepAs, range: { from: drawnNow.from, to: drawnNow.to }, top: listRef.current.scrollTop, pressed: pressed.current });
    }
  }, [keepAs]);
  const go = useCallback((verse: FoundVerse) => {
    pressed.current = verse.key;
    keep();
    onGo(verse);
  }, [keep, onGo]);
  // An arrival already there when the list was shown, not yet stood at: brought only if the reading goes straight to it
  // (`waitingFrom` — the verse stood at then); the reading going anywhere else forgets it (Codex review r3).
  const waiting = useRef<object | null>(null);
  const waitingFrom = useRef<string | null>(null);
  useLayoutEffect(() => {
    const list = listRef.current;
    if (!list) return;
    const last = before.current;
    if (last && shown.from < last.from && shown.to === last.to) {
      // Verses drawn over those in sight: they stay where they stood.
      list.scrollTop += list.scrollHeight - last.height;
    }
    // A list just shown — a sheet opened, a fold opened into a column — brings the verse stood at into its middle, not the
    // last place arrived at: the person may have read on since. An arrival it found waiting is brought once the reading
    // stands at it — a column shown while the text still travels there (Codex review, 2026-11-30, rounds 1–2). Arrivals
    // after that bring theirs at once.
    const first = !shownOnce.current;
    shownOnce.current = true;
    takePlace();
    if (!unplaced.current) toBring.current = null;
    if (first && arrived && arrived.key !== atKey) { waiting.current = arrived.of; waitingFrom.current = atKey; }
    if (!first && waiting.current && arrived?.of === waiting.current && atKey !== waitingFrom.current && atKey !== arrived.key) {
      brought.current = waiting.current;
      waiting.current = null;
    }
    const fresh = arrived && arrived.of !== brought.current && (arrived.of !== waiting.current || arrived.key === atKey) ? arrived : null;
    const key = first ? (atKey ?? fresh?.key ?? null) : fresh?.key ?? null;
    const row = key ? rowOf(list, key) : null;
    if (key && row) {
      if (fresh && fresh.key === key) brought.current = fresh.of;
      bringIntoSight(list, row, pressed.current === key);
      if (unplaced.current) toBring.current = { key, pressed: pressed.current === key };
    }
    if (fresh) pressed.current = null;
    before.current = { from: shown.from, to: shown.to, height: list.scrollHeight };
    keep();
  });
  useLayoutEffect(() => {
    const list = listRef.current;
    if (!list || !unplaced.current || typeof ResizeObserver === 'undefined') return undefined;
    // Its first report comes with the panes laid out and before the paint: no other place is ever shown.
    const observer = new ResizeObserver(() => {
      observer.disconnect();
      takePlace();
      unplaced.current = null;
      const row = toBring.current && rowOf(list, toBring.current.key);
      if (toBring.current && row) bringIntoSight(list, row, toBring.current.pressed);
    });
    observer.observe(list);
    return () => observer.disconnect();
  }, [takePlace]);

  return (
    <nav aria-labelledby={titleId} data-found-panel={look} className={FOUND_LOOKS[look]}>
      <div className="flex h-11 shrink-0 items-center gap-1.5 border-b border-gray-100 pl-3.5 pr-1.5 text-[13px] font-semibold text-gray-600 dark:border-gray-800 dark:text-gray-300">
        <MagnifyingGlassIcon className="h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" aria-hidden="true" />
        <span id={titleId} className="min-w-0 truncate" title={line}>«{line}»</span>
        <span className="shrink-0 whitespace-nowrap text-gray-500 dark:text-gray-400">· {t('bible.found.position', { at: at + 1 || '–', count: found.verses.length })}</span>
        <span className="flex-1" />
        <button type="button" onClick={onClose} aria-label={t('bible.found.close')} title={t('bible.found.close')}
          className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-gray-500 hover:bg-gray-100 hover:text-gray-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 dark:text-gray-400 dark:hover:bg-gray-800 dark:hover:text-gray-100">
          <XMarkIcon className="h-4 w-4" aria-hidden="true" />
        </button>
      </div>
      {found.preparationFailed && found.retryPreparation && <SearchPreparationFailure onRetry={found.retryPreparation} />}
      <div className="shrink-0 border-b border-gray-100 px-2.5 py-2.5 dark:border-gray-800">
        <button type="button" onClick={onBack}
          className="flex h-9 w-full items-center gap-2 rounded-xl border border-indigo-200 bg-indigo-50 px-3 text-left text-[13px] font-semibold text-indigo-700 hover:bg-indigo-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 dark:border-indigo-500/40 dark:bg-indigo-950/40 dark:text-indigo-300 dark:hover:bg-indigo-950/70">
          <ArrowLeftIcon className="h-4 w-4 shrink-0" aria-hidden="true" />{t('bible.found.back')}
        </button>
      </div>
      {/* The list keeps its own place when verses are drawn over those in sight: the browser's anchoring would move it twice. */}
      <ol ref={listRef} onScroll={keep} className="min-h-0 flex-1 space-y-0.5 overflow-y-auto overscroll-contain px-2 pb-2.5 pt-1.5 [overflow-anchor:none]">
        {earlier > 0 ? (
          <li>
            <button type="button" data-found-earlier="" onClick={() => setRange({ from: shown.from - earlier, to: shown.to })} className={MORE_CLASS}>
              {t('bible.found.showEarlier', { count: earlier })}
            </button>
          </li>
        ) : null}
        {drawn.map((verse) => (
          <FoundRow key={verse.key} verse={verse} here={verse.key === atKey} locale={locale} piecesOf={found.piecesOf} onGo={go} />
        ))}
        {more > 0 ? (
          <li>
            <button type="button" data-found-more="" onClick={() => setRange({ from: shown.from, to: shown.to + more })} className={MORE_CLASS}>
              {t('bible.search.showMore', { count: more })}
            </button>
          </li>
        ) : null}
      </ol>
    </nav>
  );
}

const rowOf = (list: HTMLElement, key: string) => list.querySelector<HTMLElement>(`[data-found-row="${key}"]`);

/**
 * A row out of sight comes into the list's middle; one in sight leaves the list as scrolled. A verse pressed in the list is in
 * sight though the list's edge cuts it: the finger is on it.
 */
function bringIntoSight(list: HTMLElement, row: HTMLElement, pressed: boolean): void {
  const box = list.getBoundingClientRect();
  const place = row.getBoundingClientRect();
  const inSight = pressed
    ? place.bottom > box.top && place.top < box.bottom
    : place.top >= box.top && place.bottom <= box.bottom;
  if (!inSight) list.scrollTop = Math.max(0, list.scrollTop + place.top - box.top - (list.clientHeight - place.height) / 2);
}

const MORE_CLASS = 'w-full rounded-xl px-2.5 py-2 text-left text-[13px] font-semibold text-indigo-700 transition hover:bg-indigo-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 active:bg-indigo-100 dark:text-indigo-300 dark:hover:bg-indigo-950/40 dark:active:bg-indigo-950/70';

/** One found verse; drawn again only when it becomes or stops being the one the reading stands at. */
const FoundRow = memo(function FoundRow({ verse, here, locale, piecesOf, onGo }: {
  verse: FoundVerse; here: boolean; locale: AppLocale;
  piecesOf: FoundVerses['piecesOf']; onGo: (verse: FoundVerse) => void;
}) {
  return (
    <li>
      <button type="button" data-found-row={verse.key} {...(here ? { 'aria-current': 'location' as const } : {})} onClick={() => onGo(verse)}
        // Lit under the pointer as the trail's places are: a press is clearly going to this verse (the owner, 30.10).
        className="group w-full rounded-xl px-2.5 py-2 text-left text-[13px] leading-snug text-gray-700 transition hover:bg-indigo-50 hover:text-gray-900 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 active:bg-indigo-100 dark:text-gray-200 dark:hover:bg-indigo-950/40 dark:hover:text-white dark:active:bg-indigo-950/70">
        <span className="mr-1 font-semibold text-gray-900 group-hover:text-indigo-700 dark:text-white dark:group-hover:text-indigo-300">{verseRef(verse.bookId, verse.chapter, verse.verse, locale)}</span>
        {piecesOf(verse.text).map((piece, index) => (piece.lit
          ? <span key={index} className="font-semibold underline decoration-amber-500 decoration-2 underline-offset-[3px]">{piece.text}</span>
          : <span key={index}>{piece.text}</span>))}
      </button>
    </li>
  );
});
