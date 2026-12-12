import { act, renderHook } from '@testing-library/react';

import { useLocalDayKey } from '@/hooks/useLocalDayKey';

describe('the device day a screen calls «today»', () => {
  afterEach(() => jest.useRealTimers());

  it('turns to the next day at local midnight, with no reload', () => {
    jest.useFakeTimers();
    jest.setSystemTime(new Date(2026, 11, 10, 23, 59, 0));
    const { result } = renderHook(() => useLocalDayKey());
    expect(result.current).toBe('2026-12-10');
    act(() => { jest.advanceTimersByTime(2 * 60 * 1000); });
    expect(result.current).toBe('2026-12-11');
  });

  it('catches up when the page comes back into sight after the timer slept', () => {
    jest.useFakeTimers();
    jest.setSystemTime(new Date(2026, 11, 10, 22, 0, 0));
    const { result } = renderHook(() => useLocalDayKey());
    jest.setSystemTime(new Date(2026, 11, 11, 7, 0, 0));
    act(() => { document.dispatchEvent(new Event('visibilitychange')); });
    expect(result.current).toBe('2026-12-11');
  });
});
