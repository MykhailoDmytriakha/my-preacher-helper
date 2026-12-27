'use client';

import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react';

import FloatingTextScaleControls from '@/components/FloatingTextScaleControls';
import { useRevealShellHeader, useShellHeader, useShellHeaderPageMoved } from '@/components/navigation/shellHeader';
import { LeavingBar } from '@/components/ui/LeavingBar';
import { useGuestVisit } from '@/hooks/useGuestVisit';
import { useMediaQuery } from '@/hooks/useMediaQuery';
import { scrollPinnedPageBy } from '@/hooks/useScrollLock';
import { STICKY_PANEL_GAP_PX, useStickyOffsets } from '@/hooks/useStickyOffsets';
import { useWorkspacePanes } from '@/hooks/useWorkspacePanes';
import { useTextScaleValue } from '@/providers/TextScaleProvider';
import { resolveAppLocale } from '@/utils/appLocale';
import { getLocalizedAbbrev, getLocalizedBookName } from '@/utils/bibleBooks';
import { wayBackKind } from '@/utils/bibleLink';
import { BIBLES, type BibleId } from '@/utils/bibles';
import { referenceForSearchPlace, type BibleSearchPlace } from '@/utils/bibleSearch/place';
import { bookSlug, verseWords, type BookText } from '@/utils/bibleText';
import { actedVerses, linkOnScreen, type SeenVerses } from '@/utils/placeTrail';
import { revealBelow } from '@/utils/revealBelow';
import { TEXT_UNSELECTABLE_BY_TOUCH } from '@/utils/systemSelection';
import { BIBLE_READER_COLORS } from '@/utils/themeColors';
import { passageCopyText } from '@/utils/verseCopy';
import { chapterCount, placeIn } from '@/utils/versification';
import { useTranslation } from '@locales/useTranslation';

import { type AnalysisOpening } from './analysis/AnalysisEditor';
import { ReaderAnalysis } from './analysis/ReaderAnalysis';
import { BesideCloseButton } from './beside/BesideCloseButton';
import { insideBeside, onDividerHeld, openScreen } from './beside/frame';
import { BibleMinimap, MAP_WIDTH, visibleVerseRange } from './BibleMinimap';
import { BookPicker, ChapterPicker, ReadingPill, TranslationPicker, useSearchPicker } from './BiblePicker';
import { BibleSettingsLink } from './BibleSettingsLink';
import { bookSequence, booksOf } from './bookOrder';
import { ARRIVAL_ATTRIBUTE, BookRibbon, type RibbonCrossRefs } from './BookRibbon';
import { CrossReferenceSheet } from './CrossReferenceSheet';
import { currentEntryId, placeInBook, readEntryArrival, readEntryPlace, saveEntryArrival, saveEntryPlace, saveLastPlace } from './lastPlace';
import { MarkedElsewhereSheet } from './marks/MarkedElsewhereSheet';
import { useReaderMarks } from './marks/useReaderMarks';
import { MineSheet } from './MineSheet';
import { buildMinimapLayout } from './minimapLayout';
import { ParagraphLines } from './ParagraphLines';
import { PhoneReaderTools } from './PhoneReaderTools';
import { useReaderTrail, type TrailBack } from './PlaceTrail';
import { arriveOnTrail, changeTranslationOnTrail, headedOnTrail, headOnTrail, leaveOnTrail, openedForTranslation, ownTrailPlace, stepOnTrail } from './placeTrailStore';
import { ReaderCommentDialog, useCommentDoors, useCommentHoldsReader, useCommentLimit, useReaderCommenting, useWriteOnVerses } from './ReaderCommentDialog';
import { arrivalTarget, useChosenVerseInSight, usePreviewInSight, useRevealWritten } from './readerSight';
import { carriedOn, echoedPosition, GLIDE_MS, readingSurface, SCROLL_ECHO_MS } from './readingSurface';
import { foundKey, openedAlone } from './search/foundInBible';
import { useFoundInReader } from './search/useFoundInReader';
import { useBookCrossRefs } from './useBookCrossRefs';
import { useBookOpening, type BookOpeningStatus } from './useBookOpening';
import { useBookUsage } from './useBookUsage';
import { chapterAtLine, useChapterWindow } from './useChapterWindow';
import { useFollowAfterClose } from './useFollowAfterClose';
import { useOccasionDoor } from './useOccasionDoor';
import { useOtherTranslationsDoor } from './useOtherTranslationsDoor';
import { PassageGrips } from './verseCopy/PassageGrips';
import { useCopyNames, useVerseCopy } from './verseCopy/useVerseCopy';
import { VerseHoldSurface } from './verseCopy/VerseHoldSurface';
import { VerseMenu } from './verseCopy/VerseMenu';
import { passageKeys as scripturePassageKeys } from './verseSheetGeometry';
import { ScriptureLinksInWindow } from './VerseWindow';
import { PhoneWayBack, WayBack } from './WayBack';
import { canPickWords, useWordPick } from './wordPick/useWordPick';
import { WordPickBar } from './wordPick/WordPickBar';

import type { PassageDoings } from './verseCopy/passageDoings';
import type { AppLocale } from '@/utils/appLocale';
import type { CrossReference } from '@/utils/crossReferences';
import type { Passage } from '@/utils/scriptureReferenceNumbering';

type Place = { chapter: number; verse: number };

type BibleBookReaderProps = {
  bookId: string;
  /** The Bible read: its text, its numbering, its order of books. */
  bible: BibleId;
  initialPlace: Place | null;
  /** An explicit return to decide saved marks, rather than resume reading at a verse. */
  decideMarksOnArrival?: boolean;
  /** The Bible `initialPlace` is numbered in (a link's `tr`); the place is found in `bible`. */
  initialBible: BibleId;
  /** The last verse of the passage a link named (its `to`), numbered as `initialPlace`: lit on arrival. */
  passageEnd?: number | null;
  passageEndChapter?: number | null;
  /** The screen the link was tapped on (its `from`): the way back when no other book is. */
  cameFrom?: string | null;
  /**
   * Another book, at a place of `bible`: a new history entry; the way back is the trail of places, which
   * the reader adds the place left to. A passage's last verse (`toVerse`) is lit on arrival, as a link's is.
   */
  onOpenBook: (slug: string, place: BibleSearchPlace) => void;
  /** Another Bible: the page reads the same place in it. */
  onChangeBible: (bible: BibleId) => void;
};


/** How long the verse stays lit before it starts to fade (the owner, 2026-10-15: five seconds). */
const ARRIVAL_LIT_MS = 5000;
const ARRIVAL_FADE_MS = 3600;

/** The end of the book leads on in the translation's order: after Jude comes Romans in the Synodal. */
function BookEnd({ bookId, bible, locale, wide, onOpen }: { bookId: string; bible: BibleId; locale: AppLocale; wide: boolean; onOpen: (bookId: string) => void }) {
  const { t } = useTranslation();
  const order = bookSequence(booksOf(bible));
  const at = order.indexOf(bookId);
  const nextBook = at >= 0 ? order[at + 1] : undefined;
  const previousBook = at > 0 ? order[at - 1] : undefined;
  return (
    <footer className={`mt-8 flex gap-3 rounded-2xl border border-gray-200 bg-gray-50 p-4 sm:p-5 dark:border-gray-700 dark:bg-gray-950 ${wide ? 'flex-wrap items-center' : 'flex-col'}`}>
      <div className={`flex flex-col gap-0.5 ${wide ? 'mr-auto' : ''}`}>
        <span className="text-[13px] text-gray-500 dark:text-gray-400">{t('bible.endOfBook')}</span>
        <span className="text-lg font-bold text-gray-900 dark:text-white">{getLocalizedBookName(bookId, locale)}</span>
      </div>
      {previousBook ? (
        <button
          type="button"
          onClick={() => onOpen(previousBook)}
          className={`${wide ? '' : 'order-last'} min-h-11 rounded-xl border border-gray-300 px-4 text-[15px] font-medium text-indigo-700 transition hover:bg-indigo-50 dark:border-gray-600 dark:text-indigo-300 dark:hover:bg-indigo-950/40`}
        >
          {t('bible.previousBook', { book: getLocalizedBookName(previousBook, locale) })}
        </button>
      ) : null}
      {nextBook ? (
        <button
          type="button"
          onClick={() => onOpen(nextBook)}
          className="min-h-12 rounded-xl border border-indigo-500 bg-indigo-600 px-5 text-base font-bold text-white transition hover:bg-indigo-500"
        >
          {t('bible.nextBook', { book: getLocalizedBookName(nextBook, locale) })}
        </button>
      ) : null}
    </footer>
  );
}

/** The place as a reference names it, "16:21", on the chapter button; a book of one chapter has no button to open. */
function ChapterControl({ bookId, bible, locale, current, verse, text, wide, onOpen }: {
  bookId: string; bible: BibleId; locale: AppLocale; current: number; verse: number; text: BookText; wide: boolean; onOpen: (place: BibleSearchPlace) => void;
}) {
  const { t } = useTranslation();
  if (text.chapters.length === 1) {
    return (
      <span aria-label={t('bible.placeVerse', { chapter: t('bible.oneChapter'), verse })} className="shrink-0 px-2.5 text-[15px] font-semibold tabular-nums text-gray-500 dark:text-gray-400">
        {current}:{verse}
      </span>
    );
  }
  return <ChapterPicker bookId={bookId} bible={bible} current={current} verse={verse} text={text} locale={locale} wide={wide} onOpen={onOpen} />;
}

/**
 * The place's room in the book's line while the book opens: the search and the rest stay where they stand. Its place is not
 * said before the text is there — the book may open elsewhere than the link asks (`readEntryPlace`).
 */
