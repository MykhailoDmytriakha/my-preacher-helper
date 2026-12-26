import { seated } from './seated';
import { shortNounFormsOf } from './shortNounForms';
import { familyMatcher } from './wordFamilies';
import { formsOfLexeme, lexemeIdOf, lexicalIdsOf } from './wordFormLexicon';
import { matcherOf, type SearchLanguage, type WordMatcher } from './wordForms';
import { normalizeWord } from './words';

import type { BibleSearchIndex, VerseHit } from './searchIndex';

/**
 * WORDS TAKEN FROM A VERSE, SEARCHED OVER THE WHOLE BIBLE (the owner, 2026-12-19: Revelation 3:19, «ревностен»). A line typed
 * answers in the order of the books; here the verses may also stand by how near they are to the verse the words came from, in
 * one list without parts (the owner, 2026-12-20: «поиск не нужно разделять, все в одном, только сортировка стихов какая-то
 * умная»). Nearest first:
 * 1. the verses where more of the words meet;
 * 2. among them by what each word is there: the word or its kin in the sense of its own verse; the word itself, the sense not
 *    told; a word of the same root, the sense not told; a close word the person asked for («усердие»);
 * 3. last, a verse where the word is told to speak of something else: a husband's jealousy beside zeal for God.
 * Which sense a verse has is said by a model and may be wrong or not come at all: it moves a verse up or down and never takes
 * one away.
 */
const SAME = 0;
const WORD = 1;
const KIN = 2;
const CLOSE = 3;
const OTHER = 4;

export type VerseWord = {
  /** The word as compared (`normalizeWord`), in the form it has in the verse. */
  term: string;
  /** The verses told to have it in the sense of its own verse, that verse among them, and in another one: «Titus 2:14». */
  same?: ReadonlySet<string>;
  other?: ReadonlySet<string>;
  /** Words near it in meaning. */
  close?: readonly string[];
};

export type VerseWordsSearch = {
  words: readonly VerseWord[];
  language: SearchLanguage;
  /** The close words asked for: found beside the words themselves. A close word is searched by its letters in every sense it has. */
  closeTaken?: ReadonlySet<string>;
};

/** `together` — how many of the words meet in the verse, each at a place of its own and none in another sense. */
export type WordsHit = VerseHit & { key: string; together: number; rank: number; own: boolean };

/** What to light in a verse: the matcher, which of the words it is of, and whether it is a close word of it. */
export type WordLight = { matcher: WordMatcher; word: number; close: boolean };

export type VerseWordsAnswer = {
  /** In the order of the Bible's books. */
  hits: WordsHit[];
  /** The same verses, nearest first. */
  nearest: WordsHit[];
  /** How many verses have all the words together. */
  together: number;
  /** The close words this Bible really has, each with its word and the verses it stands in. */
  close: { of: string; word: string; count: number }[];
  lights: WordLight[];
};

/** A verse as the search names it, «Revelation 3:19». */
export const verseName = (at: { book: string; chapter: number; verse: number }): string => `${at.book} ${at.chapter}:${at.verse}`;

/**
 * Whether a word of a verse can be taken for a search. One and two letters are joining words («и», «Я», "of") that stand in
 * every other verse — but for the short nouns the search knows («ад», «ум»).
 */
export const canTakeWord = (term: string, language: SearchLanguage): boolean =>
  term.length > 2 || (language !== 'en' && shortNounFormsOf(term, language) !== undefined);

type Known = { own: WordMatcher; kin: WordMatcher | null; close: Map<string, WordMatcher>; word: VerseWord };

/**
 * A close word is searched only in the forms that are no other word's: «дороги» of Isaiah 30:11
 * is of «дорога», though «дорогой» has that form too (the owner's picture, 2026-12-20). In all of those: named as a dictionary has it,
 * «сжалиться» was not found as «сжалился» (the owner, 2026-12-25).
 */
export function onlyItself(name: string, language: SearchLanguage): WordMatcher {
  const matcher = matcherOf(normalizeWord(name), language);
  if (language === 'en') return matcher;
  const readings = lexicalIdsOf(matcher.term, language);
  const id = lexemeIdOf(matcher.term, language) ?? (readings.length === 1 ? readings[0] : undefined);
  if (id === undefined) return matcher;
  const forms = new Set(formsOfLexeme(id, language).filter((form) => lexicalIdsOf(form, language).length === 1));
  return { ...matcher, key: `itself:${language}:${id}`, testSurface: undefined, test: (word) => forms.has(word) };
}

