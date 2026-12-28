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

/** The line whose like are looked for, or null when they are not (`wantsSimilar`). Only over the whole Bible: while books still arrive, the nearest of a few would be shown for the nearest of all. */
const queryOf = ({ reading, answer }: LineChoice, { indexed, total }: SearchIndexState) => (indexed >= total && reading.kind === 'search' && wantsSimilar(reading, answer) ? reading.query : null);

/** The verses like the line, worked out at once: a walk over the whole Bible. */
export function similarOf(choice: LineChoice, state: SearchIndexState, language: SearchLanguage): SimilarVerses | null {
  const query = queryOf(choice, state);
  if (!query) return null;
  // Every word as written, the short ones too: «Скинь я» may be one word split by dictation.
  const except = new Set((choice.answer?.hits ?? []).map((hit) => `${hit.book} ${hit.chapter}:${hit.verse}`));
  return similarVerses(state.index, wordsOfText(query.text), language, { except, within: (hit) => inScope(hit, query.scope) });
}

/** The verses like the line, once it rests; 'pending' until then, null when they are not looked for (`wantsSimilar`). */
export function useSimilar(choice: LineChoice, state: SearchIndexState, language: SearchLanguage): SimilarVerses | 'pending' | null {
  const query = queryOf(choice, state);
  const of = query ? `${state.index.id} ${state.version} ${JSON.stringify([query.scope, query.text])}` : null;
  const [found, setFound] = useState<{ of: string; verses: SimilarVerses } | null>(null);
  useEffect(() => {
    if (of === null || !query) return undefined;
    const rest = setTimeout(() => {
      const verses = similarOf(choice, state, language);
      if (verses) setFound({ of, verses });
    }, REST_MS);
    return () => clearTimeout(rest);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `of` stands for the query and the books searched
  }, [of, language]);
  if (of === null) return null;
  return found?.of === of ? found.verses : 'pending';
}
