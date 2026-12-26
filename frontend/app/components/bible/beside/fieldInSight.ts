/**
 * THE FIELD BEING TYPED IN STAYS IN SIGHT. The page draws itself anew for its new width — columns go under one another — and
 * what stood on the screen may leave it. Whoever was typing finds the field where they can see it; a field they had
 * scrolled away from is left alone.
 */
const SETTLES_MS = 320;

let pending: { field: HTMLElement; timer: number } | null = null;

const inSight = (element: HTMLElement) => {
  const box = element.getBoundingClientRect();
  const bar = document.querySelector('[data-whole-window]')?.getBoundingClientRect().bottom ?? 0;
  return box.bottom > bar && box.top < window.innerHeight;
};

function fieldTypedIn(): HTMLElement | null {
  const active = document.activeElement;
  return active instanceof HTMLElement && active.matches('input, textarea, [contenteditable="true"]') && inSight(active) ? active : null;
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
