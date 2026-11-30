'use client';

import { useId, useSyncExternalStore } from 'react';

import { useAuth } from '@/providers/AuthProvider';
import { isDraftStorageRefusedFor, subscribeDraftStorage } from '@/utils/durableDraft';
import { useTranslation } from '@locales/useTranslation';

/**
 * ONE PLACE SAYS THAT UNSAVED TEXT HAS NO SAFETY NET (BUG-20260815-durable-draft-fails-silently-when-storage-refuses).
 *
 * Every editor keeps a copy of unsaved text on the device in case the page closes. When the browser
 * refuses that copy (private mode, no room left), the editors keep working and only this notice
 * speaks — once, for all of them, until a copy lands again — and only to the account whose text it is.
 */
export function DraftStorageNotice() {
  const { t } = useTranslation();
  const titleId = useId();
  // Only the signed-in account's own text — another account in this tab hears nothing of it.
  const owner = useAuth().user?.uid ?? null;
  const refused = useSyncExternalStore(subscribeDraftStorage, () => isDraftStorageRefusedFor(owner), () => false);
  if (!refused) return null;
  return (
    <section role="status" aria-labelledby={titleId} className="mb-3 rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-sm dark:border-amber-500/40 dark:bg-amber-500/10">
      <h2 id={titleId} className="font-medium text-amber-950 dark:text-amber-100">{t('draftStorage.title')}</h2>
      <p className="mt-0.5 text-amber-900/80 dark:text-amber-100/70">{t('draftStorage.body')}</p>
    </section>
  );
}
