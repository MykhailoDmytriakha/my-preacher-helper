import { useSyncExternalStore } from 'react';

import { isPageReloading, pageStayedAfterReload, subscribePageReloading } from '@/utils/pageReloading';

const notOnServer = () => false;

/** True from the press on a reload button until the page is replaced, or until it turns out to have stayed. */
export function usePageReloading(): boolean {
  return useSyncExternalStore(subscribePageReloading, isPageReloading, notOnServer);
}

/** True once a reload was asked for and the page stayed: the button that asked must not hold its place any longer. */
export function usePageStayedAfterReload(): boolean {
  return useSyncExternalStore(subscribePageReloading, pageStayedAfterReload, notOnServer);
}
