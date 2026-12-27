import { Council, Group, PrayerRequest, Sermon, Series, StudyNote } from '@/models/models';
import { resolveAppLocale } from '@/utils/appLocale';
import { councilEntries, groupEntries, sermonEntries, type CalendarKind } from '@/utils/calendarEntries';
import { toDateOnlyKey } from '@/utils/dateOnly';
import { groupMeetingDay } from '@/utils/groupMeeting';
import { markdownPreviewText } from '@/utils/markdownUtils';
import { getEffectiveIsPreached } from '@/utils/preachDateStatus';
import { formatScriptureReference } from '@/utils/scriptureReference';
import { studyNoteOwnName } from '@/utils/studyNoteUtils';

import type { TFunction } from 'i18next';

/** WHAT THE HOME PAGE SHOWS, counted from the lists it reads: numbers, rows and the days ahead. No screen in it. */

export type Tone = 'blue' | 'emerald' | 'amber' | 'rose' | 'gray' | 'violet' | 'cyan';

export type SermonRow = {
  id: string;
  title: string;
  verse: string;
  status: string;
  meta: string;
  tone: Tone;
};

export type AgendaItem = {
  id: string;
  day: string;
  date: string;
  time: string;
  title: string;
  type: string;
  href: string;
};

export type PrayerItem = {
  id: string;
  title: string;
  description: string;
  status: string;
  age: string;
  href: string;
  tone: Tone;
};

export type SeriesItem = {
  needsSermonRead: boolean;
  id: string;
  title: string;
  progress: string;
  next: string;
  status: string;
  value: number;
  color: string;
  tone: Tone;
};

export type StudyItem = {
  id: string;
  passage: string;
  references: string[];
  tags: string[];
  href: string;
  /** A comment's chips are grey, the pencil's colour, as in Studies. */
  tone: 'emerald' | 'neutral';
};

export type GroupItem = {
  id: string;
  title: string;
  progress: string;
  next: string;
  value: number;
  status: string;
  tone: Tone;
};

// How many items a builder hands a panel. The panel shows as many of them as fit into the
// height its grid row handed it (`useFittingRows`), so this is a reservoir, not a display
// count: big enough to fill a tall card, small enough that nobody maps a whole collection.
const PANEL_ITEM_POOL = 12;

const DEFAULT_SERIES_COLOR = '#2563EB';

export function buildDashboardData({
  sermons,
  series,
  notes,
  prayerRequests,
  groups,
  councils,
  t,
  locale,
}: {
  sermons: Sermon[];
  series: Series[];
  notes: StudyNote[];
  prayerRequests: PrayerRequest[];
  groups: Group[];
  councils: Council[];
  t: TFunction;
  locale: string;
}) {
  const now = new Date();
  const twoWeeksFromNow = new Date(now);
  twoWeeksFromNow.setDate(now.getDate() + 14);
  const twoWeeksAgo = new Date(now);
  twoWeeksAgo.setDate(now.getDate() - 14);
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);

  const activeSermons = sermons.filter((sermon) => !getEffectiveIsPreached(sermon));
  const activeSeries = series.filter((item) => item.status === 'active');
  const activePrayers = prayerRequests.filter((prayer) => prayer.status === 'active');
  const activeGroups = groups.filter((group) => group.status === 'active');
  const upcomingEvents = buildCalendarEvents({
    sermons,
    groups,
    councils,
    start: now,
    end: twoWeeksFromNow,
    locale,
    t,
    sortDirection: 'asc',
  });
  const agendaEvents = upcomingEvents.length > 0
    ? upcomingEvents
    : buildCalendarEvents({
      sermons,
      groups,
      councils,
      start: twoWeeksAgo,
      end: yesterday,
      locale,
      t,
      sortDirection: 'desc',
    });

  return {
    activeSermonsCount: activeSermons.length,
    activeSeriesCount: activeSeries.length,
    studyNotesCount: notes.length,
    upcomingDatesCount: upcomingEvents.length,
    activePrayersCount: activePrayers.length,
    activeGroupsCount: activeGroups.length,
    sermonRows: buildSermonRows(sermons, t, locale),
    agendaItems: agendaEvents.slice(0, PANEL_ITEM_POOL),
    prayerItems: buildPrayerItems(prayerRequests, t, locale),
    seriesItems: buildSeriesItems(series, sermons, t),
    studyItems: buildStudyItems(notes, t, locale),
    groupItems: buildGroupItems(groups, t, locale),
  };
}

