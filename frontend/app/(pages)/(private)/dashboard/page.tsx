'use client';

import '@locales/i18n';

import { BookOpen, CalendarDays, Flame, NotebookTabs, Plus, StickyNote, UsersRound } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useMemo, useState } from 'react';

import AddSermonModal from '@/components/AddSermonModal';
import { BibleIcon } from '@/components/bible/BibleIcon';
import { RecentInBibleHome, useRecentInBible } from '@/components/bible/recent/RecentInBible';
import { useDeviceReadingBible } from '@/components/bible/useDeviceReadingBible';
import CreatePrayerModal from '@/components/prayer/CreatePrayerModal';
import { DataCollectionStatus } from '@/data-engine/DataCollectionStatus';
import { useCouncilsRead } from '@/hooks/useCouncilsRead';
import { useDashboardSermons } from '@/hooks/useDashboardSermons';
import { useGroupsRead } from '@/hooks/useGroupsRead';
import { usePrayerRequests } from '@/hooks/usePrayerRequests';
import { useSeries } from '@/hooks/useSeries';
import { useStudyNotes } from '@/hooks/useStudyNotes';
import { PrayerRequest } from '@/models/models';
import { useAuth } from '@/providers/AuthProvider';
import { resolveAppLocale } from '@/utils/appLocale';
import { listReadState } from '@/utils/listReadState';
import { awaitWriteOperation } from '@/utils/recoverableWrite';
import { PLACE_DOOR_TONES } from '@/utils/themeColors';
import { useTranslation } from '@locales/useTranslation';

import { buildDashboardData } from './dashboardData';
import { ActiveSeriesPanel, AgendaPanel, LatestGroupsPanel, MetricCard, PrayerFocusPanel, RecentStudiesPanel, SermonsPanel, type Metric } from './DashboardPanels';

const quickActionBaseClass =
  'inline-flex min-h-12 items-center justify-center gap-2 rounded-lg border px-4 py-2.5 text-sm font-semibold shadow-sm transition focus:outline-none focus-visible:ring-2 focus-visible:ring-offset-2 dark:focus-visible:ring-offset-gray-950';
const quickActionToneClasses = {
  blue:
    'border-blue-300 bg-white text-blue-700 hover:bg-blue-50 focus-visible:ring-blue-500 dark:border-blue-700 dark:bg-gray-900 dark:text-blue-300 dark:hover:bg-blue-950/40',
  emerald:
    'border-emerald-300 bg-white text-emerald-700 hover:bg-emerald-50 focus-visible:ring-emerald-500 dark:border-emerald-700 dark:bg-gray-900 dark:text-emerald-300 dark:hover:bg-emerald-950/40',
  rose:
    'border-rose-300 bg-white text-rose-600 hover:bg-rose-50 focus-visible:ring-rose-500 dark:border-rose-800 dark:bg-gray-900 dark:text-rose-300 dark:hover:bg-rose-950/40',
} as const;

