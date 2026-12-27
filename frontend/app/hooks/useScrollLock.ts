import { useLayoutEffect } from 'react';

/**
 * HOLDING THE PAGE STILL WHILE A DIALOG IS OPEN.
 *
 * Two things the first version got wrong, both reported from the owner's iPad:
 *
 * 1. ONE PAGE CAN HOLD TWO DIALOGS. A picker opened from inside a form is a second lock, and
 *    the first version saved "the style before me" per hook. Closing the inner dialog then
 *    restored `overflow: hidden` as if it were the page's own value — or, the other way round,
 *    released the page while the outer dialog was still open. Locks are counted instead, and
 *    the page is restored once, by the last one to leave.
 *
 * 2. `overflow: hidden` ON THE BODY DOES NOT HOLD iOS. Safari keeps scrolling the document
 *    behind the dialog, which is what the pastor saw: he scrolled the sermon list while the
 *    "New sermon" form stood in front of it (Safari 26.1 still does). There the page is pinned: the
 *    body becomes a box of the window's height, scrolled to the same place, and the document has
 *    nothing left to scroll — not by a finger, and not by Safari bringing a field above the keyboard.
 *    The box scrolls, so what sticks to its top (the bar, a reader's line) goes on sticking and
 *    nothing on the screen moves (SYNC-20261227-sticky-line-leaves-under-a-window: carried in `top`
 *    instead, the page lost its sticky lines for as long as a window stood). It changes what the
 *    body IS, so it is used only where the lighter way is known not to work.
 */

type LockedPage = {
  /** How many dialogs are currently holding the page. */
  holders: number;
  /** The page's own styles, taken once, before the first dialog touched anything. */
  bodyOverflow: string;
  bodyPosition: string;
  bodyTop: string;
  bodyLeft: string;
  bodyWidth: string;
  bodyHeight: string;
  bodyPaddingRight: string;
  htmlOverflow: string;
  /** Where the person was reading, for the pinned road: a page grown shorter under the window (an iPad turned) scrolls back by itself. */
  readAt: number;
  pinned: boolean;
};

/**
 * Module state on purpose: the lock belongs to the PAGE, not to a component, and every hook
 * instance is talking about the same one page.
 */
let page: LockedPage | null = null;

/**
 * iOS ignores `overflow: hidden` on the body, and iPadOS reports itself as a Mac — the touch
 * points are what tell them apart. Everything else uses the lighter road.
 */
function needsPinning(): boolean {
  if (typeof navigator === 'undefined') return false;
  const ua = navigator.userAgent || '';
  const iPhoneOrIPod = /iPad|iPhone|iPod/.test(ua);
  const iPadPretendingToBeAMac = /Macintosh/.test(ua) && (navigator.maxTouchPoints ?? 0) > 1;
  return iPhoneOrIPod || iPadPretendingToBeAMac;
}

/** The gap a hidden scrollbar leaves behind, so the page does not jump sideways. */
function scrollbarWidth(): number {
  if (typeof window === 'undefined') return 0;
  return Math.max(0, window.innerWidth - document.documentElement.clientWidth);
}

function acquire(): void {
  if (page) {
    page.holders += 1;
    return;
  }

  const body = document.body;
  const html = document.documentElement;
  const pinned = needsPinning();
  const gap = scrollbarWidth();

  page = {
    holders: 1,
    bodyOverflow: body.style.overflow,
    bodyPosition: body.style.position,
    bodyTop: body.style.top,
    bodyLeft: body.style.left,
    bodyWidth: body.style.width,
    bodyHeight: body.style.height,
    bodyPaddingRight: body.style.paddingRight,
    htmlOverflow: html.style.overflow,
    readAt: window.scrollY,
    pinned,
  };

  // The root alone holds the page. Hidden overflow on the body as well turns the body into a
  // scroll box of its own: every sticky layer inside it (the app nav, a reader's line) drops back
  // to its place at the top of the page, and focus given back to a button in such a layer
  // scrolls the page there — the reader landed at the start of the book (2026-10-14).
  html.style.overflow = 'hidden';
  // Without this the page shifts sideways by the scrollbar's width the moment a dialog opens.
  if (gap > 0) body.style.paddingRight = `${gap}px`;

  if (pinned) {
    body.style.overflow = 'hidden';
    body.style.position = 'fixed';
    body.style.top = '0px';
    body.style.left = '0px';
    body.style.width = '100%';
    body.style.height = '100%';
    body.scrollTop = page.readAt;
    // Safari keeps the document's old offset until its next frame, and would draw one with the page away.
    window.scrollTo(0, 0);
  }
}

/** The page's reading offset while the pinned body carries it and the browser reports zero. */
export function pinnedPageScrollTop(): number | null {
  return page?.pinned ? document.body.scrollTop : null;
}

/** Move the pinned page after content reflows; release puts the person back at the same offset. */
export function scrollPinnedPageBy(deltaY: number): boolean {
  if (!page?.pinned || !Number.isFinite(deltaY)) return false;
  page.readAt = Math.max(0, document.body.scrollTop + deltaY);
  document.body.scrollTop = page.readAt;
  return true;
}

function release(): void {
  if (!page) return;
  page.holders -= 1;
  if (page.holders > 0) return;

  const body = document.body;
  const html = document.documentElement;
  const { bodyOverflow, bodyPosition, bodyTop, bodyLeft, bodyWidth, bodyHeight, bodyPaddingRight, htmlOverflow, readAt, pinned } = page;
  page = null;

  body.style.overflow = bodyOverflow;
  body.style.position = bodyPosition;
  body.style.top = bodyTop;
  body.style.left = bodyLeft;
  body.style.width = bodyWidth;
  body.style.height = bodyHeight;
  body.style.paddingRight = bodyPaddingRight;
  html.style.overflow = htmlOverflow;

  // Releasing a pinned page drops it back to the top unless the reader is put back by hand.
  if (pinned) window.scrollTo(0, readAt);
}

/**
 * Hold the page still for as long as this component is mounted and `isLocked` is true.
 *
 * @param isLocked - Whether the scroll should be locked. Defaults to true.
 */
export const useScrollLock = (isLocked: boolean = true) => {
  useLayoutEffect(() => {
    if (!isLocked) return;
    acquire();
    return release;
  }, [isLocked]);
};
