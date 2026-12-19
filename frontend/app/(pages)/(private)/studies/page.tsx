'use client';

import {
  ChevronDownIcon,
  ChevronUpIcon,
  ClipboardDocumentListIcon,
  MagnifyingGlassIcon,
  PlusIcon,
  SparklesIcon,
  LinkIcon,
  XMarkIcon,
} from '@heroicons/react/24/outline';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { parseAsNativeArrayOf, parseAsString, parseAsStringLiteral, useQueryState, useQueryStates } from 'nuqs';
import { useDeferredValue, useEffect, useMemo, useState, useCallback } from 'react';
import { toast } from 'sonner';
import '@locales/i18n';

import { BibleIcon } from '@/components/bible/BibleIcon';
import { ScriptureWrittenIn } from '@/components/bible/ScriptureLinks';
import { ScriptureLinksInWindow } from '@/components/bible/VerseWindow';
import { CommentDialog, type CommentTarget } from '@/components/CommentDialog';
import { CommentIcon } from '@/components/Icons';
import { ListReadFeedback } from '@/components/ListReadFeedback';
import Select from '@/components/ui/Select';
import { useScrollSelection } from '@/hooks/useScrollSelection';
import { useSearchInputQuery } from '@/hooks/useSearchInputQuery';
import { useSlidingRow } from '@/hooks/useSlidingRow';
import { useStudyNotes } from '@/hooks/useStudyNotes';
import { useStudyNoteShareLinks } from '@/hooks/useStudyNoteShareLinks';
import { useTags } from '@/hooks/useTags';
import { ScriptureReference, StudyNote } from '@/models/models';
import { resolveAppLocale } from '@/utils/appLocale';
import { getBooksForDropdown } from '@/utils/bibleBooks';
import { newClientId } from '@/utils/clientId';
import { isKnownOffline } from '@/utils/connectivity';
import { studyNoteLanguage } from '@/utils/documentLanguage';
import { listReadState } from '@/utils/listReadState';
import { carriesTags, TAG_LENS_PARAM, TAG_MATCH_PARAM } from '@/utils/noteTagUsage';
import { formatScriptureReference, scriptureReferenceSearchText, studyNoteSearchText } from '@/utils/scriptureReference';
import { inStudyNoteTab, STUDY_NOTE_TABS, type StudyNoteTab } from '@/utils/studyNoteTabs';
import { STUDIES_ACTION } from '@/utils/themeColors';
import { useTranslation } from '@locales/useTranslation';

import { CommentCard } from './CommentCard';
import ShareNoteModal from './components/ShareNoteModal';
import UnfinishedNoteDrafts from './components/UnfinishedNoteDrafts';
import ScriptureRefPicker from './ScriptureRefPicker';
import { AnalysesInvitation, StudyAnalysisWindow, useListArrival, useStudyAnalysisOpening } from './StudyAnalysisWindow';
import StudyNoteCard from './StudyNoteCard';

import type { AppLocale } from '@/utils/appLocale';

/** The main button's word in a tab that makes something else than a note. */
const ADD_BUTTON_WORD: Partial<Record<StudyNoteTab, string>> = { comments: 'newComment', analyses: 'newAnalysis' };
const TAG_FILTERS = {
  [TAG_LENS_PARAM]: parseAsNativeArrayOf(parseAsString),
  [TAG_MATCH_PARAM]: parseAsStringLiteral(['any'] as const),
};
const TAG_OPTION_PREFIX = 'tag:';
const COMBINED_TAG_OPTION = 'combined';

