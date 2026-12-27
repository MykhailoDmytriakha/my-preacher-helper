import { useSyncExternalStore } from 'react';

import { isIPadStandalonePwa } from '@utils/pwaEnv';

/** It does not change while the page lives. */
const subscribe = () => () => {};
const notOnServer = () => false;

/** The app opened from an iPad's home screen, where the header always carries a reload button. */
export function useIPadStandalonePwa(): boolean {
  return useSyncExternalStore(subscribe, isIPadStandalonePwa, notOnServer);
}
