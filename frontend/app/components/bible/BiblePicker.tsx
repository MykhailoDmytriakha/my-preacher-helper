'use client';

import { CheckIcon, ChevronDownIcon, ChevronLeftIcon, ChevronUpIcon, MagnifyingGlassIcon } from '@heroicons/react/24/outline';
import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode, type RefObject } from 'react';
import { createPortal } from 'react-dom';

import { useLongPress, type LongPressState } from '@/hooks/useLongPress';
import { useMediaQuery } from '@/hooks/useMediaQuery';
import { useModalLayer } from '@/hooks/useModalLayer';
import { getLocalizedAbbrev, getLocalizedBookName } from '@/utils/bibleBooks';
import { BIBLE_IDS, BIBLES, type BibleId } from '@/utils/bibles';
import { verseWords, type BookText } from '@/utils/bibleText';
import { panelVerticalRooms } from '@/utils/panelPlacement';
import { UNSELECTABLE } from '@/utils/systemSelection';
import { BOOK_PART_TONES } from '@/utils/themeColors';
import { chapterCount, verseCount } from '@/utils/versification';
import { useTranslation } from '@locales/useTranslation';

import { booksOf } from './bookOrder';
import { ChapterChoice, type ChapterChoiceProps, type ChosenVerses } from './ChapterChoice';
import { GroupBooks } from './GroupBooks';
import { BibleSearch } from './search/BibleSearch';
import { liveSearch, searchAsked, type LineNow } from './search/liveSearch';
import { heldOverReload } from './search/overReload';
import { useBookTexts, useBookTextsState } from './useBookTexts';
import { useSheetPull } from './useSheetPull';

import type { FoundByThought, FoundWordsSearch } from './search/foundInBible';
import type { FoundSearch } from './search/foundInBible';
import type { AppLocale } from '@/utils/appLocale';
import type { BibleSearchPlace as Place } from '@/utils/bibleSearch/place';


/** Room kept between a window and the edges of the screen. */
const GUTTER = 16;
/** Room under its button a window takes before it looks above: a few rows of numbers and the line under them. */
const ROOM_UNDER = 320;
/** The narrowest a window shaped by its content gets: the line under the grid stays readable. */
const FIT_MIN_WIDTH = 380;
/** Ten to a row at most; a short book's row is as long as the book. */
const PER_ROW = 10;
/**
 * A computer's window of numbers is as wide as its row: tiles of 2.75rem with 0.375rem between, the window's
 * padding (1.25rem) and border on both sides — and no narrower than the line under the grid needs. Shaped by
 * its content alone, it was kept off the right edge as if 380 px wide, and verses, ten to a row almost
 * always, ran off an iPad (2026-10-23). Counted in the page's own rem: a larger font in the browser keeps
 * the row whole.
 */
function gridWindowWidth(columns: number): number {
  const rem = Number.parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
  return Math.max(FIT_MIN_WIDTH, Math.ceil((columns * 2.75 + (columns - 1) * 0.375 + 2 * 1.25) * rem + 2));
}
const SNIPPET_LENGTH = 120;

const snippet = (words: string) => (words.length > SNIPPET_LENGTH ? `${words.slice(0, SNIPPET_LENGTH - 2).trim()}…` : words);
const firstWordsOf = (text: BookText | null, chapter: number) => {
  const raw = text?.chapters[chapter - 1]?.[0];
  return raw ? snippet(verseWords(raw)) : null;
};

type PickerWindowProps = {
  open: boolean;
  onClose: () => void;
  anchorRef: RefObject<HTMLElement | null>;
  /** A responsive shell can move the anchor after a new layout mounts. */
  anchorLayoutHeight?: number;
  /** Which edge of the button the window lines up with on a computer. */
  align: 'start' | 'end';
  /** A fixed width on a computer; without it the window is as wide as what it holds. */
  width?: number;
  /** A computer: a window under its button. A phone: a sheet that rises from the bottom edge. */
  wide: boolean;
  /** A phone's sheet as tall as the screen allows: a line typed in at its top stays above the keyboard. */
  tall?: boolean;
  /** Its height among the layers: over the reader by default, over a form window (`FormDialog`, z-110) when opened from one. */
  layerClassName?: string;
  /**
   * In the middle of the screen on a computer, as tall as the screen allows, instead of under its button: opened from a
   * button low in a form, a window under it ran off the bottom edge (the owner, 2026-10-28: «должно было быть по центру»).
   */
  centered?: boolean;
  /** Where the focus goes back when it closes: its button, even where a click gives a button no focus (Safari). */
  returnFocusTo?: RefObject<HTMLElement | null>;
  label: string;
  children: ReactNode;
};

/**
 * A window of the reader's pickers: a modal layer like every window here (`.howto/open-a-modal.md`) —
 * portalled, the page held still, Escape and a press beside it close it, and Tab kept inside it: the
 * reader's buttons behind it are out of the keyboard's reach (Codex review, 2026-10-23 — Shift+Tab
 * from the search window opened the translation's window over it).
 */
