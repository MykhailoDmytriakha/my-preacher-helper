'use client';

import { useCallback, useEffect, useMemo } from 'react';

import { BIBLES, type BibleId } from '@/utils/bibles';
import { answeringOf, chooseReading } from '@/utils/bibleSearch/lineChoice';
import { loadSearchIndex, useSearchIndex, type SearchIndexState } from '@/utils/bibleSearch/searchIndexStore';
import { searchVerseWords, verseName, versesInCloseWords } from '@/utils/bibleSearch/verseWords';
import { familyMatcher } from '@/utils/bibleSearch/wordFamilies';
import { matcherOf, matchesSurface, type SearchLanguage } from '@/utils/bibleSearch/wordForms';
import { normalizeWord, piecesOfText } from '@/utils/bibleSearch/words';
import { versesOfSets } from '@/utils/bibleSearch/wordSets';
import { placesOfThought, type BibleThought } from '@/utils/bibleThought';
import { isBrowserOffline } from '@/utils/connectivity';
import { useTranslation } from '@locales/useTranslation';

import { booksOf, bookSequence } from '../bookOrder';
import { useOwnWords, type OwnWord } from '../wordPick/useOwnWords';
import { ownWordsFor, senseKnown, useLearnedSenses } from '../wordPick/wordSenses';

import { foundInOrder, foundKey, foundPlaceOf, type FoundSearch, type FoundVerse, type FoundWordsSearch } from './foundInBible';
import { highlightMatchersOf, litPieces, wordGroups, type FoundGroup } from './searchModel';
import { askWhichSay, useThought, versesOf, wordsPhrase } from './thoughts';
import { useWordsRead } from './useWordsRead';

import type { VerseHit } from '@/utils/bibleSearch/searchIndex';
import type { WordSense } from '@/utils/wordSense';

/** `word` — which of the words searched a lit piece is of, `close` — as a word near it, not it: for words taken from a verse. */
export type FoundPieces = Array<{ text: string; lit: boolean; word?: number; close?: boolean }>;
export type FoundVerses = {
  /** In Bible order: the order the reading meets them. */
  verses: FoundVerse[];
  /** The same verses by meaning: the nearest to the verse the words came from first, or as the search window lists them; none when that is the Bible's order too, with no parts to name. */
  nearest?: FoundVerse[];
  /** The window's headings over the verses by meaning. */
  groups?: readonly FoundGroup[];
  /** How many verses have all the words, when there are several. */
  together?: number;
  /** The close words of the words searched, each with its verses. */
  close?: { of: string; word: string; count: number }[];
  /** What the words say together in their verse, and how many verses that say it stand first (`thoughts.ts`). */
  thought?: { said: string; count: number };
  /** How much of the Bible was searched, while it is not all of it. */
  part?: { done: number; total: number; loading: boolean };
  /** A verse's words, what the search found marked — worked out only for the rows the list draws. */
  piecesOf: (text: string) => FoundPieces;
  /** The keys in the search window's own order, to know how many verses it must show to stand on one. */
  windowOrder: string[];
  /** Books still arriving: the list may grow. */
  loading: boolean;
  preparationFailed?: boolean;
  retryPreparation?: () => void;
};

type WordsFound = Pick<FoundVerses, 'verses' | 'nearest' | 'together' | 'thought' | 'close' | 'part' | 'piecesOf' | 'windowOrder'>;

/** A word searched with what is told of it: its sense's verses, and the close words, the person's first. */
type ToldWord = { term: string; same?: string[]; other?: string[]; close: string[] };
function toldWords(words: FoundWordsSearch, bible: BibleId, senses: readonly WordSense[], own: readonly OwnWord[]): ToldWord[] {
  return words.terms.map((term) => {
    const verse = words.offered.find((word) => word.term === term)?.verse;
    if (!verse) return { term, close: [] };
    const known = senseKnown(senses, bible, verse, term);
    // One the map names too is his.
    const close = [...ownWordsFor(own, senses, bible, verse, term).map(({ word }) => word), ...(known?.close ?? [])];
    return known ? { term, same: [verse, ...known.same], other: known.other, close } : { term, close };
  });
}

