'use client';

import { ChevronRight, Clock3 } from 'lucide-react';
import Link from 'next/link';
import { useMemo, useState, type MouseEvent } from 'react';

import { ListReadFeedback } from '@/components/ListReadFeedback';
import { Chip } from '@/components/ui/Chip';
import { isLiveCollectionDocument, useDataCollection } from '@/data-engine/react.client';
import { useLocalDayKey } from '@/hooks/useLocalDayKey';
import { useResolvedUid } from '@/hooks/useResolvedUid';
import { getLocalizedBookName } from '@/utils/bibleBooks';
import { bibleHref } from '@/utils/bibleLink';
import { BIBLES, type BibleId } from '@/utils/bibles';
import { parseDateOnlyAsLocalDate } from '@/utils/dateOnly';
import { replaceHistoryEntryState } from '@/utils/historyEntry';
import { listReadState, type ListReadState } from '@/utils/listReadState';
import { useTranslation } from '@locales/useTranslation';

import { BIBLE_MARKS } from '../marks/markStore';
import { PaintedVerse } from '../marks/PaintedVerse';
import { USAGE_KIND_LOOK } from '../usageKinds';
import { useBookTextsState } from '../useBookTexts';
import { badgeLabel } from '../useBookUsage';

import { RECENT_IN_BIBLE_HREF } from './BibleListSwitch';
import { latestLines, recentInBible, type MarksDocument, type RecentChapter, type RecentLine } from './recentPlaces';

import type { StudyNote } from '@/models/models';
import type { AppLocale } from '@/utils/appLocale';
import type { BookText } from '@/utils/bibleText';

const HOME_CHAPTERS = 3;
const HOME_LINES = 2;
const LIST_LINES = 6;
/** The list grows by this many chapters: each brings its book's text. */
const LIST_PAGE = 20;

/** A book's text; 'failed' — it did not come and comes by itself when the server is in reach; nothing — on its way. */
type Text = BookText | 'failed' | undefined;
type Texts = (entry: Pick<RecentChapter, 'bible' | 'book'>) => Text;
/** How many chapters the list showed, on its own history entry: Back returns to the row it was left from. */
const SHOWN_KEY = 'recentInBibleShown';

/** The recent places of the signed-in person, from the lists this device keeps: they open without a network too. */
export function useRecentInBible(locale: AppLocale): { chapters: RecentChapter[]; readState: ListReadState } {
  const { uid } = useResolvedUid();
  const marks = useDataCollection(uid ? BIBLE_MARKS : null);
  const notes = useDataCollection(uid ? 'studyNotes' : null);
  const markDocuments = marks.state?.documents, noteDocuments = notes.state?.documents;
  const chapters = useMemo(() => {
    const own = <T,>(documents: typeof markDocuments): T[] => (documents ?? []).filter(isLiveCollectionDocument)
      .flatMap((row) => (row.value.userId === uid ? [{ ...row.value, id: row.resource.id } as T] : []));
    return recentInBible(own<MarksDocument>(markDocuments), own<StudyNote>(noteDocuments), locale);
  }, [locale, markDocuments, noteDocuments, uid]);
  const source = ({ state, loading, error }: typeof marks) => ({ loading, error, complete: state?.complete === true });
  return { chapters, readState: listReadState(source(marks), source(notes)) };
}

/** The texts behind the marks shown, each book in the translation it was marked in. */
function useRecentTexts(entries: readonly RecentChapter[]): Texts {
  const books = (bible: BibleId) => entries.filter((entry) => entry.bible === bible && entry.lines.some(({ kind }) => kind === 'marks')).map(({ book }) => book);
  const rst = useBookTextsState(books('rst'), 'rst');
  const ubio = useBookTextsState(books('ubio'), 'ubio');
  const kjv = useBookTextsState(books('kjv'), 'kjv');
  return ({ bible, book }) => {
    const { texts, refused } = { rst, ubio, kjv }[bible];
    return texts.get(book) ?? (refused.has(book) ? 'failed' : undefined);
  };
}

function useDayWords(locale: AppLocale) {
  const { t } = useTranslation();
  const todayKey = useLocalDayKey();
  return (day: string | null): { name: string; date: string } => {
    const date = parseDateOnlyAsLocalDate(day), today = parseDateOnlyAsLocalDate(todayKey);
    if (!date || !today) return { name: t('bible.recent.earlier'), date: t('bible.recent.noDay') };
    const written = new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'long', ...(date.getFullYear() !== today.getFullYear() && { year: 'numeric' as const }) }).format(date);
    const ago = Math.round((today.getTime() - date.getTime()) / 86_400_000);
    if (ago === 0) return { name: t('dashboardHome.time.today'), date: written };
    if (ago === 1) return { name: t('dashboardHome.time.yesterday'), date: written };
    if (ago < 0 || ago > 6) return { name: written, date: '' };
    const weekday = new Intl.DateTimeFormat(locale, { weekday: 'long' }).format(date);
    return { name: weekday.charAt(0).toLocaleUpperCase(locale) + weekday.slice(1), date: written };
  };
}

