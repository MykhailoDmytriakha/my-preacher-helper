'use client';

import { useCallback, useEffect, useMemo } from 'react';

import { useSearchIndex } from '@/utils/bibleSearch/searchIndexStore';
import { useTranslation } from '@locales/useTranslation';

import { booksOf, bookSequence } from '../bookOrder';

import { learnSense, senseState, useLearnedSenses, type SenseState } from './wordSenses';

import type { FoundWordsSearch, OfferedWord } from '../search/foundInBible';
import type { BibleId } from '@/utils/bibles';

export type VerseWordSense = SenseState & { word: OfferedWord; askAgain: () => void };

const placeOf = (verse: string) => {
  const at = verse.lastIndexOf(' ');
  const [chapter, number] = verse.slice(at + 1).split(':').map(Number);
  return { book: verse.slice(0, at), chapter, verse: number };
};

/**
 * What each word taken means in its verse: from the map of this device, or asked once (`wordSenses.ts`) when the whole Bible is
 * there to judge by. The search is the person's press; nothing is asked before it.
 */
export function useVerseWordSenses(words: FoundWordsSearch | null, bible: BibleId): VerseWordSense[] {
  const { t } = useTranslation();
  const order = useMemo(() => bookSequence(booksOf(bible)), [bible]);
  const { index, indexed, total, wordFormsReady } = useSearchIndex(bible, order, words !== null);
  // An answer is kept, so it is asked only with every book there: verses of a book that came later would never be judged.
  const ready = wordFormsReady && indexed > 0 && indexed >= total;
  const learned = useLearnedSenses();
  const translation = t(`bible.translations.${bible}.name`);
  const ask = useCallback((word: OfferedWord, again = false) => {
    void learnSense({ bible, ...placeOf(word.verse), term: word.term, shown: word.shown, translation, index, again });
  }, [bible, index, translation]);
  const taken = useMemo(() => (words ? words.terms.flatMap((term) => words.offered.find((word) => word.term === term) ?? []) : []), [words]);
  useEffect(() => { if (ready) taken.forEach((word) => ask(word)); }, [ask, ready, taken]);
  return taken.map((word) => ({ ...senseState(learned, bible, word.verse, word.term), word, askAgain: () => ask(word, true) }));
}
