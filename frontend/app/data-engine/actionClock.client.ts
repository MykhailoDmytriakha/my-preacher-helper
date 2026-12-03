import { newClientId } from '@/utils/clientId';
import { clockWitnessStartsAt, continuousElapsed, isClockTime, MAX_CLOCK_ROUND_TRIP_MS, measureClockOffset, readBrowserClock, recentClockOffset } from '@/utils/clockRoundTrip';
import { reconnectClockOffset } from '@/utils/reconnectClock';

import { boundedProvisionalActionTime, DEVICE_CLOCK_TOLERANCE_MS, type ActionTime } from './actionClock';
import { browserClockStore, readCalibration, saveCalibration } from './actionClockStore.client';

import type { ActionClockStore } from './actionClockStore.client';
import type { ClockReading, ClockWitness } from '@/utils/clockRoundTrip';

const MAX_SAMPLE_AGE_MS = 24 * 60 * 60 * 1000;
const MAX_CALIBRATION_AGE_MS = 7 * MAX_SAMPLE_AGE_MS;
const DRIFT_FRACTION = 0.001;

type Sample = { owner: string; start: ClockReading; end: ClockReading; serverMs: number };
type ActionClockProbe = { challenge: string; receive(owner: string, serverMs: number): void };

/** The server-time interval this sample gives at `now`, or null when it can no longer be trusted. */
function estimate(sample: Sample, now: ClockReading): ActionTime | null {
  const sinceSend = continuousElapsed(sample.start, now);
  const sinceReceive = continuousElapsed(sample.end, now);
  if (sinceSend === null || sinceReceive === null || sinceSend > MAX_SAMPLE_AGE_MS) return null;
  // Firestore read the server clock somewhere between send and receive.
  // Allow for timestamp rounding, elapsed-clock drift and an uneven round trip.
  const observedDisagreement = Math.max(
    Math.abs(now.wallMs - sample.start.wallMs - sinceSend),
    Math.abs(now.wallMs - sample.end.wallMs - sinceReceive),
  );
  const margin = 2 + sinceSend * DRIFT_FRACTION + observedDisagreement;
  return {
    earliestMs: Math.floor(sample.serverMs + sinceReceive - margin),
    latestMs: Math.ceil(sample.serverMs + sinceSend + margin),
  };
}

const width = (time: ActionTime) => time.latestMs - time.earliestMs;

export function createActionClock(read = readBrowserClock, challengeId = newClientId, store: ActionClockStore = browserClockStore) {
  let sample: Sample | undefined;
  let deliverySample: (ClockWitness & { owner: string }) | undefined;
  return {
    begin(): ActionClockProbe {
      const start = read();
      return {
        challenge: challengeId(),
        receive(owner, serverMs) {
          const end = read();
          const roundTrip = continuousElapsed(start, end);
          if (!isClockTime(serverMs) || roundTrip === null || roundTrip > MAX_CLOCK_ROUND_TRIP_MS) return;
          // A slower, earlier concurrent request must not replace a fresher sample.
          if (sample?.owner === owner && sample.end.originMs === start.originMs && sample.start.elapsedMs > start.elapsedMs) return;
          const offset = measureClockOffset(start, end, serverMs);
          if (offset) {
            if (deliverySample?.owner !== owner || serverMs >= deliverySample.offset.wallMs + deliverySample.offset.offsetMs) {
              deliverySample = { offset, end, owner };
            }
            const held = readCalibration(store, owner);
            if (!held || serverMs >= held.wallMs + held.offsetMs) {
              saveCalibration(store, owner, { ...offset, lastWallMs: end.wallMs });
            }
          }
          // Every read of the page feeds this one clock. A slower answer must not blur a tighter
          // estimate that still holds; it takes over once the held one has aged past it.
          const candidate = { owner, start, end, serverMs };
          const held = sample?.owner === owner ? estimate(sample, end) : null;
          const fresh = estimate(candidate, end);
          if (held && fresh && width(held) < width(fresh)) return;
          sample = candidate;
        },
      };
    },
    capture(owner: string): ActionTime | undefined {
      const now = read();
      if (sample?.owner === owner) {
        const time = estimate(sample, now);
        if (time) return time;
        sample = undefined;
      }
      const calibration = readCalibration(store, owner);
      if (!calibration || !isClockTime(now.wallMs) || now.wallMs < calibration.lastWallMs
        || now.wallMs - calibration.wallMs > MAX_CALIBRATION_AGE_MS) return;
      const center = now.wallMs + calibration.offsetMs;
      const margin = DEVICE_CLOCK_TOLERANCE_MS + calibration.marginMs;
      const time = boundedProvisionalActionTime({
        earliestMs: center - margin, latestMs: center + margin, provisionalOffsetMs: calibration.offsetMs,
      });
      return time && saveCalibration(store, owner, { ...calibration, lastWallMs: now.wallMs }) ? time : undefined;
    },
    deliveryWitness(owner: string) {
      const now = read();
      const engine = recentClockOffset(deliverySample?.owner === owner ? deliverySample : undefined, now);
      const reconnect = reconnectClockOffset(now);
      return reconnect && (!engine || clockWitnessStartsAt(reconnect) >= clockWitnessStartsAt(engine)) ? reconnect : engine;
    },
  };
}

export const actionClock = createActionClock();
