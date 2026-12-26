'use client';

import { useSearchParams } from 'next/navigation';
import { useCallback, useEffect, useRef, useState } from 'react';

import { BibleBookList } from '@/components/bible/BibleBookList';
import { BibleBookReader } from '@/components/bible/BibleBookReader';
import { newEntryState, parsePlaceParam, readLastPlace, type LastPlace } from '@/components/bible/lastPlace';
import { RECENT_IN_BIBLE_HREF, type BibleListView } from '@/components/bible/recent/BibleListSwitch';
import { useReadingBible } from '@/components/bible/useReadingBible';
import { catchUpOnReturn, catchUpSenses } from '@/components/bible/wordPick/senseStore.client';
import { useGuestVisit } from '@/hooks/useGuestVisit';
import { readLanguageCookie } from '@/services/userSettings.service';
import { resolveAppLocale } from '@/utils/appLocale';
import { bibleAssetFetch } from '@/utils/bibleAssetFetch';
import { bibleHref, parsePassageEndpoint, wayBackPath } from '@/utils/bibleLink';
import { BIBLES, isBibleId } from '@/utils/bibles';
import { referenceForSearchPlace, type BibleSearchPlace } from '@/utils/bibleSearch/place';
import { bookIdFromSlug, warmBibleTextOnce } from '@/utils/bibleText';
import { replaceHistoryAddress } from '@/utils/historyEntry';
import { serverInReach, subscribeToReachableAgain } from '@/utils/reachableAgain';
import { useTranslation } from '@locales/useTranslation';

import '@locales/i18n';

/**
 * ONE ADDRESS FOR THE WHOLE BIBLE. The book and the place are search parameters, switched with the
 * History API instead of a router navigation: no server round trip, so a book never opened online
 * still opens offline once /bible has been seen (the offline shell keeps one page per address).
 * `/bible` lists the books (`/bible?view=recent` — the places marked and written on lately), `/bible?book=1-timothy&at=1:18&tr=rst` opens a book at a verse of a Bible
 * (`tr`: the Bible the place is numbered in; the book opens in the Bible this device reads — except an analysis named
 * in the address, `&analysis=<id>`, which opens the book in its own Bible, `tr`, for this visit). A
 * reference tapped elsewhere adds `to` (the passage to light) and `from` (the way back) — the
 * address is built and read by `utils/bibleLink.ts`.
 */