function PlaceRoom({ bookId, bible, place }: { bookId: string; bible: BibleId; place: Place }) {
  const whole = chapterCount(bible, bookId) === 1;
  return (
    <span aria-hidden="true" className={`invisible inline-flex min-h-11 shrink-0 items-center gap-1.5 px-2.5 text-[15px] font-semibold tabular-nums ${whole ? '' : 'border'}`}>
      {place.chapter}:{place.verse}
      {whole ? null : <span className="w-4" />}
    </span>
  );
}

/** The minimap's frame, the same while its book opens. */
const MAP_FRAME = 'shrink-0 rounded-xl border border-gray-200 bg-white p-2 dark:border-gray-700 dark:bg-gray-900';

/** While the text is on its way, and when it could not be opened. */
function LoadNotice({ status, onRetry, onReadNow }: {
  status: BookOpeningStatus;
  onRetry: () => void;
  onReadNow: () => void;
}) {
  const { t } = useTranslation();
  if (status === 'waiting-for-offline') {
    return (
      <div className="flex flex-col items-center gap-2 py-10 text-center text-sm text-gray-500 dark:text-gray-400">
        <p role="status">{t('bible.preparingOfflineReload')}</p>
        <button type="button" className="min-h-11 rounded-xl border px-4 font-semibold text-indigo-600 dark:text-indigo-300" onClick={onReadNow}>
          {t('bible.readBeforeOfflineReady')}
        </button>
      </div>
    );
  }
  if (status === 'loading') {
    return <p role="status" className="py-10 text-center text-sm text-gray-500 dark:text-gray-400">{t('bible.loading')}</p>;
  }
  if (status !== 'error') return null;
  return (
    <div role="alert" className="flex flex-col items-center gap-3 rounded-2xl border border-gray-200 bg-white p-8 text-center dark:border-gray-700 dark:bg-gray-900">
      <p className="text-sm text-gray-700 dark:text-gray-200">{t('bible.loadError')}</p>
      <button
        type="button"
        onClick={onRetry}
        className="min-h-11 rounded-xl border border-indigo-200 bg-indigo-50 px-4 text-sm font-semibold text-indigo-700 dark:border-indigo-500/40 dark:bg-indigo-950/40 dark:text-indigo-300"
      >
        {t('bible.retry')}
      </button>
    </div>
  );
}

/**
 * The way back as a phone's header says it: «← 8:7» within this book, the place's own label elsewhere —
 * the book's name is already beside it (BUG-20261023-phone-bar-crowded: «← Рим 8:7» did not fit at 360 px).
 */
/** The way back leaves this reader: to a screen of the app, or to a link in another book. */
const leavesReader = (back: TrailBack | null, bookId: string) => back?.kind === 'screen' || (back?.kind === 'link' && back.book !== bookId);

function shortWayBack(returnTo: Place | null, back: TrailBack | null, bookId: string, label: string | null): string | null {
  if (returnTo) return `${returnTo.chapter}:${returnTo.verse}`;
  if (back?.kind === 'link' && back.book === bookId) return `${back.place.chapter}:${back.place.verse}`;
  return label;
}

/**
 * A phone's controls, lent to the app's header (`shellHeader.tsx`): the way back, the place, the trail, the search.
 * While the text loads, or did not load, the book's own picker stands for the place: another book and the search
 * stay at hand (Codex, 2026-10-26: a book that answered 503 left only «Повторить»).
 */
function PhoneHeader({ wayBack, onWayBack, trailButton, bookId, bible, currentChapter, currentVerse, text, locale, onOpen, searchTrigger }: {
  wayBack: string | null; onWayBack: () => void; trailButton: ReactNode;
  bookId: string; bible: BibleId; currentChapter: number; currentVerse: number; text: BookText | null; locale: AppLocale; onOpen: (bookId: string, place: Place, fromSearch?: { line: string; asWords: boolean }) => void;
  searchTrigger: ReactNode;
}) {
  return (
    <div className="flex min-w-0 items-center gap-1 whitespace-nowrap">
      {wayBack ? <PhoneWayBack label={wayBack} onClick={onWayBack} /> : null}
      {text
        ? <ReadingPill bookId={bookId} bible={bible} currentChapter={currentChapter} currentVerse={currentVerse} text={text} locale={locale} onOpen={onOpen} look="header" />
        : <BookPicker bookId={bookId} bible={bible} currentChapter={currentChapter} currentVerse={currentVerse} text={null} locale={locale} wide={false} onOpen={onOpen} />}
      {trailButton}
      {searchTrigger}
    </div>
  );
}

/**
 * Capture the verse before a selected size changes CSS. The chapter window invokes `restore` only
 * after recalibrating its boxes; canonical ribbon changes use that same owner. A pending chapter jump
 * wins over restoration. Every actual landing retargets a still-pending size anchor, so a later size
 * cannot take the person back from a chapter they deliberately opened.
 */
function useKeepPlaceOnPresentation(placeRef: { current: Place | null }, jumpTo: (place: Place) => void, jumping: () => boolean, ribbon: RibbonCrossRefs | undefined) {
  const selected = useTextScaleValue('selected');
  const applied = useTextScaleValue();
  const counts = ribbon?.counts;
  const mode = ribbon?.mode;
  const seenRef = useRef({ selected, applied, counts, mode });
  const choiceRef = useRef({ selected, applied });
  choiceRef.current = { selected, applied };
  const heldRef = useRef<Place | null>(null);
  const restore = useCallback(() => {
    const place = heldRef.current ?? placeRef.current;
    if (place) jumpTo(place);
  }, [jumpTo, placeRef]);
  const landed = useCallback((place: Place) => {
    const choice = choiceRef.current;
    heldRef.current = choice.selected !== choice.applied ? place : null;
  }, []);
  useLayoutEffect(() => {
    const previous = seenRef.current;
    if (selected !== previous.selected) {
      if (selected !== applied) heldRef.current ??= placeRef.current;
      else if (previous.applied === applied) heldRef.current = null;
    }
    if ((counts !== previous.counts || mode !== previous.mode) && !jumping()) restore();
    seenRef.current = { selected, applied, counts, mode };
  }, [applied, counts, jumping, mode, placeRef, restore, selected]);
  return { restore, landed };
}

/**
 * THE BOOK'S LINE, from 768 px: navigation and the tools remain at hand above the text's pane.
 * From 1072 px — the owner's iPad gives the page 1200, and 1097 in a window of its own — everything stands on one line (the owner, 2026-12-18: «выбор книги,
 * глава, стих, поиск, маркер, карандаш, резинка и выбор перевода — всё в одну строку»): the colours open in the line before the
 * tool in hand, as they always have, and the search folds to its magnifier while they are out to give them room
 * (`useSearchPicker` `folded`; variant 6 on the canvas, the owner: «работает как и раньше, только кнопка поиск уменьшается»). The
 * widest line — a way back, the trail, «1 Фессалоникийцам», its place, the folded search, the pencil's six colours, the tools,
 * the translation — measures about 1 000 px, and the page's margins take 64; what is wider still leaves the way back its arrow
 * alone (`WayBack.tsx`), then wraps the book's name between its words; the row stays one. The threshold is 67 rem, 1072 px at the usual 16 px: a larger system font raises
 * it with the words it widens (Codex review, 18.12); an arbitrary media query, as Tailwind drops `min-[…rem]` beside the px screens.
 * NARROWER IT IS STILL ONE ROW (the owner, 2026-12-26, on the Bible beside a sermon: «либо они помещаются наверх, либо вниз
 * уходят, как на мобильном»): the search is its magnifier alone and the colours hang under the tools, over the text
 * (`MarkToolbar` `hanging`), so taking a tool moves nothing. Under 48 rem — a narrow Bible beside a page — the tools leave
 * the line for the phone's capsule at the bottom (`PhoneReaderTools`). Each step rests on the reader's own width alone, so
 * nothing changes places while reading. Under 42 rem — a system font enlarged about twice — it may wrap: every control stays
 * in reach. A phone lends its controls to the app's header (`PhoneHeader`).
 */
function BookLine({ lineRef, wayBack, onWayBack, trailButton, tools, translationClass, bookId, bible, currentChapter, currentVerse, text, opening, locale, onOpen, onChangeBible, searchTrigger }: {
  lineRef: (element: HTMLElement | null) => void; wayBack: string | null; onWayBack: () => void; trailButton: ReactNode; tools: ReactNode; translationClass: string;
  bookId: string; bible: BibleId; currentChapter: number; currentVerse: number; text: BookText | null; locale: AppLocale;
  /** The place the book is opening at, while its text is on its way. */
  opening: Place | null;
  onOpen: (bookId: string, place: Place, fromSearch?: { line: string; asWords: boolean }) => void; onChangeBible: (bible: BibleId) => void;
  searchTrigger: ReactNode;
}) {
  return (
    <header ref={lineRef} className="relative z-30 mb-3 flex shrink-0 flex-wrap items-center gap-x-1 data-[tight]:gap-x-0 [&[data-tight]>button:first-child]:mr-1 [&[data-tight]>button:first-child+button]:mr-2 [@media(min-width:42rem)]:flex-nowrap bg-white/90 py-1.5 backdrop-blur-md dark:bg-gray-900/90">
      {wayBack ? <WayBack label={wayBack} onClick={onWayBack} /> : null}
      {trailButton}
      <BookPicker bookId={bookId} bible={bible} currentChapter={currentChapter} currentVerse={currentVerse} text={text} locale={locale} wide onOpen={onOpen} />
      {text ? <ChapterControl bookId={bookId} bible={bible} locale={locale} current={currentChapter} verse={currentVerse} text={text} wide onOpen={(place) => onOpen(bookId, place)} /> : null}
      {opening ? <PlaceRoom bookId={bookId} bible={bible} place={opening} /> : null}
      {searchTrigger}
      <div className="flex shrink-0 grow items-center gap-1">
        {tools}
        <span className={`flex min-w-11 ${translationClass}`}>
          <TranslationPicker bible={bible} wide onPick={onChangeBible} />
        </span>
      </div>
      <BesideCloseButton />
      {/* The gap under the stuck line shows a strip of the verse above the one read: it fades out
          instead of being cut by a hard edge. */}
      <span aria-hidden="true" className="pointer-events-none absolute inset-x-0 top-full h-4 bg-gradient-to-b from-white/90 to-transparent dark:from-gray-900/90" />
    </header>
  );
}

