'use client';

import { ArrowLeftIcon, MagnifyingGlassIcon, XMarkIcon } from '@heroicons/react/24/outline';
import { Fragment, memo, useCallback, useId, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';

import { foundWordTone } from '@/utils/themeColors';
import { useTranslation } from '@locales/useTranslation';

import { drawnAround, foundListPlace, keepFoundList, LIST_TOP_PX, type FoundRange, type FoundVerse } from './foundInBible';
import { FoundOrderRow } from './FoundWords';
import { SHOWN_VERSES, verseRef } from './searchModel';
import { SearchPreparationFailure } from './SearchPreparationFailure';

import type { FoundOrder } from './foundOrder';
import type { FoundVerses } from './useFoundVerses';
import type { AppLocale } from '@/utils/appLocale';

/**
 * THE FOUND VERSES BESIDE THE TEXT (`foundInBible.ts`; the owner's choice 30.10): in the trail's place, a column of the
 * verses a search found — the line and «7 из 9» on top, «К поиску» back to the same search window, then each verse with
 * its found words underlined. Exactly what was searched and seen in the window, no places to search wider (the owner,
 * 30.10: «мы видим то, по чём искали»). The verse the reading stands at is said by «7 из 9»; the list stays where the person
 * scrolled it, as the trail does (the owner, 30.10). A press puts the text on that verse and frames it here in amber: the
 * frame stays while he reads around it, until he chooses another (the owner, 2026-12-26; `useChosenFound`). The words stay underlined only here: over the text a found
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

/**
 * What the list of words taken from a verse has of its own: the words in place of the title, what stands over the first verse
 * (`still` — kept as it is while the list waits: growing there, it would push the verses being read), and `of` — what the person asked for, so that a list changed by him is read from its top.
 */
export type FoundOfWords = { chips: ReactNode; lead: (still: boolean) => ReactNode; of: string };
/** The order the list stands in, where the verses have two: by meaning (`FoundVerses.nearest`, under the headings of the search window) and by the Bible's books. */
export type FoundInOrder = { by: FoundOrder; isOffered: boolean; onOrder: (by: FoundOrder) => void };

export function FoundPanel({ line, title = line, words, order, found, atKey, chosenKey = null, arrived = null, locale, look = 'column', keepAs, titleId: givenTitleId, onGo, onBack, onClose }: {
  line: string;
  /** The search as its words are printed. */
  title?: string;
  words?: FoundOfWords;
  order?: FoundInOrder;
  found: FoundVerses; atKey: string | null;
  /** The verse the person chose, framed until he chooses another. */
  chosenKey?: string | null;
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
  const listRef = useRef<HTMLOListElement | null>(null);
  const [placeKept] = useState(() => foundListPlace(keepAs));
  // Words of a verse: read from the top, whatever verse the reading stands at. A new order is taken when the person asked for it or
  // still stands at the top; what comes by itself meanwhile — the sense, two seconds after the verses — waits for him to come back
  // there and never moves the verses under his eyes, nor when a verse of another book opens and the list is made anew.
  const byMeaning = order?.by === 'meaning';
  const wanted = byMeaning ? found.nearest ?? found.verses : found.verses;
  const asked = words?.of ?? order?.by;
  const [away, setAway] = useState((placeKept?.top ?? 0) > LIST_TOP_PX);
  const [held, setHeld] = useState(() => ({ list: placeKept?.list ?? wanted, of: asked, piecesOf: found.piecesOf, groups: found.groups }));
  const holds = Boolean(words) || byMeaning;
  const waits = holds && away && held.of === asked;
  const list = waits ? held.list : wanted;
  // The words lit wait too: one more made bold may take a line more, and the verses under it would move.
  const piecesOf = waits ? held.piecesOf : found.piecesOf;
  const groups = waits ? held.groups : found.groups;
  if (!waits && (held.list !== wanted || held.of !== asked || held.piecesOf !== found.piecesOf || held.groups !== found.groups)) setHeld({ list: wanted, of: asked, piecesOf: found.piecesOf, groups: found.groups });
  const at = atKey && !words ? list.findIndex((verse) => verse.key === atKey) : -1;
  // By meaning the verses next to each other in the text stand far apart in the list: it goes after the verse chosen alone, or reading on
  // would carry it from one end to the other.
  const leads = byMeaning && !words;
  const leading = leads ? chosenKey : atKey;
  const [range, setRange] = useState<FoundRange | null>(placeKept?.range ?? null);
  const shown = drawnAround(range, leads ? list.findIndex((verse) => verse.key === leading) : at, SHOWN_VERSES, list.length);
  if (shown !== range) setRange(shown);
  const [drawnOf, setDrawnOf] = useState(asked);
  if (drawnOf !== asked) { setDrawnOf(asked); setRange(null); setAway(false); }
  const drawn = list.slice(shown.from, shown.to);
  const heads = useMemo(() => (byMeaning && groups?.length ? new Map(groups.map(({ from, title: head }) => [from, head])) : null), [byMeaning, groups]);
  const earlier = Math.min(SHOWN_VERSES, shown.from);
  const more = Math.min(SHOWN_VERSES, list.length - shown.to);

  const before = useRef<(FoundRange & { height: number }) | null>(null);
  const brought = useRef<object | null>(null);
  const shownOnce = useRef(false);
  /** The place it was made at; an order asked for since has none. */
  const madeAt = useRef(placeKept);
  const askedLast = useRef(asked);
  // Another order, or another word: read from the top — a line's verses with the one stood at in sight, as in a list just shown.
  useLayoutEffect(() => {
    if (askedLast.current === asked) return;
    askedLast.current = asked;
    madeAt.current = null;
    shownOnce.current = false;
    if (listRef.current) listRef.current.scrollTop = 0;
  }, [asked]);
  // The verse pressed in the list: under the finger it is in sight, though the list's edge cuts it.
  const pressed = useRef(placeKept?.pressed ?? null);
  // The place kept from the last book, until the list stands at it. Made anew, the list is laid out before the reader's
  // panes are given the screen's height (`useWorkspacePanes`): as tall as its verses, it has nowhere to scroll yet.
  const unplaced = useRef(placeKept);
  /** The row brought into sight meanwhile: brought again from the place taken. */
  const toBring = useRef<{ key: string; pressed: boolean } | null>(null);
  const takePlace = useCallback(() => {
    const list = listRef.current;
    const place = unplaced.current;
    if (!list || !place) return;
    // The row over the verses may have grown since: the verse read stays where it was.
    const top = place.top + (place.lead === undefined ? 0 : leadHeight(list) - place.lead);
    list.scrollTop = top;
    if (Math.abs(list.scrollTop - top) < 1) unplaced.current = null;
  }, []);
  // An order of its own goes with the place: made anew, the list must not give the verses another order under the finger.
  const own = useRef<readonly FoundVerse[] | undefined>(undefined);
  useLayoutEffect(() => { own.current = holds ? list : undefined; });
  const keep = useCallback(() => {
    const drawnNow = before.current;
    if (unplaced.current) return;
    if (keepAs !== undefined && listRef.current && drawnNow) {
      keepFoundList({ of: keepAs, range: { from: drawnNow.from, to: drawnNow.to }, top: listRef.current.scrollTop, pressed: pressed.current, list: own.current, lead: own.current && leadHeight(listRef.current) });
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
    // Back after a reload the list stands as it was left, wherever the reading does.
    const asLeft = first && Boolean(madeAt.current?.reloaded);
    if (asLeft && arrived) brought.current = arrived.of;
    if (!unplaced.current) toBring.current = null;
    if (first && !asLeft && arrived && arrived.key !== atKey) { waiting.current = arrived.of; waitingFrom.current = atKey; }
    if (!first && waiting.current && arrived?.of === waiting.current && atKey !== waitingFrom.current && atKey !== arrived.key) {
      brought.current = waiting.current;
      waiting.current = null;
    }
    const isLed = !leads || arrived?.key === chosenKey;
    const fresh = arrived && isLed && arrived.of !== brought.current && (arrived.of !== waiting.current || arrived.key === atKey) ? arrived : null;
    // Words of a verse are read from the top, wherever the reading stands. By meaning the list made anew in another book is left where it was.
    const standing = leads && madeAt.current ? null : leading;
    const key = words || asLeft ? null : first ? (standing ?? fresh?.key ?? null) : fresh?.key ?? null;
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
      <div className={`flex shrink-0 gap-1.5 border-b border-gray-100 pr-1.5 text-[13px] font-semibold text-gray-600 dark:border-gray-800 dark:text-gray-300 ${words ? 'min-h-11 items-start py-1.5 pl-2.5' : 'h-11 items-center pl-3.5'}`}>
        {words ? <><span id={titleId} className="sr-only">«{title}»</span>{words.chips}</> : (
          <>
            <MagnifyingGlassIcon className="h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" aria-hidden="true" />
            <span id={titleId} className="min-w-0 truncate" title={title}>«{title}»</span>
            <span className="shrink-0 whitespace-nowrap text-gray-500 dark:text-gray-400">· {t('bible.found.position', { at: at + 1 || '–', count: list.length })}</span>
            <span className="flex-1" />
          </>
        )}
        <button type="button" onClick={onClose} aria-label={t('bible.found.close')} title={t('bible.found.close')}
          className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-gray-500 hover:bg-gray-100 hover:text-gray-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 dark:text-gray-400 dark:hover:bg-gray-800 dark:hover:text-gray-100">
          <XMarkIcon className="h-4 w-4" aria-hidden="true" />
        </button>
      </div>
      {found.preparationFailed && found.retryPreparation && <SearchPreparationFailure onRetry={found.retryPreparation} />}
      {words ? null : <div className="shrink-0 border-b border-gray-100 px-2.5 py-2.5 dark:border-gray-800">
        <button type="button" onClick={onBack}
          className="flex h-9 w-full items-center gap-2 rounded-xl border border-indigo-200 bg-indigo-50 px-3 text-left text-[13px] font-semibold text-indigo-700 hover:bg-indigo-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 dark:border-indigo-500/40 dark:bg-indigo-950/40 dark:text-indigo-300 dark:hover:bg-indigo-950/70">
          <ArrowLeftIcon className="h-4 w-4 shrink-0" aria-hidden="true" />{t('bible.found.back')}
        </button>
      </div>}
      {order?.isOffered ? <FoundOrderRow by={order.by} count={words ? list.length : undefined} onOrder={(by) => { if (by !== order.by) order.onOrder(by); else if (words && listRef.current) listRef.current.scrollTop = 0; }} /> : null}
      {/* The list keeps its own place when verses are drawn over those in sight: the browser's anchoring would move it twice. */}
      <ol ref={listRef} onScroll={(event) => { if (holds) setAway(event.currentTarget.scrollTop > LIST_TOP_PX); keep(); }} className="min-h-0 flex-1 space-y-0.5 overflow-y-auto overscroll-contain px-2 pb-2.5 pt-1.5 [overflow-anchor:none]">
        {words && shown.from === 0 ? <li data-found-lead="">{words.lead(waits)}</li> : null}
        {earlier > 0 ? (
          <li>
            <button type="button" data-found-earlier="" onClick={() => setRange({ from: shown.from - earlier, to: shown.to })} className={MORE_CLASS}>
              {t('bible.found.showEarlier', { count: earlier })}
            </button>
          </li>
        ) : null}
        {drawn.map((verse) => {
          const heading = heads?.get(verse.key);
          return (
            <Fragment key={verse.key}>
              {heading ? <li data-found-head="" className="px-2.5 pb-1 pt-3 text-xs font-semibold text-gray-500 first:pt-1.5 dark:text-gray-400">{heading}</li> : null}
              <FoundRow verse={verse} here={verse.key === atKey} chosen={verse.key === chosenKey} locale={locale} piecesOf={piecesOf} onGo={go} />
            </Fragment>
          );
        })}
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

const leadHeight = (list: HTMLElement) => list.querySelector<HTMLElement>('[data-found-lead]')?.offsetHeight ?? 0;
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

// The frame is inside the row, so rows next to each other never overlap; its own light and focus are amber too: the blue of a
// row pointed at over the frame would take the mark for a passing one.
const ROW_LOOK = {
  chosen: 'bg-amber-50 text-gray-900 ring-2 ring-inset ring-amber-500 hover:bg-amber-100 focus-visible:bg-amber-100 active:bg-amber-100 dark:bg-amber-500/10 dark:text-white dark:ring-amber-400 dark:hover:bg-amber-500/20 dark:focus-visible:bg-amber-500/20 dark:active:bg-amber-500/20',
  other: 'text-gray-700 hover:bg-indigo-50 hover:text-gray-900 focus-visible:ring-2 focus-visible:ring-indigo-500 active:bg-indigo-100 dark:text-gray-200 dark:hover:bg-indigo-950/40 dark:hover:text-white dark:active:bg-indigo-950/70',
};

/** One found verse; drawn again only when it becomes or stops being the one the reading stands at, or the one chosen. */
const FoundRow = memo(function FoundRow({ verse, here, chosen, locale, piecesOf, onGo }: {
  verse: FoundVerse; here: boolean; chosen: boolean; locale: AppLocale;
  piecesOf: FoundVerses['piecesOf']; onGo: (verse: FoundVerse) => void;
}) {
  return (
    <li>
      <button type="button" data-found-row={verse.key} {...(here ? { 'aria-current': 'location' as const } : {})} data-found-chosen={chosen ? '' : undefined} onClick={() => onGo(verse)}
        // Lit under the pointer as the trail's places are: a press is clearly going to this verse (the owner, 30.10).
        className={`group w-full rounded-xl px-2.5 py-2 text-left text-[13px] leading-snug transition focus:outline-none ${chosen ? ROW_LOOK.chosen : ROW_LOOK.other}`}>
        <span className={`mr-1 font-semibold text-gray-900 dark:text-white ${chosen ? '' : 'group-hover:text-indigo-700 dark:group-hover:text-indigo-300'}`}>{verseRef(verse.bookId, verse.chapter, verse.verse, locale)}</span>
        {piecesOf(verse.text).map((piece, index) => (piece.lit
          ? <span key={index} className={`font-semibold underline decoration-2 underline-offset-[3px] ${foundWordTone(piece.word ?? 0).line} ${piece.close ? 'decoration-dashed' : ''}`}>{piece.text}</span>
          : <span key={index}>{piece.text}</span>))}
      </button>
    </li>
  );
});
