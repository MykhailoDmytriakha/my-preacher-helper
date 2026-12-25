import { __resetConnectivityForTests, reportServerReachable, reportServerUnreachable } from '@/utils/connectivity';
import { __resetNewerBuildForTests, ASK_EVERY_MS, newerBuildReady, subscribeToNewerBuild } from '@/utils/newerBuild';
import { __resetReachableAgainForTests } from '@/utils/reachableAgain';

/** The owner, 2026-12-24: ask on the return to the app and every five minutes, so a deploy is not learnt a day late. */
describe('newerBuild', () => {
  const originalVersion = process.env.NEXT_PUBLIC_APP_VERSION;
  const originalFetch = global.fetch;
  let visibility: DocumentVisibilityState = 'visible';
  const fetchMock = jest.fn();
  const serves = (version: string) => fetchMock.mockResolvedValue({ ok: true, status: 200, json: async () => ({ version }) });
  const show = async (next: DocumentVisibilityState) => {
    visibility = next;
    document.dispatchEvent(new Event('visibilitychange'));
    await jest.advanceTimersByTimeAsync(0);
  };

  beforeEach(() => {
    jest.useFakeTimers();
    process.env.NEXT_PUBLIC_APP_VERSION = 'aaaaaaa';
    fetchMock.mockReset();
    serves('aaaaaaa');
    global.fetch = fetchMock as unknown as typeof fetch;
    visibility = 'visible';
    jest.spyOn(document, 'visibilityState', 'get').mockImplementation(() => visibility);
    __resetConnectivityForTests();
    __resetReachableAgainForTests();
    __resetNewerBuildForTests();
  });
  afterEach(() => {
    __resetNewerBuildForTests();
    __resetReachableAgainForTests();
    __resetConnectivityForTests();
    process.env.NEXT_PUBLIC_APP_VERSION = originalVersion;
    global.fetch = originalFetch;
    jest.restoreAllMocks();
    jest.useRealTimers();
  });

  it('asks nothing at the load, then once every five minutes on screen', async () => {
    subscribeToNewerBuild(jest.fn());
    await jest.advanceTimersByTimeAsync(ASK_EVERY_MS - 1000);
    expect(fetchMock).not.toHaveBeenCalled();
    await jest.advanceTimersByTimeAsync(1000);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    await jest.advanceTimersByTimeAsync(ASK_EVERY_MS);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('asks at once on the return to the app, and nothing while it is hidden', async () => {
    const told = jest.fn();
    subscribeToNewerBuild(told);
    await show('hidden');
    await jest.advanceTimersByTimeAsync(3 * ASK_EVERY_MS);
    expect(fetchMock).not.toHaveBeenCalled();
    serves('bbbbbbb');
    await show('visible');
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(newerBuildReady()).toBe(true);
    expect(told).toHaveBeenCalledTimes(1);
  });

  it('stops asking once a newer build is found', async () => {
    serves('bbbbbbb');
    subscribeToNewerBuild(jest.fn());
    await jest.advanceTimersByTimeAsync(ASK_EVERY_MS);
    expect(newerBuildReady()).toBe(true);
    await show('hidden');
    await show('visible');
    await jest.advanceTimersByTimeAsync(3 * ASK_EVERY_MS);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('asks again when the connection comes back after a question that did not reach', async () => {
    subscribeToNewerBuild(jest.fn());
    await show('hidden');
    fetchMock.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    await show('visible');
    expect(newerBuildReady()).toBe(false);
    serves('bbbbbbb');
    reportServerUnreachable();
    reportServerReachable();
    await jest.advanceTimersByTimeAsync(0);
    expect(newerBuildReady()).toBe(true);
  });

  it('keeps one clock for both header rows and across a remount', async () => {
    const first = subscribeToNewerBuild(jest.fn());
    const second = subscribeToNewerBuild(jest.fn());
    await jest.advanceTimersByTimeAsync(ASK_EVERY_MS - 60_000);
    first();
    second();
    subscribeToNewerBuild(jest.fn());
    await jest.advanceTimersByTimeAsync(60_000);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('asks on a wake told by focus alone, when the five minutes have passed', async () => {
    subscribeToNewerBuild(jest.fn());
    jest.setSystemTime(Date.now() + 2 * ASK_EVERY_MS); // a frozen page: the clock went on, the timers did not
    window.dispatchEvent(new Event('focus'));
    await jest.advanceTimersByTimeAsync(0);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('asks as soon as the header is back, when the question fell due without it', async () => {
    subscribeToNewerBuild(jest.fn())();
    await jest.advanceTimersByTimeAsync(2 * ASK_EVERY_MS);
    expect(fetchMock).not.toHaveBeenCalled();
    subscribeToNewerBuild(jest.fn());
    await jest.advanceTimersByTimeAsync(0);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('does not loop on a connection that keeps breaking off', async () => {
    subscribeToNewerBuild(jest.fn());
    for (let i = 0; i < 10; i += 1) {
      reportServerUnreachable();
      reportServerReachable();
      await jest.advanceTimersByTimeAsync(2000);
    }
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});
