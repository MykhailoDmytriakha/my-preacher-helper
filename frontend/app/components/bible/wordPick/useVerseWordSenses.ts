'use client';

import { useCallback, useEffect, useMemo } from 'react';

import { BIBLES, type BibleId } from '@/utils/bibles';
import { useSearchIndex } from '@/utils/bibleSearch/searchIndexStore';
import { writtenWord, type WrittenWord } from '@/utils/bibleSearch/verseWords';

import { booksOf, bookSequence } from '../bookOrder';
import { foundPlaceOf } from '../search/foundInBible';

import { useOwnWords, type OwnWord } from './useOwnWords';
import { learnSense, ownWordsFor, senseState, useLearnedSenses, type SenseState } from './wordSenses';

import type { FoundWordsSearch, OfferedWord } from '../search/foundInBible';

const askedAt = (verse: string) => { const { bookId, ...at } = foundPlaceOf(verse); return { book: bookId, ...at }; };

export type VerseWordSense = SenseState & {
  word: OfferedWord;
  /** The language of the Bible: the words and the sense are read in it. */
  language: string;
  /** Asks the model about the word whatever is known of it; null until the whole Bible is there to judge by. */
  askAgain: (() => void) | null;
  /** The close words the person wrote beside it. */
  own: readonly OwnWord[];
  /** What a word would bring here, beside those it has; null until the words of the Bible are there to tell. */
  brings: ((name: string, beside: readonly string[]) => WrittenWord) | null;
  /** Keeps a word beside it for good; null when nobody is signed in. */
  addOwn: ((name: string) => Promise<void>) | null;
  removeOwn: (words: readonly OwnWord[]) => Promise<void>;
};

/**
 * What each word taken means in its verse: from the map of this device, or asked once (`wordSenses.ts`) when the whole Bible is
 * there to judge by; and the person's own close words beside it. The search is the person's press; nothing is asked before it.
 */
export function useVerseWordSenses(words: FoundWordsSearch | null, bible: BibleId): VerseWordSense[] {
  const order = useMemo(() => bookSequence(booksOf(bible)), [bible]);
  const { index, indexed, total, wordFormsReady } = useSearchIndex(bible, order, words !== null);
  // An answer is kept, so it is asked only with every book there: verses of a book that came later would never be judged.
  const ready = wordFormsReady && indexed > 0 && indexed >= total;
  const learned = useLearnedSenses();
  const own = useOwnWords(words !== null);
  const ask = useCallback((word: OfferedWord, again = false) => {
    void learnSense({ bible, ...askedAt(word.verse), term: word.term, shown: word.shown, index, again });
  }, [bible, index]);
  const taken = useMemo(() => (words ? words.terms.flatMap((term) => words.offered.find((word) => word.term === term) ?? []) : []), [words]);
  useEffect(() => { if (ready) taken.forEach((word) => ask(word)); }, [ask, ready, taken]);
  return taken.map((word) => ({
    ...senseState(learned, bible, word.verse, word.term),
    word,
    language: BIBLES[bible].language,
    askAgain: ready ? () => ask(word, true) : null,
    own: ownWordsFor(own.words, learned, bible, word.verse, word.term),
    brings: ready ? (name, beside) => writtenWord(index, word.term, name, BIBLES[bible].language, beside) : null,
    addOwn: own.canAdd ? (name) => own.add({ bible, verse: word.verse, term: word.term, word: name }) : null,
    removeOwn: own.remove,
  }));
}
