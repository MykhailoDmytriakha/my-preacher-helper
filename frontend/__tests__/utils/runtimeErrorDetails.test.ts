import { runtimeErrorDetails, safeRuntimeErrorMetadata } from '@/utils/runtimeErrorDetails';

const location = { origin: 'https://example.com', pathname: '/sermons/private-id/plan/manual', search: '?source=note&planView=preaching&secret=private' };

it('identifies a production React failure and prefers its application frame', () => {
  const error = new Error('Minified React error #185; private note text');
  error.stack = 'Error: private note text\n at a (https://example.com/_next/static/chunks/123-abcdef12.js:1:22)\n at b (https://example.com/_next/static/chunks/app/plan/page-1234abcd.js?secret=private:3:44)';
  const details = runtimeErrorDetails({ error }, location, '82b5e9d');
  expect(details).toEqual({ code: 'javascript', route: location.pathname, errorType: 'Error', reactCode: 185,
    asset: 'page-1234abcd.js', line: 3, column: 44, frames: ['123-abcdef12.js:1:22', 'app/page-1234abcd.js:3:44'],
    planView: 'preaching', planSource: 'note', version: '82b5e9d' });
  expect(JSON.stringify(details)).not.toMatch(/private note text|secret=|https:/);
});

it('uses ErrorEvent coordinates and classifies Safari module failures', () => {
  expect(runtimeErrorDetails({ message: 'Importing a module script failed.', filename: 'https://example.com/_next/static/chunks/webpack-1234abcd.js', lineno: 1, colno: 20 }, location, 'dev'))
    .toEqual(expect.objectContaining({ code: 'chunk-load', asset: 'webpack-1234abcd.js', line: 1, column: 20 }));
});

it('omits foreign scripts, arbitrary filenames, user text and invalid metadata', () => {
  const error = Object.assign(new Error('private'), { name: 'private-name', stack: 'Error: private\n at x (https://foreign.example/_next/static/chunks/page-1234abcd.js:1:2)' });
  const details = runtimeErrorDetails({ error, filename: 'https://example.com/uploads/private-person.js', lineno: 1, colno: 2 }, { ...location, search: '?planView=private', pathname: '/dashboard' }, 'private-version');
  expect(details).toEqual({ code: 'javascript', route: '/dashboard' });
  expect(safeRuntimeErrorMetadata({ asset: 'private-person.js', errorType: 'private', line: Infinity, column: -1, reactCode: 3.2, planView: 'private', planSource: 'private', version: 'private' })).toEqual({});
});

const CHUNKS = 'https://example.com/_next/static/chunks';
const PAGE = `${CHUNKS}/app/(pages)/(private)/sermons/%5Bid%5D/structure/page-0123abcd.js`;

it('reads a frame of a page whose chunk lives under route-group folders, as Chrome and as Safari write it', () => {
  const chrome = Object.assign(new Error('Minified React error #185'), {
    stack: `Error: Minified React error #185\n    at t7 (${CHUNKS}/4bd1b696-182b6b13.js:1:30831)\n    at Object.set (${PAGE}:1:5120)` });
  const safari = Object.assign(new Error('Minified React error #185'), {
    stack: `t7@${CHUNKS}/4bd1b696-182b6b13.js:1:30831\nset@${PAGE}:1:5120\n@${PAGE}:1:7001` });
  const at = { origin: 'https://example.com', pathname: '/sermons/private-id/structure', search: '' };
  expect(runtimeErrorDetails({ error: chrome }, at, '682b20d')).toEqual(expect.objectContaining({
    asset: 'page-0123abcd.js', line: 1, column: 5120, frames: ['4bd1b696-182b6b13.js:1:30831', 'app/page-0123abcd.js:1:5120'] }));
  expect(runtimeErrorDetails({ error: safari }, at, '682b20d').frames)
    .toEqual(['4bd1b696-182b6b13.js:1:30831', 'app/page-0123abcd.js:1:5120', 'app/page-0123abcd.js:1:7001']);
});

