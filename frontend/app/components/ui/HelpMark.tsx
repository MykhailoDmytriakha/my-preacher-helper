'use client';

import { QuestionMarkCircleIcon } from '@heroicons/react/24/outline';

import Tooltip from './Tooltip';

import type { ReactNode } from 'react';

/**
 * A «?» beside a label: what the thing is, for whoever asks — shown when it is pointed at, focused or
 * pressed, and pressed again or tapped away to close (`Tooltip`). The owner, 2026-11-26: an explanation
 * printed under a heading every time is noise; «на знак вопроса нажимаешь, и становится понятным».
 */
export function HelpMark({ label, text }: { label: string; text: ReactNode }) {
  return (
    <Tooltip content={text}>
      <button type="button" aria-label={label}
        className="-my-1 inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-gray-400 transition hover:text-gray-600 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 dark:text-gray-500 dark:hover:text-gray-300">
        <QuestionMarkCircleIcon className="h-[18px] w-[18px]" aria-hidden="true" />
      </button>
    </Tooltip>
  );
}
