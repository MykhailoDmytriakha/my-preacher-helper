'use client';

import { useTranslation } from '@locales/useTranslation';

import type { usePublishedShellHeader } from './shellHeader';

/** A phone's row: the app's own, or a page's header (`shellHeader.tsx`) open or folded while reading. */
export type PhoneRow = 'own' | 'open' | 'folded';
export const PHONE_ROW_PADDING: Record<PhoneRow, string> = { own: 'py-3', open: 'py-1', folded: 'py-0' };

/** A page's header in the phone row; folded, only its place, which opens it again. `buttons` stand on its right: the place keeps to the centre. */
export function PublishedRow({ header, folded, onExpand, buttons = 1 }: { header: NonNullable<ReturnType<typeof usePublishedShellHeader>>; folded: boolean; onExpand: () => void; buttons?: 1 | 2 }) {
  const { t } = useTranslation();
  return (
    <div className="min-w-0 flex-1">
      {folded ? (
        <button type="button" onClick={onExpand} aria-label={t('bible.expandHeader')}
          className={`block h-9 w-full truncate text-center text-sm font-semibold text-gray-900 dark:text-gray-100 ${buttons === 2 ? 'pl-20' : 'pl-10'}`}>
          {header.compact}
        </button>
      ) : header.content}
    </div>
  );
}
