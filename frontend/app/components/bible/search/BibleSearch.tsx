'use client';

import { BookOpenIcon, ClockIcon, MagnifyingGlassIcon, QuestionMarkCircleIcon, XCircleIcon } from '@heroicons/react/24/outline';
import { useCallback, useDeferredValue, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { toast } from 'sonner';

import { useClipboard } from '@/hooks/useClipboard';
import { useGuestVisit } from '@/hooks/useGuestVisit';
import { useMediaQuery } from '@/hooks/useMediaQuery';
import { useStableHandler } from '@/hooks/useStableHandler';
import { useAuth } from '@/providers/AuthProvider';
import { BIBLES, type BibleId } from '@/utils/bibles';
import { asksSomething } from '@/utils/bibleSearch/asking';
import { companionsOf } from '@/utils/bibleSearch/companions';
import { answeringOf, chooseReading } from '@/utils/bibleSearch/lineChoice';
import { canShowWordSearch, readLine, readSearch } from '@/utils/bibleSearch/query';
import { loadSearchIndex, searchIndexState, useSearchIndex } from '@/utils/bibleSearch/searchIndexStore';
import { lineKey, wordsOfText } from '@/utils/bibleSearch/words';
import { isBrowserOffline } from '@/utils/connectivity';
import { withModifier } from '@/utils/keyboardModifier';
import { pageMatches } from '@/utils/pageWidth';
import { verseCopyText } from '@/utils/verseCopy';
import { withinDeadline } from '@/utils/withinDeadline';
import { useTranslation } from '@locales/useTranslation';

import { booksOf, bookSequence } from '../bookOrder';
import { clearSearchHistory, rememberSearch, rememberWords, restoreSearchHistory, tellCount, useSearchHistory, type SearchHistoryEntry } from '../searchHistoryStore';
import { copyNamesOf } from '../verseCopy/useVerseCopy';
import { VerseSheet, type SheetReference } from '../VerseSheet';

import { foundInOrder, foundKey, foundPlaceOf, type FoundWordsSearch, type FromSearch } from './foundInBible';
import { foundOrder } from './foundOrder';
import { lastSearchOf, openedFrom, rememberOpened } from './lastSearch';
import { endMotion, openInPlace } from './openInPlace';
import { SearchHelp } from './SearchHelp';
import { SearchHistory, type HistoryRow } from './SearchHistory';
import { searchToKeep } from './searchKeeping';
import { buildSearchModel, hasThought, opensWith, rowForEnter, SHOWN_VERSES, versesListed, versesToJudge, withOpened, type Circle, type Intent, type MorePressed, type OpenTarget, type Unfolded } from './searchModel';
import { SearchPreparationFailure } from './SearchPreparationFailure';
import { SearchResults, type ReadLabels, type VerseRow } from './SearchResults';
import { SignBar, type SearchSign } from './SignBar';
import { askMoreOfThought, askThought, askWhichSay, changeWord, comesFrom, isByMeaning, learnedNow, lineOf, setByMeaning, thoughtNow, useThought, useThoughtParts, useThoughtsRead, type ThoughtPhrase } from './thoughts';
import { knownTo, useDictionary } from './useDictionary';
import { useHistoryCounts } from './useHistoryCounts';
import { useLineOverReload } from './useLineOverReload';
import { useSearchKeeping } from './useSearchKeeping';
import { useSimilar } from './useSimilar';
import { useWordsRead } from './useWordsRead';

import type { LineNow } from './liveSearch';
import type { AppLocale } from '@/utils/appLocale';
import type { LineReading, SearchQuery } from '@/utils/bibleSearch/query';

/**
 * THE ONE LINE OF THE BIBLE (canvas v58, the owner 2026-10-23: «вот это то, что нужно»): a place to open
 * or words to find, «где + что». Its grey text says what it takes; «?» opens «Как искать», the clock the
 * searches a verse was opened from. Under it, as one types: the place with «Открыть», or the verses
 * with where they were looked for, the forms found and the wider places to look, forty at a time
 * («Показать ещё»). On a computer the arrows choose and Enter opens; Escape clears, then closes. It
 * always opens empty (the owner, 2026-10-23: the book's window showed the last search back after it was
 * cleared); a search of the history opens on the verse last opened from it. The reading of the line is
 * `utils/bibleSearch`; this component holds the line's state and draws it.
 */
type Panel = 'none' | 'help' | 'history';

export type BibleSearchProps = {
  bible: BibleId;
  locale: AppLocale;
  /** A computer's width: the results beside their «Открыть», the help in two columns on a page. */
  wide: boolean;
  /** On the Bible page (cards under the line) or inside the reader's window (the window is the card). */
  surface: 'page' | 'window';
  /** The book being read: «8:28» opens there. */
  hereBook?: string | null;
  autoFocus?: boolean;
  /** The reader's search window: the searches kept are under the empty line, or «Как искать» when there are none. */
  openWithRecent?: boolean;
  /**
   * `fromSearch` — the search the verse was found by; absent for a place typed or said. `fromLine` — the line it was opened
   * from either way, given only where `keepsLine` asks for it (`BookNavigator`, «К поиску»).
   */
  onOpen: (target: OpenTarget, fromSearch?: FromSearch, fromLine?: { line: string; asWords: boolean }) => void;
  /**
   * Explicit All-in-Bible, offered only where this is given: the reader shows the search's verses beside its text
   * (`foundInBible.ts`). A verse of a search pressed or opened with Enter opens alone through `onOpen` (the owner, 30.10).
   */
  onOpenFound?: (search: FromSearch & { words?: FoundWordsSearch }, target: OpenTarget) => void;
  /** «К поиску» from the found verses: the window opens on that search, on the verse last stood at, as a search of the history does. */
  startSearch?: { line: string; asWords: boolean } | null;
  /** Whose line it is, to be there again after a reload (`overReload.ts`); absent — it is not kept. */
  overReload?: 'line' | 'window';
  /** A search made here is the live one from then on; a window that chooses a place for something is not reading. */
  livesOn?: boolean;
  /** The live search the reader's window opens on (`liveSearch.ts`). */
  live?: LineNow | null;
  /** What stands under an empty line: the books, the trail, the chapters. */
  children?: ReactNode;
  /** The word on a found place's button where pressing it does not open it (a comment moved: «Сюда»). */
  actionLabel?: string;
  /** A window that reads a place in its chapter before choosing it: «Открыть в главе», «Читать главу» (`ReadLabels`). */
  readLabels?: ReadLabels;
  /** The window keeps the way back to the line: `onOpen` is told the line each place was opened from. */
  keepsLine?: boolean;
};

/** So long a search by the thought waits for the books still on their way, to see where the line comes from; then it asks without. */
const BOOKS_AWAITED_MS = 8_000;
const ICON_BUTTON = 'inline-flex shrink-0 items-center justify-center rounded-[10px] transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500';

/** What the dictionary of his searches adds comes half a second after the rest. */
const COUNT_RESTS_MS = 1_000;
/** A row that is a verse, «John 14:9». */
const VERSE_KEY = /\d:\d+$/;

/** The row lit in the results: on a touch screen only one chosen by a press or the arrows, on a computer the arrows' row. */
const litKeyOf = (touch: boolean, chosenKey: string | null, activeKey: string | null): string | null => {
  if (!touch) return activeKey;
  return chosenKey !== null && chosenKey === activeKey ? chosenKey : null;
};

/** ⌘C / Ctrl+C on the line with nothing selected in it: the chosen verse is copied, a selection stays the line's. */
const isCopyVerseKey = (event: React.KeyboardEvent<HTMLInputElement>) =>
  (event.metaKey || event.ctrlKey) && event.code === 'KeyC' && event.currentTarget.selectionStart === event.currentTarget.selectionEnd;

/**
 * «Все 9 — в Библии» in the line, offered wherever the reader keeps the found verses (`useFoundInReader`): in full from
 * 640 px, on a narrower phone the book and the count, «📖 9», the full words its name (the owner's choice on the canvas,
 * 2026-11-29: «на iPad полностью, на телефоне коротко»; a folded fold is 368 px wide). Dark words on the amber, as the
 * found verse's number: white on amber-500 is 2.15:1 (Codex review, 2026-11-29).
 */
function AllInBibleButton({ allInBible }: { allInBible: { label: string; count: number; onPress: () => void } }) {
  return (
    <button
      type="button"
      onClick={allInBible.onPress}
      aria-label={allInBible.label}
      title={allInBible.label}
      className="inline-flex h-9 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-[10px] bg-amber-500 px-2.5 text-[13px] font-semibold text-gray-950 transition hover:bg-amber-400 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 sm:px-3"
    >
      <span aria-hidden="true" className="hidden sm:inline">{allInBible.label}</span>
      <span aria-hidden="true" className="inline-flex items-center gap-1.5 tabular-nums sm:hidden">
        <BookOpenIcon className="h-4 w-4" />
        {allInBible.count}
      </span>
    </button>
  );
}

export function BibleSearch({ bible, locale, wide, surface, hereBook = null, autoFocus = false, openWithRecent = false, onOpen, onOpenFound, startSearch = null, children, actionLabel, readLabels, keepsLine = false, overReload, livesOn = false, live = null }: BibleSearchProps) {
  const { t, i18n } = useTranslation();
  // The search by the thought asks a model and is kept in the account: a guest searches by the words alone.
  const guest = useGuestVisit();
  const uid = useAuth().user?.uid ?? null;
  const touch = useMediaQuery('(pointer: coarse)', false);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const baseId = useId();
  const optionId = useCallback((key: string) => `${baseId}-option-${key.replace(/[^a-zA-Z0-9-]/g, '-')}`, [baseId]);
  // Words taken from a verse are shown beside the text: a window that cannot open it there does not offer them.
  const history = useSearchHistory().filter((entry) => entry.bible === bible && (!entry.words || onOpenFound)).slice(0, 10);
  const [line, setLine] = useState(live?.line ?? '');
  const [panel, setPanel] = useState<Panel>(() => (openWithRecent && !live ? (history.length ? 'history' : 'help') : 'none'));
  const [asWords, setAsWords] = useState(live?.asWords ?? false);
  // The line searched by its thought (`thoughts.ts`): the very line it was asked of; another one is searched by its words again.
  const [meaningOf, setMeaningOf] = useState<string | null>(null);
  /** The circle he chose to see whole; none for another line. */
  const [circle, setCircle] = useState<Circle | null>(null);
  /** The circles opened among the others on this line, and the verse it came back to: its circle stands open for it. */
  const [unfoldedOn, setUnfoldedOn] = useState<{ line: string; circles: Unfolded; holds: string | null } | null>(null);
  /** The last press for more, and the line it was made on: another line has none. */
  const [unreadOn, setUnreadOn] = useState<{ line: string; limit: number } | null>(null);
  const [pressedOn, setPressedOn] = useState<(MorePressed & { line: string }) | null>(null);
  /** How many times the history was cleared or a search taken out of it: an answer that comes after puts nothing back. */
  const historyRemoved = useRef(0);
  // The row the arrows are on, by what it is — a verse that moves down as books arrive stays chosen.
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  // A row chosen by the person — pressed, or reached by the arrows (an iPad's keyboard too): on a touch screen it alone
  // is lit with its buttons; the first row is chosen by itself only for Enter.
  const [chosenKey, setChosenKey] = useState<string | null>(null);
  /** The verse opened last from this window: folded with it, the search stands there. */
  const openedKey = useRef<string | null>(null);
  // «Показать ещё» for the line it was pressed on: another line starts again from the first forty.
  const [more, setMore] = useState<{ line: string; asWords: boolean; limit: number } | null>(null);
  const [allBooks, setAllBooks] = useState(false);
  const [fixChapters, setFixChapters] = useState(false);
  const [focused, setFocused] = useState(false);
  const [historySelected, setHistorySelected] = useState(0);
  const [cleared, setCleared] = useState<SearchHistoryEntry[] | null>(null);

  const deferred = useDeferredValue(line);
  // The line's own height in a window, for what stays under it as the window scrolls (`--bible-line-height`, a chapter's
  // head): the signs' bar under a focused line on a touch screen makes it taller.
  const lineRef = useRef<HTMLDivElement | null>(null);
  const [lineHeight, setLineHeight] = useState<number | null>(null);
  useLayoutEffect(() => {
    const element = lineRef.current;
    if (surface !== 'window' || !element || typeof ResizeObserver === 'undefined') return undefined;
    const measure = () => setLineHeight(Math.round(element.getBoundingClientRect().height));
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [surface]);
  const books = useMemo(() => booksOf(bible), [bible]);
  const order = useMemo(() => bookSequence(booksOf(bible)), [bible]);
  const language = BIBLES[bible].language;
  const typedReading = useMemo(() => readLine(deferred, { bible, books, hereBook, asWords }), [deferred, bible, books, hereBook, asWords]);
  const needsWordForms = (typedReading.kind === 'search' && canShowWordSearch(typedReading.query)) || (panel === 'history' && history.length > 0);
  const index = useSearchIndex(bible, order, focused || deferred.trim() !== '' || panel === 'history', needsWordForms);
  const preparationFailed = needsWordForms && Boolean(index.wordFormsError);
  const retryPreparation = useCallback(() => { void loadSearchIndex(bible, order); }, [bible, order]);

  // The line read — and read again with the English layout turned, when that is what makes it mean
  // something — and what to show under it. A function of the text, so Enter reads the line as it is now.
  const offline = isBrowserOffline();
  // How many verses a line shows: forty, or as many as «Показать ещё» opened on this very line.
  const limitFor = useCallback((text: string) => (more && more.line === lineKey(text) && more.asWords === asWords ? more.limit : SHOWN_VERSES), [more, asWords]);
  const answering = useMemo(() => answeringOf(index.index, index.indexed, books, index.wordFormsReady), [index, books]);
  const chosen = useMemo(() => chooseReading(deferred, { bible, books, hereBook, asWords }, answering), [deferred, bible, books, hereBook, asWords, answering]);
  const similar = useSimilar(chosen, index, language);
  // The thought asked of this very line, in this Bible; another line, or another Bible, is searched by its words.
  // One searched so before opens so by itself: what is known of it is here, and without a network too.
  const phraseOf = useCallback((text: string, reading: LineReading): ThoughtPhrase | null => {
    if (guest || !hasThought(reading)) return null;
    const asked = { bible, phrase: reading.query.text };
    return (meaningOf !== null && meaningOf === lineOf(bible, text, asWords)) || thoughtNow(asked).known ? asked : null;
  }, [guest, meaningOf, bible, asWords]);
  useThoughtsRead();
  useThoughtParts(focused || deferred.trim() !== '' || panel === 'history');
  const thought = useThought(phraseOf(deferred, chosen.reading));
  const wordsRead = useWordsRead(thought?.known ?? null, index, language);
  const { reading: chosenReading } = chosen;
  useEffect(() => {
    const asked = phraseOf(deferred, chosenReading);
    // The first hundred by themselves; the next are read when he asks for them.
    if (!wordsRead || !asked || !thought?.known || thought.known.judged.size || thought.judging || offline || chosenReading.kind !== 'search') return;
    void askWhichSay(asked, versesToJudge(index, { bible, books }, chosenReading.query, thought.known));
  }, [phraseOf, deferred, chosenReading, thought, offline, index, wordsRead, bible, books]);
  const sourceOf = async (query: SearchQuery): Promise<string[]> => {
    // Pressed before the whole Bible is here, the line would seem to come from the few books that are (2026-12-25).
    await withinDeadline(() => loadSearchIndex(bible, order), performance.now() + BOOKS_AWAITED_MS, () => new Error('The books are still on their way')).catch(() => undefined);
    const here = searchIndexState(bible, order);
    return here.wordFormsReady ? comesFrom(here.index, query, books, bible) : [];
  };
  const knows = (word: string) => knownTo(searchIndexState(bible, order).index, language)(word);
  const sourcesOf = (query: SearchQuery) => ({
    found: () => sourceOf(query), knows,
    // One word at a time, the screen free between: each is a walk over the Bible.
    companions: async () => {
      const beside: { of: string; words: string[] }[] = [];
      for (const of of query.terms.filter((term) => term.length > 3).slice(0, 6)) {
        await new Promise((done) => { setTimeout(done, 0); });
        const words = companionsOf(searchIndexState(bible, order).index, of, language);
        if (words.length) beside.push({ of, words });
      }
      return beside;
    },
  });
  /** What he does with the thought in sight: a word of it changed, more verses read, more asked for. */
  const changeThought = async (intent: Extract<Intent, { kind: 'mapWord' | 'readMore' | 'findMore' }>) => {
    const { reading } = chosen;
    const asked = phraseOf(deferred, reading);
    if (!asked || reading.kind !== 'search') return;
    const { query } = reading;
    const readNew = (options?: { with: string }) => {
      const { known } = thoughtNow(asked);
      return known && !isBrowserOffline() ? askWhichSay(asked, versesToJudge(searchIndexState(bible, order), { bible, books }, query, known, options)) : undefined;
    };
    if (intent.kind === 'mapWord') {
      setPressedOn(null);
      if (intent.is === 'own' && index.wordFormsReady && !knownTo(index.index, language)(intent.word)) {
        toast.error(t('bible.wordPick.near.absent', { name: intent.word }));
        return;
      }
      changeWord(asked, intent.idea, intent.word, intent.is);
      // His own word is worth reading at once; a word put out only takes away.
      if (intent.is === 'own') await readNew({ with: intent.word });
    } else {
      const line = lineOf(bible, deferred, asWords);
      const inSight = model.rows.find((row) => row.type === 'map')?.verses ?? new Set<string>();
      // Pressed again, what the presses before brought stays where it stands, and the next verses come after it.
      const goesOn = pressedOn?.line === line && pressedOn.by === intent.kind;
      const mine = { by: intent.kind, shown: goesOn ? pressedOn.shown : inSight, count: inSight.size, done: false, line };
      setPressedOn(mine);
      if (intent.kind === 'readMore') await askWhichSay(asked, intent.verses);
      else if (await askMoreOfThought(asked, sourcesOf(query))) await readNew();
      setPressedOn((now) => (now === mine ? { ...mine, done: true } : now));
    }
  };
  const byDictionary = useDictionary(guest ? null : !thought && hasThought(chosenReading) ? chosenReading.query.text : thought && !thought.known && chosenReading.kind === 'search' ? chosenReading.query.text : null, bible, index, language, learnedNow());
  const understand = useCallback((text: string) => {
    const { reading, answer, layoutFixed, booksBegun } = text === deferred ? chosen : chooseReading(text, { bible, books, hereBook, asWords }, answering);
    const searched = layoutFixed ?? text;
    const asked = text === deferred ? null : phraseOf(text, reading);
    const readAs = asWords ? readSearch(searched, { bible, books }).scope : null;
    const model = buildSearchModel({
      reading, books, answer, index, bible, locale, t, wide, asWords, bookReadAs: readAs?.kind === 'book' ? readAs.bookId : null, allBooks, fixChapters,
      opened: openedFrom(bible, searched, asWords), offline, canAsk: !guest, layoutFixed, limit: limitFor(text),
      booksBegun, similar: text === deferred ? similar : null, thought: text === deferred ? thought : asked && thoughtNow(asked), circle, wordsRead, byDictionary: text === deferred ? byDictionary : null,
      pressed: pressedOn?.line === lineOf(bible, text, asWords) ? pressedOn : null,
      unreadShown: unreadOn?.line === lineOf(bible, text, asWords) ? unreadOn.limit : 0,
      ...(unfoldedOn?.line === lineOf(bible, text, asWords) && { unfolded: unfoldedOn.circles, holds: unfoldedOn.holds }),
    }, (bookId, chapter, verse) => index.index.verseText(bookId, chapter, verse));
    return { model, searched, hits: reading.kind === 'search' ? answer?.hits ?? [] : [], keep: searchToKeep(reading, answer, searched, asWords, model.rows.some((row) => row.type === 'verse')) };
    // `index` changes whenever a book joins it: a new book answers again.
  }, [bible, books, hereBook, asWords, index, answering, guest, locale, t, wide, allBooks, fixChapters, offline, limitFor, deferred, chosen, similar, thought, phraseOf, circle, wordsRead, byDictionary, pressedOn, unreadOn, unfoldedOn]);

  const { model, searched: searchedLine, hits, keep } = useMemo(() => understand(deferred), [understand, deferred]);

  // The history keeps a search worked with (`searchKeeping.ts`).
  // An IME's word being composed is not yet the line: no clock, no keys (Codex review, 2026-10-27).
  const [composing, setComposing] = useState(false);
  const { keepLine, keepShown, forgetEntry, declineAll, launched, isForgotten } = useSearchKeeping(keep, bible, line.trim() !== '' && panel === 'none' && deferred === line && !composing, line);

  const pickable = model.rows.filter((row) => row.type === 'place' || row.type === 'book' || row.type === 'verse' || row.type === 'showMore');
  // Nothing chosen yet: the first row. A chosen row that left the list (beyond those shown) chooses
  // none — Enter never opens another verse in its place.
  const active = selectedKey === null ? (pickable.length ? 0 : null) : (() => {
    const at = pickable.findIndex((row) => row.key === selectedKey);
    return at >= 0 ? at : null;
  })();
  const activeRow = active !== null ? pickable[active] : null;
  const activeKey = activeRow?.key ?? null;

  // The first row shown is chosen by what it is, once the rows are of the line as typed: books arriving
  // later add verses above it, and Enter still opens the verse that was shown chosen.
  useEffect(() => {
    if (selectedKey === null && deferred === line && pickable.length) setSelectedKey(pickable[0].key);
  }, [deferred, line, pickable, selectedKey]);

  // A row brought into sight: the one the arrows came to, and once the verse a search of the history
  // was last opened at, when its rows are there.
  const bringIntoSight = useCallback((key: string) => {
    requestAnimationFrame(() => document.getElementById(optionId(key))?.scrollIntoView?.({ block: 'nearest' }));
  }, [optionId]);
  /**
   * A press that opens or folds a part of the results: the list moves apart in its place (`openInPlace.ts`). The bar of signs, when the
   * press took the focus from the line, leaves in the same step — after it, it moved the whole list once more.
   */
  const resultsRef = useRef<HTMLDivElement | null>(null);
  const unfoldBy = (pressed: Element | null, change: () => string | null) => {
    let to: string | null = null;
    openInPlace(resultsRef.current, () => {
      if (document.activeElement !== inputRef.current) setFocused(false);
      to = change();
    }, {
      pressed,
      // An answer opens in several of its parts: the arrows go on from a verse on the screen, not from one far above it.
      goesOn: ({ dataset: { row } }) => {
        if (to === null || !row) return;
        setSelectedKey(row);
        setChosenKey((now) => (now === to ? row : now));
      },
    });
  };
  useLayoutEffect(() => endMotion(resultsRef.current), [line, circle, bible]);
  /**
   * The line let go: the bar of signs leaves after the press that took the focus has landed — it stands above the
   * results, and gone at once it moved them under the finger, a pressed verse was missed (2026-10-27).
   */
  const onLineLeft = useStableHandler(() => {
    if (focused && document.activeElement !== inputRef.current) openInPlace(resultsRef.current, () => setFocused(false));
  });
  /**
   * The arrows go on from what a press on the list's last row brought. A verse the person chose stays his, unless it is put away: its
   * buttons gone, the rows under it moved up at every press. Told where they went, or null.
   */
  const goOnFrom = (to: string, hides: readonly string[] = []) => {
    if (selectedKey !== null && selectedKey === chosenKey && VERSE_KEY.test(selectedKey) && !hides.includes(selectedKey)) return null;
    setSelectedKey(to);
    setChosenKey((now) => (now === null || VERSE_KEY.test(now) ? (now !== null && hides.includes(now) ? null : now) : to));
    return to;
  };
  // A verse chosen stays in sight: read for the thought meanwhile, others came before it, and it went into the folded part of its circle.
  const isPutAway = circle === null && chosenKey !== null && VERSE_KEY.test(chosenKey) && deferred === line && !pickable.some(({ key }) => key === chosenKey);
  useEffect(() => {
    if (!isPutAway) return;
    const of = lineOf(bible, line, asWords);
    setUnfoldedOn((was) => ({ line: of, circles: was?.line === of ? was.circles : {}, holds: chosenKey }));
  }, [isPutAway, chosenKey, bible, line, asWords]);
  // Opened for a verse, its circle is open like any other: it stays so though another verse is chosen, and over a reload. The tab he left
  // the search on gives way when the verse is in another circle.
  const { held } = model;
  const isAll = !index.loading && index.indexed >= index.total;
  useEffect(() => {
    if (!held || !isAll) return;
    setUnfoldedOn((was) => was && { ...was, circles: held.limit ? { ...was.circles, [held.circle]: held.limit } : was.circles, holds: null });
    setCircle((now) => (now === held.circle ? now : null));
  }, [held, isAll]);
  const awaitedInSight = useRef<string | null>(null);
  useEffect(() => {
    if (!awaitedInSight.current || activeKey !== awaitedInSight.current) return;
    awaitedInSight.current = null;
    bringIntoSight(activeKey);
  }, [activeKey, bringIntoSight]);

  const focusLine = (options?: FocusOptions) => requestAnimationFrame(() => {
    const input = inputRef.current;
    if (!input) return;
    input.focus(options);
    input.setSelectionRange(input.value.length, input.value.length);
  });

  const write = (next: string, wordsOn = false, focuses = true) => {
    setLine(next);
    setMeaningOf(null);
    if (lineKey(next) !== lineKey(line)) setCircle(null);
    setAsWords(wordsOn);
    setSelectedKey(null);
    setAllBooks(false);
    setFixChapters(false);
    setPanel('none');
    if (focuses) focusLine();
  };

  /**
   * A search of the history, again: back on the verse last opened from it in this visit, when it was one —
   * with as many verses shown as then, so a verse found after «Показать ещё» is there to stand on.
   */
  const writeKept = (kept: string, wordsOn: boolean, focuses = true) => {
    write(kept, wordsOn, focuses);
    // Left by its thought, it comes back so: the answer is on the device.
    const of = lineOf(bible, kept, wordsOn);
    if (isByMeaning(of)) setMeaningOf(of);
    const last = lastSearchOf(bible, kept, wordsOn);
    setUnfoldedOn({ line: of, circles: {}, holds: last?.lastKey ?? null });
    if (last) {
      if (last.limit > SHOWN_VERSES) setMore({ line: lineKey(kept), asWords: wordsOn, limit: last.limit });
      setSelectedKey(last.lastKey);
      awaitedInSight.current = last.lastKey;
    }
  };
  const writeAgain = (entry: SearchHistoryEntry) => {
    const { words } = entry;
    if (words) {
      rememberWords(words, bible);
      // Back to the verse they were taken from, their list beside it as it was.
      onOpenFound?.({ line: words.terms.join(' '), asWords: true, words }, foundPlaceOf(words.offered.find((word) => word.term === words.terms[0])?.verse ?? ''));
      return;
    }
    const wordsOn = Boolean(entry.asWords);
    // Run again, it is used again: to the top at once.
    rememberSearch(entry.line, bible, wordsOn);
    writeKept(entry.line, wordsOn);
  };
  // Asked for by «К поиску», not unasked: the window opens on that search (the empty line stays the rule otherwise).
  useEffect(() => {
    if (!startSearch) return;
    writeKept(startSearch.line, startSearch.asWords);
    // Back from the verse opened: on a touch screen it is lit again with its buttons, as it was pressed.
    const last = lastSearchOf(bible, startSearch.line, startSearch.asWords);
    if (last) setChosenKey(last.lastKey);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps -- once, as the window opens

  // A verse copied from the results, as the reader copies it: «Ис 47:4: "…"», the Bible named when not the interface's.
  // One way for the button and for ⌘C / Ctrl+C, so the tick stands on the verse copied either way.
  const { isCopied, copyToClipboard } = useClipboard({ successDuration: 2000, onError: () => toast.error(t('bible.copy.failed')) });
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const copyVerse = (row: VerseRow) => {
    if (row.run.kind !== 'open') return;
    const { bookId, chapter, verse } = row.run.target;
    // Told by its place alone, its words not here yet: there is nothing to copy.
    if (index.index.verseText(bookId, chapter, verse) === null) return;
    setCopiedKey(row.key);
    keepShown();
    void copyToClipboard(verseCopyText([{ chapter, verse, words: row.pieces.map((piece) => piece.text).join('') }], 'quote', copyNamesOf(bible, bookId, i18n.language, t)));
  };

  // A verse found, read among its neighbours in the verse window over the results (the owner, 2026-12-27: «вспомнить контекст
  // чуть выше, чуть ниже»): nothing is opened, so the search stays as it was — its verses, the one chosen, the place scrolled to.
  // A window whose main button already reads the verse in its chapter has no second way to the same.
  // The row goes with the search it was shown by: the results catch up with the line behind the window.
  const [context, setContext] = useState<{ row: VerseRow; from: string; typed: string } | null>(null);
  const showsContext = !readLabels;
  const showContext = (row: VerseRow, from = searchedLine, typed = deferred) => {
    if (typed === deferred) keepShown();
    setContext({ row, from, typed });
  };
  // Closed, it gives the line its focus back while React is still putting the page together, and React does not tell of a focus
  // then: the line would stand without its bar of signs, and every verse a bar higher than it was left.
  useEffect(() => {
    if (!context) return undefined;
    return () => setFocused(document.activeElement === inputRef.current);
  }, [context]);
  const contextReference = useMemo((): SheetReference | null => {
    if (context?.row.run.kind !== 'open') return null;
    const { bookId, chapter, verse } = context.row.run.target;
    return { bible, visitBible: bible, book: bookId, chapter, fromVerse: verse, toVerse: verse };
  }, [context, bible]);
  // The window's own «Открыть в Библии» — the very reference it was given — is the row's: the reader still knows the search.
  // A cross-reference read there is a place of its own, one that begins at this verse too.
  const openFromContext = (target: SheetReference) => {
    if (!context || !target.chapter) return;
    if (target === contextReference) run(context.row.run, context.from, context.typed);
    else {
      onOpen({
        bookId: target.book, chapter: target.chapter, verse: target.fromVerse ?? 1,
        ...(target.toVerse !== undefined ? { toVerse: target.toVerse } : {}), ...(target.endChapter !== undefined ? { endChapter: target.endChapter } : {}),
      });
    }
    setContext(null);
  };

  // `from`: the line as searched (turned from the English layout when it was typed so); `typed`: as it
  // stands in the field — what «Показать ещё» is kept by.
  const run = (intent: Intent, from = searchedLine, typed = deferred) => {
    switch (intent.kind) {
      case 'open': {
        if (intent.fromSearch) {
          keepLine(from, asWords);
          const opened = `${intent.target.bookId} ${intent.target.chapter}:${intent.target.verse}`;
          rememberOpened(bible, from, asWords, opened, limitFor(typed));
          if (!intent.withFound) openedKey.current = opened;
          const listed = model.found && withOpened(model.found.verses, intent.target, model.rows);
          const by: FromSearch = { line: from, asWords, ...(model.found && listed && { byThought: {
            verses: foundInOrder(listed, order), windowOrder: listed.map((hit) => foundKey(hit.book, hit.chapter, hit.verse)), matchers: model.found.matchers,
            // One shown apart, not read for the thought, joins the list under its own heading.
            groups: listed === model.found.verses ? model.found.groups : [...model.found.groups, { from: opened, title: t('bible.search.meaning.unreadHead', { count: 1 }) }],
          } }) };
          if (intent.withFound && onOpenFound) onOpenFound(by, intent.target);
          else if (keepsLine) onOpen(intent.target, by, { line: from, asWords });
          else onOpen(intent.target, by);
          break;
        }
        if (keepsLine) onOpen(intent.target, undefined, { line: from, asWords });
        else onOpen(intent.target);
        break;
      }
      case 'write':
        launched(intent.line, Boolean(intent.asWords), intent.line);
        write(intent.line, intent.asWords);
        break;
      case 'asWords':
        launched(from, intent.on, line);
        setAsWords(intent.on);
        setSelectedKey(null);
        if (!touch) focusLine();
        break;
      case 'byMeaning': {
        setSelectedKey(null);
        setChosenKey(null);
        if (!intent.on) {
          setByMeaning(lineOf(bible, from, asWords), false);
          setMeaningOf(null);
          break;
        }
        // The line as it stands in the field: the rows pressed over may still be of a shorter one.
        const { reading, layoutFixed } = line === deferred ? chosen : chooseReading(line, { bible, books, hereBook, asWords }, answering);
        const searched = layoutFixed ?? line;
        const of = lineOf(bible, searched, asWords);
        if (!hasThought(reading)) break;
        setByMeaning(of, true);
        setMeaningOf(lineOf(bible, line, asWords));
        setCircle(null);
        const removed = historyRemoved.current;
        void askThought({ bible, phrase: reading.query.text }, sourcesOf(reading.query), { again: true })
          .then((known) => {
            // Refused, the line comes back by its words. Found by its thought, it is worth coming back to though its words found
            // nothing — unless the person has gone back to the words or cleared the history since.
            if (!known) setByMeaning(of, false);
            else if ((known.shades.length || known.sets.length) && isByMeaning(of) && removed === historyRemoved.current) rememberSearch(searched, bible, asWords);
          });
        break;
      }
      case 'circle':
        setCircle(intent.circle);
        setUnfoldedOn((was) => was && { ...was, holds: null });
        setMore(null);
        setSelectedKey(null);
        setChosenKey(null);
        break;
      case 'unfold':
      case 'fold': {
        const of = lineOf(bible, typed, asWords);
        const hides = intent.kind === 'fold' ? intent.hides : [];
        if (intent.kind === 'unfold') keepShown();
        unfoldBy(document.getElementById(optionId(intent.by)), () => {
          setUnfoldedOn((was) => {
            const { circles = {}, holds = null } = was?.line === of ? was : {};
            return { line: of, circles: { ...circles, [intent.circle]: intent.kind === 'unfold' ? intent.limit : 0 }, holds: holds !== null && hides.includes(holds) ? null : holds };
          });
          return goOnFrom(intent.kind === 'unfold' ? intent.next : intent.by, hides);
        });
        break;
      }
      case 'mapWord':
      case 'readMore':
      case 'findMore':
        void changeThought(intent);
        break;
      case 'unread':
        unfoldBy(resultsRef.current?.querySelector('[data-read-more]') ?? null, () => {
          setUnreadOn({ line: lineOf(bible, typed, asWords), limit: intent.limit });
          // «Показать ещё» of this list goes with its last hundred, and its verses with the list: nothing is left chosen that is not there.
          const listed = model.rows.slice(model.rows.findIndex(({ key }) => key === 'unread-head') + 1).map(({ key }) => key);
          if (!intent.limit && selectedKey !== null && listed.includes(selectedKey)) {
            setSelectedKey(null);
            setChosenKey(null);
          }
          return selectedKey === 'more-unread' ? selectedKey : null;
        });
        break;
      case 'showChapters':
        setFixChapters(true);
        break;
      case 'more':
        keepShown();
        unfoldBy(null, () => {
          setMore({ line: lineKey(typed), asWords, limit: intent.limit });
          return goOnFrom(intent.next);
        });
        // The keys go on from the line, the page stays by the verses.
        if (!touch) focusLine({ preventScroll: true });
        break;
    }
  };

  const historyCounts = useHistoryCounts(history, panel === 'history', { bible, books, order, index, guest, uid, locale, t });
  const historyRows: HistoryRow[] = history.map((entry, i) => ({ entry, count: historyCounts[i] }));
  const historyActive = history.length ? Math.min(historySelected, history.length - 1) : null;

  const removeEntry = (entry: SearchHistoryEntry) => {
    historyRemoved.current += 1;
    forgetEntry(entry);
  };

  const openPanel = (next: Panel) => {
    setPanel((now) => (now === next ? 'none' : next));
    setHistorySelected(0);
    setCleared(null);
    // A computer: the keys stay with the line — the arrows walk the history, Escape closes it.
    if (!touch) focusLine();
  };

  const clear = () => {
    setLine('');
    setUnfoldedOn(null);
    setAsWords(false);
    setSelectedKey(null);
    setAllBooks(false);
    setFixChapters(false);
    focusLine();
  };

  // Enter sends a question, or a line whose words stand in no verse, to be understood; a verse the arrows came to is opened.
  // A question the Bible itself asks («что есть истина») is a quote.
  const isQuoted = (exact: typeof hits, text: string) => exact.some((hit) => wordsOfText(hit.text).join(' ').includes(wordsOfText(text).join(' ')));
  const goesWider = ({ widen, rows }: typeof model, exact: typeof hits, text: string) => (widen === 'offer' || widen === 'refused') && chosenKey === null && (!exact.length || (asksSomething(text) && !isQuoted(exact, text))) && !rows.some(({ type }) => type === 'place' || type === 'book');
  const step = (event: React.KeyboardEvent) => (event.key === 'ArrowDown' ? 1 : -1);
  const onKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (event.nativeEvent.isComposing) return;
    const choosing = event.key === 'ArrowDown' || event.key === 'ArrowUp' || event.key === 'Enter';
    // The keys belong to what is in sight: the history walks its searches, the help takes none, and only
    // the results — when nothing covers them — are chosen and opened.
    // Shift+Delete takes the chosen search out of the history, as in a browser's address line.
    if (panel === 'history' && event.key === 'Delete' && event.shiftKey && historyActive !== null) {
      event.preventDefault();
      removeEntry(history[historyActive]);
      return;
    }
    if (panel === 'history' && choosing) {
      event.preventDefault();
      if (historyActive === null) return;
      if (event.key === 'Enter') writeAgain(history[historyActive]);
      else setHistorySelected(Math.max(0, Math.min(history.length - 1, historyActive + step(event))));
      return;
    }
    if (panel === 'help' && choosing) {
      if (event.key === 'Enter') event.preventDefault();
      return;
    }
    // ⌘C / Ctrl+C with nothing selected in the line copies the chosen verse: the keyboard's «Копировать».
    if (panel === 'none' && isCopyVerseKey(event) && activeRow?.type === 'verse') {
      event.preventDefault();
      copyVerse(activeRow);
      return;
    }
    if ((event.key === 'ArrowDown' || event.key === 'ArrowUp') && pickable.length) {
      event.preventDefault();
      const now = active ?? -1;
      const next = pickable[Math.max(0, Math.min(pickable.length - 1, now + step(event)))].key;
      setSelectedKey(next);
      setChosenKey(next);
      // A verse reached is a verse chosen; a book's name among the suggestions is still being typed («Иоа»).
      if (pickable.find((row) => row.key === next)?.type === 'verse') keepShown();
      bringIntoSight(next);
      return;
    }
    if (event.key === 'Enter') {
      event.preventDefault();
      // Shift+Enter reads the chosen verse among its neighbours, the search staying where it is.
      if (event.shiftKey && showsContext) {
        const { model: now, searched } = understand(line);
        const chosenRow = deferred === line ? activeRow : rowForEnter(now.rows, selectedKey);
        if (chosenRow?.type === 'verse') {
          showContext(chosenRow, searched, line);
          return;
        }
      }
      // Typed fast and Enter at once: the rows on screen may still be of a shorter line («Пс 2» for «Пс 22»).
      if (deferred !== line) {
        const fresh = understand(line);
        const now = rowForEnter(fresh.model.rows, selectedKey);
        if (goesWider(fresh.model, fresh.hits, line)) run({ kind: 'byMeaning', on: true }, fresh.searched, line);
        else if (now) run(now.run, fresh.searched, line);
        return;
      }
      if (goesWider(model, hits, line)) run({ kind: 'byMeaning', on: true });
      else if (activeRow && 'run' in activeRow) run(activeRow.run);
    }
  };

  // Escape anywhere in the line, its panels or its results — a result button too: a panel goes first,
  // then the words; only an empty line lets the window around it close. Not a key from a window opened
  // over the page from inside the line's part of it (a book of the list below): portalled, its keys still
  // bubble here through React, and this took Escape from that window (Codex review, 2026-10-23).
  // Opened on its results: on a touch screen the keyboard would cover them until the line itself is pressed.
  const showsResultsFirst = overReload !== undefined && pageMatches('(pointer: coarse)');
  const takesFocus = autoFocus && !(live && showsResultsFirst);
  const unread = unreadOn?.line === lineOf(bible, line, asWords) ? unreadOn.limit : 0;
  const unfolded = unfoldedOn?.line === lineOf(bible, line, asWords) ? unfoldedOn.circles : undefined;
  // «Показать ещё» pressed is no verse: the first of those it brought is stood on.
  const standing = chosenKey === null || VERSE_KEY.test(chosenKey) ? chosenKey : selectedKey;
  const arrowsAt = selectedKey !== null && VERSE_KEY.test(selectedKey) && selectedKey !== pickable[0]?.key ? selectedKey : null;
  // Part of the Bible is not on the device: the place in a longer list waits for the rest.
  const isWhole = isAll && !thought?.judging;
  useLineOverReload(overReload ?? null, rootRef, { bible, line, asWords, limit: limitFor(line), chosen: standing, at: arrowsAt, circle, unfolded, unread }, isWhole, panel === 'none' ? model.rows.length : 0, isForgotten, livesOn ? { found: deferred === line && model.rows.some((row) => row.type === 'verse'), start: live, opened: openedKey } : null, (was) => {
    writeKept(was.line, was.asWords, !showsResultsFirst);
    setMore({ line: lineKey(was.line), asWords: was.asWords, limit: was.limit });
    setCircle(was.circle ?? null);
    setUnfoldedOn({ line: lineOf(bible, was.line, was.asWords), circles: was.unfolded ?? {}, holds: was.chosen });
    if (was.unread) setUnreadOn({ line: lineOf(bible, was.line, was.asWords), limit: was.unread });
    awaitedInSight.current = was.top === null ? was.at ?? was.chosen : null;
    setChosenKey(was.chosen);
    setSelectedKey(was.at ?? was.chosen);
  }, () => clear());
  const onEscape = (event: React.KeyboardEvent) => {
    if (event.key !== 'Escape' || !rootRef.current?.contains(event.target as Node)) return;
    // The reader's search window opens on its kept searches: with the line empty they are the window itself,
    // and one Escape closes it.
    const opening = openWithRecent && !line.trim();
    if (panel !== 'none' && !opening) {
      event.stopPropagation();
      setPanel('none');
      focusLine();
    } else if (line && overReload !== 'window') {
      // The reader's window is folded with its search in it; the ✕ of the line erases it.
      event.stopPropagation();
      clear();
    }
  };

  const insertSign = (sign: SearchSign) => {
    const input = inputRef.current;
    const start = input?.selectionStart ?? line.length;
    const end = input?.selectionEnd ?? line.length;
    const chosen = line.slice(start, end);
    const next = sign === '"' ? `${line.slice(0, start)}"${chosen}"${line.slice(end)}` : `${line.slice(0, start)}${sign}${line.slice(end)}`;
    const caret = sign === '"' ? start + 1 + chosen.length + (chosen ? 1 : 0) : start + 1;
    setLine(next);
    setSelectedKey(null);
    requestAnimationFrame(() => {
      inputRef.current?.focus();
      inputRef.current?.setSelectionRange(caret, caret);
    });
  };

  // A computer's width is known after the first paint (`useMediaQuery`): the cursor goes into the line
  // then, once, unless the person is already somewhere else on the page.
  const focusedOnce = useRef(false);
  useEffect(() => {
    if (!takesFocus || focusedOnce.current) return;
    focusedOnce.current = true;
    const elsewhere = document.activeElement && document.activeElement !== document.body;
    if (!elsewhere) inputRef.current?.focus();
  }, [takesFocus]);

  const typed = line.trim() !== '';
  // A phone: «?» and the clock sit in the line while it is empty; while typing, «Как искать» is in the
  // bar over the keyboard, and the line keeps its room for the words.
  const showTools = !touch || wide || !typed;
  const showSigns = touch && focused;
  const iconSize = touch ? 'h-11 w-11' : 'h-[34px] w-[34px]';
  const placeholder = t(`bible.search.examples.${bible}.${wide ? 'placeholderWide' : 'placeholderNarrow'}`);
  const listId = `${baseId}-list`;
  const historyId = `${baseId}-history`;
  const showResults = typed && panel === 'none';
  // The results are drawn again only when they change: a letter typed leaves the hundred verses shown alone while the
  // deferred search catches up (Codex review, 2026-10-27; `SearchResults` is memoized).
  const onResultRun = useStableHandler((intent: Intent) => run(intent));
  const onResultChoose = useStableHandler((key: string) => {
    setSelectedKey(key);
    setChosenKey(key);
    keepShown();
  });
  const onResultCopy = useStableHandler(copyVerse);
  const onResultContext = useStableHandler((row: VerseRow) => showContext(row));
  const onResultHowTo = useStableHandler(() => setPanel('help'));
  const onResultToggleBooks = useStableHandler(() => unfoldBy(resultsRef.current?.querySelector('[data-books]') ?? null, () => { setAllBooks((now) => !now); return null; }));
  // «Все 9 — в Библии»: the found verses beside the text, the first of their list the one opened (`foundOrder.ts`).
  const { by: foundBy } = foundOrder.useChoice();
  const foundHere = versesListed(model, hits);
  // The list at rest tells the history its number, so the history never has to make the list again.
  const isAtRest = panel === 'none' && deferred === line && !index.loading && index.wordFormsReady && index.indexed >= index.total && wordsRead && similar !== 'pending' && model.widen !== 'asking' && !thought?.waits && thought?.judging !== 'asking' && thought?.more !== 'asking';
  const opened = isAtRest ? opensWith(model, hits) : null;
  useEffect(() => {
    if (opened === null) return undefined;
    const rest = setTimeout(() => tellCount({ line: searchedLine, bible, asWords }, uid, opened), COUNT_RESTS_MS);
    return () => clearTimeout(rest);
  }, [opened, searchedLine, bible, asWords, uid, history.length, history[0]?.at]);
  const openAllFound = useStableHandler(() => {
    const [first] = foundInOrder(foundBy === 'meaning' ? foundHere.slice(0, 1) : foundHere, order);
    if (!first || !onOpenFound) return;
    run({ kind: 'open', target: { bookId: first.bookId, chapter: first.chapter, verse: first.verse }, fromSearch: true, withFound: true });
  });
  const allInBible = useMemo(() => (onOpenFound && foundHere.length ? { label: t('bible.search.allInBible', { count: foundHere.length }), count: foundHere.length, onPress: openAllFound } : null),
    [onOpenFound, foundHere.length, t, openAllFound]);
  const showKeys = !touch && pickable.length > 1;
  const keysCopy = activeRow?.type === 'verse' ? withModifier('C') : null;
  const keysContext = showsContext && activeRow?.type === 'verse';
  const keysHint = useMemo(() => (showKeys ? { esc: t(overReload === 'window' ? 'bible.search.keysClose' : 'bible.search.keysClear'), copy: keysCopy, context: keysContext } : null), [showKeys, keysCopy, keysContext, overReload, t]);
  const card = surface === 'page'
    ? 'mt-2 w-full overflow-hidden rounded-xl border border-gray-200 bg-white shadow-sm dark:border-gray-700 dark:bg-gray-900'
    : 'mt-2';

  return (
    <div ref={rootRef} className="flex min-w-0 flex-col" style={lineHeight === null ? undefined : { '--bible-line-height': `${lineHeight}px` } as CSSProperties} onKeyDown={onEscape}>
      {/* In a window the line stays at the top as the window scrolls; its `before:` band covers the window's own top padding,
          where scrolled text showed above it (a chapter read under it, 2026-12-14). */}
      <div ref={lineRef} className={surface === 'window' ? `sticky top-0 z-10 -mx-1 bg-white px-1 pb-1 before:pointer-events-none before:absolute before:inset-x-0 before:bottom-full before:bg-white dark:bg-gray-900 dark:before:bg-gray-900 ${wide ? 'before:h-5' : 'before:h-2.5'}` : 'w-full'}>
        <div
          className={`flex items-center gap-2 rounded-xl border bg-white pl-3.5 transition dark:bg-gray-950 ${wide ? 'h-[52px] pr-2' : 'h-12 pr-1'} ${focused
            ? 'border-indigo-500 ring-[3px] ring-indigo-500/20 dark:border-indigo-400 dark:ring-indigo-400/25'
            : 'border-gray-300 shadow-sm dark:border-gray-600'}`}
          onMouseDown={(event) => {
            // A press on the line's empty room puts the cursor in it, as a field does.
            if (event.target === event.currentTarget) {
              event.preventDefault();
              inputRef.current?.focus();
            }
          }}
        >
          <MagnifyingGlassIcon className="h-5 w-5 shrink-0 text-gray-400" aria-hidden="true" />
          <input
            ref={inputRef}
            type="text"
            role="combobox"
            aria-label={t('bible.search.label')}
            aria-expanded={showResults && pickable.length > 0}
            aria-controls={listId}
            aria-autocomplete="list"
            aria-activedescendant={showResults && !touch && activeRow ? optionId(activeRow.key) : undefined}
            value={line}
            onChange={(event) => {
              setLine(event.target.value);
              setMeaningOf(null);
              setCircle(null);
              setSelectedKey(null);
              setChosenKey(null);
              setAsWords(false);
              setAllBooks(false);
              setFixChapters(false);
              if (panel !== 'none') setPanel('none');
            }}
            onKeyDown={onKeyDown}
            onFocus={() => setFocused(true)}
            onCompositionStart={() => setComposing(true)}
            onCompositionEnd={() => setComposing(false)}
            onBlur={() => window.setTimeout(onLineLeft, 0)}
            autoFocus={takesFocus}
            autoComplete="off"
            autoCorrect="off"
            autoCapitalize="off"
            spellCheck={false}
            enterKeyHint="go"
            placeholder={placeholder}
            // 16px on a phone: a smaller field makes iOS zoom the page in on focus.
            className={`min-w-0 flex-1 bg-transparent text-gray-900 outline-none placeholder:text-gray-400 dark:text-white dark:placeholder:text-gray-500 ${wide ? 'text-lg' : 'text-base'}`}
          />
          {/* «Все 9 — в Библии» lives in the line, not over the results: there the list carried it away as soon as it was
              scrolled (the owner, 2026-11-29: «перенести внутрь поиска, чтобы она всегда была видна»). */}
          {allInBible && showResults ? <AllInBibleButton allInBible={allInBible} /> : null}
          {typed ? (
            <button type="button" onClick={clear} aria-label={t('bible.search.clear')} title={t('bible.search.clear')} className={`${ICON_BUTTON} ${iconSize} text-gray-400 hover:bg-gray-100 hover:text-gray-600 dark:hover:bg-gray-800`}>
              <XCircleIcon className="h-5 w-5" aria-hidden="true" />
            </button>
          ) : null}
          {showTools ? (
            <>
              <button
                type="button"
                onClick={() => openPanel('history')}
                aria-label={t('bible.search.history')}
                aria-expanded={panel === 'history'}
                title={t('bible.search.history')}
                className={`${ICON_BUTTON} ${iconSize} ${panel === 'history' ? 'bg-indigo-50 text-indigo-600 dark:bg-indigo-500/15 dark:text-indigo-300' : 'text-gray-400 hover:bg-gray-100 hover:text-gray-600 dark:hover:bg-gray-800'}`}
              >
                <ClockIcon className="h-5 w-5" aria-hidden="true" />
              </button>
              <button
                type="button"
                onClick={() => openPanel('help')}
                aria-label={t('bible.search.help')}
                aria-expanded={panel === 'help'}
                title={t('bible.search.help')}
                className={`${ICON_BUTTON} ${iconSize} ${panel === 'help' ? 'bg-indigo-50 text-indigo-600 dark:bg-indigo-500/15 dark:text-indigo-300' : 'text-gray-400 hover:bg-gray-100 hover:text-gray-600 dark:hover:bg-gray-800'}`}
              >
                <QuestionMarkCircleIcon className="h-5 w-5" aria-hidden="true" />
              </button>
            </>
          ) : null}
        </div>
        {showSigns ? <SignBar onSign={insertSign} onHelp={() => setPanel('help')} /> : null}
      </div>

      {panel === 'help' ? (
        <div className={`${card} ${surface === 'page' ? 'px-4 pb-4 pt-3.5' : 'px-1 pt-2'}`}>
          <SearchHelp bible={bible} columns={wide && surface === 'page' ? 2 : 1} touch={touch} onTry={(example) => write(example)} />
        </div>
      ) : null}

      {panel === 'history' ? (
        <section id={historyId} aria-label={t('bible.search.history')} className={`${card} ${surface === 'page' ? 'px-4 pb-3 pt-3.5' : 'px-1 pt-2'}`}>
          <SearchHistory
            rows={historyRows}
            selected={touch ? null : historyActive}
            touch={touch}
            cleared={cleared !== null}
            example={t(`bible.search.examples.${bible}.book`)}
            onPick={writeAgain}
            onTry={(example) => write(example)}
            onRemove={removeEntry}
            onClear={() => {
              declineAll();
              historyRemoved.current += 1;
              setCleared(clearSearchHistory());
            }}
            onUndo={() => {
              if (cleared) restoreSearchHistory(cleared);
              setCleared(null);
            }}
          />
          {!touch && history.length ? (
            <p className="mt-2 flex flex-wrap items-center gap-x-4 border-t border-gray-100 pt-2.5 text-xs text-gray-500 dark:border-gray-800 dark:text-gray-400">
              <span>↑ ↓ {t('bible.search.keysPick')}</span>
              <span>↵ {t('bible.search.keysAgain')}</span>
              <span>Esc {t('bible.search.keysClose')}</span>
              <span>Shift+Delete {t('bible.search.keysRemove')}</span>
            </p>
          ) : null}
        </section>
      ) : null}

      {preparationFailed && <SearchPreparationFailure onRetry={retryPreparation} />}
      {showResults ? (
        <div className={`${card} ${surface === 'window' ? '-mx-1' : ''}`}>
          <SearchResults
            listRef={resultsRef}
            model={model}
            listId={listId}
            textLang={language}
            selectedKey={litKeyOf(touch, chosenKey, activeKey)}
            wide={wide}
            touch={touch}
            showHowTo={touch && !wide && !focused && surface === 'page'}
            keysHint={keysHint}
            optionId={optionId}
            onRun={onResultRun}
            onChoose={onResultChoose}
            onCopy={onResultCopy}
            copiedKey={isCopied ? copiedKey : null}
            onContext={showsContext ? onResultContext : undefined}
            onHowTo={onResultHowTo}
            onToggleBooks={onResultToggleBooks}
            actionLabel={actionLabel}
            readLabels={readLabels}
          />
        </div>
      ) : null}

      {/* Where a verse is chosen for something else («Сюда»), its window only shows it. */}
      <VerseSheet reference={contextReference} onClose={() => setContext(null)} openInBible={actionLabel ? undefined : openFromContext} />

      {!typed && (surface === 'page' || panel === 'none') ? children : null}
    </div>
  );
}
