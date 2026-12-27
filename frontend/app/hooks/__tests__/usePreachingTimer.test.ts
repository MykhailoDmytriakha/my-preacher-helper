import { renderHook, act } from '@testing-library/react';

import { usePreachingTimer } from '@/hooks/usePreachingTimer';
import { preachingClock } from '@/utils/preachingClock';

describe('usePreachingTimer', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    jest.clearAllTimers();
    localStorage.clear();
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('should initialize with default state', () => {
    const { result } = renderHook(() => usePreachingTimer());

    expect(result.current.timerState.status).toBe('idle');
    expect(result.current.timerState.isRunning).toBe(false);
    expect(result.current.timerState.isPaused).toBe(false);
    expect(result.current.timerState.isFinished).toBe(false);
    expect(result.current.timerState.currentPhase).toBe('introduction');
    expect(result.current.timerState.timeRemaining).toBe(1200); // 20 minutes
  });

  it('should start timer', () => {
    const { result } = renderHook(() => usePreachingTimer());

    act(() => {
      result.current.actions.start();
    });

    expect(result.current.timerState.status).toBe('running');
    expect(result.current.timerState.isRunning).toBe(true);
    expect(result.current.timerState.isPaused).toBe(false);
  });

  it('should pause timer', () => {
    const { result } = renderHook(() => usePreachingTimer());

    act(() => {
      result.current.actions.start();
      result.current.actions.pause();
    });

    expect(result.current.timerState.status).toBe('paused');
    expect(result.current.timerState.isRunning).toBe(false);
    expect(result.current.timerState.isPaused).toBe(true);
  });

  it('should resume timer', () => {
    const { result } = renderHook(() => usePreachingTimer());

    act(() => {
      result.current.actions.start();
      result.current.actions.pause();
      result.current.actions.resume();
    });

    expect(result.current.timerState.status).toBe('running');
    expect(result.current.timerState.isRunning).toBe(true);
    expect(result.current.timerState.isPaused).toBe(false);
  });

  it('should stop timer', () => {
    const { result } = renderHook(() => usePreachingTimer());

    act(() => {
      result.current.actions.start();
      result.current.actions.stop();
    });

    expect(result.current.timerState.status).toBe('idle');
    expect(result.current.timerState.isRunning).toBe(false);
    expect(result.current.timerState.isPaused).toBe(false);
    expect(result.current.timerState.timeRemaining).toBe(1200); // Reset to initial
  });

  it('should countdown time', () => {
    const { result } = renderHook(() => usePreachingTimer());

    act(() => {
      result.current.actions.start();
    });

    // Fast-forward 5 seconds
    act(() => {
      jest.advanceTimersByTime(5000);
    });

    expect(result.current.timerState.timeRemaining).toBe(1195); // 1200 - 5
  });

  it('should transition phases correctly', () => {
    const { result } = renderHook(() => usePreachingTimer());

    act(() => {
      result.current.actions.start();
    });

    // Introduction phase: 0-240 seconds (20% of 1200)
    expect(result.current.timerState.currentPhase).toBe('introduction');

    // Fast-forward to main phase (241+ seconds)
    act(() => {
      jest.advanceTimersByTime(241000); // 241 seconds
    });

    expect(result.current.timerState.currentPhase).toBe('main');

    // Fast-forward to conclusion phase (961+ seconds)
    act(() => {
      jest.advanceTimersByTime(720000); // Additional 720 seconds (total 961)
    });

    expect(result.current.timerState.currentPhase).toBe('conclusion');
  });

  it('should finish timer', () => {
    const { result } = renderHook(() => usePreachingTimer());

    act(() => {
      result.current.actions.start();
    });

    // Fast-forward to end
    act(() => {
      jest.advanceTimersByTime(1200000); // 1200 seconds = 20 minutes
    });

    expect(result.current.timerState.status).toBe('finished');
    expect(result.current.timerState.isFinished).toBe(true);
    expect(result.current.timerState.timeRemaining).toBe(0);
  });

  it('should format display time correctly', () => {
    const { result } = renderHook(() => usePreachingTimer());

    act(() => {
      result.current.actions.start();
    });

    // Check initial time
    expect(result.current.visualState.displayTime).toBe('20:00'); // 1200 seconds = 20:00

    // Fast-forward 65 seconds
    act(() => {
      jest.advanceTimersByTime(65000);
    });

    expect(result.current.visualState.displayTime).toBe('18:55'); // 1200 - 65 = 1135 seconds = 18:55
  });

  it('should calculate progress correctly', () => {
    const { result } = renderHook(() => usePreachingTimer());

    act(() => {
      result.current.actions.start();
    });

    // Check initial progress
    expect(result.current.progress.totalProgress).toBe(0);
    expect(result.current.progress.phaseProgress).toBe(0);

    // Fast-forward 60 seconds (1 minute = 5% of 20 minutes)
    act(() => {
      jest.advanceTimersByTime(60000);
    });

    expect(result.current.progress.totalProgress).toBeCloseTo(0.05, 2); // 5%
    expect(result.current.progress.phaseProgress).toBeCloseTo(0.05 / 0.2, 2); // 25% through intro phase
  });

  it('should reset timer', () => {
    const { result } = renderHook(() => usePreachingTimer());

    act(() => {
      result.current.actions.start();
      jest.advanceTimersByTime(10000); // 10 seconds
      result.current.actions.reset();
    });

    expect(result.current.timerState.status).toBe('idle');
    expect(result.current.timerState.timeRemaining).toBe(1200);
    expect(result.current.timerState.currentPhase).toBe('introduction');
  });

  it('should skip to next phase and jump time', () => {
    const { result } = renderHook(() => usePreachingTimer());

    act(() => {
      result.current.actions.start();
    });

    // Initially in introduction phase
    expect(result.current.timerState.currentPhase).toBe('introduction');
    expect(result.current.timerState.timeRemaining).toBe(1200); // total duration

    // Skip from introduction to main phase
    act(() => {
      result.current.actions.skip();
    });

    expect(result.current.timerState.currentPhase).toBe('main');
    // After skipping from intro to main, should give full remaining time (main + conclusion)
    expect(result.current.timerState.timeRemaining).toBe(960); // 1200 - 240 (elapsed)

    // Skip from main to conclusion phase
    act(() => {
      result.current.actions.skip();
    });

    expect(result.current.timerState.currentPhase).toBe('conclusion');
    // After skipping from main to conclusion, should give conclusion duration
    expect(result.current.timerState.timeRemaining).toBe(240); // conclusion duration

    // Skip from conclusion finishes the timer immediately
    act(() => {
      result.current.actions.skip();
    });

    expect(result.current.timerState.status).toBe('finished');
    expect(result.current.timerState.isFinished).toBe(true);
    expect(result.current.timerState.timeRemaining).toBe(0);
    expect(result.current.timerState.currentPhase).toBe('finished');
  });

  it('should skip correctly from middle of main phase', () => {
    const { result } = renderHook(() => usePreachingTimer());

    act(() => {
      result.current.actions.start();
    });

    // Skip from introduction to main first
    act(() => {
      result.current.actions.skip();
    });

    expect(result.current.timerState.currentPhase).toBe('main');
    expect(result.current.timerState.timeRemaining).toBe(960); // total remaining after skip to main

    // Simulate some time passing in main phase (user sees main phase)
    act(() => {
      jest.advanceTimersByTime(200000); // 200 seconds
    });

    // Should still be in main phase with less time remaining
    expect(result.current.timerState.currentPhase).toBe('main');
    expect(result.current.timerState.timeRemaining).toBe(760); // 960 - 200

    // Now skip from main to conclusion - should give full conclusion duration and reset progress
    act(() => {
      result.current.actions.skip();
    });

    expect(result.current.timerState.currentPhase).toBe('conclusion');
    expect(result.current.timerState.timeRemaining).toBe(240); // total remaining after skip to conclusion (1200 - 240 - 720)
  });

  it('should handle skip correctly when timer has been running for extended time', () => {
    const { result } = renderHook(() => usePreachingTimer());

    act(() => {
      result.current.actions.start();
    });

    // Skip to main phase
    act(() => {
      result.current.actions.skip();
    });

    expect(result.current.timerState.currentPhase).toBe('main');
    expect(result.current.timerState.timeRemaining).toBe(960);

    // Let significant time pass (still within main phase time limit)
    act(() => {
      jest.advanceTimersByTime(600000); // 600 seconds - should still be in main phase
    });

    // Should still be in main phase with remaining time
    expect(result.current.timerState.currentPhase).toBe('main');
    expect(result.current.timerState.timeRemaining).toBe(360); // 960 - 600

    // Skip should still work and give full conclusion duration
    act(() => {
      result.current.actions.skip();
    });

    expect(result.current.timerState.currentPhase).toBe('conclusion');
    expect(result.current.timerState.timeRemaining).toBe(240); // total remaining after skip to conclusion
  });

  it('should handle skip correctly even when currentPhase is auto-updated to conclusion', () => {
    const { result } = renderHook(() => usePreachingTimer());

    act(() => {
      result.current.actions.start();
    });

    // Simulate being in main phase but currentPhase auto-updated to conclusion due to elapsed time
    // This can happen if timer runs long enough that calculateCurrentPhase returns 'conclusion'
    // but user still sees main phase visually

    // Fast-forward to a time when we're still in main phase by timeRemaining,
    // but calculateCurrentPhase would return 'conclusion' (after 960+ seconds)
    act(() => {
      jest.advanceTimersByTime(961000); // 961 seconds - past the main phase threshold
    });

    // At this point, currentPhase should be 'conclusion' due to auto-update,
    // but if we were still in main phase visually, skip should still work correctly
    expect(result.current.timerState.currentPhase).toBe('conclusion');

    // But skip from what should be main phase should still go to conclusion with full time
    // Since calculateCurrentPhase determines we're in conclusion, skip should finish the timer
    act(() => {
      result.current.actions.skip();
    });

    expect(result.current.timerState.status).toBe('finished');
    expect(result.current.timerState.isFinished).toBe(true);
    expect(result.current.timerState.timeRemaining).toBe(0);
  });

  it('should set phase durations and switch to sections mode', () => {
    const { result } = renderHook(() => usePreachingTimer());

    act(() => {
      result.current.actions.setPhaseDurations({
        introduction: 120,
        main: 600,
        conclusion: 180
      });
    });

    expect(result.current.settings.mode).toBe('sections');
    expect(result.current.settings.phaseDurations).toEqual({ introduction: 120, main: 600, conclusion: 180 });
    expect(result.current.settings.totalDuration).toBe(900);
    expect(result.current.timerState.timeRemaining).toBe(900);
  });

  it('should calculate phaseProgressByPhase for custom durations', () => {
    const { result } = renderHook(() => usePreachingTimer());

    act(() => {
      result.current.actions.setPhaseDurations({
        introduction: 60,
        main: 120,
        conclusion: 60
      });
      result.current.actions.start();
    });

    act(() => {
      jest.advanceTimersByTime(30000);
    });

    expect(result.current.progress.phaseProgressByPhase.introduction).toBeCloseTo(0.5, 2);
    expect(result.current.progress.phaseProgressByPhase.main).toBe(0);
    expect(result.current.progress.phaseProgressByPhase.conclusion).toBe(0);

    act(() => {
      jest.advanceTimersByTime(60000);
    });

    expect(result.current.progress.phaseProgressByPhase.introduction).toBe(1);
    expect(result.current.progress.phaseProgressByPhase.main).toBeCloseTo(0.25, 2);
  });

  it('should reset to total mode after setting total duration', () => {
    const { result } = renderHook(() => usePreachingTimer());

    act(() => {
      result.current.actions.setPhaseDurations({
        introduction: 120,
        main: 600,
        conclusion: 180
      });
    });

    act(() => {
      result.current.actions.setDuration(1200);
    });

    expect(result.current.settings.mode).toBe('total');
    expect(result.current.settings.totalDuration).toBe(1200);
  });

  it('handles localStorage read errors without crashing', () => {
    const warnSpy = jest.spyOn(console, 'warn').mockImplementation(() => {});
    const getItemSpy = jest.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('read-fail');
    });

    const { result } = renderHook(() => usePreachingTimer());

    expect(result.current.settings.mode).toBe('total');

    getItemSpy.mockRestore();
    warnSpy.mockRestore();
  });

  it('defaults to total mode when localStorage is unavailable', () => {
    const originalLocalStorage = window.localStorage;
    Object.defineProperty(window, 'localStorage', {
      value: undefined,
      configurable: true,
      writable: true,
    });

    const { result } = renderHook(() => usePreachingTimer());

    expect(result.current.settings.mode).toBe('total');

    Object.defineProperty(window, 'localStorage', {
      value: originalLocalStorage,
      configurable: true,
      writable: true,
    });
  });

  it('handles invalid stored phase durations', () => {
    const warnSpy = jest.spyOn(console, 'warn').mockImplementation(() => {});
    localStorage.setItem('preaching-timer-phase-durations', '{invalid-json');
    localStorage.setItem('preaching-timer-mode', 'sections');

    const { result } = renderHook(() => usePreachingTimer());

    expect(result.current.settings.mode).toBe('total');

    warnSpy.mockRestore();
  });

  it('guards against setDuration and setPhaseDurations while running', () => {
    const { result } = renderHook(() => usePreachingTimer());

    act(() => {
      result.current.actions.start();
    });

    const originalTotal = result.current.settings.totalDuration;
    const originalMode = result.current.settings.mode;

    act(() => {
      result.current.actions.setDuration(600);
      result.current.actions.setPhaseDurations({ introduction: 60, main: 60, conclusion: 60 });
    });

    expect(result.current.settings.totalDuration).toBe(originalTotal);
    expect(result.current.settings.mode).toBe(originalMode);
  });

  it('ignores invalid phase duration inputs', () => {
    const { result } = renderHook(() => usePreachingTimer());

    act(() => {
      result.current.actions.setPhaseDurations({ introduction: -1, main: 10, conclusion: 10 });
    });

    expect(result.current.settings.mode).toBe('total');
    expect(result.current.settings.totalDuration).toBe(1200);
  });

  it('treats zero-duration phases as completed when elapsed passes start', () => {
    const { result } = renderHook(() => usePreachingTimer());

    act(() => {
      result.current.actions.setPhaseDurations({ introduction: 0, main: 60, conclusion: 0 });
      result.current.actions.start();
    });

    expect(result.current.progress.phaseProgressByPhase.introduction).toBe(1);
    expect(result.current.progress.phaseProgressByPhase.main).toBe(0);

    act(() => {
      jest.advanceTimersByTime(60000);
    });

    expect(result.current.progress.phaseProgressByPhase.conclusion).toBe(1);
  });

  it('handles localStorage write errors for mode and phase durations', () => {
    const warnSpy = jest.spyOn(console, 'warn').mockImplementation(() => {});
    const setItemSpy = jest.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('write-fail');
    });

    const { result } = renderHook(() => usePreachingTimer());

    act(() => {
      result.current.actions.setDuration(600);
      result.current.actions.setPhaseDurations({ introduction: 60, main: 60, conclusion: 60 });
    });

    setItemSpy.mockRestore();
    warnSpy.mockRestore();
  });
});

