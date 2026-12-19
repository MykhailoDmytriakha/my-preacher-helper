import { isPageReloading, setPageReloading } from './pageReloading';

/** A hidden page draws no frames: the reload does not wait for one longer than this. */
const PAINT_WAIT_MS = 100;
/** The page still stands this long after the reload was asked for: it did not go, and the button can be pressed again. */
const STILL_HERE_MS = 12_000;

/**
 * Every reload the person asks for. THE SIGN COMES FIRST, THE RELOAD AFTER IT (the owner, 2026-12-18). Safari keeps the old page on the
 * screen, still, until the new one answers — seconds on an iPad — and an app from the home screen has no loading bar, so a press looked
 * unheard. The state goes on at once (`usePageReloading`), one frame is drawn with it, and only then does the browser start.
 */
export function reloadPage(): void {
  if (isPageReloading()) return;
  setPageReloading(true);
  let started = false;
  const start = () => {
    if (started) return;
    started = true;
    window.location.reload();
  };
  window.requestAnimationFrame(() => { setTimeout(start, 0); });
  setTimeout(start, PAINT_WAIT_MS);
  setTimeout(() => setPageReloading(false), STILL_HERE_MS);
}
