import { recordDiagnostic } from '@/utils/appDiagnostics';
import { isStandalonePwa } from '@/utils/pwaEnv';
import { noteStorageRequest, type AskedFor, type StorageAnswer } from '@/utils/storagePromise';

/**
 * Chrome and Safari decide by themselves, without a word to the person. Firefox asks them, in the middle of their work and
 * about something they did not do, so there the request is not made.
 */
const asksThePerson = () => /\bFirefox\//.test(navigator.userAgent);

async function answerOf(): Promise<StorageAnswer> {
  const storage = navigator.storage as StorageManager | undefined;
  if (typeof storage?.persist !== 'function') return 'unsupported';
  if (await storage.persisted?.()) return 'already';
  return (await storage.persist()) ? 'granted' : 'refused';
}

/** One request at a time: another reason met while the browser is thinking waits for the same answer. */
let asking = false;

async function ask(reason: AskedFor): Promise<void> {
  if (asking || asksThePerson()) return;
  asking = true;
  const answered = noteStorageRequest(reason);
  const answer = await answerOf().catch(() => 'failed' as const);
  asking = false;
  answered(answer);
  // The log keeps what was really asked; the rest is in the report (`storagePromise`).
  if (answer !== 'already' && answer !== 'unsupported') recordDiagnostic('storage-promise', { source: reason, result: answer });
}

/** Asks the browser to promise it will not clear this site's storage; for work whose only copy is on this device. */
export function askToKeepStorage(): void {
  void ask('work').catch(() => undefined);
}

/** The first moments of a launch belong to the screen. */
const AFTER_LAUNCH_MS = 2000;

/**
 * THE APP OPENED FROM ITS ICON ASKS ONCE A LAUNCH, until the promise is there. The device keeps more than unsent work: the pages
 * read offline and the second copy of the app's records (`localMirror.client.ts`), and Safari may clear all of it when the disk is
 * short. It promises to an installed app and refuses a tab (measured on iPadOS 26.1, 2026-12-27; the promise outlives a restart),
 * so a tab does not ask. Returns the way to take the request back.
 */
export function askAtLaunch(): () => void {
  if (!isStandalonePwa()) return () => undefined;
  const timer = setTimeout(() => { void ask('launch').catch(() => undefined); }, AFTER_LAUNCH_MS);
  return () => clearTimeout(timer);
}