export default function BiblePage() {
  const { t, language, i18n } = useTranslation();
  const guest = useGuestVisit();
  const locale = resolveAppLocale(language);
  const searchParams = useSearchParams();
  const slug = searchParams?.get('book') ?? null;
  const place = parsePlaceParam(searchParams?.get('at'));
  const placeBible = searchParams?.get('tr');
  const requestedBible = searchParams?.get('read');
  const quotedBible = searchParams?.get('visit');
  const passageEnd = parsePassageEndpoint(searchParams?.get('to'));
  // The screens a link comes from are behind sign-in: a guest has no way back to them.
  const cameFrom = guest ? null : wayBackPath(searchParams?.get('from'));
  const bookId = slug ? bookIdFromSlug(slug) : undefined;
  const [lastPlace, setLastPlace] = useState<LastPlace | null>(null);
  const [storageFailed, setStorageFailed] = useState(false);
  const analysisBible = searchParams?.get('analysis') && isBibleId(placeBible) ? placeBible : undefined;
  const visitBible = isBibleId(quotedBible) ? quotedBible : analysisBible
    // A guest reads the Bible the link was made in: there is no choice of their own to put before it.
    ?? (guest && isBibleId(placeBible) ? placeBible : undefined);
  // An unnumbered arrival waits for known numbering; an analysis visits its own Bible without replacing the device choice.
  const { bible, changeBible } = useReadingBible(Boolean(bookId && place && !isBibleId(placeBible)),
    bookId ? (isBibleId(requestedBible) && !(guest && isBibleId(quotedBible)) ? requestedBible : visitBible) : undefined,
    { persistRequested: !analysisBible && isBibleId(requestedBible), visiting: guest || Boolean(bookId) });

  useEffect(() => {
    if (!slug) setLastPlace(readLastPlace());
  }, [slug]);

  // A guest who has chosen no language reads the page in the language of the link's Bible, as a shared note does in
  // its own (`share/notes/[token]/page.tsx`). Nothing is stored. Decided once, by the link they came by: another Bible
  // chosen later changes the text, not the page around it.
  const linkLanguage = useRef(guest && isBibleId(placeBible) ? BIBLES[placeBible].language : null).current;
  useEffect(() => {
    if (linkLanguage && !readLanguageCookie()) void i18n.changeLanguage(linkLanguage);
  }, [linkLanguage, i18n]);

  // In the background: keep this Bible and its word-search data on the device, again whenever the
  // connection returns or the person comes back to the tab. Retained resources are not reparsed.
  // Silent while it works; only a device that refuses to store is worth a word.
  useEffect(() => {
    // A guest came for one place: the book is read as it opens, the whole Bible only for a search.
    if (!bible || guest) return undefined;
    let alive = true;
    let reportedFailure = false;
    const fetchFn = bibleAssetFetch(() => {
      if (!alive || reportedFailure) return false;
      reportedFailure = true;
      return true;
    });
    let reportedWordFormsFailure = false;
    const wordFormFetchFn = bibleAssetFetch(() => {
      if (!alive || reportedWordFormsFailure) return false;
      reportedWordFormsFailure = true;
      return true;
    });
    const canContinue = () => alive && serverInReach();
    const run = () => {
      if (!canContinue()) return;
      void warmBibleTextOnce({ bible, fetchFn, wordFormFetchFn, canContinue }).then((result) => {
        if (!alive) return;
        if (result.onDevice === result.total) reportedFailure = false;
        setStorageFailed(result.storageFailed);
      });
      // The map of words catches up behind the books: a word known on another device is known here, with a network or without.
      void catchUpSenses(bible);
    };
    const idleWindow = window as Window & {
      requestIdleCallback?: (callback: () => void) => number;
      cancelIdleCallback?: (handle: number) => void;
    };
    const idleHandle = idleWindow.requestIdleCallback?.(run);
    const timer = idleHandle === undefined ? window.setTimeout(run, 2000) : undefined;
    const stop = subscribeToReachableAgain(() => queueMicrotask(run));
    const stopCatchingUp = catchUpOnReturn(bible);
    return () => {
      alive = false;
      if (idleHandle !== undefined) idleWindow.cancelIdleCallback?.(idleHandle);
      if (timer !== undefined) window.clearTimeout(timer);
      stop();
      stopCatchingUp();
    };
  }, [bible, guest]);

  const openBook = useCallback((nextSlug: string, at?: BibleSearchPlace) => {
    const book = bookIdFromSlug(nextSlug);
    if (at && bible && book && (at.toVerse !== undefined || at.toChapter !== undefined)) {
      const href = bibleHref(referenceForSearchPlace(bible, book, at), { locale });
      if (href) {
        window.history.pushState(newEntryState(), '', href);
        return;
      }
    }
    const query = new URLSearchParams({ book: nextSlug });
    if (at) query.set('at', `${at.chapter}:${at.verse}`);
    if (at && bible) query.set('tr', bible);
    window.history.pushState(newEntryState(), '', `/bible?${query.toString()}`);
  }, [bible, locale]);

  const chooseBible = useCallback((next: Parameters<typeof changeBible>[0]) => {
    // The arrival has been followed; an explicit later picker choice owns this visit.
    const query = new URLSearchParams(window.location.search);
    if (guest) {
      // `tr` numbers the place and names a guest's Bible: another one chosen is said beside it, so a reload keeps it. What
      // else the address asks stays for the person it was made for.
      if (query.has('book')) {
        query.set('visit', next);
        replaceHistoryAddress(`/bible?${query.toString()}`);
      }
    } else if (query.has('read') || query.has('visit')) {
      query.delete('read');
      query.delete('visit');
      replaceHistoryAddress(`/bible?${query.toString()}`);
    }
    changeBible(next);
  }, [changeBible, guest]);

  const openHref = useCallback((href: string) => window.history.pushState(newEntryState(), '', href), []);

  // The switch is the page's address, so Back returns to the list a recent place was opened from.
  const showView = useCallback((next: BibleListView) => {
    replaceHistoryAddress(next === 'recent' ? RECENT_IN_BIBLE_HREF : '/bible');
  }, []);

  const showBooks = useCallback(() => {
    window.history.pushState(null, '', '/bible');
    window.scrollTo({ top: 0 });
  }, []);

  if (!bible) return <p role="status" className="py-10 text-center text-sm text-gray-500 dark:text-gray-400">{t('common.loading')}</p>;

  if (!slug) {
    return (
      <>
        {storageFailed ? (
          <p role="status" className="mx-auto mb-4 w-full max-w-7xl rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-900 dark:border-amber-500/40 dark:bg-amber-950/40 dark:text-amber-100">
            {t('bible.offlineSaveFailed')}
          </p>
        ) : null}
        <BibleBookList bible={bible} lastPlace={lastPlace} onOpen={openBook} onChangeBible={chooseBible}
          view={!guest && searchParams?.get('view') === 'recent' ? 'recent' : 'books'} onView={guest ? undefined : showView} onOpenHref={openHref} />
      </>
    );
  }

  if (!bookId) {
    return (
      <div className="mx-auto flex w-full max-w-7xl flex-col items-start gap-3">
        <p className="text-sm text-gray-700 dark:text-gray-200">{t('bible.notFound')}</p>
        <button
          type="button"
          onClick={showBooks}
          className="min-h-11 rounded-xl border border-indigo-200 bg-indigo-50 px-4 text-sm font-semibold text-indigo-700 dark:border-indigo-500/40 dark:bg-indigo-950/40 dark:text-indigo-300"
        >
          {t('bible.allBooks')}
        </button>
      </div>
    );
  }

  // A new Bible is a new reader: it opens the book in it at the place the last one wrote down.
  // Marks recovery links name a book and its translation. Passage links may also choose a translation.
  return (
    <BibleBookReader
      key={`${bookId}:${bible}`}
      bookId={bookId}
      bible={bible}
      initialPlace={place}
      decideMarksOnArrival={!place && isBibleId(requestedBible) && requestedBible === bible}
      initialBible={isBibleId(placeBible) ? placeBible : bible}
      passageEnd={passageEnd?.verse}
      passageEndChapter={passageEnd?.chapter}
      cameFrom={cameFrom}
      onOpenBook={openBook}
      onChangeBible={chooseBible}
    />
  );
}