export function PickerWindow({ open, onClose, anchorRef, anchorLayoutHeight, align, width, wide, tall = false, layerClassName = 'z-[100]', centered = false, returnFocusTo, label, children }: PickerWindowProps) {
  const { t } = useTranslation();
  const [anchor, setAnchor] = useState<DOMRect | null>(null);
  const [viewport, setViewport] = useState<{ width: number; height: number } | null>(null);

  // Measured once, BEFORE the page is held still — this effect is declared above the modal layer,
  // and React runs a component's layout effects in order. Holding the page makes the body a scroll
  // box of its own, and a button in a sticky line (the reader's) drops back to its place at the top
  // of the book: measured after the hold, the window went off the screen with it. For the same
  // reason a resize changes only the viewport dimensions. The reader's measured
  // shell height separately signals when the new header actually moves its opener.
  useLayoutEffect(() => {
    if (open && wide) setAnchor(anchorRef.current?.getBoundingClientRect() ?? null);
  }, [anchorRef, anchorLayoutHeight, open, wide]);
  useLayoutEffect(() => {
    if (!open || !wide || centered) return;
    const resized = () => {
      const width = window.innerWidth;
      const height = window.innerHeight;
      setViewport(current => current?.width === width && current.height === height ? current : { width, height });
    };
    resized();
    window.addEventListener('resize', resized);
    return () => window.removeEventListener('resize', resized);
  }, [open, wide, centered]);
  const layer = useModalLayer({ onClose, active: open, returnFocusTo });
  const sheetRef = useRef<HTMLDivElement>(null);
  const barRef = useRef<HTMLSpanElement>(null);
  useSheetPull(sheetRef, barRef, onClose, open);

  if (!open || typeof document === 'undefined') return null;

  let placed: CSSProperties | undefined;
  if (wide && centered) {
    // Sized by the screen itself, not by numbers read when it opened: a browser window made smaller or an iPad
    // turned while it is open keeps it inside the screen (Codex review, 2026-10-28).
    placed = {
      left: '50%', top: '50%', transform: 'translate(-50%, -50%)',
      width: width ?? FIT_MIN_WIDTH,
      maxWidth: `calc(100vw - ${GUTTER * 2}px)`,
      maxHeight: `calc(100dvh - ${GUTTER * 2}px)`,
    };
  } else if (wide && anchor && viewport) {
    const room = Math.max(0, viewport.width - GUTTER * 2);
    // Keep the original side preference, with only reachable room around the frozen pre-lock anchor.
    const { above, below } = panelVerticalRooms(anchor, { top: 0, bottom: viewport.height });
    const vertical: CSSProperties = below.size >= ROOM_UNDER || below.size >= above.size
      ? { top: below.start, maxHeight: below.size }
      : { bottom: viewport.height - above.end, maxHeight: above.size };
    placed = {
      ...vertical,
      maxWidth: room,
      ...(width ? { width: Math.min(width, room) } : { width: 'max-content', minWidth: Math.min(FIT_MIN_WIDTH, room) }),
      ...(align === 'end'
        ? { right: Math.max(GUTTER, viewport.width - anchor.right) }
        : { left: Math.min(Math.max(GUTTER, anchor.left), viewport.width - GUTTER - Math.min(width ?? FIT_MIN_WIDTH, room)) }),
    };
  }

  return createPortal(
    <div {...layer} className={`fixed inset-0 ${layerClassName}`}>
      <button
        type="button"
        tabIndex={-1}
        aria-label={t('bible.closePicker')}
        onClick={onClose}
        className="absolute inset-0 h-full w-full cursor-default bg-gray-950/30 dark:bg-gray-950/50"
      />
      <div
        ref={sheetRef}
        role="dialog"
        aria-modal="true"
        aria-label={label}
        style={placed}
        className={wide
          ? 'absolute overflow-y-auto outline-none rounded-2xl border border-gray-200 bg-white p-4 shadow-2xl sm:p-5 dark:border-gray-700 dark:bg-gray-900'
          : `absolute inset-x-0 bottom-0 ${tall ? 'h-[85dvh]' : 'max-h-[80dvh]'} overflow-y-auto outline-none rounded-t-3xl border-t border-gray-200 bg-white px-4 pb-[calc(1.75rem+env(safe-area-inset-bottom))] pt-2.5 shadow-2xl dark:border-gray-700 dark:bg-gray-900`}
      >
        {wide ? null : <span ref={barRef} aria-hidden="true" className="mx-auto mb-3 block h-1 w-10 rounded-full bg-gray-300 dark:bg-gray-600" />}
        {children}
      </div>
    </div>,
    document.body
  );
}

/**
 * A button that a hold fills from the bottom: the moment it is full — half a second — the place opens, the finger or the
 * Pencil still down (the owner, 2026-12-18); the rest of that touch touches nothing (`useLongPress` `changesScreen`).
 */
const HOLDABLE = `relative overflow-hidden touch-manipulation ${UNSELECTABLE}`;

type HoldFillProps = { state: LongPressState; label: string | number; fill?: string };

/** Clip the fill and its white label together so the label changes color exactly at the fill edge. */
function HoldFill({ state, label, fill = 'bg-indigo-600' }: HoldFillProps) {
  return (
    <>
      <span className="relative">{label}</span>
      <span
        aria-hidden="true"
        data-label={label}
        className={`pointer-events-none absolute inset-0 grid place-items-center [padding:inherit] text-white after:content-[attr(data-label)] ${fill} ${state === 'idle'
          ? '[clip-path:inset(100%_0_0)]'
          : '[clip-path:inset(0)] transition-[clip-path] duration-500 ease-linear'}`}
      />
    </>
  );
}

const TILE_CURRENT = 'border-indigo-400 bg-indigo-600 text-white';
const TILE_OTHER = 'border-gray-200 bg-gray-50 text-gray-800 hover:border-indigo-400 hover:bg-indigo-50 hover:text-indigo-800 dark:border-gray-700/80 dark:bg-gray-950 dark:text-gray-100 dark:hover:border-indigo-400 dark:hover:bg-indigo-950 dark:hover:text-indigo-100';

/** A phone's tile is a tenth of the row: three digits (Psalm 118 has 176 verses) take a smaller size to fit. */
function tileClasses(number: number, current: boolean, wide: boolean): string {
  const size = number >= 100 && !wide ? 'text-[14px]' : 'text-[15px]';
  return `${HOLDABLE} ${wide ? 'h-10' : 'h-11'} rounded-[10px] border ${size} font-semibold tabular-nums transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 ${current ? TILE_CURRENT : TILE_OTHER}`;
}

type NumberTileProps = {
  number: number;
  label: string;
  current: boolean;
  autoFocus: boolean;
  wide: boolean;
  onPick: (number: number) => void;
  onHold?: (number: number) => void;
  onPoint?: (number: number) => void;
};

function NumberTile({ number, label, current, autoFocus, wide, onPick, onHold, onPoint }: NumberTileProps) {
  const { state, handlers } = useLongPress({ onPress: () => onPick(number), onLongPress: onHold ? () => onHold(number) : undefined, openAt: 'hold', changesScreen: true });
  return (
    <button
      type="button"
      autoFocus={autoFocus}
      aria-label={label}
      aria-current={current ? 'true' : undefined}
      {...handlers}
      onMouseEnter={onPoint ? () => onPoint(number) : undefined}
      // A key that brought the focus here, not the focus the window gives on opening.
      onKeyUp={onPoint ? () => onPoint(number) : undefined}
      className={tileClasses(number, current, wide)}
    >
      <HoldFill state={state} label={number} />
    </button>
  );
}

type NumberGridProps = {
  count: number;
  /** The chapter or verse the person is at, when this grid is of the place open now. */
  current?: number;
  label: (number: number) => string;
  /** A press: the next step. */
  onPick: (number: number) => void;
  /** A hold: open at once (chapters; a verse is opened by a press). */
  onHold?: (number: number) => void;
  /** A computer only: the number under the pointer or the keyboard, for the line under the grid. */
  onPoint?: (number: number) => void;
  wide: boolean;
};

/** Ten to a row: a row is a ten, so chapter 37 is the seventh of the fourth row; verses the same. */
function NumberGrid({ count, current, label, onPick, onHold, onPoint, wide }: NumberGridProps) {
  return (
    <div
      className={`grid ${wide ? 'gap-1.5' : 'grid-cols-10 gap-1'}`}
      style={wide ? { gridTemplateColumns: `repeat(${Math.min(count, PER_ROW)}, 2.75rem)` } : undefined}
    >
      {Array.from({ length: count }, (_, index) => {
        const number = index + 1;
        return (
          <NumberTile
            key={number}
            number={number}
            label={label(number)}
            current={number === current}
            autoFocus={number === current || ((current === undefined || current > count) && number === 1)}
            wide={wide}
            onPick={onPick}
            onHold={onHold}
            onPoint={onPoint}
          />
        );
      })}
    </div>
  );
}

