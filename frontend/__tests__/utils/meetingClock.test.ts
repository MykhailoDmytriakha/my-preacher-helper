import { blockTimesAt, formatClock, meetingSeconds, moveClock, pauseClock, STOPPED_CLOCK } from '@/utils/meetingClock';

const T = 1_000_000;

describe('meetingClock', () => {
  it('gives every second to one block: the parts of a second go on into the next one', () => {
    let clock = moveClock(STOPPED_CLOCK, 'a', T);
    clock = moveClock(clock, 'b', T + 1_700);
    clock = moveClock(clock, 'c', T + 3_400);
    const times = blockTimesAt(clock, T + 5_100);
    expect(times).toEqual({ a: 1, b: 2, c: 2 });
    expect(meetingSeconds(times)).toBe(5);
  });

  it('counts nothing while paused, though the block changes', () => {
    let clock = pauseClock(moveClock(STOPPED_CLOCK, 'a', T), true, T + 4_000);
    clock = moveClock(clock, 'b', T + 60_000);
    clock = pauseClock(clock, false, T + 90_000);
    expect(blockTimesAt(clock, T + 93_000)).toEqual({ a: 4, b: 3 });
  });

  it('stands after the last block', () => {
    const clock = moveClock(moveClock(STOPPED_CLOCK, 'a', T), null, T + 9_000);
    expect(blockTimesAt(clock, T + 999_000)).toEqual({ a: 9 });
  });

  it('never goes below what it has counted when the device clock is set back', () => {
    const clock = moveClock(moveClock(STOPPED_CLOCK, 'a', T), 'b', T + 5_000);
    expect(meetingSeconds(blockTimesAt(clock, T - 3_600_000))).toBe(5);
  });

  it.each([[0, '00:00'], [65, '01:05'], [3599, '59:59'], [3605, '1:00:05'], [-1, '-00:01'], [-3665, '-1:01:05']])('says %i seconds as %s', (seconds, words) => {
    expect(formatClock(seconds)).toBe(words);
  });
});
