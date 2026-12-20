'use client';

import { useCallback, useEffect, useId, useMemo, useRef, useState, type ReactNode, type RefObject } from 'react';

import { useMediaQuery } from '@/hooks/useMediaQuery';

import { booksOf, bookSequence } from '../bookOrder';
import { FOUND_ATTRIBUTE } from '../BookRibbon';
import { ReaderSheet } from '../ReaderSheet';
import { useFollowAfterClose } from '../useFollowAfterClose';

import { FoundBar } from './FoundBar';
import { closeFound, foundAt, foundListKey, foundSteps, showFound, shownFor, useFoundSearch, type FoundVerse } from './foundInBible';
import { FoundPanel } from './FoundPanel';
import { rememberOpened } from './lastSearch';
import { SHOWN_VERSES } from './searchModel';
import { useFoundVerses } from './useFoundVerses';

import type { MinimapFound } from '../BibleMinimap';
import type { AppLocale } from '@/utils/appLocale';
import type { BibleId } from '@/utils/bibles';

type Place = { chapter: number; verse: number };
type SearchRequest = { line: string; asWords: boolean };

/** The reader as wide as with the trail's widest column: the found verses stand in its place. */
const READER_WIDTH = 'max-w-[1544px]';
/** How long a step of the bar counts from the verse it went to, before the reader reports arriving there. */
const AIM_MS = 1500;

/**
 * THE FOUND VERSES IN THE READER (`foundInBible.ts`): «Все N — в Библии» keeps the whole search while reading, at every
 * width — the found verses' numbers ringed in the text, the one the reading stands at filled, and «К поиску» opens the
 * same search window on it. Where a column fits beside the text it stands there: a computer from 1024 px (in the trail's
 * place, with a thin amber band on the minimap at each verse) and an open fold from 640 px (held under the header while
 * the page scrolls). A narrower screen — a phone, a folded fold, a tablet standing — keeps it in a bar over the tools,
 * ‹ › stepping through the found verses and its middle opening the list as a sheet (the owner's choice on the canvas
 * «Отзыв 29.11 — поиск на Fold», 2026-11-29; before, such a screen had no «Все N — в Библии» at all).
 */
