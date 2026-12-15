'use client';

import { ChevronLeftIcon, ChevronRightIcon, MinusIcon, PlusIcon } from '@heroicons/react/24/outline';
import { useEffect, useMemo, useRef, useState, type MouseEvent, type ReactNode } from 'react';

import { useMediaQuery } from '@/hooks/useMediaQuery';
import { getLocalizedBookName } from '@/utils/bibleBooks';
import { BIBLES, type BibleId } from '@/utils/bibles';
import { referenceForSearchPlace } from '@/utils/bibleSearch/place';
import { verseWords, type BookText } from '@/utils/bibleText';
import { formatScriptureReference } from '@/utils/scriptureReference';
import { chapterCount, verseCount } from '@/utils/versification';
import { useTranslation } from '@locales/useTranslation';

import { useFoundVerses, type FoundPieces } from './search/useFoundVerses';

import type { FoundSearch } from './search/foundInBible';
import type { AppLocale } from '@/utils/appLocale';
import type { BibleSearchPlace as Place } from '@/utils/bibleSearch/place';

/** The verses chosen in the chapter: a run, or the chapter whole. */
export type ChosenVerses = { from: number; to: number; whole?: boolean };

type Mode = 'text' | 'numbers';

export type ChapterChoiceProps = {
  bookId: string;
  bible: BibleId;
  chapter: number;
  /** The book's text; null while it is on its way. */
  text: BookText | null;
  /** The text's last request was refused (no network, the book not kept): the numbers still choose. */
  refused?: boolean;
  /** The door takes one verse (a comment moved keeps its own length): no run and no chapter whole to choose. */
  single?: boolean;
  locale: AppLocale;
  wide: boolean;
  /**
   * What is chosen, held by the window: it stays while a word is typed in the search line above (the chapter leaves the
   * window then and comes back). Chosen on the way in — a place typed, a verse found — it stands in the middle of the window.
   */
  chosen: ChosenVerses | null;
  onChosen: (chosen: ChosenVerses | null) => void;
  /** The search the chapter was opened from: its verses' numbers ringed, its words marked. */
  found: FoundSearch | null;
  /** The door's word for its choice: «Вставить место Писания», «Сюда». */
  actionLabel: string;
  /** «‹ К поиску», «‹ Главы» or «‹ Все книги» for a book of one chapter. */
  back: { label: string; onClick: () => void } | null;
  onChapter: (chapter: number) => void;
  /** The one act that hands the place to the door. */
  onChoose: (place: Place) => void;
  /** The chapter's verse numbers, drawn by the window's own grid. */
  renderNumbers: (props: { count: number; current?: number; onPick: (verse: number) => void }) => ReactNode;
};

/** A row lit as the reader lights a chosen verse (`BookRibbon` CHOSEN_CLASSES), a run drawn as one block. */
const CHOSEN_ROW = 'bg-[#dfe3fc] dark:bg-[#2c3566]';
const ROW_IDLE = 'hover:bg-gray-100 dark:hover:bg-gray-800/70';
/** A found verse is told by its number, ringed in amber, as in the reader (`BookRibbon` FOUND_NUMBER_CLASSES). */
const FOUND_NUMBER = 'inline-block rounded-full px-1 font-bold text-amber-700 ring-[1.5px] ring-amber-500 dark:text-amber-300 dark:ring-amber-400';
const SEGMENT = 'inline-flex h-9 items-center rounded-[10px] px-3 text-sm font-medium transition';
const CHIP = 'inline-flex h-8 items-center gap-1 rounded-lg border border-gray-300 bg-white px-2.5 text-[13px] font-medium text-gray-800 transition hover:bg-gray-50 dark:border-gray-600 dark:bg-gray-900 dark:text-gray-100 dark:hover:bg-gray-800';
const ICON_BUTTON = 'inline-flex h-10 w-10 items-center justify-center rounded-xl border border-gray-200 text-gray-600 transition hover:bg-gray-100 disabled:invisible dark:border-gray-700 dark:text-gray-300 dark:hover:bg-gray-800';
const SECONDARY = 'inline-flex h-9 items-center justify-center rounded-[10px] border border-gray-300 bg-white px-3.5 text-sm font-medium text-gray-800 transition hover:bg-gray-50 dark:border-gray-600 dark:bg-gray-900 dark:text-gray-100 dark:hover:bg-gray-800';

