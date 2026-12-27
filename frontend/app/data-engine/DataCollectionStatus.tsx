'use client';

import { useMemo } from 'react';

import { STATUS_SETTLE_MS, useLasting } from '@/hooks/useLasting';
import { useOnlineStatus } from '@/hooks/useOnlineStatus';
import { useServerUnavailableNotice } from '@/hooks/useServerUnavailableNotice';
import { useTranslation } from '@locales/useTranslation';

import type { CollectionState } from './collections';

/** The engine asks again by itself, waiting two minutes at most; what it could not check for that long it has not solved. */
export const RECHECK_TROUBLE_MS = 120_000;

/**
 * The rechecks fail one after another, and the list itself remembers since when (`failingSince`): a person who goes from
 * screen to screen, or whose connection blinks, does not start the count again. A screen just opened, or just back on the
 * network, gives the check that starts now its moment to answer.
 */
function useUncheckedTooLong(state: CollectionState | null | undefined, sayable: boolean): boolean {
  const since = state?.failingSince;
  const active = sayable && Boolean(state?.complete) && since !== undefined;
  const wait = useMemo(() => active ? Math.max(since + RECHECK_TROUBLE_MS - Date.now(), STATUS_SETTLE_MS) : RECHECK_TROUBLE_MS, [active, since]);
  return useLasting(active, false, wait);
}

/**
 * The collection's local overlay never implies server confirmation or completeness. "May be
 * incomplete" is said once it lasts: every scheduled re-read of a list passes through incomplete
 * for a moment, and a notice that comes and goes with it moves the whole list under the reader.
 * A list known whole keeps its totals when a recheck fails (`listReadState`), so a failure that lasts is said here: without it
 * a person whose reads are refused would trust an old list for ever (BUG-20261223-failed-recheck-hides-known-totals).
 */
export function DataCollectionStatus({ state, coveredRequests }: { state: CollectionState | null | undefined; coveredRequests?: ReadonlySet<string> }) {
  const { t } = useTranslation();
  // Delivery that is merely on its way finishes by itself (see `isSyncTrouble`); only work
  // that needs the person is said.
  const attention = state?.documents?.some(document => document.pending && document.needsAttention
    && (!document.attentionRequestIds?.length || document.attentionRequestIds.some(id => !coveredRequests?.has(id)))) ?? false;
  // While the server says it cannot give data, the app-wide line says what the list is: the copy on
  // this device; "connect to check" told a connected person the wrong thing (BUG-20261019-outage-said-as-two-check-lines).
  const serverNoticeShown = useServerUnavailableNotice();
  const incomplete = useLasting(!state?.complete) && !serverNoticeShown;
  const online = useOnlineStatus();
  const unchecked = useUncheckedTooLong(state, online && !serverNoticeShown);
  if (!attention && !incomplete && !unchecked) return null;
  return <div role="status" className="mb-3 rounded-lg border border-amber-200 p-3 text-sm dark:border-amber-700">
    {attention && <p>{t('dataSync.collectionAttention')}</p>}
    {incomplete && <p>{t('dataSync.collectionIncomplete')}</p>}
    {unchecked && <p>{t('dataSync.readFailed')}</p>}
  </div>;
}
