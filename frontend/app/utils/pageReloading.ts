/** Whether this page is on its way out to be loaded again: the buttons that asked for it say so at once (`reloadPage`). */
let reloading = false;
const listeners = new Set<() => void>();

export const isPageReloading = (): boolean => reloading;

export function setPageReloading(next: boolean): void {
  if (reloading === next) return;
  reloading = next;
  listeners.forEach((listener) => listener());
}

export function subscribePageReloading(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
