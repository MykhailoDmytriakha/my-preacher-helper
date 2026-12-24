'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';

import { blockTimesAt, meetingSeconds, moveClock, pauseClock, STOPPED_CLOCK } from '@/utils/meetingClock';

/** The running meeting's clock on the screen: the rule is `utils/meetingClock`, here is only its ticking. */
export function useMeetingClock() {
  const [clock, setClock] = useState(STOPPED_CLOCK);
  const [now, setNow] = useState(0);
  const { since } = clock;

  useEffect(() => {
    if (since === null) return;
    let timer: ReturnType<typeof setTimeout>;
    const tick = () => {
      clearTimeout(timer);
      const at = Date.now();
      setNow(at);
      timer = setTimeout(tick, 1000 - ((at - since) % 1000));
    };
    tick();
    // Back from a dark screen: the true time at once, not on the next tick.
    document.addEventListener('visibilitychange', tick);
    return () => {
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', tick);
    };
  }, [since]);

  const start = useCallback((blockId: string) => {
    const at = Date.now();
    setClock(moveClock(STOPPED_CLOCK, blockId, at));
  }, []);
  const moveTo = useCallback((blockId: string | null) => {
    const at = Date.now();
    setClock((current) => moveClock(current, blockId, at));
  }, []);
  const setPaused = useCallback((paused: boolean) => {
    const at = Date.now();
    setClock((current) => pauseClock(current, paused, at));
  }, []);

  const blockTimes = useMemo(() => blockTimesAt(clock, now), [clock, now]);
  const elapsed = useMemo(() => meetingSeconds(blockTimes), [blockTimes]);
  return { blockTimes, elapsed, isPaused: clock.paused, start, moveTo, setPaused };
}