it('keeps the caller of a deep chain: the innermost frames, then only those outside the chunk that raised the error', () => {
  const react = Array.from({ length: 30 }, (_, index) => `    at r${index} (${CHUNKS}/4bd1b696-182b6b13.js:1:${1000 + index})`);
  const stack = ['Error: x', ...react.slice(0, 12), `    at emit (${CHUNKS}/5120-9f8e7d6c.js:1:777)`, `    at emit (${CHUNKS}/5120-9f8e7d6c.js:1:777)`,
    ...react.slice(12), `    at page (${PAGE}:2:9)`].join('\n');
  const { frames } = runtimeErrorDetails({ error: Object.assign(new Error('x'), { stack }) }, { origin: 'https://example.com', pathname: '/dashboard', search: '' }, 'dev');
  expect(frames).toEqual([
    ...Array.from({ length: 6 }, (_, index) => `4bd1b696-182b6b13.js:1:${1000 + index}`),
    '5120-9f8e7d6c.js:1:777', 'app/page-0123abcd.js:2:9',
  ]);
});

it('keeps only well-formed build coordinates of a stored chain, and no more than sixteen', () => {
  const many = Array.from({ length: 40 }, (_, index) => `123-abcdef12.js:1:${index}`);
  expect(safeRuntimeErrorMetadata({ frames: ['app/page-1234abcd.js:3:44', 'private-person.js:1:2', 'https://example.com/a.js:1:2', 'page-1234abcd.js:x:2', 7 as unknown as string] }))
    .toEqual({ frames: ['app/page-1234abcd.js:3:44'] });
  expect(safeRuntimeErrorMetadata({ frames: many }).frames).toEqual(many.slice(0, 16));
  expect(safeRuntimeErrorMetadata({ frames: 'app/page-1234abcd.js:3:44' as unknown as string[] })).toEqual({});
});

it('reads only frame lines: the words of an error never pass for a frame, in Chrome or in Safari', () => {
  const at = { origin: 'https://example.com', pathname: '/dashboard', search: '' };
  const chrome = Object.assign(new Error('x'), {
    stack: `Error: the note says ${CHUNKS}/decafbad.js:2:3\nand more words ${CHUNKS}/deadbeef.js:4:5\n    at real (${CHUNKS}/123-abcdef12.js:1:22)` });
  expect(runtimeErrorDetails({ error: chrome }, at, 'dev').frames).toEqual(['123-abcdef12.js:1:22']);
  const safari = Object.assign(new Error('x'), { stack: `words of somebody ${CHUNKS}/decafbad.js:2:3\nreal@${CHUNKS}/123-abcdef12.js:1:22\n${CHUNKS}/5120.0123abcd.js:7:8` });
  expect(runtimeErrorDetails({ error: safari }, at, 'dev').frames).toEqual(['123-abcdef12.js:1:22', '5120.0123abcd.js:7:8']);
});

it('knows the names a production build gives its chunks, and no others', () => {
  const frames = ['5120.0123abcd.js:1:2', 'error-0123abcd.js:1:2', 'global-error-0123abcd.js:1:2', 'loading-0123abcd.js:1:2', 'main-0123abcd.js:1:2', 'app/page-0123abcd.js:1:2'];
  expect(safeRuntimeErrorMetadata({ frames })).toEqual({ frames });
  expect(safeRuntimeErrorMetadata({ frames: ['route-0123abcd.js:1:2', 'sermon-0123abcd.js:1:2', '5120.0123abcd.mjs:1:2', '../0123abcd.js:1:2'] })).toEqual({});
});

it('bounds a stored coordinate the way a read one is bounded, and a stack it is given', () => {
  expect(safeRuntimeErrorMetadata({ frames: ['123-abcdef12.js:99999999:1', '123-abcdef12.js:1:99999999', '123-abcdef12.js:10000000:10000000'] }))
    .toEqual({ frames: ['123-abcdef12.js:10000000:10000000'] });
  const at = { origin: 'https://example.com', pathname: '/dashboard', search: '' };
  const endless = `    at a (${`${CHUNKS}/123-abcdef12.js `.repeat(4000)}:1:2)`;
  const many = Array.from({ length: 5000 }, (_, index) => `    at f (${CHUNKS}/123-abcdef12.js:1:${index})`).join('\n');
  const started = Date.now();
  expect(runtimeErrorDetails({ error: Object.assign(new Error('x'), { stack: `Error: x\n${endless}\n    at real (${CHUNKS}/123-abcdef12.js:3:4)` }) }, at, 'dev').frames)
    .toEqual(['123-abcdef12.js:3:4']);
  // Five thousand frames of one chunk: the innermost six stand for it.
  expect(runtimeErrorDetails({ error: Object.assign(new Error('x'), { stack: `Error: x\n${many}` }) }, at, 'dev').frames).toHaveLength(6);
  expect(Date.now() - started).toBeLessThan(500);
});
