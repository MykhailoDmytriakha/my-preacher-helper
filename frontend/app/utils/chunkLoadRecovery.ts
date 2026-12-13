import { hasUnwrittenLocalWork, isStorageSilent, storageCallsInFlight } from '@/utils/deviceStorage';
import { draftBackupBlocksReload } from '@/utils/durableDraft';

/**
 * THE CODE OF A PAGE COULD NOT BE LOADED — what to do about it.
 *
 * A page's code arrives in files («chunks»). After a new version is released, or when the network drops, such a file
 * can fail to load and the person saw the framework's «Application error». The bundler keeps the failed request, so
 * the boundary's own «try again» (`reset`) draws the same failure again until the document is loaded anew. A fresh
 * load is the cure, and it is the same reload the person can always make by hand.
 *
 * ONE automatic reload, never a loop: it is allowed once per minute for the whole tab session, only while there is
 * a network, and only when no word can be lost by it. A failed page has already left the screen, so its fields prove
 * nothing; the words that matter are those the app still holds only in this page's memory, or is just writing to the
 * device (`hasUnwrittenLocalWork`, `storageCallsInFlight`, a silent store). Whatever is stored survives a reload by the
 * same rule as the header's reload button and the iPad's pull gesture: `pagehide` keeps the emergency reserves, an
 * autosave field is already in the engine's checkpoint. Anything else leaves the calm error screen, which then says the
 * words are still being kept, and whose «try again» reloads on the person's own press.
 */
/** The time the failed page's editors need to hand their last words to the device before anyone asks. */
export const CHUNK_RELOAD_SETTLE_MS = 1_000;

export const CHUNK_RELOAD_KEY = 'mph:chunk-reload-at';
export const CHUNK_RELOAD_WINDOW_MS = 60_000;

// webpack: «Loading chunk 63 failed.» / name ChunkLoadError / «Loading CSS chunk»; Chrome: «Failed to fetch dynamically
// imported module»; Safari: «Importing a module script failed»; Firefox: «error loading dynamically imported module».
const CHUNK_FAILURE = /ChunkLoadError|Loading (?:CSS )?chunk \S+ failed|Failed to fetch dynamically imported module|error loading dynamically imported module|Importing a module script failed/i;

export function isChunkLoadFailure(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const { name, message } = error as { name?: unknown; message?: unknown };
  return CHUNK_FAILURE.test(`${typeof name === 'string' ? name : ''} ${typeof message === 'string' ? message : ''}`);
}

// react-textarea-autosize keeps a measuring copy directly under body after the editor unmounts.
// Match only that probe. Neither its value (usually "x") nor aria-hidden alone rules out an author's draft.
function isAutosizeProbe(field: HTMLElement): boolean {
  return field.tagName === 'TEXTAREA' && field.parentElement === field.ownerDocument.body &&
    !field.id && !field.hasAttribute('name') && field.tabIndex === -1 && field.getAttribute('aria-hidden') === 'true' &&
    field.style.position === 'absolute' && field.style.height === '0px' && field.style.visibility === 'hidden' &&
    field.style.zIndex === '-1000' && field.style.getPropertyPriority('z-index') === 'important';
}

/** A field with words in it: a reload would drop what is not on the device yet, so the screen is left to the person. */
export function screenHoldsWords(doc: Document): boolean {
  const fields = doc.querySelectorAll<HTMLInputElement | HTMLTextAreaElement | HTMLElement>(
    'textarea, input:not([type=checkbox]):not([type=radio]):not([type=button]):not([type=submit]):not([type=hidden]), [contenteditable=""], [contenteditable="true"]');
  return [...fields].some(field => {
    if (isAutosizeProbe(field) || ('readOnly' in field && field.readOnly)) return false;
    return 'value' in field ? String(field.value).trim() !== '' : (field.textContent ?? '').trim() !== '';
  });
}

export interface ChunkRecoveryEnvironment {
  online: boolean;
  now: number;
  storage: Pick<Storage, 'getItem' | 'setItem'> | null;
  /** A field still on the screen (the chrome around the failed page) holds words. */
  holdsWords: boolean;
  /** Words are still on their way to the device, or held only in memory. */
  wordsInFlight: boolean;
  backupRefused?: boolean;
  reload: () => void;
}

export type ChunkRecoveryOutcome = 'reloaded' | 'not-a-chunk-failure' | 'offline' | 'words-kept' | 'tried-recently' | 'unrecorded' | 'backup-refused';

// Both automatic recovery and a manual Retry replace the whole document.
function protectsWords(env: ChunkRecoveryEnvironment) {
  if (env.holdsWords || env.wordsInFlight) return 'words-kept';
  if (env.backupRefused) return 'backup-refused';
}

export function reloadBlockedByWords(outcome: ChunkRecoveryOutcome): boolean {
  return outcome === 'words-kept' || outcome === 'backup-refused';
}

export function reloadOnceForChunkFailure(error: unknown, env: ChunkRecoveryEnvironment): ChunkRecoveryOutcome {
  if (!isChunkLoadFailure(error)) return 'not-a-chunk-failure';
  if (!env.online) return 'offline';
  const blocked = protectsWords(env);
  if (blocked) return blocked;
  if (!env.storage) return 'unrecorded';
  try {
    const previous = Number(env.storage.getItem(CHUNK_RELOAD_KEY));
    if (Number.isFinite(previous) && previous > 0 && env.now - previous < CHUNK_RELOAD_WINDOW_MS && env.now >= previous) return 'tried-recently';
    env.storage.setItem(CHUNK_RELOAD_KEY, String(env.now));
  } catch {
    // Without a record of the attempt a loop could not be told from a first try.
    return 'unrecorded';
  }
  env.reload();
  return 'reloaded';
}

export function chunkRecoveryEnvironment(reload: () => void): ChunkRecoveryEnvironment {
  let storage: Storage | null = null;
  try { storage = window.sessionStorage; } catch { storage = null; }
  return {
    online: navigator.onLine, now: Date.now(), storage, holdsWords: screenHoldsWords(document), reload,
    backupRefused: draftBackupBlocksReload(),
    wordsInFlight: hasUnwrittenLocalWork() || storageCallsInFlight() > 0 || isStorageSilent(),
  };
}

/** Retry can override a recent attempt, but never replace the only in-memory copy of a retired editor. */
export function retryChunkLoad(reload: () => void, stillWriting: () => void): void {
  const env = chunkRecoveryEnvironment(reload);
  if (protectsWords(env)) {
    stillWriting();
    return;
  }
  // If Retry beats the timer, the next failure must still know this tab has already tried.
  // An explicit press remains available even when storage is disabled (automatic attempts are then off).
  try { env.storage?.setItem(CHUNK_RELOAD_KEY, String(env.now)); } catch { /* Retry was requested explicitly. */ }
  reload();
}

/**
 * Ask after the editors of the failed page had a moment to hand their words over, not at the instant of the crash.
 * Returns the way to cancel (the boundary leaving the screen).
 */
export function reloadOnceWhenWordsAreSafe(error: unknown, reload: () => void, outcome: (result: ChunkRecoveryOutcome) => void): () => void {
  if (!isChunkLoadFailure(error)) return () => undefined;
  const timer = setTimeout(() => outcome(reloadOnceForChunkFailure(error, chunkRecoveryEnvironment(reload))), CHUNK_RELOAD_SETTLE_MS);
  return () => clearTimeout(timer);
}
