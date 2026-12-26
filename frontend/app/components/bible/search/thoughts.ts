'use client';

import { useEffect, useMemo, useSyncExternalStore } from 'react';

import { fetchBibleThought, fetchVersesSaying } from '@/services/bibleThought.service';
import { BIBLES, type BibleId } from '@/utils/bibles';
import { answerSearch } from '@/utils/bibleSearch/results';
import { similarTo } from '@/utils/bibleSearch/similar';
import { keptLine, lineKey } from '@/utils/bibleSearch/words';
import { BESIDE_ASKED, FOUND_ASKED, isBibleThought, JUDGED_MOST, LONGEST_PHRASE, type BibleThought } from '@/utils/bibleThought';
import { crossReferencesAt, loadCrossRefs } from '@/utils/crossReferences';
import { deviceChoice } from '@/utils/deviceChoice';
import { withinDeadline } from '@/utils/withinDeadline';

import { foundPlaceOf, type FoundWordsSearch } from './foundInBible';

import type { BookGroups, SearchQuery } from '@/utils/bibleSearch/query';
import type { BibleSearchIndex } from '@/utils/bibleSearch/searchIndex';

/*
 * PHRASES SEARCHED BY THEIR THOUGHT (the owner, 2026-12-25). A phrase is asked of the model once and its answer lives on this device:
 * the same line opens again at once and without a network, and spends no question. The words of a person's line stay his: nothing
 * of it is kept for others, unlike the map of words, which is of the Bible alone.
 */
type KeptThought = BibleThought & { key: string };
/** `lines` — the lines last searched by their thought (`lineOf`), until the person goes back to the words. */
type Kept = { thoughts: KeptThought[]; lines: string[] };
const KEPT = 60;
const NONE: Kept = { thoughts: [], lines: [] };

function parse(raw: string | null): Kept {
  if (!raw) return NONE;
  try {
    const { thoughts, lines } = JSON.parse(raw) as { thoughts?: unknown; lines?: unknown };
    return {
      lines: Array.isArray(lines) ? lines.filter((one): one is string => typeof one === 'string').slice(0, KEPT) : [],
      thoughts: Array.isArray(thoughts) ? thoughts.filter((one): one is KeptThought => isBibleThought(one) && typeof (one as Partial<KeptThought>).key === 'string').slice(0, KEPT) : [],
    };
  } catch {
    return NONE;
  }
}
const kept = deviceChoice<Kept>({ key: 'bible:thoughts', parse, fallback: NONE });

/** `verse` — where the phrase was taken from; without it, a line typed. */
export type ThoughtPhrase = { bible: BibleId; phrase: string; verse?: string };
export const thoughtKey = ({ bible, phrase, verse = '' }: ThoughtPhrase): string => `${bible}|${verse}|${lineKey(phrase)}`;

const asking = new Map<string, Promise<BibleThought | null>>();
const refused = new Set<string>();
let stirred = 0;
const listeners = new Set<() => void>();
const tell = () => { stirred += 1; listeners.forEach((listener) => listener()); };

/** `judging` — how the verses found by its close words stand: read for the thought now, not to be read (refused), or neither yet. */
export type ThoughtState = { known: BibleThought | null; asking: boolean; refused: boolean; judging?: 'asking' | 'refused' };
const judgeKey = (key: string) => `${key}#saying`;
const judgingOf = (key: string): ThoughtState['judging'] => (asking.has(judgeKey(key)) ? 'asking' : refused.has(judgeKey(key)) ? 'refused' : undefined);
const stateOf = (key: string, { thoughts }: Kept): ThoughtState => ({ known: thoughts.find((one) => one.key === key) ?? null, asking: asking.has(key), refused: refused.has(key), judging: judgingOf(key) });

/** Verses the cross references link with those the phrase was found in, the strongest links first; without them the model goes on alone. */
const LINKED_OF = 3;
async function linkedWith(found: readonly string[], bible: BibleId): Promise<string[]> {
  const lists = await Promise.all(found.slice(0, LINKED_OF).map(async (key) => {
    const { bookId, chapter, verse } = foundPlaceOf(key);
    try {
      const links = crossReferencesAt(await loadCrossRefs(bookId), bible, { book: bookId, chapter, verse });
      return links.sort((a, b) => b.weight - a.weight).map((link) => `${link.book} ${link.chapter}:${link.fromVerse}`);
    } catch {
      return [];
    }
  }));
  const each = Math.ceil(BESIDE_ASKED / Math.max(1, lists.length));
  return [...new Set(lists.flatMap((list) => list.slice(0, each)))].filter((key) => !found.includes(key)).slice(0, BESIDE_ASKED);
}

/** More verses than this share the words by chance: they do not tell where the phrase comes from. */
const TELLING_HITS = 12;
/** With none of its own, the line is read beside so many verses like it. */
const LIKE_ASKED = 3;
/**
 * Where a line typed most likely comes from: the few verses with all its words, else those like it. A bare line the model only finds
 * again; read in its verse, it knows the thought (measured 2026-12-25).
 */
export function comesFrom(index: BibleSearchIndex, query: SearchQuery, books: BookGroups, bible: BibleId): string[] {
  // Over the whole Bible, whatever place the line names: the answer is one for every place the phrase is searched in.
  const { hits, kin } = answerSearch(index, { ...query, scope: null }, books);
  const exact = hits.slice(0, kin?.own);
  const verses = exact.length && exact.length <= TELLING_HITS ? exact.slice(0, FOUND_ASKED) : similarTo(index, query.text, BIBLES[bible].language).hits.slice(0, LIKE_ASKED);
  return verses.map((hit) => `${hit.book} ${hit.chapter}:${hit.verse}`);
}

