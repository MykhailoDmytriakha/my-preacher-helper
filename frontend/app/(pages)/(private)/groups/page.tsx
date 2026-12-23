'use client';

import { MagnifyingGlassIcon, PlusIcon, UserGroupIcon, XMarkIcon } from '@heroicons/react/24/outline';
import { useRouter } from 'next/navigation';
import { useEffect, useMemo, useRef, useState } from 'react';

import { TechnicalDetailsButton } from '@/components/diagnostics/TechnicalDetailsButton';
import { EngineCreateGroupModal } from '@/components/groups/EngineCreateGroupModal';
import { EngineDeleteGroupModal } from '@/components/groups/EngineDeleteGroupModal';
import GroupCard from '@/components/groups/GroupCard';
import { ListReadFeedback } from '@/components/ListReadFeedback';
import { DataCollectionStatus } from '@/data-engine/DataCollectionStatus';
import { DataSyncStatus } from '@/data-engine/DataSyncStatus';
import { useDataEngine, useRecoveryDiscovery } from '@/data-engine/react.client';
import { useGroupsDataCollection } from '@/hooks/useGroupsDataCollection';
import { useLocalDayKey } from '@/hooks/useLocalDayKey';
import { useSearchInputQuery } from '@/hooks/useSearchInputQuery';
import { useSeries } from '@/hooks/useSeries';
import { Group } from '@/models/models';
import { useAuth } from '@/providers/AuthProvider';
import { recordDiagnostic } from '@/utils/appDiagnostics';
import { newClientId } from '@/utils/clientId';
import { byNearestMeeting } from '@/utils/groupMeeting';
import { listReadState, type ListReadSource } from '@/utils/listReadState';
import { textMatchesAllTokens, tokenizeQuery } from '@/utils/sermonSearch';
import { GROUPS_ACTION } from '@/utils/themeColors';
import { useTranslation } from '@locales/useTranslation';

import type { ReactNode } from 'react';
import '@locales/i18n';

/** The sections of the page, in this order (the owner, 2026-12-18: the groups page as the sermons page). */
const GROUP_SECTIONS = ['active', 'draft', 'completed'] as const satisfies readonly Group['status'][];