/** The line under a grid on a computer: what the pointed number holds, or what to do. */
function PointedLine({ text }: { text: string }) {
  // As wide as the grid above it, never wider: `w-0 min-w-full` keeps the line out of the window's own width.
  return <p className="mt-3 min-h-[3.75rem] w-0 min-w-full text-[13px] leading-5 text-gray-500 dark:text-gray-400">{text}</p>;
}

/** The one line that tells a phone what a hold does (the owner, 2026-10-23: «справочку добавить»). */
function HoldHint({ text }: { text: string }) {
  return <p className="mt-3 w-0 min-w-full text-[13px] leading-5 text-gray-500 dark:text-gray-400">{text}</p>;
}

const verseSnippet = (text: BookText | null, chapter: number, verse: number) => {
  const raw = text?.chapters[chapter - 1]?.[verse - 1];
  return raw ? snippet(verseWords(raw)) : null;
};

/** «‹ All books · Romans · 16 chapters»: the way back, where the window is, how many there are. */
function StepHead({ back, title, count }: { back: { label: string; onClick: () => void } | null; title: string; count: string }) {
  return (
    <div className="mb-3 flex flex-wrap items-center gap-x-3 gap-y-2">
      {back ? (
        <button
          type="button"
          onClick={back.onClick}
          className="inline-flex min-h-11 items-center gap-1.5 rounded-xl border border-gray-200 px-3 text-sm font-medium text-indigo-700 transition hover:bg-indigo-50 dark:border-gray-700 dark:text-indigo-300 dark:hover:bg-indigo-950/40"
        >
          <ChevronLeftIcon className="h-4 w-4" aria-hidden="true" />
          {back.label}
        </button>
      ) : null}
      <span className="text-[17px] font-bold text-gray-900 dark:text-white">{title}</span>
      <span className="text-sm text-gray-500 dark:text-gray-400">{count}</span>
    </div>
  );
}

type PlaceStepsProps = {
  bookId: string;
  bible: BibleId;
  /** The book's text, for how a chapter begins and what a verse says. */
  text: BookText | null;
  locale: AppLocale;
  wide: boolean;
  /** Where the person reads, when it is in this book: that chapter and that verse are filled. */
  here?: { chapter: number; verse: number };
  /** The chapter whose verses show; null — the chapters. A book of one chapter is at its verses from the start. */
  chapter: number | null;
  onChapter: (chapter: number | null) => void;
  /** «All books» in front of the chapters (the book window); the chapter button's window has none. */
  onBooks?: () => void;
  onOpen: (place: Place) => void;
  /**
   * The window chooses a place rather than opens one (a comment moved, case 2026-10-12-block-diagram): no hold and no word
   * of one; choosing a chapter, a chapter pressed is the choice, given as its first verse.
   */
  choosing?: 'verse' | 'chapter';
};

/**
 * BOOK → CHAPTER → VERSE, a press a step (the owner, 2026-10-23). A chapter pressed shows its verses; a
 * chapter held opens at its first verse, unlit; a verse pressed opens there and is lit, as a verse found
 * by the search is. So the verse is reached by a finger alone, and a reader of whole chapters still opens
 * one with one touch — held. Verse 1 opens the chapter from its start too: nothing is reachable only by a hold.
 */
function PlaceSteps(props: PlaceStepsProps) {
  return props.chapter === null ? <ChapterStep {...props} /> : <VerseStep {...props} chapter={props.chapter} />;
}

/** Preview text can arrive while the same chapter or verse grid is still open. */
function PickerPlaceSteps(props: PlaceStepsProps) {
  const { bible, bookId, text } = props;
  const texts = useBookTexts(text ? [] : [bookId], bible);
  return <PlaceSteps {...props} text={text ?? texts.get(bookId) ?? null} />;
}

/** The chapters: a press shows the verses of one, a hold opens it at its first verse. */
function ChapterStep({ bookId, bible, text, locale, wide, here, onChapter, onBooks, onOpen, choosing }: PlaceStepsProps) {
  const { t, chapterLabel, countLabel } = usePickerWords();
  const [pointed, setPointed] = useState<number | null>(null);
  const label = chapterLabel(bookId);
  const words = pointed ? firstWordsOf(text, pointed) : null;
  // What a hold does, said only where a hold opens.
  const hint = choosing ? '' : t(bookId === 'Psalms' ? 'bible.holdPsalmHint' : 'bible.holdChapterHint');
  const opens = (chapter: number) => onOpen({ chapter, verse: 1 });
  const line = pointed && words ? t('bible.chapterStartsWith', { chapter: label(pointed), text: words }) : hint;
  return (
    <>
      <StepHead back={onBooks ? { label: t('bible.allBooks'), onClick: onBooks } : null} title={getLocalizedBookName(bookId, locale)} count={countLabel(bookId, bible)} />
      <NumberGrid
        count={chapterCount(bible, bookId)}
        current={here?.chapter}
        label={label}
        wide={wide}
        onPick={choosing === 'chapter' ? opens : onChapter}
        onHold={choosing ? undefined : opens}
        onPoint={wide ? setPointed : undefined}
      />
      {wide ? <PointedLine text={line} /> : null}
      {!wide && hint ? <HoldHint text={hint} /> : null}
    </>
  );
}

/**
 * The verses of one chapter: a press opens there, lit. Back goes to the chapters, or to the books for a book
 * of one chapter. What a verse says shows under them for a pointer that can hover — a mouse, a trackpad —
 * never told to a finger: an iPad is wide, and «point at a number» there asked for what it cannot do.
 */
function VerseStep({ bookId, bible, text, locale, wide, here, chapter, onChapter, onBooks, onOpen }: PlaceStepsProps & { chapter: number }) {
  const { t } = usePickerWords();
  const canHover = useMediaQuery('(hover: hover)', true);
  const [pointed, setPointed] = useState<number | null>(null);
  const psalms = bookId === 'Psalms';
  const oneChapter = chapterCount(bible, bookId) === 1;
  const name = getLocalizedBookName(bookId, locale);
  const verses = verseCount(bible, bookId, chapter);
  const said = pointed ? verseSnippet(text, chapter, pointed) : null;
  const toChapters = { label: t(psalms ? 'bible.psalmsBack' : 'bible.chaptersBack'), onClick: () => onChapter(null) };
  const toBooks = onBooks ? { label: t('bible.allBooks'), onClick: onBooks } : null;
  const title = oneChapter ? name : psalms ? t('bible.psalm', { number: chapter }) : `${name} ${chapter}`;
  return (
    <>
      <StepHead back={oneChapter ? toBooks : toChapters} title={title} count={t('bible.verseCount', { count: verses })} />
      <NumberGrid
        key={chapter}
        count={verses}
        current={here?.chapter === chapter ? here.verse : undefined}
        label={(verse) => t('bible.verseNumber', { number: verse })}
        wide={wide}
        onPick={(verse) => onOpen({ chapter, verse, toVerse: verse })}
        onPoint={wide && canHover ? setPointed : undefined}
      />
      {wide && canHover ? <PointedLine text={pointed && said ? t('bible.verseLine', { verse: pointed, text: said }) : t('bible.verseHint')} /> : null}
    </>
  );
}

