import { useSyncExternalStore } from 'react';

import { deviceChoice } from '@/utils/deviceChoice';

import { allowed, type BesideSide, type StickerEdge, type StickerPlace } from './geometry';

/** The side, the width and the sticker's place stay on this device; whether the Bible is open belongs to this tab. */
export type BesideChoice = StickerPlace & { ratio: number };

export const BESIDE_DEFAULTS: BesideChoice = { side: 'right', ratio: 0.5, edge: 'side', tx: 1, ty: 0.5 };

const part = (value: unknown, fallback: number) => (typeof value === 'number' && value >= 0 && value <= 1 ? value : fallback);
const SIDES: readonly unknown[] = ['left', 'right'] satisfies BesideSide[];
const EDGES: readonly unknown[] = ['side', 'top', 'bottom'] satisfies StickerEdge[];

export function parseBesideChoice(raw: string | null): BesideChoice {
  try {
    const kept = JSON.parse(raw ?? 'null') as Partial<BesideChoice> | null;
    if (!kept || typeof kept !== 'object') return BESIDE_DEFAULTS;
    return {
      side: SIDES.includes(kept.side) ? kept.side as BesideSide : BESIDE_DEFAULTS.side,
      edge: EDGES.includes(kept.edge) ? kept.edge as StickerEdge : BESIDE_DEFAULTS.edge,
      ratio: allowed(part(kept.ratio, BESIDE_DEFAULTS.ratio)),
      tx: part(kept.tx, BESIDE_DEFAULTS.tx),
      ty: part(kept.ty, BESIDE_DEFAULTS.ty),
    };
  } catch {
    return BESIDE_DEFAULTS;
  }
}

export const besideChoice = deviceChoice<BesideChoice>({ key: 'bible:beside', parse: parseBesideChoice, fallback: BESIDE_DEFAULTS });

const OPEN_KEY = 'bible:beside-open';
let open: boolean | null = null;
const listeners = new Set<() => void>();

function readOpen(): boolean {
  if (open !== null) return open;
  try {
    open = window.sessionStorage.getItem(OPEN_KEY) === '1';
  } catch {
    open = false;
  }
  return open;
}

export function setBesideOpen(next: boolean): void {
  open = next;
  try {
    if (next) window.sessionStorage.setItem(OPEN_KEY, '1');
    else window.sessionStorage.removeItem(OPEN_KEY);
  } catch {
    // Storage refused: the Bible stays open until the page is reloaded.
  }
  listeners.forEach((listener) => listener());
}

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
};

export const useBesideOpen = (): boolean => useSyncExternalStore(subscribe, readOpen, () => false);

export function resetBesideForTests(): void {
  open = null;
  besideChoice.resetForTests();
}
