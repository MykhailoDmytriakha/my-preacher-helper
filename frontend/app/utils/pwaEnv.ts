/**
 * Detects whether the app is running as an installed PWA (standalone display mode)
 * or inside a regular browser tab.
 */
export function isStandalonePwa(): boolean {
  if (typeof window === 'undefined') return false;
  return (
    window.matchMedia?.('(display-mode: standalone)')?.matches ||
    Boolean((navigator as Navigator & { standalone?: boolean })?.standalone)
  );
}

/**
 * Detects whether the current device is an iPad.
 * Modern iPadOS (13+) reports userAgent as Macintosh with touch support (maxTouchPoints > 1),
 * while older iPads or mobile user-agent configurations include 'iPad'.
 */
export function isIPadDevice(
  userAgent = typeof navigator !== 'undefined' ? navigator.userAgent : '',
  maxTouchPoints = typeof navigator !== 'undefined' ? navigator.maxTouchPoints : 0
): boolean {
  if (!userAgent && maxTouchPoints <= 0) return false;
  const hasIPadUa = /iPad/i.test(userAgent);
  const isIPadOsDesktopUa = /Macintosh/i.test(userAgent) && maxTouchPoints > 1;
  return hasIPadUa || isIPadOsDesktopUa;
}

/**
 * Convenience check for iPad running in standalone PWA mode.
 * On iPadOS PWA, native pull-to-refresh is disabled by WebKit and there is no
 * browser reload button in the address bar.
 */
export function isIPadStandalonePwa(): boolean {
  if (typeof window === 'undefined' || typeof navigator === 'undefined') return false;
  return isIPadDevice() && isStandalonePwa();
}

/**
 * Whether the installed iPad app stands in a window of its own rather than on the whole screen. iPadOS 26 then draws the
 * window's three buttons over the page's top left corner and says nothing about it: the safe-area insets are 0 there and
 * `titlebar-area-*` is not known (measured in the simulator, iPadOS 26.1, 2026-12-29). What the page does know is that its window
 * is smaller than the screen; the screen's sides may be told in either order, whichever way the iPad is held.
 */
export function isIPadAppWindow(): boolean {
  if (!isIPadStandalonePwa()) return false;
  const { outerWidth, outerHeight, screen } = window;
  // Nothing measured yet (a page still opening): not a window.
  if (!outerWidth || !outerHeight || !screen?.width || !screen.height) return false;
  return Math.min(outerWidth, outerHeight) < Math.min(screen.width, screen.height)
    || Math.max(outerWidth, outerHeight) < Math.max(screen.width, screen.height);
}
