'use client';

import { useCallback, useMemo } from 'react';

import { BIBLES, type BibleId } from '@/utils/bibles';
import { answeringOf, chooseReading } from '@/utils/bibleSearch/lineChoice';
import { loadSearchIndex, useSearchIndex, type SearchIndexState } from '@/utils/bibleSearch/searchIndexStore';
import { searchVerseWords } from '@/utils/bibleSearch/verseWords';
import { matchesSurface } from '@/utils/bibleSearch/wordForms';
import { piecesOfText } from '@/utils/bibleSearch/words';

import { booksOf, bookSequence } from '../bookOrder';
import { senseKnown, useLearnedSenses, type WordSense } from '../wordPick/wordSenses';

import { foundInOrder, foundKey, type FoundSearch, type FoundVerse, type FoundWordsSearch } from './foundInBible';
import { highlightMatchersOf, litPieces } from './searchModel';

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

/** The verses that words taken from a verse find, in both their orders, each word lit as itself. */
function verseWordsFound(words: FoundWordsSearch, bible: BibleId, order: readonly string[], index: SearchIndexState, senses: readonly WordSense[]): WordsFound {
  const part = index.loading || index.indexed < index.total ? { done: index.indexed, total: index.total, loading: index.loading } : undefined;
  if (!index.wordFormsReady || !index.indexed) return { verses: [], nearest: [], part, piecesOf: (text) => [{ text, lit: false }], windowOrder: [] };
  const answer = searchVerseWords(index.index, {
    words: words.terms.map((term) => {
      const verse = words.offered.find((word) => word.term === term)?.verse;
      const known = verse ? senseKnown(senses, bible, verse, term) : null;
      return known && verse ? { term, same: new Set([verse, ...known.same]), other: new Set(known.other), close: known.close } : { term };
    }),
    language: BIBLES[bible].language,
    closeTaken: new Set(words.close),
  });
  const verses = foundInOrder(answer.hits, order);
  const byKey = new Map(verses.map((verse) => [verse.key, verse]));
  const nearest = answer.nearest.flatMap((hit) => byKey.get(hit.key) ?? []);
  return {
    verses,
    nearest,
    together: words.terms.length > 1 ? answer.together : undefined,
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
  const retryPreparation = useCallback(() => { void loadSearchIndex(bible, order); }, [bible, order]);
  return useMemo(() => {
    if (!found || !active) return null;
    if (found.words) return { ...verseWordsFound(found.words, bible, order, index, senses), loading: index.loading, preparationFailed: Boolean(index.wordFormsError), retryPreparation };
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
  }, [found, active, bible, books, order, index, retryPreparation, senses]);
}