const cornersOf = (chosen: boolean, before: boolean, after: boolean) => {
  if (!chosen || (!before && !after)) return 'rounded-lg';
  if (before && after) return 'rounded-none';
  return before ? 'rounded-b-lg' : 'rounded-t-lg';
};

const runOf = (chosen: ChosenVerses | null) => (verse: number) => Boolean(chosen && verse >= chosen.from && verse <= chosen.to);

/**
 * ONE CHAPTER TO CHOOSE FROM, READ AS TEXT (the owner, 2026-12-14: «открыть главу целиком, читать пронумерованные стихи и
 * контекст, выбрать нужный по тексту и затем явно вставить»). Pressing a verse only chooses it: a neighbour pressed takes
 * the choice over, so Proverbs 21:14 pressed for 21:13 is mended by pressing 21:13. The place leaves the window by the
 * door's own button under the text, never by a press on a verse. The numbers stay one press away as a quick way in; a
 * number pressed chooses its verse in the text.
 */
export function ChapterChoice(props: ChapterChoiceProps) {
  const { bookId, bible, chapter, text, chosen, onChosen, found, renderNumbers } = props;
  const { t } = useTranslation();
  const [mode, setMode] = useState<Mode>('text');
  const [sightOf, setSightOf] = useState<number | null>(chosen && !chosen.whole ? chosen.from : null);
  const verses = text?.chapters[chapter - 1] ?? null;
  // From the Bible's numbering, not the text: the numbers choose while the text is on its way or did not come.
  const count = verses?.length ?? verseCount(bible, bookId, chapter);

  const foundVerses = useFoundVerses(found, bible);
  const foundHere = useMemo(() => {
    const here = new Set((foundVerses?.verses ?? []).filter((verse) => verse.bookId === bookId && verse.chapter === chapter).map((verse) => verse.verse));
    return { has: (verse: number) => here.has(verse), piecesOf: foundVerses?.piecesOf ?? null };
  }, [foundVerses, bookId, chapter]);

  const showMode = (next: Mode) => {
    setMode(next);
    if (next === 'text' && chosen && !chosen.whole) setSightOf(chosen.from);
  };
  const pickNumber = (verse: number) => {
    onChosen({ from: verse, to: verse });
    setMode('text');
    setSightOf(verse);
  };

  // The chapter whole needs no text: its numbers are the Bible's (a reference is put in when the text did not come).
  const whole = props.single ? null : <WholeButton {...props} count={count} />;
  let body: ReactNode;
  if (mode === 'numbers') {
    body = (
      <div className="pt-3">
        {renderNumbers({ count, current: chosen && !chosen.whole ? chosen.from : undefined, onPick: pickNumber })}
        {whole ? <div className="pt-3">{whole}</div> : null}
      </div>
    );
  } else if (!verses && props.refused) {
    body = (
      <div role="status" className="px-1 pt-4 text-sm text-gray-600 dark:text-gray-300">
        <p>{t('bible.choose.textRefused')}</p>
        <div className="mt-3 flex flex-wrap gap-2">
          <button type="button" onClick={() => setMode('numbers')} className={SECONDARY}>{t('bible.choose.numbers')}</button>
          {whole}
        </div>
      </div>
    );
  } else if (!verses) body = <p role="status" className="px-1 pt-4 text-sm text-gray-500 dark:text-gray-400">{t('bible.loading')}</p>;
  else body = <ChapterVerses {...props} verses={verses} marks={foundHere} sightOf={sightOf} onSeen={() => setSightOf(null)} />;

  return (
    <>
      <ChapterHead {...props} count={count} mode={mode} onMode={showMode} />
      {body}
      <ChoiceBar {...props} verses={verses} mode={mode} />
    </>
  );
}

