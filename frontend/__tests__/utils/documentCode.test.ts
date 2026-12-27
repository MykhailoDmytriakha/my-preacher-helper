/** @jest-environment node */
import { readFileSync } from 'node:fs';

import { bringCodeOf, codeCacheOf, codeNamedBy } from '@/utils/documentCode';
import { answerWithinDeadline } from '@/utils/offlineRscNavigation';

/*
 * The owner's phone, 2026-12-27, weak signal, a few hours after a deploy: a white page with one line, «Skip to main
 * content». The small page of the new build came, its styles and scripts did not, and the app on the device stood unused.
 */
const ORIGIN = 'https://app.test';
const NEW_CSS = `${ORIGIN}/_next/static/css/new.css`;
const NEW_JS = `${ORIGIN}/_next/static/chunks/app/(pages)/sermons/%5Bid%5D/page-1.js`;
const PAGE = '<link rel="stylesheet" href="/_next/static/css/new.css"/><link rel="stylesheet" href="/_next/static/css/kept.css"/>'
  + '<script src="/_next/static/chunks/polyfills-42.js" noModule=""></script>'
  + String.raw`<script>self.__next_f.push([1,"I[1,[\"10\",\"static/chunks/app/(pages)/sermons/%5Bid%5D/page-1.js\"]]"])</script>`;

const code = (words: string) => new Response(words, { headers: { 'content-type': 'application/javascript; charset=utf-8' } });

function open(load: (request: Request) => Promise<Response>, kept = new Map<string, string>()) {
  const asked: Request[] = [];
  const caches = { open: async (name: string) => ({
    match: async (address: string) => kept.has(`${name} ${address}`) ? new Response(kept.get(`${name} ${address}`)) : undefined,
    put: async (address: string, response: Response) => { kept.set(`${name} ${address}`, await response.text()); },
  }) } as unknown as CacheStorage;
  const answer = answerWithinDeadline(Promise.resolve(new Response(PAGE)), async () => ({ response: new Response('the app on the device') }), {
    deadlineMs: 60,
    complete: async page => bringCodeOf(await page.text(), {
      origin: ORIGIN, held: address => address.endsWith('/kept.css'),
      caches, fetchFn: request => { asked.push(request); return load(request); },
    }),
  });
  return { asked, kept, words: answer.then(response => response.text()) };
}

it('reads the styles and scripts a page names, in its tags and in the data of its first render, without the polyfills', () => {
  expect(codeNamedBy(PAGE, ORIGIN).sort()).toEqual([NEW_JS, `${ORIGIN}/_next/static/css/kept.css`, NEW_CSS].sort());
});

it('opens the new page once the files the device lacks have come, asking for no file it holds', async () => {
  const { asked, kept, words } = open(async ({ url }) => code(`code of ${url}`));
  expect(await words).toBe(PAGE);
  expect([...kept]).toEqual(expect.arrayContaining([NEW_JS, NEW_CSS].map(address => [`${codeCacheOf(address)} ${address}`, `code of ${address}`])));
  expect(asked.map(({ url }) => url).sort()).toEqual([NEW_JS, NEW_CSS].sort());
});

it('opens the app on the device when the files are late, and keeps what comes later for the next try', async () => {
  let arrive!: () => void;
  const late = new Promise<void>(resolve => { arrive = resolve; });
  const { kept, words } = open(async () => { await late; return code('code'); });
  expect(await words).toBe('the app on the device');
  expect(kept.size).toBe(0);
  arrive();
  await new Promise(resolve => setTimeout(resolve, 20));
  const next = open(() => new Promise(() => undefined), kept);
  expect(await next.words).toBe(PAGE);
});

it.each([
  ['breaks off', async () => { throw new TypeError('Failed to fetch'); }],
  ['is refused', async () => new Response('gone', { status: 404 })],
  ['is a page of a gateway', async () => new Response('<html>', { headers: { 'content-type': 'text/html' } })],
])('opens the app on the device at once when a file %s', async (_how, load) => {
  const started = performance.now();
  const { kept, words } = open(load as () => Promise<Response>);
  expect(await words).toBe('the app on the device');
  expect(kept.size).toBe(0);
  expect(performance.now() - started).toBeLessThan(50);
});

it('does not ask again for a file an earlier page brought', async () => {
  const kept = new Map([NEW_JS, NEW_CSS].map(address => [`${codeCacheOf(address)} ${address}`, 'code'] as const));
  const { asked, words } = open(() => new Promise(() => undefined), new Map(kept));
  expect(await words).toBe(PAGE);
  expect(asked).toEqual([]);
});

it.each([NEW_JS, NEW_CSS])('keeps a file where the page\u2019s own request for it is looked up: %s', address => {
  // The package ships as an ES module only: its rules are read from the file the worker is built of.
  const source = readFileSync('node_modules/@serwist/next/dist/index.worker.mjs', 'utf8');
  const rules = [...source.matchAll(/matcher: \/(.+)\/i,\s+handler: new \w+\(\{\s+cacheName: "([^"]+)"/g)];
  expect(rules.find(([, pattern]) => new RegExp(pattern, 'i').test(address))?.[2]).toBe(codeCacheOf(address));
});
