import { onlyItself, verseName } from './verseWords';
import { familyMatcher } from './wordFamilies';
import { matcherOf, type SearchLanguage, type WordMatcher } from './wordForms';
import { normalizeWord } from './words';

import type { BibleSearchIndex, VerseHit } from './searchIndex';
import type { BibleThought, MapWord } from '../bibleThought';

/**
 * THE WHOLE BIBLE SEARCHED BY THE WORDS OF A THOUGHT (the owner, 2026-12-25: «при сочетании определенных слов… будет выстраиваться
 * группа стихов»). A verse is found when the words of one set stand in it, each at a place of its own: the word itself, any of its
 * forms or its kin, or, a step farther, another word of the same idea: «усердие» where the set says «ревность». The nearest first.
 * Words alone still bring verses that say something else: the list is read for the thought after (`askWhichSay`).
 */
export type SetHit = {
  key: string; hit: VerseHit;
  /** The ideas it speaks of, by number, and the words of them that stand in it. */
  ideas: number[]; words: string[];
};
/** `ideas` — with the words a person can tell apart: those of one root find the same verses. */
export type SetsFound = { hits: SetHit[]; matchers: WordMatcher[]; ideas: BibleThought['ideas'] };

/** The other words of an idea may stand for a word of a set: so many of the nearest, and all the person added. */
const STAND_IN = 8;
/** Where the word is asked alone nothing holds the thought beside it: only its very nearest may stand for it. */
const STAND_ALONE = 3;
/** A way that finds more verses than this says too many things to tell the thought: «оставить» alone, «человек» with «грех». */
const TELLING = 150;
/** With another word standing in it the set is a guess: it must be rarer still. */
const TELLING_GUESS = 60;
const EXACT = 1;
const STOOD_IN = 0.3;

type Found = { test: (word: string) => boolean; matchers: WordMatcher[] };
/** `here` — this Bible has the word: a model names some it has not, «ревневать». */
type Finder = Found & { here: boolean };
/** The root joins the word when it does not drown it: a dictionary links «усердие» with «сердце», thirty verses with nine hundred. */
const ROOT_BRINGS = 4;

type Kept = Finder & { ids: Uint32Array };
/** What is worked out of a word over one state of one Bible: a word put out, or more asked for, does not make it again. */
let kept: { of: string; finders: Map<string, Kept> } = { of: '', finders: new Map() };

/** The words a search of this thought looks up, each once. */
const wordsAsked = ({ ideas, sets }: Pick<BibleThought, 'ideas' | 'sets'>): string[] =>
  [...new Map([...ideas.flatMap((idea) => idea.words.map(({ word }) => word)), ...sets.flat()].filter(isLongEnough).map((word) => [normalizeWord(word), word])).values()];
const isLongEnough = (word: string) => normalizeWord(word).length > 2;
const stateOf = (index: BibleSearchIndex, language: SearchLanguage) => `${index.id} ${index.bookCount} ${language}`;

/** Whether nothing of this thought is left to look up: then its search takes one short walk. */
export const areWordsRead = (index: BibleSearchIndex, known: Pick<BibleThought, 'ideas' | 'sets'>, language: SearchLanguage): boolean =>
  wordsAsked(known).every((word) => kept.of === stateOf(index, language) && kept.finders.has(normalizeWord(word)));

/** So many words are looked up at once: a phone is not held longer than a few letters' time. */
const AT_ONCE = 4;
/** Looks the words up a few at a time, the screen free between; `isStale` ends it. */
export async function readWords(index: BibleSearchIndex, known: Pick<BibleThought, 'ideas' | 'sets'>, language: SearchLanguage, isStale: () => boolean): Promise<void> {
  const words = wordsAsked(known);
  for (let at = 0; at < words.length && !isStale(); at += AT_ONCE) {
    findersOf(index, words.slice(at, at + AT_ONCE), language);
    await new Promise((done) => { setTimeout(done, 0); });
  }
}

