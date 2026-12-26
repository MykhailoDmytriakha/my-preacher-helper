'use client';

import { useEffect, useReducer } from 'react';

import { areWordsRead, readWords } from '@/utils/bibleSearch/wordSets';

import type { SearchIndexState } from '@/utils/bibleSearch/searchIndexStore';
import type { SearchLanguage } from '@/utils/bibleSearch/wordForms';
import type { BibleThought } from '@/utils/bibleThought';

/**
 * Whether the words of a thought were looked up in the Bible; until then they are, a few at a time. All at once they held a slow phone
 * for two seconds just when the answer came (measured 2026-12-25).
 */
export function useWordsRead(known: BibleThought | null, { index, version, wordFormsReady }: SearchIndexState, language: SearchLanguage): boolean {
  const [, again] = useReducer((count: number) => count + 1, 0);
  const isRead = !known || !wordFormsReady || areWordsRead(index, known, language);
  useEffect(() => {
    if (isRead || !known) return undefined;
    let left = false;
    void readWords(index, known, language, () => left).then(() => { if (!left) again(); });
    return () => { left = true; };
  }, [isRead, known, index, version, language]);
  return isRead;
}
