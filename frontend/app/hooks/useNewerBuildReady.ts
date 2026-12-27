import { useSyncExternalStore } from 'react';

import { newerBuildReady, subscribeToNewerBuild } from '@/utils/newerBuild';

const notOnServer = () => false;

/** Whether a newer build of the app was found while this tab stays open. */
export function useNewerBuildReady(): boolean {
  return useSyncExternalStore(subscribeToNewerBuild, newerBuildReady, notOnServer);
}
