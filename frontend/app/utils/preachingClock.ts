import { deviceChoice } from './deviceChoice';

import type { TimerPhaseDurations } from '@/types/TimerState';

/**
 * THE COUNT OF A SERMON BEING PREACHED OUTLIVES ITS SCREEN (BUG-20261227-preaching-timer-lost-on-reload). It lived in the screen's memory
 * alone: the page loaded again, or left by Back and opened by Forward, stood at the whole time in the middle of a sermon. What is kept is
 * the moment it began and the moment it was paused, never a number of seconds: the time goes on while no screen shows it.
 *
 * One count on this device, of one sermon: another sermon begins its own. Stopped, reset or finished by the person it is let go.
 */
export type PreachingClock = {
  sermonId: string;
  /** The moment «Start» was pressed: names this count among those begun before and after it. */
  run: number;
  /** Moved forward by each pause, so «now less this» is the time preached. */
  startTime: number;
  pausedTime: number | null;
  durations: TimerPhaseDurations;
};

/** Past its end the timer counts this long and stops by itself (`usePreachingTimer`). */
export const OVERTIME_SECONDS = 300;
/** A pause longer than this is not a pause in a sermon: it was preached or rehearsed another time. */
const PAUSE_LASTS_MS = 60 * 60 * 1000;

const isMoment = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);
const isSeconds = (value: unknown): value is number => isMoment(value) && value >= 0;

function parse(raw: string | null): { clock: PreachingClock | null } {
  try {
    const clock = (JSON.parse(raw ?? 'null') as { clock?: PreachingClock | null } | null)?.clock;
    const whole = clock && typeof clock.sermonId === 'string' && isMoment(clock.run) && isMoment(clock.startTime)
      && (clock.pausedTime === null || isMoment(clock.pausedTime))
      && isSeconds(clock.durations?.introduction) && isSeconds(clock.durations.main) && isSeconds(clock.durations.conclusion);
    return { clock: whole ? clock : null };
  } catch {
    return { clock: null };
  }
}

export const preachingClock = deviceChoice<{ clock: PreachingClock | null }>({ key: 'preaching:clock', parse, fallback: { clock: null } });

export const totalOf = ({ introduction, main, conclusion }: TimerPhaseDurations): number => introduction + main + conclusion;

/** Seconds preached: a paused count stands. */
export const secondsPreached = (clock: Pick<PreachingClock, 'startTime' | 'pausedTime'>, now: number): number =>
  Math.floor(((clock.pausedTime ?? now) - clock.startTime) / 1000);

/** The count this sermon goes on with, or null: it begins anew. */
export function clockGoingOn(sermonId: string, now: number): PreachingClock | null {
  const { clock } = preachingClock.readFresh();
  if (!clock || clock.sermonId !== sermonId) return null;
  const preached = secondsPreached(clock, now);
  // A clock of the device set back: nothing true can be said about the count.
  if (preached < 0 || (clock.pausedTime !== null && clock.pausedTime > now)) return null;
  if (clock.pausedTime !== null && now - clock.pausedTime > PAUSE_LASTS_MS) return null;
  return preached < totalOf(clock.durations) + OVERTIME_SECONDS ? clock : null;
}

/** A count just begun takes the place of any other. */
export function beginClock(clock: PreachingClock): void {
  preachingClock.save({ clock });
}

const isKept = (run: number) => preachingClock.readFresh().clock?.run === run;

/** A pause, a part skipped: written only while this count is the one kept — a window left behind brings no stopped count back. */
export function keepClock(clock: PreachingClock): void {
  if (isKept(clock.run)) preachingClock.save({ clock });
}

/** Lets go of this count; one begun since, here or in another window, stays. */
export function letClockGo(run: number): void {
  if (isKept(run)) preachingClock.save({ clock: null });
}