/** How long the line saying "going to another screen" waits for that screen before it gives up. */
const LEAVING_GIVES_UP_MS = 10_000;

/**
 * FOLLOWING A CROSS REFERENCE. Within the book: a jump to the passage, lit, which comes to the trail of
 * places — the way back to the verse it was opened from is the trail's link left of it. Within the same
 * chapter the trail has no new link (a place is a chapter): the verse it was opened from is kept as the
 * way back (`keepWayBack`). Into another book: `openElsewhere`, a new history entry like any other book.
 */
function useCrossReferenceTravel({ bookId, jumpTo, light, openElsewhere, arrive, keepWayBack }: {
  bookId: string;
  jumpTo: (place: Place, then?: () => void) => void;
  light: (reference: CrossReference) => void;
  openElsewhere: (reference: CrossReference) => void;
  arrive: (place: Place) => void;
  keepWayBack: (origin: Place) => void;
}) {
  return useCallback((reference: CrossReference, origin: Place) => {
    if (reference.book !== bookId) {
      openElsewhere(reference);
      return;
    }
    const target = { chapter: reference.chapter, verse: reference.fromVerse };
    arrive(target);
    if (reference.chapter === origin.chapter) keepWayBack(origin);
    jumpTo(target, () => light(reference));
  }, [arrive, bookId, jumpTo, keepWayBack, light, openElsewhere]);
}

/**
 * The room the page needs under the book for its last verse to stand at the reading top, and no
 * more. A pixel over: measured in fractions of a pixel, the last verse stopped a hair short of the
 * top and the verse above it stayed the place.
 */
export function roomBelow(lastVerseTop: number, readingTop: number, viewportHeight: number, pageHeight: number): number {
  return Math.max(0, Math.ceil(lastVerseTop - readingTop + viewportHeight - pageHeight) + 1);
}

/**
 * The reader's frame: on a computer the page stands still, the book's line stands above the text,
 * and the text scrolls in its own pane beside the minimap — focusable, so the keys scroll it as they
 * scrolled the page (`readingSurface.ts`); on a phone the page scrolls and leaves room for its tools.
 */
function readerFrame(wide: boolean) {
  return wide
    ? { root: 'flex min-h-0 flex-1 flex-col', row: 'min-h-0 flex-1', pane: 'min-h-0 min-w-0 flex-1 self-stretch overflow-y-auto overscroll-contain', paneTabIndex: 0, card: 'rounded-2xl border border-gray-200 px-3 py-5 sm:px-6 dark:border-gray-700' }
    // A phone's text has no card: the page's own 16 px sides are its margins.
    : { root: 'pb-24', row: '', pane: 'min-w-0 flex-1', paneTabIndex: undefined, card: '' };
}

/**
 * A ribbon's way into a verse's window (its links, its badges, its signs of marks elsewhere) that also puts the
 * verse on the trail: opening a verse's window is an act on it (the owner, 2026-10-27).
 */
function useActedOpen<T extends { onOpen: (chapter: number, verse: never) => void }>(
  ribbon: T | undefined, acted: (chapter: number, verse: number) => void
): T | undefined {
  return useMemo(() => {
    if (!ribbon) return undefined;
    const open = ribbon.onOpen as (chapter: number, verse: number | null, ...rest: unknown[]) => void;
    // A whole chapter's window (the badges of what names a chapter, `verse` null) is no verse's. What else the opening
    // carries — an analysis badge's passage — goes on with it.
    const onOpen = (chapter: number, verse: number | null, ...rest: unknown[]) => {
      if (verse !== null) acted(chapter, verse);
      open(chapter, verse, ...rest);
    };
    return { ...ribbon, onOpen } as T;
  }, [acted, ribbon]);
}

