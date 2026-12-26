'use client';

import { XMarkIcon } from '@heroicons/react/24/outline';

import { useTranslation } from '@locales/useTranslation';

import { askPage, insideBeside } from './frame';

/** The way out of the Bible beside a page, at the end of its line; nowhere else there is anything to close. */
export function BesideCloseButton({ className = '' }: { className?: string }) {
  const { t } = useTranslation();
  if (!insideBeside()) return null;
  return (
    <button
      type="button"
      onClick={() => askPage({ ask: 'close' })}
      aria-label={t('bible.beside.close')}
      className={`inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-xl text-gray-500 transition hover:bg-gray-100 hover:text-gray-900 focus-visible:outline focus-visible:outline-2 focus-visible:outline-indigo-500 dark:text-gray-400 dark:hover:bg-gray-800 dark:hover:text-white ${className}`}
    >
      <XMarkIcon className="h-5 w-5" aria-hidden="true" />
    </button>
  );
}