const usePickerWords = () => {
  const { t } = useTranslation();
  return {
    t,
    chapterLabel: (bookId: string) => (chapter: number) => t(bookId === 'Psalms' ? 'bible.psalm' : 'bible.chapter', { number: chapter }),
    countLabel: (bookId: string, bible: BibleId) => {
      const count = chapterCount(bible, bookId);
      return t(bookId === 'Psalms' ? 'bible.psalmCount' : 'bible.chapterCount', { count });
    },
  };
};

/** A window's name for its step: the chapters, or the verses of one chapter. */
const stepLabel = (chapter: number | null) => (chapter === null ? 'bible.chooseChapter' : 'bible.chooseVerse');

export const TRIGGER_OPEN = 'border-indigo-400 bg-indigo-50 dark:border-indigo-500 dark:bg-indigo-950/60';
/** A trigger of a window shows a border only while its window is open. */
const triggerBorder = (open: boolean) => (open ? TRIGGER_OPEN : 'border-transparent');

type ChapterPickerProps = {
  bookId: string;
  bible: BibleId;
  current: number;
  /** The verse the person is at: the button names the place as a reference does, "12:3". */
  verse: number;
  /** The open book's text, for how a chapter begins and what a verse says. */
  text: BookText | null;
  locale: AppLocale;
  wide: boolean;
  onOpen: (place: Place) => void;
};

/** "12:3 ▾": the place; its window — every chapter of the book, then the verses of the one pressed. */
export function ChapterPicker({ bookId, bible, current, verse, text, locale, wide, onOpen }: ChapterPickerProps) {
  const { t, chapterLabel } = usePickerWords();
  const [open, setOpen] = useState(false);
  const [chapter, setChapter] = useState<number | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const label = chapterLabel(bookId);
  const columns = Math.min(PER_ROW, chapter === null ? chapterCount(bible, bookId) : verseCount(bible, bookId, chapter));

  const close = () => {
    setOpen(false);
    setChapter(null);
    triggerRef.current?.focus();
  };

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label={t('bible.changeChapter', { chapter: t('bible.placeVerse', { chapter: label(current), verse }) })}
        onClick={() => setOpen((value) => !value)}
        className={`inline-flex min-h-11 shrink-0 items-center gap-1.5 rounded-xl border px-2.5 text-[15px] font-semibold tabular-nums text-indigo-700 transition hover:bg-indigo-50 dark:text-indigo-300 dark:hover:bg-indigo-950/40 ${triggerBorder(open)}`}
      >
        {current}:{verse}
        <ChevronDownIcon className="h-4 w-4" aria-hidden="true" />
      </button>
      <PickerWindow open={open} onClose={close} anchorRef={triggerRef} align="start" width={open && wide ? gridWindowWidth(columns) : undefined} wide={wide} label={t(stepLabel(chapter))}>
        <PlaceSteps
          bookId={bookId}
          bible={bible}
          text={text}
          locale={locale}
          wide={wide}
          here={{ chapter: current, verse }}
          chapter={chapter}
          onChapter={setChapter}
          onOpen={(place) => { close(); onOpen(place); }}
        />
      </PickerWindow>
    </>
  );
}

type BookChipProps = {
  id: string;
  name: string;
  /** Its part's colour (`BOOK_PART_TONES`), as on the list of books; `null` — a group that is not split. */
  tone: number | null;
  current: boolean;
  autoFocus: boolean;
  wide: boolean;
  onPick: (bookId: string) => void;
  onHold?: (bookId: string) => void;
};

/** A book: a press shows its chapters, a hold opens it at its start. */
function BookChip({ id, name, tone, current, autoFocus, wide, onPick, onHold }: BookChipProps) {
  const { state, handlers } = useLongPress({ onPress: () => onPick(id), onLongPress: onHold ? () => onHold(id) : undefined, openAt: 'hold', changesScreen: true });
  return (
    <button
      type="button"
      autoFocus={autoFocus}
      aria-current={current ? 'true' : undefined}
      {...handlers}
      className={`${HOLDABLE} inline-flex ${wide ? 'min-h-9' : 'min-h-11'} items-center rounded-[10px] border px-3 text-sm font-medium transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 ${current
        ? (tone !== null ? BOOK_PART_TONES[tone].selected : 'border-indigo-400 bg-indigo-600 text-white')
        : tone !== null
          ? BOOK_PART_TONES[tone].chip
          : 'border-gray-200 bg-gray-50 text-gray-700 hover:border-indigo-300 hover:bg-indigo-50 hover:text-indigo-700 dark:border-gray-700 dark:bg-gray-950 dark:text-gray-200 dark:hover:border-indigo-500/50 dark:hover:bg-indigo-950/40 dark:hover:text-indigo-300'}`}
    >
      <HoldFill state={state} label={name} fill={tone !== null ? BOOK_PART_TONES[tone].fill : undefined} />
    </button>
  );
}

type BookChoicesProps = {
  bookId: string;
  bible: BibleId;
  locale: AppLocale;
  wide: boolean;
  /** The open book takes the focus; not where the line above it does. */
  focusCurrent: boolean;
  onPick: (bookId: string) => void;
  /** A hold opens the book at its start; a window that chooses a place has none, and says nothing of one. */
  onHold?: (bookId: string) => void;
};

