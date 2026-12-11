
import { preachedSermonsByMonth } from "@/components/calendar/calendarAnalytics";
import SermonCard from "@/components/dashboard/SermonCard";
import { SermonCardSkeleton } from "@/components/skeletons/SermonCardSkeleton";
import { useLocalDayKey } from "@/hooks/useLocalDayKey";
import { Sermon, Series } from "@/models/models";
import { dateFnsLocaleFor, formatMonthTitle } from "@/utils/appLocale";
import { getEffectiveIsPreached } from "@/utils/preachDateStatus";
import { ThoughtSnippet } from "@/utils/sermonSearch";
import { useTranslation } from "@locales/useTranslation";

interface DashboardContentProps {
    loading: boolean;
    canDescribe?: boolean;
    sermons: Sermon[];
    processedSermons: Sermon[];
    searchSnippetsById: Record<string, ThoughtSnippet[] | undefined>;
    allSeries: Series[];
    searchQuery: string;
    setSearchQuery: (query: string) => void;
    /** «Preached» and «All» lay the preached sermons out by month; «Active» stays one grid. */
    activeTab?: 'active' | 'preached' | 'all';
}

const GRID = "grid gap-4 grid-cols-1 md:grid-cols-2 lg:grid-cols-3";

/** A month's (or a group's) heading: a big space above it, a small one below, a thin rule to the right. */
function SectionHeading({ id, title, count }: { id: string; title: string; count: string }) {
    return (
        <h2 id={id} className="mb-3 flex items-center gap-3 text-[22px] font-bold tracking-[-0.01em] text-gray-900 dark:text-gray-50" data-testid="sermon-month-heading">
            <span className="shrink-0">{title}</span>
            <span className="shrink-0 text-sm font-normal tracking-normal text-gray-500 dark:text-gray-400">{count}</span>
            <span className="h-px min-w-6 flex-1 bg-gray-300 dark:bg-gray-700" aria-hidden="true" />
        </h2>
    );
}

/** «Декабрь 2026» — the calendar's own standalone month title, in the reader's language (any stored spelling of it). */
function monthTitle(monthKey: string, language: string): string {
    const [year, month] = monthKey.split("-").map(Number);
    return formatMonthTitle(new Date(year, month - 1, 1), dateFnsLocaleFor(language));
}

export default function DashboardContent({
    loading,
    canDescribe = true,
    sermons,
    processedSermons,
    searchSnippetsById,
    allSeries,
    searchQuery,
    setSearchQuery,
    activeTab = 'active',
}: DashboardContentProps) {
    const { t, language } = useTranslation();
    // The cards name «a day that passed» against today: re-render them when the device's day changes.
    useLocalDayKey();

    if (loading && sermons.length === 0) {
        return (
            <div className="grid gap-4 grid-cols-1 md:grid-cols-2 lg:grid-cols-3">
                {[1, 2, 3, 4, 5, 6].map((i) => (
                    <SermonCardSkeleton key={i} />
                ))}
            </div>
        );
    }

    if (!canDescribe && processedSermons.length === 0) return null;

    if (sermons.length === 0) {
        return (
            <div className="text-center py-16 bg-white dark:bg-gray-800 rounded-xl border border-dashed border-gray-300 dark:border-gray-700">
                <div className="mx-auto h-12 w-12 text-gray-400">
                    <svg fill="none" viewBox="0 0 24 24" stroke="currentColor">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M19 11H5m14 0a2 2 0 012 2v6a2 2 0 01-2 2H5a2 2 0 01-2-2v-6a2 2 0 012-2m14 0V9a2 2 0 00-2-2M5 11V9a2 2 0 012-2m0 0V5a2 2 0 012-2h6a2 2 0 012 2v2M7 7h10" />
                    </svg>
                </div>
                <h3 className="mt-2 text-lg font-medium text-gray-900 dark:text-gray-100">
                    {t('dashboard.noSermons')}
                </h3>
                <p className="mt-1 text-sm text-gray-500 dark:text-gray-400 max-w-sm mx-auto">
                    {t('dashboard.createFirstSermon')}
                </p>
            </div>
        );
    }

    if (processedSermons.length === 0) {
        return (
            <div className="text-center py-16">
                <div className="mx-auto h-12 w-12 text-gray-400">
                    <svg fill="none" viewBox="0 0 24 24" stroke="currentColor">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z" />
                    </svg>
                </div>
                <h3 className="mt-2 text-lg font-medium text-gray-900 dark:text-gray-100">
                    {t('dashboard.noSearchResults')}
                </h3>
                <p className="mt-1 text-sm text-gray-500 dark:text-gray-400">
                    {t('dashboard.tryDifferentSearch')}
                </p>
                <button
                    onClick={() => setSearchQuery("")}
                    className="mt-4 text-sm font-medium text-blue-600 hover:text-blue-500"
                >
                    {t('dashboard.clearSearch')}
                </button>
            </div>
        );
    }

    const card = (sermon: Sermon, key: string = sermon.id) => (
        <SermonCard
            key={key}
            sermon={sermon}
            series={allSeries}
            searchQuery={searchQuery}
            searchSnippets={searchSnippetsById[sermon.id]}
        />
    );

    if (activeTab === 'active') {
        return (
            <div className={GRID} data-testid="sermon-grid">
                {processedSermons.map((sermon) => card(sermon))}
            </div>
        );
    }

    // By month: the calendar's rule; the list's own copy of each sermon is the one drawn.
    const active = activeTab === 'all' ? processedSermons.filter((sermon) => !getEffectiveIsPreached(sermon)) : [];
    const preached = activeTab === 'all' ? processedSermons.filter(getEffectiveIsPreached) : processedSermons;
    const own = new Map(processedSermons.map((sermon) => [sermon.id, sermon]));
    const { months, undated } = preachedSermonsByMonth(preached);
    const count = (n: number) => t('calendar.analytics.monthModalCount', { count: n });
    const sections = [
        ...(active.length ? [{ key: 'active', title: t('dashboard.activeSermons'), items: active.map((sermon) => ({ key: sermon.id, sermon })) }] : []),
        ...months.map((month) => ({
            key: month.monthKey,
            title: monthTitle(month.monthKey, language),
            // One card per preaching: a sermon preached twice in a month is two cards, each keyed by its day.
            items: month.entries.map((entry) => ({ key: `${entry.sermon.id}:${entry.preachDate.id}`, sermon: own.get(entry.sermon.id) ?? entry.sermon })),
        })),
        ...(undated.length ? [{ key: 'undated', title: t('dashboard.preachedUndated'), items: undated.map((sermon) => ({ key: sermon.id, sermon })) }] : []),
    ];

    return (
        <div data-testid="sermon-grid">
            {sections.map((section, index) => (
                <section key={section.key} aria-labelledby={`sermon-month-${section.key}`} className={index === 0 ? "" : "mt-12"}>
                    <SectionHeading id={`sermon-month-${section.key}`} title={section.title} count={count(section.items.length)} />
                    <div className={GRID}>
                        {section.items.map((item) => card(item.sermon, item.key))}
                    </div>
                </section>
            ))}
        </div>
    );
}
