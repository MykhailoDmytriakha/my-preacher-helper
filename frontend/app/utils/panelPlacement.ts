import { pageInsetsFor } from './pageWidth';
import { clampTooltipCentre } from './tooltipPlacement';

/** Retain the existing two-rem viewport allowance on microphone recovery panels. */
export const PANEL_EDGE_PADDING = 16;

/** Slide the measured panel inside its visible area using the canonical tooltip edge rule. */
export function panelShift(rect: { left: number; right: number }, viewportWidth: number, offset = 0): number {
  const centre = (rect.left + rect.right) / 2;
  return offset + clampTooltipCentre(centre - offset, rect.right - rect.left, viewportWidth, PANEL_EDGE_PADDING) - centre;
}


const CLIPPING_OVERFLOW = new Set(['auto', 'scroll', 'hidden', 'clip']);

/** Intersect one viewport axis with clipping ancestor scrollports. */
function panelAxisSpace(panel: HTMLElement, viewportSize: number, axis: 'x' | 'y'): { start: number; end: number } {
  let start = 0;
  let end = viewportSize;
  // `<html>` is left out: its overflow is the viewport's, which is counted already, and its box moves up with the page.
  // An open window holds the page still by hiding that overflow, and a panel in it was left no room at all.
  for (let ancestor = panel.parentElement; ancestor && ancestor !== document.documentElement; ancestor = ancestor.parentElement) {
    const size = axis === 'x' ? ancestor.clientWidth : ancestor.clientHeight;
    const overflow = window.getComputedStyle(ancestor)[axis === 'x' ? 'overflowX' : 'overflowY'];
    if (!CLIPPING_OVERFLOW.has(overflow) || !size) continue;
    const rect = ancestor.getBoundingClientRect();
    const clipStart = axis === 'x' ? rect.left + ancestor.clientLeft : rect.top + ancestor.clientTop;
    start = Math.max(start, clipStart);
    end = Math.min(end, clipStart + size);
  }
  start = Math.min(start, viewportSize);
  return { start, end: Math.max(start, end) };
}

export function panelHorizontalSpace(panel: HTMLElement, viewportWidth: number): { left: number; right: number } {
  const space = panelAxisSpace(panel, viewportWidth, 'x');
  const beside = pageInsetsFor(panel);
  const left = Math.max(space.start, beside.left);
  return { left, right: Math.max(left, Math.min(space.end, viewportWidth - beside.right)) };
}

/** The bottom of the bar that sticks to the top of every page: a panel of the page goes under it. Windows stand above it. */
function appBarBottom(panel: HTMLElement): number {
  if (panel.closest('[aria-modal="true"]')) return 0;
  const bar = document.querySelector<HTMLElement>('nav');
  if (!bar || bar.contains(panel) || window.getComputedStyle(bar).position !== 'sticky') return 0;
  return Math.max(0, bar.getBoundingClientRect().bottom);
}

export function panelVerticalSpace(panel: HTMLElement, viewportHeight: number): { top: number; bottom: number } {
  const space = panelAxisSpace(panel, viewportHeight, 'y');
  return { top: Math.min(space.end, Math.max(space.start, appBarBottom(panel))), bottom: space.end };
}

export type PanelSide = 'above' | 'below';

/** The reachable room on either side, even when a saved anchor is outside the current viewport. */
export function panelVerticalRooms(
  anchor: { top: number; bottom: number }, space: { top: number; bottom: number }
) {
  const top = space.top + PANEL_EDGE_PADDING;
  const bottom = Math.max(top, space.bottom - PANEL_EDGE_PADDING);
  const aboveEnd = Math.max(top, Math.min(bottom, anchor.top - 8));
  const belowStart = Math.min(bottom, Math.max(top, anchor.bottom + 8));
  return {
    above: { end: aboveEnd, size: aboveEnd - top },
    below: { start: belowStart, size: bottom - belowStart },
  };
}

/** Prefer the existing side; otherwise flip, or scroll within the roomier side. */
export function panelVerticalPlacement(
  anchor: { top: number; bottom: number }, height: number,
  space: { top: number; bottom: number }, preferred: PanelSide
): { top: number; maxHeight: number } {
  const { above, below } = panelVerticalRooms(anchor, space);
  const rooms = { above: above.size, below: below.size };
  const other = preferred === 'above' ? 'below' : 'above';
  const side = height > rooms[preferred] && (height <= rooms[other] || rooms[other] > rooms[preferred]) ? other : preferred;
  const maxHeight = rooms[side];
  return { top: side === 'above' ? above.end - Math.min(height, maxHeight) : below.start, maxHeight };
}

/** Less than this — two rows and a half — is not a list a person can choose from. */
const LEAST_LIST_HEIGHT = 96;

/**
 * The place of a list or a menu beside its button. In a window too low for it on either side it keeps a usable height
 * below the button and is `cramped`: part of it is out of sight, and the window is to be scrolled to it.
 */
export function listPlacement(
  button: { top: number; bottom: number }, height: number, space: { top: number; bottom: number }, preferred: PanelSide
): { top: number; maxHeight: number; side: PanelSide; cramped: boolean } {
  const beside = panelVerticalPlacement(button, height, space, preferred);
  if (beside.maxHeight >= Math.min(LEAST_LIST_HEIGHT, height)) {
    return { ...beside, side: beside.top >= button.bottom ? 'below' : 'above', cramped: false };
  }
  return { top: button.bottom + 8, maxHeight: Math.max(LEAST_LIST_HEIGHT, space.bottom - space.top - PANEL_EDGE_PADDING), side: 'below', cramped: true };
}
