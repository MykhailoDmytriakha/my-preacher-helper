"use client";

import {
  CalendarDaysIcon,
  CheckCircleIcon,
  ClockIcon,
  EllipsisVerticalIcon,
  PlayIcon,
  TrashIcon,
} from '@heroicons/react/24/outline';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useRef, useState } from 'react';

import { Chip } from '@/components/ui/Chip';
import hoverActions from '@/components/ui/HoverActions.module.css';
import { Group, Series } from '@/models/models';
import { getContrastColor } from '@/utils/color';
import { formatDateForLocale } from '@/utils/dateFormatter';
import { parseDateOnlyAsLocalDate } from '@/utils/dateOnly';
import { groupMeetingDay } from '@/utils/groupMeeting';
import { getSeriesForRef } from '@/utils/seriesMembership';
import { GROUP_READINESS_COLORS, NEUTRAL_CAPTION } from '@/utils/themeColors';
import { useTranslation } from '@locales/useTranslation';

import type { ChipTone } from '@/utils/chipClasses';

interface GroupCardProps {
  group: Group;
  series?: Series[];
  onDelete?: () => void;
}

const statusTones: Record<Group['status'], ChipTone> = {
  draft: 'neutral',
  active: 'blue',
  completed: 'emerald',
};

const parseMeetingDate = (value: string): Date | null => {
  const day = groupMeetingDay(value);
  return day ? parseDateOnlyAsLocalDate(day) : null;
};

const resolvePrimaryMeetingDate = (meetingDates: Group['meetingDates']) => {
  const normalized = (meetingDates || [])
    .map((meetingDate) => {
      const parsed = parseMeetingDate(meetingDate.date);
      return parsed ? { raw: meetingDate.date, timestamp: parsed.getTime() } : null;
    })
    .filter((entry): entry is { raw: string; timestamp: number } => Boolean(entry))
    .sort((left, right) => left.timestamp - right.timestamp);

  if (normalized.length === 0) {
    return null;
  }

  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const todayTimestamp = today.getTime();

  const upcoming = normalized.find((entry) => entry.timestamp >= todayTimestamp);
  if (upcoming) {
    return { date: upcoming.raw, isUpcoming: true };
  }

  const latest = normalized[normalized.length - 1];
  return latest ? { date: latest.raw, isUpcoming: false } : null;
};

const formatMeetingDate = (value: string, language?: string): string | null => {
  const parsed = parseMeetingDate(value);
  if (!parsed) return null;

  return formatDateForLocale(parsed, language, {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });
};