function buildSermonRows(sermons: Sermon[], t: TFunction, locale: string): SermonRow[] {
  return [...sermons]
    .sort((a, b) => getTime(b.updatedAt || b.date) - getTime(a.updatedAt || a.date))
    .slice(0, PANEL_ITEM_POOL)
    .map((sermon) => {
      const isPreached = getEffectiveIsPreached(sermon);
      const plannedDate = getUpcomingPreachDate(sermon);
      const meta = isPreached
        ? t('dashboardHome.sections.sermons.preachedAt', { date: formatDate(plannedDate || sermon.date, locale) })
        : plannedDate
          ? t('dashboardHome.sections.sermons.plannedFor', { date: formatDate(plannedDate, locale) })
          : t('dashboardHome.sections.sermons.updatedAt', { date: formatRelativeDate(sermon.updatedAt || sermon.date, locale, t) });

      return {
        id: sermon.id,
        title: sermon.title || t('dashboardHome.sections.sermons.untitled'),
        verse: sermon.verse || t('dashboardHome.sections.sermons.noVerse'),
        status: isPreached ? t('dashboardHome.sections.sermons.status.preached') : t('dashboardHome.sections.sermons.status.preparing'),
        meta,
        tone: isPreached ? 'emerald' : 'blue',
      };
    });
}

/**
 * WHAT THE WEEK PANEL CARRIES, and what each of those is called.
 *
 * The panel answers "where do I have to BE this week", so it holds appointments — the kinds of
 * calendar entry that are a place and an hour. Study notes and prayers are on the calendar too,
 * and deliberately not here: they are things written, not things to attend, and a week that
 * listed every note edited would bury the two meetings the pastor actually has to walk to.
 *
 * Naming the kinds this way means an entry of any other kind is dropped by a type the compiler
 * checks, rather than rendered with a missing label.
 */
const AGENDA_KINDS = ['sermon', 'group', 'council'] as const;
type AgendaKind = (typeof AGENDA_KINDS)[number];

const isAgendaKind = (kind: CalendarKind): kind is AgendaKind =>
  (AGENDA_KINDS as readonly CalendarKind[]).includes(kind);

const AGENDA_TYPE_KEY: Record<AgendaKind, string> = {
  sermon: 'dashboardHome.sections.week.types.sermon',
  group: 'dashboardHome.sections.week.types.group',
  council: 'dashboardHome.sections.week.types.council',
};

/**
 * The week panel reads the SAME translation of the sources the Calendar reads.
 *
 * It used to walk `sermons` and `groups` itself, which is why the brothers' council — added to
 * the Calendar months ago — never appeared here: every new kind had to be remembered in two
 * places, and the second was forgotten. `calendarEntries` says of itself that the sources are
 * translated once, there; this now honours that instead of keeping a private second opinion,
 * and the next kind joins the week panel by existing.
 */
function buildCalendarEvents({
  sermons,
  groups,
  councils,
  start,
  end,
  locale,
  t,
  sortDirection,
}: {
  sermons: Sermon[];
  groups: Group[];
  councils: Council[];
  start: Date;
  end: Date;
  locale: string;
  t: TFunction;
  sortDirection: 'asc' | 'desc';
}): AgendaItem[] {
  const events = [
    ...sermonEntries(sermons),
    ...groupEntries(groups),
    ...councilEntries(councils),
  ]
    .filter((entry) => isAgendaKind(entry.kind) && isWithinRange(entry.date, start, end))
    .map((entry) => ({
      id: entry.id,
      date: entry.date,
      title: entry.title || t('dashboardHome.sections.sermons.untitled'),
      type: t(AGENDA_TYPE_KEY[entry.kind as AgendaKind]),
      href: entry.href,
    }));

  return events
    .sort((a, b) => sortDirection === 'asc' ? getTime(a.date) - getTime(b.date) : getTime(b.date) - getTime(a.date))
    .map((event) => ({
      ...event,
      day: formatDay(event.date, locale),
      date: formatShortDate(event.date, locale),
      time: formatTime(event.date, locale) || t('dashboardHome.time.allDay'),
    }));
}

