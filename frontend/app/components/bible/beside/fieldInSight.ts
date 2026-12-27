/**
 * THE FIELD BEING TYPED IN STAYS IN SIGHT. The page draws itself anew for its new width — columns go under one another — and
 * what stood on the screen may leave it. Whoever was typing finds the field where they can see it; a field they had
 * scrolled away from is left alone.
 */
const SETTLES_MS = 320;

const FIELD = 'input, textarea, [contenteditable="true"]';

let pending: { field: HTMLElement; timer: number } | null = null;

const inSight = (element: HTMLElement) => {
  const box = element.getBoundingClientRect();
  const bar = document.querySelector('[data-whole-window]')?.getBoundingClientRect().bottom ?? 0;
  return box.bottom > bar && box.top < window.innerHeight;
};

function fieldTypedIn(): HTMLElement | null {
  const active = document.activeElement;
  return active instanceof HTMLElement && active.matches(FIELD) && inSight(active) ? active : null;
}

/** Changes the page's width by `change` and, once the page has settled, brings the field back if it left the screen. */
export function keepFieldInSight(change: () => void): void {
  const field = pending?.field ?? fieldTypedIn();
  change();
  if (pending) window.clearTimeout(pending.timer);
  pending = field && {
    field,
    timer: window.setTimeout(() => {
      pending = null;
      if (document.activeElement === field && !inSight(field)) field.scrollIntoView({ block: 'center' });
    }, SETTLES_MS),
  };
}

/** The field last typed in inside a window of the page, for the keyboard to come back to from the Bible while the window stands. */
export function followLastField(): { last: () => HTMLElement | null; stop: () => void } {
  let field: HTMLElement | null = null;
  const left = ({ target }: FocusEvent) => { if (target instanceof HTMLElement && target.matches(FIELD) && target.closest('[data-modal-layer]')) field = target; };
  document.addEventListener('focusout', left);
  return { last: () => (field?.isConnected ? field : null), stop: () => document.removeEventListener('focusout', left) };
}
