import { accountChoice } from '@/utils/accountChoice';
import { recordDiagnostic } from '@/utils/appDiagnostics';
import { wayBackPath } from '@/utils/bibleLink';
import { isBibleId } from '@/utils/bibles';
import { forgetBetweenVisits } from '@/utils/guestVisit';
import { personalDeviceChoice } from '@/utils/personalDeviceChoice';
import {
  arriveAt,
  DEFAULT_TRAIL_LIMITS,
  EMPTY_TRAIL,
  keepWithin,
  leaveAt,
  sameVerse,
  TRAIL_HISTORY_CHOICES,
  TRAIL_RECENT_CHOICES,
  type Trail,
  type TrailLimits,
  type TrailPlace,
} from '@/utils/placeTrail';

/*
 * THE TRAIL OF PLACES ON THIS DEVICE (`utils/placeTrail.ts` is its rule): the links themselves live on the device —
 * nothing is written to the account on a move through the Bible (the owner, 2026-10-20) — a device choice
 * (`utils/deviceChoice.ts`), held in the page's memory and written through, so a device that refuses to store keeps the
 * trail for the visit. Its settings — whether the reader shows it, how many places to keep and how many of the last are
 * recent — are kept in the account, the same on every device (`utils/accountChoice.ts`, the owner, 2026-11-02).
 */
export type TrailPrefs = TrailLimits & {
  /** The trail under the reader's line (or above the phone's bar); hidden, its button still counts the links. */
  shown: boolean;
  /** The column of a wide reader shows the first words of each place's verse under it (the owner, 2026-10-26). */
  verseStart: boolean;
};

export const DEFAULT_TRAIL_PREFS: TrailPrefs = { ...DEFAULT_TRAIL_LIMITS, shown: false, verseStart: false };

const isCount = (value: unknown): value is number => typeof value === 'number' && Number.isInteger(value) && value > 0;

function isTrailPlace(value: unknown): value is TrailPlace {
  if (!value || typeof value !== 'object') return false;
  const place = value as Partial<TrailPlace>;
  return typeof place.book === 'string' && isCount(place.chapter) && isCount(place.verse) && isBibleId(place.bible);
}

function parseTrail(raw: string | null): Trail {
  if (!raw) return EMPTY_TRAIL;
  try {
    const value = JSON.parse(raw) as { links?: unknown; at?: unknown };
    // A screen kept with a link is a path of this app, or nothing: the way back never leaves the app.
    const links = (Array.isArray(value.links) ? value.links.filter(isTrailPlace) : []).map(({ screen, ...place }) => {
      const path = typeof screen === 'string' ? wayBackPath(screen) : null;
      return path ? { ...place, screen: path } : place;
    });
    if (links.length === 0) return EMPTY_TRAIL;
    const at = typeof value.at === 'number' && Number.isInteger(value.at) && value.at >= 0 && value.at < links.length ? value.at : links.length - 1;
    return { links, at };
  } catch {
    return EMPTY_TRAIL;
  }
}

function parsePrefs(raw: string | null): TrailPrefs {
  if (!raw) return DEFAULT_TRAIL_PREFS;
  try {
    const value = JSON.parse(raw) as Partial<TrailPrefs>;
    return {
      shown: typeof value.shown === 'boolean' ? value.shown : DEFAULT_TRAIL_PREFS.shown,
      verseStart: typeof value.verseStart === 'boolean' ? value.verseStart : DEFAULT_TRAIL_PREFS.verseStart,
      history: (TRAIL_HISTORY_CHOICES as readonly number[]).includes(value.history as number) ? value.history as number : DEFAULT_TRAIL_PREFS.history,
      recent: (TRAIL_RECENT_CHOICES as readonly number[]).includes(value.recent as number) ? value.recent as number : DEFAULT_TRAIL_PREFS.recent,
    };
  } catch {
    return DEFAULT_TRAIL_PREFS;
  }
}

const trailChoice = personalDeviceChoice<Trail>({ key: 'bible:place-trail', parse: parseTrail, fallback: EMPTY_TRAIL });
// The settings live in the account, the same on every device (the owner, 2026-11-02); the trail itself stays here.
const prefsChoice = accountChoice<TrailPrefs>({
  part: 'trail',
  key: 'bible:place-trail-prefs',
  parse: parsePrefs,
  fallback: DEFAULT_TRAIL_PREFS,
  onOtherTab: () => recordDiagnostic('setting', { source: 'other-tab', code: 'placeTrail' }),
  // Whether storage held the trail's settings when the page opened: if they come back as the defaults again, the report
  // says whether the record was gone or written over (the owner, 01.11).
  onFirstRead: (found) => recordDiagnostic('setting', { source: 'read', code: 'placeTrail', result: found }),
});

const write = (next: Trail) => {
  if (next !== trailChoice.read()) trailChoice.save({ links: next.links, at: next.at });
};

/**
 * The place this page's reader last put on the trail: the way back goes from that link — the reader's own —
 * not from whichever link another tab of the app lit since (the trail is shared by the tabs of the device).
 */