/** Every book, grouped as on the list of books; the open one is filled. */
function BookChoices({ bookId, bible, locale, wide, focusCurrent, onPick, onHold }: BookChoicesProps) {
  const { t } = useTranslation();
  // In the order the Bible being read prints them.
  const testaments = booksOf(bible).map((testament) => ({
    ...testament,
    title: t(testament.key === 'old' ? 'bible.oldTestament' : 'bible.newTestament'),
  }));
  return (
    <>
      <div className={`grid gap-6 ${wide ? 'grid-cols-2' : 'grid-cols-1'}`}>
        {testaments.map((testament) => (
          <section key={testament.key} aria-label={testament.title} className="flex flex-col gap-3.5">
            <h2 className="text-[15px] font-bold text-gray-900 dark:text-white">{testament.title}</h2>
            {testament.groups.map((group) => (
              <div key={group.key} className="flex flex-col gap-1.5">
                <h3 className="text-[11px] font-bold uppercase tracking-wider text-gray-500 dark:text-gray-400">{t(`bible.groups.${group.key}`)}</h3>
                <GroupBooks
                  group={group}
                  renderBook={(id, part) => (
                    <BookChip
                      id={id}
                      name={getLocalizedBookName(id, locale)}
                      tone={part}
                      current={id === bookId}
                      autoFocus={focusCurrent && id === bookId}
                      wide={wide}
                      onPick={onPick}
                      onHold={onHold}
                    />
                  )}
                />
              </div>
            ))}
          </section>
        ))}
      </div>
      {onHold ? <HoldHint text={t('bible.holdBookHint')} /> : null}
    </>
  );
}

export type NavigatorProps = {
  /** Where the window opens: every book, or the open book's chapters (the phone's bar at the bottom). */
  start: 'books' | 'chapters';
  bookId: string;
  bible: BibleId;
  currentChapter: number;
  currentVerse: number;
  /** The open book's text, for how its chapters begin and what its verses say. */
  text: BookText | null;
  locale: AppLocale;
  wide: boolean;
  anchorRef: RefObject<HTMLElement | null>;
  onClose: () => void;
  /** `fromSearch` — the search a verse opened was found by (`BibleSearch`). */
  onOpen: (bookId: string, place: Place, fromSearch?: { line: string; asWords: boolean }) => void;
  /** It chooses a place for something, not where to read (`PlaceStepsProps.choosing`). */
  choosing?: 'verse' | 'chapter';
  /** Its height among the layers (`PickerWindowProps.layerClassName`). */
  layerClassName?: string;
  /** Its name for a screen reader while at every book; by default, choosing a book. */
  label?: string;
  /** The word on a found place's button while choosing (`BibleSearchProps.actionLabel`). */
  actionLabel?: string;
  /** Start typing immediately by default in a wide navigator. Forms can leave search inactive. */
  autoFocusSearch?: boolean;
  /** The picker stays open while its caller loads the chosen passage. */
  selectionPending?: boolean;
  /** In the middle of the screen on a computer (`PickerWindowProps.centered`). */
  centered?: boolean;
  /** Opens with these words already searched — a field that read them as no place hands them on (`AddPlaceForm`). */
  startSearch?: { line: string; asWords: boolean } | null;
  /** Opens on this place in its chapter, chosen — the place a door put in before («Сменить место»). Choosing a verse only. */
  startPlace?: { bookId: string; place: Place } | null;
  /** The door takes one verse (a comment moved keeps its own length): the chapter chooses no run and no chapter whole. */
  chooseOne?: boolean;
};

/**
 * One window for getting anywhere: a reference typed in one line, every book as on the list, then the
 * chapters of a book chosen there and the verses of a chapter (`PlaceSteps`). A book held opens at its
 * start. Mounted only while open, so each opening starts where its button says. A window choosing a verse
 * reads the chapter instead (`ChapterChoice`): a press chooses, the door's button hands the place over.
 */
export function BookNavigator({ start, bookId, bible, currentChapter, currentVerse, text, locale, wide, anchorRef, onClose, onOpen, choosing, layerClassName, label: booksLabel, actionLabel, autoFocusSearch = wide, selectionPending, centered, startSearch = null, startPlace = null, chooseOne = false }: NavigatorProps) {
  const { t } = useTranslation();
  const firstChapter = (book: string) => (chapterCount(bible, book) === 1 ? 1 : null);
  const [step, setStep] = useState<NavigatorStep | null>(() => {
    if (startPlace && choosing === 'verse') return { bookId: startPlace.bookId, chapter: startPlace.place.chapter, chosen: chosenOf(bible, startPlace) };
    return start === 'chapters' ? { bookId, chapter: firstChapter(bookId) } : null;
  });
  // «К поиску» from a chapter opened by a search: the line is drawn anew with that search, on the verse opened from it.
  const [search, setSearch] = useState<{ key: number; start: { line: string; asWords: boolean } | null }>({ key: 0, start: startSearch });
  // A verse is chosen in its chapter, read, and handed over only by the door's button (the owner, 2026-12-14).
  const readsChapter = choosing === 'verse';
  // The book last read in the window: «22:14» typed means it — also after «К поиску» writes such a line back, when no
  // chapter is open any more (Codex review, 2026-12-14: the line read it in the door's opening book instead).
  const [readBook, setReadBook] = useState(bookId);
  const shownBook = readsChapter && step && step.chapter !== null ? step.bookId : null;
  useEffect(() => { if (shownBook) setReadBook(shownBook); }, [shownBook]);

  const pickBook = (chosen: string) => {
    // Choosing a chapter, a book of one chapter is chosen whole by its press: Jude's only chapter needs no verse.
    if (choosing === 'chapter' && chapterCount(bible, chosen) === 1) {
      onOpen(chosen, { chapter: 1, verse: 1 });
      return;
    }
    setStep({ bookId: chosen, chapter: firstChapter(chosen) });
  };

  // A place the line opened — typed, or a verse found — opens its chapter to be read there, the place already chosen.
  // A run over chapters has no one chapter to read: it is handed over as before.
  const openFromLine = (chosen: string, place: Place, fromSearch?: { line: string; asWords: boolean }, fromLine?: { line: string; asWords: boolean }) => {
    if (!readsChapter || place.endChapter !== undefined || place.toChapter !== undefined) {
      onOpen(chosen, place, fromSearch);
      return;
    }
    setStep({
      bookId: chosen,
      chapter: place.chapter,
      chosen: place.toVerse !== undefined ? { from: place.verse, to: chooseOne ? place.verse : place.toVerse } : null,
      found: fromSearch ? { bible, ...fromSearch } : null,
      back: fromLine ?? null,
    });
    // The line is let go, so the chapter shows under it; «К поиску» writes the search back.
    setSearch((now) => ({ key: now.key + 1, start: null }));
  };

  const backFromChapter = (now: NavigatorStep) => {
    if (now.back) {
      const { line, asWords } = now.back;
      setStep(null);
      setSearch((was) => ({ key: was.key + 1, start: { line, asWords } }));
      return;
    }
    setStep(chapterCount(bible, now.bookId) === 1 ? null : { bookId: now.bookId, chapter: null });
  };
  const chapterBackLabel = (now: NavigatorStep) => (now.back
    ? t('bible.found.back')
    : chapterCount(bible, now.bookId) === 1 ? t('bible.allBooks') : t(now.bookId === 'Psalms' ? 'bible.psalmsBack' : 'bible.chaptersBack'));
  const doorLabel = actionLabel ?? t('bible.search.open');

  const label = step ? t(stepLabel(step.chapter)) : booksLabel ?? t('bible.chooseBook');
  // A phone's sheet as tall as it goes while a chapter is read: more of the text in sight, one height from chapter to chapter.
  const reading = Boolean(step && readsChapter && step.chapter !== null);
  return (
    <PickerWindow open onClose={onClose} anchorRef={anchorRef} align="start" width={780} wide={wide} tall={reading} layerClassName={layerClassName} centered={centered} label={label}>
      {/* Over the band the line draws above itself (`BibleSearch`), which would cover this line's foot. */}
      {selectionPending && <p role="status" className="relative z-20 bg-white pb-2 text-sm text-gray-500 dark:bg-gray-900 dark:text-gray-400">{t('bible.loading')}</p>}
      <BibleSearch
        key={search.key}
        bible={bible}
        locale={locale}
        wide={wide}
        surface="window"
        // «22:14» typed while Proverbs is read in the window means Proverbs, not the door's opening book.
        hereBook={readsChapter ? shownBook ?? readBook : bookId}
        autoFocus={autoFocusSearch && search.key === 0}
        actionLabel={actionLabel}
        readLabels={readsChapter ? { verse: t('bible.choose.openInChapter'), chapter: t('bible.choose.readChapter') } : undefined}
        keepsLine={readsChapter}
        livesOn={!choosing}
        startSearch={search.start}
        onOpen={({ bookId: chosen, ...place }, fromSearch, fromLine) => openFromLine(chosen, place, fromSearch, fromLine)}
      >
        <div className="mt-4">
          {step && readsChapter && step.chapter !== null ? (
            <PickerChapterChoice
              key={`${step.bookId}:${step.chapter}`}
              bookId={step.bookId}
              bible={bible}
              chapter={step.chapter}
              text={step.bookId === bookId ? text : null}
              locale={locale}
              wide={wide}
              chosen={step.chosen ?? null}
              single={chooseOne}
              onChosen={(chosen) => setStep((now) => (now ? { ...now, chosen } : now))}
              found={step.found ?? null}
              actionLabel={doorLabel}
              back={{ label: chapterBackLabel(step), onClick: () => backFromChapter(step) }}
              onChapter={(chapter) => setStep((now) => (now ? { ...now, chapter, chosen: null } : now))}
              onChoose={(place) => onOpen(step.bookId, place)}
              renderNumbers={({ count, current, onPick }) => (
                <NumberGrid count={count} current={current} label={(verse) => t('bible.verseNumber', { number: verse })} wide={wide} onPick={onPick} />
              )}
            />
          ) : step ? (
            <PickerPlaceSteps
              key={step.bookId}
              bookId={step.bookId}
              bible={bible}
              text={step.bookId === bookId ? text : null}
              locale={locale}
              wide={wide}
              here={step.bookId === bookId ? { chapter: currentChapter, verse: currentVerse } : undefined}
              chapter={step.chapter}
              onChapter={(chapter) => setStep((now) => (now ? { ...now, chapter } : now))}
              onBooks={() => setStep(null)}
              onOpen={(place) => onOpen(step.bookId, place)}
              choosing={choosing}
            />
          ) : (
            <BookChoices
              bookId={bookId}
              bible={bible}
              locale={locale}
              wide={wide}
              focusCurrent={!wide}
              onPick={pickBook}
              onHold={choosing ? undefined : (held) => onOpen(held, { chapter: 1, verse: 1 })}
            />
          )}
        </div>
      </BibleSearch>
    </PickerWindow>
  );
}