/** What a close word brings to the search of a word: the one rule for those a model names and those a person writes. */
function closeWordOf(index: BibleSearchIndex, name: string, language: SearchLanguage, own: WordMatcher, kin: WordMatcher | null): { is: 'new' | 'covered' | 'absent'; matcher: WordMatcher } {
  const matcher = onlyItself(name, language);
  const term = normalizeWord(name);
  if (own.test(term) || kin?.test(term)) return { is: 'covered', matcher };
  return { is: index.knows(matcher) ? 'new' : 'absent', matcher };
}

/**
 * The same asked of a word a person writes beside `term`, before it is kept: `absent` — this Bible does not have it; `covered` — the
 * word it stands beside finds it already, by a form or the root; `short` — a joining word (`canTakeWord`); `here` — it is one of
 * those `beside` already, under that one's spelling.
 */
export type WrittenWord = { is: 'new' | 'covered' | 'absent' | 'short' } | { is: 'here'; word: string };
export function writtenWord(index: BibleSearchIndex, term: string, name: string, language: SearchLanguage, beside: readonly string[]): WrittenWord {
  if (!canTakeWord(normalizeWord(name), language)) return { is: 'short' };
  const own = matcherOf(term, language);
  const { is, matcher } = closeWordOf(index, name, language, own, familyMatcher(own, language));
  const here = is === 'new' ? beside.find((one) => onlyItself(one, language).key === matcher.key) : undefined;
  return here === undefined ? { is } : { is: 'here', word: here };
}

/** Of the close words suggested, those that bring something, each once. */
function closeMatchers(index: BibleSearchIndex, word: VerseWord, language: SearchLanguage, own: WordMatcher, kin: WordMatcher | null): Map<string, WordMatcher> {
  const found = new Map<string, WordMatcher>();
  const keys = new Set<string>();
  for (const name of word.close ?? []) {
    const { is, matcher } = closeWordOf(index, name, language, own, kin);
    if (is !== 'new' || keys.has(matcher.key)) continue;
    keys.add(matcher.key);
    found.set(name, matcher);
  }
  return found;
}

/** The verses the words find, and how near each is. */
export function searchVerseWords(index: BibleSearchIndex, { words, language, closeTaken }: VerseWordsSearch): VerseWordsAnswer {
  const known: Known[] = words.map((word) => {
    const own = matcherOf(word.term, language);
    const kin = familyMatcher(own, language);
    return { own, kin, close: closeMatchers(index, word, language, own, kin), word };
  });
  // A word near two of the words is said once, of the first of them.
  const offered = new Map<string, { of: string; matcher: WordMatcher }>();
  known.forEach(({ close, word }) => close.forEach((matcher, name) => { if (!offered.has(name)) offered.set(name, { of: word.term, matcher }); }));
  const names = [...offered.keys()];
  const taken = known.map(({ close }) => [...close].filter(([name]) => closeTaken?.has(name)).map(([, matcher]) => matcher));
  const lights: WordLight[] = [
    ...known.map(({ own }, word) => ({ matcher: own, word, close: false })),
    ...known.flatMap(({ kin }, word) => (kin ? [{ matcher: kin, word, close: false }] : [])),
    ...taken.flatMap((matchers, word) => matchers.map((matcher) => ({ matcher, word, close: true }))),
  ];

  // Asked of each word at each place: its own forms, its kin, then its close words. The close words are counted on the way.
  const asked = known.map(({ own, kin }, n) => [{ rank: WORD, matcher: own }, ...(kin ? [{ rank: KIN, matcher: kin }] : []), ...taken[n].map((matcher) => ({ rank: CLOSE, matcher }))]);
  const counted = names.map((name) => [(offered.get(name) as { matcher: WordMatcher }).matcher]);
  const closeCounts = names.map(() => 0);
  const hits: WordsHit[] = [];
  if (!known.length) return { hits, nearest: [], together: 0, close: [], lights };
  for (const { at, ...hit } of index.standing([...asked.map((each) => each.map(({ matcher }) => matcher)), ...counted])) {
    names.forEach((_, n) => { if (at[known.length + n].some((found) => found >= 0)) closeCounts[n] += 1; });
    const key = verseName(hit);
    let own = false;
    let stands = false;
    const ranks = known.map(({ word }, n) => {
      const told = word.same?.has(key) ? SAME : word.other?.has(key) ? OTHER : null;
      const places = at[n];
      for (let place = 0; place < places.length; place += 1) {
        if (places[place] < 0) continue;
        stands = true;
        const { rank } = asked[n][places[place]];
        if (rank === WORD) own = true;
        places[place] = told !== null && rank !== CLOSE ? told : rank;
      }
      return places;
    });
    if (stands) hits.push({ ...hit, key, own, ...seated(ranks, OTHER) });
  }
  let nearest: WordsHit[] | undefined;
  return {
    hits,
    // The order of the books holds among the equally near: the sort is stable. Worked out when asked for: a count needs no order.
    get nearest() { return nearest ??= [...hits].sort((a, b) => b.together - a.together || a.rank - b.rank); },
    together: known.length > 1 ? hits.filter((hit) => hit.together === known.length).length : 0,
    close: names.map((word, n) => ({ of: (offered.get(word) as { of: string }).of, word, count: closeCounts[n] })),
    lights,
  };
}

