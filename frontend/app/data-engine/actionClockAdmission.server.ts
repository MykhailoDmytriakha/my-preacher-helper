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
