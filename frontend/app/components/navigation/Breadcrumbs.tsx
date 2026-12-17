'use client';

import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useMemo } from 'react';

import { usePrayerDetail } from '@/hooks/usePrayerDetail';
import { useSeriesRead } from '@/hooks/useSeriesRead';
import { useSermonRead } from '@/hooks/useSermonRead';
import { useServiceOrders } from '@/hooks/useServiceOrders';
import { useShellPathname } from '@/hooks/useShellPathname';
import { debugLog } from '@/utils/debugMode';
import { isPreachingAddress } from '@/utils/preachingAddress';
import { occasionById, occasionNameKey } from '@/utils/wordForOccasion';
import { useTranslation } from '@locales/useTranslation';
import '@locales/i18n';

import { useShellTitle } from './shellTitles';

// Route constants
const ROUTES = {
  DASHBOARD: '/sermons',
} as const;

type BreadcrumbItem = {
  label: string;
  href?: string;
  isCurrent?: boolean;
};

type SegmentConfig = {
  labelKey: string;
  defaultLabel: string;
  href?: string;
};

const segmentLabels: Record<string, SegmentConfig> = {
  bible: {
    labelKey: 'navigation.bible',
    defaultLabel: 'Bible',
    href: '/bible'
  },
  settings: {
    labelKey: 'navigation.settings',
    defaultLabel: 'Settings',
    href: '/settings'
  },
  /**
   * The settings sections are routes now, and a route segment is not a label: without an
   * entry each one would be title-cased into the trail as the English word in the URL.
   */
  user: {
    labelKey: 'settings.userSettings',
    defaultLabel: 'User settings',
  },
  limits: {
    labelKey: 'settings.nav.aiModels',
    defaultLabel: 'AI and limits',
  },
  tags: {
    labelKey: 'settings.manageTags',
    defaultLabel: 'Manage tags',
  },
  templates: {
    labelKey: 'settings.planTemplates',
    defaultLabel: 'Structure templates',
  },
  sermons: {
    labelKey: 'navigation.sermons',
    defaultLabel: 'Sermons',
    href: ROUTES.DASHBOARD
  },
  plan: {
    labelKey: 'navigation.plan',
    defaultLabel: 'Plan'
  },
  structure: {
    // The fallback is what a person sees when i18n fails to load, so it must be a word
    // from the product, not the component name this route used to be called after.
    labelKey: 'navigation.structure',
    defaultLabel: 'Structure',
  },
  /**
   * Without an entry here the segment is title-cased into the trail as-is, and the path
   * read "… / План / Manual" — an English word nobody wrote, in the middle of a Russian
   * breadcrumb. A route segment is not a label.
   */
  manual: {
    labelKey: 'navigation.breadcrumb.manual',
    defaultLabel: 'By hand',
  },
  // Same for the meeting screens of a group and a council: the trail read "… / Conduct".
  conduct: {
    labelKey: 'navigation.breadcrumb.conduct',
    defaultLabel: 'Meeting',
  },
  series: {
    labelKey: 'navigation.series',
    defaultLabel: 'Series',
    href: '/series'
  },
  groups: {
    labelKey: 'navigation.groups',
    defaultLabel: 'Groups',
    href: '/groups'
  },
  studies: {
    labelKey: 'navigation.studies',
    defaultLabel: 'Studies',
    href: '/studies'
  },
  care: {
    labelKey: 'navigation.care',
    defaultLabel: 'Heart matters',
    href: '/care'
  },
  orders: {
    labelKey: 'serviceOrders.title',
    defaultLabel: 'Orders of service',
    href: '/care/orders'
  },
  council: {
    labelKey: 'council.title',
    defaultLabel: "Brothers' council",
    href: '/care/council'
  },
  word: {
    labelKey: 'care.sections.word.title',
    defaultLabel: 'A word for the case',
    href: '/care/word'
  },
  prayers: {
    // The room's own name, not the section's: inside the plane this crumb sits next to
    // "Heart", and two words meaning the same thing side by side say nothing.
    labelKey: 'care.sections.prayers.title',
    defaultLabel: 'Prayer Journal',
    href: '/prayers'
  }
};

/**
 * Rooms that live INSIDE the pastor's plane: their trail starts at the plane, not at
 * themselves. Without this a person standing in the prayer journal has no way back to the
 * section they entered from — the heart in the nav is lit, but the trail denies the plane
 * exists. The journal is the first room to move in; the rest follow it here.
 */
