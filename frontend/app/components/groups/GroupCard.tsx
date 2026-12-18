"use client";

import { CheckCircleIcon, ClockIcon, EllipsisVerticalIcon, PlayIcon, TrashIcon } from '@heroicons/react/24/outline';
import { CalendarClock, CalendarDays } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useRef, useState, type MouseEvent as ReactMouseEvent } from 'react';

import HighlightedText from '@/components/HighlightedText';
import { Chip } from '@/components/ui/Chip';
import hoverActions from '@/components/ui/HoverActions.module.css';
import { Group, Series } from '@/models/models';
import { shortDay } from '@/utils/cardDay';
import { getContrastColor } from '@/utils/color';
import { formatDateOnly } from '@/utils/dateFormatter';
import { getTodayDateOnlyKey, toLocalDateOnlyKey } from '@/utils/dateOnly';
import { primaryGroupMeeting } from '@/utils/groupMeeting';
import { getSeriesForRef } from '@/utils/seriesMembership';
import { GROUP_READINESS_COLORS } from '@/utils/themeColors';
import { useTranslation } from '@locales/useTranslation';
import { buildChipClasses } from '@utils/chipClasses';

import type { ChipTone } from '@/utils/chipClasses';

interface GroupCardProps {
  group: Group;
  series?: Series[];
  onDelete?: () => void;
  /** The card's own status chip: off where a heading already says the status (the groups page's sections). */
  showStatus?: boolean;
  /** Words looked for on the page: lit in the title and the description. */
  searchQuery?: string;
  /** The page's calendar day, renewed at midnight (`useLocalDayKey`): what is the nearest meeting and what has passed. */
  today?: string;
}

/** Where the menu was opened from: its «⋯» or the day of the meeting, which it then stands above (Codex review, 18.12). */
type MenuOpener = 'more' | 'day';

const statusTones: Record<Group['status'], ChipTone> = {
  draft: 'neutral',
  active: 'blue',
  completed: 'emerald',
};

const ICON = 'h-3.5 w-3.5';

/**
 * A GROUP'S CARD, LIKE A SERMON'S (the owner, 2026-12-18: the groups page as the sermons page). The whole card opens the
 * group; above it stand only what does something else: the menu, the series chip, the day of the meeting and "Start
 * meeting". What the three tiles used to say — dates, readiness, minutes — is a line under the description and the facts at
 * the top of the menu, with the day of creation and of the last change; a press on the day opens that menu, as on a sermon.
 */
/** A chip's press area reaches 44 px while it looks 32 px (touch target). */
const TALL_PRESS = "after:absolute after:inset-x-0 after:-inset-y-1.5 after:content-['']";

