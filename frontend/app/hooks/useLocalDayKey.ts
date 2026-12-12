'use client';

import { useEffect, useState } from 'react';

import { getTodayDateOnlyKey } from '@/utils/dateOnly';

/**
 * THE DEVICE'S CALENDAR DAY, renewed when it changes: at local midnight, and when the page comes back into
 * sight (a timer does not run while a laptop sleeps). A screen that says what is «today» calls it so a list
 * left open overnight turns yesterday's planned day into a passed one without a reload.
 */
export function useLocalDayKey(): string {
  const [day, setDay] = useState(() => getTodayDateOnlyKey());
  useEffect(() => {
    const renew = () => setDay(getTodayDateOnlyKey());
    const now = new Date();
    const nextMidnight = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, 0, 0, 1);
    const timer = setTimeout(renew, nextMidnight.getTime() - now.getTime());
    const onVisible = () => { if (document.visibilityState === 'visible') renew(); };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [day]);
  return day;
}
