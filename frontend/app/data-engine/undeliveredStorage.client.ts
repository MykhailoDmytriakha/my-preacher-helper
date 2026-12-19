'use client';

import { getConnectivityStatus, subscribeToConnectivity } from '@/utils/connectivity';

import type { JournalEntry } from './types';

interface PendingSource {
  getPending(): JournalEntry[];
  subscribePending(listener: () => void): () => void;
}

/** The server has answered these: the device no longer holds the only copy of the edit. */
const ANSWERED = new Set<JournalEntry['state']>(['acknowledged']);

/**
 * Chrome and Safari decide by themselves, without a word to the person. Firefox asks them, in the middle of their work and
 * about something they did not do, so there the request is not made.
 */
const asksThePerson = () => /\bFirefox\//.test(navigator.userAgent);

async function askToKeepStorage(): Promise<void> {
  const storage = navigator.storage as StorageManager | undefined;
  if (typeof storage?.persist !== 'function' || asksThePerson()) return;
  if (await storage.persisted?.()) return;
  await storage.persist();
}

/**
 * Work that waits for a connection leaves this device only from the open app, and until then the browser's storage holds its
 * only copy. Browsers clear the storage of a site when the disk is short or the site has not been visited, unless they have
 * promised to keep it. The promise is asked for once per page, at the first edit that cannot leave: by then there is something to lose.
 */
export function keepUndeliveredWork(engine: PendingSource): () => void {
  const stops: (() => void)[] = [];
  const stop = () => { for (const end of stops.splice(0)) end(); };
  const check = () => {
    // The connection first: reading the queue copies it, and this runs on every edit.
    if (getConnectivityStatus() || !engine.getPending().some(entry => !ANSWERED.has(entry.state))) return;
    stop();
    void askToKeepStorage().catch(() => undefined);
  };
  stops.push(engine.subscribePending(check), subscribeToConnectivity(check));
  return stop;
}