/** «‹ К поиску · Притчи 21 · 31 стих · Текст | Номера · ‹ ›» — it stays under the search line while the chapter scrolls. */
function ChapterHead({ bookId, bible, chapter, locale, wide, back, onChapter, count, mode, onMode }: ChapterChoiceProps & { count: number; mode: Mode; onMode: (mode: Mode) => void }) {
  const { t } = useTranslation();
  const chapters = chapterCount(bible, bookId);
  const psalms = bookId === 'Psalms';
  const name = getLocalizedBookName(bookId, locale);
  const title = chapters === 1 ? name : psalms ? t('bible.psalm', { number: chapter }) : `${name} ${chapter}`;
  const chapterLabel = (number: number) => t(psalms ? 'bible.psalm' : 'bible.chapter', { number });
  return (
    // Under the line by its measured height (`BibleSearch`, `--bible-line-height`): a focused line on a phone grows its signs' bar.
    <div className={`sticky z-[5] -mx-1 flex flex-wrap items-center gap-x-3 gap-y-2 border-b border-gray-100 bg-white px-1 pb-3 pt-1 dark:border-gray-800 dark:bg-gray-900 ${wide ? 'top-[var(--bible-line-height,56px)]' : 'top-[var(--bible-line-height,52px)]'}`}>
      {back ? (
        <button type="button" onClick={back.onClick} className="inline-flex min-h-11 items-center gap-1.5 rounded-xl border border-gray-200 px-3 text-sm font-medium text-indigo-700 transition hover:bg-indigo-50 dark:border-gray-700 dark:text-indigo-300 dark:hover:bg-indigo-950/40">
          <ChevronLeftIcon className="h-4 w-4" aria-hidden="true" />
          {back.label}
        </button>
      ) : null}
      <span className="text-[17px] font-bold text-gray-900 dark:text-white">{title}</span>
      <span className="text-sm text-gray-500 dark:text-gray-400">{t('bible.verseCount', { count })}</span>
      <span className="ml-auto flex items-center gap-1.5">
        <span role="group" aria-label={t('bible.choose.view')} className="inline-flex rounded-xl border border-gray-200 p-0.5 dark:border-gray-700">
          {(['text', 'numbers'] as const).map((each) => (
            <button
              key={each}
              type="button"
              aria-pressed={mode === each}
              onClick={() => onMode(each)}
              className={`${SEGMENT} ${mode === each ? 'bg-gray-100 text-gray-900 dark:bg-gray-700 dark:text-white' : 'text-gray-500 hover:text-gray-800 dark:text-gray-400 dark:hover:text-gray-200'}`}
            >
              {t(each === 'text' ? 'bible.choose.text' : 'bible.choose.numbers')}
            </button>
          ))}
        </span>
        {chapters > 1 ? (
          <>
            <button type="button" disabled={chapter <= 1} onClick={() => onChapter(chapter - 1)} aria-label={chapterLabel(chapter - 1)} title={chapterLabel(chapter - 1)} className={ICON_BUTTON}>
              <ChevronLeftIcon className="h-4 w-4" aria-hidden="true" />
            </button>
            <button type="button" disabled={chapter >= chapters} onClick={() => onChapter(chapter + 1)} aria-label={chapterLabel(chapter + 1)} title={chapterLabel(chapter + 1)} className={ICON_BUTTON}>
              <ChevronRightIcon className="h-4 w-4" aria-hidden="true" />
            </button>
          </>
        ) : null}
      </span>
    </div>
  );
}

/** «Взять всю главу»: the chapter whole is chosen, to be handed over by the door's button. */
function WholeButton({ bookId, bible, onChosen, count }: Pick<ChapterChoiceProps, 'bookId' | 'bible' | 'onChosen'> & { count: number }) {
  const { t } = useTranslation();
  const label = chapterCount(bible, bookId) === 1 ? 'bible.choose.wholeBook' : bookId === 'Psalms' ? 'bible.choose.wholePsalm' : 'bible.choose.wholeChapter';
  return <button type="button" onClick={() => onChosen({ from: 1, to: count, whole: true })} className={SECONDARY}>{t(label)}</button>;
}

type FoundHere = { has: (verse: number) => boolean; piecesOf: ((text: string) => FoundPieces) | null };

