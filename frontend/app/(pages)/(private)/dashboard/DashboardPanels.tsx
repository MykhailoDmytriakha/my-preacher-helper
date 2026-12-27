'use client';

import { BookMarked, BookOpen, CalendarDays, ChevronRight, Clock3, Flame, NotebookTabs, StickyNote, UsersRound, type LucideIcon } from 'lucide-react';
import Link from 'next/link';

import { ListReadFeedback } from '@/components/ListReadFeedback';
import { Chip } from '@/components/ui/Chip';
import { useFittingRows } from '@/hooks/useFittingRows';
import { getContrastColor } from '@/utils/color';
import { type ListReadState } from '@/utils/listReadState';
import { NEUTRAL_CAPTION } from '@/utils/themeColors';
import { useTranslation } from '@locales/useTranslation';

import type { AgendaItem, GroupItem, PrayerItem, SeriesItem, SermonRow, StudyItem, Tone } from './dashboardData';

/** THE CARDS OF THE HOME PAGE: a number, or a list that fills the height its row of the grid gives it. */

export type Metric = {
  readState: ListReadState;
  label: string;
  value: string;
  helper: string;
  href: string;
  icon: LucideIcon;
  tone: Exclude<Tone, 'gray'>;
};


const toneClasses = {
  blue: {
    icon: 'bg-blue-600 text-white',
    badge: 'bg-blue-50 text-blue-700 dark:bg-blue-950/50 dark:text-blue-200',
    dot: 'bg-blue-500',
    bar: 'bg-blue-600',
    // card: subtle category-tinted fill + vivid category border (from the color demo)
    card: 'bg-blue-50/60 border-blue-500 dark:bg-blue-950/30 dark:border-blue-600/80',
    rowHover: 'hover:bg-blue-100/60 focus-visible:ring-blue-500/40 dark:hover:bg-blue-900/40',
    link: 'text-blue-600 hover:border-blue-300 hover:bg-blue-100 dark:text-blue-300 dark:hover:border-blue-700 dark:hover:bg-blue-900/40',
  },
  emerald: {
    icon: 'bg-emerald-600 text-white',
    badge: 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-200',
    dot: 'bg-emerald-500',
    bar: 'bg-emerald-600',
    card: 'bg-emerald-50/60 border-emerald-500 dark:bg-emerald-950/30 dark:border-emerald-600/80',
    rowHover: 'hover:bg-emerald-100/60 focus-visible:ring-emerald-500/40 dark:hover:bg-emerald-900/40',
    link: 'text-emerald-600 hover:border-emerald-300 hover:bg-emerald-100 dark:text-emerald-300 dark:hover:border-emerald-700 dark:hover:bg-emerald-900/40',
  },
  amber: {
    icon: 'bg-amber-500 text-white',
    badge: 'bg-amber-50 text-amber-700 dark:bg-amber-950/50 dark:text-amber-200',
    dot: 'bg-amber-500',
    bar: 'bg-amber-500',
    card: 'bg-amber-50/60 border-amber-500 dark:bg-amber-950/30 dark:border-amber-600/80',
    rowHover: 'hover:bg-amber-100/60 focus-visible:ring-amber-500/40 dark:hover:bg-amber-900/40',
    link: 'text-amber-600 hover:border-amber-300 hover:bg-amber-100 dark:text-amber-300 dark:hover:border-amber-700 dark:hover:bg-amber-900/40',
  },
  rose: {
    icon: 'bg-rose-500 text-white',
    badge: 'bg-rose-50 text-rose-700 dark:bg-rose-950/50 dark:text-rose-200',
    dot: 'bg-rose-500',
    bar: 'bg-rose-500',
    card: 'bg-rose-50/60 border-rose-500 dark:bg-rose-950/30 dark:border-rose-600/80',
    rowHover: 'hover:bg-rose-100/60 focus-visible:ring-rose-500/40 dark:hover:bg-rose-900/40',
    link: 'text-rose-600 hover:border-rose-300 hover:bg-rose-100 dark:text-rose-300 dark:hover:border-rose-700 dark:hover:bg-rose-900/40',
  },
  violet: {
    icon: 'bg-violet-600 text-white',
    badge: 'bg-violet-50 text-violet-700 dark:bg-violet-950/50 dark:text-violet-200',
    dot: 'bg-violet-500',
    bar: 'bg-violet-600',
    card: 'bg-violet-50/60 border-violet-500 dark:bg-violet-950/30 dark:border-violet-600/80',
    rowHover: 'hover:bg-violet-100/60 focus-visible:ring-violet-500/40 dark:hover:bg-violet-900/40',
    link: 'text-violet-600 hover:border-violet-300 hover:bg-violet-100 dark:text-violet-300 dark:hover:border-violet-700 dark:hover:bg-violet-900/40',
  },
  cyan: {
    icon: 'bg-cyan-600 text-white',
    badge: 'bg-cyan-50 text-cyan-700 dark:bg-cyan-950/50 dark:text-cyan-200',
    dot: 'bg-cyan-500',
    bar: 'bg-cyan-600',
    card: 'bg-cyan-50/60 border-cyan-500 dark:bg-cyan-950/30 dark:border-cyan-600/80',
    rowHover: 'hover:bg-cyan-100/60 focus-visible:ring-cyan-500/40 dark:hover:bg-cyan-900/40',
    link: 'text-cyan-600 hover:border-cyan-300 hover:bg-cyan-100 dark:text-cyan-300 dark:hover:border-cyan-700 dark:hover:bg-cyan-900/40',
  },
  gray: {
    icon: 'bg-gray-500 text-white',
    badge: 'bg-gray-100 text-gray-700 dark:bg-gray-800 dark:text-gray-300',
    dot: 'bg-gray-400',
    bar: 'bg-gray-500',
    card: 'bg-white border-gray-200 dark:bg-gray-900 dark:border-gray-800',
    rowHover: 'hover:bg-gray-100/70 focus-visible:ring-gray-400/40 dark:hover:bg-gray-800/70',
    link: 'text-gray-600 hover:border-gray-300 hover:bg-gray-100 dark:text-gray-300 dark:hover:border-gray-700 dark:hover:bg-gray-800/40',
  },
} as const;

