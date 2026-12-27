import { wayBackPath } from '@/utils/bibleLink';
import { isBibleId } from '@/utils/bibles';

import { readLastPlace } from '../lastPlace';

/**
 * THE BIBLE BESIDE A PAGE IS THE APP'S OWN `/bible` IN A FRAME: the same reader with everything in it, measuring its own
 * width, scrolling by itself. This module is what the two documents know about each other.
 *
 * Inside, the address is the Bible's ordinary one, so whatever reads `/bible?…` works unchanged; the frame's name alone says
 * where it stands. HISTORY STAYS THE PAGE'S: a frame's `pushState` adds to the history of the whole tab, and Back would then
 * walk through the Bible instead of the page. So the frame keeps its entries to itself (`BESIDE_FRAME_SCRIPT`): a push
 * rewrites the frame's one real entry, and the reader's own way back moves along the list kept here.
 */
export const BESIDE_FRAME = 'bible-beside';
export const INSIDE_ATTRIBUTE = 'data-inside-beside';

/** Runs in the head before the router and everyone else who patches or reads `history`. */
export const BESIDE_FRAME_SCRIPT = `
(function() {
  try {
    if (window.name !== '${BESIDE_FRAME}' || window.parent === window || window.parent.location.origin !== window.location.origin) return;
  } catch (e) { return; }
  document.documentElement.setAttribute('${INSIDE_ATTRIBUTE}', '');
  var history = window.history;
  var write = history.replaceState;
  var here = function() { return { state: history.state, url: window.location.href }; };
  var entries = [here()];
  var at = 0;
  var put = function(state, url) {
    if (url === undefined || url === null) write.call(history, state, '');
    else write.call(history, state, '', url);
  };
  var step = function(by) {
    setTimeout(function() {
      var next = entries[at + by];
      if (!next) return;
      at += by;
      put(next.state, next.url);
      window.dispatchEvent(new PopStateEvent('popstate', { state: history.state }));
    }, 0);
  };
  history.replaceState = function(state, unused, url) { put(state, url); entries[at] = here(); };
  history.pushState = function(state, unused, url) { put(state, url); entries = entries.slice(0, at + 1); entries.push(here()); at += 1; };
  history.go = function(by) { if (by) step(by); else window.location.reload(); };
  history.back = function() { step(-1); };
  history.forward = function() { step(1); };
  Object.defineProperty(history, 'length', { configurable: true, get: function() { return entries.length; } });
  // The browser's own list of entries does not know these: who asks it must fall back to what the state says.
  Object.defineProperty(window, 'navigation', { configurable: true, value: undefined });
})();
`;

/** Whether this document is the Bible beside a page. Call on the client only. */
export const insideBeside = (): boolean => typeof document !== 'undefined' && document.documentElement.hasAttribute(INSIDE_ATTRIBUTE);

/** `ready` — the reader is drawn; `close` — its ✕; `open` — an address for the page. */
export type BesideWord = { ask: 'ready' } | { ask: 'close' } | { ask: 'open'; href: string };

/** From the frame to the page it stands beside. */
export function askPage(word: BesideWord): void {
  window.parent.postMessage({ from: BESIDE_FRAME, ...word }, window.location.origin);
}

/** The frame's word, when it is the frame's: this app, this window, an address of the app. */
export function heardFromFrame(event: MessageEvent, frame: Window | null | undefined): BesideWord | null {
  if (!frame || event.source !== frame || event.origin !== window.location.origin) return null;
  const said = event.data as Partial<{ from: string; ask: string; href: string }> | null;
  if (said?.from !== BESIDE_FRAME) return null;
  if (said.ask === 'ready' || said.ask === 'close') return { ask: said.ask };
  const href = said.ask === 'open' && typeof said.href === 'string' ? wayBackPath(said.href) : null;
  return href ? { ask: 'open', href } : null;
}

const DIVIDER_HELD = 'beside:divider-held';

/** The longest the divider waits for the Bible to say where it stands. */
const HELD_WAITS_MS = 400;

/**
 * From the page to the frame, at once: the divider is under the hand, and the next thing is a new width. Returns whether the
 * width may change: not while the text, still gliding, is brought to rest — on a slow device the hand's first moves come in the
 * same moment as the press, and the width they made was laid out at the place before the glide.
 */
export function tellDividerHeld(frame: Window | null | undefined): () => boolean {
  const at = performance.now();
  let waits = 0;
  const wait = () => {
    waits += 1;
    return () => { waits -= 1; };
  };
  frame?.dispatchEvent(new CustomEvent(DIVIDER_HELD, { detail: wait }));
  return () => waits === 0 || performance.now() - at > HELD_WAITS_MS;
}

/** Hears it in the frame. `wait` holds the width as it is until what it returns is called. Returns the way to stop. */
export function onDividerHeld(listener: (wait: () => () => void) => void): () => void {
  const heard = (event: Event) => listener((event as CustomEvent<() => () => void>).detail);
  window.addEventListener(DIVIDER_HELD, heard);
  return () => window.removeEventListener(DIVIDER_HELD, heard);
}

/** Goes to a screen of the app from the Bible: the page goes, when the Bible stands beside one — the frame has no way back from there. */
export function openScreen(href: string, push: (href: string) => void): void {
  if (insideBeside()) askPage({ ask: 'open', href });
  else push(href);
}

export const isBiblePath = (pathname: string): boolean => /^\/bible\/?$/.test(pathname);

/** A link of this app that leads out of the Bible, as an address for the page; null for the rest. */
export function hrefForPage(link: HTMLAnchorElement): string | null {
  if (link.target && link.target !== '_self') return null;
  if (link.hasAttribute('download') || link.origin !== window.location.origin || isBiblePath(link.pathname)) return null;
  return `${link.pathname}${link.search}${link.hash}`;
}

/** Where the Bible opens: the place last read on this device, else its list of books. */
export function besideAddress(): string {
  const place = readLastPlace();
  if (!place || !isBibleId(place.bible)) return '/bible';
  return `/bible?${new URLSearchParams({ book: place.slug, at: `${place.chapter}:${place.verse}`, tr: place.bible }).toString()}`;
}
