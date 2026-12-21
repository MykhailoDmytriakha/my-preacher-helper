import { act, renderHook } from '@testing-library/react';

import { RUNNING_RESULT_CHECK_EVERY_MS, RUNNING_RESULT_CHECKS, RUNNING_RESULT_WAIT_MS, useRunningResultWait } from '@/hooks/useRunningResultWait';

/** BUG-20261221-plan-result-left-running-asks-to-check-by-hand: the screen, not the person, waits for a running answer. */
describe('useRunningResultWait', () => {
  beforeEach(() => { jest.useFakeTimers(); });
  afterEach(() => {
    jest.useRealTimers();
    Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'visible' });
  });

  it('asks at once, then a turn apart, and stops when the result is no longer running', async () => {
    const check = jest.fn().mockResolvedValue(undefined);
    const view = renderHook(({ ids }) => useRunningResultWait(ids, check), { initialProps: { ids: ['a'] } });
    await act(async () => { await jest.advanceTimersByTimeAsync(0); });
    expect(check).toHaveBeenCalledTimes(1);
    expect(view.result.current.waiting.has('a')).toBe(true);
    await act(async () => { await jest.advanceTimersByTimeAsync(RUNNING_RESULT_CHECK_EVERY_MS); });
    expect(check).toHaveBeenCalledTimes(2);
    view.rerender({ ids: [] });
    await act(async () => { await jest.advanceTimersByTimeAsync(RUNNING_RESULT_CHECK_EVERY_MS * 3); });
    expect(check).toHaveBeenCalledTimes(2);
    expect(view.result.current.waiting.size).toBe(0);
  });

  it('asks a request this screen sent and lost a turn later, not the moment it was lost', async () => {
    const check = jest.fn().mockResolvedValue(undefined);
    renderHook(() => useRunningResultWait(['mine'], check, { sentHere: id => id === 'mine' }));
    await act(async () => { await jest.advanceTimersByTimeAsync(RUNNING_RESULT_CHECK_EVERY_MS - 1); });
    expect(check).not.toHaveBeenCalled();
    await act(async () => { await jest.advanceTimersByTimeAsync(1); });
    expect(check).toHaveBeenCalledTimes(1);
  });

  it('gives the person the button once the answer stayed out of reach, and waits again when pressed', async () => {
    const check = jest.fn().mockResolvedValue(undefined);
    const view = renderHook(() => useRunningResultWait(['a'], check));
    for (let turn = 0; turn <= RUNNING_RESULT_CHECKS; turn += 1) {
      await act(async () => { await jest.advanceTimersByTimeAsync(RUNNING_RESULT_CHECK_EVERY_MS); });
    }
    expect(check).toHaveBeenCalledTimes(RUNNING_RESULT_CHECKS);
    expect(view.result.current.late.has('a')).toBe(true);
    expect(view.result.current.waiting.has('a')).toBe(false);

    act(() => { view.result.current.waitAgain('a'); });
    await act(async () => { await jest.advanceTimersByTimeAsync(0); });
    expect(check).toHaveBeenCalledTimes(RUNNING_RESULT_CHECKS + 1);
    expect(view.result.current.waiting.has('a')).toBe(true);
  });

  it('does not count a turn on which the check did not ask', async () => {
    const check = jest.fn().mockResolvedValue(false);
    const view = renderHook(() => useRunningResultWait(['a'], check));
    for (let turn = 0; turn <= RUNNING_RESULT_CHECKS + 2; turn += 1) {
      await act(async () => { await jest.advanceTimersByTimeAsync(RUNNING_RESULT_CHECK_EVERY_MS); });
    }
    expect(view.result.current.late.has('a')).toBe(false);
  });

  it('skips its turns while the tab is hidden and asks at once when it is shown again', async () => {
    const check = jest.fn().mockResolvedValue(undefined);
    renderHook(() => useRunningResultWait(['a'], check));
    await act(async () => { await jest.advanceTimersByTimeAsync(0); });
    Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'hidden' });
    await act(async () => { await jest.advanceTimersByTimeAsync(RUNNING_RESULT_CHECK_EVERY_MS * 4); });
    expect(check).toHaveBeenCalledTimes(1);
    Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'visible' });
    await act(async () => { document.dispatchEvent(new Event('visibilitychange')); await jest.advanceTimersByTimeAsync(0); });
    expect(check).toHaveBeenCalledTimes(2);
  });

  it('gives the button after two minutes even when each question takes long to answer', async () => {
    const check = jest.fn(() => new Promise<void>(done => { setTimeout(done, 60_000); }));
    const view = renderHook(() => useRunningResultWait(['a'], check));
    await act(async () => { await jest.advanceTimersByTimeAsync(RUNNING_RESULT_WAIT_MS + 70_000); });
    expect(view.result.current.late.has('a')).toBe(true);
    expect(check.mock.calls.length).toBeLessThan(5);
  });

  it('sends one question per result at a time, also when the screen re-renders with other results', async () => {
    let finish!: () => void;
    const check = jest.fn((id: string) => id === 'a' ? new Promise<void>(done => { finish = done; }) : Promise.resolve());
    const view = renderHook(({ ids }) => useRunningResultWait(ids, check), { initialProps: { ids: ['a'] } });
    await act(async () => { await jest.advanceTimersByTimeAsync(0); });
    view.rerender({ ids: ['a', 'b'] });
    await act(async () => { await jest.advanceTimersByTimeAsync(RUNNING_RESULT_CHECK_EVERY_MS * 2); });
    expect(check.mock.calls.filter(([id]) => id === 'a')).toHaveLength(1);
    await act(async () => { finish(); await jest.advanceTimersByTimeAsync(RUNNING_RESULT_CHECK_EVERY_MS); });
    expect(check.mock.calls.filter(([id]) => id === 'a')).toHaveLength(2);
  });
});
