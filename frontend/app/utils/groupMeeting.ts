import { isDateOnlyKey, shownDayOf } from './dateOnly';

import type { GroupMeetingDate } from '@/models/models';

/** Legacy complete formats remain readable; partial or impossible dates never name a calendar day. */
export function groupMeetingDay(value: string): string | null {
  const day = shownDayOf(value);
  return isDateOnlyKey(day) ? day : null;
}

/** Only short details participate in automatic chronology and history. */
export const isOrderedMeetingFieldValue = (value: unknown): value is string | null =>
  value === null || (typeof value === 'string' && value.length <= 1024);

/** The editor renders a missing meeting list as empty without authoring a change. */
export function isEmptyGroupMeetingDefault(opening: unknown, displayed: unknown): boolean {
  return opening === undefined && Array.isArray(displayed) && displayed.length === 0;
}

/** An empty date means an undated meeting; unfinished typing is not a scheduled day. */
export const isReadyGroupMeetingDate = (date: string) => date.trim() === '' || isDateOnlyKey(date.trim());

export type MeetingOpening = { id: string; createdAt: string; date: '' };

/** A vacant first meeting slot is shared by devices. Only writes to meetings advance its revision. */
export function firstGroupMeetingIdentity(group: { createdAt?: unknown; rev?: unknown } | null | undefined): MeetingOpening | undefined {
  if (!group || typeof group.createdAt !== 'string' || !group.createdAt) return;
  const rev = group.rev;
  const revision = rev && typeof rev === 'object' && 'meetingDates' in rev ? rev.meetingDates : 0;
  if (typeof revision === 'number' && Number.isSafeInteger(revision) && revision >= 0) {
    return { id: 'first-meeting-' + revision, createdAt: group.createdAt, date: '' };
  }
}

/** Editing one field never deletes the meeting, replaces its identity, or drops its siblings. */
export function editFirstGroupMeeting(meetings: GroupMeetingDate[], patch: Partial<Pick<GroupMeetingDate, 'date' | 'location' | 'audience'>>,
  identity: Pick<GroupMeetingDate, 'id' | 'createdAt'>): GroupMeetingDate[] {
  const first = meetings[0];
  if (!first && !Object.values(patch).some(Boolean)) return meetings;
  return [{ ...(first ?? { ...identity, date: '' }), ...patch }, ...meetings.slice(1)];
}

/** The meeting a group's card names: the nearest from `today` on, else the latest that has passed; none without a day. */
export function primaryGroupMeeting(meetings: readonly GroupMeetingDate[] | undefined, today: string): { day: string; upcoming: boolean } | null {
  const days = (meetings ?? []).map(meeting => groupMeetingDay(meeting.date)).filter((day): day is string => Boolean(day)).sort();
  const next = days.find(day => day >= today);
  if (next) return { day: next, upcoming: true };
  const last = days.at(-1);
  return last ? { day: last, upcoming: false } : null;
}

/**
 * Groups in the order their meetings come (the groups page, 2026-12-18, like the sermons by their day): the nearest meeting
 * from `today` first; then groups with no day; then groups whose meetings have all passed, the most recent first. The order
 * the list arrived in breaks ties.
 */
export function byNearestMeeting<T extends { meetingDates?: GroupMeetingDate[] }>(groups: readonly T[], today: string): T[] {
  const rank = (group: T) => {
    const meeting = primaryGroupMeeting(group.meetingDates, today);
    if (!meeting) return { band: 1, day: '' };
    return meeting.upcoming ? { band: 0, day: meeting.day } : { band: 2, day: meeting.day };
  };
  return groups
    .map((group, index) => ({ group, index, ...rank(group) }))
    .sort((a, b) => a.band - b.band
      || (a.band === 2 ? b.day.localeCompare(a.day) : a.day.localeCompare(b.day))
      || a.index - b.index)
    .map(entry => entry.group);
}