// Every list row on the dashboard is this tall — sermons, notes, series, groups, prayer,
// calendar alike. It is the height the tallest of them needed (a sermon row: title, verse
// and the time line). Uniform rows are what let the panels agree: they all divide the same
// card height by the same row, so their lists end level and nothing has to be stretched to
// hide a remainder. Keep the number and the class below in step — Tailwind needs a literal.
const PANEL_ROW_HEIGHT = 104;
const panelRowClass = 'h-[104px] overflow-hidden';

// Category-colored card: neutral rounded panel with a tinted fill + vivid border per tone.
const panelBaseClass = 'rounded-lg border shadow-sm';
const tonedCardClass = (tone: Tone) => `${panelBaseClass} ${toneClasses[tone].card}`;
const panelHeaderClass =
  'flex items-center justify-between gap-3 border-b border-gray-100 px-4 py-3 dark:border-gray-800';
// Row hover tinted to the panel's category (visible bg-X-100 over the X-50 card) + matching focus ring.
// Rounded + inset padding so the hover fill is a soft pill with breathing room from the card's
// vivid border and the row dividers — not a hard rectangle butting against them. Pairs with the
// list container's px-2 (8px gutter) so text still lines up with the px-4 panel header.
const rowLink = (tone: Tone) =>
  `rounded-lg px-2 transition focus:outline-none focus-visible:ring-2 focus-visible:ring-inset ${toneClasses[tone].rowHover}`;
// Header "view all" link: transparent at rest, clear bordered+tinted rectangle on hover.
const panelLinkClass = (tone: Tone) =>
  `inline-flex items-center gap-1 rounded-md border border-transparent px-2 py-1 text-xs font-medium transition ${toneClasses[tone].link}`;
