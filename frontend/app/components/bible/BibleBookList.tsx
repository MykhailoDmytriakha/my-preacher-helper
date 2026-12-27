'use client';

import { useCallback, useEffect } from 'react';

import { useMediaQuery } from '@/hooks/useMediaQuery';
import { resolveAppLocale } from '@/utils/appLocale';
import { getLocalizedAbbrev } from '@/utils/bibleBooks';
import { bookIdFromSlug, bookSlug } from '@/utils/bibleText';
import { placeIn } from '@/utils/versification';
import { useTranslation } from '@locales/useTranslation';

import { BesideCloseButton } from './beside/BesideCloseButton';
import { insideBeside } from './beside/frame';
import { BookOnList, TranslationPicker } from './BiblePicker';
import { BookGroupsHelp } from './BookGroupsHelp';
import { booksOf } from './bookOrder';
import { GroupBooks } from './GroupBooks';
import { useTrailOnList } from './PlaceTrail';
import { usePlaceTrail } from './placeTrailStore';
import { BibleListSwitch, type BibleListView } from './recent/BibleListSwitch';
import { RecentInBibleList } from './recent/RecentInBible';
import { BibleSearch } from './search/BibleSearch';
import { askForList, foundKey, openedAlone, showFound, takeFoundBack } from './search/foundInBible';

import type { LastPlace } from './lastPlace';
import type { BibleId } from '@/utils/bibles';
import type { BibleSearchPlace } from '@/utils/bibleSearch/place';


type BibleBookListProps = {
  /** The Bible read: its order of books, and the numbering "Continue" is said in. */
  bible: BibleId;
  lastPlace: LastPlace | null;
  /** A book, at a place; `toVerse` lights a verse found by the search line. */
  onOpen: (slug: string, place?: BibleSearchPlace) => void;
  onChangeBible: (bible: BibleId) => void;
  /** What stands under the search line: the books, or the places marked and written on lately. */
  view?: BibleListView;
  onView?: (view: BibleListView) => void;
  /** An address inside the Bible, opened without leaving this page (a recent place). */
  onOpenHref?: (href: string) => void;
};

