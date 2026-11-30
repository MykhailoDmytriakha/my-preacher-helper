'use client';

import { ChevronLeftIcon, ChevronRightIcon, ChevronUpIcon, MagnifyingGlassIcon, XMarkIcon } from '@heroicons/react/24/outline';

import { useTranslation } from '@locales/useTranslation';

const STEP = 'inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-xl text-gray-700 transition hover:bg-gray-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 disabled:text-gray-300 disabled:hover:bg-transparent dark:text-gray-100 dark:hover:bg-gray-800 dark:disabled:text-gray-600';

/**
 * THE FOUND VERSES ON A NARROW SCREEN (the owner's choice on the canvas «Отзыв 29.11 — поиск на Fold», 2026-11-29: «Полоса
 * ‹ ›»): where no column fits beside the text, a bar over the reader's tools keeps the search — ‹ and › step to the found
 * verse before and after the one read, the middle names the search and «N из M» and opens the whole list as a sheet, ✕
 * closes the search. The rules of the steps are `foundSteps`; this draws them.
 */
export function FoundBar({ line, at, count, prevDisabled, nextDisabled, onPrev, onNext, onList, onClose }: {
  line: string;
  /** The found verse the reading stands at, from 1; null — none in this book. */
  at: number | null;
  count: number;
  prevDisabled: boolean; nextDisabled: boolean;
  onPrev: () => void; onNext: () => void; onList: () => void; onClose: () => void;
}) {
  const { t } = useTranslation();
  return (
    <div
      role="toolbar"
      aria-label={`«${line}»`}
      data-found-bar=""
      className="page-gesture-follow fixed inset-x-3 bottom-[calc(5.75rem+env(safe-area-inset-bottom))] z-40 mx-auto flex h-12 max-w-md items-center rounded-2xl border border-amber-400/70 bg-white px-1 shadow-xl dark:border-amber-500/40 dark:bg-gray-900"
    >
      <button type="button" onClick={onPrev} disabled={prevDisabled} aria-label={t('bible.found.previous')} title={t('bible.found.previous')} className={STEP}>
        <ChevronLeftIcon className="h-5 w-5" aria-hidden="true" />
      </button>
      <button
        type="button"
        onClick={onList}
        title={t('bible.found.list')}
        className="flex h-11 min-w-0 flex-1 items-center gap-1.5 rounded-xl px-2 text-[13px] font-semibold text-gray-700 transition hover:bg-gray-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 dark:text-gray-200 dark:hover:bg-gray-800"
      >
        <MagnifyingGlassIcon className="h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" aria-hidden="true" />
        <span className="min-w-0 truncate">«{line}»</span>
        <span className="shrink-0 whitespace-nowrap tabular-nums text-gray-500 dark:text-gray-400">{t('bible.found.position', { at: at ?? '–', count })}</span>
        <span className="flex-1" />
        <ChevronUpIcon className="h-4 w-4 shrink-0 text-gray-400 dark:text-gray-500" aria-hidden="true" />
      </button>
      <button type="button" onClick={onNext} disabled={nextDisabled} aria-label={t('bible.found.next')} title={t('bible.found.next')} className={STEP}>
        <ChevronRightIcon className="h-5 w-5" aria-hidden="true" />
      </button>
      <span aria-hidden="true" className="mx-0.5 h-7 w-px bg-gray-200 dark:bg-gray-700" />
      <button
        type="button"
        onClick={onClose}
        aria-label={t('bible.found.close')}
        title={t('bible.found.close')}
        className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-xl text-gray-500 transition hover:bg-gray-100 hover:text-gray-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 dark:text-gray-400 dark:hover:bg-gray-800 dark:hover:text-gray-100"
      >
        <XMarkIcon className="h-5 w-5" aria-hidden="true" />
      </button>
    </div>
  );
}
