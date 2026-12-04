export const CLOCK_CHALLENGE_HEADER = 'x-engine-action-clock';
export const CLOCK_ECHO_HEADER = 'x-engine-action-clock-echo';
export const MAX_CLOCK_ROUND_TRIP_MS = 1500;
export const MAX_WITNESS_AGE_MS = 120_000;

const MAX_WALL_DISAGREEMENT_MS = 50;
export const MAX_CALIBRATION_MARGIN_MS = Math.ceil((MAX_CLOCK_ROUND_TRIP_MS + MAX_WALL_DISAGREEMENT_MS) / 2) + 2;

export type ClockReading = { elapsedMs: number; wallMs: number; originMs: number };
export type ClockOffset = { wallMs: number; offsetMs: number; marginMs: number };
export type ClockWitness = { offset: ClockOffset; end: ClockReading };

export const readBrowserClock = (): ClockReading => ({
  elapsedMs: performance.now(), wallMs: Date.now(), originMs: performance.timeOrigin,
});

export function isClockChallenge(value: unknown): value is string {
  return typeof value === 'string' && /^[a-z0-9-]{1,80}$/i.test(value);
}

export function isClockTime(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0;
}

export function continuousElapsed(start: ClockReading, end: ClockReading): number | null {
  const elapsed = end.elapsedMs - start.elapsedMs;
  const disagreement = Math.abs(end.wallMs - start.wallMs - elapsed);
  return Number.isFinite(elapsed) && elapsed >= 0 && end.originMs === start.originMs
    && disagreement <= MAX_WALL_DISAGREEMENT_MS ? elapsed : null;
}

export function isClockOffset(value: unknown): value is ClockOffset {
  return Boolean(value && typeof value === 'object'
    && 'wallMs' in value && isClockTime(value.wallMs)
    && 'offsetMs' in value && typeof value.offsetMs === 'number' && Number.isSafeInteger(value.offsetMs)
    && isClockTime(value.wallMs + value.offsetMs)
    && 'marginMs' in value && isClockTime(value.marginMs) && value.marginMs >= 2 && value.marginMs <= MAX_CALIBRATION_MARGIN_MS);
}

/** Offset at the midpoint, allowing for either end of the round trip and timestamp rounding. */
export function measureClockOffset(start: ClockReading, end: ClockReading, serverMs: number): ClockOffset | undefined {
  const elapsed = continuousElapsed(start, end);
  if (!isClockTime(serverMs) || !isClockTime(start.wallMs) || !isClockTime(end.wallMs)
    || elapsed === null || elapsed > MAX_CLOCK_ROUND_TRIP_MS || end.wallMs < start.wallMs) return;
  const wallMs = start.wallMs + Math.floor((end.wallMs - start.wallMs) / 2);
  return { wallMs, offsetMs: serverMs - wallMs, marginMs: end.wallMs - wallMs + 2 };
}

/** Earliest possible device wall time of the round trip, accounting for rounding. */
export function clockWitnessStartsAt(witness: ClockOffset): number {
  return witness.wallMs - (witness.marginMs - 2);
}

export function recentClockOffset(witness: ClockWitness | undefined, now: ClockReading): ClockOffset | undefined {
  if (!witness || now.wallMs < witness.end.wallMs) return;
  const age = continuousElapsed(witness.end, now);
  if (age !== null && age <= MAX_WITNESS_AGE_MS) return witness.offset;
}
