'use client';

import { useCallback, useMemo } from 'react';

import { BIBLES, type BibleId } from '@/utils/bibles';
import { answeringOf, chooseReading } from '@/utils/bibleSearch/lineChoice';
import { loadSearchIndex, useSearchIndex, type SearchIndexState } from '@/utils/bibleSearch/searchIndexStore';
import { searchVerseWords } from '@/utils/bibleSearch/verseWords';
import { matchesSurface } from '@/utils/bibleSearch/wordForms';
import { piecesOfText } from '@/utils/bibleSearch/words';

import { booksOf, bookSequence } from '../bookOrder';
import { useOwnWords, type OwnWord } from '../wordPick/useOwnWords';
import { ownWordsFor, senseKnown, useLearnedSenses } from '../wordPick/wordSenses';

import { foundInOrder, foundKey, type FoundSearch, type FoundVerse, type FoundWordsSearch } from './foundInBible';
import { highlightMatchersOf, litPieces } from './searchModel';

import type { WordSense } from '@/utils/wordSense';

/** `word` — which of the words searched a lit piece is of, `close` — as a word near it, not it: for words taken from a verse. */
export type FoundPieces = Array<{ text: string; lit: boolean; word?: number; close?: boolean }>;
export type FoundVerses = {
  /** In Bible order: the order the reading meets them. */
  verses: FoundVerse[];
  /** The same verses, the nearest to the verse the words came from first. */
  nearest?: FoundVerse[];
  /** How many verses have all the words, when there are several. */
  together?: number;
  /** The close words of the words searched, each with its verses. */
  close?: { of: string; word: string; count: number }[];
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

type WordsFound = Pick<FoundVerses, 'verses' | 'nearest' | 'together' | 'close' | 'part' | 'piecesOf' | 'windowOrder'>;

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

/** The verses that words taken from a verse find, in both their orders, each word lit as itself. */
function verseWordsFound(told: readonly ToldWord[], taken: readonly string[], bible: BibleId, order: readonly string[], index: SearchIndexState): WordsFound {
  const part = index.loading || index.indexed < index.total ? { done: index.indexed, total: index.total, loading: index.loading } : undefined;
  if (!index.wordFormsReady || !index.indexed) return { verses: [], nearest: [], part, piecesOf: (text) => [{ text, lit: false }], windowOrder: [] };
  const answer = searchVerseWords(index.index, {
    words: told.map(({ same, other, ...word }) => ({ ...word, same: same && new Set(same), other: other && new Set(other) })),
    language: BIBLES[bible].language,
    closeTaken: new Set(taken),
  });
  const verses = foundInOrder(answer.hits, order);
  const byKey = new Map(verses.map((verse) => [verse.key, verse]));
  const nearest = answer.nearest.flatMap((hit) => byKey.get(hit.key) ?? []);
  return {
    verses,
    nearest,
    together: told.length > 1 ? answer.together : undefined,
    close: answer.close,
    part,
    piecesOf: (text) => piecesOfText(text).map((piece) => {
      const light = piece.word === null ? undefined : answer.lights.find(({ matcher }) => matchesSurface(matcher, piece.word as string, piece.text));
      return light ? { text: piece.text, lit: true, word: light.word, close: light.close } : { text: piece.text, lit: false };
    }),
    windowOrder: nearest.map((verse) => verse.key),
  };
}

/** The verses the search shown in the Bible finds — read by the search's own rules over the same index as its window. */
export function useFoundVerses(found: FoundSearch | null, bible: BibleId): FoundVerses | null {
  const books = useMemo(() => booksOf(bible), [bible]);
  const order = useMemo(() => bookSequence(books), [books]);
  const active = Boolean(found && found.bible === bible);
  const index = useSearchIndex(bible, order, active);
  const senses = useLearnedSenses();
  const { words: own } = useOwnWords(Boolean(active && found?.words));
  const retryPreparation = useCallback(() => { void loadSearchIndex(bible, order); }, [bible, order]);
  // As text: the map grows by words of other verses too, and then this search, over the whole Bible, is not made again.
  const told = active && found?.words ? JSON.stringify(toldWords(found.words, bible, senses, own)) : null;
  return useMemo(() => {
    if (!found || !active) return null;
    if (found.words && told) return { ...verseWordsFound(JSON.parse(told) as ToldWord[], found.words.close, bible, order, index), loading: index.loading, preparationFailed: Boolean(index.wordFormsError), retryPreparation };
    const { reading, answer } = chooseReading(found.line, { bible, books, asWords: found.asWords }, answeringOf(index.index, index.indexed, books, index.wordFormsReady));
    if (reading.kind !== 'search' || !answer) return { verses: [], piecesOf: (text) => [{ text, lit: false }], windowOrder: [], loading: index.loading, preparationFailed: Boolean(index.wordFormsError), retryPreparation };
    const matchers = highlightMatchersOf(reading.query, answer.matchers);
    return {
      verses: foundInOrder(answer.hits, order),
      piecesOf: (text) => litPieces(text, matchers),
      windowOrder: answer.hits.map((hit) => foundKey(hit.book, hit.chapter, hit.verse)),
      loading: index.loading,
      preparationFailed: Boolean(index.wordFormsError),
      retryPreparation,
    };
  }, [found, active, bible, books, order, index, retryPreparation, told]);
}
