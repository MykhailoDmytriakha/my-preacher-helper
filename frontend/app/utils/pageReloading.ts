/** Whether this page is on its way out to be loaded again: the buttons that asked for it say so at once (`reloadPage`). */
let reloading = false;
/** A reload was asked for and the page is still here: the network did not answer, or the person chose to stay. */
let stayed = false;
const listeners = new Set<() => void>();

export const isPageReloading = (): boolean => reloading;
export const pageStayedAfterReload = (): boolean => stayed;

export function setPageReloading(next: boolean): void {
  if (reloading === next) return;
  reloading = next;
  if (!next) stayed = true;
  listeners.forEach((listener) => listener());
}

export function subscribePageReloading(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

/** Test seam: a page just loaded. */
export function __resetPageReloadingForTests(): void {
  reloading = false;
  stayed = false;
}