export default function GroupsPage() {
  const { user } = useAuth();
  return <EngineGroupsPage key={user?.uid ?? ''} />;
}
function EngineGroupsPage() {
  const source = useGroupsDataCollection();
  const router = useRouter();
  const { browser, owner } = useDataEngine();
  const [creation, setCreation] = useState<{ id: string; recoveryId?: string } | null>(null);
  const [deleting, setDeleting] = useState<string | null>(null);
  const recovery = useRecoveryDiscovery({ identity: browser ?? {}, enabled: Boolean(browser && owner),
    version: String(Boolean(creation)),
    list: async () => (await browser!.engine.listRecoveryChoices()).filter(entry =>
      entry.record.checkpoint.confirmed.resource.collection === 'groups' && entry.record.checkpoint.confirmed.value === null && entry.record.checkpoint.draft !== null)
      .map(source => ({ id: source.id, documentId: source.record.checkpoint.confirmed.resource.id,
        title: String(source.record.checkpoint.draft?.title || source.record.checkpoint.confirmed.resource.id),
        preview: String(source.record.checkpoint.draft?.description ?? ''),
        discard: () => browser!.engine.discardRecovery(source) })),
    recover: async id => {
      const records = await browser!.engine.listRecoveryChoices();
      const selected = records.find(entry => entry.id === id && entry.record.checkpoint.confirmed.resource.collection === 'groups');
      if (!selected) throw Object.assign(new Error('Group draft no longer exists'), { code: 'draft-gone' });
      setCreation({ id: selected.record.checkpoint.confirmed.resource.id, recoveryId: id });
    } });
  return <>
    <GroupsView source={source} onCreate={() => setCreation({ id: newClientId() })} onDelete={group => setDeleting(group.id)}
      feedback={<><DataCollectionStatus state={source.state} /><DataSyncStatus subject={owner} status={null} recoveryChoices={recovery.choices}
        onRecover={recovery.recover} recoveryLoading={recovery.loading} recoveryError={recovery.error}
        onDiscardRecovery={recovery.discard} /></>} />
    {creation && <EngineCreateGroupModal key={`${owner}:${creation.id}`} groupId={creation.id} recoveryId={creation.recoveryId}
      onClose={() => setCreation(null)} onQueued={id => { setCreation(null); router.push(`/groups/${id}`); }} />}
    {deleting && <EngineDeleteGroupModal key={`${owner}:${deleting}`} groupId={deleting} onClose={() => setDeleting(null)}
      onDeleted={() => { setDeleting(null); void recovery.refresh(); }} />}
  </>;
}
function GroupsView({ source, onCreate, onDelete, feedback }: {
  source: ListReadSource & { groups: Group[]; loading: boolean };
  onCreate: () => void; onDelete: (group: Group) => void; feedback?: ReactNode;
}) {
  const { t } = useTranslation();
  const { user } = useAuth();
  const groupsUserId = user?.uid ?? null;
  const { groups, loading } = source;
  const readState = listReadState(source);
  const canDescribeGroups = readState === 'ready';
  const { series } = useSeries(groupsUserId);
  const { value: searchQuery, setValue: setSearchQuery, inputRef: searchInputRef } = useSearchInputQuery('q', { emptyWhenBlank: true });
  const [searchOpen, setSearchOpen] = useState(false);
  const searchShown = searchOpen || Boolean(searchQuery.trim());
  const searchLabel = t('workspaces.series.actions.searchGroups', { defaultValue: 'Search groups' });
  const searchButtonRef = useRef<HTMLButtonElement>(null);
  /** The search closed from the keyboard: the focus goes back to its magnifier. */
  const refocusSearchButton = useRef(false);
  const today = useLocalDayKey();

  useEffect(() => {
    recordDiagnostic('route-check', { source: 'groups', result: user?.uid ? 'allowed' : 'unauthenticated' });
  }, [user?.uid]);
  useEffect(() => {
    if (searchOpen) searchInputRef.current?.focus();
  }, [searchOpen, searchInputRef]);
  useEffect(() => {
    if (searchShown || !refocusSearchButton.current) return;
    refocusSearchButton.current = false;
    searchButtonRef.current?.focus();
  }, [searchShown]);

  // A section per status, its count in its heading, an empty one not shown; in each, the group whose meeting comes first —
  // reordered at midnight (`useLocalDayKey`). Every word looked for is in the title or the description, as in the sermons.
  const found = useMemo(() => {
    const tokens = tokenizeQuery(searchQuery);
    if (!tokens.length) return groups;
    return groups.filter((group) => textMatchesAllTokens(`${group.title}\n${group.description ?? ''}`, tokens));
  }, [groups, searchQuery]);
  const sections = useMemo(() => GROUP_SECTIONS
    .map((status) => ({ status, groups: byNearestMeeting(found.filter((group) => group.status === status), today) }))
    .filter((section) => section.groups.length > 0), [found, today]);
  const searching = Boolean(searchQuery.trim());

  const newGroupLabel = t('workspaces.groups.actions.newGroup', { defaultValue: 'New group' });
  const closeSearch = (fromKeyboard = false) => {
    refocusSearchButton.current = fromKeyboard;
    setSearchQuery('');
    setSearchOpen(false);
  };

  return (
    <section className="space-y-6">
      {feedback}
      {!loading && readState === 'loading' && <ListReadFeedback state={readState} />}
      {readState === 'failed' && <div role="alert" className="rounded-xl border border-red-200 bg-red-50 p-4 text-red-800 dark:border-red-800 dark:bg-red-950 dark:text-red-200">
        {t('workspaces.groups.errors.loadFailed', { defaultValue: 'Failed to load groups' })}
        <div className="mt-3"><TechnicalDetailsButton /></div>
      </div>}
      <header className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-3xl font-bold leading-tight text-gray-900 dark:text-gray-50">
          {t('workspaces.groups.myGroups', { defaultValue: 'My groups' })}
        </h1>
        <div className="ml-auto flex items-center gap-2">
          {searchShown ? (
            <form
              role="search"
              aria-label={searchLabel}
              onSubmit={(event) => event.preventDefault()}
              className="flex w-[min(320px,calc(100vw-2rem))] items-center overflow-hidden rounded-xl border border-gray-200 bg-white shadow-sm focus-within:ring-2 focus-within:ring-blue-500 dark:border-gray-700/80 dark:bg-gray-800/80"
            >
              <MagnifyingGlassIcon className="mx-3 h-5 w-5 flex-shrink-0 text-blue-500" aria-hidden="true" />
              <label htmlFor="groups-search-input" className="sr-only">{searchLabel}</label>
              <input
                ref={searchInputRef}
                id="groups-search-input"
                type="search"
                placeholder={t('workspaces.groups.searchPlaceholder', { defaultValue: 'Search groups...' })}
                value={searchQuery}
                onChange={(event) => setSearchQuery(event.target.value)}
                onKeyDown={(event) => { if (event.key === 'Escape') closeSearch(true); }}
                onBlur={() => { if (!searchQuery.trim()) setSearchOpen(false); }}
                className="min-h-11 w-full bg-transparent py-2 pr-2 text-base text-gray-900 placeholder-gray-400 outline-none dark:text-gray-100 dark:placeholder-gray-500"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={(event) => closeSearch(event.detail === 0)}
                  aria-label={t('dashboard.clearSearch')}
                  className="flex h-11 w-11 flex-shrink-0 items-center justify-center text-gray-500 hover:text-gray-800 focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-blue-500 dark:text-gray-400 dark:hover:text-gray-100"
                >
                  <XMarkIcon className="h-5 w-5" aria-hidden="true" />
                </button>
              )}
            </form>
          ) : (
            <button
              ref={searchButtonRef}
              type="button"
              onClick={() => setSearchOpen(true)}
              aria-label={searchLabel}
              className="flex h-11 w-11 items-center justify-center rounded-xl text-gray-500 transition-colors hover:bg-gray-100 hover:text-gray-900 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 dark:text-gray-400 dark:hover:bg-gray-800 dark:hover:text-gray-100"
            >
              <MagnifyingGlassIcon className="h-5 w-5" aria-hidden="true" />
            </button>
          )}
          <button
            type="button"
            onClick={onCreate}
            aria-label={newGroupLabel}
            className={`${GROUPS_ACTION} inline-flex min-h-11 min-w-11 items-center justify-center gap-2 rounded-lg px-3 text-sm font-semibold shadow-sm transition-colors sm:px-4`}
          >
            <PlusIcon className="h-4 w-4" aria-hidden="true" />
            {/* A phone keeps the «+» alone, 44 px; the words come where there is room. */}
            <span className="hidden sm:inline">{newGroupLabel}</span>
          </button>
        </div>
      </header>

      {loading ? (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3" data-testid="groups-loading">
          {[1, 2, 3].map((index) => (
            <div key={index} className="h-44 animate-pulse rounded-2xl bg-white ring-1 ring-gray-200 dark:bg-gray-800 dark:ring-gray-700" />
          ))}
        </div>
      ) : groups.length === 0 && canDescribeGroups && !searching ? (
        <div className="py-16 text-center">
          <UserGroupIcon className="mx-auto h-12 w-12 text-gray-400" aria-hidden="true" />
          <h2 className="mt-2 text-lg font-medium text-gray-900 dark:text-gray-100">
            {t('workspaces.groups.empty', { defaultValue: 'No groups yet. Create your first group.' })}
          </h2>
          <button
            type="button"
            onClick={onCreate}
            className={`${GROUPS_ACTION} mt-4 inline-flex min-h-11 items-center gap-2 rounded-lg px-4 text-sm font-semibold shadow-sm transition-colors`}
          >
            <PlusIcon className="h-4 w-4" aria-hidden="true" />
            {newGroupLabel}
          </button>
        </div>
      ) : found.length === 0 && searching && canDescribeGroups ? (
        <div className="py-16 text-center">
          <MagnifyingGlassIcon className="mx-auto h-12 w-12 text-gray-400" aria-hidden="true" />
          <h2 className="mt-2 text-lg font-medium text-gray-900 dark:text-gray-100">{t('dashboard.noSearchResults')}</h2>
          <p className="mt-1 text-sm text-gray-500 dark:text-gray-400">{t('dashboard.tryDifferentSearch')}</p>
          <button
            type="button"
            onClick={(event) => closeSearch(event.detail === 0)}
            className="mt-4 min-h-11 text-sm font-medium text-blue-700 hover:text-blue-600 dark:text-blue-400 dark:hover:text-blue-300"
          >
            {t('dashboard.clearSearch')}
          </button>
        </div>
      ) : (
        <div className="space-y-8" data-testid="groups-sections">
          {sections.map((section) => (
            <section key={section.status} aria-labelledby={`groups-section-${section.status}`} data-testid={`groups-section-${section.status}`}>
              <h2
                id={`groups-section-${section.status}`}
                className="mb-3 flex items-center gap-3 text-[22px] font-bold tracking-[-0.01em] text-gray-900 dark:text-gray-50"
              >
                <span className="shrink-0">{t(`workspaces.groups.stats.${section.status}`)}</span>
                {/* A count of a list read in part would say less than there is: as the counters before, only once it is read. */}
                {canDescribeGroups && (
                  <span className="shrink-0 text-sm font-normal tracking-normal text-gray-500 dark:text-gray-400">{section.groups.length}</span>
                )}
                <span className="h-px min-w-6 flex-1 bg-gray-300 dark:bg-gray-700" aria-hidden="true" />
              </h2>
              <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3" data-testid="groups-grid">
                {section.groups.map((group) => (
                  <GroupCard
                    key={group.id}
                    group={group}
                    series={series}
                    showStatus={false}
                    searchQuery={searchQuery}
                    today={today}
                    onDelete={() => onDelete(group)}
                  />
                ))}
              </div>
            </section>
          ))}
        </div>
      )}
    </section>
  );
}