/** The chapter's verses, each a press that chooses it; a found verse's number ringed and its words marked. */
function ChapterVerses({ bookId, bible, chapter, wide, single, chosen, onChosen, onChapter, verses, marks, sightOf, onSeen }: ChapterChoiceProps & { verses: readonly string[]; marks: FoundHere; sightOf: number | null; onSeen: () => void }) {
  const { t } = useTranslation();
  const finePointer = useMediaQuery('(pointer: fine)', false);
  const rows = useRef(new Map<number, HTMLElement>());
  const chapters = chapterCount(bible, bookId);
  const psalms = bookId === 'Psalms';
  const isChosen = runOf(chosen);

  // The verse chosen on the way in, and a number pressed, stand in the middle of the window, their neighbours around.
  // The line or tile that opened the chapter has left the window with the focus in it: the focus goes to that verse.
  useEffect(() => {
    if (sightOf === null) return;
    const row = rows.current.get(sightOf);
    row?.scrollIntoView?.({ block: 'center' });
    if (row && (!document.activeElement || document.activeElement === document.body)) row.focus({ preventScroll: true });
    onSeen();
  }, [sightOf, onSeen]);

  const press = (verse: number, event: MouseEvent) => {
    // A run on a computer: Shift and a press, as text is selected.
    if (event.shiftKey && finePointer && !single && chosen && !chosen.whole) onChosen({ from: Math.min(chosen.from, verse), to: Math.max(chosen.to, verse) });
    else onChosen({ from: verse, to: verse });
  };

  return (
    <div className="pt-2" lang={BIBLES[bible].language}>
      {verses.map((raw, index) => {
        const verse = index + 1;
        const on = isChosen(verse);
        const words = verseWords(raw);
        const pieces = marks.has(verse) && marks.piecesOf ? marks.piecesOf(words) : null;
        return (
          <button
            key={verse}
            ref={(element) => { if (element) rows.current.set(verse, element); else rows.current.delete(verse); }}
            type="button"
            data-chapter-verse={verse}
            aria-pressed={on}
            onClick={(event) => press(verse, event)}
            className={`flex w-full gap-2 px-2 py-1.5 text-left transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 ${cornersOf(on, isChosen(verse - 1), isChosen(verse + 1))} ${on ? CHOSEN_ROW : ROW_IDLE}`}
          >
            <span className={`w-7 shrink-0 select-none pt-[0.3rem] text-right text-xs font-semibold tabular-nums ${on ? 'text-indigo-700 dark:text-indigo-200' : 'text-gray-500 dark:text-gray-400'}`}>
              <span className={pieces ? FOUND_NUMBER : undefined}>{verse}</span>
            </span>
            <span className={`min-w-0 flex-1 font-serif leading-[1.65] ${wide ? 'text-[18px]' : 'text-[17px]'} ${on ? 'text-gray-950 dark:text-white' : 'text-gray-800 dark:text-gray-100'}`}>
              {pieces
                ? pieces.map((piece, at) => (piece.lit
                  ? <mark key={at} className="bg-transparent font-semibold text-gray-950 dark:text-white">{piece.text}</mark>
                  : <span key={at}>{piece.text}</span>))
                : words}
            </span>
          </button>
        );
      })}
      <div className="flex flex-wrap items-center gap-2 pb-1 pt-3">
        {single ? null : <WholeButton bookId={bookId} bible={bible} onChosen={onChosen} count={verses.length} />}
        {chapter < chapters ? (
          <button type="button" onClick={() => onChapter(chapter + 1)} className="inline-flex h-9 items-center justify-center gap-1 rounded-[10px] px-3 text-sm font-medium text-indigo-700 transition hover:bg-indigo-50 dark:text-indigo-300 dark:hover:bg-indigo-950/40">
            {t(psalms ? 'bible.psalm' : 'bible.chapter', { number: chapter + 1 })}
            <ChevronRightIcon className="h-4 w-4" aria-hidden="true" />
          </button>
        ) : null}
      </div>
    </div>
  );
}

/**
 * Under the text, always in sight: what is chosen, its run widened or narrowed, and the door's button. Its negative
 * edges cover the window's padding, so the text never shows beneath it.
 */
