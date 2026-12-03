import { isClockOffset, isClockTime } from '@/utils/clockRoundTrip';

import type { ClockOffset } from '@/utils/clockRoundTrip';

type Calibration = ClockOffset & { lastWallMs: number };
export type ActionClockStore = Pick<Storage, 'getItem' | 'setItem'>;

const key = (owner: string) => 'data-engine:clock-calibration:v1:' + owner;

export const browserClockStore: ActionClockStore = {
  getItem: id => globalThis.localStorage.getItem(id),
  setItem: (id, value) => globalThis.localStorage.setItem(id, value),
};

export function readCalibration(store: ActionClockStore, owner: string): Calibration | undefined {
  try {
    const raw = store.getItem(key(owner));
    const value: unknown = raw === null ? null : JSON.parse(raw);
    if (isClockOffset(value) && 'lastWallMs' in value && isClockTime(value.lastWallMs) && value.lastWallMs >= value.wallMs) return {
      wallMs: value.wallMs, offsetMs: value.offsetMs, marginMs: value.marginMs,
      lastWallMs: value.lastWallMs,
    };
  } catch { /* Storage is optional clock evidence. */ }
}

export function saveCalibration(store: ActionClockStore, owner: string, value: Calibration): boolean {
  try {
    store.setItem(key(owner), JSON.stringify(value));
    return true;
  } catch {
    return false;
  }
}