const sectionParents: Record<string, SegmentConfig> = {
  prayers: {
    labelKey: 'navigation.care',
    defaultLabel: 'Heart matters',
    href: '/care'
  }
};

const detailParents: Record<string, SegmentConfig> = {
  sermons: {
    labelKey: 'navigation.sermonDetail',
    defaultLabel: 'Sermon'
  },
  series: {
    labelKey: 'navigation.seriesDetail',
    defaultLabel: 'Series Detail'
  },
  groups: {
    labelKey: 'navigation.groupDetail',
    defaultLabel: 'Group'
  },
  prayers: {
    labelKey: 'navigation.prayerDetail',
    defaultLabel: 'Prayer'
  },
  // Falls back to the generic word only while the list is still loading; normally the
  // resolver above answers with the rite's own name.
  orders: {
    labelKey: 'serviceOrders.orderTitle',
    defaultLabel: 'Order of service'
  },
  // A council is named by the pastor; the generic label stands in until the page has its copy.
  council: {
    labelKey: 'council.title',
    defaultLabel: 'Council'
  },
  // A situation of the word for the occasion is named by the app; the section's name stands in
  // only for an address the index does not hold.
  word: {
    labelKey: 'care.sections.word.title',
    defaultLabel: 'A word for the case'
  }
};

const HUMANIZE_REGEX = /-/g;

const capitalizeWords = (value: string) =>
  value.replace(HUMANIZE_REGEX, ' ').replace(/\b\w/g, (char) => char.toUpperCase());

type TranslateFn = (key: string, options?: { defaultValue?: string }) => string;

type SermonData = ReturnType<typeof useSermonRead>['sermon'];
type SeriesData = ReturnType<typeof useSeriesRead>['series'];
type PrayerData = ReturnType<typeof usePrayerDetail>['prayer'];

const shouldSkipRootSegment = (segment: string, index: number) =>
  segment === 'sermons' || (index === 0 && Boolean(segmentLabels[segment]));

type BuildSegmentCrumbParams = {
  segment: string;
  parent?: string;
  currentPath: string;
  isLast: boolean;
  t: TranslateFn;
  sermon: SermonData;
  series: SeriesData;
  groupTitle: string | null;
  prayer: PrayerData;
  serviceOrder: { title: string } | undefined;
  councilTitle: string | null;
  occasionTitle: string | null;
};

type DetailLabelContext = {
  sermon: SermonData;
  series: SeriesData;
  groupTitle: string | null;
  prayer: PrayerData;
  serviceOrder: { title: string } | undefined;
  councilTitle: string | null;
  occasionTitle: string | null;
};

type DetailLabelResolver = (context: DetailLabelContext) => string | null;

const detailLabelResolvers: Record<string, DetailLabelResolver> = {
  sermons: ({ sermon }) => sermon?.title || null,
  series: ({ series }) => (series ? series.title || `Series ${series.id.slice(-4)}` : null),
  groups: ({ groupTitle }) => groupTitle,
  prayers: ({ prayer }) => prayer?.title || null,
  orders: ({ serviceOrder }) => serviceOrder?.title || null,
  council: ({ councilTitle }) => councilTitle,
  word: ({ occasionTitle }) => occasionTitle,
};

const buildCrumb = (label: string, isLast: boolean, currentPath: string, hrefOverride?: string) => ({
  label,
  href: isLast ? undefined : (hrefOverride ?? currentPath),
  isCurrent: isLast,
});

const resolveDetailLabel = (
  parent: string,
  t: TranslateFn,
  context: DetailLabelContext
): string | null => {
  const detailConfig = detailParents[parent];
  if (!detailConfig) {
    return null;
  }

  const resolvedLabel = detailLabelResolvers[parent]?.(context);
  if (resolvedLabel) {
    return resolvedLabel;
  }

  return t(detailConfig.labelKey, { defaultValue: detailConfig.defaultLabel });
};

const buildSegmentCrumb = ({
  segment,
  parent,
  currentPath,
  isLast,
  t,
  sermon,
  series,
  groupTitle,
  prayer,
  serviceOrder,
  councilTitle,
  occasionTitle,
}: BuildSegmentCrumbParams): BreadcrumbItem => {
  const config = segmentLabels[segment];
  if (config) {
    return buildCrumb(
      t(config.labelKey, { defaultValue: config.defaultLabel }),
      isLast,
      currentPath,
      config.href
    );
  }

  if (parent) {
    const detailLabel = resolveDetailLabel(parent, t, { sermon, series, groupTitle, prayer, serviceOrder, councilTitle, occasionTitle });
    if (detailLabel) {
      return buildCrumb(detailLabel, isLast, currentPath);
    }
  }

  return buildCrumb(capitalizeWords(segment), isLast, currentPath);
};

