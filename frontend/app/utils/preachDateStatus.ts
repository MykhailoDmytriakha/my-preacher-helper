import { PreachDate, PreachDateStatus, Sermon } from '@/models/models';
import { getTodayDateOnlyKey, toDateOnlyKey } from '@/utils/dateOnly';

const PREACHED_STATUS: PreachDateStatus = 'preached';
const PLANNED_STATUS: PreachDateStatus = 'planned';

const isKnownPreachDateStatus = (status: PreachDate['status']): status is PreachDateStatus =>
  status === PLANNED_STATUS || status === PREACHED_STATUS;

/** A known preached date determines the flag even if another row still has legacy status. */
export function explicitPreachedFlag(dates: unknown, allowEmpty: boolean): boolean | undefined {
  if (!Array.isArray(dates) || (!dates.length && !allowEmpty)) return undefined;
  if (dates.some(date => date?.status === PREACHED_STATUS)) return true;
  return dates.every(date => date?.status === PLANNED_STATUS) ? false : undefined;
}

const toTimestamp = (value: string): number | null => {
  const dateKey = toDateOnlyKey(value);
  if (!dateKey) {
    return null;
  }

  const timestamp = new Date(`${dateKey}T00:00:00`).getTime();
  return Number.isNaN(timestamp) ? null : timestamp;
};

export const getEffectivePreachDateStatus = (
  preachDate: PreachDate,
  sermonIsPreached = false
): PreachDateStatus => {
  if (isKnownPreachDateStatus(preachDate.status)) {
    return preachDate.status;
  }

  // A deliberately unassigned day still belongs to the existing planned row.
  if (preachDate.date === '') return PLANNED_STATUS;

  if (sermonIsPreached) {
    return PREACHED_STATUS;
  }

  // Legacy fallback: status-less future date is treated as planned, otherwise preached.
  const dateKey = toDateOnlyKey(preachDate.date);
  if (dateKey && dateKey >= getTodayDateOnlyKey()) {
    return PLANNED_STATUS;
  }

  return PREACHED_STATUS;
};

export const isPreachDatePreached = (preachDate: PreachDate, sermonIsPreached = false): boolean =>
  getEffectivePreachDateStatus(preachDate, sermonIsPreached) === PREACHED_STATUS;

export const isPreachDatePlanned = (preachDate: PreachDate, sermonIsPreached = false): boolean =>
  getEffectivePreachDateStatus(preachDate, sermonIsPreached) === PLANNED_STATUS;

export const getPreachDatesByStatus = (
  sermon: Sermon,
  status: PreachDateStatus
): PreachDate[] => {
  const sermonIsPreached = Boolean(sermon.isPreached);
  return (sermon.preachDates || []).filter(
    (preachDate) => getEffectivePreachDateStatus(preachDate, sermonIsPreached) === status
  );
};

export const getEffectiveIsPreached = (sermon: Sermon): boolean => {
  const preachDates = sermon.preachDates || [];

  if (preachDates.length === 0) {
    return Boolean(sermon.isPreached);
  }

  const sermonIsPreached = Boolean(sermon.isPreached);
  return preachDates.some(
    (preachDate) => getEffectivePreachDateStatus(preachDate, sermonIsPreached) === PREACHED_STATUS
  );
};

export const getLatestPreachedDate = (sermon: Sermon): PreachDate | null => {
  const preachedDates = getPreachDatesByStatus(sermon, PREACHED_STATUS)
    .map((preachDate) => ({ preachDate, timestamp: toTimestamp(preachDate.date) }))
    .filter(
      (
        entry
      ): entry is {
        preachDate: PreachDate;
        timestamp: number;
      } => entry.timestamp !== null
    )
    .sort((a, b) => b.timestamp - a.timestamp);

  return preachedDates[0]?.preachDate ?? null;
};