let own: TrailPlace | null = null;

/**
 * The place in another book the reader was asked for, until that book opens there: its way back is counted from the trail as
 * this arrival will leave it. Only a move of the reader's own — a link from a note, the browser's Back and another
 * translation arrive by other rules.
 */
let heading: TrailPlace | null = null;
export function headOnTrail(place: TrailPlace): void {
  heading = place;
}
export function headedOnTrail(place: TrailPlace): TrailPlace | null {
  return heading && heading.bible === place.bible && heading.book === place.book && heading.chapter === place.chapter && heading.verse === place.verse ? heading : null;
}

/**
 * The limits the trail is cut to. Until the account has said how many places to keep, none is cut: a hundred places were cut to the
 * default thirty as the Bible opened, before the setting came (the owner's iPad, 2026-12-26).
 */
function limitsNow(): TrailLimits {
  const prefs = prefsChoice.readFresh();
  return prefsChoice.known() ? prefs : { ...prefs, history: Number.MAX_SAFE_INTEGER };
}

/** The person came to a verse or did something with it (a link followed, a book or chapter chosen, Back, a link of the trail, a mark, a copy). */
export function arriveOnTrail(place: TrailPlace): void {
  switching = null;
  heading = null;
  own = place;
  write(arriveAt(trailChoice.readFresh(), place, limitsNow()));
}

/** The place this page's reader last put on the trail — where the way back goes from. */
export function ownTrailPlace(): TrailPlace | null {
  return own;
}

/**
 * The way back: the light steps onto the link at `index` of the trail the page shows; the reader then opens its place,
 * which arrives there. In the newest trail that link is found by its place, nearest to where it stood — another tab may
 * have added or trimmed links meanwhile, and the old number would light another place (Codex review, 01.11).
 */
export function stepOnTrail(index: number): void {
  const target = trailChoice.read().links[index];
  if (!target) return;
  const trail = trailChoice.readFresh();
  let at = -1;
  trail.links.forEach((link, each) => {
    if (sameVerse(link, target) && (at === -1 || Math.abs(each - index) < Math.abs(at - index))) at = each;
  });
  if (at !== -1 && at !== trail.at) trailChoice.save({ links: trail.links, at });
}

/**
 * A change of translation reopens the reader at the same place: that opening is no arrival (the owner, 2026-10-27:
 * the trail follows moves and acts). The reader says so before it asks the page for the other Bible, and the next
 * opening of that book takes the word back (Codex review, 2026-10-27: guessed from the place's stored Bible, a
 * switch back added the place, and Back from another book was taken for a switch).
 */
let switching: string | null = null;
export function changeTranslationOnTrail(book: string): void {
  heading = null;
  switching = book;
}
/**
 * The book opens for a change of translation; the word is taken back either way. No clock: a slow load and its retry
 * still open for the change (Codex review r3, 2026-10-27), and any other move on the trail first takes the word back.
 */
export function openedForTranslation(book: string): boolean {
  const was = switching === book;
  switching = null;
  return was;
}

forgetBetweenVisits(() => {
  switching = null;
  heading = null;
  own = null;
});

/** The person leaves the verse they stopped at (`leaveAt`): it joins the trail, the light stays. */
export function leaveOnTrail(place: TrailPlace): void {
  switching = null;
  write(leaveAt(trailChoice.readFresh(), place, limitsNow()));
}

/** Where a change came from, for the technical details a feedback report sends. */
export type TrailPrefsSource = 'reader' | 'list' | 'settings';

// The diagnostics keep letters and hyphens only (`appDiagnostics` `safeData`): a number goes as a word.
const NUMBER_WORDS: Record<number, string> = { 5: 'five', 7: 'seven', 10: 'ten', 30: 'thirty', 50: 'fifty', 100: 'hundred' };
const said = (value: unknown) => (typeof value === 'boolean' ? (value ? 'on' : 'off') : NUMBER_WORDS[value as number] ?? 'other');

export function saveTrailPrefs(change: Partial<TrailPrefs>, from: TrailPrefsSource): void {
  const saved = prefsChoice.save(change);
  if (change.history !== undefined) write(keepWithin(trailChoice.readFresh(), prefsChoice.read().history));
  Object.entries(change).forEach(([name, value]) => recordDiagnostic('setting', {
    source: from, code: `placeTrail-${name}`, result: saved === 'kept' ? said(value) : `${said(value)}-${saved}`,
  }));
}

export function usePlaceTrail(): Trail {
  return trailChoice.useChoice();
}

export function useTrailPrefs(): TrailPrefs {
  return prefsChoice.useChoice();
}

/** Whether the trail's settings can be changed now: kept in the account, they wait while it cannot be written. */
export function useTrailPrefsWritable(): boolean {
  return prefsChoice.useWritable();
}

export function readPlaceTrail(): Trail {
  return trailChoice.read();
}

export function resetPlaceTrailForTests(): void {
  switching = null;
  heading = null;
  own = null;
  trailChoice.resetForTests();
  prefsChoice.resetForTests();
}