export function BibleBookReader({ bookId, bible, initialPlace, initialBible, decideMarksOnArrival = false, passageEnd = null, passageEndChapter = null, cameFrom = null, onOpenBook, onChangeBible }: BibleBookReaderProps) {
  const { t, language: interfaceLanguage } = useTranslation();
  const router = useRouter();
  // Without an account the text is read, searched and copied; what is written, or asked of a model, has no door here.
  const guest = useGuestVisit();
  const locale = resolveAppLocale(interfaceLanguage);
  // Beside a page the minimap stands from 680 px, as in the layout the owner accepted (2026-12-26): half of a 1440 px window has it.
  const wide = useMediaQuery(insideBeside() ? '(min-width: 680px)' : '(min-width: 768px)', false);
  // Where the marker, the pencil and the eraser stand, by the reader's own width (`BookLine`).
  const roomyLine = useMediaQuery('(min-width: 67rem)', false);
  const toolsFitLine = useMediaQuery('(min-width: 48rem)', false);
  const toolsInLine = wide && toolsFitLine;
  const [attempt, setAttempt] = useState(0);
  const [currentChapter, setCurrentChapter] = useState(1);
  const [currentVerse, setCurrentVerse] = useState(1);
  /** The place last arrived at — the book opened at it, or a move to it — never a place reached by reading. */
  const [arrival, setArrival] = useState<Place | null>(null);
  const textRef = useRef<HTMLElement | null>(null);
  const entryRef = useRef<string | null>(null);
  const placeRef = useRef<Place | null>(null);
  const marksDecisionRef = useRef<HTMLDivElement | null>(null);
  const revealedDecisionRef = useRef(false);

  useEffect(() => {
    entryRef.current = currentEntryId();
  }, []);

  // WHAT THE TEXT SCROLLS IN: on a phone the page; on a screen with the minimap its own pane beside
  // it, so a finger on the minimap is the minimap's even while the text still glides (`readingSurface.ts`).
  // The pane is drawn before the text comes: the first jump and the room under the book use it.
  const [pane, setPane] = useState<HTMLElement | null>(null);
  // The page's own moves are told to a phone's header, which folds for the person reading only.
  const pageMoved = useShellHeaderPageMoved();
  const surface = useMemo(() => readingSurface(wide ? pane : null, pageMoved), [pageMoved, pane, wide]);
  const surfaceRef = useRef(surface);
  surfaceRef.current = surface;

  // THE TOP OF THE READING AREA, measured from the top of what the text scrolls in: on a phone under
  // the app's nav, in the pane at its top. "The verse I am at" is read from here and a verse jumped to
  // is put here — one number for both: with the jump lower than the reading, the verse above showed a
  // strip and counted as the place, so every Back landed a verse higher.
  const { setHeaderRef, navHeight } = useStickyOffsets();
  const readingInset = (wide ? 0 : navHeight) + STICKY_PANEL_GAP_PX;
  const readingInsetRef = useRef(readingInset);
  readingInsetRef.current = readingInset;


  const isPsalms = bookId === 'Psalms';
  const chapterWord = useCallback(
    (chapter: number) => t(isPsalms ? 'bible.psalm' : 'bible.chapter', { number: chapter }),
    [isPsalms, t]
  );
  const abbrev = getLocalizedAbbrev(bookId, locale);
  const placeLabel = useCallback(({ chapter, verse }: Place) => `${abbrev} ${chapter}:${verse}`, [abbrev]);
  const readingLabel = useCallback((place: Place) => t('bible.minimapReading', { place: placeLabel(place) }), [placeLabel, t]);

  const { text, status: openingStatus, readNow } = useBookOpening(bookId, bible, attempt);
  // While the text is on its way the minimap and the place keep their room: opened from the found verses beside the text,
  // each book moved everything there and back (the owner, 2026-12-19: «когда клацаешь, всё прыгает туда-сюда»).
  const opening = openingStatus === 'loading' || openingStatus === 'waiting-for-offline' ? initialPlace ?? { chapter: 1, verse: 1 } : null;
  // Cross references: the chips with the verses and the window of one verse's links.
  const crossRefs = useBookCrossRefs(bookId, bible, text, 'reader');
  const closeCrossRefs = crossRefs.close;
  // A comment's window (case 2026-10-12-block-diagram, 3.2): one already written, or a new one on a verse or a chapter.
  // A comment's window and its doors (case 2026-10-12-block-diagram, 3.2), kept beside the window itself.
  const { commenting, setCommenting, edit: editComment, close: closeComment } = useReaderCommenting(bookId, bible);
  // A passage's analysis over the reader (case 2026-10-12-block-diagram, 3.4): one just chosen, or one already made.
  const [analysing, setAnalysing] = useState<AnalysisOpening | null>(null);
  // The person's own material on the verses it names: badges with the text, dots on the minimap, a list.
  const mine = useBookUsage(bookId, bible, locale, Boolean(text), editComment);
  const { commentOn, commentPassage, commentsReady } = mine;
  // The paragraphs' rule while a comment's verses are chosen (phase 9): kept by the verse choice below.
  const limitComment = useCommentLimit({ text, laid: mine.commentLaid, bodyOf: mine.commentBody, commenting });
  const layout = useMemo(() => (text ? buildMinimapLayout(text.chapters) : null), [text]);

  // A BIG BOOK IS DRAWN AROUND THE PLACE READ (`useChapterWindow`): the chapters near it are in the
  // page, the others stand as boxes of their height. A new width or text size brings the person back to
  // the verse read, as the boxes are measured anew.
  const keepPlaceRef = useRef<() => void>(() => undefined);
  const landedPlaceRef = useRef<(place: Place) => void>(() => undefined);
  const notePlaceRef = useRef<() => void>(() => undefined);
  const holdBroughtRef = useRef<(moved: number) => boolean>(() => false);
  const chapterWindow = useChapterWindow({
    text,
    textRef,
    surfaceRef,
    readingLine: () => surfaceRef.current.edge() + readingInsetRef.current,
    onReflow: () => keepPlaceRef.current(),
    onDrawn: (moved) => {
      if (!holdBroughtRef.current(moved)) notePlaceRef.current();
    },
  });
  const showChapter = chapterWindow.show;
  const followChapter = chapterWindow.follow;
  const jumping = chapterWindow.jumping;
  const canReadPosition = chapterWindow.canReadPosition;
  const drawnSpan = chapterWindow.boxes?.span;
  const drawnRef = useRef(drawnSpan);
  drawnRef.current = drawnSpan;

  // An act on verses — a mark, a copy, a send, their links or badges opened, a verse's menu — puts each on the
  // trail: one link a run of verses, in the order they were chosen (the owner, 2026-10-27). The way back then goes
  // along the trail from it, not to a verse a link was opened from before (Codex review, 2026-10-27).
  const [returnTo, setReturnTo] = useState<Place | null>(null);
  const actOn = useCallback((verses: readonly Place[]) => {
    const length = (chapter: number) => text?.chapters[chapter - 1]?.length;
    const acted = actedVerses(verses, length);
    if (acted.length) setReturnTo(null);
    for (const at of acted) arriveOnTrail({ book: bookId, chapter: at.chapter, verse: at.verse, bible });
  }, [bible, bookId, text]);
  const actOnVerse = useCallback((chapter: number, verse: number) => actOn([{ chapter, verse }]), [actOn]);
  const ribbonCrossRefs = useActedOpen(crossRefs.ribbon, actOnVerse);
  const ribbonMine = useActedOpen(mine.ribbon, actOnVerse);

  // MARKS IN THE TEXT: the tools, the legend and the text's manner while a tool is in hand (`marks/`).
  // WORDS OF A VERSE TAKEN FOR A SEARCH (`wordPick/`): while they are, a press takes a word and nothing else — no mark, no hold.
  const wordPick = useWordPick({ textRef, text, bible, bookId, drawn: drawnSpan });
  const marks = useReaderMarks({ textRef, text, ready: Boolean(text && layout), bible, bookId, drawn: drawnSpan, onMarked: actOnVerse, paused: wordPick.picking });
  const ribbonSigns = useActedOpen(marks.signs, actOnVerse);
  // TAKING VERSES OUT: a verse held starts the choice, more are pressed or held into it, and the bar says what to do with
  // them (`verseCopy/`; case 2026-11-06-comment-paragraph); the mouse's right button still opens a verse's menu.
  const verseCopy = useVerseCopy({ textRef, text, bible, bookId, drawn: drawnSpan, crossRefs: ribbonCrossRefs, enabled: !marks.toolInHand && !wordPick.picking, onActed: actOn, limitComment });
  // A tool taken in hand paints: the words let go.
  const closeWordPick = wordPick.close;
  useEffect(() => { if (marks.toolInHand) closeWordPick(); }, [closeWordPick, marks.toolInHand]);
  // Another book or Bible is a new reader: an open comment's window comes back first and asks (`useCommentHoldsReader`).
  const commentHolds = useCommentHoldsReader(commenting, verseCopy.clear);
  // A verse's «Абзац» with none starting there chooses its verses from it first, under the paragraphs' rule; its bar's
  // «Написать абзац» opens the window (the owner, 2026-11-12). A hold still starts the choice of verses (06.11).
  const startPassage = verseCopy.startPassage;
  const chooseParagraph = useCallback((chapter: number, verse: number, returnToVerse?: boolean) => {
    startPassage({ chapter, verse }, { purpose: 'comment', asParagraph: true, returnToVerse });
  }, [startPassage]);
  const writeOnVerses = useWriteOnVerses({ setCommenting, bookId, bible, laid: mine.commentLaid, bodyOf: mine.commentBody, clear: verseCopy.clear });
  // What verses in a row may become — the doors of the menu of a verse and of the verses chosen.
  const occasion = useOccasionDoor({ bookId, bible, locale, onAdded: verseCopy.clear });
  const translations = useOtherTranslationsDoor({ bookId, bible, locale, text });
  const clearChoice = verseCopy.clear;
  const passageDoings = useMemo<PassageDoings | undefined>(() => (guest ? undefined : {
    onWrite: writeOnVerses,
    onAnalyse: (passage) => { clearChoice(); setAnalysing({ kind: 'new', passage }); },
    onToOccasion: occasion.open,
  }), [clearChoice, guest, occasion.open, writeOnVerses]);
  // The verse just chosen never hides under the bar of the verses chosen, and a comment just written stands in sight
  // (`readerSight.ts`, visual pass 2026-11-07).
  useChosenVerseInSight({ picked: verseCopy.picked, textRef, surfaceRef, readingInsetRef });
  usePreviewInSight({ previewed: verseCopy.previewed, textRef, surfaceRef, readingInsetRef });
  const revealWritten = useRevealWritten({ textRef, surfaceRef, readingInsetRef });
  const commentDoors = useCommentDoors({ ready: commentsReady, commentOn, commentPassage, setCommenting, bookId, bible, chooseParagraph });
  // The links' chips and the signs of marks shape a chapter's height: those measured before are doubted.
  const doubtHeights = chapterWindow.doubt;
  useEffect(() => {
    doubtHeights();
  }, [crossRefs.ribbon, doubtHeights, marks.signs, mine.ribbon]);

  // ROOM UNDER THE BOOK: the text scrolls on until the last verse stands at the reading top, and no
  // further — so a verse near the end (Rom 16:21) comes to the top like any other (the owner, 2026-10-15).
  // The room is the text card's bottom margin, inside what scrolls: on a phone a block below the card
  // would do as well, but in the pane only what is in it scrolls.
  const fitRoom = useCallback(() => {
    const article = textRef.current;
    const rows = article?.querySelectorAll<HTMLElement>('[data-verse]');
    const last = rows?.[rows.length - 1];
    if (!article || !last) return;
    const surface = surfaceRef.current;
    // The book's end is a box (a big book read far from it): a screen of room is enough until its
    // chapters are drawn, and then the room is measured.
    if (article.querySelector('section[data-chapter]:last-of-type')?.hasAttribute('data-box')) {
      article.style.marginBottom = `${Math.max(parseFloat(article.style.marginBottom) || 0, surface.height())}px`;
      return;
    }
    // The text's own height, without the room: a text shorter than what shows it measures as that
    // (`scrollHeight` never goes below it), so it is measured with a room of a screen at least, and
    // that room taken off. Never less than the room there is, so a book read at its end does not
    // shrink under the reader and lose the place. Both writes land before the next paint.
    const probe = Math.max(parseFloat(article.style.marginBottom) || 0, surface.height());
    article.style.marginBottom = `${probe}px`;
    const pageHeight = surface.contentHeight() - probe;
    const lastTop = last.getBoundingClientRect().top - surface.edge() + surface.top();
    article.style.marginBottom = `${roomBelow(lastTop, readingInsetRef.current, surface.height(), pageHeight)}px`;
  }, []);

  // A chapter opens at its heading, so "Chapter 12" shows above its first verse; any other verse
  // at the verse itself, or at the headings of the paragraphs it starts (`arrivalTarget`). A verse the
  // chapter does not have opens the chapter.
  // The verse jumped to is the place until the page moves from where the jump left it: a verse near
  // the end of a book cannot reach the top, and the verse that does is not where the person is.
  // A chapter of a big book not drawn yet is drawn first; `then` runs once the jump is made.
  // `earlier` — where this reader put the page before, and where it stood then; `at` — when it put it here; `input` — the person
  // touched, scrolled a wheel, pressed or typed while the verse held: a report of an earlier position is the browser's echo
  // only for a moment and without it (`echoedPosition`).
  // `glidesUntil` — the text was thrown by a finger a moment before the jump, or still glided from it (`carriedOn`); `thrownRef`
  // — when a finger, or its glide, last moved the text.
  const broughtRef = useRef<{ place: Place; scrollY: number; earlier: number[]; input: boolean; at: number; glidesUntil: number } | null>(null);
  const thrownRef = useRef(-Infinity);
  // A phone's header folded while reading opens on a jump: the way back is what the person needs then.
  const revealHeader = useRevealShellHeader();
  const jumpTo = useCallback(({ chapter, verse }: Place, then?: () => void, again = false) => {
    revealHeader();
    showChapter({ chapter }, () => {
      const root = textRef.current;
      const row = verse > 1 ? root?.querySelector<HTMLElement>(`[data-verse="${chapter}:${verse}"]`) : null;
      const surface = surfaceRef.current;
      // A verse that starts paragraphs is come to at their headings, the verse under them (`arrivalTarget`).
      const target = row ? arrivalTarget(row, surface.height() - readingInsetRef.current) : root?.querySelector<HTMLElement>(`[data-chapter="${chapter}"]`);
      if (!target) return;
      // The room first: without it a verse near the end of the book cannot come to the top.
      fitRoom();
      const was = surface.top();
      const before = broughtRef.current;
      const now = performance.now();
      const glidesUntil = again ? before?.glidesUntil ?? 0 : now - thrownRef.current < SCROLL_ECHO_MS ? now + GLIDE_MS : 0;
      const place = { chapter, verse: row ? verse : 1 };
      const movedPinnedPage = surfaceRef.current.target === window
        && scrollPinnedPageBy(target.getBoundingClientRect().top - readingInsetRef.current);
      if (!movedPinnedPage) target.scrollIntoView({ block: 'start' });
      if (!movedPinnedPage && surface.target === window && surface.top() !== was) pageMoved();
      // The verse held, jumped to again by the reader as the text grows (`holdAgain`), keeps what the person already did: a
      // finger put down before the regrowth, then moved back, was taken for an echo. A jump of the person's own starts afresh,
      // to the same verse too (Codex review of the echo fix, rounds 1–2).
      broughtRef.current = {
        place, scrollY: surfaceRef.current.top(), at: performance.now(), glidesUntil,
        earlier: [...(before ? [...before.earlier, before.scrollY] : []), was].slice(-6), input: again && Boolean(before?.input),
      };
      // Publish the place with its geometry; a native scroll event may arrive after the next paint.
      placeRef.current = place;
      landedPlaceRef.current(place);
      setCurrentChapter(place.chapter);
      setCurrentVerse(place.verse);
      // While the verse holds, the reader keeps it (jumped to again as the text grows); the browser's own
      // scroll to keep what shows would be taken for the person's and let the verse go early.
      surfaceRef.current.anchoring(false);
      then?.();
    });
  }, [fitRoom, pageMoved, revealHeader, showChapter]);
  // The reader's own jump again to the verse it holds — the text grew, chapters were drawn, the size or the surface changed.
  // A jump of the person's that waits for its chapters goes first: the verse held is the one they are leaving.
  const holdAgain = useCallback((place: Place) => {
    if (!jumping()) jumpTo(place, undefined, true);
  }, [jumpTo, jumping]);

  // The chapters drawn around the place changed, and the window moved the page by `moved` to keep what
  // stood on the line (`useChapterWindow`). While the verse a jump came to holds and the page stood where
  // the jump left it before that move, the move is the window's, not the person's: the verse is jumped to
  // again. The window's correction can miss it, and taken for a scroll it let the place go
  // (BUG-20261016-bible-deeplink-lands-early-verse: a link to Synodal Ps 22:1 read in the King James stood
  // at 23:1, then at 22:27). A scroll of the person's whose event has not come yet leaves the page
  // elsewhere than the jump left it, and is not undone.
  useEffect(() => {
    holdBroughtRef.current = (moved) => {
      const brought = broughtRef.current;
      if (!brought || leavingRef.current || Math.abs(moved) < 1) return false;
      if (Math.abs(surfaceRef.current.top() - moved - brought.scrollY) >= 1) return false;
      holdAgain(brought.place);
      return true;
    };
  }, [holdAgain]);

  // THE VERSE A JUMP CAME TO STAYS AT THE TOP until the person scrolls: what arrives after the jump —
  // the links' chips on every verse above it, a late font, the book's line wrapping — grows the page
  // above it, and Safari before 27 does not keep the verse in place (no scroll anchoring). A link opened
  // on a phone landed hundreds to thousands of pixels above its verse (2026-10-16, measured, the old
  // ribbon too). The page and the text are watched; while the jump's place holds, it is jumped to again.
  const readerRef = useRef<HTMLDivElement | null>(null);
  useWorkspacePanes(readerRef, 'reader', wide);
  useEffect(() => {
    if (!text || typeof ResizeObserver === 'undefined') return undefined;
    const observer = new ResizeObserver(() => {
      const brought = broughtRef.current;
      if (brought && !leavingRef.current) holdAgain(brought.place);
    });
    if (readerRef.current) observer.observe(readerRef.current);
    if (textRef.current) observer.observe(textRef.current);
    // A notice above the phone reader moves its landing without resizing either watched element.
    if (surface.target === window) {
      observer.observe(document.documentElement);
      observer.observe(document.body);
    }
    return () => observer.disconnect();
  }, [holdAgain, surface, text]);

  // THE VERSE A LINK CAME TO: lit at once, then fading back on its own — near the end of a book it
  // cannot be told by where it stands. The light belongs to the arrival, not to the text it was put
  // on, and lasts its own time: the passage drawn again within it — in another Bible, as on a new
  // device, where the interface's language, and the Bible with it, arrives a moment after the first
  // text; or by Back or a reload in those seconds — is lit for the time left (the arrival is kept
  // with the history entry: `saveEntryArrival`). After it, Back and a reload bring the place unlit.
  // The light is kept by the verses (`"chapter:verse"`), not by their elements: a chapter of a big book
  // that leaves the page and comes back within the light's time is lit as it was.
  const arrivalTimersRef = useRef<number[]>([]);
  const arrivalRef = useRef<{ keys: string[]; fadeAt: number } | null>(null);
  const paintArrival = useCallback(() => {
    const root = textRef.current;
    const lit = arrivalRef.current;
    const now = Date.now();
    const active = lit && now < lit.fadeAt + ARRIVAL_FADE_MS ? lit : null;
    // A new passage takes the light from the one before.
    root?.querySelectorAll<HTMLElement>(`[${ARRIVAL_ATTRIBUTE}]`).forEach((row) => {
      if (active?.keys.includes(row.dataset.verse ?? '')) return;
      row.removeAttribute(ARRIVAL_ATTRIBUTE);
      row.style.removeProperty('--arrival-fade-delay');
      row.style.removeProperty('--arrival-fade-duration');
    });
    if (!active) return;
    const phase = now < active.fadeAt ? 'on' : 'off';
    for (const key of active.keys) {
      const row = root?.querySelector<HTMLElement>(`[data-verse="${key}"]`);
      if (!row || row.getAttribute(ARRIVAL_ATTRIBUTE) === phase) continue;
      // A replacement row joins the original fade; an existing animation keeps its own clock.
      row.style.setProperty('--arrival-fade-delay', `${Math.min(0, active.fadeAt - now)}ms`);
      row.style.setProperty('--arrival-fade-duration', `${ARRIVAL_FADE_MS}ms`);
      row.setAttribute(ARRIVAL_ATTRIBUTE, phase);
    }
  }, []);
  const lightArrival = useCallback((keys: string[], fadeAt: number) => {
    arrivalTimersRef.current.forEach((timer) => window.clearTimeout(timer));
    arrivalTimersRef.current = [];
    arrivalRef.current = { keys, fadeAt };
    paintArrival();
    // A timeout can reach its boundary before Date.now() ticks; it is a wake-up, not the clock.
    const at = (deadline: number, apply: () => void) => {
      const wake = () => {
        const left = deadline - Date.now();
        if (left > 0) arrivalTimersRef.current.push(window.setTimeout(wake, left));
        else apply();
      };
      arrivalTimersRef.current.push(window.setTimeout(wake, Math.max(0, deadline - Date.now())));
    };
    at(fadeAt, paintArrival);
    at(fadeAt + ARRIVAL_FADE_MS, () => {
      arrivalRef.current = null;
      paintArrival();
    });
  }, [paintArrival]);
  useEffect(() => () => arrivalTimersRef.current.forEach((timer) => window.clearTimeout(timer)), []);
  useLayoutEffect(() => {
    paintArrival();
  }, [drawnSpan, paintArrival]);

  // A place of this book asked for while its text was on its way: a second verse pressed before the first one opened.
  const openPlaceRef = useRef<(book: string, place: BibleSearchPlace) => void>(() => undefined);
  const nextMoveRef = useRef<(() => void) | null>(null);

  // Where to open: where this history entry was read (Back, Forward, a reload, another Bible chosen),
  // else the verse the link asked for — or its chapter, when the chapter has no such verse — else the
  // start of the book. A place read in another Bible is found in this one (`utils/versification`).
  const startChapter = initialPlace?.chapter;
  const startVerse = initialPlace?.verse;
  // Before the first paint of the text: the book shows at its place and the chapter button names it
  // at once — painted first, a long book (the Psalter) showed its start and "Psalm 1" for a second.
  useLayoutEffect(() => {
    if (!text || decideMarksOnArrival) return;
    const here = (place: Place | null, of: BibleId): Place | null => {
      if (!place || of === bible) return place;
      const found = placeIn(bible, of, { book: bookId, ...place });
      return found ? { chapter: found.chapter, verse: found.verse } : null;
    };
    const asked = here(startChapter && startVerse ? { chapter: startChapter, verse: startVerse } : null, initialBible);
    const entry = entryRef.current ? readEntryPlace(entryRef.current) : null;
    const entryPlace = entry ? here(entry, entry.bible) : null;
    const linked = placeInBook(text.chapters, entryPlace) ? null : placeInBook(text.chapters, asked);
    const target = placeInBook(text.chapters, entryPlace)
      ?? linked
      ?? placeInBook(text.chapters, asked ? { chapter: asked.chapter, verse: 1 } : null);
    // A link numbered in another Bible is this entry's place as the link named it, until the person
    // moves — as a place read in another Bible is.
    if (linked && initialBible !== bible && startChapter && startVerse && entryRef.current) {
      saveEntryPlace(entryRef.current, { chapter: startChapter, verse: startVerse, bible: initialBible });
    }
    setCurrentChapter(target?.chapter ?? 1);
    setCurrentVerse(target?.verse ?? 1);
    setArrival(target ?? { chapter: 1, verse: 1 });
    // The book opened at its place comes to the trail of places: a link from another book, a book chosen,
    // Back or Forward, a reload — the last ones land on a recent link and only light it.
    // Opened from a screen of the app (a note's reference): the link keeps it, and the way back from it goes there.
    // The same place in another translation is no arrival: the trail stays as it was.
    if (!openedForTranslation(bookId)) {
      arriveOnTrail({ book: bookId, ...(target ?? { chapter: 1, verse: 1 }), bible, ...(cameFrom ? { screen: cameFrom } : {}) });
    }
    // The passage the link named, each verse found in this Bible: "Rom 12:1-2" lights both — once its
    // chapter is in the page.
    const link = `${bookId} ${initialBible} ${startChapter}:${startVerse}-${passageEndChapter ? `${passageEndChapter}:` : ''}${passageEnd}`;
    if (linked && passageEnd) saveEntryArrival({ link, litUntil: Date.now() + ARRIVAL_LIT_MS });
    const arrival = passageEnd ? readEntryArrival() : null;
    const litMs = arrival?.link === link ? arrival.litUntil - Date.now() : 0;
    const lightPassage = () => {
      if (!(arrival?.link === link && litMs > -ARRIVAL_FADE_MS && passageEnd && startChapter && startVerse)) return;
      const keys = scripturePassageKeys({ bible: initialBible, book: bookId, chapter: startChapter, fromVerse: startVerse,
        ...(passageEndChapter ? { endChapter: passageEndChapter } : {}), toVerse: passageEnd }, bible);
      lightArrival(keys, arrival.litUntil);
    };
    if (target) {
      jumpTo(target, lightPassage);
    } else {
      fitRoom();
      surfaceRef.current.scrollTo(0);
      lightPassage();
    }
  }, [bible, bookId, cameFrom, decideMarksOnArrival, fitRoom, initialBible, jumpTo, lightArrival, passageEnd, passageEndChapter, startChapter, startVerse, text]);

  // After the book has opened at its place, or at a recovery's question: what the person pressed meanwhile is the latest wish.
  useLayoutEffect(() => {
    if (!text) return;
    const nextMove = nextMoveRef.current;
    nextMoveRef.current = null;
    nextMove?.();
  }, [text]);

  // A recovery arrival is for the question above the text. Ordinary verse restoration must not
  // cover it with the sticky nav. Once exposed, passive renders leave later reading alone.
  useLayoutEffect(() => {
    if (!decideMarksOnArrival) { revealedDecisionRef.current = false; return; }
    if (revealedDecisionRef.current || !text || !marks.pendingDecision || navHeight <= 0 || !marksDecisionRef.current) return;
    revealBelow(marksDecisionRef.current, navHeight + STICKY_PANEL_GAP_PX);
    revealedDecisionRef.current = true;
  }, [decideMarksOnArrival, marks.pendingDecision, navHeight, text]);

  // The room follows the page: a resized window, a font that came late, the line growing on a phone.
  useEffect(() => {
    if (!text) return undefined;
    fitRoom();
    const article = textRef.current;
    const observer = typeof ResizeObserver === 'undefined' || !article ? null : new ResizeObserver(() => fitRoom());
    if (article) observer?.observe(article);
    // Read to the very end, the last verse stands at the top. A taller window clamps the page before
    // the room catches up, and the verse slid down by the growth: the end is kept as the end.
    let atEnd = false;
    const onScroll = () => {
      atEnd = surface.top() >= surface.contentHeight() - surface.height() - 1;
    };
    const onResize = () => {
      const keepEnd = atEnd;
      fitRoom();
      if (keepEnd) surface.scrollTo(surface.contentHeight() - surface.height());
    };
    surface.target.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('resize', onResize);
    return () => {
      observer?.disconnect();
      surface.target.removeEventListener('scroll', onScroll);
      window.removeEventListener('resize', onResize);
    };
  }, [fitRoom, readingInset, surface, text]);

  // The text moved to another surface (a window made narrow or wide): the room is measured in it again
  // and the person kept at the verse they were reading — the new one opens at its own top.
  const shownSurfaceRef = useRef(surface);
  useLayoutEffect(() => {
    if (shownSurfaceRef.current === surface) return;
    shownSurfaceRef.current = surface;
    const here = placeRef.current;
    if (!text || !here) return;
    fitRoom();
    holdAgain(here);
  }, [fitRoom, holdAgain, surface, text]);

  // Remember where the person is ("Continue" on the list, Back to this entry, the way back from
  // another book) and keep the chapter button on the chapter. The place is read on every scroll (a
  // binary search, cheap); only the write waits, and a pending write is done on the way out —
  // leaving within the wait must not lose the place.
  const flushPlaceRef = useRef<() => void>(() => undefined);
  const leavingRef = useRef(false);
  // The verses on the screen: the trail lights its link only while its verse is among them.
  const seenRef = useRef<SeenVerses | null>(null);
  const [seen, setSeen] = useState<SeenVerses | null>(null);
  const noteSeen = useCallback((next: SeenVerses) => {
    const now = seenRef.current;
    if (now && now.first.chapter === next.first.chapter && now.first.verse === next.first.verse
      && now.last.chapter === next.last.chapter && now.last.verse === next.last.verse) return;
    seenRef.current = next;
    setSeen(next);
  }, []);
  useEffect(() => {
    if (!text) return;
    leavingRef.current = false;
    // The rows drawn: a big book draws the chapters around the place, and they change as it moves —
    // read again when the chapters drawn are others.
    const drawnRows = () => Array.from(textRef.current?.querySelectorAll<HTMLElement>('[data-verse]') ?? []);
    let rows = drawnRows();
    let rowsOf = drawnRef.current;
    let timer: number | null = null;
    const store = () => {
      if (timer !== null) window.clearTimeout(timer);
      timer = null;
      const current = placeRef.current;
      if (!current) return;
      // Brought here from another Bible and not moved: the place stays as it was read there. One
      // verse here can hold two of that Bible (a psalm's title and its first words), and the way
      // back from this one would open the first of them.
      const kept = entryRef.current ? readEntryPlace(entryRef.current) : null;
      const opened = kept && kept.bible !== bible ? placeIn(bible, kept.bible, { book: bookId, chapter: kept.chapter, verse: kept.verse }) : null;
      const place = kept && opened && opened.chapter === current.chapter && opened.verse === current.verse ? kept : { ...current, bible };
      saveLastPlace({ slug: bookSlug(bookId), ...place });
      if (entryRef.current) saveEntryPlace(entryRef.current, place);
    };
    const note = () => {
      // Leaving, or a jump waiting for its chapter: the page is not where the person reads.
      if (leavingRef.current || jumping() || !canReadPosition()) return;
      // A position a jump set before, reported again with no input from the person, is the browser's echo: taken for a
      // scroll, it let the verse go before the text grew over it on an iPad (`echoedPosition`).
      // Looked at again once the moment has passed: a page still away was moved by the person or on their behalf.
      const brought = broughtRef.current;
      if (brought && echoedPosition(surface.top(), brought)) {
        window.setTimeout(() => notePlaceRef.current(), SCROLL_ECHO_MS);
        return;
      }
      // The text still glided when the jump was made, and carries it on: the verse is put back, not let go.
      if (brought && carriedOn(surface.top(), brought)) {
        brought.at = performance.now();
        surface.stopGlide();
        surface.scrollTo(brought.scrollY);
        return;
      }
      // Moved from where a jump left the page: from here the place is what the top shows.
      if (broughtRef.current && Math.abs(surface.top() - broughtRef.current.scrollY) >= 1) {
        broughtRef.current = null;
        surface.anchoring(true);
      }
      // A fast scroll can bring a chapter's box to the reading line before its verses are drawn: the
      // place is that chapter, and the chapters drawn follow it.
      const line = surface.edge() + readingInsetRef.current;
      if (rowsOf !== drawnRef.current) {
        rows = drawnRows();
        rowsOf = drawnRef.current;
      }
      const box = textRef.current ? chapterAtLine(textRef.current, line) : null;
      const range = visibleVerseRange(rows, line, surface.bottom());
      const here = broughtRef.current?.place ?? (box?.box ? { chapter: box.chapter, verse: 1 } : range?.[0]);
      if (range) noteSeen({ first: range[0], last: range[1] });
      if (here) {
        placeRef.current = here;
        setCurrentChapter(here.chapter);
        setCurrentVerse(here.verse);
      }
      followChapter();
      if (timer === null) timer = window.setTimeout(store, 400);
    };
    flushPlaceRef.current = store;
    notePlaceRef.current = note;
    note();
    const onScroll = () => {
      // A throw glides on after the finger: its moves follow one another. The reader's own jump reports a scroll too.
      const brought = broughtRef.current;
      const now = performance.now();
      if (now - thrownRef.current < SCROLL_ECHO_MS && (!brought || Math.abs(surface.top() - brought.scrollY) >= 1)) thrownRef.current = now;
      note();
    };
    surface.target.addEventListener('scroll', onScroll, { passive: true });
    // The divider taken while the text still glides from a finger's throw: the text stops where it is seen, and that verse is
    // the place. It had glided on ahead of the place, and the first new width took it back two verses or more
    // (BUG-20261227-divider-takes-gliding-text-back).
    let settling: number | null = null;
    let settled: (() => void) | null = null;
    const endSettling = () => {
      if (settling !== null) window.cancelAnimationFrame(settling);
      settling = null;
      settled?.();
      settled = null;
    };
    const leaveDivider = onDividerHeld((wait) => {
      note();
      // A throw lives on its last report: a page kept busy hears of the next one late, and the text still glides.
      if (performance.now() - thrownRef.current >= GLIDE_MS) return;
      endSettling();
      settled = wait();
      // Safari glides apart from the page and tells it how far with each frame. Stopped at once, the text stepped back to where
      // the page last knew it; after a busy moment the first frame does not know the whole way yet.
      settling = window.requestAnimationFrame(() => {
        settling = window.requestAnimationFrame(() => {
          surface.stopGlide();
          note();
          endSettling();
        });
      });
    });
    // The person's own input: from it on, a move of the page is theirs (`echoedPosition`).
    const touched = (event: Event) => {
      // A finger drawn over the text throws it; a wheel or a key after it ends the throw. A finger put down does not: where the
      // page itself scrolls, the press on the found verse or on the bar's arrow is one.
      if (event.type === 'touchmove') thrownRef.current = performance.now();
      else if (event.type === 'wheel' || event.type === 'keydown') thrownRef.current = -Infinity;
      if (broughtRef.current) broughtRef.current.input = true;
    };
    const inputs = ['wheel', 'touchstart', 'touchmove', 'pointerdown', 'keydown'] as const;
    for (const input of inputs) surface.target.addEventListener(input, touched, { capture: true, passive: true });
    return () => {
      for (const input of inputs) surface.target.removeEventListener(input, touched, { capture: true });
      surface.target.removeEventListener('scroll', onScroll);
      leaveDivider();
      endSettling();
      surface.anchoring(true);
      if (timer !== null) store();
      flushPlaceRef.current = () => undefined;
      notePlaceRef.current = () => undefined;
    };
  }, [bible, bookId, canReadPosition, followChapter, jumping, noteSeen, surface, text]);

  // THE TRAIL OF PLACES (`placeTrailStore.ts`, the rule `utils/placeTrail.ts`): every move the person makes to
  // a place within the book — a link followed, a chapter chosen, the way back, a link of the trail — comes to it;
  // another book comes to it when it opens; so does every act on a verse (a mark, a copy, its links, its menu).
  // Reading writes nothing there. Leaving, the verse the person stopped at joins it — unless the place last put
  // there is still on the screen: then that is where they are (the owner, 2026-10-27).
  const leaveHere = useCallback(() => {
    const stop = placeRef.current;
    if (!stop || linkOnScreen(ownTrailPlace(), bookId, seenRef.current, bible)) return;
    leaveOnTrail({ book: bookId, chapter: stop.chapter, verse: stop.verse, bible });
  }, [bible, bookId]);
  const leave = useCallback(() => {
    flushPlaceRef.current();
    leaveHere();
  }, [leaveHere]);
  const arrive = useCallback((place: Place) => {
    leave();
    // Any move to a place forgets the way back to a verse of the same chapter.
    setReturnTo(null);
    setArrival({ chapter: place.chapter, verse: place.verse });
    arriveOnTrail({ book: bookId, chapter: place.chapter, verse: place.verse, bible });
  }, [bible, bookId, leave]);
  // Leaving the reader for another screen, the app closing or put away (an iPhone's installed app is only hidden,
  // never closed): where the person stopped joins the trail.
  const leaveHereRef = useRef(leaveHere);
  leaveHereRef.current = leaveHere;
  useEffect(() => {
    const away = () => {
      if (!leavingRef.current) leaveHereRef.current();
    };
    const hidden = () => {
      if (document.visibilityState === 'hidden') away();
    };
    window.addEventListener('pagehide', away);
    document.addEventListener('visibilitychange', hidden);
    return () => {
      window.removeEventListener('pagehide', away);
      document.removeEventListener('visibilitychange', hidden);
      away();
    };
  }, []);

  // The same book: a jump within the ribbon. Another: a new history entry, the place left put on the trail first
  // (`leave`). The place is written first, and the scroll that follows is not taken for reading.
  // A place with a passage to light (a verse found by the search line): lit on arrival, as a link's is.
  // Another book is a new reader: the place left goes on the trail first, and an open comment's window holds the reader
  // (`useCommentHoldsReader`) — every way into another book comes through here.
  const leaveForBook = useCallback((book: string, place: BibleSearchPlace) => {
    if (commentHolds()) return;
    leave();
    leavingRef.current = true;
    headOnTrail({ book, chapter: place.chapter, verse: place.verse, bible });
    onOpenBook(bookSlug(book), place);
  }, [bible, commentHolds, leave, onOpenBook]);
  const openPlace = useCallback((chosenBook: string, place: BibleSearchPlace) => {
    if (chosenBook === bookId && !text) {
      // The book is still on its way: the move is made once it has opened where it was asked to first.
      nextMoveRef.current = () => openPlaceRef.current(chosenBook, place);
      return;
    }
    if (chosenBook === bookId) {
      arrive(place);
      const light = place.toVerse !== undefined || place.toChapter !== undefined
        ? () => lightArrival(scripturePassageKeys(referenceForSearchPlace(bible, bookId, place), bible), Date.now() + ARRIVAL_LIT_MS)
        : undefined;
      jumpTo(place, light);
      return;
    }
    leaveForBook(chosenBook, place);
  }, [arrive, bible, bookId, jumpTo, leaveForBook, lightArrival, text]);
  openPlaceRef.current = openPlace;

  // A verse chosen on the minimap — pointed at and pressed, its place said under the pointer — is a move to a place
  // (the owner, 2026-10-27); a drag along the map is reading.
  const jumpFromMap = useCallback((place: Place, then?: () => void) => {
    arrive(place);
    jumpTo(place, then);
  }, [arrive, jumpTo]);
  // The book's line and the phone's header: a verse of a search opened alone there puts away a search kept beside the text.
  const openFromLine = useCallback((chosenBook: string, place: BibleSearchPlace, fromSearch?: { line: string; asWords: boolean }) => {
    openedAlone(bible, fromSearch, foundKey(chosenBook, place.chapter, place.verse));
    openPlace(chosenBook, place);
  }, [bible, openPlace]);
  const trail = useReaderTrail({ bible, locale, wide, here: { book: bookId, chapter: currentChapter, verse: currentVerse, bible },
    opening: opening && !cameFrom ? headedOnTrail({ book: bookId, chapter: opening.chapter, verse: opening.verse, bible }) : null, seen, openPlace });
  // A search's verses beside the text, in the trail's place, while the person keeps them (`search/useFoundInReader.tsx`).
  const found = useFoundInReader({ bible, bookId, locale, wide, textRef, drawn: drawnSpan, ready: Boolean(text && layout), placed: Boolean(arrival ?? seen), currentChapter, currentVerse, arrival, openPlace });
  const { onFindWords } = found;
  const { words: wordsOffered } = wordPick;
  const findWords = useCallback((terms: readonly string[]) => {
    const offered = wordsOffered.filter((word, at) => wordsOffered.findIndex((one) => one.term === word.term) === at).map(({ term, shown, verse }) => ({ term, shown, verse: `${bookId} ${verse}` }));
    onFindWords({ terms, offered, close: [] });
  }, [bookId, onFindWords, wordsOffered]);
  // The window and its live input stay in the reader. Only their opener moves
  // between the shell header and the book line when the viewport changes.
  const searchPicker = useSearchPicker({ bookId, bible, locale, wide, look: wide ? 'line' : 'header', folded: marks.colorsOut || (marks.toolsRoom && !roomyLine), anchorLayoutHeight: navHeight,
    onOpen: openFromLine, onOpenFound: found.onOpenFound, request: found.searchRequest, onRequestTaken: found.takeSearchRequest });
  // «К поиску» from the bar's list: the phone's search lives in its header, which folds while reading and then holds no
  // search to open — the header opens first, and its search takes the request (Codex review, 2026-11-30).
  useEffect(() => { if (!wide && found.searchRequest) revealHeader(); }, [found.searchRequest, revealHeader, wide]);

  // A cross reference opened. In this book: a jump that leaves the way back to the verse it was opened
  // from ("← Ис 19:1"). In another: a new history entry, as any other book, whose way back is that
  // verse. Either way the passage is lit on arrival.
  const presentation = useKeepPlaceOnPresentation(placeRef, holdAgain, jumping, crossRefs.ribbon);
  keepPlaceRef.current = presentation.restore;
  landedPlaceRef.current = presentation.landed;

  const lightReference = useCallback((reference: CrossReference) => {
    lightArrival(scripturePassageKeys({ ...reference, bible }, bible), Date.now() + ARRIVAL_LIT_MS);
  }, [bible, lightArrival]);
  const openElsewhere = useCallback((reference: CrossReference) => {
    leaveForBook(reference.book, { chapter: reference.chapter, verse: reference.fromVerse, toVerse: reference.toVerse, ...(reference.endChapter ? { endChapter: reference.endChapter } : {}) });
  }, [leaveForBook]);
  const followReference = useCrossReferenceTravel({ bookId, jumpTo, light: lightReference, openElsewhere, arrive, keepWayBack: setReturnTo });
  const openReference = useFollowAfterClose(Boolean(crossRefs.openAt), closeCrossRefs, followReference);

  // The same place in another Bible: this one is written down first, and the page opens the book
  // in the other Bible, which finds it there.
  const changeBible = useCallback((next: BibleId) => {
    if (commentHolds()) return;
    flushPlaceRef.current();
    leavingRef.current = true;
    changeTranslationOnTrail(bookId);
    onChangeBible(next);
  }, [bookId, commentHolds, onChangeBible]);

  const openInBible = useFollowAfterClose(Boolean(marks.elsewhere.at), marks.elsewhere.close, changeBible);
  // A row of the person's list leaves the Bible for that note or sermon: the window closes first, so the
  // place read is written down from the page, not from a page pinned under a window (iOS). The line along
  // the top says at once that the app is going there; the next screen takes it away, and if the app has not
  // left within ten seconds (the way was cancelled) it goes by itself.
  const [leaving, setLeaving] = useState(false);
  const goToScreen = useCallback((href: string) => {
    if (commentHolds()) return;
    // Beside a page the reader stays: it is the page that goes.
    if (!insideBeside()) setLeaving(true);
    openScreen(href, router.push);
  }, [commentHolds, router]);
  useEffect(() => {
    if (!leaving) return undefined;
    const timer = window.setTimeout(() => setLeaving(false), LEAVING_GIVES_UP_MS);
    return () => window.clearTimeout(timer);
  }, [leaving]);
  const openMineEntry = useFollowAfterClose(Boolean(mine.openAt), mine.close, goToScreen);
  // A passage as «Копировать» gives it: the verse of a new sermon made from an analysis's window.
  const copyNames = useCopyNames(bible, bookId);
  const passageCopy = useCallback((passage: Passage) => (text ? passageCopyText(text.chapters, passage, copyNames) : ''), [text, copyNames]);

  // THE WAY BACK goes left along the trail of places, one link at a time (the owner, 2026-10-20: a swap
  // between the last two places never reached the third). The light steps onto that link first, so its
  // place, however long ago it was added, arrives there instead of joining the end. On the first link,
  // a Bible opened from a screen of the app (a note's reference) goes back to that screen.
  // A link followed within the same chapter comes first: its way back is the very verse ("← Ис 19:1"),
  // while the person stays in that chapter — the minimap or a scroll that takes them elsewhere forgets it.
  useEffect(() => {
    if (returnTo && returnTo.chapter !== currentChapter) setReturnTo(null);
  }, [currentChapter, returnTo]);
  const trailBack = trail.back;
  const backLabel = trailBack?.kind === 'screen' ? t(`bible.wayBack.${wayBackKind(trailBack.screen)}`) : trailBack?.label ?? null;
  const wayBackLabel = (returnTo ? placeLabel(returnTo) : null) ?? backLabel;
  const frame = readerFrame(wide);
  const goBack = () => {
    if (returnTo) {
      arrive(returnTo);
      jumpTo(returnTo);
      return;
    }
    // Out of this reader — to a screen or another book — an open comment's window comes back first, the light unmoved.
    if (leavesReader(trailBack, bookId) && commentHolds()) return;
    // The light steps back first; leaving then adds where the person stopped without moving it.
    if (trailBack?.kind === 'link') stepOnTrail(trailBack.index);
    leave();
    if (trailBack?.kind === 'screen') {
      if (!insideBeside()) leavingRef.current = true;
      openScreen(trailBack.screen, router.push);
    } else if (trailBack) {
      openPlace(trailBack.book, trailBack.place);
    }
  };

  useShellHeader(!wide ? (
    <PhoneHeader
      wayBack={shortWayBack(returnTo, trailBack, bookId, backLabel)}
      onWayBack={goBack}
      trailButton={trail.phoneButton}
      bookId={bookId}
      bible={bible}
      currentChapter={currentChapter}
      currentVerse={currentVerse}
      text={text}
      locale={locale}
      onOpen={openFromLine}
      searchTrigger={searchPicker.trigger}
    />
  ) : null, `${abbrev} ${currentChapter}:${currentVerse}`);

  return (
    // With the minimap the reader holds its panes and the page itself stands still (`data-reader-panes`, globals.css).
    <div
      ref={readerRef}
      data-reader-panes={wide ? '' : undefined}
      className={`mx-auto w-full ${found.readerWidth ?? trail.readerWidth} ${frame.root}`}
      // With the trail's row under the line the colours of a tool hang below it: over it they covered the last places.
      style={{ '--reading-top': `${readingInset}px`, '--colors-drop': trail.underLine ? '4.625rem' : undefined } as CSSProperties}
    >
      {wide ? (
        <BookLine
          lineRef={setHeaderRef}
          wayBack={wayBackLabel}
          onWayBack={goBack}
          // The found verses stand in the trail's place: its button would show and hide a column not there.
          trailButton={found.panel ? null : trail.inLine}
          tools={toolsInLine ? marks.tools : null}
          translationClass={toolsInLine ? marks.translationClass : 'ml-auto'}
          bookId={bookId}
          bible={bible}
          currentChapter={currentChapter}
          currentVerse={currentVerse}
          text={text}
          opening={opening}
          locale={locale}
          onOpen={openFromLine}
          onChangeBible={changeBible}
          searchTrigger={searchPicker.trigger}
        />
      ) : null}
      {trail.underLine}

      <div ref={marksDecisionRef}>{marks.syncStatus}</div>

      <div className={`flex items-start gap-5 ${frame.row}`}>
        {/* The trail as a column, on a screen with room for it: the reader has widened left by it. */}
        {found.panel ?? trail.beside}
        <div ref={setPane} tabIndex={frame.paneTabIndex} className={frame.pane}>
          {/* Where the text will be: over the row it pushed the found verses beside the text down and back with every book. */}
          <LoadNotice status={openingStatus} onRetry={() => setAttempt((value) => value + 1)} onReadNow={readNow} />
          {text && layout ? (
            // Where marks can be made the text answers a pull along the line and still scrolls up and down
            // (`marks.textClass`, set once); a tool in hand keeps the page's own swipe back off it
            // (`data-gesture-ignore`, navigation/gestures). A finger's hold opens a verse's menu, never the
            // system's selection: on a touch screen the words are not selected (`TEXT_UNSELECTABLE_BY_TOUCH`; in Safari the
            // surface's guard alone, or the Pencil's lines would go out).
            // A place named in a comment opens over the text in the verse window, as everywhere else (`VerseWindow.tsx`); the
            // window stands beside the surface, so its presses do not reach the verse's own hold and menu.
            <ScriptureLinksInWindow>
              <VerseHoldSurface
                copy={verseCopy}
                articleRef={textRef}
                gestureIgnore={marks.gestureIgnore}
                penSurface={marks.penSurface}
                // Words being taken: a Pencil held on a verse opens nothing over them (Codex review, 2026-12-19).
                onPenHold={wordPick.picking ? undefined : marks.penHold}
                className={`relative isolate min-w-0 ${BIBLE_READER_COLORS.surface} [-webkit-touch-callout:none] ${TEXT_UNSELECTABLE_BY_TOUCH} ${frame.card} ${marks.textClass}`}
              >
                <BookRibbon text={text} lang={BIBLES[bible].language} chapterWord={chapterWord} crossRefs={ribbonCrossRefs} signs={ribbonSigns} mine={ribbonMine} chapterComment={commentDoors.chapter} boxes={chapterWindow.boxes} verseMenu={verseCopy.ribbonMenu} />
                <ParagraphLines root={textRef} laid={ribbonMine?.comments?.paragraphs?.laid} drawn={drawnSpan} />
                <PassageGrips root={textRef} copy={verseCopy} text={text} drawn={drawnSpan} />
                <WordPickBar pick={wordPick} root={textRef} bible={bible} place={verseCopy.placeOf(wordPick.verses ?? [])} drawn={drawnSpan} onSearch={findWords} />
                <BookEnd bookId={bookId} bible={bible} locale={locale} wide={wide} onOpen={(chosen) => openPlace(chosen, { chapter: 1, verse: 1 })} />
              </VerseHoldSurface>
            </ScriptureLinksInWindow>
          ) : null}
        </div>
        {wide && opening ? <aside aria-hidden="true" className={`mb-6 self-stretch ${MAP_FRAME}`}><div style={{ width: MAP_WIDTH }} /></aside> : null}
        {wide && text && layout ? (
          <aside className={MAP_FRAME}>
            <BibleMinimap
              layout={layout}
              textRef={textRef}
              chapterLabel={chapterWord}
              placeLabel={placeLabel}
              readingLabel={readingLabel}
              title={t('bible.minimap')}
              surface={surface}
              readingInset={readingInset}
              drawn={drawnSpan}
              marks={mine.mapMarks}
              found={found.mapFound}
              onJump={jumpFromMap}
            />
          </aside>
        ) : null}
      </div>

      {searchPicker.dialog}
      {trail.drawer}

      <CrossReferenceSheet
        at={crossRefs.openAt}
        bookId={bookId}
        bible={bible}
        locale={locale}
        set={crossRefs.set}
        verseText={crossRefs.verseText}
        onClose={crossRefs.close}
        onOpenReference={openReference}
      />
      {leaving ? <LeavingBar /> : null}
      <MineSheet
        at={mine.openAt}
        bookId={bookId}
        locale={locale}
        chapterWord={chapterWord}
        verseText={mine.openAt?.verse && text ? verseWords(text.chapters[mine.openAt.chapter - 1]?.[mine.openAt.verse - 1] ?? '') : undefined}
        listed={mine.listed}
        onClose={mine.close}
        onOpenEntry={openMineEntry}
        passageCopy={passageCopy}
        onEditComment={(id, passage) => { mine.close(); editComment(id, passage); }}
        onOpenAnalysis={(id) => { mine.close(); setAnalysing({ kind: 'open', id }); }}
      />
      <ReaderCommentDialog commenting={commenting} setCommenting={setCommenting} text={text} bookId={bookId} bible={bible} locale={locale} passageOf={commentPassage} onClose={closeComment} onSaved={revealWritten} copy={verseCopy} wide={wide} paragraphsForBook={mine.paragraphsForBook} onWrite={writeOnVerses} />
      <MarkedElsewhereSheet
        at={marks.elsewhere.at}
        bookId={bookId}
        locale={locale}
        entries={marks.elsewhere.entries}
        onClose={marks.elsewhere.close}
        onOpenBible={openInBible}
      />
      <VerseMenu copy={verseCopy} comment={commentDoors.verse} paragraph={commentDoors.paragraph} analysis={!guest} doings={passageDoings} onTranslations={translations.open} onWords={!guest && canPickWords() ? wordPick.open : undefined} />
      {guest ? null : <ReaderAnalysis copy={verseCopy} text={text} wide={wide} bookId={bookId} bible={bible} locale={locale} opening={analysing} onOpening={setAnalysing} marks={marks.analysisMarks} onOpenScreen={goToScreen} onUseBible={changeBible} />}
      {occasion.dialog}
      {translations.dialog}
      {/* The found verses where no column fits beside the text: a bar over the tools, the list as a sheet. It waits while
          verses are chosen and, with the tools at the bottom, while a marker's or pencil's colours stand over them, where the
          bar is; a tablet's colours open in its book line (Codex review, 2026-11-30, rounds 1–2). */}
      {verseCopy.picking || wordPick.picking || (!toolsInLine && marks.phoneTool?.palette) ? null : found.bar}
      {found.sheet}
      {/* While verses are chosen the tools wait: a passage's bar stands where they are, and a tool taken in hand mid-choice
          would let the whole choice go (verses chosen to copy have no bar since 2026-12-14; Codex review r2). */}
      {verseCopy.picking || wordPick.picking ? null : toolsInLine || (wide && !marks.toolsRoom) ? (
        <FloatingTextScaleControls>
          {marks.legend}
          {guest ? null : <BibleSettingsLink />}
        </FloatingTextScaleControls>
      ) : (
        <PhoneReaderTools tool={marks.phoneTool} besideColumn={Boolean(found.panel)}>
          {(returnFocusRef) => <>
            {marks.legend}
            {wide ? null : <TranslationPicker bible={bible} wide={false} onPick={changeBible} returnFocusRef={returnFocusRef} />}
            {guest ? null : <BibleSettingsLink />}
          </>}
        </PhoneReaderTools>
      )}
    </div>
  );
}