/** For each word taken from the verse, the other words of the idea it belongs to: they may stand for it. */
const closeOf = ({ ideas }: BibleThought, terms: readonly string[], language: SearchLanguage) => terms.map((term) => {
  const own = matcherOf(term, language);
  const kin = familyMatcher(own, language);
  const is = (word: string) => own.test(normalizeWord(word)) || Boolean(kin?.test(normalizeWord(word)));
  return { of: term, words: ideas.filter(({ words }) => words.some(({ word }) => is(word))).flatMap(({ words }) => words.filter(({ word, out }) => !out && !is(word)).map(({ word }) => word)) };
});

/** The verses that words taken from a verse find, in both their orders, each word lit as itself. */
function verseWordsFound(told: readonly ToldWord[], taken: readonly string[], bible: BibleId, order: readonly string[], index: SearchIndexState, thought: BibleThought | null, from: readonly string[]): WordsFound {
  const part = index.loading || index.indexed < index.total ? { done: index.indexed, total: index.total, loading: index.loading } : undefined;
  if (!index.wordFormsReady || !index.indexed) return { verses: [], nearest: [], part, piecesOf: (text) => [{ text, lit: false }], windowOrder: [] };
  const answer = searchVerseWords(index.index, {
    words: told.map(({ same, other, ...word }) => ({ ...word, same: same && new Set(same), other: other && new Set(other) })),
    language: BIBLES[bible].language,
    closeTaken: new Set(taken),
  });
  // The verses that say the same thought stand first, the verse of the words before them; some have none of the words, and join the list.
  const places = thought ? placesOfThought(thought) : [];
  // The same words, sets and dictionary as in the search line: a verse found by them and read for the thought says it too.
  const byWords = thought ? versesOfSets(index.index, thought, BIBLES[bible].language).hits.filter(({ key }) => thought.judged.get(key)).map(({ key }) => key) : [];
  const said = places.length || byWords.length ? [...new Set([...from, ...places, ...byWords])] : [];
  const has = new Set(answer.hits.map((hit) => hit.key));
  const joined = said.filter((key) => !has.has(key)).flatMap((key): VerseHit[] => {
    const { bookId, chapter, verse } = foundPlaceOf(key);
    const text = index.index.verseText(bookId, chapter, verse);
    return text ? [{ book: bookId, chapter, verse, text }] : [];
  });
  // Several words: those that meet in one verse by a close word stand before the verses with one of them alone.
  const paired = told.length > 1
    ? versesInCloseWords(index.index, told.map(({ term }) => term), [...told.map(({ term, close }) => ({ of: term, words: close })), ...(thought ? closeOf(thought, told.map(({ term }) => term), BIBLES[bible].language) : [])], BIBLES[bible].language)
    : null;
  const pairs = paired?.hits.filter((hit) => !said.includes(verseName(hit))) ?? [];
  const added = new Map([...joined, ...pairs.filter((hit) => !has.has(verseName(hit)))].map((hit) => [verseName(hit), hit]));
  const verses = foundInOrder([...answer.hits, ...added.values()], order);
  const byKey = new Map(verses.map((verse) => [verse.key, verse]));
  const first = said.flatMap((key) => byKey.get(key) ?? []);
  const whole = answer.nearest.filter((hit) => told.length > 1 && hit.together === told.length && !pairs.some((pair) => verseName(pair) === hit.key));
  const nearest = [...new Set([...said, ...whole.map((hit) => hit.key), ...pairs.map(verseName), ...answer.nearest.map((hit) => hit.key)])].flatMap((key) => byKey.get(key) ?? []);
  return {
    verses,
    nearest,
    together: told.length > 1 ? whole.length : undefined,
    thought: thought && first.length ? { said: thought.thought, count: first.length } : undefined,
    close: answer.close,
    part,
    piecesOf: (text) => piecesOfText(text).map((piece) => {
      const light = piece.word === null ? undefined : answer.lights.find(({ matcher }) => matchesSurface(matcher, piece.word as string, piece.text));
      if (light) return { text: piece.text, lit: true, word: light.word, close: light.close };
      const word = piece.word === null || !paired ? -1 : paired.closeOf(piece.word);
      return word < 0 ? { text: piece.text, lit: false } : { text: piece.text, lit: true, word, close: true };
    }),
    windowOrder: nearest.map((verse) => verse.key),
  };
}

