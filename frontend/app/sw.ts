import { defaultCache, PAGES_CACHE_NAME } from "@serwist/next/worker";
import { CacheFirst, NetworkFirst, NetworkOnly, Serwist } from "serwist";

import { unavailableBibleAsset } from "./utils/bibleAssetResponse";
import { BIBLE_CROSSREFS_CACHE, isBibleCrossRefsPath, isCrossRefsShaped } from "./utils/bibleCrossRefsCache";
import { BIBLE_TEXT_CACHE, isBibleTextAnswer, isBibleTextPath, isBookShaped } from "./utils/bibleTextCache";
import { bringCodeOf } from "./utils/documentCode";
import { createOfflinePageStorage } from "./utils/offlinePageStorage";
import { NAVIGATION_DEADLINE_MS, OFFLINE_PAGE_SEEN, OFFLINE_RSC_MAX_ENTRIES, WARM_DOCUMENT_DEADLINE_MS, answerWithinDeadline, createOfflineRscNavigation, isRememberedPage, isRscNavigation } from "./utils/offlineRscNavigation";
import { isPreachingShellDocument, resolveOfflineShellRoute } from "./utils/offlineShellRoutes";
import { createPrecacheScriptRecovery } from "./utils/precacheScriptRecovery";

import type { PrecacheEntry, RuntimeCaching, SerwistGlobalConfig } from "serwist";

// Serwist service worker (replaces next-pwa). `defaultCache` from @serwist/next
// already caches App Router page navigations + RSC + RSC-prefetch. Firestore's
// session-specific transport bypasses this resource cache; its SDK owns offline data.

declare global {
  interface WorkerGlobalScope extends SerwistGlobalConfig {
    __SW_MANIFEST: (PrecacheEntry | string)[] | undefined;
  }
}

declare const self: ServiceWorkerGlobalScope;

// Keep a single manifest injection point. The same immutable manifest identifies this build after
// a worker restart; an older worker can never adopt the latest catalog merely by reading it.
const offlineManifest = self.__SW_MANIFEST;
async function offlinePageStorage() {
  const encoded = new TextEncoder().encode(JSON.stringify(offlineManifest ?? []));
  const digest = await crypto.subtle.digest('SHA-256', encoded);
  const build = 'rsc-v1:' + [...new Uint8Array(digest)].map(byte => byte.toString(16).padStart(2, '0')).join('');
  return createOfflinePageStorage({
    build,
    maxEntries: OFFLINE_RSC_MAX_ENTRIES,
    acceptAddress: address => {
      try { return isRememberedPage(new URL(address), self.origin); } catch { return false; }
    },
  });
}


// Offline, a client-side navigation is answered with the root-level payload stored for that address
// when the person saw it online, so moving between pages without network stays inside the running
// app instead of reloading it (BUG-20260927-offline-navigation-reloads-whole-app; the why is in the module).
const offlineNavigation = createOfflineRscNavigation({
  fetchFn: (request) => fetch(request),
  caches: self.caches,
  storage: offlinePageStorage,
});

/**
 * A stalled document must not hold a page already available on this device hostage. The same-build
 * shell renders the supported private routes; pending page code stays visible and can finish loading.
 * Public/auth/unknown routes keep their normal document routing (BUG-20261004-weak-network-delays-offline-navigation).
 */
