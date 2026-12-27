import { stepStateOnly } from './historyStep';

/**
 * ANOTHER VIEW OF THE PAGE ON SCREEN — a mode of a sermon, the plan opened for reading or for preaching — is an address that differs only
 * in its query, and everything it shows is already here. Through `router.push` / `router.replace` the press waited for the server's answer
 * and for the whole route drawn anew (0.9 s on production, BUG-20261227-sermon-mode-press-answers-late), and without a network it did not
 * come at once either. Told to the browser's history, the App Router reads the new address by itself, `useSearchParams` included.
 * Another page is still the router's.
 */
export function openPageView(url: string): void {
  // Pressed twice before the view is drawn: one step of history, as the router itself does.
  if (new URL(url, window.location.href).href === window.location.href) return;
  window.history.pushState(null, '', url);
}

/** The same without a step of history: Back does not come to the view left. */
export function replacePageView(url: string): void {
  window.history.replaceState(stepStateOnly(), '', url);
}
