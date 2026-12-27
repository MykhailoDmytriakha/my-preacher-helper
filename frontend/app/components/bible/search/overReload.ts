import { BESIDE_FRAME } from '../beside/frame';

/**
 * THE SEARCH ON THE SCREEN OUTLIVES A RELOAD (the owner, 2026-12-26: «у меня был поиск, я страницу обновил, и поиск потерялся»): the line
 * with its answer, the found verses beside the text. They live in the page's memory; a copy goes to the tab's own storage, and each part
 * takes its copy back once, on the screen that comes up. What was closed is not brought back, nor is anything on a page opened anew: only
 * a reload is the same visit going on. A copy is its owner's — signed out meanwhile, or another account come, nothing of it is shown.
 * The Bible beside a page and the Bible's own page in the same tab are two Bibles, each with its own search.
 */
type Part = 'line' | 'window' | 'live' | 'found' | 'place' | 'last';

/** A copy not taken soon after the load belongs to a screen that did not come back: later it would open unasked. */
const TAKEN_WITHIN_MS = 30_000;

const keyOf = (part: Part) => `bible:search-now:${window.name === BESIDE_FRAME ? 'beside' : 'page'}:${part}`;
const taken = new Set<Part>();
let owner: () => string | undefined = () => undefined;

/** Whose the search is: asked as it is kept and as it is taken, when the account is known. */
export function bindSearchOwner(read: () => string | undefined): void {
  owner = read;
}

const forgetting = new Set<() => void>();
/** What holds a search in the page's memory lets it go as another account comes. Returns the way to stop. */
export function whenOwnerChanges(forget: () => void): () => void {
  forgetting.add(forget);
  return () => { forgetting.delete(forget); };
}
/** Another account has come to this page without a sign-out between: nothing of the one before is shown to it, or kept as its own. */
export function forgetSearches(): void {
  forgetting.forEach((forget) => forget());
}

/** The page the person reloads: the one around, for the Bible in its frame. */
function reloadedJustNow(): boolean {
  let page: Window = window;
  if (window.name === BESIDE_FRAME) {
    try {
      page = window.parent.location.origin === window.location.origin ? window.parent : window;
    } catch { /* A page of somebody else's: the frame speaks for itself. */ }
  }
  const [entry] = (page.performance.getEntriesByType?.('navigation') ?? []) as PerformanceNavigationTiming[];
  return entry?.type === 'reload' && page.performance.now() < TAKEN_WITHIN_MS;
}

export function keepOverReload(part: Part, value: object | null): void {
  if (typeof window === 'undefined') return;
  taken.add(part);
  try {
    if (value) window.sessionStorage.setItem(keyOf(part), JSON.stringify({ owner: owner() ?? null, value }));
    else window.sessionStorage.removeItem(keyOf(part));
  } catch {
    // Too long for the storage, or no storage: an older copy must not speak for this search.
    try { window.sessionStorage.removeItem(keyOf(part)); } catch { /* Nothing is kept. */ }
  }
}

/** What the page before the reload had; null once taken or written anew. */
export function heldOverReload<T>(part: Part): T | null {
  if (typeof window === 'undefined' || taken.has(part) || !reloadedJustNow()) return null;
  try {
    const kept = JSON.parse(window.sessionStorage.getItem(keyOf(part)) ?? 'null') as { owner: string | null; value: T } | null;
    return kept && kept.owner === (owner() ?? null) ? kept.value : null;
  } catch {
    return null;
  }
}

export function takeOverReload<T>(part: Part): T | null {
  const held = heldOverReload<T>(part);
  taken.add(part);
  return held;
}