/** A place handed over before, chosen again in its chapter: its verses, or the chapter whole. */
const chosenOf = (bible: BibleId, { bookId, place }: { bookId: string; place: Place }): ChosenVerses => (place.toVerse !== undefined
  ? { from: place.verse, to: place.toVerse }
  : { from: 1, to: verseCount(bible, bookId, place.chapter), whole: true });

/** Where the window stands: a book's chapters, or one chapter — in a window choosing a verse, with what is chosen in it. */
type NavigatorStep = {
  bookId: string;
  chapter: number | null;
  chosen?: ChosenVerses | null;
  /** The search the chapter was opened by: its found verses marked. */
  found?: FoundSearch | null;
  /** The line it was opened from, a search or a place typed: «К поиску» writes it back. */
  back?: { line: string; asWords: boolean } | null;
};

/** The chapter to choose from, its book's text fetched when it is not the one open (`PickerPlaceSteps`). */
function PickerChapterChoice(props: ChapterChoiceProps) {
  const { bible, bookId, text } = props;
  const { texts, refused } = useBookTextsState(text ? [] : [bookId], bible);
  return <ChapterChoice {...props} text={text ?? texts.get(bookId) ?? null} refused={!text && refused.has(bookId)} />;
}

/**
 * A BOOK ON THE LIST OF BOOKS (the Bible page) works as a book in the reader's window (the owner, 2026-10-23:
 * «там тоже это должно работать, так же само»): a press opens its chapters — then a chapter's verses — in a
 * window under it, a hold opens the book at its start. Where the person stopped in this book is filled.
 */
export function BookOnList({ bookId, bible, locale, wide, tone = null, here, onOpen }: {
  bookId: string;
  bible: BibleId;
  locale: AppLocale;
  wide: boolean;
  /** Its part's colour (`BOOK_PART_TONES`): the parts of a group stand apart by colour; `null` — the plain chip. */
  tone?: number | null;
  here?: { chapter: number; verse: number };
  onOpen: (bookId: string, place: Place) => void;
}) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const [chapter, setChapter] = useState<number | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const oneChapter = chapterCount(bible, bookId) === 1;
  const columns = Math.min(PER_ROW, chapter === null ? chapterCount(bible, bookId) : verseCount(bible, bookId, chapter));

  const show = () => {
    setChapter(oneChapter ? 1 : null);
    setOpen(true);
  };
  const close = () => {
    setOpen(false);
    setChapter(null);
    triggerRef.current?.focus();
  };
  const { state, handlers } = useLongPress({ onPress: show, onLongPress: () => onOpen(bookId, { chapter: 1, verse: 1 }), openAt: 'hold', changesScreen: true });

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        aria-haspopup="dialog"
        aria-expanded={open}
        {...handlers}
        className={`${HOLDABLE} inline-flex min-h-10 items-center rounded-xl border px-3 text-sm transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 ${open
          ? (tone !== null ? BOOK_PART_TONES[tone].selected : TRIGGER_OPEN + ' text-indigo-700 dark:text-indigo-300')
          : tone !== null
            ? BOOK_PART_TONES[tone].chip
            : 'border-gray-200 bg-white text-gray-700 hover:border-indigo-300 hover:bg-indigo-50 hover:text-indigo-700 dark:border-gray-700 dark:bg-gray-900 dark:text-gray-200 dark:hover:border-indigo-500/50 dark:hover:bg-indigo-950/40 dark:hover:text-indigo-300'}`}
      >
        <HoldFill state={state} label={getLocalizedBookName(bookId, locale)} fill={tone !== null ? BOOK_PART_TONES[tone].fill : undefined} />
      </button>
      <PickerWindow open={open} onClose={close} anchorRef={triggerRef} align="start" width={open && wide ? gridWindowWidth(columns) : undefined} wide={wide} label={t(stepLabel(chapter))}>
        {open && <PickerPlaceSteps
          bookId={bookId}
          bible={bible}
          text={null}
          locale={locale}
          wide={wide}
          here={here}
          chapter={chapter}
          onChapter={setChapter}
          onOpen={(place) => { close(); onOpen(bookId, place); }}
        />}
      </PickerWindow>
    </>
  );
}

