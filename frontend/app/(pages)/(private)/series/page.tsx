'use client';

import {
  PlusIcon,
  ArrowPathIcon,
  MagnifyingGlassIcon,
  SparklesIcon,
  BookOpenIcon,
  CheckCircleIcon,
  ClockIcon,
  ClipboardDocumentListIcon,
} from '@heroicons/react/24/outline';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useMemo, useState, type ReactNode } from 'react';

import { ListReadFeedback } from '@/components/ListReadFeedback';
import { EngineCreateSeriesModal } from '@/components/series/EngineCreateSeriesModal';
import SeriesCard from '@/components/series/SeriesCard';
import { SeriesGridSkeleton } from '@/components/skeletons/SeriesCardSkeleton';
import Select from '@/components/ui/Select';
import { DataCollectionStatus } from '@/data-engine/DataCollectionStatus';
import { DataSyncStatus } from '@/data-engine/DataSyncStatus';
import { useDataEngine, useRecoveryDiscovery } from '@/data-engine/react.client';
import { useRefusedRefresh } from '@/hooks/useRefusedRefresh';
import { useSeriesDataCollection } from '@/hooks/useSeriesDataCollection';
import { useAuth } from '@/providers/AuthProvider';
import { newClientId } from '@/utils/clientId';
import { listReadState, type ListReadSource } from '@/utils/listReadState';
import { markdownPreviewText } from '@/utils/markdownPlainText';
import { SERIES_ACTION, SERIES_BADGE } from '@/utils/themeColors';
import { useTranslation } from '@locales/useTranslation';
import '@locales/i18n';

import type { Series } from '@/models/models';

type StatusFilter = 'all' | 'draft' | 'active' | 'completed';
type SortOption = 'recent' | 'title' | 'sermons';