function Line({ line, entry, text, clamp }: { line: RecentLine; entry: RecentChapter; text: Text; clamp: boolean }) {
  const { t } = useTranslation();
  const place = line.kind === 'marks' ? `${entry.chapter}:${line.verse}` : badgeLabel(line.passage, entry.bible, entry.book);
  return (
    <span className="flex items-baseline gap-2.5">
      <span className="w-12 shrink-0 break-words text-[13px] text-gray-500 dark:text-gray-400">{place}</span>
      {line.kind === 'marks' ? (
        <span lang={BIBLES[entry.bible].language} className={`min-w-0 flex-1 font-serif text-base leading-6 text-gray-800 dark:text-gray-100 ${clamp ? 'line-clamp-2' : ''}`}>
          {text === 'failed' ? <span className="font-sans text-sm text-gray-600 dark:text-gray-300">{t('bible.placeTextFailed')}</span> : text
            ? <PaintedVerse raw={text.chapters[entry.chapter - 1]?.[line.verse - 1] ?? ''} marks={line.marks} markedOnly />
            : <span aria-hidden="true" className="inline-block h-4 w-3/4 animate-pulse rounded bg-gray-200 align-middle dark:bg-gray-700" />}
        </span>
      ) : (
        <span className="flex min-w-0 flex-1 flex-wrap items-center gap-x-2 gap-y-1">
          {line.text ? <span className={`min-w-0 break-words text-[15px] font-semibold leading-snug text-gray-900 dark:text-gray-100 ${clamp ? 'line-clamp-1' : 'line-clamp-2'}`}>{line.text}</span> : null}
          <Chip size="sm" tone={line.kind === 'analysis' ? USAGE_KIND_LOOK.analysis.tone : USAGE_KIND_LOOK.comment.tone}>
            {t(line.kind === 'paragraph' ? 'comment.kind.paragraph' : USAGE_KIND_LOOK[line.kind].wordKey)}
          </Chip>
        </span>
      )}
    </span>
  );
}

