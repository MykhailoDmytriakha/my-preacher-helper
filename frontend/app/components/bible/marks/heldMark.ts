import { WORD_FOR_THE_SYSTEM } from '@/utils/systemSelection';

/**
 * Keep a stationary finger's native selection off the verse. A small, invisible target borrows
 * the verse menu's off-screen word. The actual text stays selectable for Pencil highlights and
 * the touch is never cancelled (a vertical pull still scrolls). Remove it before looking up the
 * next word, including the last one at the lift.
 */
export function guardHeldMark(root: HTMLElement, x: number, y: number) {
  const target = document.createElement('span');
  target.setAttribute('aria-hidden', 'true');
  Object.assign(target.style, {
    position: 'fixed', left: x - 28 + 'px', top: y - 28 + 'px',
    width: '56px', height: '56px', zIndex: '1000', opacity: '0',
  });
  const word = document.createElement('span');
  word.dataset.systemWord = '';
  word.className = WORD_FOR_THE_SYSTEM;
  word.textContent = 'a';
  target.append(word);
  // Ordinary taps and pulls need no extra element. The native selection starts around 650 ms.
  const timer = window.setTimeout(() => root.append(target), 300);
  return (move?: PointerEvent) => {
    // A resting finger jitters. A movement that stays on the same point is still a hold.
    if (move && Math.hypot(move.clientX - x, move.clientY - y) <= 8) return false;
    window.clearTimeout(timer);
    target.remove();
    return true;
  };
}