export type CloseVerses = { hits: VerseHit[]; /** The close words that found them, as named. */ words: string[]; matchers: WordMatcher[]; /** Which of the words asked a word of a verse is a close word of; -1 — of none. */ closeOf: (word: string) => number };

/**
 * THE LINE SAID IN OTHER WORDS (the owner, 2026-12-25: «помиловал Господь» did not bring «сжалился», «пожалел»). Every word of the
 * line stands in the verse, itself or by a close word, each at a place of its own, and one of them at least by a close word: alone a
 * close word is found in every sense it has, beside the rest of the line it keeps to this one. The nearest words first: `close`
 * names them in that order. `andItself` — the verses that have the line in its own words too, before the others.
 */
export function versesInCloseWords(index: BibleSearchIndex, terms: readonly string[], close: readonly { of: string; words: readonly string[] }[], language: SearchLanguage, { andItself = false }: { andItself?: boolean } = {}): CloseVerses {
  const asked = [...new Set(terms.map(normalizeWord))].filter((term) => canTakeWord(term, language)).map((term) => {
    const own = matcherOf(term, language);
    const named = close.filter(({ of }) => normalizeWord(of) === term).flatMap(({ words }) => words);
    return { own, close: [...closeMatchers(index, { term, close: named }, language, own, null)] };
  });
  if (!asked.some((word) => word.close.length)) return { hits: [], words: [], matchers: [], closeOf: () => -1 };
  // How far each word of the Bible is from each word asked: the word itself nought, its close words one, two… as they were named.
  const FAR = 1 + Math.max(...asked.map((word) => word.close.length));
  const ranks = asked.map(({ own, close: near }) => Int8Array.from(index.words, (word) => {
    if (own.test(word)) return 0;
    const at = near.findIndex(([, matcher]) => matcher.test(word));
    return at < 0 ? -1 : at + 1;
  }));
  const found: { hit: VerseHit; rank: number }[] = [];
  const used = asked.map(() => new Set<number>());
  index.weigh(ranks.map((each) => Float32Array.from(each, (rank) => (rank < 0 ? 0 : 1))), (verse, near) => {
    if (near.some((weight) => weight === 0)) return;
    const places = ranks.map((each) => Int8Array.from(verse.words, (id) => each[id]));
    const { together, rank } = seated(places, FAR);
    if (together < asked.length || (!andItself && rank === 0)) return;
    if (rank > 0) places.forEach((each, n) => { if (!each.includes(0)) each.forEach((at) => { if (at > 0) used[n].add(at - 1); }); });
    found.push({ hit: { book: verse.book, chapter: verse.chapter, verse: verse.verse, text: verse.text }, rank });
  });
  return {
    hits: found.sort((a, b) => a.rank - b.rank).map(({ hit }) => hit),
    words: asked.flatMap(({ close: near }, n) => near.filter((_, at) => used[n].has(at)).map(([name]) => name)),
    matchers: asked.flatMap(({ own, close: near }) => [own, ...near.map(([, matcher]) => matcher)]),
    closeOf: (word) => asked.findIndex(({ close: near }) => near.some(([, matcher]) => matcher.test(word))),
  };
}