export default function Breadcrumbs({ forceShow = false }: { forceShow?: boolean }) {
  const pathname = useShellPathname();
  const searchParams = useSearchParams();
  const { t } = useTranslation();

  const isPreachingMode = isPreachingAddress(searchParams);
  const shouldHide = isPreachingMode && !forceShow;

  // Get sermonId from different sources
  const sermonId = useMemo(() => {
    // Legacy fallback: /structure?sermonId=XXX
    const querySermonId = searchParams?.get('sermonId');
    if (querySermonId) return querySermonId;

    // For /sermons/XXX
    const segments = pathname.split('/').filter(Boolean);
    if (segments[0] === 'sermons' && segments[1]) {
      return segments[1];
    }

    return null;
  }, [pathname, searchParams]);

  // Get seriesId from URL
  const seriesId = useMemo(() => {
    const segments = pathname.split('/').filter(Boolean);
    if (segments[0] === 'series' && segments[1]) {
      return segments[1];
    }
    return null;
  }, [pathname]);

  // Get groupId from URL
  const groupId = useMemo(() => {
    const segments = pathname.split('/').filter(Boolean);
    if (segments[0] === 'groups' && segments[1]) {
      return segments[1];
    }
    return null;
  }, [pathname]);

  // Get prayerId from URL
  const prayerId = useMemo(() => {
    const segments = pathname.split('/').filter(Boolean);
    if (segments[0] === 'prayers' && segments[1]) {
      return segments[1];
    }
    return null;
  }, [pathname]);

  // The page that holds the document publishes the title it shows; the collection fills in until it does.
  const { sermon: storedSermon } = useSermonRead(sermonId || '');
  const { series: storedSeries } = useSeriesRead(seriesId || '');
  const shownSermonTitle = useShellTitle('sermons', sermonId);
  const shownSeriesTitle = useShellTitle('series', seriesId);
  const sermon = useMemo<SermonData>(() => (sermonId && shownSermonTitle !== null
    ? { ...(storedSermon ?? { id: sermonId }), title: shownSermonTitle } as SermonData
    : storedSermon), [storedSermon, sermonId, shownSermonTitle]);
  const series = useMemo<SeriesData>(() => (seriesId && shownSeriesTitle !== null
    ? { ...(storedSeries ?? { id: seriesId }), title: shownSeriesTitle } as SeriesData
    : storedSeries), [storedSeries, seriesId, shownSeriesTitle]);

  const groupTitle = useShellTitle('groups', groupId);

  // Get prayer data if we have prayerId
  const { prayer } = usePrayerDetail(prayerId || '');

  const serviceOrderId = useMemo(() => {
    const segments = pathname.split('/').filter(Boolean);
    if (segments[0] === 'care' && segments[1] === 'orders' && segments[2]) return segments[2];
    return null;
  }, [pathname]);

  // The orders list is small and already cached by the section; asked for only while standing
  // on one of them, so every other page pays nothing.
  const { orders: serviceOrders } = useServiceOrders(undefined, { enabled: Boolean(serviceOrderId) });
  const serviceOrder = serviceOrders.find((order) => order.id === serviceOrderId);

  const councilId = useMemo(() => {
    const segments = pathname.split('/').filter(Boolean);
    if (segments[0] === 'care' && segments[1] === 'council' && segments[2]) return segments[2];
    return null;
  }, [pathname]);
  const councilTitle = useShellTitle('councils', councilId);

  // The hard questions (`/care/questions/<theme>[/<question> | /basis/<basis>]`): each screen publishes
  // the title of what it shows; the trail reads them and keeps generic words until they arrive.
  const hardQuestionIds = useMemo(() => {
    const segments = pathname.split('/').filter(Boolean);
    if (segments[0] !== 'care' || segments[1] !== 'questions') return { theme: null, question: null, basis: null };
    const decode = (segment: string) => { try { return decodeURIComponent(segment); } catch { return segment; } };
    const theme = segments[2] && segments[2] !== 'none' ? decode(segments[2]) : null;
    const basis = segments[3] === 'basis' && segments[4] ? decode(segments[4]) : null;
    const question = segments[3] && segments[3] !== 'basis' ? decode(segments[3]) : null;
    return { theme, question, basis };
  }, [pathname]);
  const hardQuestionThemeTitle = useShellTitle('hardQuestionThemes', hardQuestionIds.theme);
  const hardQuestionTitle = useShellTitle('hardQuestions', hardQuestionIds.question);
  const hardQuestionBasisTitle = useShellTitle('hardQuestionBases', hardQuestionIds.basis);

  // A topic of the word for the occasion: the Gideons' by its name in the app; the pastor's own by the title its page publishes.
  const occasionId = useMemo(() => {
    const segments = pathname.split('/').filter(Boolean);
    return segments[0] === 'care' && segments[1] === 'word' && segments[2] ? segments[2] : null;
  }, [pathname]);
  const ownOccasionTitle = useShellTitle('occasionTopics', occasionId && !occasionById(occasionId) ? occasionId : null);
  const occasionTitle = useMemo(
    () => (occasionId && occasionById(occasionId) ? t(occasionNameKey(occasionId)) : ownOccasionTitle || null),
    [occasionId, ownOccasionTitle, t],
  );

  const items = useMemo<BreadcrumbItem[]>(() => {
    if (shouldHide) {
      return [];
    }

    if (!pathname || pathname === '/' || pathname === ROUTES.DASHBOARD || pathname === '/dashboard') {
      return [];
    }

    const segments = pathname.split('/')
      .filter(Boolean)
      // Ignore dynamic route groups like "(private)"
      .filter((segment) => !segment.startsWith('(') && !segment.endsWith(')'));

    if (segments.length === 0) {
      return [];
    }

    /**
     * Studies pages carry their own way back, and a better one, so the trail is pure noise
     * there. The note page's arrow returns to the list WITH the current search and filter
     * still applied (`studies/[id]/page.tsx`), while a crumb link goes to a bare `/studies`
     * and drops them; the share links page has its own "back" too. What the trail added on
     * top was a word that named nothing: studies has no title resolver, so the path read
     * "Studies / Study", and the share links route was title-cased into an English
     * "Share Links" in the middle of a Russian interface.
     */
    if (segments[0] === 'studies' && segments.length > 1) {
      return [];
    }

    // Determine the root breadcrumb based on the first segment (context-dependent)
    const firstSegment = segments[0];
    const rootConfig = segmentLabels[firstSegment];

    const crumbs: BreadcrumbItem[] = [];

    // A room inside the plane opens its trail with the plane itself.
    const sectionParent = sectionParents[firstSegment];
    if (sectionParent) {
      crumbs.push({
        label: t(sectionParent.labelKey, { defaultValue: sectionParent.defaultLabel }),
        href: sectionParent.href
      });
    }

    // Add root breadcrumb based on context
    if (rootConfig) {
      crumbs.push({
        label: t(rootConfig.labelKey, { defaultValue: rootConfig.defaultLabel }),
        href: rootConfig.href
      });
    } else if (firstSegment === 'dashboard') {
      // Legacy /dashboard path — use Sermons as root
      crumbs.push({
        label: t('navigation.sermons', { defaultValue: 'Sermons' }),
        href: ROUTES.DASHBOARD
      });
    }

    if (firstSegment === 'care' && segments[1] === 'questions') {
      const last = segments.length - 1;
      const sectionHref = '/care/questions';
      crumbs.push(buildCrumb(t('care.sections.questions.title', { defaultValue: 'Hard questions' }), last === 1, sectionHref, sectionHref));
      if (segments[2]) {
        const noTheme = segments[2] === 'none';
        const themeHref = noTheme ? sectionHref : `${sectionHref}/${segments[2]}`;
        const themeLabel = noTheme
          ? t('hardQuestions.withoutTheme', { defaultValue: 'Without a theme' })
          : hardQuestionThemeTitle ?? t('hardQuestions.crumbs.theme', { defaultValue: 'Theme' });
        crumbs.push(buildCrumb(themeLabel, last === 2, themeHref, themeHref));
      }
      if (hardQuestionIds.basis) crumbs.push(buildCrumb(hardQuestionBasisTitle ?? t('hardQuestions.crumbs.basis', { defaultValue: 'Basis' }), true, pathname));
      else if (hardQuestionIds.question) crumbs.push(buildCrumb(hardQuestionTitle ?? t('hardQuestions.crumbs.question', { defaultValue: 'Question' }), true, pathname));
      return crumbs;
    }

    let currentPath = '';

    segments.forEach((segment, index) => {
      currentPath += `/${segment}`;

      // Skip root segments that are already handled as the first breadcrumb
      if (shouldSkipRootSegment(segment, index)) {
        return;
      }

      const isLast = index === segments.length - 1;
      const parent = segments[index - 1];
      crumbs.push(buildSegmentCrumb({ segment, parent, currentPath, isLast, t, sermon, series, groupTitle, prayer, serviceOrder, councilTitle, occasionTitle }));
    });

    /**
     * THE TRAIL ENDS WITH THE MODE THE PLAN IS BEING WRITTEN IN — on all three routes.
     *
     * The hand-written editor has a route segment of its own, so its trail read
     * "Plan / By hand" and the from-a-note one "Plan / From note". The paired editor lives at
     * `/plan` itself, so the trail stopped at "Plan" and never said which of the three was
     * open. Same defect as the header above it: the mode was named on two screens out of
     * three, and the one place a person looks to know where they are stayed silent.
     */
    const isPairedPlanRoute =
      segments[0] === 'sermons' && segments.length === 3 && segments[2] === 'plan';

    if (isPairedPlanRoute && crumbs.length) {
      // "Plan" stops being the current page and stops linking to it — the mode crumb is now
      // the page, and a crumb pointing at the screen you are already on is noise.
      const planCrumb = crumbs[crumbs.length - 1];
      planCrumb.isCurrent = false;
      planCrumb.href = undefined;
      crumbs.push({
        label: t('plan.modeFromThoughts', { defaultValue: 'From thoughts' }),
        href: undefined,
        isCurrent: true,
      });
    }

    const isNotePlan = segments.at(-1) === 'manual' && searchParams?.get('source') === 'note';
    if (isNotePlan && crumbs.length) {
      // The default matters: until i18n loads, a person reads this word, not a key.
      crumbs[crumbs.length - 1].label = t('plan.fromNote.mode', { defaultValue: 'From note' });
    }

    // Handle "Preaching" mode overlay
    if (isPreachingAddress(searchParams) && crumbs.length > 0) {
      // Modify the last existing crumb (Plan) to be a link
      const lastCrumb = crumbs[crumbs.length - 1];
      if (lastCrumb) {
        lastCrumb.isCurrent = false;
        // Reconstruct href for the plan page (assuming the last segment path is correct)
        // If the last segment was 'plan', currentPath already points to /sermons/ID/plan
        // A plan from a note keeps its mark: without it the link opened the hand-written editor.
        const planPage = crumbs[crumbs.length - 1].href || pathname || undefined;
        lastCrumb.href = isNotePlan && planPage ? `${planPage}?source=note` : planPage;
      }

      // Append Preaching crumb
      crumbs.push({
        label: t('navigation.breadcrumb.preaching', { defaultValue: 'Preaching' }),
        href: undefined,
        isCurrent: true
      });
    }

    // Log the computed crumbs (debug only)
    debugLog('Breadcrumbs computed:', {
      path: pathname,
      sermonId,
      sermonTitle: sermon?.title,
      groupId,
      groupTitle,
      itemsLength: crumbs.length,
      items: JSON.stringify(crumbs)
    });

    return crumbs.length > 1 ? crumbs : [];
  }, [pathname, searchParams, sermon, sermonId, series, groupTitle, groupId, prayer, serviceOrder, councilTitle, occasionTitle, hardQuestionIds, hardQuestionThemeTitle, hardQuestionTitle, hardQuestionBasisTitle, shouldHide, t]);

  if (shouldHide) {
    return null;
  }

  if (items.length <= 1) {
    return null;
  }

  return (
    <nav aria-label={t('navigation.breadcrumbLabel')} className="py-3" data-testid="breadcrumbs">
      <ol className="flex flex-wrap items-center gap-1 text-sm text-gray-500 dark:text-gray-400">
        {items.map((item, index) => {
          const isLast = index === items.length - 1;
          return (
            <li key={`${item.label}-${index}`} className="flex min-w-0 max-w-full items-center [overflow-wrap:anywhere]">
              {item.href && !item.isCurrent ? (
                <Link
                  href={item.href}
                  prefetch
                  className="rounded px-1 py-0.5 text-gray-500 transition hover:text-gray-900 dark:hover:text-gray-100"
                >
                  {item.label}
                </Link>
              ) : (
                <span
                  className={`px-1 py-0.5 font-medium ${isLast ? 'text-gray-900 dark:text-gray-100' : ''}`}
                  aria-current={item.isCurrent ? 'page' : undefined}
                >
                  {item.label}
                </span>
              )}
              {index < items.length - 1 && (
                <span className="mx-1 text-gray-400" aria-hidden="true">
                  /
                </span>
              )}
            </li>
          );
        })}
      </ol>
    </nav>
  );
}
