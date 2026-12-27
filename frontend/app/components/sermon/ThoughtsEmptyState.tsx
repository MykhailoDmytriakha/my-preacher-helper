'use client';

import { ArrowRightIcon } from '@heroicons/react/24/outline';
import React from 'react';

import { useTranslation } from '@locales/useTranslation';

/**
 * WHAT THE THOUGHTS BLOCK SAYS WHEN THE SERMON HAS NO THOUGHTS YET.
 *
 * An empty state describes the WORK, not the field: "no thoughts" on a sermon with four scratch notes is true about
 * the array and false about the sermon. So it says how many notes there are, how many have a place, and leads to them. It does not lay them out:
 * the notes live in the «Наброски» mode, and their cards here read as a second home for the same thing (owner,
 * 2026-12-26).
 */
interface ThoughtsEmptyStateProps {
  /** Every scratch note of the sermon, and how many of them already have a place in it (the board's «Разложено»). */
  scratchCount: number;
  placedCount: number;
  /** Switches the screen to the scratch room. Absent when there is nothing to sort. */
  onOpenScratch?: () => void;
}

const QUIET_LINK =
  'inline-flex items-center gap-1.5 text-sm text-blue-600 hover:underline dark:text-blue-400';

const ThoughtsEmptyState: React.FC<ThoughtsEmptyStateProps> = ({
  scratchCount,
  placedCount,
  onOpenScratch,
}) => {
  const { t } = useTranslation();

  if (scratchCount > 0) {
    return (
      <p data-testid="thoughts-empty-atoms" className="flex flex-wrap items-center gap-2 text-sm text-gray-600 dark:text-gray-400">
        <span>{t(placedCount > 0 ? 'sermon.materialEmpty.atomsPlaced' : 'sermon.materialEmpty.atomsBandNoNote')}</span>
        {/* The number lives in a badge, never inside the sentence: Russian would need a
            different case for 1, 2 and 22, and a phrase built by interpolation gets one
            of them wrong every time. */}
        <span className="rounded-full bg-violet-100 px-2 py-0.5 text-xs font-medium text-violet-700 dark:bg-violet-900/50 dark:text-violet-300">
          {placedCount > 0 && placedCount < scratchCount ? `${placedCount} / ${scratchCount}` : scratchCount}
        </span>
        {onOpenScratch && (
          <button type="button" onClick={onOpenScratch} className={QUIET_LINK} data-testid="thoughts-empty-sort">
            {t(placedCount < scratchCount ? 'sermon.materialEmpty.sortAtoms' : 'sermon.materialEmpty.openAtoms')}
            <ArrowRightIcon className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        )}
      </p>
    );
  }

  /** An ordinary new sermon: nothing anywhere yet. */
  return (
    <div
      data-testid="thoughts-empty-plain"
      className="rounded-lg border border-gray-200 bg-gray-50 p-5 dark:border-gray-700 dark:bg-gray-800/60"
    >
      <p className="font-semibold text-gray-900 dark:text-gray-100">{t('sermon.materialEmpty.plain')}</p>
      <p className="mt-1 text-sm text-gray-600 dark:text-gray-400">{t('sermon.materialEmpty.plainHint')}</p>
    </div>
  );
};

export default ThoughtsEmptyState;