function buildPrayerItems(prayerRequests: PrayerRequest[], t: TFunction, locale: string): PrayerItem[] {
  return [...prayerRequests]
    .sort((a, b) => {
      if (a.status === 'active' && b.status !== 'active') return -1;
      if (b.status === 'active' && a.status !== 'active') return 1;
      return getTime(b.updatedAt) - getTime(a.updatedAt);
    })
    .slice(0, PANEL_ITEM_POOL)
    .map((prayer) => ({
      id: prayer.id,
      title: prayer.title,
      description: prayer.description || latestPrayerUpdate(prayer) || t('dashboardHome.sections.prayer.noUpdates'),
      status: t(`dashboardHome.sections.prayer.status.${prayer.status}`),
      age: formatRelativeDate(prayer.updatedAt || prayer.createdAt, locale, t),
      href: `/prayers/${prayer.id}`,
      tone: prayer.status === 'answered' ? 'emerald' : prayer.status === 'not_answered' ? 'gray' : 'rose',
    }));
}

function buildSeriesItems(series: Series[], sermons: Sermon[], t: TFunction): SeriesItem[] {
  const sermonsById = new Map(sermons.map((sermon) => [sermon.id, sermon]));

  return [...series]
    .sort((a, b) => {
      const statusWeight = { active: 0, draft: 1, completed: 2 };
      return statusWeight[a.status] - statusWeight[b.status] || getTime(b.updatedAt) - getTime(a.updatedAt);
    })
    .slice(0, PANEL_ITEM_POOL)
    .map((item) => {
      const itemIds = item.items?.filter((seriesItem) => seriesItem.type === 'sermon').map((seriesItem) => seriesItem.refId) ?? item.sermonIds ?? [];
      const total = itemIds.length;
      const preached = itemIds.filter((id) => {
        const sermon = sermonsById.get(id);
        return sermon ? getEffectiveIsPreached(sermon) : false;
      }).length;
      const value = total > 0 ? Math.round((preached / total) * 100) : 0;
      const nextSermon = itemIds.map((id) => sermonsById.get(id)).find((sermon) => sermon && !getEffectiveIsPreached(sermon));

      return {
        id: item.id,
        title: item.title || item.theme || item.bookOrTopic || t('dashboardHome.sections.series.untitled'),
        needsSermonRead: total > 0,
        progress: total > 0
          ? t('dashboardHome.sections.series.progress', { preached, total })
          : t('dashboardHome.sections.series.noItems'),
        next: nextSermon
          ? t('dashboardHome.sections.series.next', { title: nextSermon.title })
          : t('dashboardHome.sections.series.noNext'),
        status: t(`dashboardHome.sections.series.status.${item.status}`),
        value,
        color: item.color || DEFAULT_SERIES_COLOR,
        tone: item.status === 'completed' ? 'emerald' : item.status === 'draft' ? 'amber' : 'blue',
      };
    });
}

/** The word a study row carries when the note has no tags of its own: its kind. */
const STUDY_KIND_TAG: Partial<Record<NonNullable<StudyNote['type']>, string>> = { question: 'questionTag', comment: 'commentTag', analysis: 'analysisTag' };

function buildStudyItems(notes: StudyNote[], t: TFunction, locale: string): StudyItem[] {
  // A passage's analysis is a row too: its page in Studies opens it in its own screen (`studies/[id]/page.tsx`).
  return [...notes]
    .sort((a, b) => getTime(b.updatedAt) - getTime(a.updatedAt))
    .slice(0, PANEL_ITEM_POOL)
    .map((note) => ({
      id: note.id,
      // A comment has no title and its place is its chip below: the row says its first words (the owner, 2026-10-28).
      passage: (note.type === 'comment' && markdownPreviewText(note.content)) || getStudyDisplayTitle(note, t, locale),
      references: getStudyReferences(note, locale).slice(0, 2),
      tags: (note.tags || []).length > 0 ? note.tags.slice(0, 3) : [t(`dashboardHome.sections.studies.${STUDY_KIND_TAG[note.type ?? 'note'] ?? 'noteTag'}`)],
      href: `/studies/${note.id}`,
      tone: note.type === 'comment' ? 'neutral' as const : 'emerald' as const,
    }));
}

