import { useSyncExternalStore } from 'react';

import PAGE_WIDTH_STEPS from './pageWidthSteps.json';

/**
 * HOW WIDE THE PAGE IS — the window, less what stands beside the page (`components/bible/beside`).
 *
 * The page keeps scrolling the window and is never moved to another place in the tree: its text, its forms and its
 * scroll stay. What changes is the answer to "how wide am I": in CSS through `data-page-under` on the root, which every
 * `min-width` rule asks (`scripts/postcss-page-width.cjs`); in code through `pageMatches` / `watchPageMedia` instead of
 * `window.matchMedia`, and `pageInsetsFor` where something is placed by hand between the sides of the window.
 */
export type PageInsets = { left: number; right: number };

const NOTHING_BESIDE: PageInsets = { left: 0, right: 0 };
/** On the root: the width steps the page is narrower than (`scripts/postcss-page-width.cjs`). */
const UNDER = 'data-page-under';
let insets = NOTHING_BESIDE;
/** Who lays itself out by the insets (`globals.css`, «THE BIBLE BESIDE A PAGE»). */
const USES_INSETS = '#app-shell > [data-page-gesture], [data-whole-window], .fixed';
/**
 * Those told the insets themselves while the divider is held, and how; a window that opens meanwhile is told with the next
 * step. The names say no `left`: `[style*="left"]` in `globals.css` is how a thing placed by hand is known.
 */
const told = new Map<HTMLElement, Animation | null>();
const listeners = new Set<() => void>();

const rem = () => parseFloat(window.getComputedStyle(document.documentElement).fontSize) || 16;
const inPixels = (amount: string, unit: string) => Number(amount) * (unit === 'rem' ? rem() : 1);

/** The width steps the page is narrower than, as `data-page-under` names them. */
export function stepsAbove(width: number): string[] {
  return PAGE_WIDTH_STEPS.filter((step) => inPixels(step.replace(/[a-z]+$/, ''), step.replace(/^[\d.]+/, '')) > width);
}

/**
 * A number told by an animation that stands still, not in the element's own `style`. Where a rule asks about that attribute and
 * reaches below it (`[style*="…"] *` — content blockers put such into every page), a change of it on the element that holds
 * the page styles the whole page anew: in the owner's Chrome any such change cost 97 ms, the animation 2 (2026-12-27).
 */
function tellUsers({ left, right }: PageInsets): void {
  const numbers = { '--page-start-held': `${left}px`, '--page-end-held': `${right}px` };
  const animates = typeof CSS !== 'undefined' && 'registerProperty' in CSS;
  document.querySelectorAll<HTMLElement>(USES_INSETS).forEach((user) => {
    const still = told.get(user);
    if (still) (still.effect as KeyframeEffect).setKeyframes([numbers, numbers]);
    else if (animates && typeof user.animate === 'function') {
      const animation = user.animate([numbers, numbers], { duration: 1, fill: 'both' });
      animation.pause();
      told.set(user, animation);
    } else {
      Object.entries(numbers).forEach(([name, value]) => user.style.setProperty(name, value));
      told.set(user, null);
    }
  });
}

function letUsersGo(): void {
  told.forEach((animation, user) => {
    animation?.cancel();
    user.style.removeProperty('--page-start-held');
    user.style.removeProperty('--page-end-held');
  });
  told.clear();
}

/**
 * Says what stands beside the page, in pixels from each side of the window. Call again when the window changes.
 *
 * `held` — the divider is under the hand and the next number comes with the next frame. The root's variables are inherited
 * by every element, and a change of them styles the whole page anew (a sermon: 58 ms in Chrome, 78 in WebKit); so meanwhile
 * only those who use them are told, and the root learns the last number when the hand lets go.
 */
export function setPageInsets(next: PageInsets, { held = false }: { held?: boolean } = {}): void {
  const root = document.documentElement;
  const beside = next.left > 0 || next.right > 0;
  const changed = next.left !== insets.left || next.right !== insets.right;
  insets = beside ? { left: next.left, right: next.right } : NOTHING_BESIDE;
  if (beside) {
    // Read before anything is written: a rem asked for after it would lay the old page out once more.
    const under = stepsAbove(pageWidth()).join(' ');
    if (held && root.hasAttribute(UNDER)) tellUsers(next);
    else {
      root.style.setProperty('--page-left', `${next.left}px`);
      root.style.setProperty('--page-right', `${next.right}px`);
      letUsersGo();
    }
    if (root.getAttribute(UNDER) !== under) root.setAttribute(UNDER, under);
  } else {
    letUsersGo();
    root.style.removeProperty('--page-left');
    root.style.removeProperty('--page-right');
    root.removeAttribute(UNDER);
  }
  if (changed) listeners.forEach((listener) => listener());
}

/** The query as the window must answer it for the page: each width grows by what stands beside. */
export function pageQuery(query: string): string {
  const taken = insets.left + insets.right;
  if (!taken) return query;
  return query.replace(/((?:min|max)-width:\s*)([\d.]+)(px|rem)/g, (_, name: string, amount: string, unit: string) => `${name}${inPixels(amount, unit) + taken}px`);
}

/** The page's width in pixels, as a width query counts it. */
export const pageWidth = (): number => window.innerWidth - insets.left - insets.right;

/** `window.matchMedia(query).matches` for the page. */
export const pageMatches = (query: string): boolean => typeof window.matchMedia === 'function' && window.matchMedia(pageQuery(query)).matches;

/** Tells when the page's answer to a query changes: the window, or what stands beside the page. Returns the way to stop. */
export function watchPageMedia(query: string, onChange: (matches: boolean) => void): () => void {
  if (typeof window.matchMedia !== 'function') return () => undefined;
  let media = window.matchMedia(pageQuery(query));
  let last = media.matches;
  const tell = (matches: boolean) => {
    if (matches === last) return;
    last = matches;
    onChange(matches);
  };
  const listener = (event: MediaQueryListEvent) => tell(event.matches);
  const listen = () => {
    if (typeof media.addEventListener === 'function') media.addEventListener('change', listener);
    else media.addListener?.(listener);
  };
  const leave = () => {
    if (typeof media.removeEventListener === 'function') media.removeEventListener('change', listener);
    else media.removeListener?.(listener);
  };
  const moved = () => {
    leave();
    media = window.matchMedia(pageQuery(query));
    listen();
    tell(media.matches);
  };
  listen();
  listeners.add(moved);
  return () => {
    listeners.delete(moved);
    leave();
  };
}

const besideNow = () => insets !== NOTHING_BESIDE;
const listen = (listener: () => void) => {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
};

/** Whether something stands beside the page now. It answers before the next paint: the page is never drawn once with the old answer. */
export const usePageShared = (): boolean => useSyncExternalStore(listen, besideNow, () => false);

/** What stands beside the page, for an element placed by hand in it; the app's bar has the whole window. */
export const pageInsetsFor = (element?: Element | null): PageInsets => (element?.closest('[data-whole-window]') ? NOTHING_BESIDE : insets);
