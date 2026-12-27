/**
 * A PAGE HAS ARRIVED ONLY WITH THE CODE IT IS DRAWN BY (BUG-20261227-new-build-page-without-its-code).
 *
 * After a deploy the server answers a navigation with a page of the new build, while the device still holds the files
 * of the old one: the new worker needs a while to bring its own, minutes on a weak signal. The page itself is small and
 * comes in time; its styles and scripts are asked for afterwards, and when they do not come the person is left with
 * bare markup — one unstyled line, «Skip to main content» — although the whole app of the old build is on the device.
 *
 * So the worker reads which files the page names and brings the ones it does not hold before the page is handed over.
 * The caller puts this under the deadline of the page itself (`answerWithinDeadline`): out of time, or a file refused,
 * and the app on the device opens instead. Right after a deploy on a good network the new build opens as before.
 */

/** The page's own tags name a file by its path; Next's data for the first render, in the same markup, without `/_next/`. */
const NAMED_FILE = /static\/(?:chunks|css)\/[^"'\\?#\s<>]+\.(?:js|css)/g;
/** For browsers without modules; no browser that runs this worker asks for it. */
const NEVER_ASKED = /\/polyfills-[^/]+\.js$/;

const CODE_TYPE = /javascript|text\/css/i;

/** Where the worker's ordinary rules look for a script or a style that is not in its own set (`defaultCache` of @serwist/next). */
export const codeCacheOf = (address: string): string => (address.endsWith('.css') ? 'static-style-assets' : 'next-static-js-assets');

/** The addresses of the styles and scripts a page of this app names. */
export function codeNamedBy(html: string, origin: string): string[] {
  const addresses = new Set((html.match(NAMED_FILE) ?? []).map(file => new URL(`/_next/${file}`, origin).href));
  return [...addresses].filter(address => !NEVER_ASKED.test(address));
}

/**
 * Resolves once every file the page names is on this device, whole; rejects when one of them cannot be had.
 * `held` — the file is in this worker's own set. What comes is put where the page's own request will look for it, and
 * only then counts. The network is asked directly, never through a Serwist strategy: under a navigation's event a strategy
 * takes the preloaded page itself for the answer and would keep that HTML as the script (Codex review, 2026-12-27).
 */
export async function bringCodeOf(html: string, { origin, held, caches, fetchFn = request => fetch(request) }: {
  origin: string;
  held: (address: string) => boolean;
  caches: Pick<CacheStorage, 'open'>;
  fetchFn?: (request: Request) => Promise<Response>;
}): Promise<void> {
  await Promise.all(codeNamedBy(html, origin).filter(address => !held(address)).map(async address => {
    const cache = await caches.open(codeCacheOf(address)).catch(() => undefined);
    if (await cache?.match(address).catch(() => undefined)) return;
    const answer = await fetchFn(new Request(address));
    // A gateway can answer any address with a page of its own and a 200: kept as a script it would break every next start.
    if (!answer.ok || !CODE_TYPE.test(answer.headers.get('content-type') ?? '')) throw new Error(`The page's code was refused: ${answer.status}`);
    const kept = answer.clone();
    await answer.arrayBuffer();
    // A device with no room for it: the browser's own cache has just had the file whole.
    await cache?.put(address, kept).catch(() => undefined);
  }));
}
