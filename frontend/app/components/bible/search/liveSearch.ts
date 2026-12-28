import { lineKey } from '@/utils/bibleSearch/words';
import { forgetBetweenVisits } from '@/utils/guestVisit';

import { closeFound, foundNow, foundStand } from './foundInBible';
import { lastSearchOf } from './lastSearch';
import { keepOverReload, takeOverReload, whenOwnerChanges } from './overReload';
import { SHOWN_VERSES } from './searchModel';

import type { Circle, Unfolded } from './searchModel';
import type { BibleId } from '@/utils/bibles';

/**
 * A search as it stands in its window: its results as many as were shown, the verse chosen in them, how far they were scrolled (`top`; null —
 * where the chosen verse is), and `at` — the verse the arrows are on when it is not the chosen one: the first «Показать ещё» has brought.
 * `unfolded` — the circles opened among the others.
 */
export type LineNow = { at?: string | null; bible: BibleId; line: string; asWords: boolean; limit: number; chosen: string | null; circle: Circle | null; unfolded?: Unfolded; unread: number; top: number | null };

/**
 * THE SEARCH LIVES UNTIL IT IS CLOSED (the owner, 2026-12-27: «если я его где-то закрыл, он сворачивается, он должен остаться, пока я его в
 * поиске не закрою явно… я хоть по Библии хожу, но состояние поиска сохраняется»). Its window put away in any way — a verse opened, a press
 * beside it, a pull, Escape — it is only folded: every way into the search opens it as it was, in any book, after a reload too. It ends by the
 * ✕ of its found verses (`endSearch`) or with its words erased, and another search takes its place. A place typed («Ин 3:16») is not a search
 * and changes nothing. Each Bible has its own: in another translation the window opens on
 * the search made there, or empty, and here again this one is back.
 */
type Live = Partial<Record<BibleId, LineNow>>;
let live: Live | null = null;
const now = (bible: BibleId): LineNow | null => {
  live ??= takeOverReload<Live>('live');
  return live?.[bible] ?? null;
};
const put = (bible: BibleId, next: LineNow | null) => {
  now(bible);
  live = { ...live, [bible]: next ?? undefined };
  keepOverReload('live', live);
};
const forget = () => {
  live = {};
  keepOverReload('live', null);
};
forgetBetweenVisits(forget);
whenOwnerChanges(forget);

type Asked = { bible: BibleId; line: string; asWords: boolean };
const same = (one: Asked, other: Asked) => one.bible === other.bible && one.asWords === other.asWords && lineKey(one.line) === lineKey(other.line);

/** What the search window opens on: the live search, standing on the verse chosen since beside the text; null — empty. */
export function liveSearch(bible: BibleId): LineNow | null {
  const kept = now(bible);
  const found = foundNow();
  if (!found || found.bible !== bible || found.words || (kept && !same(kept, found))) return kept;
  const base: LineNow = kept ?? { bible, line: found.line, asWords: found.asWords, limit: SHOWN_VERSES, chosen: null, circle: null, unread: 0, top: 0 };
  const stand = foundStand();
  if (!stand || stand.key === base.chosen) return base;
  // Another verse chosen since: a circle he had folded opens for it again.
  const unfolded = Object.fromEntries(Object.entries(base.unfolded ?? {}).filter(([, limit]) => limit > 0));
  return { ...base, chosen: stand.key, at: null, limit: Math.max(base.limit, stand.limit), unfolded, top: null };
}

/** «К поиску»: the search it was asked for — the live one as it stands, or this one from its beginning. */
export function searchAsked(asked: Asked): LineNow {
  const kept = liveSearch(asked.bible);
  return kept && same(kept, asked) ? kept : { ...asked, limit: SHOWN_VERSES, chosen: null, circle: null, unread: 0, top: 0 };
}

/** Closed by the person: the ✕ of its found verses. */
export function endSearch(bible: BibleId): void {
  put(bible, null);
  if (foundNow()?.bible === bible) closeFound();
}

/**
 * The window (or the line of the Bible's page) is put away with `line` in it. `found` — it shows verses; `reopened` — it had opened on the
 * live search; `forgotten` — he took it out of the history; `opened` — the verse just opened from it: it is stood on.
 */
export function leaveSearch(line: LineNow, { found, reopened, forgotten, opened = null }: { found: boolean; reopened: boolean; forgotten: boolean; opened?: string | null }): void {
  const kept = now(line.bible);
  if (!line.line.trim() || forgotten) {
    if (reopened) endSearch(line.bible);
    return;
  }
  if (!found && !(kept && same(kept, line))) return;
  put(line.bible, { ...line, at: opened ? null : line.at, chosen: opened ?? line.chosen ?? lastSearchOf(line.bible, line.line, line.asWords)?.lastKey ?? null });
  // Another search's verses do not stand beside this one's.
  const beside = foundNow();
  if (beside && !beside.words && !same(beside, line)) closeFound();
}

export function resetLiveSearchForTests(): void {
  live = null;
}