export default function StudiesPage() {
  const { t, language: interfaceLanguage } = useTranslation();
  const router = useRouter();
  const noteSource = useStudyNotes();
  const { uid, notes, confirmedCreationIds, loading: notesLoading, error: notesError } = noteSource;
  const notesRead = listReadState(noteSource);
  const canDescribeNotes = notesRead === 'ready';
  const {
    shareLinks,
    loading: shareLinksLoading,
    error: shareLinksError,
    complete: shareLinksComplete,
    checking: shareLinksChecking,
    createShareLink,
    deleteShareLink,
  } = useStudyNoteShareLinks();
  const { tags: tagData } = useTags(uid);


  // Get current locale for Bible data
  const bibleLocale: AppLocale = useMemo(() => resolveAppLocale(interfaceLanguage), [interfaceLanguage]);

  // Get localized book list for dropdowns
  const bookList = useMemo(() => getBooksForDropdown(bibleLocale), [bibleLocale]);

  // Tags
  const availableTags = useMemo(() => {
    const allTags = [...(tagData.requiredTags ?? []), ...(tagData.customTags ?? [])];
    return allTags.map((tag) => tag.name);
  }, [tagData.customTags, tagData.requiredTags]);

  // Query persistence and instant clear/input behavior are shared with the sermon list.
  const { value: search, setValue: setSearch, inputRef: searchInputRef, written: searchWritten } = useSearchInputQuery('search');
  const [{ tag: chosenTags, tagMatch }, setTagFilters] = useQueryStates(TAG_FILTERS);
  const tagFilters = useMemo(() => [...new Set(chosenTags.filter(Boolean))], [chosenTags]);
  const [bookFilter, setBookFilter] = useQueryState('book', { defaultValue: '' });

  // Type tabs
  const [activeTab, setActiveTab] = useQueryState<StudyNoteTab>('tab', { defaultValue: 'all', parse: (val) => val as StudyNoteTab });

  // Note counts by type (computed from all notes, not filtered)
  const noteCounts = useMemo(() => ({
    all: notes.length,
    notes: notes.filter(n => inStudyNoteTab(n, 'notes')).length,
    comments: notes.filter(n => inStudyNoteTab(n, 'comments')).length,
    questions: notes.filter(n => inStudyNoteTab(n, 'questions')).length,
    analyses: notes.filter(n => inStudyNoteTab(n, 'analyses')).length,
  }), [notes]);

  const shareLinksByNoteId = useMemo(
    () => new Map(shareLinks.map((link) => [link.noteId, link])),
    [shareLinks]
  );

  const [shareNote, setShareNote] = useState<StudyNote | null>(null);
  // A comment opens in its window, edited only there; a new one chooses its verse or chapter first.
  const [commentWindow, setCommentWindow] = useState<{ kind: 'edit'; id: string } | { kind: 'new'; reference: ScriptureReference | null; choosing?: boolean } | null>(null);

  // A passage's analysis opens over the list in the Bible's own analysis screen (`StudyAnalysisWindow`); any other note
  // on its page.
  const analysis = useStudyAnalysisOpening(notes, notesLoading);
  const applySearch = (value: string) => analysis.leaveForList(() => setSearch(value));
  const applyBook = (value: string) => analysis.leaveForList(() => { void setBookFilter(value); });
  const applyTag = (value: string) => analysis.leaveForList(() => {
    void setTagFilters({ tag: value ? [value] : [], tagMatch: null });
  });
  // Opened at an analysis from the Bible («Все разборы»): its card in sight, lit for a moment.
  const arrivedAt = useListArrival(notes);
  const tabRow = useSlidingRow<HTMLDivElement>();
  useScrollSelection(tabRow.rowRef, 'horizontal', '[aria-current="true"]', activeTab);
  const { open: openAnalysis, leaveForList } = analysis;
  const openNote = useCallback((note: StudyNote, editing: boolean) => {
    if (note.type === 'analysis') openAnalysis(note, editing);
    else leaveForList(() => { void searchWritten().then(() => router.push(`/studies/${note.id}${window.location.search}`)); });
  }, [leaveForList, openAnalysis, router, searchWritten]);

  // Expand state
  const [expandedNoteIds, setExpandedNoteIds] = useState<Set<string>>(new Set());


  // Merge available tags with tags from notes
  const tagOptions = useMemo(() => {
    const fromNotes = new Set<string>();
    notes.forEach((n) => n.tags.forEach((tag) => fromNotes.add(tag)));
    return Array.from(new Set([...availableTags, ...fromNotes, ...tagFilters])).sort((a, b) =>
      a.localeCompare(b)
    );
  }, [availableTags, notes, tagFilters]);

  /**
   * The field answers the keystroke at once; the list follows when the browser is free
   * (BUG-20260809-studies-search-lag). Filtering, snippets and highlighting of every card ran
   * inside the keystroke itself, so with a few hundred notes each letter froze the field for
   * a noticeable moment. The list below is built from this deferred value and memoized, so the
   * urgent render of a keystroke reuses it untouched and a newer letter interrupts a stale one.
   */
  const deferredSearch = useDeferredValue(search);
  const searchQuery = useMemo(() => deferredSearch.trim(), [deferredSearch]);
  // The results still describe an earlier query: say so, and keep bulk actions off them until they catch up.
  const resultsCatchingUp = search !== deferredSearch;

  // Tokenized search for multi-word matching (AND across tokens, order-agnostic)
  const searchTokens = useMemo(
    () => searchQuery.toLowerCase().split(/\s+/).filter(Boolean),
    [searchQuery]
  );

  const matchesSearchTokens = useCallback(
    (note: StudyNote) => {
      if (searchTokens.length === 0) return true;

      const tokens = searchTokens;
      const title = (note.title || '').toLowerCase();
      const content = (note.content || '').toLowerCase();

      const tagsMatch = note.tags.some((tag) => {
        const lowered = tag.toLowerCase();
        return tokens.some((token) => lowered.includes(token));
      });

      // Matched by what the card shows — both the abbreviation and the spelled-out name, the
      // Psalms renumbered as displayed (`scriptureReferenceSearchText`).
      const refsMatch = note.scriptureRefs.some((ref) => {
        const refText = scriptureReferenceSearchText(ref, bibleLocale);
        return tokens.some((token) => refText.includes(token));
      });

      const contentMatch = tokens.some((token) => content.includes(token));
      const titleMatch = tokens.some((token) => title.includes(token));

      return contentMatch || tagsMatch || refsMatch || titleMatch;
    },
    [searchTokens, bibleLocale]
  );

  // Filter notes
  const filteredNotes = useMemo(() => {
    return notes
      // Tab filter
      .filter((note) => inStudyNoteTab(note, activeTab))
      .filter((note) => carriesTags(note.tags, tagFilters, tagMatch ?? 'all'))
      .filter((note) =>
        bookFilter
          ? note.scriptureRefs.some((ref) => ref.book.toLowerCase() === bookFilter.toLowerCase())
          : true
      )
      .filter((note) => {
        if (searchTokens.length === 0) return true;
        const haystack = studyNoteSearchText(note, bibleLocale);

        return searchTokens.every((token) => haystack.includes(token));
      })
      .sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime());
  }, [notes, activeTab, tagFilters, tagMatch, bookFilter, searchTokens, bibleLocale]);

  const visibleNotes = useMemo(
    () => filteredNotes.filter((note) => matchesSearchTokens(note)),
    [filteredNotes, matchesSearchTokens]
  );

  // Auto-expand all matching notes when searching
  // Auto-expand removed to allow Contextual Search Snippets to be visible in collapsed state.
  // User can manually expand if they want to see the full note.
  useEffect(() => {
    if (!searchQuery) {
      // Collapse all when search is cleared to reset view
      setExpandedNoteIds(new Set());
    }
  }, [searchQuery]);

  // Stats
  const stats = useMemo(() => {
    const booksCount = notes.reduce<Record<string, number>>((acc, note) => {
      note.scriptureRefs.forEach((ref) => {
        acc[ref.book] = (acc[ref.book] || 0) + 1;
      });
      return acc;
    }, {});
    return { total: notes.length, booksCount };
  }, [notes]);

  const booksLeaderboard = useMemo(
    () =>
      Object.entries(stats.booksCount)
        .sort((a, b) => b[1] - a[1])
        .slice(0, 4),
    [stats.booksCount]
  );



  // Derived, never stored: with a separate flag the button kept offering "collapse all"
  // over a list the reader had already folded shut card by card.
  const allExpanded =
    visibleNotes.length > 0 && visibleNotes.every((note) => expandedNoteIds.has(note.id));

  const handleExpandAll = () => {
    setExpandedNoteIds(allExpanded ? new Set() : new Set(visibleNotes.map((n) => n.id)));
  };

  const handleToggleNoteExpanded = useCallback((noteId: string) => {
    setExpandedNoteIds((previous) => {
      const next = new Set(previous);
      if (!next.delete(noteId)) next.add(noteId);
      return next;
    });
  }, []);

  const handleAddNote = () => leaveForList(() => {
    // In the comments' tab the main button writes a comment, in its window, not a note on its page.
    if (activeTab === 'comments') {
      setCommentWindow({ kind: 'new', reference: null });
      return;
    }
    // An analysis starts on the Bible's text, its verses chosen there — said on the way, for the Bible says nothing of it.
    if (activeTab === 'analyses') {
      toast(t('studiesWorkspace.newAnalysisHint'));
      router.push('/bible');
      return;
    }
    router.push('/studies/new');
  });


  const handleShareNote = useCallback((note: StudyNote) => {
    setShareNote(note);
  }, []);

  // Same elements while the deferred query is unchanged: a keystroke's urgent render skips every card.
  const noteCards = useMemo(
    () =>
      visibleNotes.map((note) => (
        // A note's title says its language too, for a reference its body alone does not.
        <ScriptureWrittenIn key={note.id} language={studyNoteLanguage(note)}>
        {note.type === 'comment' ? (
          <CommentCard note={note} searchQuery={searchQuery} onOpen={(id) => setCommentWindow({ kind: 'edit', id })} />
        ) : (
        <StudyNoteCard
          note={note}
          bibleLocale={bibleLocale}
          isExpanded={expandedNoteIds.has(note.id)}
          isLit={arrivedAt === note.id}
          onToggleExpand={handleToggleNoteExpanded}
          onEdit={(n) => openNote(n, true)}
          onOpen={(n) => openNote(n, false)}
          searchQuery={searchQuery}
          onShare={handleShareNote}
          hasShareLink={shareLinksByNoteId.has(note.id)}
        />
        )}
        </ScriptureWrittenIn>
      )),
    [visibleNotes, bibleLocale, expandedNoteIds, arrivedAt, handleToggleNoteExpanded, openNote, searchQuery, handleShareNote, shareLinksByNoteId]
  );

  const clearFilters = () => analysis.leaveForList(() => {
    setSearch('');
    void setTagFilters(null);
    void setBookFilter('');
  });

  const hasActiveFilters = Boolean(search || tagFilters.length || bookFilter);
  const tagSelection = tagFilters.length > 1 ? COMBINED_TAG_OPTION : tagFilters.length ? TAG_OPTION_PREFIX + tagFilters[0] : '';

  return (
    // A reference in a note opens over the list; each note's own words say the Bible its references were written in.
    <ScriptureLinksInWindow>
    <section className="space-y-4 md:space-y-6">
      {/* Header */}
      <header className="space-y-4">
        <div className="inline-flex items-center gap-2 rounded-full bg-emerald-50 px-3 py-1 text-xs font-semibold uppercase tracking-wide text-emerald-700 ring-1 ring-emerald-100 dark:bg-emerald-900/30 dark:text-emerald-100 dark:ring-emerald-800/60">
          <SparklesIcon className="h-4 w-4" />
          {t('workspaces.studies.badge')}
        </div>
        <div className="flex flex-col gap-4 md:flex-row md:items-center md:justify-between md:gap-3">
          <div className="space-y-1">
            <h1 className="text-3xl font-bold text-gray-900 dark:text-gray-50">
              {t('workspaces.studies.title')}
            </h1>
            <p className="text-sm text-gray-600 dark:text-gray-300 max-w-2xl">
              {t('workspaces.studies.description')}
            </p>
          </div>

          {/* Add button */}
          <div className="flex w-full flex-col sm:flex-row gap-2 md:w-auto md:items-center">
            <Link
              href="/studies/share-links"
              onNavigate={event => {
                event.preventDefault();
                leaveForList(() => router.push('/studies/share-links'));
              }}
              className="inline-flex w-full items-center justify-center gap-2 rounded-lg border border-gray-200 bg-white px-4 py-2 text-sm font-semibold text-gray-700 shadow-sm transition hover:bg-gray-50 dark:border-gray-700 dark:bg-gray-800 dark:text-gray-200 dark:hover:bg-gray-700 sm:w-auto"
            >
              <LinkIcon className="h-4 w-4" />
              {t('studiesWorkspace.shareLinks.manageButton')}
            </Link>
            <button
              onClick={handleAddNote}
              className={`inline-flex w-full items-center justify-center gap-2 rounded-lg px-4 py-2 text-sm font-semibold shadow-sm transition sm:w-auto ${STUDIES_ACTION}`}
            >
              <PlusIcon className="h-4 w-4" />
              {t(`studiesWorkspace.${ADD_BUTTON_WORD[activeTab] ?? 'newNote'}`)}
            </button>
          </div>
        </div>

        <UnfinishedNoteDrafts uid={uid} notes={notes} confirmedCreationIds={confirmedCreationIds} confirmedDictationSources={noteSource.confirmedDictationSources} listCreations={noteSource.listStudyNoteCreations} canClassifyRecordings={canDescribeNotes} beforeNavigate={leaveForList} />

        {/* Stats bar */}
        {canDescribeNotes && <div className="flex flex-wrap items-center gap-4 text-sm text-gray-600 dark:text-gray-300">
          <div className="flex items-center gap-2">
            <ClipboardDocumentListIcon className="h-5 w-5" />
            <span>
              {stats.total} {t('studiesWorkspace.stats.notesLabel', { count: stats.total })}
            </span>
          </div>
          {booksLeaderboard.length > 0 && (
            <>
              <span className="text-gray-300 dark:text-gray-600">•</span>
              <div className="flex items-center gap-2">
                <BibleIcon className="h-4 w-4" aria-hidden="true" />
                <span>{Object.keys(stats.booksCount).length} {t('studiesWorkspace.stats.booksLabel', { count: Object.keys(stats.booksCount).length })}</span>
              </div>
            </>
          )}
        </div>}
      </header>

      {/* Type Tabs */}
      {/* Five tabs fit a computer; on a narrow phone the row slides under the finger rather than clip a word. */}
      {/* The row scrolls inside its frame, so the frame's line under the tabs never fades with the row's ends. */}
      <div className="-mx-4 border-b border-gray-200 dark:border-gray-700 sm:mx-0">
        <div ref={tabRow.rowRef} className={`relative overflow-x-auto ${tabRow.fade}`}>
          <div className="flex w-max min-w-full px-4 sm:px-0">
            {STUDY_NOTE_TABS.map((tab) => (
              <button
                key={tab}
                onClick={() => analysis.selectListTab(tab === activeTab, () => { void setActiveTab(tab); })}
                aria-current={activeTab === tab ? 'true' : undefined}
                className={`relative shrink-0 whitespace-nowrap px-3 py-2.5 text-sm font-medium transition-colors sm:px-4
                  ${activeTab === tab
                    ? 'text-emerald-600 dark:text-emerald-400'
                    : 'text-gray-500 hover:text-gray-700 dark:text-gray-400 dark:hover:text-gray-200'
                  }`}
              >
                {t(`studiesWorkspace.tabs.${tab}`)}
                {/* Show count in parentheses for non-question tabs */}
                {canDescribeNotes && tab !== 'questions' && (
                  <span className={`ml-1.5 ${activeTab === tab ? 'text-emerald-600 dark:text-emerald-400' : 'text-gray-500 dark:text-gray-400'}`}>
                    ({noteCounts[tab]})
                  </span>
                )}

                {/* Active tab indicator */}
                {activeTab === tab && (
                  <span className="absolute bottom-0 left-0 right-0 h-0.5 bg-emerald-500" />
                )}

                {/* Amber badge for questions (always show if > 0, replaces parentheses count) */}
                {canDescribeNotes && tab === 'questions' && noteCounts.questions > 0 && (
                  <span className="ml-1.5 inline-flex items-center justify-center rounded-full bg-amber-100 px-1.5 py-0.5 text-xs font-medium text-amber-700 dark:bg-amber-900/40 dark:text-amber-300">
                    {noteCounts.questions}
                  </span>
                )}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Search and Filters */}
      <div className="space-y-3">
        {/* Search bar */}
        <div className="flex flex-col gap-3 md:flex-row md:items-center">
          <div className="relative flex-1">
            <MagnifyingGlassIcon className="pointer-events-none absolute left-3 top-1/2 h-5 w-5 -translate-y-1/2 text-gray-400" />
            {search.trim() && (
              <button
                type="button"
                onClick={() => applySearch('')}
                className="absolute right-2 top-1/2 flex -translate-y-1/2 items-center gap-1 rounded-md bg-gray-100 px-2.5 py-1 text-xs font-medium text-gray-600 transition hover:bg-gray-200 focus:outline-none focus:ring-2 focus:ring-emerald-200 dark:bg-gray-700 dark:text-gray-200 dark:hover:bg-gray-600"
                aria-label={t('studiesWorkspace.clearSearch')}
              >
                <XMarkIcon className="h-4 w-4" />
                <span className="hidden sm:inline">{t('studiesWorkspace.clearSearch')}</span>
              </button>
            )}
            <input
              ref={searchInputRef}
              value={search}
              onChange={(e) => applySearch(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Escape') applySearch(''); }}
              placeholder={t('studiesWorkspace.searchPlaceholder')}
              className="w-full rounded-lg border border-gray-200 bg-white py-2.5 pl-10 pr-12 sm:pr-28 text-sm shadow-sm focus:border-emerald-500 focus:outline-none focus:ring-2 focus:ring-emerald-200 dark:border-gray-700 dark:bg-gray-800 dark:text-white"
            />
          </div>

          {/* Filter toggles */}
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
            {/* Both filters keep the same width whatever their longest option is: letting the
                browser size them made the tag filter twice the book filter's width and left
                its label stranded far from its arrow. */}
            <Select
              size="md"
              accent="emerald"
              value={bookFilter || ''}
              onChange={(e) => applyBook(e.target.value)}
              wrapperClassName="w-full sm:w-52"
              aria-label={t('studiesWorkspace.filterByBook')}
            >
              <option value="">{t('studiesWorkspace.filterByBook')}</option>
              {bookList.map((book) => (
                <option key={book.id} value={book.id}>
                  {book.name}
                </option>
              ))}
            </Select>

            <Select
              size="md"
              accent="emerald"
              value={tagSelection}
              onChange={(e) => applyTag(e.target.value.slice(TAG_OPTION_PREFIX.length))}
              wrapperClassName="w-full sm:w-52"
              aria-label={t('studiesWorkspace.filterByTag')}
            >
              <option value="">{t('studiesWorkspace.filterByTag')}</option>
              {tagFilters.length > 1 && (
                <option value={COMBINED_TAG_OPTION} disabled>
                  {tagFilters.map(tag => t('studiesWorkspace.tagOverview.quoted', { tag }))
                    .join(` ${t(tagMatch === 'any' ? 'studiesWorkspace.tagOverview.joinAny' : 'studiesWorkspace.tagOverview.joinAll')} `)}
                </option>
              )}
              {tagOptions.map((tag) => (
                <option key={tag} value={TAG_OPTION_PREFIX + tag}>
                  {tag}
                </option>
              ))}
            </Select>

            {hasActiveFilters && (
              <button
                onClick={clearFilters}
                className="inline-flex items-center justify-center gap-1 rounded-lg border border-gray-200 px-3 py-2.5 text-sm text-gray-600 transition hover:bg-gray-50 dark:border-gray-700 dark:text-gray-300 dark:hover:bg-gray-800 sm:w-auto"
              >
                <XMarkIcon className="h-4 w-4" />
                {t('common.clearFilters') || 'Clear'}
              </button>
            )}
          </div>
        </div>
      </div>

      <div
        data-testid="study-results"
        aria-busy={resultsCatchingUp}
        className="space-y-4 md:space-y-6"
        // Dimmed only when catching up takes a moment, so a quick list never flickers.
        style={{ opacity: resultsCatchingUp ? 0.6 : 1, transition: resultsCatchingUp ? 'opacity 0.2s 0.2s linear' : 'opacity 0s linear' }}
      >
      {/* Results header with expand/collapse */}
      <div className="flex items-center justify-between">
        <div className="text-sm text-gray-600 dark:text-gray-400">
          {canDescribeNotes && (hasActiveFilters ? (
            <span>
              {t('studiesWorkspace.matchingNotes')}: <strong>{visibleNotes.length}</strong>
            </span>
          ) : (
            <span>
              {t(activeTab === 'all' ? 'studiesWorkspace.allNotes' : `studiesWorkspace.tabs.${activeTab}`)}: <strong>{visibleNotes.length}</strong>
            </span>
          ))}
        </div>

        {/* Only a note folds: a list of comments alone has nothing to unfold. */}
        {visibleNotes.some((note) => note.type !== 'comment') && (
          <button
            onClick={handleExpandAll}
            disabled={resultsCatchingUp}
            className="inline-flex items-center gap-1.5 rounded-lg border border-gray-200 px-3 py-1.5 text-sm font-medium text-gray-600 transition hover:bg-gray-50 dark:border-gray-700 dark:text-gray-300 dark:hover:bg-gray-800"
          >
            {allExpanded ? (
              <>
                <ChevronUpIcon className="h-4 w-4" />
                {t('studiesWorkspace.collapseAll') || 'Collapse all'}
              </>
            ) : (
              <>
                <ChevronDownIcon className="h-4 w-4" />
                {t('studiesWorkspace.expandAll') || 'Expand all'}
              </>
            )}
          </button>
        )}
      </div>

      {/* Notes list */}
      {!notesLoading && notesRead === 'loading' && <ListReadFeedback state={notesRead} />}
      {notesError && (
        <div className="rounded-lg border border-red-200 bg-red-50 p-4 text-sm text-red-800 dark:border-red-800 dark:bg-red-950 dark:text-red-100">
          {t(isKnownOffline() ? 'studiesWorkspace.loadOffline' : 'studiesWorkspace.loadError')}
        </div>
      )}

      {notesLoading ? (
        <div className="space-y-4">
          {[1, 2, 3].map((i) => (
            <div
              key={i}
              className="h-24 animate-pulse rounded-xl border border-gray-200 bg-gray-100 dark:border-gray-700 dark:bg-gray-800"
            />
          ))}
        </div>
      ) : visibleNotes.length === 0 && activeTab === 'comments' && !hasActiveFilters && canDescribeNotes ? (
        // The comments' tab on its first opening: what will be here and where it starts — an invitation, not an error.
        <div className="flex flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-gray-300 bg-white px-6 py-12 text-center dark:border-gray-700 dark:bg-gray-900">
          <span className="inline-flex h-10 w-10 items-center justify-center rounded-full bg-gray-500"><CommentIcon className="h-5 w-5 text-white" /></span>
          <p className="mt-1 text-base font-semibold text-gray-900 dark:text-gray-100">{t('studiesWorkspace.commentsEmptyTitle')}</p>
          <p className="max-w-md text-sm leading-relaxed text-gray-600 dark:text-gray-400">{t('studiesWorkspace.commentsEmptyHint')}</p>
          <Link href="/bible" onNavigate={event => {
            event.preventDefault();
            leaveForList(() => router.push('/bible'));
          }} className="mt-2 inline-flex items-center gap-2 rounded-lg border border-gray-300 bg-white px-4 py-2 text-sm font-semibold text-gray-700 transition hover:bg-gray-50 dark:border-gray-600 dark:bg-gray-800 dark:text-gray-200 dark:hover:bg-gray-700">
            <BibleIcon className="h-4 w-4" aria-hidden="true" />
            {t('studiesWorkspace.openBible')}
          </Link>
        </div>
      ) : visibleNotes.length === 0 && activeTab === 'analyses' && !hasActiveFilters && canDescribeNotes ? (
        <AnalysesInvitation />
      ) : visibleNotes.length === 0 ? (
        canDescribeNotes && <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-gray-300 bg-gray-50 py-12 dark:border-gray-700 dark:bg-gray-900">
          <ClipboardDocumentListIcon className="h-12 w-12 text-gray-400 dark:text-gray-600" />
          <p className="mt-3 text-sm text-gray-600 dark:text-gray-400">
            {hasActiveFilters
              ? t('studiesWorkspace.noMatchingNotes') || 'No notes match your filters'
              : t('studiesWorkspace.noNotes')}
          </p>
          {!hasActiveFilters && (
            <button
              onClick={handleAddNote}
              className={`mt-4 inline-flex items-center gap-2 rounded-lg px-4 py-2 text-sm font-medium transition ${STUDIES_ACTION}`}
            >
              <PlusIcon className="h-4 w-4" />
              {t('studiesWorkspace.createFirstNote') || 'Create your first note'}
            </button>
          )}
        </div>
      ) : (
        <div className="space-y-3">{noteCards}</div>
      )}
      </div>

      {commentWindow ? (() => {
        const note = commentWindow.kind === 'edit' ? notes.find((n) => n.id === commentWindow.id) : undefined;
        const reference = commentWindow.kind === 'new' ? commentWindow.reference : note?.scriptureRefs[0] ?? null;
        const place = reference ? formatScriptureReference(reference, { locale: bibleLocale }) : '';
        const target: CommentTarget = commentWindow.kind === 'edit' ? { kind: 'edit', id: commentWindow.id } : { kind: 'new', reference: commentWindow.reference };
        // A new comment chooses its verse or chapter here, away from the Bible; once chosen, the place can be changed. The
        // place chosen stays the comment's while another is being picked — a reload then keeps it with the words — and is
        // replaced only by a confirmed one. The picker's Cancel keeps it, or closes the window through its own question.
        const placePicker = commentWindow.kind !== 'new' ? undefined : ({ requestClose }: { requestClose: () => void }) => (commentWindow.reference && !commentWindow.choosing ? (
          <button type="button" onClick={() => setCommentWindow({ kind: 'new', reference: commentWindow.reference, choosing: true })} className="text-sm font-medium text-indigo-600 hover:text-indigo-700 dark:text-indigo-400">
            {t('comment.changePlace')}
          </button>
        ) : (
          <div className="rounded-xl border border-gray-200 bg-white p-3 dark:border-gray-700 dark:bg-gray-800">
            <p className="mb-2 text-sm font-semibold text-gray-700 dark:text-gray-300">{t('comment.pickPlace')}</p>
            <ScriptureRefPicker
              placesOnly
              initialRef={commentWindow.reference ?? undefined}
              onConfirm={(picked) => setCommentWindow({ kind: 'new', reference: { ...picked, id: newClientId() } })}
              onCancel={() => (commentWindow.reference ? setCommentWindow({ kind: 'new', reference: commentWindow.reference }) : requestClose())}
            />
          </div>
        ));
        return (
          <CommentDialog
            key={commentWindow.kind === 'edit' ? commentWindow.id : 'new'}
            target={target}
            place={place}
            placePicker={placePicker}
            restorePlace={(restored) => setCommentWindow({ kind: 'new', reference: restored })}
            onClose={() => setCommentWindow(null)}
          />
        );
      })() : null}

      {analysis.opened ? (
        <StudyAnalysisWindow key={`${analysis.opened.note.id}:${analysis.opened.visit ?? 0}`} note={analysis.opened.note} editing={analysis.opened.editing} onClose={analysis.close} beforeReady={analysis.restoreStep} />
      ) : null}

      <ShareNoteModal
        isOpen={shareNote !== null}
        note={shareNote}
        shareLink={shareNote ? shareLinksByNoteId.get(shareNote.id) : undefined}
        loading={shareLinksLoading}
        complete={shareLinksComplete}
        checking={shareLinksChecking}
        error={shareLinksError}
        onClose={() => setShareNote(null)}
        onCreate={createShareLink}
        onDelete={deleteShareLink}
      />
    </section>
    </ScriptureLinksInWindow>
  );
}