export default function GroupCard({ group, series = [], onDelete }: GroupCardProps) {
  const { t, language: interfaceLanguage } = useTranslation();
  const router = useRouter();
  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);

  const totalBlocks = (group.flow || []).length;
  const filledCount = (group.templates || []).filter((t) => t.status === 'filled').length;
  const totalDuration = (group.flow || []).reduce((sum, item) => sum + (item.durationMin || 0), 0);

  const readinessColor =
    totalBlocks === 0
      ? GROUP_READINESS_COLORS.empty
      : filledCount === totalBlocks
        ? GROUP_READINESS_COLORS.ready
        : filledCount > 0
          ? GROUP_READINESS_COLORS.partial
          : GROUP_READINESS_COLORS.empty;
  const primaryMeetingDate = resolvePrimaryMeetingDate(group.meetingDates);
  const meetingDateLabel = primaryMeetingDate
    ? (primaryMeetingDate.isUpcoming
      ? t('workspaces.groups.itemsLabel.nextMeeting', { defaultValue: 'Next meeting' })
      : t('workspaces.groups.itemsLabel.lastMeeting', { defaultValue: 'Last meeting' }))
    : t('workspaces.groups.meetings.title', { defaultValue: 'Meeting dates' });
  const meetingDateValue = primaryMeetingDate
    ? (formatMeetingDate(primaryMeetingDate.date, interfaceLanguage) ||
      t('workspaces.groups.itemsLabel.noDate', { defaultValue: 'No date' }))
    : t('workspaces.groups.itemsLabel.noDate', { defaultValue: 'No date' });

  // DERIVED from the loaded series list (series.items is the sole truth; the
  // deprecated group.seriesId back-ref is ignored).
  const groupSeries = getSeriesForRef(group.id, series);

  const closeMenu = useCallback(() => setMenuOpen(false), []);

  useEffect(() => {
    if (!menuOpen) return;

    const handleClickOutside = (event: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(event.target as Node)) {
        closeMenu();
      }
    };
    const handleEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') closeMenu();
    };

    document.addEventListener('mousedown', handleClickOutside);
    document.addEventListener('keydown', handleEscape);
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      document.removeEventListener('keydown', handleEscape);
    };
  }, [menuOpen, closeMenu]);

  return (
    <article
      className={`group relative flex h-full flex-col overflow-hidden rounded-xl border border-gray-200 bg-white p-5 shadow-sm transition hover:-translate-y-[1px] hover:shadow-md dark:border-gray-700 dark:bg-gray-800 ${hoverActions.row}`}
    >
      {/* Three-dot menu */}
      {onDelete && (
        <div ref={menuRef} className={`absolute right-2 top-2 z-10 ${menuOpen ? '' : hoverActions.actions}`}>
          <button
            type="button"
            onClick={(event) => {
              event.preventDefault();
              event.stopPropagation();
              setMenuOpen((prev) => !prev);
            }}
            className="rounded-lg p-1.5 text-gray-400 transition hover:bg-gray-100 hover:text-gray-600 dark:hover:bg-gray-700 dark:hover:text-gray-200"
            aria-label={t('common.more', { defaultValue: 'More options' })}
          >
            <EllipsisVerticalIcon className="h-5 w-5" />
          </button>

          {menuOpen && (
            <div className="absolute right-0 top-full mt-1 w-40 rounded-lg border border-gray-200 bg-white py-1 shadow-lg dark:border-gray-700 dark:bg-gray-800">
              <button
                type="button"
                onClick={(event) => {
                  event.preventDefault();
                  event.stopPropagation();
                  closeMenu();
                  onDelete();
                }}
                className="flex w-full items-center gap-2 px-3 py-2 text-sm text-red-600 transition hover:bg-red-50 dark:text-red-400 dark:hover:bg-red-950/30"
              >
                <TrashIcon className="h-4 w-4" />
                {t('workspaces.groups.actions.delete', { defaultValue: 'Delete' })}
              </button>
            </div>
          )}
        </div>
      )}

      <Link href={`/groups/${group.id}`} className="flex flex-1 flex-col">
        <div className="flex items-start justify-between gap-3 pr-8">
          <h3 className="text-lg font-semibold text-gray-900 transition-colors group-hover:text-blue-600 dark:text-gray-50 dark:group-hover:text-blue-400">
            {group.title}
          </h3>
          <Chip tone={statusTones[group.status]} size="sm" className="shrink-0">
            {t(`workspaces.series.form.statuses.${group.status}`, { defaultValue: group.status })}
          </Chip>
        </div>

        {group.description && (
          <p className="mt-2 line-clamp-2 text-sm text-gray-600 dark:text-gray-400">{group.description}</p>
        )}

        <div className={`mt-auto grid grid-cols-3 gap-2 pt-4 text-xs ${NEUTRAL_CAPTION}`}>
          <div className="rounded-lg bg-gray-50 px-2 py-2 text-center dark:bg-gray-900/60">
            <div className={`inline-flex items-center gap-1 ${readinessColor}`}>
              <CheckCircleIcon className="h-3.5 w-3.5" />
              <span className="font-medium">{filledCount}/{totalBlocks}</span>
            </div>
            <div className="mt-1 text-[11px]">
              {t('workspaces.groups.itemsLabel.readiness', { defaultValue: 'Ready' })}
            </div>
          </div>
          <div className="rounded-lg bg-gray-50 px-2 py-2 text-center dark:bg-gray-900/60">
            <div className="inline-flex items-center gap-1">
              <ClockIcon className="h-3.5 w-3.5" />
              <span>{totalDuration > 0 ? `${totalDuration}` : '—'}</span>
            </div>
            <div className="mt-1 text-[11px]">
              {t('workspaces.groups.itemsLabel.duration', { defaultValue: 'Min' })}
            </div>
          </div>
          <div className="rounded-lg bg-gray-50 px-2 py-2 text-center dark:bg-gray-900/60">
            <div className="inline-flex max-w-full items-center gap-1">
              <CalendarDaysIcon className="h-3.5 w-3.5 shrink-0" />
              <span className="min-w-0 break-words">{meetingDateValue}</span>
            </div>
            <div className="mt-1 text-[11px]">{meetingDateLabel}</div>
          </div>
        </div>
      </Link>

      <div className="mt-4 flex items-center justify-between border-t border-gray-100 pt-3 text-xs text-gray-500 dark:border-gray-700 dark:text-gray-400">
        <div className="flex items-center gap-2">
          {groupSeries && (
            <Chip
              tone="custom"
              size="sm"
              className="max-w-[150px] hover:opacity-80"
              style={groupSeries.color ? {
                backgroundColor: groupSeries.color,
                color: getContrastColor(groupSeries.color),
              } : {}}
              onClick={(e) => {
                e.preventDefault();
                e.stopPropagation();
                // Inside the app, never a full page load: a reload freezes this page for Back and the series
                // waits for the device storage it holds (BUG-20261020-released-page-back-says-local-failure).
                router.push(`/series/${groupSeries.id}`);
              }}
              title={groupSeries.title}
            >
              <span className="block truncate">{groupSeries.title}</span>
            </Chip>
          )}
        </div>
        {totalBlocks > 0 && (
          <Link
            href={`/groups/${group.id}/conduct`}
            onClick={(e) => e.stopPropagation()}
            className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-1.5 text-xs font-semibold text-emerald-700 transition hover:bg-emerald-100 dark:border-emerald-800/60 dark:bg-emerald-950/40 dark:text-emerald-300 dark:hover:bg-emerald-950/60"
          >
            <PlayIcon className="h-3.5 w-3.5" />
            {t('conduct.startButton', { defaultValue: 'Start Meeting' })}
          </Link>
        )}
      </div>
    </article>
  );
}
