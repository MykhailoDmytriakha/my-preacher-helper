import { useSyncExternalStore } from 'react';

import { isPageReloading, subscribePageReloading } from '@/utils/pageReloading';

const notOnServer = () => false;

/** True from the press on a reload button until the page is replaced, or until it turns out to have stayed. */
export function usePageReloading(): boolean {
  return useSyncExternalStore(subscribePageReloading, isPageReloading, notOnServer);
}
