/**
 * Safari may clear a site's storage when the disk is short, and with it the second copy of the app's records and the pages kept
 * for reading offline. It promises not to only to an app opened from its icon (iPadOS 26.1, 2026-12-27).
 */
const setStorage = (value: unknown) => Object.defineProperty(navigator, 'storage', { configurable: true, value });
const opened = (from: 'icon' | 'tab') => Object.defineProperty(navigator, 'standalone', { configurable: true, value: from === 'icon' });
let keep: typeof import('@/utils/keepStorage');
let diagnostics: typeof import('@/utils/appDiagnostics');
const promise = () => (diagnostics.buildDiagnosticReport() as unknown as { storagePromise: { for: string; at: string; answer: string } | null }).storagePromise;
const events = () => diagnostics.diagnosticEvents().filter(({ name }) => name === 'storage-promise').map(({ data }) => data);

beforeEach(() => {
  jest.resetModules();
  jest.useFakeTimers();
  window.localStorage.clear();
  window.matchMedia = jest.fn(() => ({ matches: false })) as unknown as typeof window.matchMedia;
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  diagnostics = require('@/utils/appDiagnostics');
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  keep = require('@/utils/keepStorage');
});
afterEach(() => {
  jest.useRealTimers();
  Reflect.deleteProperty(navigator, 'storage');
  Reflect.deleteProperty(navigator, 'standalone');
  Reflect.deleteProperty(navigator, 'userAgent');
});

it.each<[string, () => Promise<boolean>, string]>([
  ['promised', async () => true, 'granted'],
  ['refused', async () => false, 'refused'],
  ['broken', () => Promise.reject(new Error('no')), 'failed'],
])('opened from the icon it asks once the screen is up, and tells the answer: %s', async (_, answer, said) => {
  opened('icon');
  const persist = jest.fn(answer);
  setStorage({ persisted: async () => false, persist });
  keep.askAtLaunch();
  expect(persist).not.toHaveBeenCalled();
  expect(promise()).toBeNull();
  await jest.advanceTimersByTimeAsync(3000);
  expect(persist).toHaveBeenCalledTimes(1);
  expect(promise()).toEqual({ for: 'launch', at: expect.stringMatching(/^\d{4}-/), answer: said });
  expect(events()).toEqual([{ source: 'launch', result: said }]);
});

it('does not ask again what is promised already, and lives without the request at all', async () => {
  opened('icon');
  const persist = jest.fn();
  setStorage({ persisted: async () => true, persist });
  keep.askAtLaunch();
  await jest.advanceTimersByTimeAsync(3000);
  expect(persist).not.toHaveBeenCalled();
  expect(promise()?.answer).toBe('already');
  setStorage(undefined);
  keep.askAtLaunch();
  await jest.advanceTimersByTimeAsync(3000);
  expect(promise()?.answer).toBe('unsupported');
  // Nothing was asked: the log is not filled with it at each launch.
  expect(events()).toEqual([]);
});

it('a browser that never answers is told as waiting and holds nothing', async () => {
  opened('icon');
  setStorage({ persisted: async () => false, persist: () => new Promise(() => undefined) });
  keep.askAtLaunch();
  await jest.advanceTimersByTimeAsync(60_000);
  expect(promise()?.answer).toBe('waiting');
});

it('a tab is not asked in, nor a browser that would put the question to the person', async () => {
  const persist = jest.fn(async () => true);
  setStorage({ persisted: async () => false, persist });
  opened('tab');
  keep.askAtLaunch();
  await jest.advanceTimersByTimeAsync(3000);
  opened('icon');
  Object.defineProperty(navigator, 'userAgent', { configurable: true, value: 'Mozilla/5.0 (Android 16; Mobile; rv:148.0) Gecko/148.0 Firefox/148.0' });
  keep.askAtLaunch();
  await jest.advanceTimersByTimeAsync(3000);
  expect(persist).not.toHaveBeenCalled();
  expect(promise()).toBeNull();
});

it('work kept only here still asks, in a tab too', async () => {
  opened('tab');
  setStorage({ persisted: async () => false, persist: async () => false });
  keep.askToKeepStorage();
  await jest.advanceTimersByTimeAsync(0);
  expect(promise()).toMatchObject({ for: 'work', answer: 'refused' });
});

it('asked for work while the browser is still thinking, the launch does not ask over it', async () => {
  opened('icon');
  let answer: (kept: boolean) => void = () => undefined;
  const persist = jest.fn(() => new Promise<boolean>((resolve) => { answer = resolve; }));
  setStorage({ persisted: async () => false, persist });
  keep.askAtLaunch();
  keep.askToKeepStorage();
  await jest.advanceTimersByTimeAsync(3000);
  expect(persist).toHaveBeenCalledTimes(1);
  answer(true);
  await jest.advanceTimersByTimeAsync(0);
  expect(promise()).toMatchObject({ for: 'work', answer: 'granted' });
});