/** A line as it is searched: its Bible, and whether its first word was searched as a word. One thought may answer several lines. */
export const lineOf = (bible: BibleId, line: string, asWords: boolean): string => `${bible}|${asWords ? 1 : 0}|${lineKey(line)}`;
/** Whether the line was last searched by its thought: so it comes back from the history and from a verse opened. */
export const isByMeaning = (line: string): boolean => kept.read().lines.includes(line);
export function setByMeaning(line: string, on: boolean): void {
  const lines = kept.readFresh().lines.filter((one) => one !== line);
  kept.save({ lines: on ? [line, ...lines].slice(0, KEPT) : lines });
}

/** Past the server's own wall no answer comes: a sign-in that hangs must not leave the line waiting for ever. */
const ANSWERED_WITHIN_MS = 65_000;

/** What is known of a phrase now, for a line read before the screen is drawn again. */
export const thoughtNow = (asked: ThoughtPhrase): ThoughtState => stateOf(thoughtKey(asked), kept.read());

/** Asks the thought of a phrase unless it is known, on its way, or was refused; `again` — the person's own press after a refusal. */
export function askThought(asked: ThoughtPhrase, found: () => readonly string[] | Promise<readonly string[]>, { again = false }: { again?: boolean } = {}): Promise<BibleThought | null> {
  const key = thoughtKey(asked);
  const { known } = thoughtNow(asked);
  const running = asking.get(key);
  if (running) return running;
  if (known || (refused.has(key) && !again)) return Promise.resolve(known);
  refused.delete(key);
  const run = (async () => {
    try {
      const verses = (await found()).slice(0, FOUND_ASKED);
      const beside = await linkedWith(verses, asked.bible);
      const answer = await withinDeadline(() => fetchBibleThought({ bible: asked.bible, phrase: keptLine(asked.phrase), found: [...verses], beside }), performance.now() + ANSWERED_WITHIN_MS, () => new Error('The thought was not answered in time'));
      kept.save({ thoughts: [{ key, ...answer }, ...kept.readFresh().thoughts.filter((one) => one.key !== key)].slice(0, KEPT) });
      return answer;
    } catch {
      refused.add(key);
      return null;
    }
  })().finally(() => { asking.delete(key); tell(); });
  asking.set(key, run);
  tell();
  return run;
}

/** The list waits for this answer no longer: then it shows what the words found. */
const JUDGED_WITHIN_MS = 45_000;
/**
 * Has the verses found by the close words of a thought read for it, once: words alone bring those that say it of another, or the other
 * way round. Refused, they stay as the words found them.
 */
export async function askWhichSay(asked: ThoughtPhrase, verses: readonly string[]): Promise<void> {
  const key = thoughtKey(asked);
  const { known, judging } = thoughtNow(asked);
  if (!known || known.saying || judging || !verses.length) return;
  const run = (async () => {
    try {
      const saying = await withinDeadline(() => fetchVersesSaying({ bible: asked.bible, phrase: keptLine(asked.phrase), thought: known.thought, verses: verses.slice(0, JUDGED_MOST) }), performance.now() + JUDGED_WITHIN_MS, () => new Error('The verses were not read in time'));
      // Another tab may have asked the thought anew meanwhile: the verdict is of the answer it was asked with.
      kept.save({ thoughts: kept.readFresh().thoughts.map((one) => (one.key === key && one.thought === known.thought ? { ...one, saying } : one)) });
    } catch {
      refused.add(judgeKey(key));
    }
    return null;
  })().finally(() => { asking.delete(judgeKey(key)); tell(); });
  asking.set(judgeKey(key), run);
  tell();
  await run;
}

/** What is known of a phrase's thought, and whether it is being asked; null asks about nothing. */
export function useThought(asked: ThoughtPhrase | null): ThoughtState | null {
  const thoughts = kept.useChoice();
  useSyncExternalStore((listener) => { listeners.add(listener); return () => { listeners.delete(listener); }; }, () => stirred, () => 0);
  return asked ? stateOf(thoughtKey(asked), thoughts) : null;
}

/** The verses the words searched were taken from, each once. */
export const versesOf = ({ terms, offered }: FoundWordsSearch): string[] => [...new Set(terms.flatMap((term) => offered.find((word) => word.term === term)?.verse ?? []))];

/**
 * Several words of a verse as the phrase they make there, in the order of the verse; one word has no thought of its own, its sense is
 * asked; nor has a whole long verse. */
export function wordsPhrase(words: FoundWordsSearch, bible: BibleId): ThoughtPhrase | null {
  if (words.terms.length < 2) return null;
  const phrase = words.offered.filter(({ term }, at) => words.terms.includes(term) && words.offered.findIndex((word) => word.term === term) === at).map(({ shown }) => shown).join(' ');
  return phrase.length <= LONGEST_PHRASE ? { bible, phrase, verse: versesOf(words).join(', ') } : null;
}

/** The thought of the words taken from a verse, asked once by the person's own search; `again` after a refusal. */
export function useWordsThought(words: FoundWordsSearch | null, bible: BibleId): (ThoughtState & { again: () => void }) | null {
  const phrase = useMemo(() => (words ? wordsPhrase(words, bible) : null), [words, bible]);
  const state = useThought(phrase);
  useEffect(() => { if (phrase && words) void askThought(phrase, () => versesOf(words)); }, [phrase, words]);
  return state && phrase && words ? { ...state, again: () => { void askThought(phrase, () => versesOf(words), { again: true }); } } : null;
}

export function resetThoughtsForTests(): void {
  asking.clear();
  refused.clear();
  kept.resetForTests();
}

