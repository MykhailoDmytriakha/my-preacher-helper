import { clockWitnessStartsAt, isClockOffset, isClockTime, MAX_WITNESS_AGE_MS } from '@/utils/clockRoundTrip';

import { DEVICE_CLOCK_TOLERANCE_MS, provisionalCaptureWallMs } from './actionClock';
import { restoreCommandActionTimes } from './commandActionTimes';
import { validateCommand } from './protocol';

import type { DataCommand } from './types';
import type { ClockOffset } from '@/utils/clockRoundTrip';

export type ActionClockAdmission = {
  receivedAtMs: number;
  deviceWallMs?: number;
  witness?: ClockOffset;
};

export function validatedClockAdmission(value: unknown): Required<ActionClockAdmission> | undefined {
  if (!value || typeof value !== 'object' || !('receivedAtMs' in value) || !isClockTime(value.receivedAtMs)
    || !('deviceWallMs' in value) || !isClockTime(value.deviceWallMs)
    || !('witness' in value) || !isClockOffset(value.witness)) return;
  const age = value.deviceWallMs - value.witness.wallMs;
  if (age >= 0 && age <= MAX_WITNESS_AGE_MS + value.witness.marginMs) {
    return { receivedAtMs: value.receivedAtMs, deviceWallMs: value.deviceWallMs, witness: value.witness };
  }
}

/**
 * THE MOMENT A COMMAND IS DECIDED AT — no action can be later than it, so every order rule refuses a time beyond it. The read
 * time alone is not that moment: inside a read-write transaction Firestore reports one that lags behind by a random part of a
 * second (up to 951 ms measured, 2026-12-15). A stroke that reached the server sooner than that looked like one from the
 * future and lost its time and its operation, and the person's next action on the same device met a question
 * (BUG-20261215-marks-own-strokes-in-a-row-conflict). The clock of the machine that runs the command does not lag, so the
 * later of the two is taken. The two clocks are not one: the bound is as good as that machine's time, which agreed with
 * Firestore's to within the measurement on production. It is only an upper bound, never a time given to an action.
 * A device's clock sample is another matter: plain reads and read-only transactions did not lag.
 */
export function commandDecisionMs(readTime: { toMillis(): number } | undefined): number {
  return Math.max(Date.now(), readTime?.toMillis() ?? 0);
}

/** Resolve the wire stamps after identity/replay checks, before handing the command to planners. */
export function admitCommandActionTimes(command: DataCommand, clock: Required<ActionClockAdmission> | undefined): DataCommand {
  if (command.provisionalActionTimes === undefined) return command;
  const resolved = restoreCommandActionTimes(command, time => {
    if (!clock) return;
    const { receivedAtMs, deviceWallMs, witness } = clock;
    const { earliestMs, provisionalOffsetMs } = time;
    const latestMs = Math.min(time.latestMs, receivedAtMs);
    const capturedWallMs = provisionalCaptureWallMs(time);
    // Transit can only increase ingress time minus the sending clock. The round trip bounds both sides.
    if (capturedWallMs > clockWitnessStartsAt(witness)
      || receivedAtMs - deviceWallMs < provisionalOffsetMs - DEVICE_CLOCK_TOLERANCE_MS
      || Math.abs(witness.offsetMs - provisionalOffsetMs) + witness.marginMs > DEVICE_CLOCK_TOLERANCE_MS
      || earliestMs > latestMs) return;
    return { earliestMs, latestMs };
  });
  if (!clock || resolved === command) return resolved;
  try {
    // A restored proof must still meet the ordinary payload rules, including a shared series time.
    return validateCommand(resolved);
  } catch (error) {
    if (!error || typeof error !== 'object' || !('code' in error) || error.code !== 'invalid-argument') throw error;
    return command;
  }
}
