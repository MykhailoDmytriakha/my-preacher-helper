import { familyMatcher } from './wordFamilies';
import { lexicalFormsOf } from './wordFormLexicon';
import { matcherOf, type SearchLanguage, type WordMatcher } from './wordForms';
import { normalizeWord, wordsOfText } from './words';

import type { BibleSearchIndex, VerseHit } from './searchIndex';

/**
 * VERSES LIKE THE LINE (the owner, 2026-12-25: «хотелось бы, чтобы был нечёткий поиск… надо просто чётко набирать»). The search
 * itself asks for every word in one verse; a line remembered loosely has one word that is not there, another form, a letter
 * wrong. Here each verse is told by how much of the line it holds: a rare word counts for more than «из», the word itself for more
 * than its kin, words standing together for a little more than words apart. No network and no model.
 */
const ITSELF = 1;
const FORM = 0.95;
const KIN = 0.7;
const BEGINNING = 0.6;
/** A word this Bible does not have, one letter away from one it has; two letters, in a long word. */
const ONE_LETTER = 0.85;
const TWO_LETTERS = 0.7;
const SHORTEST_MISTYPED = 4;
const SHORTEST_TWO_LETTERS = 7;
const SHORTEST_BEGINNING = 5;

/** A word that stands in a tenth of the verses joins others: it is not lit, and two of them side by side say nothing. */
const TELLING = 2.5;
/** What a verse must hold of the line's weight, and how near the best of them it must stay. */
const ENOUGH = 0.5;
const NEAR_BEST = 0.6;
export const SIMILAR_SHOWN = 12;
/** Words of a line looked at: a page pasted into it must not hold the phone. */
const MOST_WORDS = 12;

export type SimilarVerses = { hits: VerseHit[]; matchers: WordMatcher[] };
const NONE: SimilarVerses = { hits: [], matchers: [] };

/** Whether two words are at most `most` letters apart: one put in, left out, changed, or two neighbours swapped. */
export function lettersApart(one: string, other: string, most: number): number {
  if (Math.abs(one.length - other.length) > most) return most + 1;
  let beforeLast: number[] = [];
  let last = Array.from({ length: other.length + 1 }, (_, at) => at);
  for (let i = 1; i <= one.length; i += 1) {
    const row = [i];
    let least = i;
    for (let j = 1; j <= other.length; j += 1) {
      row[j] = Math.min(last[j] + 1, row[j - 1] + 1, last[j - 1] + (one[i - 1] === other[j - 1] ? 0 : 1));
      if (i > 1 && j > 1 && one[i - 1] === other[j - 2] && one[i - 2] === other[j - 1]) row[j] = Math.min(row[j], beforeLast[j - 2] + 1);
      least = Math.min(least, row[j]);
    }
    if (least > most) return most + 1;
    beforeLast = last;
    last = row;
  }
  return last[other.length];
}

function beginsAlike(term: string, word: string): boolean {
  const needed = Math.max(SHORTEST_BEGINNING, term.length - 3);
  return term.length >= SHORTEST_BEGINNING && word.length >= needed && word.startsWith(term.slice(0, needed));
}

/** How near each word of the Bible is to the word of the line; `mistyped` — the Bible has it in no form, so its letters are doubted. */
function nearnessOf(term: string, index: BibleSearchIndex, language: SearchLanguage): Float32Array {
  const own = matcherOf(term, language);
  const kin = familyMatcher(own, language);
  const forms = language === 'en' ? null : lexicalFormsOf(term, language)?.words;
  const weights = new Float32Array(index.words.length);
  let known = false;
  index.words.forEach((word, id) => {
    if (word === term) weights[id] = ITSELF;
    else if (own.test(word) || forms?.has(word)) weights[id] = FORM;
    else if (kin?.test(word)) weights[id] = KIN;
    if (weights[id] > 0) known = true;
  });
  const most = term.length >= SHORTEST_TWO_LETTERS ? 2 : 1;
  index.words.forEach((word, id) => {
    if (weights[id] > 0) return;
    if (beginsAlike(term, word)) weights[id] = BEGINNING;
    if (known || term.length < SHORTEST_MISTYPED || word.length < SHORTEST_MISTYPED) return;
    const apart = lettersApart(term, word, most);
    if (apart <= most) weights[id] = apart === 1 ? ONE_LETTER : TWO_LETTERS;
  });
  return weights;
}

/** The verses like the words `terms`, nearest first, without those in `except` («John 6:35»). */
export function similarVerses(index: BibleSearchIndex, terms: readonly string[], language: SearchLanguage, { except, within }: {
  except?: ReadonlySet<string>; within?: (hit: VerseHit) => boolean;
} = {}): SimilarVerses {
  const asked = [...new Set(terms.map(normalizeWord))].filter((term) => /^[\p{L}\p{N}]+$/u.test(term)).slice(0, MOST_WORDS);
  if (!asked.length || !index.words.length) return NONE;
  const weights = asked.map((term) => nearnessOf(term, index, language));

  type Found = { hit: VerseHit; near: Float32Array; at: Int32Array; length: number };
  const found: Found[] = [];
  const standsIn = new Array<number>(asked.length).fill(0);
  index.weigh(weights, (verse, near, at) => {
    near.forEach((weight, n) => { if (weight > 0) standsIn[n] += 1; });
    found.push({ hit: { book: verse.book, chapter: verse.chapter, verse: verse.verse, text: verse.text }, near: near.slice(), at: at.slice(), length: verse.words.length });
  });
  // A word the Bible has nothing like still weighs: a verse with the rest of the line holds less than the whole of it.
  const worth = standsIn.map((count) => Math.log(1 + index.verseCount / (1 + count)));
  const whole = worth.reduce((sum, each) => sum + each, 0);
  const telling = worth.map((each, n) => each >= TELLING && standsIn[n] > 0);

  const scored = found.map((one) => {
    let held = 0;
    const places: number[] = [];
    one.near.forEach((near, n) => {
      held += near * worth[n];
      if (near > 0 && telling[n]) places.push(one.at[n]);
    });
    const share = held / whole;
    const together = places.length > 1 ? places.length / (Math.max(...places) - Math.min(...places) + 1) : 0;
    return { hit: one.hit, share, score: share + 0.1 * Math.min(1, together) + 0.02 * Math.min(1, (10 * places.length) / Math.max(4, one.length)) };
  }).filter(({ hit, share }) => share >= ENOUGH && (!within || within(hit)))
    .sort((a, b) => b.score - a.score);
  if (!scored.length) return NONE;
  const best = scored[0].score;
  const hits = scored.filter(({ hit, score }) => score >= best * NEAR_BEST && !except?.has(`${hit.book} ${hit.chapter}:${hit.verse}`)).slice(0, SIMILAR_SHOWN).map(({ hit }) => hit);

  const numbers = new Map(index.words.map((word, id) => [word, id]));
  const matchers = asked.flatMap((term, n): WordMatcher[] => (telling[n]
    ? [{ term, pattern: false, tooShort: false, key: `similar:${language}:${term}`, test: (word) => { const id = numbers.get(word); return id !== undefined && weights[n][id] > 0; } }]
    : []));
  return { hits, matchers };
}

export const similarTo = (index: BibleSearchIndex, line: string, language: SearchLanguage): SimilarVerses => similarVerses(index, wordsOfText(line), language);
