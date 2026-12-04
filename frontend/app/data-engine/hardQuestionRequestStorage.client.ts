'use client';

import { equalValues } from './fieldValues';
import { commitRowKey, isolateHardQuestionEvidence } from './retention.client';
import { readDraftActionTimes, storeDraftActionTimes } from './storedActionTimes';

import type { CommitRequest } from './commits';
import type { StorageTransaction } from './storage.client';

function movable(request: CommitRequest): boolean {
  return request.state === 'queued' && request.command === null && request.sequence === 0
    && Array.isArray(request.unfinalized) && !request.unfinalized.length
    && isolateHardQuestionEvidence(request) !== request;
}

/** An older executor can already own the immutable command once preparation has committed. */
export async function isolateLegacyHardQuestionRequests(
  transaction: StorageTransaction, owner: string, requests: readonly CommitRequest[],
): Promise<boolean> {
  const eligible = requests.filter(request => request.owner === owner && movable(request));
  if (!eligible.length) return false;
  await transaction<void>('readwrite', (store, read, done) => {
    let remaining = eligible.length;
    const finish = () => { if (!--remaining) done(undefined); };
    for (const previous of eligible) {
      const source = commitRowKey(previous);
      read(store.get(source), (raw: CommitRequest | undefined) => {
        const current = readDraftActionTimes(raw, 'commit');
        if (!current || current.id !== previous.id || current.revision !== previous.revision
          || !equalValues(commitRowKey(current), source) || !movable(current)) { finish(); return; }
        const identity = ['identity', owner, current.id];
        read(store.get(identity), key => {
          if (!equalValues(key, source)) { finish(); return; }
          const isolated = { ...isolateHardQuestionEvidence(current), revision: current.revision + 1 };
          const destination = commitRowKey(isolated);
          read(store.get(destination), occupied => {
            if (!occupied) {
              // References use the operation ID and keep pointing at this exact capture.
              store.put(storeDraftActionTimes(isolated, 'commit'), destination);
              store.put(destination, identity);
              store.delete(source);
            }
            finish();
          });
        });
      });
    }
  });
  // Even a skipped copy may have been prepared since the first read.
  return true;
}
