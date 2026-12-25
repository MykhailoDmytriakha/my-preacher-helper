import { serverInReach, subscribeToReachableAgain } from '@/utils/reachableAgain';
import { isRunningBuildBehind } from '@/utils/runningBuild';

/**
 * HAS A NEWER BUILD BEEN PUBLISHED WHILE THIS TAB STAYS OPEN?
 *
 * The browser looks for a new service worker when a page is loaded, and otherwise only a day later, so
 * an app left open used to learn of a deploy about a day late. The tab now asks by itself (the owner,
 * 2026-12-24): each time the person comes back to the app or the connection returns, and every
 * `ASK_EVERY_MS` while the page is in sight. A changeover of the worker stays a reason to ask as well.
 *
 * It asks `/api/health` (`runningBuild.ts`) and deliberately does NOT call `registration.update()`: a new
 * worker deletes the old build's files from the device while this tab still runs on them.
 *
 * One state for the page, not one per button: the header mounts the button twice (phone and desktop
 * rows) and may mount it anew, and neither may double the requests or restart the five minutes.
 * A found newer build stays found until the reload, so the asking stops there.
 */
export const ASK_EVERY_MS = 5 * 60_000;
/** The wall clock is read this often: one long timer would sleep with a frozen page and fire late. */
const LOOK_EVERY_MS = 30_000;
/** At most two questions start within this: a wake that failed and its repeat, never a loop on a network that keeps breaking off. */
const PAIR_GAP_MS = 30_000;

const listeners = new Set<() => void>();
let newer = false;
let loadedAt: number | null = null;
/** When the last two questions started. */
let starts: number[] = [];
let stopWatching: (() => void) | null = null;

const stop = () => {
  stopWatching?.();
  stopWatching = null;
};

const ask = async () => {
  if (newer || !serverInReach()) return;
  const now = Date.now();
  if (starts.length === 2 && now - starts[0] < PAIR_GAP_MS) return;
  starts = [...starts, now].slice(-2);
  if (!await isRunningBuildBehind() || newer) return;
  newer = true;
  stop();
  [...listeners].forEach(listener => listener());
};

const askIfDue = () => {
  if (Date.now() - (starts.at(-1) ?? loadedAt ?? 0) >= ASK_EVERY_MS) void ask();
};

const watch = (): (() => void) => {
  // The page has just been loaded: the first scheduled question comes a full gap later.
  loadedAt ??= Date.now();
  const stopReturns = subscribeToReachableAgain(() => void ask());
  const timer = setInterval(askIfDue, LOOK_EVERY_MS);
  // A tablet may wake with one of these alone, the page having counted as visible all along.
  window.addEventListener('focus', askIfDue);
  window.addEventListener('pageshow', askIfDue);
  const workers = 'serviceWorker' in navigator ? navigator.serviceWorker : undefined;
  // The very first worker also claims the page; that is an install, not an update.
  const hadController = Boolean(workers?.controller);
  const onControllerChange = () => { if (hadController) void ask(); };
  workers?.addEventListener('controllerchange', onControllerChange);
  // The header was away (the sermon plan has none): what fell due meanwhile is asked now.
  askIfDue();
  return () => {
    stopReturns();
    clearInterval(timer);
    window.removeEventListener('focus', askIfDue);
    window.removeEventListener('pageshow', askIfDue);
    workers?.removeEventListener('controllerchange', onControllerChange);
  };
};

export const newerBuildReady = (): boolean => newer;

export function subscribeToNewerBuild(listener: () => void): () => void {
  listeners.add(listener);
  if (!newer) stopWatching ??= watch();
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0) stop();
  };
}

/** Test seam: a page just loaded. */
export const __resetNewerBuildForTests = () => {
  stop();
  listeners.clear();
  newer = false;
  loadedAt = null;
  starts = [];
};
