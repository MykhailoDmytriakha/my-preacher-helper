'use client';

import { useCallback, useEffect, useId, useMemo, useRef, useState, type ReactNode, type RefObject } from 'react';

import { useMediaQuery } from '@/hooks/useMediaQuery';

import { booksOf, bookSequence } from '../bookOrder';
import { FOUND_ATTRIBUTE } from '../BookRibbon';
import { ReaderSheet } from '../ReaderSheet';
import { rememberWords } from '../searchHistoryStore';
import { useFollowAfterClose } from '../useFollowAfterClose';
import { useVerseWordSenses } from '../wordPick/useVerseWordSenses';

import { FoundBar } from './FoundBar';
import { askForList, chooseFound, foundAt, foundKey, foundListKey, foundListPlace, foundSteps, type FoundVerse, type FoundByThought, type FoundWordsSearch, heldOrder, listSteps, setFoundSheet, standOn, sheetPlaceOf, showFound, shownFor, takeListAsked, takeSheetBack, useChosenFound, useFoundSearch } from './foundInBible';
import { foundOrder } from './foundOrder';
import { FoundPanel, type FoundInOrder, type FoundOfWords } from './FoundPanel';
import { FoundWordChips, FoundWordsLead } from './FoundWords';
import { rememberOpened } from './lastSearch';
import { endSearch } from './liveSearch';
import { SHOWN_VERSES } from './searchModel';
import { useWordsThought } from './thoughts';
import { useFoundVerses } from './useFoundVerses';

import type { MinimapFound } from '../BibleMinimap';
import type { AppLocale } from '@/utils/appLocale';
import type { BibleId } from '@/utils/bibles';

type Place = { chapter: number; verse: number };
type SearchRequest = { line: string; asWords: boolean };

/** The verse of a list by meaning the steps stand at, kept as the reader is made anew for each book. */
let stood: { of: string; key: string } | null = null;

/** The reader as wide as with the trail's widest column: the found verses stand in its place. */
const READER_WIDTH = 'max-w-[1544px]';
/** How long a step of the bar counts from the verse it went to, before the reader reports arriving there. */
const AIM_MS = 1500;

