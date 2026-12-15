import type { PointerEvent } from 'react';

/**
 * A `pointerleave` REACT CALLS WHILE THE ELEMENT STILL HOLDS THE POINTER is the capture itself, not a leave. When an element captures a pointer that is down on a child
 * of it, Safari on the iPad sends that child `pointerout` with no `relatedTarget`, and React, not told where the pointer went,
 * calls `onPointerLeave` on every element up to the page (recorded on iOS 26.1, 2026-12-15). Chrome names the element that
 * captured it, so nothing shows there. An `onPointerLeave` beside a `setPointerCapture` on the same element asks this first.
 */
export function isPointerCaptured({ currentTarget, pointerId }: Pick<PointerEvent<Element>, 'currentTarget' | 'pointerId'>): boolean {
  return Boolean(currentTarget?.hasPointerCapture?.(pointerId));
}