export const getNextPlannedDate = (sermon: Sermon, referenceDate = new Date()): PreachDate | null => {
  const plannedDates = getPreachDatesByStatus(sermon, PLANNED_STATUS)
    .map((preachDate) => ({
      preachDate,
      dateKey: toDateOnlyKey(preachDate.date),
      timestamp: toTimestamp(preachDate.date),
    }))
    .filter(
      (
        entry
      ): entry is {
        preachDate: PreachDate;
        dateKey: string;
        timestamp: number;
      } => entry.timestamp !== null && Boolean(entry.dateKey)
    )
    .sort((a, b) => a.timestamp - b.timestamp);

  if (plannedDates.length === 0) {
    return null;
  }

  const referenceKey = getTodayDateOnlyKey(referenceDate);
  const upcoming = plannedDates.find((entry) => entry.dateKey >= referenceKey);
  if (upcoming) {
    return upcoming.preachDate;
  }

  return plannedDates[plannedDates.length - 1].preachDate;
};

export function getOnlyUndatedPreachDate(sermon: Sermon): PreachDate | undefined {
  const undated = getPreachDatesByStatus(sermon, 'planned').filter(row => row.date === '');
  return undated.length === 1 ? undated[0] : undefined;
}

export const getPreferredDateToMarkAsPreached = (
  sermon: Sermon,
  referenceDate = new Date()
): PreachDate | null => {
  const plannedDate = getNextPlannedDate(sermon, referenceDate);
  if (plannedDate) {
    return plannedDate;
  }

  return getOnlyUndatedPreachDate(sermon) ?? getLatestPreachedDate(sermon);
};

export const countPreachDatesByStatus = (sermon: Sermon, status: PreachDateStatus): number =>
  getPreachDatesByStatus(sermon, status).length;

/** Planned days with a calendar day, as date-only keys; an unassigned day ("") has none. */
const plannedDaysWithKeys = (sermon: Sermon): { preachDate: PreachDate; dateKey: string }[] =>
  getPreachDatesByStatus(sermon, PLANNED_STATUS)
    .map((preachDate) => ({ preachDate, dateKey: toDateOnlyKey(preachDate.date) }))
    .filter((entry): entry is { preachDate: PreachDate; dateKey: string } => Boolean(entry.dateKey));

/**
 * A PLANNED DAY THAT HAS PASSED AND WAS NEVER MARKED — the latest of them.
 *
 * Today is not passed: the sermon may still be preached tonight. A day already marked preached
 * and a day with no date are not asked about. When two passed days wait, the latest is named
 * first; once it is answered, the next one surfaces.
 */
export const getMissedPlannedDate = (sermon: Sermon, referenceDate = new Date()): PreachDate | null => {
  const todayKey = getTodayDateOnlyKey(referenceDate);
  const missed = plannedDaysWithKeys(sermon).filter((entry) => entry.dateKey < todayKey);
  if (missed.length === 0) return null;
  return missed.reduce((latest, entry) => (entry.dateKey > latest.dateKey ? entry : latest)).preachDate;
};

/** The nearest planned day still ahead, today included — never a passed one (unlike `getNextPlannedDate`). */
export const getUpcomingPlannedDate = (sermon: Sermon, referenceDate = new Date()): PreachDate | null => {
  const todayKey = getTodayDateOnlyKey(referenceDate);
  const ahead = plannedDaysWithKeys(sermon).filter((entry) => entry.dateKey >= todayKey);
  if (ahead.length === 0) return null;
  return ahead.reduce((nearest, entry) => (entry.dateKey < nearest.dateKey ? entry : nearest)).preachDate;
};

export type SermonHeadlineDay = { kind: 'missed' | 'upcoming' | 'preached'; date: PreachDate };

/**
 * THE ONE DAY A SERMON CARD NAMES, by what asks for the preacher first: a passed day waiting
 * for an answer, then the day ahead, then the day it was last preached. The card's menu lists
 * every day; this picks the one the card shows.
 */
export const getSermonHeadlineDay = (sermon: Sermon, referenceDate = new Date()): SermonHeadlineDay | null => {
  const missed = getMissedPlannedDate(sermon, referenceDate);
  if (missed) return { kind: 'missed', date: missed };
  const upcoming = getUpcomingPlannedDate(sermon, referenceDate);
  if (upcoming) return { kind: 'upcoming', date: upcoming };
  const preached = getLatestPreachedDate(sermon);
  return preached ? { kind: 'preached', date: preached } : null;
};
