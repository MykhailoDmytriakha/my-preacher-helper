'use client';

import { formatClock } from '@/utils/meetingClock';
import { NEUTRAL_CAPTION } from '@/utils/themeColors';
import { useTranslation } from '@locales/useTranslation';

/** How long the whole meeting has been going — the same on the block and on the overview; red past the planned time. */
export default function MeetingTime({ elapsed, plannedMin }: { elapsed: number; plannedMin: number | null }) {
  const { t } = useTranslation();
  const over = plannedMin !== null && elapsed > plannedMin * 60;
  return (
    <div className="min-w-0 px-2">
      <p className={`text-xs ${NEUTRAL_CAPTION}`}>{t('conduct.block.wholeMeeting', { defaultValue: 'Whole meeting' })}</p>
      <span
        data-testid="meeting-clock"
        className={`font-mono text-3xl font-bold tabular-nums transition-colors ${over ? 'text-red-600 dark:text-red-400' : 'text-gray-800 dark:text-gray-200'}`}
      >
        {formatClock(elapsed)}
      </span>
      <p className={`text-xs ${NEUTRAL_CAPTION}`}>
        {plannedMin !== null
          ? t('conduct.block.ofPlanned', { defaultValue: 'of {{minutes}} min', minutes: plannedMin })
          : t('conduct.block.elapsed', { defaultValue: 'Elapsed' })}
      </p>
    </div>
  );
}
