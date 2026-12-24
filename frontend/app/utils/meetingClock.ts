/**
 * THE CLOCK OF A RUNNING MEETING. One clock, not one per block: every second belongs to the block on
 * the screen, so the whole meeting is always exactly the sum of its blocks.
 *
 * Time is read from the device's clock, never counted in ticks: a phone that slept or a tab in the
 * background runs no ticks, and the meeting goes on all the same.
 */
export interface MeetingClock {
  /** Whole seconds already given to each block the meeting has been in (step id → seconds). */
  times: Record<string, number>;
  /** The block being counted; null before Start and after the last block is done. */
  blockId: string | null;
  paused: boolean;
  /** The moment the current block's uncounted seconds begin; null while nothing is counted. */
  since: number | null;
}

export const STOPPED_CLOCK: MeetingClock = { times: {}, blockId: null, paused: false, since: null };

const secondsSince = (since: number | null, at: number) => (since === null ? 0 : Math.max(0, Math.floor((at - since) / 1000)));

/** Seconds per block as of `at`, the running one included. */
export function blockTimesAt({ times, blockId, since }: MeetingClock, at: number): Record<string, number> {
  if (blockId === null || since === null) return times;
  return { ...times, [blockId]: (times[blockId] ?? 0) + secondsSince(since, at) };
}

export function meetingSeconds(times: Record<string, number>): number {
  return Object.values(times).reduce((sum, seconds) => sum + seconds, 0);
}

/** The meeting goes to another block; `null` — the last one is done and the clock stands. A pause stays a pause. */
export function moveClock(clock: MeetingClock, blockId: string | null, at: number): MeetingClock {
  const times = blockTimesAt(clock, at);
  if (blockId === null) return { ...clock, times, blockId, since: null };
  // The unfinished second goes on into the next block, so quick steps lose no time.
  const since = clock.paused ? null : clock.since === null ? at : clock.since + secondsSince(clock.since, at) * 1000;
  return { ...clock, times: { ...times, [blockId]: times[blockId] ?? 0 }, blockId, since };
}

export function pauseClock(clock: MeetingClock, paused: boolean, at: number): MeetingClock {
  if (clock.paused === paused) return clock;
  return { ...clock, times: blockTimesAt(clock, at), paused, since: paused || clock.blockId === null ? null : at };
}

/** 05:07, and 1:15:07 from an hour on. */
export function formatClock(totalSeconds: number): string {
  const abs = Math.abs(totalSeconds);
  const two = (value: number) => String(value).padStart(2, '0');
  const hours = Math.floor(abs / 3600);
  const minutes = two(Math.floor((abs % 3600) / 60));
  return `${totalSeconds < 0 ? '-' : ''}${hours ? `${hours}:` : ''}${minutes}:${two(abs % 60)}`;
}
