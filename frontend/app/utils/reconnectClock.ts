import { newClientId } from './clientId';
import { CLOCK_CHALLENGE_HEADER, CLOCK_ECHO_HEADER, measureClockOffset, readBrowserClock, recentClockOffset } from './clockRoundTrip';

import type { ClockReading, ClockWitness } from './clockRoundTrip';

let witness: ClockWitness | undefined;

/** Measure the clock on the existing reachability endpoint. */
export function beginReconnectClock() {
  const start = readBrowserClock();
  const challenge = newClientId();
  return {
    headers: { [CLOCK_CHALLENGE_HEADER]: challenge },
    receive(response: Response) {
      if (response.status !== 204) return;
      const [echo, serverMs] = response.headers?.get(CLOCK_ECHO_HEADER)?.split(':') ?? [];
      if (echo !== challenge || !serverMs || !/^[1-9]\d{0,15}$/.test(serverMs)) return;
      const end = readBrowserClock();
      const offset = measureClockOffset(start, end, Number(serverMs));
      if (offset) witness = { offset, end };
    },
  };
}

export function reconnectClockOffset(now: ClockReading) {
  return recentClockOffset(witness, now);
}