export default function DashboardPage() {
  const { t, language: interfaceLanguage } = useTranslation();
  const router = useRouter();
  const { user } = useAuth();
  const sermonSource = useDashboardSermons();
  const seriesSource = useSeries(user?.uid || null);
  const noteSource = useStudyNotes();
  const prayerSource = usePrayerRequests(user?.uid || null);
  const groupSource = useGroupsRead(user?.uid || null);
  const councilSource = useCouncilsRead();
  const { sermons, state: sermonState } = sermonSource;
  const { series } = seriesSource;
  const { notes } = noteSource;
  const { prayerRequests, createPrayer } = prayerSource;
  const { groups } = groupSource;
  const { councils } = councilSource;
  const reads = {
    sermons: listReadState(sermonSource), series: listReadState(seriesSource),
    notes: listReadState(noteSource), prayers: listReadState(prayerSource),
    groups: listReadState(groupSource),
    agenda: listReadState(sermonSource, groupSource, councilSource),
  };
  const bibleLocale = resolveAppLocale(interfaceLanguage);
  const recentInBible = useRecentInBible(bibleLocale);
  const readingBible = useDeviceReadingBible(bibleLocale);
  const [showSermonModal, setShowSermonModal] = useState(false);
  const [showPrayerModal, setShowPrayerModal] = useState(false);

  const dashboardData = useMemo(
    () => buildDashboardData({ sermons, series, notes, prayerRequests, groups, councils, t, locale: interfaceLanguage }),
    [councils, groups, interfaceLanguage, notes, prayerRequests, sermons, series, t]
  );

  const handleCreatePrayer = async (
    payload: Pick<PrayerRequest, 'title'> &
      Partial<Pick<PrayerRequest, 'description' | 'tags'>>
  ) => {
    if (!user?.uid) {
      throw new Error('User is not authenticated');
    }

    // Navigate only after durable local capture, and to the id the hook minted — the
    // previous code awaited the submission OBJECT and pushed `/prayers/[object Object]`.
    const submission = createPrayer({ userId: user.uid, ...payload });
    await awaitWriteOperation(submission, () => undefined);
    router.push(`/prayers/${submission.prayerId}`);
  };

  const metrics: Metric[] = [
    {
      label: t('dashboardHome.metrics.activeSermons.label'),
      readState: reads.sermons,
      value: String(dashboardData.activeSermonsCount),
      helper: t('dashboardHome.metrics.activeSermons.helper'),
      href: '/sermons',
      icon: BookOpen,
      tone: 'blue',
    },
    {
      label: t('dashboardHome.metrics.activeSeries.label'),
      readState: reads.series,
      value: String(dashboardData.activeSeriesCount),
      helper: t('dashboardHome.metrics.activeSeries.helper'),
      href: '/series',
      icon: NotebookTabs,
      tone: 'violet',
    },
    {
      label: t('dashboardHome.metrics.studyNotes.label'),
      readState: reads.notes,
      value: String(dashboardData.studyNotesCount),
      helper: t('dashboardHome.metrics.studyNotes.helper'),
      href: '/studies',
      icon: StickyNote,
      tone: 'emerald',
    },
    {
      label: t('dashboardHome.metrics.activeGroups.label'),
      readState: reads.groups,
      value: String(dashboardData.activeGroupsCount),
      helper: t('dashboardHome.metrics.activeGroups.helper'),
      href: '/groups',
      icon: UsersRound,
      tone: 'amber',
    },
    {
      label: t('dashboardHome.metrics.upcomingDates.label'),
      readState: reads.agenda,
      value: String(dashboardData.upcomingDatesCount),
      helper: t('dashboardHome.metrics.upcomingDates.helper'),
      href: '/calendar',
      icon: CalendarDays,
      tone: 'cyan',
    },
    {
      label: t('dashboardHome.metrics.activePrayers.label'),
      readState: reads.prayers,
      value: String(dashboardData.activePrayersCount),
      helper: t('dashboardHome.metrics.activePrayers.helper'),
      href: '/prayers',
      icon: Flame,
      tone: 'rose',
    },
  ];

  return (
    <div className="space-y-4 pb-8 text-gray-900 dark:text-gray-100">
      <header className="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
        {/* On a phone the page's name already stands in the bar above; its room goes to the way into the Bible (the
            owner, 2026-11-07). The name stays for screen readers, and out of the flow it leaves no gap. */}
        <div className="sr-only sm:not-sr-only">
          <h1 className="text-2xl font-bold tracking-tight text-gray-950 dark:text-white sm:text-3xl">
            {t('dashboardHome.title')}
          </h1>
          <p className="mt-1 text-sm text-gray-500 dark:text-gray-400">
            {t('dashboardHome.subtitle')}
          </p>
        </div>
        <Link href="/bible" className={`${quickActionBaseClass} ${PLACE_DOOR_TONES.bible} focus-visible:ring-indigo-500 sm:hidden`}>
          <BibleIcon className="h-4 w-4" aria-hidden="true" />
          {t('navigation.bible')}
        </Link>
        {/* What was read lately, at once under the way into the Bible (the owner's canvas, 2026-12-25): on a phone, folded or
            open, it is on the first screen; on a computer it stands under the numbers. */}
        <RecentInBibleHome recent={recentInBible} reading={readingBible} locale={bibleLocale} className="lg:hidden" />

        <div className="grid gap-2 sm:grid-cols-3 lg:min-w-[520px]">
          <button
            type="button"
            onClick={() => setShowSermonModal(true)}
            className={`${quickActionBaseClass} ${quickActionToneClasses.blue}`}
          >
            <Plus className="h-4 w-4" />
            {t('dashboardHome.actions.newSermon')}
          </button>
          <Link
            href="/studies/new"
            className={`${quickActionBaseClass} ${quickActionToneClasses.emerald}`}
          >
            <Plus className="h-4 w-4" />
            {t('dashboardHome.actions.addStudyNote')}
          </Link>
          <button
            type="button"
            onClick={() => setShowPrayerModal(true)}
            className={`${quickActionBaseClass} ${quickActionToneClasses.rose}`}
          >
            <Plus className="h-4 w-4" />
            {t('dashboardHome.actions.addPrayer')}
          </button>
        </div>
      </header>
      <DataCollectionStatus state={sermonState} />


      <section className="grid gap-3 grid-flow-col auto-cols-fr grid-rows-6 sm:grid-rows-3 lg:grid-rows-2 xl:grid-rows-1" aria-label={t('dashboardHome.metrics.label')}>
        {metrics.map((metric) => (
          <MetricCard key={metric.label} metric={metric} />
        ))}
      </section>

      <RecentInBibleHome recent={recentInBible} reading={readingBible} locale={bibleLocale} className="hidden lg:block" />

      {/* Row order matches the approved color demo: Sermons · Studies · Calendar */}
      <section className="grid gap-3 xl:grid-cols-6">
        <SermonsPanel readState={reads.sermons} sermons={dashboardData.sermonRows} />
        <RecentStudiesPanel readState={reads.notes} studies={dashboardData.studyItems} />
        <AgendaPanel readState={reads.agenda} agendaItems={dashboardData.agendaItems} />
      </section>

      {/* Series · Groups · Prayer — same column template as row 1 so panel edges line up */}
      <section className="grid gap-3 xl:grid-cols-6">
        <ActiveSeriesPanel readState={reads.series} detailsRead={reads.sermons} seriesItems={dashboardData.seriesItems} />
        <LatestGroupsPanel readState={reads.groups} groups={dashboardData.groupItems} />
        <PrayerFocusPanel readState={reads.prayers} prayers={dashboardData.prayerItems} />
      </section>

      {showSermonModal && (
        <AddSermonModal
          isOpen
          showTriggerButton={false}
          allowPlannedDate
          onClose={() => setShowSermonModal(false)}
          // The engine holds the new sermon on this device once it is saved, so its page opens
          // at once — offline too.
          onCreated={(sermonId) => router.push(`/sermons/${sermonId}`)}
        />
      )}
      {showPrayerModal && (
        <CreatePrayerModal
          onClose={() => setShowPrayerModal(false)}
          onSubmit={handleCreatePrayer}
          closeOnSuccess={false}
        />
      )}
    </div>
  );
}
