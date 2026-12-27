import { deviceChoice, type DeviceChoice } from '@/utils/deviceChoice';

/*
 * A CHOICE OF THIS DEVICE THAT OUTLIVES A LOST `localStorage`. The owner's iPad forgets its `localStorage` across a reload or a
 * deploy, while the tab's `sessionStorage` and the databases stay (2026-11-01; again on 2026-12-26: the Bible, chosen on the left, came
 * back on the right). A choice that must differ from device to device cannot live in the account (`accountChoice.ts`), so it keeps two
 * spare copies: in the tab, for a reload, and in a cookie, for a new tab. The newest record wins, whichever of the three holds it.
 */
const COOKIE_AGE = 60 * 60 * 24 * 365;
/** A cookie is written when the hand has stopped: a drag saves on every move. */
const COOKIE_AFTER_MS = 300;

const savedAt = (raw: string | null): number => {
  try {
    const at = (JSON.parse(raw ?? 'null') as { __savedAt?: unknown } | null)?.__savedAt;
    return typeof at === 'number' && Number.isFinite(at) ? at : 0;
  } catch {
    return 0;
  }
};

const attempt = <T,>(read: () => T): T | null => {
  try {
    return read();
  } catch {
    return null;
  }
};

function cookieOf(name: string): string | null {
  const held = document.cookie.split('; ').find((entry) => entry.startsWith(`${name}=`));
  return held ? attempt(() => decodeURIComponent(held.slice(name.length + 1))) : null;
}

export function spareChoice<T extends object>({ key, parse, fallback }: { key: string; parse: (raw: string | null) => T; fallback: T }): DeviceChoice<T> {
  const cookie = key.replace(/[^\w-]/g, '-');
  let writing: ReturnType<typeof setTimeout> | undefined;
  const spare = (raw: string) => {
    attempt(() => window.sessionStorage.setItem(key, raw));
    clearTimeout(writing);
    writing = setTimeout(() => attempt(() => {
      document.cookie = `${cookie}=${encodeURIComponent(raw)}; path=/; max-age=${COOKIE_AGE}; samesite=lax`;
    }), COOKIE_AFTER_MS);
  };
  const kept = deviceChoice<T>({
    key, parse, fallback,
    firstPaint: {
      accepts: (raw) => savedAt(raw) > 0,
      // Once in a page's life: the newest of the copies, and all of them brought up to it.
      read: () => {
        const copies = [attempt(() => window.localStorage.getItem(key)), attempt(() => window.sessionStorage.getItem(key)), attempt(() => cookieOf(cookie))];
        const newest = copies.reduce((best, raw) => (savedAt(raw) > savedAt(best) ? raw : best), null);
        if (newest !== null) spare(newest);
        return newest;
      },
    },
  });
  return {
    ...kept,
    save: (change) => {
      const saved = kept.save(change);
      spare(JSON.stringify({ ...kept.read(), __savedAt: Date.now() }));
      return saved;
    },
    resetForTests: () => {
      clearTimeout(writing);
      kept.resetForTests();
    },
  };
}