function ChapterRow({ entry, lines, text, reading, locale, day, from, clamp = false, onOpenHref, className = '' }: {
  entry: RecentChapter;
  lines: RecentLine[];
  text: Text;
  /** The Bible this device reads: another one is named, and opened for this visit only. */
  reading: BibleId;
  locale: AppLocale;
  day?: string;
  from: string;
  clamp?: boolean;
  onOpenHref?: (href: string) => void;
  className?: string;
}) {
  const { t } = useTranslation();
  const href = bibleHref({ book: entry.book, chapter: entry.chapter, fromVerse: lines[0].verse, bible: entry.bible },
    { locale, from, ...(entry.bible !== reading && { visitBible: entry.bible }) }) ?? '/bible';
  const open = (event: MouseEvent) => {
    if (!onOpenHref || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    onOpenHref(href);
  };
  const title = entry.book === 'Psalms' ? t('bible.psalm', { number: entry.chapter }) : `${getLocalizedBookName(entry.book, locale)} ${entry.chapter}`;
  const left = entry.lines.length - lines.length;
  return (
    <Link
      href={href}
      onClick={open}
      className={`flex gap-3 rounded-lg px-2.5 py-3 transition hover:bg-indigo-100/60 focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-indigo-500 dark:hover:bg-indigo-900/40 ${className}`}
    >
      <span className="flex min-w-0 flex-1 flex-col gap-1.5">
        <span className="flex items-baseline justify-between gap-2">
          <span className="min-w-0 text-sm font-semibold text-indigo-700 dark:text-indigo-300">
            {title}
            {entry.bible !== reading ? <span className="ml-2 text-xs font-normal text-gray-500 dark:text-gray-400">{t(`bible.translations.${entry.bible}.short`)}</span> : null}
          </span>
          {day ? <span className="shrink-0 text-[13px] text-gray-500 dark:text-gray-400">{day}</span> : null}
        </span>
        {lines.map((line) => <Line key={line.id} line={line} entry={entry} text={text} clamp={clamp} />)}
        {left > 0 ? <span className="pl-[58px] text-[13px] text-gray-500 dark:text-gray-400">{t('bible.recent.more', { count: left })}</span> : null}
      </span>
      <ChevronRight aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0 text-gray-400" />
    </Link>
  );
}

/**
 * Home's block: the last chapters, two on a phone, up to three where there is room. A person with nothing marked yet sees no
 * block at all.
 */
export function RecentInBibleHome({ recent, reading, locale, className = '' }: {
  recent: ReturnType<typeof useRecentInBible>; reading: BibleId; locale: AppLocale; className?: string;
}) {
  const { t } = useTranslation();
  const dayWords = useDayWords(locale);
  const entries = recent.chapters.slice(0, HOME_CHAPTERS);
  const texts = useRecentTexts(entries);
  if (!entries.length) return null;
  return (
    <section aria-label={t('bible.recent.title')} className={`rounded-lg border border-indigo-500 bg-indigo-50/60 shadow-sm dark:border-indigo-600/80 dark:bg-indigo-950/30 ${className}`}>
      <div className="flex items-center justify-between gap-2 border-b border-gray-100 py-1 pl-4 pr-2 dark:border-gray-800">
        <h2 className="flex min-w-0 items-center gap-2 text-sm font-semibold text-gray-950 dark:text-white">
          <Clock3 aria-hidden="true" className="h-4 w-4 shrink-0" />
          {t('bible.recent.title')}
        </h2>
        <Link href={RECENT_IN_BIBLE_HREF} className="inline-flex min-h-11 shrink-0 items-center gap-1 rounded-md px-2 text-xs font-medium text-indigo-700 transition hover:bg-indigo-100 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 dark:text-indigo-300 dark:hover:bg-indigo-900/40">
          {t('bible.recent.all')}
          <ChevronRight aria-hidden="true" className="h-3.5 w-3.5" />
        </Link>
      </div>
      <div className="grid divide-y divide-gray-100 p-1.5 sm:grid-cols-2 sm:divide-x sm:divide-y-0 lg:grid-cols-3 dark:divide-gray-800">
        {entries.map((entry, index) => (
          <ChapterRow key={entry.key} entry={entry} lines={latestLines(entry.lines, HOME_LINES)} text={texts(entry)} reading={reading} locale={locale}
            day={dayWords(entry.day).name} from="/dashboard" clamp className={index === 2 ? 'hidden lg:flex' : ''} />
        ))}
      </div>
    </section>
  );
}

/** The Bible's "Recent": every chapter by its day, the ones with no day at the end. */
export function RecentInBibleList({ bible, locale, onOpenHref }: { bible: BibleId; locale: AppLocale; onOpenHref?: (href: string) => void }) {
  const { t } = useTranslation();
  const dayWords = useDayWords(locale);
  const { chapters, readState } = useRecentInBible(locale);
  const [shown, setShown] = useState(() => {
    const kept = (window.history.state as Record<string, unknown> | null)?.[SHOWN_KEY];
    return typeof kept === 'number' ? kept : LIST_PAGE;
  });
  const showMore = () => {
    setShown(shown + LIST_PAGE);
    replaceHistoryEntryState({ [SHOWN_KEY]: shown + LIST_PAGE });
  };
  const entries = chapters.slice(0, shown);
  const texts = useRecentTexts(entries);
  const days = entries.reduce<{ day: string | null; entries: RecentChapter[] }[]>((groups, entry) => {
    const last = groups.at(-1);
    if (last && last.day === entry.day) last.entries.push(entry);
    else groups.push({ day: entry.day, entries: [entry] });
    return groups;
  }, []);
  return (
    <div className="flex min-w-0 flex-col gap-5">
      <ListReadFeedback state={readState} />
      {!entries.length && readState === 'ready' ? <p className="py-6 text-sm leading-6 text-gray-600 dark:text-gray-300">{t('bible.recent.empty')}</p> : null}
      {days.map(({ day, entries: ofDay }) => {
        const words = dayWords(day);
        return (
          <section key={day ?? 'undated'} aria-label={words.name} className="flex flex-col gap-1.5 lg:grid lg:grid-cols-[170px_minmax(0,1fr)] lg:gap-5">
            <div className="lg:pt-3.5">
              <h2 className="text-sm font-bold text-gray-900 dark:text-white">{words.name}</h2>
              {words.date ? <p className="text-[13px] leading-5 text-gray-500 dark:text-gray-400">{words.date}</p> : null}
            </div>
            <div className="divide-y divide-gray-100 rounded-2xl border border-gray-200 bg-white px-2 py-1 dark:divide-gray-800 dark:border-gray-700 dark:bg-gray-900">
              {ofDay.map((entry) => (
                <ChapterRow key={entry.key} entry={entry} lines={latestLines(entry.lines, LIST_LINES)} text={texts(entry)} reading={bible} locale={locale}
                  from={RECENT_IN_BIBLE_HREF} onOpenHref={onOpenHref} />
              ))}
            </div>
          </section>
        );
      })}
      {chapters.length > shown ? (
        <button type="button" onClick={showMore}
          className="min-h-11 self-center rounded-xl border border-indigo-200 bg-indigo-50 px-5 text-sm font-semibold text-indigo-700 hover:bg-indigo-100 dark:border-indigo-500/40 dark:bg-indigo-950/40 dark:text-indigo-300 dark:hover:bg-indigo-900/50">
          {t('bible.recent.showMore')}
        </button>
      ) : null}
    </div>
  );
}
