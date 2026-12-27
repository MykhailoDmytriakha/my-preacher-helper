/**
 * A FINGER IN THE BIBLE BESIDE A PAGE MOVES THE BIBLE, NEVER THE PAGE. Safari gives a finger's move to the nearest thing that can scroll, and
 * past the frame's own window that is the page around it: a sheet of the Bible pulled down by its bar, a head, an empty place took the
 * sermon beside it along (the owner's iPad, 2026-12-26). `overscroll-behavior` holds only what scrolls. So the first move of a finger that
 * nothing in the frame can take is taken here, and goes nowhere.
 */

/**
 * Whether something under the finger, up to the frame's window, can scroll by this move. `dy` > 0 — the finger goes down. The first move is a
 * pixel or two: where it does not say yet which way the finger goes, a strip scrolled sideways may be what it is after.
 */
export function takesMove(from: Element, dx: number, dy: number): boolean {
  const upright = Math.abs(dy) >= Math.abs(dx);
  const unclear = Math.min(Math.abs(dx), Math.abs(dy)) * 2 >= Math.max(Math.abs(dx), Math.abs(dy));
  return takesWay(from, dx, dy, upright) || unclear && takesWay(from, dx, dy, !upright);
}

function takesWay(from: Element, dx: number, dy: number, upright: boolean): boolean {
  const by = upright ? dy : dx;
  const root = document.documentElement;
  for (let pane: Element | null = from; pane; pane = pane.parentElement) {
    const style = window.getComputedStyle(pane);
    const whole = pane === root;
    const scrolls = whole || pane !== document.body && /auto|scroll/.test(upright ? style.overflowY : style.overflowX);
    if (scrolls && !(whole && style.overflow === 'hidden')) {
      const at = whole ? (upright ? window.scrollY : window.scrollX) : upright ? pane.scrollTop : pane.scrollLeft;
      const room = whole
        ? (upright ? root.scrollHeight - window.innerHeight : root.scrollWidth - window.innerWidth)
        : upright ? pane.scrollHeight - pane.clientHeight : pane.scrollWidth - pane.clientWidth;
      if (by > 0 ? at > 0 : at < room - 1) return true;
    }
    if (style.position === 'fixed') return false;
  }
  return false;
}

/** Once in the frame's life. */
export function keepTouchInFrame(): void {
  let start: { x: number; y: number; on: Element } | null = null;
  let stays = false;
  document.addEventListener('touchstart', (event) => {
    const [finger] = event.touches;
    stays = false;
    start = event.touches.length === 1 && event.target instanceof Element ? { x: finger.clientX, y: finger.clientY, on: event.target } : null;
  }, { capture: true, passive: true });
  document.addEventListener('touchmove', (event) => {
    if (start) {
      const [finger] = event.touches;
      const dx = finger.clientX - start.x;
      const dy = finger.clientY - start.y;
      // Safari decides at the first move whose finger it is.
      if (dx || dy) {
        stays = !(start.on.isConnected && takesMove(start.on, dx, dy));
        start = null;
      }
    }
    if (stays && event.cancelable) event.preventDefault();
  }, { capture: true, passive: false });
}