export default function SeriesPage() {
  const { user } = useAuth();
  return <EngineSeriesPage key={user?.uid ?? ''} />;
}
function EngineSeriesPage() {
  const source = useSeriesDataCollection(), router = useRouter();
  const { browser, owner } = useDataEngine();
  const [creation, setCreation] = useState<{ id: string; recoveryId?: string } | null>(null);
  const recovery = useRecoveryDiscovery({ identity: browser ?? {}, enabled: Boolean(browser && owner), version: String(Boolean(creation)),
    list: async () => (await browser!.engine.listRecoveryChoices()).filter(entry =>
      entry.record.checkpoint.confirmed.resource.collection === 'series' && entry.record.checkpoint.confirmed.value === null && entry.record.checkpoint.draft !== null)
      .map(source => ({ id: source.id, title: String(source.record.checkpoint.draft?.title || source.record.checkpoint.confirmed.resource.id),
        preview: markdownPreviewText(String(source.record.checkpoint.draft?.description ?? '')),
        discard: () => browser!.engine.discardRecovery(source) })),
    recover: async id => {
      const records = await browser!.engine.listRecoveryChoices();
      const selected = records.find(entry => entry.id === id && entry.record.checkpoint.confirmed.resource.collection === 'series');
      if (!selected) throw Object.assign(new Error('Series draft no longer exists'), { code: 'draft-gone' });
      setCreation({ id: selected.record.checkpoint.confirmed.resource.id, recoveryId: id });
    } });
  const { refresh: refreshRecovery } = recovery;
  useEffect(() => {
    if (!browser || !owner) return;
    return browser.engine.subscribeCollectionRecoveryChanges('series', () => { void refreshRecovery(); });
  }, [browser, owner, refreshRecovery]);
  return <>
    <SeriesView source={source} onCreate={() => setCreation({ id: newClientId() })}
      feedback={<><DataCollectionStatus state={source.state} /><DataSyncStatus subject={owner} status={null} recoveryChoices={recovery.choices}
        onRecover={recovery.recover} recoveryLoading={recovery.loading} recoveryError={recovery.error}
        onDiscardRecovery={recovery.discard} /></>} />
    {creation && <EngineCreateSeriesModal key={`${owner}:${creation.id}`} seriesId={creation.id} recoveryId={creation.recoveryId}
      onClose={() => setCreation(null)} onQueued={id => { setCreation(null); router.push(`/series/${id}`); }} />}
  </>;
}
function SeriesView({ source, onCreate, feedback }: {
  source: ListReadSource & { series: Series[]; loading: boolean; refreshSeries: () => unknown };
  onCreate: () => void; feedback?: ReactNode;
}) {
  const { t } = useTranslation();
  const { series, loading, refreshSeries } = source;
  const readState = listReadState(source);
  const canDescribeSeries = readState === 'ready';

  const [searchTerm, setSearchTerm] = useState('');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');
  const [sort, setSort] = useState<SortOption>('recent');

  const filteredSeries = useMemo(() => {
    const normalizedSearch = searchTerm.trim().toLowerCase();
    let result = [...series];

    if (statusFilter !== 'all') {
      result = result.filter((item) => item.status === statusFilter);
    }

    if (normalizedSearch) {
      result = result.filter(
        (item) =>
          item.title?.toLowerCase().includes(normalizedSearch) ||
          item.bookOrTopic?.toLowerCase().includes(normalizedSearch) ||
          item.theme?.toLowerCase().includes(normalizedSearch)
      );
    }

    result.sort((a, b) => {
      if (sort === 'title') return (a.title || '').localeCompare(b.title || '');
      if (sort === 'sermons') return (b.sermonIds?.length || 0) - (a.sermonIds?.length || 0);

      // default recent: startDate desc then updatedAt
      const aDate = new Date(a.startDate || a.updatedAt || '').getTime();
      const bDate = new Date(b.startDate || b.updatedAt || '').getTime();
      return bDate - aDate;
    });

    return result;
  }, [series, statusFilter, searchTerm, sort]);

  const stats = useMemo(() => {
    const active = series.filter((s) => s.status === 'active').length;
    const completed = series.filter((s) => s.status === 'completed').length;
    const drafts = series.filter((s) => s.status === 'draft').length;
    return { total: series.length, active, completed, drafts };
  }, [series]);

  const sayRefused = useRefusedRefresh(readState);
  const refresh = async () => { try { await refreshSeries(); } catch (reason) { sayRefused(reason); } };

  return (
    <div className="space-y-6">
      {feedback}
      {!loading && readState === 'loading' && <ListReadFeedback state={readState} />}
      {readState === 'failed' && <p role="alert" className="text-rose-700 dark:text-rose-300">{t('dataSync.readFailed')}</p>}
      <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
        <div className="space-y-2 max-w-3xl">
          <span className={`${SERIES_BADGE} inline-flex items-center gap-2 rounded-full px-3 py-1 text-xs font-semibold uppercase tracking-wide`}>
            <SparklesIcon className="h-4 w-4" />
            {t('navigation.series')}
          </span>
          <h1 className="text-3xl sm:text-4xl font-bold text-gray-900 dark:text-gray-100">
            {t('workspaces.series.title')}
          </h1>
          <p className="text-sm text-gray-600 dark:text-gray-400 max-w-2xl">
            {t('workspaces.series.description')}
          </p>
        </div>
        <div className="flex items-center gap-2 self-end sm:self-auto">
          <button
            onClick={() => { void refresh(); }}
            className="inline-flex items-center gap-2 rounded-lg border border-gray-200 bg-white px-3 py-2 text-sm font-medium text-gray-700 shadow-sm transition-colors hover:bg-gray-50 dark:border-gray-700 dark:bg-gray-800 dark:text-gray-200 dark:hover:bg-gray-700"
          >
            <ArrowPathIcon className="h-5 w-5" />
            {t('common.refresh', { defaultValue: 'Refresh' })}
          </button>
          <button
            onClick={onCreate}
            className={`${SERIES_ACTION} inline-flex items-center gap-2 rounded-lg px-4 py-2 text-sm font-semibold shadow-sm transition-colors`}
          >
            <PlusIcon className="h-5 w-5" />
            {t('workspaces.series.newSeries')}
          </button>
        </div>
      </div>

      {canDescribeSeries && <div className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4">
        {/* Total Series */}
        <div className="rounded-xl border border-gray-200 bg-white p-3 shadow-sm dark:border-gray-800 dark:bg-gray-900 sm:p-5">
          <div className="flex items-center">
            <div className="mr-3 flex-shrink-0 rounded-full bg-blue-100 p-2 dark:bg-blue-900/40 sm:mr-4 sm:p-3">
              <BookOpenIcon className="h-5 w-5 text-blue-600 dark:text-blue-400 sm:h-6 sm:h-6" />
            </div>
            <div className="min-w-0 flex-grow">
              <p className="truncate text-xs font-medium text-gray-500 dark:text-gray-400">
                {t('workspaces.series.stats.total')}
              </p>
              <span className="mt-1 block text-xl font-bold text-gray-900 dark:text-gray-100 sm:text-2xl">
                {stats.total}
              </span>
            </div>
          </div>
        </div>

        {/* Active */}
        <div className="rounded-xl border border-gray-200 bg-white p-3 shadow-sm dark:border-gray-800 dark:bg-gray-900 sm:p-5">
          <div className="flex items-center">
            <div className="mr-3 flex-shrink-0 rounded-full bg-indigo-100 p-2 dark:bg-indigo-900/40 sm:mr-4 sm:p-3">
              <ClipboardDocumentListIcon className="h-5 w-5 text-indigo-600 dark:text-indigo-400 sm:h-6 sm:h-6" />
            </div>
            <div className="min-w-0 flex-grow">
              <p className="truncate text-xs font-medium text-gray-500 dark:text-gray-400">
                {t('workspaces.series.stats.active')}
              </p>
              <span className="mt-1 block text-xl font-bold text-indigo-600 dark:text-indigo-300 sm:text-2xl">
                {stats.active}
              </span>
            </div>
          </div>
        </div>

        {/* Drafts */}
        <div className="rounded-xl border border-gray-200 bg-white p-3 shadow-sm dark:border-gray-800 dark:bg-gray-900 sm:p-5">
          <div className="flex items-center">
            <div className="mr-3 flex-shrink-0 rounded-full bg-amber-100 p-2 dark:bg-amber-900/40 sm:mr-4 sm:p-3">
              <ClockIcon className="h-5 w-5 text-amber-600 dark:text-amber-400 sm:h-6 sm:h-6" />
            </div>
            <div className="min-w-0 flex-grow">
              <p className="truncate text-xs font-medium text-gray-500 dark:text-gray-400">
                {t('workspaces.series.stats.drafts')}
              </p>
              <span className="mt-1 block text-xl font-bold text-amber-600 dark:text-amber-300 sm:text-2xl">
                {stats.drafts}
              </span>
            </div>
          </div>
        </div>

        {/* Completed */}
        <div className="rounded-xl border border-gray-200 bg-white p-3 shadow-sm dark:border-gray-800 dark:bg-gray-900 sm:p-5">
          <div className="flex items-center">
            <div className="mr-3 flex-shrink-0 rounded-full bg-emerald-100 p-2 dark:bg-emerald-900/40 sm:mr-4 sm:p-3">
              <CheckCircleIcon className="h-5 w-5 text-emerald-600 dark:text-emerald-400 sm:h-6 sm:h-6" />
            </div>
            <div className="min-w-0 flex-grow">
              <p className="truncate text-xs font-medium text-gray-500 dark:text-gray-400">
                {t('workspaces.series.stats.completed')}
              </p>
              <span className="mt-1 block text-xl font-bold text-emerald-600 dark:text-emerald-300 sm:text-2xl">
                {stats.completed}
              </span>
            </div>
          </div>
        </div>
      </div>}

      <div className="rounded-xl border border-gray-100 bg-white p-4 shadow-sm dark:border-gray-700/60 dark:bg-gray-800/50">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-center">
          <div className="relative flex-grow">
            <div className="pointer-events-none absolute inset-y-0 left-0 flex items-center pl-3">
              <MagnifyingGlassIcon className="h-5 w-5 text-gray-400" />
            </div>
            <input
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Escape') setSearchTerm(''); }}
              placeholder={t('common.search', { defaultValue: 'Search by title, book, theme...' })}
              className="w-full rounded-lg border border-gray-200 bg-white py-2.5 pl-10 pr-10 text-sm text-gray-900 shadow-sm transition focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/50 dark:border-gray-700 dark:bg-gray-800 dark:text-white"
            />
            {searchTerm && (
              <button
                onClick={() => setSearchTerm('')}
                className="absolute right-3 top-1/2 -translate-y-1/2 rounded-full p-1 text-gray-400 transition hover:bg-gray-100 hover:text-gray-600 dark:hover:bg-gray-700"
              >
                <span aria-hidden>×</span>
                <span className="sr-only">Clear search</span>
              </button>
            )}
          </div>

          <div className="flex w-full flex-col gap-3 sm:w-auto sm:flex-row">
            <Select
              accent="blue"
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value as StatusFilter)}
              wrapperClassName="flex-1 sm:min-w-[180px]"
              aria-label={t('workspaces.series.filter.allStatuses')}
            >
              <option value="all">{t('workspaces.series.filter.allStatuses')}</option>
              <option value="active">{t('workspaces.series.form.statuses.active')}</option>
              <option value="draft">{t('workspaces.series.form.statuses.draft')}</option>
              <option value="completed">{t('workspaces.series.form.statuses.completed')}</option>
            </Select>

            <Select
              accent="blue"
              value={sort}
              onChange={(e) => setSort(e.target.value as SortOption)}
              wrapperClassName="flex-1 sm:min-w-[180px]"
              aria-label={t('workspaces.series.sort.newest')}
            >
              <option value="recent">{t('workspaces.series.sort.newest')}</option>
              <option value="title">{t('workspaces.series.sort.titleAZ')}</option>
              <option value="sermons">{t('workspaces.series.sort.mostSermons')}</option>
            </Select>
          </div>
        </div>
      </div>

      {loading ? (
        <SeriesGridSkeleton />
      ) : filteredSeries.length === 0 ? (
        canDescribeSeries && <div className="rounded-xl border border-dashed border-gray-200 bg-white px-6 py-14 text-center shadow-sm dark:border-gray-700 dark:bg-gray-800">
          <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-violet-50 text-violet-700 dark:bg-violet-950 dark:text-violet-200">
            <PlusIcon className="h-7 w-7" />
          </div>
          <h3 className="mt-4 text-lg font-semibold text-gray-900 dark:text-gray-100">
            {t('workspaces.series.noSeries')}
          </h3>
          <p className="mt-1 text-sm text-gray-500 dark:text-gray-400">
            {t('workspaces.series.createFirstSeries')}
          </p>
          <div className="mt-5 flex justify-center">
            <button
              onClick={onCreate}
              className={`${SERIES_ACTION} inline-flex items-center gap-2 rounded-lg px-5 py-2.5 text-sm font-semibold shadow-sm transition-colors`}
            >
              <PlusIcon className="h-5 w-5" />
              {t('workspaces.series.newSeries')}
            </button>
          </div>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3" data-testid="series-grid">
          {filteredSeries.map((s) => (
            <Link key={s.id} href={`/series/${s.id}`} className="block">
              <SeriesCard series={s} />
            </Link>
          ))}
        </div>
      )}

    </div>
  );
}