const runtimeCaching: RuntimeCaching[] = [
  /**
   * ONLY REAL ANSWERS FROM OUR API (owner's rule 1, BUG-20260908-cached-response-counts-as-live-connection).
   *
   * Serwist's defaults keep the last GET of every `/api` route for a day and hand it back when the
   * network fails — and the page could not tell that copy from the server answering, so a café
   * Wi-Fi with no route out looked like a working connection. The app keeps its own copies of what
   * it showed (the data engine's snapshots, the persisted React Query cache), so the worker's are not
   * needed. This rule goes FIRST: otherwise `/api/…json` is caught by the default static-JSON rule.
   * The public shared-note API keeps the default caching — it is read without an account.
   */
  {
    matcher: ({ url }) => url.pathname.startsWith("/api/") && !url.pathname.startsWith("/api/share/"),
    handler: new NetworkOnly(),
  },
  /**
   * THE BIBLE TEXT STAYS ON THE DEVICE. A book's file never changes under its address (a new text
   * gets a new version folder, `utils/bibleTextCache.ts`), so the copy is answered first and kept
   * without expiry, in its own cache. Without this rule the default static-JSON rule would take the
   * 66 books into a 32-entry, 24-hour cache, where they would push each other out. Only a book is
   * kept: a "200" sign-in page of a hotel Wi-Fi or a JSON error must not become the book for ever.
   * The check runs here, before the write — the worker writes in the background, after it has
   * answered the page, so the page throwing a bad copy away could otherwise lose the race. A store
   * that refuses to read sends the request to the network instead of failing it.
   */
  {
    matcher: ({ url }) => url.origin === self.origin && isBibleTextPath(url.pathname),
    handler: new CacheFirst({
      cacheName: BIBLE_TEXT_CACHE,
      plugins: [{
        cacheWillUpdate: async ({ response }) => {
          if (!isBibleTextAnswer(response)) return null;
          const data: unknown = await response.clone().json().catch(() => null);
          return isBookShaped(data) ? response : null;
        },
        handlerDidError: async ({ request }) => fetch(request).catch(unavailableBibleAsset),
      }],
    }),
  },
  /*
   * THE CROSS-REFERENCE SET STAYS ON THE DEVICE, on the same terms as the text: one file per book,
   * never changed under its address (`utils/bibleCrossRefsCache.ts`), kept without expiry in its own
   * cache, and only a file shaped like the set is ever kept.
   */
  {
    matcher: ({ url }) => url.origin === self.origin && isBibleCrossRefsPath(url.pathname),
    handler: new CacheFirst({
      cacheName: BIBLE_CROSSREFS_CACHE,
      plugins: [{
        cacheWillUpdate: async ({ response }) => {
          if (!isBibleTextAnswer(response)) return null;
          const data: unknown = await response.clone().json().catch(() => null);
          return isCrossRefsShaped(data) ? response : null;
        },
        handlerDidError: async ({ request }) => fetch(request).catch(unavailableBibleAsset),
      }],
    }),
  },
  {
    matcher: ({ request }) => isRscNavigation(request, self.origin),
    handler: ({ request }) => offlineNavigation.respond(request),
  },
  {
    matcher: ({ request, url }) => request?.mode === "navigate" && url.origin === self.origin && resolveOfflineShellRoute(url.pathname) !== null,
    handler: ({ request, event, url }) => answerWithinDeadline(
      // A refused navigation preload is no answer: the network is asked directly, as Serwist does.
      Promise.resolve((event as FetchEvent).preloadResponse).catch(() => undefined).then(preloaded => preloaded ?? fetch(request)),
      async () => {
        const [response, warm] = await Promise.all([
          serwist.matchPrecache("/~offline"),
          isPreachingShellDocument(url) && offlineNavigation.hasWarmPage(url),
        ]);
        return response ? { response, deadlineMs: warm ? WARM_DOCUMENT_DEADLINE_MS : undefined } : undefined;
      },
      {
        deadlineMs: NAVIGATION_DEADLINE_MS,
        // A page of a build newer than this worker is handed over with its styles and scripts, or not at all.
        complete: answer => {
          const ready = answer.text().then(html => bringCodeOf(html, {
            origin: self.origin,
            held: address => serwist.getPrecacheKeyForUrl(address) !== undefined,
            caches: self.caches,
          }));
          // The app on the device may have answered already: the files still come, for the next try.
          event.waitUntil(ready.catch(() => undefined));
          return ready;
        },
      },
    ),
  },
  ...defaultCache.map<RuntimeCaching>(rule => {
    const prefetch = rule.handler;
    if (!(prefetch instanceof NetworkFirst) || prefetch.cacheName !== PAGES_CACHE_NAME.rscPrefetch) return rule;
    // Next can use a link's prefetch as its navigation without another Flight request.
    // Preserve Serwist's normal prefetch result and let a seen page cover a failure or deadline.
    return {
      ...rule,
      handler: options => {
        const preferred = prefetch.handle(options);
        return isRememberedPage(options.url, self.origin)
          ? offlineNavigation.respond(options.request, preferred)
          : preferred;
      },
    };
  }),
];

const serwist = new Serwist({
  precacheEntries: offlineManifest,
  precacheOptions: { plugins: [createPrecacheScriptRecovery(self.origin)] },
  skipWaiting: true,
  clientsClaim: true,
  navigationPreload: true,
  runtimeCaching,
  // Offline app-shell: when a navigation (document) request fails offline and the
  // route's HTML wasn't cached (App Router SPA-visited routes only cache RSC, not
  // the document), serve the precached /~offline shell, which boots the React app
  // from cache instead of a dead-end. /~offline is precached via
  // additionalPrecacheEntries in next.config.mjs.
  fallbacks: {
    entries: [
      {
        url: "/~offline",
        matcher: ({ request }) => request.destination === "document",
      },
    ],
  },
});

// Use Serwist's public lifecycle handlers so Firestore streams never enter its
// routing, response cloning or Cache Storage fallback. The browser handles these
// requests normally; Firestore's IndexedDB persistence and retries stay intact.
self.addEventListener("install", serwist.handleInstall);
self.addEventListener("activate", (event: ExtendableEvent) => {
  serwist.handleActivate(event);
  // Stored payloads carry the previous build id and would only be refused; the addresses are kept,
  // and the new version warms them again when a page next tells it it is seen (below).
  event.waitUntil(offlineNavigation.retire());
});
self.addEventListener("message", (event: ExtendableMessageEvent) => {
  // A page the person has seen (OfflinePageMemory) — keep its payload for offline navigations to it.
  const data = event.data as { type?: unknown; url?: unknown } | null;
  if (data?.type === OFFLINE_PAGE_SEEN && typeof data.url === "string") {
    const url = new URL(data.url);
    if (isRememberedPage(url, self.origin)) event.waitUntil(Promise.all([offlineNavigation.remember(url), offlineNavigation.rewarm()]));
    return;
  }
  serwist.handleCache(event);
});
self.addEventListener("fetch", (event: FetchEvent) => {
  if (new URL(event.request.url).hostname === "firestore.googleapis.com") return;
  serwist.handleFetch(event);
});
