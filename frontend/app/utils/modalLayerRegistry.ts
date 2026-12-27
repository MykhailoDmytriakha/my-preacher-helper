import { focusableElements, focusInside, isAvailableFocusTarget } from './focusableElements';
import { syncModalHistory, type ModalHistoryMode } from './modalHistory.client';

export type ModalCloseRequest = () => void;

type Layer = { historyMode: ModalHistoryMode; requestClose?: ModalCloseRequest; external: boolean; element: HTMLElement; focusRoot: HTMLElement; surfacesBeneath: ReadonlySet<Element>; returnTargets: HTMLElement[]; zIndex: number };
const layers: Layer[] = [];
const listeners = new Set<() => void>();

/** The top layer alone owns Escape and keyboard focus. */
export function isTopmostLayer(element: HTMLElement): boolean {
  return layers.at(-1)?.element === element;
}

/** Registered windows above a full-screen keyboard scope; its own dialog markup is not another layer. */
export function hasModalLayers(): boolean {
  return layers.length > 0;
}

/** Told when a window comes or goes, for `useSyncExternalStore` with `hasModalLayers`. */
export function subscribeModalLayers(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

/** An inner tool may handle keys only in the registered foreground window; external surfaces retain their keys. */
export function keyboardReaches(element: HTMLElement | null): boolean {
  const top = layers.at(-1);
  if (!top) return !hasOpenLayer();
  return Boolean(element && top.element.contains(element) && !hasExternalDialogFocus(top.element, top.surfacesBeneath));
}

const OPEN_LAYER_SELECTOR = '[data-modal-layer], [aria-modal="true"], dialog[open], [role="menu"]';

/** Visible layers that own the surface above the page. Page shortcuts can include nonmodal overlays. */
export function hasOpenLayer({ includeKeyboardOverlays = false }: { includeKeyboardOverlays?: boolean } = {}): boolean {
  const root = document.documentElement.style;
  const body = document.body.style;
  if (root.overflow === 'hidden' || body.overflow === 'hidden' || body.position === 'fixed') return true;
  const selector = includeKeyboardOverlays ? OPEN_LAYER_SELECTOR + ', [data-keyboard-overlay]' : OPEN_LAYER_SELECTOR;
  return Array.from(document.querySelectorAll<HTMLElement>(selector))
    .some(element => !element.closest('[hidden]') && getComputedStyle(element).display !== 'none' && getComputedStyle(element).visibility !== 'hidden');
}

/** Other libraries may open their own keyboard surface above a retained window. */
export const EXTERNAL_FOCUS_SURFACES = '[role="dialog"], [role="alertdialog"], [aria-modal="true"], [role="menu"], [role="listbox"], [data-headlessui-portal]';

/** A true external modal owns its trap even when mounted together; only newer nonmodal surfaces outrank the ring. */
export function hasExternalDialogFocus(container: HTMLElement, beneath?: ReadonlySet<Element>): boolean {
  const active = document.activeElement;
  const selector = beneath ? EXTERNAL_FOCUS_SURFACES : '[role="dialog"][aria-modal="true"], [role="alertdialog"][aria-modal="true"]';
  const surface = active instanceof HTMLElement ? active.closest<HTMLElement>(selector) : null;
  return Boolean(surface && !container.contains(surface) && !surface.contains(container) &&
    !surface.closest('[data-modal-layer]') && (!beneath || !beneath.has(surface) || surface.getAttribute('aria-modal') === 'true'));
}

export function registerModalLayer(element: HTMLElement, opener: HTMLElement | null, fallback: HTMLElement | null, focusRoot: HTMLElement = element, requestClose?: ModalCloseRequest, external = false, historyMode: ModalHistoryMode = 'transient'): () => void {
  const entry = { element, focusRoot, requestClose, historyMode, external, surfacesBeneath: new Set(document.querySelectorAll(EXTERNAL_FOCUS_SURFACES)), zIndex: Number(getComputedStyle(element).zIndex) || 0, returnTargets: [...new Set([opener, fallback].filter((node): node is HTMLElement => node !== null))] };
  layers.push(entry);
  // Child layout effects run first for portals mounted together. Keyboard ownership follows
  // visual layers; equal layers keep opening order. Lower registration cannot take focus back.
  layers.sort((left, right) => left.zIndex - right.zIndex);
  if (!external) focusTopLayer();
  syncHistory();
  listeners.forEach(listener => listener());
  return () => {
    const wasTop = isTopmostLayer(element);
    const index = layers.indexOf(entry);
    if (index < 0) return;
    layers.splice(index, 1);
    syncHistory();
    listeners.forEach(listener => listener());
    // Removing a lower layer must not strand the remaining layer's eventual return target.
    for (const layer of layers) {
      layer.returnTargets = [...new Set(layer.returnTargets.flatMap(target => element.contains(target) ? entry.returnTargets : [target]))];
    }
    if (!wasTop || external) return;
    const parent = layers.at(-1)?.focusRoot;
    const target = entry.returnTargets.find(node => node.isConnected && isAvailableFocusTarget(node) && (!parent || parent.contains(node)));
    if (target) {
      target.focus({ preventScroll: true });
    } else if (parent && !parent.contains(document.activeElement)) {
      focusLayerTarget(parent);
    }
  };
}

/** Keyboard focus follows the named ring while the outer element retains layer identity and z-order. */
function focusTopLayer(): void {
  const top = layers.at(-1);
  if (!top || top.external || !isAvailableFocusTarget(top.focusRoot)) return;
  if (!top.focusRoot.contains(document.activeElement) ||
    (document.activeElement instanceof HTMLElement && !isAvailableFocusTarget(document.activeElement))) focusLayerTarget(top.focusRoot);
}

/** The last control of the window on top: walking back out of what stands beside it, the keyboard comes there, not to the covered page. */
export function focusTopWindowEnd(): void {
  const top = layers.at(-1);
  if (top) focusableElements(top.focusRoot).at(-1)?.focus({ preventScroll: true });
}

/** Focus the dialog as a programmatic target, leaving autofocus and existing in-window focus alone. */
function focusLayerTarget(root: HTMLElement): void {
  const candidate = root.matches('[role="dialog"], [role="alertdialog"]')
    ? root : root.querySelector<HTMLElement>('[role="dialog"], [role="alertdialog"]');
  if (!candidate || !isAvailableFocusTarget(candidate)) {
    focusInside(root);
    return;
  }
  if (!candidate.hasAttribute('tabindex')) candidate.setAttribute('tabindex', '-1');
  candidate.focus({ preventScroll: true });
}

/** Update a live visit's Back policy without changing its focus registration or return targets. */
export function updateModalLayerHistory(element: HTMLElement, requestClose: ModalCloseRequest | undefined, historyMode: ModalHistoryMode): void {
  const layer = layers.find(entry => entry.element === element);
  if (!layer || (layer.requestClose === requestClose && layer.historyMode === historyMode)) return;
  layer.requestClose = requestClose;
  layer.historyMode = historyMode;
  if (isTopmostLayer(element)) syncHistory();
}

/** A late panel changes the ring without unregistering the window or replacing its return targets. */
export function updateModalLayerFocusRing(element: HTMLElement, focusRoot: HTMLElement): void {
  const layer = layers.find(entry => entry.element === element);
  if (!layer || layer.focusRoot === focusRoot) return;
  layer.focusRoot = focusRoot;
  if (isTopmostLayer(element) && !hasExternalDialogFocus(element, layer.surfacesBeneath)) focusTopLayer();
}

/** Both built-in and library dialogs share visual ordering; library focus stays with its owner. */
function syncHistory(): void {
  // A URL-bearing top layer owns its own Back path; a lower modal must not intercept it.
  const top = layers.at(-1);
  syncModalHistory(top?.requestClose ? () => {
    const currentTop = layers.at(-1);
    if (currentTop && isAvailableFocusTarget(currentTop.element)) currentTop.requestClose?.();
  } : null, top?.historyMode ?? 'transient');
}