describe('a count that outlives its screen (BUG-20261227-preaching-timer-lost-on-reload)', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    jest.setSystemTime(new Date('2026-12-27T10:00:00'));
    localStorage.clear();
    preachingClock.resetForTests();
  });
  afterEach(() => jest.useRealTimers());

  const MINUTE = 60_000;
  const open = (sermonId = 'sermon-1') => renderHook(() => usePreachingTimer(undefined, undefined, sermonId));
  const pass = (ms: number) => act(() => { jest.advanceTimersByTime(ms); });
  /** The page is loaded again: its memory is gone, the device keeps what was written. */
  const reload = (screen: { unmount: () => void }, away = 0, sermonId = 'sermon-1') => {
    screen.unmount();
    preachingClock.resetForTests();
    jest.setSystemTime(Date.now() + away);
    return open(sermonId);
  };
  const shown = (screen: ReturnType<typeof open>) => screen.result.current;

  it('goes on from the same place, the time away counted, and keeps ticking', () => {
    let screen = open();
    act(() => shown(screen).actions.start());
    pass(5 * MINUTE);
    screen = reload(screen, 10_000);
    expect(shown(screen).timerState).toMatchObject({ status: 'running', timeRemaining: 1200 - 310, currentPhase: 'main' });
    expect(shown(screen).progress.phaseProgressByPhase.introduction).toBe(1);
    pass(2000);
    expect(shown(screen).timerState.timeRemaining).toBe(1200 - 312);
  });

  it('keeps a pause a pause, and goes on from it', () => {
    let screen = open();
    act(() => shown(screen).actions.start());
    pass(3 * MINUTE);
    act(() => shown(screen).actions.pause());
    screen = reload(screen, 4 * MINUTE);
    expect(shown(screen).timerState).toMatchObject({ status: 'paused', isRunning: false, timeRemaining: 1200 - 180 });
    expect(shown(screen).progress.timeElapsed).toBe(180);
    act(() => shown(screen).actions.resume());
    pass(1000);
    expect(shown(screen).timerState).toMatchObject({ status: 'running', timeRemaining: 1200 - 181 });
  });

  it('keeps the time chosen for this sermon, not the one chosen later', () => {
    let screen = open();
    act(() => shown(screen).actions.setPhaseDurations({ introduction: 60, main: 600, conclusion: 60 }));
    act(() => shown(screen).actions.start());
    pass(MINUTE);
    localStorage.setItem('preaching-timer-duration', '3000');
    localStorage.setItem('preaching-timer-mode', 'total');
    screen = reload(screen);
    expect(shown(screen).settings.phaseDurations).toEqual({ introduction: 60, main: 600, conclusion: 60 });
    expect(shown(screen).timerState).toMatchObject({ timeRemaining: 660, currentPhase: 'main' });
  });

  it('comes back past the end without the signal of the end, and stops where it always does', () => {
    let screen = open();
    act(() => shown(screen).actions.start());
    pass(MINUTE);
    screen = reload(screen, 20 * MINUTE);
    expect(shown(screen).timerState).toMatchObject({ status: 'finished', isRunning: true, isFinished: true, timeRemaining: -60 });
    pass(5 * MINUTE);
    expect(shown(screen).timerState).toMatchObject({ timeRemaining: -300, isRunning: false });
    screen = reload(screen);
    expect(shown(screen).timerState).toMatchObject({ status: 'idle', timeRemaining: 1200 });
  });

  it.each([
    ['another sermon', 0, 'sermon-2', false],
    ['the same sermon another day', 24 * 60 * MINUTE, 'sermon-1', false],
    ['the same sermon long after a pause', 61 * MINUTE, 'sermon-1', true],
    ['a device clock set back', -10 * MINUTE, 'sermon-1', false],
  ])('begins anew: %s', (_, away, sermonId, paused) => {
    let screen = open();
    act(() => shown(screen).actions.start());
    pass(MINUTE);
    if (paused) act(() => shown(screen).actions.pause());
    screen = reload(screen, away, sermonId);
    expect(shown(screen).timerState).toMatchObject({ status: 'idle', timeRemaining: 1200, currentPhase: 'introduction' });
  });

  it.each(['stop', 'reset'] as const)('begins anew after %s', (action) => {
    let screen = open();
    act(() => shown(screen).actions.start());
    pass(MINUTE);
    act(() => shown(screen).actions[action]());
    screen = reload(screen);
    expect(shown(screen).timerState).toMatchObject({ status: 'idle', timeRemaining: 1200 });
  });

  it('is not let go by another sermon looked at meanwhile', () => {
    let screen = open();
    act(() => shown(screen).actions.start());
    pass(MINUTE);
    screen = reload(screen, 0, 'sermon-2');
    screen = reload(screen);
    expect(shown(screen).timerState).toMatchObject({ status: 'running', timeRemaining: 1140 });
  });

  it('a part skipped on pause begins whole when the count goes on', () => {
    const screen = open();
    act(() => shown(screen).actions.start());
    pass(MINUTE);
    act(() => shown(screen).actions.pause());
    pass(30_000);
    act(() => shown(screen).actions.skip());
    pass(30_000);
    act(() => shown(screen).actions.resume());
    pass(1000);
    expect(shown(screen).timerState).toMatchObject({ currentPhase: 'main', timeRemaining: 1200 - 240 - 1 });
  });

  it('takes the count up when the device answers after the screen is drawn, unless the person has begun', () => {
    let screen = open();
    act(() => shown(screen).actions.start());
    pass(MINUTE);
    const record = localStorage.getItem('preaching:clock')!;
    const forgets = () => { screen.unmount(); localStorage.clear(); preachingClock.resetForTests(); screen = open(); };
    const answers = () => act(() => {
      localStorage.setItem('preaching:clock', record);
      window.dispatchEvent(new StorageEvent('storage', { key: 'preaching:clock', newValue: record, storageArea: window.localStorage }));
    });
    forgets();
    expect(shown(screen).timerState.status).toBe('idle');
    answers();
    expect(shown(screen).timerState).toMatchObject({ status: 'running', timeRemaining: 1140 });

    forgets();
    act(() => shown(screen).actions.start());
    answers();
    expect(shown(screen).timerState).toMatchObject({ status: 'running', timeRemaining: 1200 });
  });

  it('follows a later pause or stop the device answers with, and opening the screen writes nothing', () => {
    let screen = open();
    act(() => shown(screen).actions.start());
    pass(MINUTE);
    const running = localStorage.getItem('preaching:clock')!;
    act(() => shown(screen).actions.pause());
    const paused = localStorage.getItem('preaching:clock')!;
    act(() => shown(screen).actions.stop());
    const stopped = localStorage.getItem('preaching:clock')!;
    for (const [later, seen] of [[paused, { status: 'paused', timeRemaining: 1140 }], [stopped, { status: 'idle', timeRemaining: 1200 }]] as const) {
      screen.unmount();
      preachingClock.resetForTests();
      localStorage.setItem('preaching:clock', running); // the storage went back to an older record
      screen = open();
      expect(shown(screen).timerState).toMatchObject({ status: 'running', timeRemaining: 1140 });
      expect(localStorage.getItem('preaching:clock')).toBe(running);
      act(() => {
        localStorage.setItem('preaching:clock', later);
        window.dispatchEvent(new StorageEvent('storage', { key: 'preaching:clock', newValue: later, storageArea: window.localStorage }));
      });
      expect(shown(screen).timerState).toMatchObject(seen);
      expect(localStorage.getItem('preaching:clock')).toBe(later);
    }
  });

  it('gives back the time chosen here once a count taken up from the device is stopped', () => {
    let screen = open();
    act(() => shown(screen).actions.start());
    pass(MINUTE);
    localStorage.setItem('preaching-timer-duration', '900');
    screen = reload(screen);
    expect(shown(screen).timerState.timeRemaining).toBe(1140);
    act(() => shown(screen).actions.stop());
    expect(shown(screen).timerState).toMatchObject({ status: 'idle', timeRemaining: 900 });
  });

  it('is over, whatever is pressed first, when the app wakes after the overtime', () => {
    let screen = open();
    act(() => shown(screen).actions.start());
    jest.setSystemTime(Date.now() + 1501_000); // asleep: no tick came
    act(() => shown(screen).actions.pause());
    expect(shown(screen).timerState).toMatchObject({ status: 'finished', isRunning: false, isPaused: false, timeRemaining: -300 });
    screen = reload(screen);
    expect(shown(screen).timerState).toMatchObject({ status: 'idle', timeRemaining: 1200 });
  });

  it('gives back the time kept on the device when that too came after the screen was drawn', () => {
    let screen = open();
    act(() => shown(screen).actions.start());
    pass(MINUTE);
    screen = reload(screen);
    localStorage.setItem('preaching-timer-duration', '900');
    pass(1000);
    act(() => shown(screen).actions.stop());
    expect(shown(screen).timerState).toMatchObject({ status: 'idle', timeRemaining: 900 });
  });

  it('begins with the first part that has a length, and a second «Start» changes nothing', () => {
    const screen = open();
    act(() => shown(screen).actions.setPhaseDurations({ introduction: 0, main: 120, conclusion: 60 }));
    act(() => shown(screen).actions.start());
    expect(shown(screen).timerState.currentPhase).toBe('main');
    pass(10_000);
    act(() => shown(screen).actions.start());
    expect(shown(screen).timerState).toMatchObject({ status: 'running', timeRemaining: 170 });
  });

  it('skips a part of no length on the way, a pause staying a pause', () => {
    const screen = open();
    act(() => shown(screen).actions.setPhaseDurations({ introduction: 60, main: 0, conclusion: 120 }));
    act(() => shown(screen).actions.start());
    act(() => shown(screen).actions.pause());
    act(() => shown(screen).actions.skip());
    expect(shown(screen).timerState).toMatchObject({ currentPhase: 'conclusion', status: 'paused', timeRemaining: 120 });
  });

  it('a window left behind neither brings a stopped count back nor takes a new one away', () => {
    const first = open();
    act(() => shown(first).actions.start());
    pass(MINUTE);
    const behind = open(); // the same sermon in another window, used and left
    act(() => shown(behind).actions.pause());
    act(() => shown(behind).actions.resume());
    act(() => shown(first).actions.stop());
    act(() => shown(behind).actions.pause());
    expect(preachingClock.read().clock).toBeNull();
    act(() => shown(first).actions.start());
    act(() => shown(behind).actions.stop());
    expect(preachingClock.read().clock).toMatchObject({ sermonId: 'sermon-1', startTime: Date.now() });
  });

  it('stands on pause at the moment of the press: the number and the part agree, and after a reload too', () => {
    let screen = open();
    act(() => shown(screen).actions.start());
    pass(239_000);
    jest.setSystemTime(Date.now() + 1200); // the next tick is late
    act(() => shown(screen).actions.pause());
    const seen = { timeRemaining: 960, currentPhase: 'main', status: 'paused' };
    expect(shown(screen).timerState).toMatchObject(seen);
    screen = reload(screen);
    expect(shown(screen).timerState).toMatchObject(seen);
  });

  it('skipping to a last part of no length ends the count', () => {
    const screen = open();
    act(() => shown(screen).actions.setPhaseDurations({ introduction: 60, main: 600, conclusion: 0 }));
    act(() => shown(screen).actions.start());
    act(() => shown(screen).actions.skip());
    expect(shown(screen).timerState).toMatchObject({ currentPhase: 'main', status: 'running' });
    act(() => shown(screen).actions.skip());
    expect(shown(screen).timerState).toMatchObject({ status: 'finished', timeRemaining: 0, isRunning: false });
  });

  it('a broken record is no count', () => {
    localStorage.setItem('preaching:clock', '{"clock":{"sermonId":"sermon-1","startTime":"x"}}');
    expect(shown(open()).timerState.status).toBe('idle');
  });
});