/** Each word of the map as it is found: its own forms, and those of its root. Counted in one walk over the Bible. */
function findersOf(index: BibleSearchIndex, words: readonly string[], language: SearchLanguage): Kept[] {
  const vocabulary = index.words;
  const of = stateOf(index, language);
  if (kept.of !== of) kept = { of, finders: new Map() };
  const { finders } = kept;
  const asked = [...new Set(words.map(normalizeWord))].filter((word) => !finders.has(word));
  if (asked.length) {
    const each = asked.map((word) => {
      const itself = onlyItself(word, language);
      const own = matcherOf(word, language);
      const kin = familyMatcher(own, language);
      const itselfIds: number[] = [];
      const rootIds: number[] = [];
      vocabulary.forEach((one, id) => {
        const is = one === own.term || itself.test(one);
        if (is) itselfIds.push(id);
        if (is || kin?.test(one)) rootIds.push(id);
      });
      return { word, own, itself, kin, itselfIds, rootIds };
    });
    const itselfAt: number[][] = [];
    const rootAt: number[][] = [];
    each.forEach(({ itselfIds, rootIds }, at) => {
      itselfIds.forEach((id) => (itselfAt[id] ??= []).push(at));
      rootIds.forEach((id) => (rootAt[id] ??= []).push(at));
    });
    const count = { itself: new Uint32Array(each.length), root: new Uint32Array(each.length) };
    const seen = { itself: new Int32Array(each.length).fill(-1), root: new Int32Array(each.length).fill(-1) };
    let verseNumber = 0;
    index.weigh([Float32Array.from(vocabulary, (_, id) => (rootAt[id] ? 1 : 0))], (verse) => {
      verseNumber += 1;
      verse.words.forEach((id) => {
        itselfAt[id]?.forEach((at) => { if (seen.itself[at] !== verseNumber) { seen.itself[at] = verseNumber; count.itself[at] += 1; } });
        rootAt[id]?.forEach((at) => { if (seen.root[at] !== verseNumber) { seen.root[at] = verseNumber; count.root[at] += 1; } });
      });
    });
    each.forEach(({ word, own, itself, kin, itselfIds, rootIds }, at) => {
      const test = (one: string) => one === own.term || itself.test(one);
      const withRoot = kin && count.root[at] <= Math.max(TELLING, ROOT_BRINGS * count.itself[at]);
      finders.set(word, { test: withRoot ? (one) => test(one) || kin.test(one) : test, matchers: withRoot ? [itself, kin] : [itself], here: count.itself[at] > 0, ids: Uint32Array.from(withRoot ? rootIds : itselfIds) });
    });
  }
  return words.map((word) => finders.get(normalizeWord(word)) as Kept);
}

/** Whether every one of the sets of places can have a place of its own. */
const eachSeated = (places: readonly (readonly number[])[], from = 0, taken: readonly number[] = []): boolean =>
  from === places.length || places[from].some((place) => !taken.includes(place) && eachSeated(places, from + 1, [...taken, place]));

