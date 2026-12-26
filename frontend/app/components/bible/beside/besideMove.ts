import { flushSync } from 'react-dom';

import type { BesideSide } from './geometry';

/** What the person sees happen: the Bible comes out, goes in, crosses to the other side, takes another width. */
export type BesideMove = 'open' | 'close' | 'swap' | 'resize';

type WithTransitions = Document & {
  startViewTransition?: (change: () => void) => { ready: Promise<unknown>; finished: Promise<unknown>; updateCallbackDone: Promise<unknown> };
};

let latest = 0;

/**
 * ONE MOVE, NOT SIXTEEN LAYOUTS (the owner, 2026-12-26). The change is made once, at its final sizes; what moves is the
 * browser's own picture of it (view transitions, the motion itself in `app/bible-beside.css`): the Bible travels as a sheet of its
 * full width with its divider, the page goes over from its old look to the new one. Animating widths drew the page anew on every frame,
 * and the text jumped under the eyes.
 *
 * Without view transitions, or where the person asked for less motion, the change is simply made. `travel` — how far the
 * sheet's edge goes, in pixels: the sticker rides on it.
 */
export function besideMove({ move, side, travel, change, after }: {
  move: BesideMove; side: BesideSide; travel: number; change: () => void; after?: () => void;
}): void {
  const root = document.documentElement;
  const start = (document as WithTransitions).startViewTransition;
  const still = typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (typeof start !== 'function' || still || document.visibilityState === 'hidden') {
    flushSync(change);
    after?.();
    return;
  }
  latest += 1;
  const mine = latest;
  root.setAttribute('data-beside-move', move);
  root.setAttribute('data-beside-side', side);
  root.style.setProperty('--beside-travel', `${side === 'right' ? -travel : travel}px`);
  const transition = start.call(document, () => {
    flushSync(change);
    after?.();
  });
  const over = () => {
    // A press during the move starts another one, which owns the marks now.
    if (mine !== latest) return;
    root.removeAttribute('data-beside-move');
    root.removeAttribute('data-beside-side');
    root.style.removeProperty('--beside-travel');
  };
  // A move cut short by the next one rejects `ready`: nothing went wrong.
  transition.ready.catch(() => undefined);
  transition.finished.then(over, over);
}
