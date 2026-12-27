/**
 * THE BIBLE BESIDE A PAGE SCROLLS NOTHING BUT ITSELF. `scrollIntoView` and `focus` bring an element into view through every scroller above it,
 * and in a frame of the same site that goes on into the page: the reader holding its verse took the sermon beside it back from where the
 * finger had it, at each change of the frame's height, and Safari threw the page back and forth (the owner's iPad, 2026-12-26). In the
 * frame both stop at the frame's own window, whoever calls them.
 */
type Line = 'start' | 'center' | 'end' | 'nearest';

const px = (value: string) => parseFloat(value) || 0;

/** How far to scroll so that `from…to` stands in `least…most` as asked. */
function shiftFor(line: Line, from: number, to: number, least: number, most: number): number {
  if (line === 'start') return from - least;
  if (line === 'end') return to - most;
  if (line === 'center') return (from + to) / 2 - (least + most) / 2;
  if (from >= least && to <= most || from <= least && to >= most) return 0;
  return (from < least) === (to - from <= most - least) ? from - least : to - most;
}

export function bringIntoFrame(element: Element, options: ScrollIntoViewOptions = {}): void {
  const { block = 'start', inline = 'nearest', behavior } = options;
  const root = document.documentElement;
  const own = window.getComputedStyle(element);
  if (own.position === 'fixed') return;
  for (let pane = element.parentElement; pane; pane = pane.parentElement) {
    const style = window.getComputedStyle(pane);
    const whole = pane === root;
    const scrolls = whole || pane !== document.body && /auto|scroll|hidden/.test(`${style.overflowY} ${style.overflowX}`)
      && (pane.scrollHeight > pane.clientHeight || pane.scrollWidth > pane.clientWidth);
    if (scrolls) {
      const box = element.getBoundingClientRect();
      const seen = whole ? { top: 0, left: 0 } : pane.getBoundingClientRect();
      const top = seen.top + (whole ? 0 : pane.clientTop);
      const left = seen.left + (whole ? 0 : pane.clientLeft);
      const by = {
        top: shiftFor(block, box.top - px(own.scrollMarginTop), box.bottom + px(own.scrollMarginBottom), top + px(style.scrollPaddingTop), top + (whole ? window.innerHeight : pane.clientHeight) - px(style.scrollPaddingBottom)),
        left: shiftFor(inline, box.left - px(own.scrollMarginLeft), box.right + px(own.scrollMarginRight), left + px(style.scrollPaddingLeft), left + pane.clientWidth - px(style.scrollPaddingRight)),
      };
      // To a place, not by a distance: Safari on the iPad may still measure from a position it has already left.
      if (by.top || by.left) (whole ? window : pane).scrollTo({ top: (whole ? window.scrollY : pane.scrollTop) + by.top, left: (whole ? window.scrollX : pane.scrollLeft) + by.left, behavior });
    }
    // What is fixed does not move with the frame's page.
    if (style.position === 'fixed') return;
  }
}

/** Once in the frame's life, before anything is drawn in it. */
export function keepScrollInFrame(): void {
  Element.prototype.scrollIntoView = function scrollIntoView(this: Element, how?: boolean | ScrollIntoViewOptions) {
    bringIntoFrame(this, typeof how === 'object' ? how : { block: how === false ? 'end' : 'start' });
  };
  const focus = HTMLElement.prototype.focus;
  HTMLElement.prototype.focus = function focusInFrame(this: HTMLElement, options?: FocusOptions) {
    focus.call(this, { ...options, preventScroll: true });
    if (!options?.preventScroll && document.activeElement === this) bringIntoFrame(this, { block: 'nearest' });
  };
}
