import { useSyncExternalStore } from 'react';

import { isGuestVisit, subscribeGuestVisit } from '@/utils/guestVisit';

/** Whether the page is read without an account (`utils/guestVisit.ts`). */
export function useGuestVisit(): boolean {
  return useSyncExternalStore(subscribeGuestVisit, isGuestVisit, () => false);
}
