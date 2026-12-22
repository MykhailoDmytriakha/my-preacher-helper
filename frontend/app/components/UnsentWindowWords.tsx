'use client';

import { useEffect, useState } from 'react';
import { toast } from 'sonner';

import { useDataEngine } from '@/data-engine/react.client';
import { BOX_IN_CARD } from '@/utils/phoneWidth';
import { useTranslation } from '@locales/useTranslation';

import type { ResourceRef } from '@/data-engine/types';

/**
 * WORDS A WINDOW HELD WHEN ITS RECORD WENT. A window (a thought, a date, a title) keeps what was typed on the device while it is open.
 * When the record is deleted on another device the page stops drawing the window, and the words would stay on the device with nothing
 * to show them. A page that says «not found» shows them here, to copy; nothing is sent and nothing is deleted.
 */
export function UnsentWindowWords({ resource }: { resource: ResourceRef }) {
  const { t } = useTranslation();
  const { browser, owner } = useDataEngine({ optional: true });
  const [stages, setStages] = useState<{ scopeId: string; words: string[] }[]>([]);
  const { collection, id } = resource;
  useEffect(() => {
    let active = true;
    // The words of one record and one account are never shown under another: they go the moment either changes, and a read that fails shows none.
    setStages([]);
    void browser?.engine.listUnsentFormWords({ collection, id }).then(found => { if (active) setStages(found); }).catch(() => { if (active) setStages([]); });
    return () => { active = false; };
  }, [browser, owner, collection, id]);
  if (!stages.length) return null;
  const copy = (text: string) => { void navigator.clipboard?.writeText(text).then(() => toast.success(t('dataSync.unsentWindowWordsCopied')), () => toast.error(t('dataSync.unsentWindowWordsCopyFailed'))); };
  return <section role="status" className="rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-amber-950 dark:border-amber-800/70 dark:bg-amber-950/40 dark:text-amber-50">
    <p className="text-sm">{t('dataSync.unsentWindowWords')}</p>
    {stages.map(({ scopeId, words }) => <div key={scopeId} className="mt-2">
      <div className={`max-h-48 overflow-y-auto whitespace-pre-wrap rounded-lg bg-white/70 py-3 ${BOX_IN_CARD[3]} text-sm text-gray-900 dark:bg-gray-900/60 dark:text-gray-100`}>{words.join('\n\n')}</div>
      <button type="button" onClick={() => copy(words.join('\n\n'))} className="mt-2 inline-flex min-h-10 items-center rounded-full bg-amber-900 px-4 text-sm font-semibold text-white hover:bg-amber-950 dark:bg-amber-200 dark:text-amber-950">{t('dataSync.unsentWindowWordsCopy')}</button>
    </div>)}
  </section>;
}