export function versesOfSets(index: BibleSearchIndex, { ideas, sets }: Pick<BibleThought, 'ideas' | 'sets'>, language: SearchLanguage): SetsFound {
  const known = isLongEnough;
  const words = wordsAsked({ ideas, sets });
  const numbers = new Map(words.map((word, at) => [normalizeWord(word), at]));
  const numberOf = (word: string) => numbers.get(normalizeWord(word)) as number;
  const finders = findersOf(index, words, language);
  const finds = (word: string, other: string) => known(word) && finders[numberOf(word)].test(normalizeWord(other));
  const isHere = (word: string) => known(word) && finders[numberOf(word)].here;
  // Of the words with one root the first stands for all on the screen, his own always for itself.
  const shown = ideas.map((idea) => ({ ...idea, words: idea.words.filter((one, at) => one.own || (isHere(one.word) && !idea.words.slice(0, at).some((before) => finds(before.word, one.word)))) }));
  // So put out, a word takes its whole root with it.
  const out = ideas.flatMap((idea) => idea.words.filter((one) => one.out).map(({ word }) => word));
  const isIn = (word: string) => known(word) && !out.some((one) => one === word || finds(one, word));
  const ideaWords = ideas.map((idea) => idea.words.filter((one) => isIn(one.word)));
  const ideasOf = (word: string) => ideas.flatMap((idea, at) => (idea.words.some((one) => normalizeWord(one.word) === normalizeWord(word)) ? [at] : []));
  // The ways a set may stand in a verse: by its own words; by one that stands for another; by a word of his own.
  type Way = { places: number[][]; weight: number; always?: boolean };
  const ways = sets.flatMap((set, order): Way[] => {
    if (!set.length || !set.every(known)) return [];
    const weight = 1 + (1 - order / sets.length) / 2;
    const itself = set.map((word) => (isIn(word) ? [numberOf(word)] : []));
    const beside = (kept: (one: MapWord, at: number) => boolean) => set.map((word) => ideasOf(word).flatMap((idea) => ideaWords[idea].filter(kept).map((one) => numberOf(one.word))));
    const near = beside((one, at) => !one.own && at < (set.length > 1 ? STAND_IN : STAND_ALONE));
    const his = beside((one) => one.own);
    // One word is swapped at a time: with every word another, a set says something else.
    const swapped = (others: number[][], always?: boolean) => set.flatMap((_, at) => others[at].map((number): Way => ({ places: itself.map((own, place) => (place === at ? [number] : own)), weight: STOOD_IN * weight, always })));
    return [{ places: itself, weight: EXACT * weight }, ...swapped(near), ...swapped(his, true)].filter(({ places }) => places.every((one) => one.length));
  });
  if (!ways.length) return { hits: [], matchers: [], ideas: shown };

  const wordsAt: number[][] = [];
  finders.forEach(({ ids }, number) => ids.forEach((id) => (wordsAt[id] ??= []).push(number)));
  const any = Float32Array.from(index.words, (_, id) => (wordsAt[id] ? 1 : 0));
  const ideasAt = words.map((word) => ideasOf(word));
  const found: { hit: SetHit; by: number[] }[] = [];
  const foundBy = new Uint32Array(ways.length);
  index.weigh([any], (verse) => {
    const places = new Map<number, number[]>();
    verse.words.forEach((id, place) => wordsAt[id]?.forEach((number) => { const at = places.get(number); if (at) at.push(place); else places.set(number, [place]); }));
    const by = ways.flatMap((way, at) => {
      const seats = way.places.map(([number]) => places.get(number));
      return seats.every((one) => one !== undefined) && eachSeated(seats) ? [at] : [];
    });
    if (!by.length) return;
    by.forEach((at) => { foundBy[at] += 1; });
    const here = [...places.keys()].sort((a, b) => a - b);
    const hit = { book: verse.book, chapter: verse.chapter, verse: verse.verse, text: verse.text };
    found.push({ hit: { key: verseName(hit), hit, ideas: [...new Set(here.flatMap((number) => ideasAt[number]))].sort((a, b) => a - b), words: here.map((number) => words[number]) }, by });
  });
  const tells = (at: number) => ways[at].always || foundBy[at] <= (ways[at].weight >= EXACT ? TELLING : TELLING_GUESS);
  // The fewer verses a way finds, the more it says of each (measured 2026-12-25: 106 of 170 known verses in the first hundred, 94 without).
  const scored = found.map(({ hit, by }) => ({ hit, score: by.filter(tells).reduce((sum, at) => sum + ways[at].weight / Math.sqrt(foundBy[at]), 0) })).filter(({ score }) => score > 0);
  return { hits: scored.sort((a, b) => b.score - a.score).map(({ hit }) => hit), ideas: shown, matchers: finders.flatMap(({ matchers }, number) => (ideasAt[number].length ? matchers : [])) };
}
