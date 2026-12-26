'use client';

import { useEffect, useState } from 'react';

import { inScope } from '@/utils/bibleSearch/results';
import { similarVerses, type SimilarVerses } from '@/utils/bibleSearch/similar';
import { wordsOfText } from '@/utils/bibleSearch/words';

import { wantsSimilar } from './searchModel';

import type { LineChoice } from '@/utils/bibleSearch/lineChoice';
import type { SearchIndexState } from '@/utils/bibleSearch/searchIndexStore';
import type { SearchLanguage } from '@/utils/bibleSearch/wordForms';

/** A line at rest this long is read for verses like it: the walk costs a phone a few letters' time, and typing never waits for it. */
const REST_MS = 250;

/** The verses like the line, once it rests; 'pending' until then, null when they are not looked for (`wantsSimilar`). */
export function useSimilar({ reading, answer }: LineChoice, { index, indexed, total, version }: SearchIndexState, language: SearchLanguage): SimilarVerses | 'pending' | null {
  // Only over the whole Bible: while books still arrive, the nearest of a few would be shown for the nearest of all.
  const query = indexed >= total && reading.kind === 'search' && wantsSimilar(reading, answer) ? reading.query : null;
  const of = query ? `${index.id} ${version} ${JSON.stringify([query.scope, query.text])}` : null;
  const [found, setFound] = useState<{ of: string; verses: SimilarVerses } | null>(null);
  useEffect(() => {
    if (of === null || !query) return undefined;
    const rest = setTimeout(() => {
      // Every word as written, the short ones too: «Скинь я» may be one word split by dictation.
      const except = new Set((answer?.hits ?? []).map((hit) => `${hit.book} ${hit.chapter}:${hit.verse}`));
      setFound({ of, verses: similarVerses(index, wordsOfText(query.text), language, { except, within: (hit) => inScope(hit, query.scope) }) });
    }, REST_MS);
    return () => clearTimeout(rest);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `of` stands for the query and the books searched
  }, [of, language]);
  if (of === null) return null;
  return found?.of === of ? found.verses : 'pending';
}
