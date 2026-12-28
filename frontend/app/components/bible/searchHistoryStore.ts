import { isBibleId, type BibleId } from '@/utils/bibles';
import { keptLine, lineKey } from '@/utils/bibleSearch/words';
import { personalDeviceChoice } from '@/utils/personalDeviceChoice';

import type { FoundWordsSearch } from './search/foundInBible';

/*
 * THE SEARCH HISTORY ON THIS DEVICE: the searches worked with, newest first (the owner, 2026-10-23: a button
 * by «?» in the line). Which search joins and when is `search/searchKeeping.ts` — an act on its results, or
 * ten seconds unchanged in sight — never every keystroke, so «Ио», «Иоа», «Иоан» never fill it. It lives on the device, as the trail of places does —
 * nothing is written to the account on a move through the Bible — and each search keeps the Bible it
 * was typed for: words of the Synodal text find nothing in the King James.
 */
/**
 * `asWords`: the first word was searched as a word, not read as a book («плач скрежет»). `words`: the words were taken from a verse
 * («Найти слово»; the owner, 2026-12-20: «думаю, что должен был быть в истории»): the search is they and the verse, `line` only
 * their print.
 */
export type SearchHistoryEntry = { line: string; bible: BibleId; at: number; asWords?: boolean; words?: FoundWordsSearch };
type SearchHistory = { entries: SearchHistoryEntry[] };

const KEPT = 30;
const EMPTY: SearchHistory = { entries: [] };

function isEntry(value: unknown): value is SearchHistoryEntry {
  if (!value || typeof value !== 'object') return false;
  const entry = value as Partial<SearchHistoryEntry>;
  return typeof entry.line === 'string' && entry.line.trim() !== '' && isBibleId(entry.bible) && typeof entry.at === 'number' && Number.isFinite(entry.at)
    && (entry.asWords === undefined || typeof entry.asWords === 'boolean')
    && (entry.words === undefined || areWords(entry.words));
}

const strings = (value: unknown): value is string[] => Array.isArray(value) && value.every((one) => typeof one === 'string');
function areWords(value: unknown): value is FoundWordsSearch {
  const words = value as Partial<FoundWordsSearch> | null;
  return strings(words?.terms) && words.terms.length > 0 && strings(words.close) && Array.isArray(words.offered)
    && words.terms.every((term) => words.offered?.some((word) => word?.term === term && typeof word.shown === 'string' && typeof word.verse === 'string'));
}

function parse(raw: string | null): SearchHistory {
  if (!raw) return EMPTY;
  try {
    const value = JSON.parse(raw) as { entries?: unknown };
    const entries = Array.isArray(value.entries) ? value.entries.filter(isEntry).slice(0, KEPT) : [];
    return entries.length ? { entries } : EMPTY;
  } catch {
    return EMPTY;
  }
}

const historyChoice = personalDeviceChoice<SearchHistory>({ key: 'bible:search-history', parse, fallback: EMPTY });

/*
 * HOW MANY VERSES EACH SEARCH OF THE HISTORY OPENS WITH, so it is not counted over the whole Bible again: that held the page for
 * seconds (2026-12-28). A record of its own: told while another window adds a search, it can lose a number, never the search. Under the
 * account too: what an account asked of the thought of a phrase brings verses another account does not see.
 */
type SearchCounts = { counts: Record<string, number> };
const NO_COUNTS: SearchCounts = { counts: {} };
const countsChoice = personalDeviceChoice<SearchCounts>({
  key: 'bible:search-counts', fallback: NO_COUNTS,
  parse: (raw) => {
    try {
      const { counts } = JSON.parse(raw ?? '{}') as { counts?: unknown };
      return counts && typeof counts === 'object' ? { counts: Object.fromEntries(Object.entries(counts).filter(([, count]) => typeof count === 'number')) } : NO_COUNTS;
    } catch {
      return NO_COUNTS;
    }
  },
});

/** The words and where they stand: the same words of another verse are another search, with another sense. */
const wordsKey = (words: FoundWordsSearch) => words.terms.map((term) => `${words.offered.find((word) => word.term === term)?.verse} ${term}`).sort().join('|');
const sameSearch = (a: SearchHistoryEntry, line: string, bible: BibleId, asWords: boolean, words?: FoundWordsSearch) => {
  if (a.words || words) return a.bible === bible && Boolean(a.words && words && wordsKey(a.words) === wordsKey(words));
  return sameLine(a, line, bible, asWords);
};
const sameLine = (a: SearchHistoryEntry, line: string, bible: BibleId, asWords: boolean) =>
  a.bible === bible && Boolean(a.asWords) === asWords && lineKey(a.line) === lineKey(line);

