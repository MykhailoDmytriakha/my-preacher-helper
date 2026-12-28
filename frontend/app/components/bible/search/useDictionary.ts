'use client';

import { useEffect, useState } from 'react';

import { onlyItself } from '@/utils/bibleSearch/verseWords';
import { versesOfSets, type SetsFound } from '@/utils/bibleSearch/wordSets';

import { fromDictionary } from './thoughts';

import type { BibleId } from '@/utils/bibles';
import type { BibleSearchIndex } from '@/utils/bibleSearch/searchIndex';
import type { SearchIndexState } from '@/utils/bibleSearch/searchIndexStore';
import type { SearchLanguage } from '@/utils/bibleSearch/wordForms';
import type { BibleThought } from '@/utils/bibleThought';

/** Whether this Bible has a word. */
export const knownTo = (index: BibleSearchIndex, language: SearchLanguage) => (word: string): boolean => index.knows(onlyItself(word, language));
/** The verses the phrase finds as his dictionary understands it (`fromDictionary`). */
export const dictionaryFinds = (index: BibleSearchIndex, understood: BibleThought, language: SearchLanguage): SetsFound => versesOfSets(index, understood, language);

/** Over the books this device has: without a network that is all there is, and the screen says so. The line must stand still so long: the walk over the Bible is not made at every letter. */
const REST_MS = 500;

/**
 * What the dictionary of earlier searches finds for a new phrase, at once and without a network (the owner, 2026-12-25: «чем больше
 * ищешь онлайн, тем лучше… и даже офлайн улучшается качество»). Null while the line is typed, or when no word of it is known.
 */
export function useDictionary(phrase: string | null, bible: BibleId, { index, version, wordFormsReady, indexed, loading }: SearchIndexState, language: SearchLanguage, learned: number): SetsFound | null {
  // `learned` changes when the dictionary does: read before it was here, a phrase is read again.
  const [found, setFound] = useState<{ of: string; found: SetsFound } | null>(null);
  const of = phrase !== null && wordFormsReady && indexed > 0 && !loading ? `${bible} ${version} ${learned} ${phrase}` : null;
  useEffect(() => {
    if (of === null || phrase === null) return undefined;
    const rest = setTimeout(() => {
      const known = fromDictionary(bible, phrase, knownTo(index, language));
      setFound(known && { of, found: dictionaryFinds(index, known, language) });
    }, REST_MS);
    return () => clearTimeout(rest);
  }, [of, phrase, bible, index, language]);
  return found && found.of === of ? found.found : null;
}
