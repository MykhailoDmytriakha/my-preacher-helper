'use client';

import { useLayoutEffect } from 'react';

import { isIPadAppWindow } from '@/utils/pwaEnv';

/**
 * ROOM FOR THE WINDOW'S OWN BUTTONS. In a window on an iPad, iPadOS draws close, minimise and full screen over the page's top left
 * corner: they stood on «Feedback» and on the way back of full-screen pages (the owner's iPad, 2026-12-29). This marks the
 * document while the app stands in such a window; a bar at the top of the window gives way by the class
 * `clear-window-controls` (`globals.css`). The Bible beside a page is a frame inside the window, with no such corner.
 */
export default function WindowControlsRoom() {
  useLayoutEffect(() => {
    if (window.parent !== window) return;
    const root = document.documentElement;
    const mark = () => { root.toggleAttribute('data-ipad-window', isIPadAppWindow()); };
    mark();
    window.addEventListener('resize', mark);
    return () => {
      window.removeEventListener('resize', mark);
      root.removeAttribute('data-ipad-window');
    };
  }, []);
  return null;
}