function buildGroupItems(groups: Group[], t: TFunction, locale: string): GroupItem[] {
  return [...groups]
    .filter((group) => group.status === 'active' || group.status === 'completed')
    .sort((a, b) => getTime(b.updatedAt) - getTime(a.updatedAt))
    .slice(0, PANEL_ITEM_POOL)
    .map((group) => {
      const templates = group.templates || [];
      const total = templates.length;
      const filled = templates.filter((template) => template.status === 'filled').length;
      const value = total > 0 ? Math.round((filled / total) * 100) : 0;
      const nextMeeting = getNextMeetingDate(group);
      const tone: Tone = group.status === 'completed' ? 'gray' : 'emerald';

      return {
        id: group.id,
        title: group.title,
        progress: t('dashboardHome.sections.groups.progress', { percent: value }),
        next: nextMeeting
          ? t('dashboardHome.sections.groups.nextMeeting', { date: formatDate(nextMeeting, locale) })
          : '',
        value,
        status: t(`dashboardHome.sections.groups.status.${group.status}`),
        tone,
      };
    });
}

function latestPrayerUpdate(prayer: PrayerRequest) {
  return [...(prayer.updates || [])].sort((a, b) => getTime(b.createdAt) - getTime(a.createdAt))[0]?.text;
}

function getUpcomingPreachDate(sermon: Sermon) {
  const now = new Date();
  return [...(sermon.preachDates || [])]
    .map((date) => toDateOnlyKey(date.date))
    .filter((date): date is string => {
      if (!date) return false;
      return getTime(date) >= startOfDay(now).getTime();
    })
    .sort((a, b) => getTime(a) - getTime(b))[0];
}

function getNextMeetingDate(group: Group) {
  const now = new Date();
  return [...(group.meetingDates || [])]
    .map((date) => groupMeetingDay(date.date))
    .filter((date): date is string => {
      if (!date) return false;
      return getTime(date) >= startOfDay(now).getTime();
    })
    .sort((a, b) => getTime(a) - getTime(b))[0];
}

/**
 * The study panel's passages, in the interface language. This used to print the stored English
 * book id ("Luke 5:17") on a Russian dashboard, with its own rules for ranges — one of eight
 * copies of the same formatting, now `utils/scriptureReference.ts`.
 */
function getStudyReferences(note: StudyNote, locale: string) {
  const face = { locale: resolveAppLocale(locale), style: 'long' as const };
  return (note.scriptureRefs ?? []).map((reference) => formatScriptureReference(reference, face));
}

function getStudyDisplayTitle(note: StudyNote, t: TFunction, locale: string) {
  return studyNoteOwnName(note, resolveAppLocale(locale)) || t('dashboardHome.sections.studies.untitled');
}

function isWithinRange(date: string, start: Date, end: Date) {
  const value = getTime(date);
  return value >= startOfDay(start).getTime() && value <= end.getTime();
}

function formatDate(date: string | undefined, locale: string) {
  if (!date) return '';
  const parsed = parseDateOnly(date);
  return new Intl.DateTimeFormat(locale, { month: 'short', day: 'numeric' }).format(parsed);
}

function formatDay(date: string, locale: string) {
  return new Intl.DateTimeFormat(locale, { weekday: 'short' }).format(parseDateOnly(date)).toUpperCase();
}

function formatShortDate(date: string, locale: string) {
  return new Intl.DateTimeFormat(locale, { month: 'short', day: 'numeric' }).format(parseDateOnly(date)).toUpperCase();
}

function formatTime(date: string, locale: string) {
  const parsed = new Date(date);
  if (Number.isNaN(parsed.getTime()) || !date.includes('T')) return '';
  return new Intl.DateTimeFormat(locale, { hour: 'numeric', minute: '2-digit' }).format(parsed);
}

function formatRelativeDate(date: string | undefined, locale: string, t: TFunction) {
  if (!date) return t('dashboardHome.time.unknown');
  const diff = daysSince(date);
  if (diff <= 0) return t('dashboardHome.time.today');
  if (diff === 1) return t('dashboardHome.time.yesterday');
  if (diff < 14) return t('dashboardHome.time.daysAgo', { count: diff });
  return formatDate(date, locale);
}

function daysSince(date: string | undefined) {
  if (!date) return 0;
  const value = startOfDay(parseDateOnly(date)).getTime();
  const today = startOfDay(new Date()).getTime();
  return Math.max(0, Math.floor((today - value) / 86_400_000));
}

function getTime(date: string | undefined) {
  if (!date) return 0;
  return parseDateOnly(date).getTime();
}

function parseDateOnly(date: string) {
  const dateOnly = toDateOnlyKey(date);
  if (dateOnly) {
    const [year, month, day] = dateOnly.split('-').map(Number);
    return new Date(year, month - 1, day);
  }
  const parsed = new Date(date);
  return Number.isNaN(parsed.getTime()) ? new Date(0) : parsed;
}

function startOfDay(date: Date) {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate());
}
