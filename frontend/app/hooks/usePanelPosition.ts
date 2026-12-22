"use client";

import { useLayoutEffect, type RefObject } from 'react';

import { listPlacement, PANEL_EDGE_PADDING, panelHorizontalSpace, panelShift, panelVerticalPlacement, panelVerticalSpace, type PanelSide } from '@/utils/panelPlacement';

type VerticalPanelOptions = {
  anchor: RefObject<HTMLElement | null>;
  side: PanelSide;
  /**
   * A list or a menu, which belongs to its button: while the page is scrolled it keeps the side it opened on as long
   * as it fits there, and it leaves the screen with the button. Without this a panel goes back to its own side and
   * waits at the edge of the screen, as a help bubble does. Such a panel stands under its button by CSS (`absolute`,
   * `mt-*`) and is moved by that margin: a translated box still counts in the page's height where it was before the
   * move (Chrome), and a list opened above the last button left an empty stretch under the page.
   */
  staysWithAnchor?: boolean;
};

/** Measure an anchored panel in place, keeping its DOM ownership and existing transform. */
export function usePanelPosition(
  ref: RefObject<HTMLElement | null>, open: boolean, placementKey = '', vertical?: VerticalPanelOptions
): void {
  const anchor = vertical?.anchor;
  const preferredSide = vertical?.side;
  const staysWithAnchor = vertical?.staysWithAnchor ?? false;
  useLayoutEffect(() => {
    const panel = ref.current;
    if (!open || !panel) return;
    const originalTranslate = panel.style.translate ?? '';
    let active = true;
    const originalMaxWidth = panel.style.maxWidth;
    const originalMaxHeight = panel.style.maxHeight;
    const originalOverflowY = panel.style.overflowY;
    // A list's own height limit stands; the room on the screen can only make it shorter.
    const ownStyle = window.getComputedStyle(panel);
    const ownMaxHeight = Number.parseFloat(ownStyle.maxHeight) || Infinity;
    const ownMarginTop = Number.parseFloat(ownStyle.marginTop) || 0;
    const originalMarginTop = panel.style.marginTop;
    let side = preferredSide;
    let placed = false;
    const place = () => {
      if (!active) return;
      const viewportWidth = document.documentElement.clientWidth || window.innerWidth;
      const viewportHeight = document.documentElement.clientHeight || window.innerHeight;
      const trigger = anchor?.current;
      const verticalSpace = trigger && side ? panelVerticalSpace(panel, viewportHeight) : null;
      if (trigger && verticalSpace && staysWithAnchor && placed) {
        const button = trigger.getBoundingClientRect();
        // Its place is counted from its place beside the button, so untouched it moves with the button.
        if (button.bottom <= verticalSpace.top || button.top >= verticalSpace.bottom) return;
      }
      const space = panelHorizontalSpace(panel, viewportWidth);
      const availableWidth = space.right - space.left;
      panel.style.maxWidth = `${Math.max(0, availableWidth - 2 * PANEL_EDGE_PADDING)}px`;
      panel.style.translate = '0px';
      if (staysWithAnchor) panel.style.marginTop = `${ownMarginTop}px`;
      let placement: ReturnType<typeof panelVerticalPlacement> | undefined;
      let scrollToIt = false;
      if (trigger && side && verticalSpace) {
        const contentHeight = Math.max(panel.scrollHeight, panel.getBoundingClientRect().height);
        const button = trigger.getBoundingClientRect();
        const height = Math.min(ownMaxHeight, contentHeight);
        if (staysWithAnchor) {
          const list = listPlacement(button, height, verticalSpace, side);
          placement = list;
          side = list.side;
          scrollToIt = list.cramped && !placed;
        } else placement = panelVerticalPlacement(button, height, verticalSpace, side);
        panel.style.maxHeight = `${Math.min(ownMaxHeight, placement.maxHeight)}px`;
        panel.style.overflowY = 'auto';
      }
      const rect = panel.getBoundingClientRect();
      if (!rect.width) return;
      const down = placement ? placement.top - rect.top : 0;
      panel.style.translate = `${panelShift(rect, availableWidth, space.left)}px ${staysWithAnchor ? 0 : down}px`;
      if (staysWithAnchor) panel.style.marginTop = `${ownMarginTop + down}px`;
      placed = true;
      if (scrollToIt) panel.scrollIntoView?.({ block: 'nearest' });
    };
    place();
    window.addEventListener('resize', place);
    window.addEventListener('scroll', place, true);
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(place);
    // A responsive ancestor may animate its width while the small anchor stays fixed.
    // Keep following that layout until its transition has finished.
    for (let element: HTMLElement | null = panel; element; element = element.parentElement) {
      observer?.observe(element);
    }
    return () => {
      active = false;
      window.removeEventListener('resize', place);
      window.removeEventListener('scroll', place, true);
      observer?.disconnect();
      panel.style.translate = originalTranslate;
      panel.style.maxWidth = originalMaxWidth;
      panel.style.maxHeight = originalMaxHeight;
      panel.style.overflowY = originalOverflowY;
      panel.style.marginTop = originalMarginTop;
    };
  }, [ref, open, placementKey, anchor, preferredSide, staysWithAnchor]);
}