function ChoiceBar({ bookId, bible, chapter, locale, wide, single, chosen, onChosen, actionLabel, onChoose, verses, mode }: ChapterChoiceProps & { verses: readonly string[] | null; mode: Mode }) {
  const { t } = useTranslation();
  const count = verses?.length ?? verseCount(bible, bookId, chapter);
  const edges = wide
    ? '-bottom-4 -mx-4 px-4 pb-4 sm:-bottom-5 sm:-mx-5 sm:px-5 sm:pb-5'
    : '-mx-4 bottom-[calc(-1.75rem-env(safe-area-inset-bottom))] px-4 pb-[calc(1.75rem+env(safe-area-inset-bottom))]';
  if (!chosen) {
    return (
      <div className={`sticky z-[5] mt-3 border-t border-gray-200 bg-white pt-3 dark:border-gray-700 dark:bg-gray-900 ${edges}`}>
        <p className="text-sm text-gray-500 dark:text-gray-400">{mode === 'numbers' ? t('bible.choose.numbersHint') : t('bible.choose.textHint', { action: actionLabel })}</p>
      </div>
    );
  }
  const place: Place = chosen.whole ? { chapter, verse: 1 } : { chapter, verse: chosen.from, toVerse: chosen.to };
  const name = formatScriptureReference(referenceForSearchPlace(bible, bookId, place), { locale, bible, style: 'long' }).replace(/(\d)-(?=\d)/g, '$1–');
  const words = verses && !chosen.whole ? verses.slice(chosen.from - 1, chosen.to).map(verseWords).join(' ') : '';
  return (
    <div className={`sticky z-[5] mt-3 border-t border-gray-200 bg-white pt-3 dark:border-gray-700 dark:bg-gray-900 ${edges}`}>
      <div className={wide ? 'flex items-end gap-4' : 'flex flex-col gap-2.5'}>
        <div className="min-w-0 flex-1">
          <p className="text-sm font-semibold text-gray-900 dark:text-white" aria-live="polite">
            {chosen.whole ? `${t('bible.choose.wholeChosen', { place: name })} · ${t('bible.verseCount', { count })}` : name}
          </p>
          {/* On a phone the chosen verse is lit in the text right above; the bar keeps to the place and the button. */}
          {wide && words ? <p lang={BIBLES[bible].language} className="mt-0.5 line-clamp-2 font-serif text-[15px] leading-snug text-gray-700 dark:text-gray-300">{words}</p> : null}
          <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
            {!single && !chosen.whole && chosen.to < count ? (
              <button type="button" onClick={() => onChosen({ from: chosen.from, to: chosen.to + 1 })} aria-label={t('bible.choose.addVerseLabel', { number: chosen.to + 1 })} className={CHIP}>
                <PlusIcon className="h-3.5 w-3.5" aria-hidden="true" />
                {t('bible.choose.verse', { number: chosen.to + 1 })}
              </button>
            ) : null}
            {!chosen.whole && chosen.to > chosen.from ? (
              <button type="button" onClick={() => onChosen({ from: chosen.from, to: chosen.to - 1 })} aria-label={t('bible.choose.dropVerseLabel', { number: chosen.to })} className={CHIP}>
                <MinusIcon className="h-3.5 w-3.5" aria-hidden="true" />
                {t('bible.choose.verse', { number: chosen.to })}
              </button>
            ) : null}
            <button type="button" onClick={() => onChosen(null)} className="inline-flex h-8 items-center rounded-lg px-2 text-[13px] font-medium text-gray-500 transition hover:bg-gray-100 hover:text-gray-800 dark:text-gray-400 dark:hover:bg-gray-800 dark:hover:text-gray-200">
              {t('bible.choose.clear')}
            </button>
          </div>
        </div>
        <button
          type="button"
          onClick={() => onChoose(place)}
          className={`inline-flex shrink-0 items-center justify-center rounded-[10px] bg-indigo-600 px-4 text-[15px] font-semibold text-white transition hover:bg-indigo-500 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 focus-visible:ring-offset-2 dark:focus-visible:ring-offset-gray-900 ${wide ? 'h-11' : 'h-12 w-full'}`}
        >
          {actionLabel}
        </button>
      </div>
    </div>
  );
}