export function MetricCard({ metric }: { metric: Metric }) {
  const { t } = useTranslation();
  const Icon = metric.icon;
  const tone = toneClasses[metric.tone];
  const readMessage = {
    ready: metric.helper,
    loading: t('common.loading'),
    incomplete: t('dataSync.collectionIncomplete'),
    failed: t('dataSync.backgroundFailure'),
  }[metric.readState];

  return (
    <Link
      href={metric.href}
      className={`${tonedCardClass(metric.tone)} group flex min-h-[96px] items-center gap-4 p-4 transition hover:shadow-md hover:brightness-[0.99] dark:hover:brightness-110 xl:max-2xl:gap-2 xl:max-2xl:p-3`}
    >
      <div className={`flex h-12 w-12 shrink-0 items-center justify-center rounded-full xl:max-2xl:h-9 xl:max-2xl:w-9 ${tone.icon}`}>
        <Icon className="h-6 w-6 xl:max-2xl:h-5 xl:max-2xl:w-5" />
      </div>
      <div className="min-w-0 flex-1 break-words xl:grid xl:grid-rows-[1fr_auto_1fr] xl:self-stretch">
        <p className="text-sm font-medium text-gray-600 xl:self-end dark:text-gray-400">{metric.label}</p>
        <p className="text-2xl font-bold tabular-nums text-gray-950 dark:text-white">{metric.readState === 'ready' ? metric.value : '—'}</p>
        <p className="text-xs text-gray-500 xl:self-start dark:text-gray-400">{readMessage}</p>
      </div>
      <ChevronRight className="h-5 w-5 shrink-0 text-gray-400 transition group-hover:translate-x-0.5 group-hover:text-gray-700 dark:group-hover:text-gray-200 xl:max-2xl:h-4 xl:max-2xl:w-4" />
    </Link>
  );
}

function PanelTitle({
  icon: Icon,
  id,
  title,
}: {
  icon: LucideIcon;
  id?: string;
  title: string;
}) {
  return (
    <div className="flex min-w-0 items-center gap-2">
      <Icon className="h-4 w-4 shrink-0 text-gray-700 dark:text-gray-300" />
      <h2 id={id} className="truncate text-sm font-semibold text-gray-950 dark:text-white">{title}</h2>
    </div>
  );
}