type Counted = Pick<SearchHistoryEntry, 'line' | 'bible' | 'asWords' | 'words'>;
const countKey = ({ line, bible, asWords, words }: Counted, uid: string | null) => `${uid ?? ''} ${bible} ${words ? `2 ${wordsKey(words)}` : `${asWords ? 1 : 0} ${lineKey(line)}`}`;
/** The numbers of searches no longer in the history go with them. */
function keepCounts(entries: readonly SearchHistoryEntry[], uid: string | null, counts: Record<string, number>): void {
  const keys = new Set(entries.map((entry) => countKey(entry, uid)));
  countsChoice.save({ counts: Object.fromEntries(Object.entries(counts).filter(([key]) => keys.has(key))) });
}
/** Told by the search's own list, or counted once; of a search not in the history nothing is kept. */
export function tellCount(search: Counted, uid: string | null, count: number): void {
  const { entries } = historyChoice.readFresh();
  const { counts } = countsChoice.readFresh();
  const key = countKey(search, uid);
  if (counts[key] === count || !entries.some((entry) => countKey(entry, uid) === key)) return;
  keepCounts(entries, uid, { ...counts, [key]: count });
}
export function useSearchCounts(uid: string | null): (search: Counted) => number | undefined {
  const { counts } = countsChoice.useChoice();
  return (search) => counts[countKey(search, uid)];
}

/** A verse was opened from this search: it goes to the top, once. */
export function rememberSearch(line: string, bible: BibleId, asWords = false, at = Date.now()): void {
  const trimmed = keptLine(line);
  if (!trimmed) return;
  const rest = historyChoice.readFresh().entries.filter((entry) => !sameSearch(entry, trimmed, bible, asWords));
  historyChoice.save({ entries: [{ line: trimmed, bible, at, ...(asWords ? { asWords } : {}) }, ...rest].slice(0, KEPT) });
}

/**
 * Words of a verse were searched: to the top, once. `before` — the words this very list had a moment ago, when one was added or let
 * go in it: the search went on, it is not another one.
 */
export function rememberWords(words: FoundWordsSearch, bible: BibleId, before?: FoundWordsSearch, at = Date.now()): void {
  const line = words.terms.map((term) => words.offered.find((word) => word.term === term)?.shown ?? term).join(' ');
  const rest = historyChoice.readFresh().entries.filter((entry) => !sameSearch(entry, '', bible, true, words) && !(before && sameSearch(entry, '', bible, true, before)));
  historyChoice.save({ entries: [{ line, bible, at, asWords: true, words }, ...rest].slice(0, KEPT) });
}

export function forgetSearch(entry: SearchHistoryEntry): void {
  const isIt = (each: SearchHistoryEntry) => each === entry || (each.at === entry.at && sameSearch(each, entry.line, entry.bible, Boolean(entry.asWords), entry.words));
  historyChoice.save({ entries: historyChoice.readFresh().entries.filter((each) => !isIt(each)) });
  countsChoice.save(NO_COUNTS);
}

/** Clears the history and gives back what it held, for «Вернуть». */
export function clearSearchHistory(): SearchHistoryEntry[] {
  const before = historyChoice.readFresh().entries;
  historyChoice.save({ entries: [] });
  countsChoice.save(NO_COUNTS);
  return before;
}

/** «Вернуть»: what was cleared comes back under what was kept since — a later search is not lost (Codex, 2026-10-27). */
export function restoreSearchHistory(entries: SearchHistoryEntry[]): void {
  const since = historyChoice.readFresh().entries;
  const back = entries.filter((entry) => !since.some((each) => sameSearch(each, entry.line, entry.bible, Boolean(entry.asWords), entry.words)));
  historyChoice.save({ entries: [...since, ...back].slice(0, KEPT) });
}

export function useSearchHistory(): SearchHistoryEntry[] {
  return historyChoice.useChoice().entries;
}

export function resetSearchHistoryForTests(): void {
  historyChoice.resetForTests();
  countsChoice.resetForTests();
}