/** The verses words taken from a verse find, with what is known of the words: for the list beside the text, and to count it in the history. */
export const foundOfWords = (words: FoundWordsSearch, { bible, order, index, senses, own, thought }: { bible: BibleId; order: readonly string[]; index: SearchIndexState; senses: readonly WordSense[]; own: readonly OwnWord[]; thought: BibleThought | null }): WordsFound =>
  verseWordsFound(toldWords(words, bible, senses, own), words.close, bible, order, index, thought, wordsPhrase(words, bible) ? versesOf(words) : []);

/** The verses as the search window lists them, when that says more than the Bible's order: another order, or parts under their headings. */
function inWindowOrder(verses: readonly FoundVerse[], windowOrder: readonly string[], groups: readonly FoundGroup[] = []): Pick<FoundVerses, 'nearest' | 'groups'> {
  if (groups.length < 2 && windowOrder.every((key, index) => key === verses[index]?.key)) return {};
  const byKey = new Map(verses.map((verse) => [verse.key, verse]));
  return { nearest: windowOrder.flatMap((key) => byKey.get(key) ?? []), groups };
}

/** The verses the search shown in the Bible finds — read by the search's own rules over the same index as its window. */
export function useFoundVerses(found: FoundSearch | null, bible: BibleId): FoundVerses | null {
  const { t } = useTranslation();
  const books = useMemo(() => booksOf(bible), [bible]);
  const order = useMemo(() => bookSequence(books), [books]);
  const active = Boolean(found && found.bible === bible);
  const index = useSearchIndex(bible, order, active);
  const senses = useLearnedSenses();
  const { words: own } = useOwnWords(Boolean(active && found?.words));
  const retryPreparation = useCallback(() => { void loadSearchIndex(bible, order); }, [bible, order]);
  // As text: the map grows by words of other verses too, and then this search, over the whole Bible, is not made again.
  const phrase = useMemo(() => (active && found?.words ? wordsPhrase(found.words, bible) : null), [active, found, bible]);
  const thoughtState = useThought(phrase);
  const known = thoughtState?.known ?? null;
  // Until its words are looked up the list goes by the words chosen alone.
  const thought = useWordsRead(known, index, BIBLES[bible].language) ? known : null;
  const isWhole = index.wordFormsReady && index.indexed >= index.total;
  useEffect(() => {
    if (!phrase || !thought || !isWhole || thought.judged.size || thoughtState?.judging || isBrowserOffline()) return;
    const named = new Set(placesOfThought(thought));
    void askWhichSay(phrase, versesOfSets(index.index, thought, BIBLES[phrase.bible].language).hits.filter(({ key }) => !named.has(key)).map(({ key }) => key));
  }, [phrase, thought, thoughtState?.judging, isWhole, index.index]);
  const told = active && found?.words ? JSON.stringify(toldWords(found.words, bible, senses, own)) : null;
  return useMemo(() => {
    if (!found || !active) return null;
    if (found.words && told) return { ...verseWordsFound(JSON.parse(told) as ToldWord[], found.words.close, bible, order, index, thought, phrase ? versesOf(found.words) : []), loading: index.loading, preparationFailed: Boolean(index.wordFormsError), retryPreparation };
    if (found.byThought) {
      const { verses, windowOrder, groups, matchers } = found.byThought;
      return { verses: [...verses], ...inWindowOrder(verses, windowOrder, groups), piecesOf: (text) => litPieces(text, matchers), windowOrder: [...windowOrder], loading: false };
    }
    const { reading, answer } = chooseReading(found.line, { bible, books, asWords: found.asWords }, answeringOf(index.index, index.indexed, books, index.wordFormsReady));
    if (reading.kind !== 'search' || !answer) return { verses: [], piecesOf: (text) => [{ text, lit: false }], windowOrder: [], loading: index.loading, preparationFailed: Boolean(index.wordFormsError), retryPreparation };
    const matchers = highlightMatchersOf(reading.query, answer.matchers);
    const verses = foundInOrder(answer.hits, order);
    const windowOrder = answer.hits.map((hit) => foundKey(hit.book, hit.chapter, hit.verse));
    return {
      verses,
      ...inWindowOrder(verses, windowOrder, wordGroups(t, answer)),
      piecesOf: (text) => litPieces(text, matchers),
      windowOrder,
      loading: index.loading,
      preparationFailed: Boolean(index.wordFormsError),
      retryPreparation,
    };
  }, [found, active, bible, books, order, index, retryPreparation, told, thought, phrase, t]);
}