export function useFoundInReader({ bible, bookId, locale, wide, textRef, drawn, ready, placed, currentChapter, currentVerse, arrival, openPlace }: {
  bible: BibleId; bookId: string; locale: AppLocale; wide: boolean;
  textRef: RefObject<HTMLElement | null>;
  /** The chapters drawn now (`useChapterWindow`): the frames are set again on the rows that come in. */
  drawn: unknown;
  ready: boolean;
  /**
   * The reading stands somewhere: the book opened at its place. Until then `currentChapter`/`currentVerse` are only the
   * book's start, and the list does not follow them.
   */
  placed: boolean;
  currentChapter: number; currentVerse: number;
  /** The place last arrived at: the list brings its found verse into sight, as the trail its light. */
  arrival: Place | null;
  openPlace: (book: string, place: Place) => void;
}): {
  /** The column beside the text; `bar` and `sheet` stand in for it where it does not fit. */
  panel: ReactNode; bar: ReactNode; sheet: ReactNode; readerWidth: string | null; mapFound: readonly MinimapFound[] | undefined;
  onOpenFound: (search: { line: string; asWords: boolean }, book: string, place: Place) => void;
  /** «К поиску» asked: the search window opens on it once and says so (`takeSearchRequest`), so a window made anew opens nothing. */
  searchRequest: SearchRequest | null;
  takeSearchRequest: () => void;
} {
  // The column's room: beside the reader's pane from 1024 px, beside a phone's text (an open fold) from 640 px.
  const roomBesidePane = useMediaQuery('(min-width: 1024px)', false);
  const roomBesidePage = useMediaQuery('(min-width: 640px)', false);
  const column = wide ? roomBesidePane : roomBesidePage;
  const found = useFoundSearch();
  const shown = found?.bible === bible ? found : null;
  const verses = useFoundVerses(shown, bible);
  const at = verses && placed ? foundAt(verses.verses, bookId, currentChapter, currentVerse) : null;
  const order = useMemo(() => bookSequence(booksOf(bible)), [bible]);
  const arrivedAt = verses && arrival ? foundAt(verses.verses, bookId, arrival.chapter, arrival.verse) : null;
  const [searchRequest, setSearchRequest] = useState<SearchRequest | null>(null);

  const framed = useMemo(() => new Set((verses?.verses ?? []).filter((verse) => verse.bookId === bookId).map((verse) => `${verse.chapter}:${verse.verse}`)), [verses, bookId]);
  const atRow = at ? `${at.chapter}:${at.verse}` : null;
  // The frames on the rows: set on the rows themselves, like the arrival, and again as chapters are drawn — one pass
  // over the rows drawn, however many verses the search found in the book.
  useEffect(() => {
    const root = textRef.current;
    if (!root) return;
    root.querySelectorAll<HTMLElement>('[data-verse]').forEach((row) => {
      const key = row.getAttribute('data-verse') ?? '';
      const value = framed.has(key) ? (key === atRow ? 'at' : 'on') : null;
      if (row.getAttribute(FOUND_ATTRIBUTE) === value) return;
      if (value) row.setAttribute(FOUND_ATTRIBUTE, value);
      else row.removeAttribute(FOUND_ATTRIBUTE);
    });
  }, [framed, atRow, textRef, drawn, ready]);

  const onOpenFound = useCallback((search: { line: string; asWords: boolean }, book: string, place: Place) => {
    showFound({ bible, ...search });
    openPlace(book, place);
  }, [bible, openPlace]);

  const mapFound = useMemo(() => (verses
    ? verses.verses.filter((verse) => verse.bookId === bookId).map((verse) => ({ chapter: verse.chapter, verse: verse.verse }))
    : undefined), [verses, bookId]);

  const onGo = useCallback((verse: FoundVerse) => openPlace(verse.bookId, { chapter: verse.chapter, verse: verse.verse }), [openPlace]);
  const takeSearchRequest = useCallback(() => setSearchRequest(null), []);
  // The search window opens with its arrows on the verse stood at, as a search of the history does (`lastSearch.ts`).
  const backToSearch = useCallback(() => {
    if (!shown) return;
    if (at && verses) rememberOpened(bible, shown.line, shown.asWords, at.key, shownFor(verses.windowOrder, at.key, SHOWN_VERSES));
    setSearchRequest({ line: shown.line, asWords: shown.asWords });
  }, [at, bible, shown, verses]);

  // The narrow screen's list: a sheet over the text, opened by the bar's middle. Each opening is its own, so the list
  // brings the verse stood at into its middle (`arrived`). A verse pressed, «К поиску» or ✕ close the sheet first and act a
  // frame later (`useFollowAfterClose`: on iOS a jump made under a window was undone when the window let the page go).
  const [listOpened, setListOpened] = useState<object | null>(null);
  const closeList = useCallback(() => setListOpened(null), []);
  const goFromList = useFollowAfterClose(Boolean(listOpened), closeList, onGo);
  const backFromList = useFollowAfterClose(Boolean(listOpened), closeList, backToSearch);
  const closeFromList = useFollowAfterClose(Boolean(listOpened), closeList, closeFound);
  const listTitleId = useId();
  useEffect(() => { if (column || !shown) closeList(); }, [closeList, column, shown]);

  const steps = verses && !column ? foundSteps(verses.verses, order, bookId, currentChapter, currentVerse) : null;
  // A step pressed again before the reader reports arriving counts from where the last one went, not from the verse
  // read before it: two quick › go two verses on, never twice to the same one. Once the reader reports standing there,
  // the reading is the base again — a scroll on from it counts (Codex review, 2026-11-30, rounds 1–2).
  const aimRef = useRef<{ verse: FoundVerse; at: number } | null>(null);
  useEffect(() => {
    const aim = aimRef.current?.verse;
    if (aim && aim.bookId === bookId && aim.chapter === currentChapter && aim.verse === currentVerse) aimRef.current = null;
  }, [bookId, currentChapter, currentVerse]);
  const step = (side: 'prev' | 'next') => {
    if (!verses || !steps) return;
    const aim = aimRef.current && Date.now() - aimRef.current.at < AIM_MS ? aimRef.current.verse : null;
    const from = aim ? foundSteps(verses.verses, order, aim.bookId, aim.chapter, aim.verse) : steps;
    const index = from[side];
    if (index === null) return;
    const verse = verses.verses[index];
    if (!ready && verse.bookId === bookId) return;
    aimRef.current = { verse, at: Date.now() };
    onGo(verse);
  };
  const listKey = shown ? foundListKey(shown) : '';

  const panel = shown && verses && column ? (
    <FoundPanel
      // Another search is another list: drawn from its first hundred.
      key={listKey}
      line={shown.line}
      found={verses}
      atKey={at?.key ?? null}
      arrived={arrivedAt && arrival ? { key: arrivedAt.key, of: arrival } : null}
      locale={locale}
      look={wide ? 'column' : 'sticky'}
      keepAs={listKey}
      onGo={onGo}
      onBack={backToSearch}
      onClose={closeFound}
    />
  ) : null;

  const atIndex = at && verses ? verses.verses.findIndex((verse) => verse.key === at.key) : -1;
  const bar = shown && verses && steps ? (
    <FoundBar
      line={shown.line}
      at={atIndex >= 0 ? atIndex + 1 : null}
      count={verses.verses.length}
      // While this book's text is not there the reader cannot jump within it: a press then would be lost (Codex review
      // r2); a found verse in another book opens that book, so its step stays — also when this one failed to load (r3).
      prevDisabled={steps.prev === null || (!ready && verses.verses[steps.prev].bookId === bookId)}
      nextDisabled={steps.next === null || (!ready && verses.verses[steps.next].bookId === bookId)}
      onPrev={() => step('prev')}
      onNext={() => step('next')}
      onList={() => setListOpened({})}
      onClose={closeFound}
    />
  ) : null;

  const sheet = shown && verses && listOpened && !column ? (
    <ReaderSheet titleId={listTitleId} onClose={closeList} grow>
      <FoundPanel
        key={listKey}
        line={shown.line}
        found={verses}
        atKey={at?.key ?? null}
        arrived={at ? { key: at.key, of: listOpened } : null}
        locale={locale}
        look="sheet"
        titleId={listTitleId}
        onGo={goFromList}
        onBack={backFromList}
        onClose={closeFromList}
      />
    </ReaderSheet>
  ) : null;

  return { panel, bar, sheet, readerWidth: panel && wide ? READER_WIDTH : null, mapFound, onOpenFound, searchRequest, takeSearchRequest };
}
