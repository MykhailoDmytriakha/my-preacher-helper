import { useLayoutEffect, useRef, type RefObject } from 'react';

/**
 * THE KEYBOARD STAYS WITH THE SWITCHER when it is drawn anew — in another place or in another shape (`drawn` changes). The browser
 * drops the focus of an element that is taken away; it goes to the chosen mode, never to the first button: Enter there would switch.
 */
export function useKeyboardStays(root: RefObject<HTMLElement | null>, drawn: unknown) {
  const inside = useRef(false);
  useLayoutEffect(() => {
    if (!inside.current || document.activeElement !== document.body) return;
    const now = root.current;
    (now?.querySelector<HTMLElement>('[aria-pressed="true"]') ?? now?.querySelector<HTMLElement>('button'))?.focus({ preventScroll: true });
  }, [drawn, root]);
  return { onFocus: () => { inside.current = true; }, onBlur: () => { inside.current = false; } };
}