type BookPickerProps = {
  bookId: string;
  bible: BibleId;
  currentChapter: number;
  currentVerse: number;
  text: BookText | null;
  locale: AppLocale;
  wide: boolean;
  onOpen: (bookId: string, place: Place, fromSearch?: { line: string; asWords: boolean }) => void;
};

/** The book's name is the button: it opens the window of every book. */
export function BookPicker({ bookId, bible, currentChapter, currentVerse, text, locale, wide, onOpen }: BookPickerProps) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const bookName = getLocalizedBookName(bookId, locale);

  const close = () => {
    setOpen(false);
    triggerRef.current?.focus();
  };

  return (
    <>
      {/* The pull to the left sits on the heading, not on the button: on the button it made the heading
          eight pixels narrower than its button, and the last word wrapped with room to spare. */}
      {/* In the reader's line the way back gives its width first (`BibleBookReader`); then the name wraps. */}
      <h1 className={`m-0 -ml-2 max-w-full ${wide ? 'min-w-min' : 'min-w-0'}`}>
        <button
          ref={triggerRef}
          type="button"
          aria-haspopup="dialog"
          aria-expanded={open}
          aria-label={t('bible.changeBook', { book: bookName })}
          onClick={() => (open ? close() : setOpen(true))}
          className={`inline-flex min-h-11 max-w-full items-center gap-1.5 rounded-xl border px-2 text-left text-lg font-extrabold leading-5 tracking-tight text-gray-900 transition hover:bg-indigo-50 dark:text-white dark:hover:bg-indigo-950/40 ${triggerBorder(open)}`}
        >
          {/* Never cut: the longest names ("1 Фессалоникийцам", "Повторення Закону") wrap instead. */}
          <span className="min-w-0 break-words">{bookName}</span>
          <ChevronDownIcon className="h-4 w-4 shrink-0" aria-hidden="true" />
        </button>
      </h1>
      {open ? (
        <BookNavigator
          start="books"
          bookId={bookId}
          bible={bible}
          currentChapter={currentChapter}
          currentVerse={currentVerse}
          text={text}
          locale={locale}
          wide={wide}
          anchorRef={triggerRef}
          onClose={close}
          onOpen={(chosen, place, fromSearch) => { close(); onOpen(chosen, place, fromSearch); }}
        />
      ) : null}
    </>
  );
}

type SearchPickerProps = {
  bookId: string;
  bible: BibleId;
  locale: AppLocale;
  wide: boolean;
  /** Compact in the phone's shell header; labelled in the wide reader's own line. */
  look: 'line' | 'header';
  /**
   * In the book's line while a marking tool's colours are out: the magnifier alone, and the colours take the room of its word
   * (the owner's choice on the canvas, 2026-12-18, variant 6).
   */
  folded?: boolean;
  anchorLayoutHeight?: number;
  onOpen: (bookId: string, place: Place, fromSearch?: { line: string; asWords: boolean }) => void;
  /** A found verse opened with its search, for the found verses beside the text (`search/foundInBible.ts`). */
  onOpenFound?: (search: { line: string; asWords: boolean; words?: FoundWordsSearch; byThought?: FoundByThought }, bookId: string, place: Place) => void;
  /** «К поиску»: the window opens on this search, then says it has (`onRequestTaken`) — a window made anew opens nothing. */
  request?: { line: string; asWords: boolean } | null;
  onRequestTaken?: () => void;
};

/**
 * The search while reading (the owner, 2026-10-23: «кнопку поиска нужно, когда книгу читаешь, чтобы было
 * видно»): in the book's line — «Поиск» by its magnifier on a computer, the magnifier alone on a phone —
 * and in the phone's bar under the thumb once that line has gone. It opens the live search as it stands (`search/liveSearch.ts`),
 * without one the empty line with the searches kept under it; «8:28» there opens in this book.
 */
export function useSearchPicker({ bookId, bible, locale, wide, look, folded = false, anchorLayoutHeight, onOpen, onOpenFound, request = null, onRequestTaken }: SearchPickerProps) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const [start, setStart] = useState<LineNow | null>(null);
  // The shell publishes its phone header separately from the wide reader line.
  // The old trigger can unmount after the new trigger mounts.
  const headerTrigger = useRef<HTMLButtonElement | null>(null);
  const lineTrigger = useRef<HTMLButtonElement | null>(null);
  const triggerRef = look === 'header' ? headerTrigger : lineTrigger;
  const label = t('bible.search.openSearch');
  // Open as the page was reloaded, it is open again on the same search; the line itself takes it back.
  useEffect(() => {
    const held = heldOverReload<LineNow>('window');
    if (held?.bible !== bible) return;
    setStart(held);
    setOpen(true);
  }, [bible]);
  useEffect(() => {
    if (!request) return;
    setStart(searchAsked({ bible, ...request }));
    setOpen(true);
    onRequestTaken?.();
  }, [bible, request, onRequestTaken]);

  const close = () => {
    setOpen(false);
    setStart(null);
    triggerRef.current?.focus({ preventScroll: true });
  };

  const labelled = wide && look === 'line' && !folded;
  const shape = look === 'header'
    ? 'h-9 w-7 justify-center rounded-lg border-transparent text-gray-600 dark:text-gray-300'
    : `min-h-11 rounded-xl text-gray-600 hover:bg-indigo-50 hover:text-indigo-700 dark:text-gray-300 dark:hover:bg-indigo-950/40 dark:hover:text-indigo-300 ${labelled ? 'ml-1 gap-1.5 pl-2.5 pr-3 text-[15px] font-medium' : `${wide ? 'ml-1 ' : ''}w-11 justify-center`} ${open ? TRIGGER_OPEN : 'border-gray-200 dark:border-gray-700'}`;

  return {
    trigger: (
      <button
        ref={triggerRef}
        type="button"
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label={label}
        title={label}
        onClick={() => {
          if (open) {
            close();
            return;
          }
          setStart(liveSearch(bible));
          setOpen(true);
        }}
        className={`inline-flex shrink-0 items-center border transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 ${shape}`}
      >
        <MagnifyingGlassIcon className="h-5 w-5 shrink-0" aria-hidden="true" />
        {labelled ? <span aria-hidden="true">{t('bible.search.searchButton')}</span> : null}
      </button>
    ),
    dialog: (
      <PickerWindow open={open} onClose={close} anchorRef={triggerRef} anchorLayoutHeight={anchorLayoutHeight} align="start" width={780} wide={wide} tall label={label}>
        <BibleSearch
          bible={bible}
          locale={locale}
          wide={wide}
          surface="window"
          overReload="window"
          livesOn
          hereBook={bookId}
          autoFocus
          openWithRecent
          onOpen={({ bookId: chosen, ...place }, fromSearch) => { close(); onOpen(chosen, place, fromSearch); }}
          onOpenFound={onOpenFound ? (search, { bookId: chosen, chapter, verse }) => { close(); onOpenFound(search, chosen, { chapter, verse }); } : undefined}
          live={start}
        />
      </PickerWindow>
    ),
  };
}