export function SermonsPanel({ sermons, readState }: { sermons: SermonRow[]; readState: ListReadState }) {
  const { t } = useTranslation();
  const { setPanelRef, setListRef, visibleCount } = useFittingRows(5, sermons.length, PANEL_ROW_HEIGHT);

  return (
    <section ref={setPanelRef} className={`${tonedCardClass('blue')} flex flex-col xl:col-span-2`} aria-labelledby="sermons-overview-title">
      <div className={panelHeaderClass}>
        <PanelTitle icon={BookOpen} id="sermons-overview-title" title={t('dashboardHome.sections.sermons.title')} />
        <Link href="/sermons" className={panelLinkClass('blue')}>
          {t('dashboardHome.sections.sermons.viewAll')}
          <ChevronRight className="h-3.5 w-3.5" />
        </Link>
      </div>

      <ListReadFeedback state={readState} className="px-4" />
      {sermons.length === 0 && readState === 'ready' ? (
        <EmptyPanel icon={BookOpen} text={t('dashboardHome.sections.sermons.empty')} />
      ) : (
        <div ref={setListRef} className={`divide-y divide-gray-100 p-2 dark:divide-gray-800`}>
          {sermons.slice(0, visibleCount).map((sermon) => (
            <div key={sermon.id} className={`flex flex-col ${panelRowClass}`}>
            <Link href={`/sermons/${sermon.id}`} className={`grid flex-1 grid-cols-[1fr_auto] gap-3 content-center sm:grid-cols-[40px_1fr_auto] ${rowLink('blue')}`}>
              <div className={`hidden h-9 w-9 items-center justify-center rounded-lg sm:flex ${toneClasses.blue.badge}`}>
                <BookOpen className="h-5 w-5" />
              </div>
              <div className="min-w-0">
                <p className="truncate text-sm font-semibold text-gray-950 dark:text-white">{sermon.title}</p>
                <p className="mt-1 truncate text-xs text-gray-500 dark:text-gray-400">{sermon.verse}</p>
                <div className="mt-2 flex flex-wrap items-center gap-2 text-xs text-gray-500 dark:text-gray-400">
                  <span className="inline-flex items-center gap-1">
                    <Clock3 className="h-3.5 w-3.5" />
                    {sermon.meta}
                  </span>
                </div>
              </div>
              {/* Both statuses stay blue (sermon category); distinguished by intensity:
                  preparing = solid (active work), preached = soft (done). */}
              <Chip
                tone={sermon.tone === 'emerald' ? 'blue' : 'custom'}
                size="sm"
                className={`self-start ${sermon.tone === 'emerald' ? '' : 'bg-blue-600 text-white'}`}
              >
                {sermon.status}
              </Chip>
            </Link>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}

export function AgendaPanel({ agendaItems, readState }: { agendaItems: AgendaItem[]; readState: ListReadState }) {
  const { t } = useTranslation();
  const { setPanelRef, setListRef, visibleCount } = useFittingRows(5, agendaItems.length, PANEL_ROW_HEIGHT);
  const visibleItems = agendaItems.slice(0, visibleCount);

  return (
    <section ref={setPanelRef} className={`${tonedCardClass('cyan')} flex flex-col xl:col-span-2`} aria-labelledby="agenda-title">
      <div className={panelHeaderClass}>
        <PanelTitle icon={CalendarDays} id="agenda-title" title={t('dashboardHome.sections.week.title')} />
        <Link href="/calendar" className={panelLinkClass('cyan')}>
          {t('dashboardHome.sections.week.viewFullCalendar')}
          <ChevronRight className="h-3.5 w-3.5" />
        </Link>
      </div>

      <ListReadFeedback state={readState} className="px-4" />
      {agendaItems.length === 0 && readState === 'ready' ? (
        <EmptyPanel icon={CalendarDays} text={t('dashboardHome.sections.week.empty')} />
      ) : (
        <div className={`p-2`}>
          <div ref={setListRef} className={`space-y-0`}>
            {visibleItems.map((item, index) => (
              <Link key={item.id} href={item.href} className={`grid grid-cols-[70px_1fr_auto_18px] gap-3 content-center ${panelRowClass} ${rowLink('cyan')}`}>
                <div className="flex gap-2">
                  <div className="flex flex-col items-center">
                    <span className="mt-1 h-2.5 w-2.5 rounded-full bg-cyan-500" />
                    {index < visibleItems.length - 1 && <span className="mt-1 h-full min-h-[44px] w-px bg-gray-200 dark:bg-gray-800" />}
                  </div>
                  <div className="text-xs">
                    <p className="font-semibold text-gray-500 dark:text-gray-400">{item.day}</p>
                    <p className={`mt-0.5 ${NEUTRAL_CAPTION}`}>{item.date}</p>
                  </div>
                </div>
                <div className="pb-4">
                  <p className="text-sm text-gray-500 dark:text-gray-400">{item.time}</p>
                  <p className="mt-1 text-sm font-semibold text-gray-900 dark:text-gray-100">{item.title}</p>
                </div>
                <div className="pb-4">
                  <Chip tone="cyan" size="sm">
                    {item.type}
                  </Chip>
                </div>
                <ChevronRight className="mt-1 h-4 w-4 text-gray-400" />
              </Link>
            ))}
          </div>
        </div>
      )}
    </section>
  );
}

export function PrayerFocusPanel({ prayers, readState }: { prayers: PrayerItem[]; readState: ListReadState }) {
  const { t } = useTranslation();
  const { setPanelRef, setListRef, visibleCount } = useFittingRows(4, prayers.length, PANEL_ROW_HEIGHT);

  return (
    <section ref={setPanelRef} className={`${tonedCardClass('rose')} flex flex-col xl:col-span-2`} aria-labelledby="prayer-focus-title">
      <div className={panelHeaderClass}>
        <PanelTitle icon={Flame} id="prayer-focus-title" title={t('dashboardHome.sections.prayer.title')} />
        <Link href="/prayers" className={panelLinkClass('rose')}>
          {t('dashboardHome.sections.prayer.viewAll')}
          <ChevronRight className="h-3.5 w-3.5" />
        </Link>
      </div>

      <ListReadFeedback state={readState} className="px-4" />
      {prayers.length === 0 && readState === 'ready' ? (
        <EmptyPanel icon={Flame} text={t('dashboardHome.sections.prayer.empty')} />
      ) : (
        <div ref={setListRef} className={`divide-y divide-gray-100 p-2 dark:divide-gray-800`}>
          {prayers.slice(0, visibleCount).map((prayer) => (
            <Link key={prayer.id} href={prayer.href} className={`grid grid-cols-[1fr_18px] gap-3 content-center sm:grid-cols-[36px_1fr_18px] ${panelRowClass} ${rowLink('rose')}`}>
              <div className={`hidden h-9 w-9 items-center justify-center rounded-lg sm:flex ${toneClasses.rose.badge}`}>
                <Flame className="h-4 w-4" />
              </div>
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <p className="truncate text-sm font-semibold text-gray-950 dark:text-white">{prayer.title}</p>
                  <Chip tone="rose" size="sm">
                    {prayer.status}
                  </Chip>
                </div>
                <p className="mt-1 line-clamp-2 text-xs leading-5 text-gray-500 dark:text-gray-400">
                  {prayer.description}
                </p>
                <p className={`mt-1 text-xs ${NEUTRAL_CAPTION}`}>{prayer.age}</p>
              </div>
              <ChevronRight className="self-center h-4 w-4 text-gray-400" />
            </Link>
          ))}
        </div>
      )}
    </section>
  );
}

export function ActiveSeriesPanel({ seriesItems, readState, detailsRead }: { seriesItems: SeriesItem[]; readState: ListReadState; detailsRead: ListReadState }) {
  const { t } = useTranslation();
  const { setPanelRef, setListRef, visibleCount } = useFittingRows(3, seriesItems.length, PANEL_ROW_HEIGHT);

  return (
    <section ref={setPanelRef} className={`${tonedCardClass('violet')} flex flex-col xl:col-span-2`} aria-labelledby="active-series-title">
      <div className={panelHeaderClass}>
        <PanelTitle icon={NotebookTabs} id="active-series-title" title={t('dashboardHome.sections.series.title')} />
        <Link href="/series" className={panelLinkClass('violet')}>
          {t('dashboardHome.sections.series.viewAll')}
          <ChevronRight className="h-3.5 w-3.5" />
        </Link>
      </div>

      <ListReadFeedback state={readState === 'ready' && seriesItems.some(item => item.needsSermonRead) ? detailsRead : readState} className="px-4" />
      {seriesItems.length === 0 && readState === 'ready' ? (
        <EmptyPanel icon={NotebookTabs} text={t('dashboardHome.sections.series.empty')} />
      ) : (
        <div ref={setListRef} className={`divide-y divide-gray-100 p-2 dark:divide-gray-800`}>
          {seriesItems.slice(0, visibleCount).map((seriesItem) => (
            <Link key={seriesItem.id} href={`/series/${seriesItem.id}`} className={`relative grid grid-cols-[44px_1fr_auto] gap-3 content-center ${panelRowClass} ${rowLink('violet')}`}>
              <span
                className="absolute left-0 top-3 bottom-3 w-1 rounded-full"
                style={{ backgroundColor: seriesItem.color }}
                aria-hidden="true"
              />
              <div
                className="flex h-10 w-10 items-center justify-center rounded-lg shadow-sm"
                style={{ backgroundColor: seriesItem.color, color: getContrastColor(seriesItem.color) }}
                data-testid={`series-color-${seriesItem.id}`}
              >
                <NotebookTabs className="h-5 w-5" />
              </div>
              <div className="min-w-0">
                <div className="flex items-center justify-between gap-2">
                  <p className="truncate text-sm font-semibold text-gray-950 dark:text-white">{seriesItem.title}</p>
                  {(detailsRead === 'ready' || !seriesItem.needsSermonRead) && <span className="text-xs text-gray-500 dark:text-gray-400">{seriesItem.progress}</span>}
                </div>
                {(detailsRead === 'ready' || !seriesItem.needsSermonRead) && <p className="mt-2 truncate text-xs text-gray-500 dark:text-gray-400">{seriesItem.next}</p>}
              </div>
              <Chip tone="violet" size="sm" className="self-start">
                {seriesItem.status}
              </Chip>
            </Link>
          ))}
        </div>
      )}
    </section>
  );
}

export function RecentStudiesPanel({ studies, readState }: { studies: StudyItem[]; readState: ListReadState }) {
  const { t } = useTranslation();
  const { setPanelRef, setListRef, visibleCount } = useFittingRows(3, studies.length, PANEL_ROW_HEIGHT);

  return (
    <section ref={setPanelRef} className={`${tonedCardClass('emerald')} flex flex-col xl:col-span-2`} aria-labelledby="recent-studies-title">
      <div className={panelHeaderClass}>
        <PanelTitle icon={StickyNote} id="recent-studies-title" title={t('dashboardHome.sections.studies.title')} />
        <Link href="/studies" className={panelLinkClass('emerald')}>
          {t('dashboardHome.sections.studies.viewAll')}
          <ChevronRight className="h-3.5 w-3.5" />
        </Link>
      </div>

      <ListReadFeedback state={readState} className="px-4" />
      {studies.length === 0 && readState === 'ready' ? (
        <EmptyPanel icon={StickyNote} text={t('dashboardHome.sections.studies.empty')} />
      ) : (
        <div ref={setListRef} className={`divide-y divide-gray-100 p-2 dark:divide-gray-800`}>
          {studies.slice(0, visibleCount).map((study) => (
            <Link key={study.id} href={study.href} className={`grid grid-cols-[1fr_18px] gap-3 content-center ${panelRowClass} ${rowLink('emerald')}`}>
              <div className="min-w-0">
                <p className="truncate text-sm font-semibold text-gray-950 dark:text-white">{study.passage}</p>
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {study.references.map((reference, index) => (
                    <Chip
                      key={`reference-${reference}-${index}`}
                      tone={study.tone}
                      size="sm"
                      icon={<BookMarked className="h-3 w-3 shrink-0" />}
                    >
                      {reference}
                    </Chip>
                  ))}
                  {study.tags.map((tag, index) => (
                    <Chip key={`tag-${tag}-${index}`} tone={study.tone} size="sm" wrapLabel>
                      {tag}
                    </Chip>
                  ))}
                </div>
              </div>
              <ChevronRight className="self-center h-4 w-4 text-gray-400" />
            </Link>
          ))}
        </div>
      )}
    </section>
  );
}

export function LatestGroupsPanel({ groups, readState }: { groups: GroupItem[]; readState: ListReadState }) {
  const { t } = useTranslation();
  const { setPanelRef, setListRef, visibleCount } = useFittingRows(3, groups.length, PANEL_ROW_HEIGHT);

  return (
    <section ref={setPanelRef} className={`${tonedCardClass('amber')} flex flex-col xl:col-span-2`} aria-labelledby="latest-groups-title">
      <div className={panelHeaderClass}>
        <PanelTitle icon={UsersRound} id="latest-groups-title" title={t('dashboardHome.sections.groups.title')} />
        <Link href="/groups" className={panelLinkClass('amber')}>
          {t('dashboardHome.sections.groups.viewAll')}
          <ChevronRight className="h-3.5 w-3.5" />
        </Link>
      </div>

      <ListReadFeedback state={readState} className="px-4" />
      {groups.length === 0 && readState === 'ready' ? (
        <EmptyPanel icon={UsersRound} text={t('dashboardHome.sections.groups.empty')} />
      ) : (
        <div ref={setListRef} className={`divide-y divide-gray-100 p-2 dark:divide-gray-800`}>
          {groups.slice(0, visibleCount).map((group) => (
            <Link key={group.id} href={`/groups/${group.id}`} className={`grid grid-cols-[1fr_auto] gap-3 content-center sm:grid-cols-[40px_1fr_auto] ${panelRowClass} ${rowLink('amber')}`}>
              <div className={`hidden h-9 w-9 items-center justify-center rounded-lg sm:flex ${toneClasses.amber.icon}`}>
                <UsersRound className="h-5 w-5" />
              </div>
              <div className="min-w-0">
                <p className="truncate text-sm font-semibold text-gray-950 dark:text-white">{group.title}</p>
                <p className="mt-1 text-xs text-gray-500 dark:text-gray-400">{group.progress}</p>
                {group.next && (
                  <p className={`mt-1 text-xs ${NEUTRAL_CAPTION}`}>{group.next}</p>
                )}
              </div>
              {/* Status on the right (like sermons/series); amber category, active=solid / completed=soft */}
              <Chip
                tone={group.tone === 'emerald' ? 'custom' : 'amber'}
                size="sm"
                className={`self-start ${group.tone === 'emerald' ? 'bg-amber-700 text-white' : ''}`}
              >
                {group.status}
              </Chip>
            </Link>
          ))}
        </div>
      )}
    </section>
  );
}

function EmptyPanel({ icon: Icon, text }: { icon: LucideIcon; text: string }) {
  return (
    <div className="flex min-h-[160px] flex-col items-center justify-center gap-3 p-6 text-center">
      <div className="flex h-12 w-12 items-center justify-center rounded-full bg-gray-100 text-gray-400 dark:bg-gray-800 dark:text-gray-500">
        <Icon className="h-6 w-6" />
      </div>
      <p className="max-w-xs text-sm text-gray-500 dark:text-gray-400">{text}</p>
    </div>
  );
}