/**
 * THE FOUND VERSES IN THE READER (`foundInBible.ts`): «Все N — в Библии» keeps the whole search while reading, at every
 * width — the found verses' numbers ringed in the text, the one chosen filled, and «К поиску» opens the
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
  onOpenFound: (search: { line: string; asWords: boolean; words?: FoundWordsSearch; byThought?: FoundByThought }, book: string, place: Place) => void;
  /** Words taken from a verse of this text: their verses are shown, and the reading stays at the verse. */
  onFindWords: (words: FoundWordsSearch) => void;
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
  const chosen = useChosenFound();
  // Words taken from a verse: what each means there is asked here, once, and the list stands by the answer.
  const senses = useVerseWordSenses(shown?.words ?? null, bible);
  const thought = useWordsThought(shown?.words ?? null, bible);
  const { by } = foundOrder.useChoice();
  const words = shown?.words;
  const printed = words ? words.terms.map((term) => words.offered.find((word) => word.term === term)?.shown ?? term).join(' ') : undefined;
  const ofWords: FoundOfWords | undefined = words && verses ? {
    chips: <FoundWordChips words={words} />,
    lead: (still) => <FoundWordsLead words={words} senses={senses} thought={thought} found={verses} by={by} still={still} />,
    of: [by, ...words.terms, '+', ...words.close, '+', ...words.offered.map((word) => word.verse), ...senses.map((sense) => sense.again)].join(' '),
  } : undefined;
  // Offered where it changes something: words that stand in the Bible's order in the window too have one order.
  const inOrder: FoundInOrder = { by, isOffered: Boolean(verses?.nearest), onOrder: (next) => foundOrder.save({ by: next }) };
  const at = verses && placed ? foundAt(verses.verses, bookId, currentChapter, currentVerse) : null;
  const order = useMemo(() => bookSequence(booksOf(bible)), [bible]);
  const arrivedAt = verses && arrival ? foundAt(verses.verses, bookId, arrival.chapter, arrival.verse) : null;
  const [searchRequest, setSearchRequest] = useState<SearchRequest | null>(null);

  const framed = useMemo(() => new Set((verses?.verses ?? []).filter((verse) => verse.bookId === bookId).map((verse) => `${verse.chapter}:${verse.verse}`)), [verses, bookId]);
  const chosenRow = chosen?.startsWith(`${bookId} `) ? chosen.slice(bookId.length + 1) : null;
  // The frames on the rows: set on the rows themselves, like the arrival, and again as chapters are drawn — one pass
  // over the rows drawn, however many verses the search found in the book.
  useEffect(() => {
    const root = textRef.current;
    if (!root) return;
    root.querySelectorAll<HTMLElement>('[data-verse]').forEach((row) => {
      const key = row.getAttribute('data-verse') ?? '';
      const value = framed.has(key) ? (key === chosenRow ? 'at' : 'on') : null;
      if (row.getAttribute(FOUND_ATTRIBUTE) === value) return;
      if (value) row.setAttribute(FOUND_ATTRIBUTE, value);
      else row.removeAttribute(FOUND_ATTRIBUTE);
    });
  }, [framed, chosenRow, textRef, drawn, ready]);

  const onOpenFound = useCallback((search: { line: string; asWords: boolean; words?: FoundWordsSearch; byThought?: FoundByThought }, book: string, place: Place) => {
    if (search.words) { stood = null; askForList(); }
    showFound({ bible, ...search }, foundKey(book, place.chapter, place.verse));
    openPlace(book, place);
  }, [bible, openPlace]);

  const mapFound = useMemo(() => (verses
    ? verses.verses.filter((verse) => verse.bookId === bookId).map((verse) => ({ chapter: verse.chapter, verse: verse.verse }))
    : undefined), [verses, bookId]);

  const onGo = useCallback((verse: FoundVerse) => {
    chooseFound(verse.key);
    openPlace(verse.bookId, { chapter: verse.chapter, verse: verse.verse });
  }, [openPlace]);
  const takeSearchRequest = useCallback(() => setSearchRequest(null), []);
  // The search window opens with its arrows on the verse chosen, else on the one stood at, as a search of the history does (`lastSearch.ts`).
  const back = chosen ?? at?.key;
  useEffect(() => { if (shown && back && verses) standOn(back, shownFor(verses.windowOrder, back, SHOWN_VERSES)); }, [back, shown, verses]);
  const backToSearch = useCallback(() => {
    if (!shown) return;
    if (back && verses) rememberOpened(bible, shown.line, shown.asWords, back, shownFor(verses.windowOrder, back, SHOWN_VERSES));
    setSearchRequest({ line: shown.line, asWords: shown.asWords });
  }, [back, bible, shown, verses]);

  // The narrow screen's list: a sheet over the text, opened by the bar's middle. Each opening is its own, so the list
  // brings the verse stood at into its middle (`arrived`). A verse pressed, «К поиску» or ✕ close the sheet first and act a
  // frame later (`useFollowAfterClose`: on iOS a jump made under a window was undone when the window let the page go).
  const [listOpened, setListOpened] = useState<object | null>(null);
  const closeList = useCallback(() => setListOpened(null), []);
  // A sheet that stood open at a reload opens again, when its verses are here.
  const canOpen = Boolean(shown && !column && placed && verses?.verses.length && !verses.loading);
  useEffect(() => { if (canOpen && takeSheetBack()) setListOpened({}); }, [canOpen]);
  const wasOpen = useRef(false);
  useEffect(() => {
    if (listOpened || wasOpen.current) setFoundSheet(Boolean(listOpened));
    wasOpen.current = Boolean(listOpened);
  }, [listOpened]);
  const goFromList = useFollowAfterClose(Boolean(listOpened), closeList, onGo);
  const backFromList = useFollowAfterClose(Boolean(listOpened), closeList, backToSearch);
  const endHere = useCallback(() => endSearch(bible), [bible]);
  const closeFromList = useFollowAfterClose(Boolean(listOpened), closeList, endHere);
  const listTitleId = useId();
  useEffect(() => { if (column || !shown) closeList(); }, [closeList, column, shown]);
  // Words opened from the history: the list opens as at their first search, in the reader of their book.
  useEffect(() => { if (shown?.words && takeListAsked() && !column) setListOpened({}); }, [column, shown]);

  // By meaning the bar's ‹ › go as the list goes; read on past a verse of it, they count from the last one
  // stood at. The verse the words came from is where the search began, not a verse stepped to.
  const listKey = shown ? foundListKey(shown) : '';
  // The place in a list is of what was asked there: another order or another word is read afresh.
  const placeKey = ofWords ? `${listKey} ${ofWords.of}` : by === 'books' ? listKey : `${listKey} ${by}`;
  const own = by === 'meaning' && verses?.nearest ? heldOrder(placeKey) ?? verses.nearest : undefined;
  const ofOwn = placeKey;
  const standing = `${bookId} ${currentChapter}:${currentVerse}`;
  const began = words?.offered.some((word) => word.verse === standing) && stood?.of !== ofOwn;
  const inOwn = own && placed && !began && own.some((verse) => verse.key === standing) ? standing : null;
  useEffect(() => { if (inOwn) stood = { of: ofOwn, key: inOwn }; }, [inOwn, ofOwn]);
  // Of a line the verse chosen is where he stands until he steps: after another order is asked for, and after a reload.
  const ownKey = inOwn ?? (stood?.of === ofOwn ? stood.key : words ? null : chosen);
  const stepList = own ?? verses?.verses ?? [];
  const steps = verses && !column ? (own ? listSteps(own, ownKey) : foundSteps(verses.verses, order, bookId, currentChapter, currentVerse)) : null;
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
    const from = !aim ? steps : own ? listSteps(own, aim.key) : foundSteps(verses.verses, order, aim.bookId, aim.chapter, aim.verse);
    const index = from[side];
    if (index === null) return;
    const verse = stepList[index];
    if (!ready && verse.bookId === bookId) return;
    aimRef.current = { verse, at: Date.now() };
    onGo(verse);
  };
  // The verse the words came from is what the found verses are compared with: nothing moves. Where no column fits, the list opens.
  const onFindWords = useCallback((search: FoundWordsSearch) => {
    // Asked for anew, though of the same words: the steps begin from the list's first verse.
    stood = null;
    showFound({ bible, line: search.terms.join(' '), asWords: true, words: search });
    rememberWords(search, bible);
    if (!column) setListOpened({});
  }, [bible, column]);

  // After a reload the verses come book by book: until they are all here a list without a place of its own is shown.
  const awaited = Boolean(foundListPlace(placeKey)?.reloaded) && (!placed || Boolean(verses?.loading));
  const panel = shown && verses && column ? (
    <FoundPanel
      // Another search is another list: drawn from its first hundred.
      key={awaited ? `${listKey} awaited` : listKey}
      line={shown.line}
      title={printed}
      words={ofWords}
      order={inOrder}
      found={verses}
      atKey={at?.key ?? null}
      chosenKey={chosen}
      arrived={arrivedAt && arrival ? { key: arrivedAt.key, of: arrival } : null}
      locale={locale}
      look={wide ? 'column' : 'sticky'}
      keepAs={awaited ? undefined : placeKey}
      onGo={onGo}
      onBack={backToSearch}
      onClose={endHere}
    />
  ) : null;

  const atIndex = own ? listSteps(own, ownKey).at : at && verses ? verses.verses.findIndex((verse) => verse.key === at.key) : -1;
  const bar = shown && verses && steps ? (
    <FoundBar
      line={printed ?? shown.line}
      at={atIndex >= 0 ? atIndex + 1 : null}
      count={verses.verses.length}
      // While this book's text is not there the reader cannot jump within it: a press then would be lost (Codex review
      // r2); a found verse in another book opens that book, so its step stays — also when this one failed to load (r3).
      prevDisabled={steps.prev === null || (!ready && stepList[steps.prev].bookId === bookId)}
      nextDisabled={steps.next === null || (!ready && stepList[steps.next].bookId === bookId)}
      onPrev={() => step('prev')}
      onNext={() => step('next')}
      onList={() => setListOpened({})}
      onClose={endHere}
    />
  ) : null;

  const sheet = shown && verses && listOpened && !column ? (
    <ReaderSheet titleId={listTitleId} onClose={closeList} grow>
      <FoundPanel
        key={listKey}
        line={shown.line}
        title={printed}
        words={ofWords}
        order={inOrder}
        found={verses}
        atKey={at?.key ?? null}
        chosenKey={chosen}
        arrived={at ? { key: at.key, of: listOpened } : null}
        locale={locale}
        look="sheet"
        // Read from its top, the list of words would begin again at each opening: there it goes on from where he left it. Another
        // list opens at the verse read; its place is kept for a reload alone.
        keepAs={words ? placeKey : sheetPlaceOf(placeKey)}
        titleId={listTitleId}
        onGo={goFromList}
        onBack={backFromList}
        onClose={closeFromList}
      />
    </ReaderSheet>
  ) : null;

  return { panel, bar, sheet, readerWidth: panel && wide ? READER_WIDTH : null, mapFound, onOpenFound, onFindWords, searchRequest, takeSearchRequest };
}