export function SearchPicker(props: SearchPickerProps) {
  const { trigger, dialog } = useSearchPicker(props);
  return <>{trigger}{dialog}</>;
}

/**
 * A phone, reading: its place in the shell header. It opens the same
 * window at this book's chapters — a book of one chapter at its verses; "All books" there leads to every book.
 */
export function ReadingPill({ bookId, bible, currentChapter, currentVerse, text, locale, onOpen, look = 'floating' }: Omit<BookPickerProps, 'wide'> & { look?: 'floating' | 'header' }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const manyChapters = chapterCount(bible, bookId) > 1;
  // The place as a reference names it: "Rom 16:21"; a book of one chapter by its verse alone, "Jude 3".
  const label = `${getLocalizedAbbrev(bookId, locale)} ${manyChapters ? `${currentChapter}:${currentVerse}` : currentVerse}`;

  const close = () => {
    setOpen(false);
    triggerRef.current?.focus();
  };

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label={t('bible.navigate', { place: label })}
        onClick={() => setOpen(true)}
        data-reading-pill=""
        className={look === 'header'
          ? 'inline-flex h-9 min-w-10 flex-1 items-center gap-1 text-sm font-bold text-gray-900 dark:text-white'
          : 'inline-flex min-h-12 items-center gap-2 rounded-full border border-gray-300 bg-white/90 pl-5 pr-4 text-base font-bold text-gray-900 shadow-lg shadow-gray-900/15 backdrop-blur-md transition dark:border-gray-600 dark:bg-gray-900/90 dark:text-white dark:shadow-black/40'}
      >
        <span className="truncate">{label}</span>
        <ChevronUpIcon className={`h-4 w-4 shrink-0 ${look === 'header' ? 'rotate-180' : ''}`} aria-hidden="true" />
      </button>
      {open ? (
        <BookNavigator
          start="chapters"
          bookId={bookId}
          bible={bible}
          currentChapter={currentChapter}
          currentVerse={currentVerse}
          text={text}
          locale={locale}
          wide={false}
          anchorRef={triggerRef}
          onClose={close}
          onOpen={(chosen, place, fromSearch) => { close(); onOpen(chosen, place, fromSearch); }}
        />
      ) : null}
    </>
  );
}

/**
 * The Bible being read, at the right edge of the book's line: the button names it short — the name the
 * app also puts after a copied verse (`bible.translations.<id>.short`) — and the list names every Bible
 * in full, in its own language, with its short name beside its language. Choosing one reads the same
 * place in it.
 */
export function TranslationPicker({ bible, wide, onPick, returnFocusRef }: { bible: BibleId; wide: boolean; onPick: (bible: BibleId) => void; returnFocusRef?: RefObject<HTMLButtonElement | null> }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const name = (id: BibleId) => t(`bible.translations.${id}.name`);
  const short = (id: BibleId) => t(`bible.translations.${id}.short`);

  const close = () => {
    setOpen(false);
    // A phone's text card may have folded while this portalled picker held focus.
    if (returnFocusRef) returnFocusRef.current?.focus({ preventScroll: true });
    else triggerRef.current?.focus();
  };

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        aria-haspopup="dialog"
        aria-expanded={open}
        // The shown short name leads the button's name, so a voice command saying what is seen finds it;
        // the full name follows it (WCAG «label in name», Codex review 02.11).
        aria-label={t('bible.changeTranslation', { translation: `${short(bible)} · ${name(bible)}` })}
        onClick={() => setOpen((value) => !value)}
        className={`inline-flex min-h-11 min-w-0 max-w-full items-center gap-1.5 rounded-xl border px-2.5 text-sm text-gray-600 transition hover:bg-gray-100 hover:text-gray-900 dark:text-gray-300 dark:hover:bg-gray-800 dark:hover:text-white ${triggerBorder(open)}`}
      >
        {/* The short name can surrender room while the surrounding layout keeps the action reachable. */}
        <span className="truncate">{short(bible)}</span>
        <ChevronDownIcon className="h-4 w-4 shrink-0" aria-hidden="true" />
      </button>
      <PickerWindow open={open} onClose={close} anchorRef={triggerRef} align="end" width={320} wide={wide} label={t('bible.chooseTranslation')}>
        <ul className="flex flex-col gap-1">
          {BIBLE_IDS.map((id) => {
            const isCurrent = id === bible;
            return (
              <li key={id}>
                <button
                  type="button"
                  autoFocus={isCurrent}
                  aria-current={isCurrent ? 'true' : undefined}
                  onClick={() => { close(); if (!isCurrent) onPick(id); }}
                  className={`flex min-h-14 w-full items-center justify-between gap-4 rounded-xl border px-3 py-2 text-left transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 ${isCurrent
                    ? 'border-indigo-300 bg-indigo-50 dark:border-indigo-500/60 dark:bg-indigo-950/50'
                    : 'border-transparent hover:bg-gray-100 dark:hover:bg-gray-800'}`}
                >
                  <span className="flex flex-col">
                    <span lang={BIBLES[id].language} className="text-[15px] font-semibold text-gray-900 dark:text-white">{name(id)}</span>
                    {/* The language in its own words, the short name in the reader's: the button's name is learnt here. */}
                    <span className="text-[13px] text-gray-500 dark:text-gray-400">
                      <span lang={BIBLES[id].language}>{t(`bible.translations.${id}.language`)}</span> · {short(id)}
                    </span>
                  </span>
                  {isCurrent ? <CheckIcon className="h-5 w-5 shrink-0 text-indigo-600 dark:text-indigo-300" aria-hidden="true" /> : null}
                </button>
              </li>
            );
          })}
        </ul>
      </PickerWindow>
    </>
  );
}