export default function GroupCard({ group, series = [], onDelete, showStatus = true, searchQuery = '', today }: GroupCardProps) {
  const { t, language } = useTranslation();
  const router = useRouter();
  const [opener, setOpener] = useState<MenuOpener | null>(null);
  const menuOpen = opener !== null;
  const panelRef = useRef<HTMLDivElement>(null);
  const moreRef = useRef<HTMLButtonElement>(null);
  const dayRef = useRef<HTMLButtonElement>(null);
  /** Opened from the keyboard: the focus goes into the menu, and back to its opener when it closes. */
  const byKey = useRef(false);

  const totalBlocks = (group.flow || []).length;
  const filledCount = (group.templates || []).filter((template) => template.status === 'filled').length;
  const totalDuration = (group.flow || []).reduce((sum, item) => sum + (item.durationMin || 0), 0);
  const readinessColor = totalBlocks > 0 && filledCount === totalBlocks
    ? GROUP_READINESS_COLORS.ready
    : filledCount > 0 ? GROUP_READINESS_COLORS.partial : GROUP_READINESS_COLORS.empty;

  const meeting = primaryGroupMeeting(group.meetingDates, today ?? getTodayDateOnlyKey());
  const meetingLabel = meeting
    ? t(meeting.upcoming ? 'workspaces.groups.itemsLabel.nextMeeting' : 'workspaces.groups.itemsLabel.lastMeeting')
    : t('workspaces.groups.meetings.title', { defaultValue: 'Meeting dates' });
  const meetingValue = meeting ? formatDateOnly(meeting.day) : t('workspaces.groups.itemsLabel.noDate', { defaultValue: 'No date' });
  const dayTitle = meeting
    ? t(meeting.upcoming ? 'workspaces.groups.card.nextMeetingOn' : 'workspaces.groups.card.lastMeetingOn', { date: meetingValue })
    : '';
  // A moment of creation or change is shown on the device's own day, not the day of its UTC writing (Codex review, 18.12).
  const dayOf = (value: string | undefined) => {
    const day = toLocalDateOnlyKey(value);
    return day ? formatDateOnly(day) : '';
  };
  const facts = [
    { key: 'meeting', label: meetingLabel, value: meetingValue },
    { key: 'meetings', label: t('workspaces.groups.itemsLabel.meetings'), value: String((group.meetingDates || []).length) },
    { key: 'ready', label: t('workspaces.groups.itemsLabel.readiness'), value: `${filledCount}/${totalBlocks}` },
    ...(totalDuration > 0 ? [{ key: 'duration', label: t('workspaces.groups.flow.duration'), value: String(totalDuration) }] : []),
    { key: 'created', label: t('dashboard.created'), value: dayOf(group.createdAt) },
    { key: 'updated', label: t('dashboard.updated'), value: dayOf(group.updatedAt) },
  ].filter((fact) => fact.value);

  // DERIVED from the loaded series list (series.items is the sole truth; the deprecated group.seriesId back-ref is ignored).
  const groupSeries = getSeriesForRef(group.id, series);

  const closeMenu = useCallback((returnFocus = false) => {
    const from = opener;
    setOpener(null);
    if (returnFocus && byKey.current) (from === 'day' ? dayRef : moreRef).current?.focus();
    byKey.current = false;
  }, [opener]);
  const toggleMenu = (from: MenuOpener) => (event: ReactMouseEvent<HTMLButtonElement>) => {
    // Not the functional form: a click outside an open menu closes it first, and this press must then leave it closed.
    if (menuOpen) {
      closeMenu();
      return;
    }
    byKey.current = event.detail === 0;
    setOpener(from);
    if (event.detail > 0) event.currentTarget.blur();
  };
  // The day that opened the menu is gone (another device took the meeting off): the menu goes with it, the focus to «⋯».
  useEffect(() => {
    if (opener !== 'day' || meeting) return;
    const focusWasInside = Boolean(panelRef.current?.contains(document.activeElement));
    setOpener(null);
    byKey.current = false;
    if (focusWasInside) moreRef.current?.focus();
  }, [opener, meeting]);
  useEffect(() => {
    if (!menuOpen) return;
    if (byKey.current) panelRef.current?.querySelector<HTMLElement>('[role="menuitem"]')?.focus();
    const handleClickOutside = (event: MouseEvent) => {
      const target = event.target as Node;
      if (panelRef.current?.contains(target) || moreRef.current?.contains(target) || dayRef.current?.contains(target)) return;
      closeMenu();
    };
    const handleEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') closeMenu(true);
    };
    document.addEventListener('mousedown', handleClickOutside);
    document.addEventListener('keydown', handleEscape);
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      document.removeEventListener('keydown', handleEscape);
    };
  }, [menuOpen, closeMenu]);

  /** The facts and «Delete»: under the «⋯», or above the day that opened it, so it never covers its own opener. */
  const panel = (place: string) => (
    <div
      ref={panelRef}
      role="menu"
      aria-label={t('workspaces.groups.card.menu')}
      onKeyDown={(event) => {
        // A menu's own keys: the arrows, Home and End move among its items (here they are few).
        if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return;
        event.preventDefault();
        const items = Array.from(panelRef.current?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? []);
        if (!items.length) return;
        const at = items.indexOf(document.activeElement as HTMLElement);
        const next = event.key === 'Home' ? 0 : event.key === 'End' ? items.length - 1
          : event.key === 'ArrowDown' ? (at + 1) % items.length : (at - 1 + items.length) % items.length;
        items[next]?.focus();
      }}
      onBlur={(event) => {
        // The keyboard left the menu (Tab): it closes, as a menu does.
        const to = event.relatedTarget as Node | null;
        if (to && !panelRef.current?.contains(to)) closeMenu();
      }}
      className={`absolute z-50 w-72 max-w-[calc(100vw-2rem)] rounded-xl bg-white py-0.5 shadow-2xl ring-1 ring-gray-900/15 dark:bg-gray-700 dark:ring-white/15 dark:shadow-black/60 ${place}`}
    >
      <dl className="flex flex-col gap-1 border-b border-gray-200 px-4 pb-2 pt-1.5 text-xs dark:border-gray-600" data-testid="group-facts">
        {facts.map((fact) => (
          <div key={fact.key} className="flex items-center gap-2 text-gray-500 dark:text-gray-300">
            <dt>{fact.label}</dt>
            <dd className="ml-auto tabular-nums text-gray-700 dark:text-gray-50">{fact.value}</dd>
          </div>
        ))}
      </dl>
      {onDelete && (
        <button
          type="button"
          role="menuitem"
          onClick={() => {
            closeMenu();
            onDelete();
          }}
          className="flex min-h-11 w-full items-center gap-2 px-4 text-left text-sm text-red-600 hover:bg-gray-100 focus:outline-none focus-visible:bg-gray-100 dark:text-red-300 dark:hover:bg-gray-600 dark:focus-visible:bg-gray-600"
        >
          <TrashIcon className="h-4 w-4" />
          {t('workspaces.groups.actions.delete', { defaultValue: 'Delete' })}
        </button>
      )}
    </div>
  );

  return (
    <article
      className={`group relative flex h-full flex-col rounded-2xl bg-white p-5 shadow-sm ring-1 ring-gray-200 transition-shadow hover:shadow-md dark:bg-gray-800 dark:ring-gray-700 ${hoverActions.row}`}
      data-testid={`group-card-${group.id}`}
    >
      {/* The whole card is the way into the group; everything that does something else sits above it. */}
      <Link
        href={`/groups/${group.id}`}
        aria-label={t('workspaces.groups.card.open', { title: group.title })}
        className="absolute inset-0 z-0 rounded-[inherit] focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
        data-testid="group-open-link"
      />

      <div className="flex items-start gap-2">
        <h3 className="min-w-0 flex-1 text-[17px] font-semibold leading-snug text-gray-900 [overflow-wrap:anywhere] dark:text-gray-50">
          <HighlightedText text={group.title} searchQuery={searchQuery} />
        </h3>
        {showStatus && (
          <Chip tone={statusTones[group.status]} size="sm" className="mt-0.5 shrink-0">
            {t(`workspaces.series.form.statuses.${group.status}`, { defaultValue: group.status })}
          </Chip>
        )}
        <div className={`relative -mr-3 -mt-2 ${menuOpen ? '' : hoverActions.actions}`}>
          <button
            ref={moreRef}
            type="button"
            onClick={toggleMenu('more')}
            aria-haspopup="menu"
            aria-expanded={opener === 'more'}
            aria-label={t('common.more', { defaultValue: 'More options' })}
            className="relative z-10 flex h-11 w-11 items-center justify-center rounded-full text-gray-500 transition-colors hover:bg-gray-200 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 dark:text-gray-400 dark:hover:bg-gray-700"
          >
            <EllipsisVerticalIcon className="h-5 w-5" />
          </button>
          {opener === 'more' && panel('right-0 top-11')}
        </div>
      </div>

      {group.description && (
        <p className="mt-2 line-clamp-2 text-[15px] leading-[22px] text-gray-600 [overflow-wrap:anywhere] dark:text-gray-400">
          <HighlightedText text={group.description} searchQuery={searchQuery} />
        </p>
      )}

      {(totalBlocks > 0 || totalDuration > 0) && (
        <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1">
          {totalBlocks > 0 && (
            <span className={`inline-flex items-center gap-1 text-xs font-medium ${readinessColor}`} data-testid="group-readiness">
              <CheckCircleIcon className={ICON} aria-hidden="true" />
              <span>{t('workspaces.groups.card.ready', { done: filledCount, total: totalBlocks })}</span>
            </span>
          )}
          {totalDuration > 0 && (
            <span className="inline-flex items-center gap-1 text-xs text-gray-500 dark:text-gray-400">
              <ClockIcon className={ICON} aria-hidden="true" />
              <span>{t('workspaces.groups.card.minutes', { count: totalDuration })}</span>
            </span>
          )}
        </div>
      )}

      {(groupSeries || meeting || totalBlocks > 0) && (
        <div className="mt-auto flex flex-col gap-2 pt-4">
          {groupSeries && (
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <Chip
                tone="custom"
                size="sm"
                className={`relative z-10 min-h-8 max-w-[200px] hover:opacity-80 ${TALL_PRESS}`}
                style={groupSeries.color ? { backgroundColor: groupSeries.color, color: getContrastColor(groupSeries.color) } : {}}
                onClick={(event) => {
                  event.stopPropagation();
                  // Inside the app, never a full page load: a reload freezes this page for Back and the series
                  // waits for the device storage it holds (BUG-20261020-released-page-back-says-local-failure).
                  router.push(`/series/${groupSeries.id}`);
                }}
                title={groupSeries.title}
              >
                <span className="block truncate">{groupSeries.title}</span>
              </Chip>
            </div>
          )}
          {(meeting || totalBlocks > 0) && (
            <div className="flex min-h-11 items-center gap-2">
              <div className="relative flex min-w-0 flex-1 flex-wrap items-center gap-2">
                {meeting && (
                  <button
                    ref={dayRef}
                    type="button"
                    aria-haspopup="menu"
                    aria-expanded={opener === 'day'}
                    aria-label={dayTitle}
                    title={dayTitle}
                    onClick={toggleMenu('day')}
                    className={`${buildChipClasses({ tone: meeting.upcoming ? 'amber' : 'neutral', size: 'sm', interactive: true })} relative z-10 min-h-8 gap-1 tabular-nums focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 ${TALL_PRESS}`}
                    data-testid={`group-day-${meeting.upcoming ? 'next' : 'last'}`}
                  >
                    {meeting.upcoming ? <CalendarClock className={ICON} aria-hidden="true" /> : <CalendarDays className={ICON} aria-hidden="true" />}
                    <span>{shortDay(meeting.day, language)}</span>
                  </button>
                )}
                {opener === 'day' && panel('bottom-full left-0 mb-2')}
              </div>
              {totalBlocks > 0 && (
                <Link
                  href={`/groups/${group.id}/conduct`}
                  className="relative z-10 -mr-1 inline-flex min-h-11 shrink-0 items-center gap-1.5 rounded-lg bg-green-700 px-3.5 text-sm font-semibold text-white transition-colors hover:bg-green-800 dark:hover:bg-green-800"
                >
                  <PlayIcon className="h-4 w-4" aria-hidden="true" />
                  {t('conduct.startButton', { defaultValue: 'Start Meeting' })}
                </Link>
              )}
            </div>
          )}
        </div>
      )}
    </article>
  );
}