export function BibleBookList({ bible, lastPlace, onOpen, onChangeBible, view = 'books', onView, onOpenHref }: BibleBookListProps) {
  const { t, language: interfaceLanguage } = useTranslation();
  const locale = resolveAppLocale(interfaceLanguage);
  // Reloaded here, the found verses kept beside the text are there when he comes to it.
  useEffect(takeFoundBack, []);
  const lastBookId = lastPlace ? bookIdFromSlug(lastPlace.slug) : undefined;
  // "Continue" in the Bible read now, even when the place was left in another one.
  const continueAt = lastPlace && lastBookId
    ? (lastPlace.bible === bible ? lastPlace : placeIn(bible, lastPlace.bible, { book: lastBookId, chapter: lastPlace.chapter, verse: lastPlace.verse }))
    : null;
  const recent = view === 'recent';
  const wide = useMediaQuery('(min-width: 768px)', false);
  const trail = usePlaceTrail();
  const openTrailLink = useCallback((book: string, place: { chapter: number; verse: number }) => onOpen(bookSlug(book), place), [onOpen]);
  const trailOnList = useTrailOnList({ trail, bible, locale, onOpen: openTrailLink });

  const testaments = booksOf(bible).map((testament) => ({
    ...testament,
    title: t(testament.key === 'old' ? 'bible.oldTestament' : 'bible.newTestament'),
  }));

  return (
    <div className={`mx-auto flex w-full ${trailOnList.pageWidth} flex-col gap-6`}>
      {/* The translation at the right edge, where the reader's line has it; "Books / Recent" in the middle (the owner's arrow
          on the canvas, 2026-12-25). On a phone the page's name already stands in the bar above, so the switch takes its room. */}
      <div className={`relative flex items-center gap-3 ${insideBeside() ? 'flex-wrap' : ''}`}>
        <h1 className="sr-only text-2xl font-extrabold tracking-tight text-gray-900 sm:not-sr-only sm:text-3xl dark:text-white">{t('bible.title')}</h1>
        {onView ? <BibleListSwitch view={view} onView={onView} /> : null}
        <span className="ml-auto flex min-w-0">
          <TranslationPicker bible={bible} wide={wide} onPick={onChangeBible} />
        </span>
        <BesideCloseButton className="-ml-2" />
      </div>

      {/* THE ONE LINE (canvas v58): a place or words, «где + что». While it holds words, what it found
          stands in place of the page below. The line, the trail and the Testaments share the page's two edges. */}
      <BibleSearch
        bible={bible}
        locale={locale}
        wide={wide}
        surface="page"
        overReload="line"
        livesOn
        // Beside a page it comes with somebody writing there: the cursor stays theirs.
        autoFocus={wide && !insideBeside()}
        onOpen={({ bookId, ...place }, fromSearch) => {
          // A verse of a search opens alone from here: a search kept beside the text in the reader is put away.
          openedAlone(bible, fromSearch, foundKey(bookId, place.chapter, place.verse));
          onOpen(bookSlug(bookId), place);
        }}
        // «Все N — в Библии» from the Bible's own line too: the reader opens at the first found verse and keeps the whole
        // search at every width (`search/useFoundInReader.tsx`; the owner's report from the open Fold, 2026-11-30: «Не
        // сработал поиск и жёлтая иконка» — the line on this page offered no yellow button).
        onOpenFound={(search, { bookId, chapter, verse }) => {
          if (search.words) askForList();
          showFound({ bible, ...search }, foundKey(bookId, chapter, verse));
          onOpen(bookSlug(bookId), { chapter, verse });
        }}
      >
        <div className="mt-6 flex flex-col gap-6">
          {/* Where the person has been, the place they stopped lit; "Continue" only for a device with no trail yet. */}
          {trail.links.length > 0 ? (recent ? null : trailOnList.above) : recent ? null : lastPlace && continueAt ? (
            <div>
              <button
                type="button"
                onClick={() => onOpen(lastPlace.slug, { chapter: continueAt.chapter, verse: continueAt.verse })}
                className="inline-flex min-h-11 items-center rounded-full border border-indigo-200 bg-indigo-50 px-4 text-sm font-semibold text-indigo-700 transition hover:bg-indigo-100 dark:border-indigo-500/40 dark:bg-indigo-950/40 dark:text-indigo-300 dark:hover:bg-indigo-900/40"
              >
                {t('bible.continueReading', { place: `${getLocalizedAbbrev(lastBookId as string, locale)} ${continueAt.chapter}:${continueAt.verse}` })}
              </button>
            </div>
          ) : null}

          {/* From 1024 px the trail stands as a column left of the Testaments, in the margin that stood empty,
              as tall as they are; the hint stays under them. */}
          <div className={trailOnList.beside ? 'grid grid-cols-[auto_minmax(0,1fr)] gap-x-5 gap-y-3' : 'flex flex-col gap-3'}>
            {trailOnList.beside}
            {recent ? <RecentInBibleList bible={bible} locale={locale} onOpenHref={onOpenHref} /> : null}
            <div className={recent ? 'hidden' : 'grid gap-6 lg:grid-cols-2'}>
              {testaments.map((testament) => (
                <section
                  key={testament.key}
                  aria-label={testament.title}
                  className="flex flex-col gap-5 rounded-2xl border border-gray-200 bg-white p-5 sm:p-6 dark:border-gray-700 dark:bg-gray-900"
                >
                  {/* «?» — how to remember the order of its books; the parts of a group stand apart by colour. */}
                  <div className="flex items-center gap-2">
                    <h2 className="text-lg font-bold text-gray-900 dark:text-white">{testament.title}</h2>
                    <BookGroupsHelp testament={testament} wide={wide} />
                  </div>
                  {testament.groups.map((group) => (
                    <div key={group.key} className="flex flex-col gap-2">
                      <h3 className="text-xs font-semibold uppercase tracking-wide text-gray-500 dark:text-gray-400">
                        {t(`bible.groups.${group.key}`)}
                      </h3>
                      {/* A press: its chapters, then a chapter's verses; a hold: the book at its start — as in the reader. */}
                      <GroupBooks
                        group={group}
                        renderBook={(bookId, part) => (
                          <BookOnList
                            bookId={bookId}
                            bible={bible}
                            locale={locale}
                            wide={wide}
                            tone={part}
                            here={bookId === lastBookId && continueAt ? { chapter: continueAt.chapter, verse: continueAt.verse } : undefined}
                            onOpen={(book, place) => onOpen(bookSlug(book), place)}
                          />
                        )}
                      />
                    </div>
                  ))}
                </section>
              ))}
            </div>
            <p className={`${recent ? 'hidden ' : ''}${trailOnList.beside ? 'col-start-2 ' : ''}text-[13px] leading-5 text-gray-500 dark:text-gray-400`}>{t('bible.holdBookHint')}</p>
          </div>
        </div>
      </BibleSearch>
    </div>
  );
}
