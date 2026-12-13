import { act, waitFor } from '@testing-library/react';
import { createStore } from 'idb-keyval';

import { settleEngine } from './documentEngineHarness';

import type { membershipEngineHarness } from './membershipEngineHarness';
import type { Sermon, SermonOutline } from '@/models/models';

/** Keep the mocked disk busy until the page has been left, then optionally refuse one specific plan checkpoint. */
export async function holdPlanWrites(disk: ReturnType<typeof membershipEngineHarness>['disk'],
  whileWaiting: () => Promise<void>, refuse: (outline: SermonOutline) => boolean) {
  let refused = false;
  disk.holdCommit = true;
  try {
    void createStore('test', 'test')('readonly', () => undefined);
    await waitFor(() => expect(disk.finishCommit).toBeDefined());
    await whileWaiting();
    disk.writeFailureFor = (key, value) => {
      if (refused || !Array.isArray(key) || key[0] !== 'checkpoint') return false;
      const outline = (value as { checkpoint?: { draft?: Sermon } })?.checkpoint?.draft?.outline;
      if (!outline || !refuse(outline)) return false;
      refused = true;
      return true;
    };
  } finally {
    await act(async () => { disk.holdCommit = false; disk.finishCommit?.(); await settleEngine(); });
  }
  return () => refused;
}
