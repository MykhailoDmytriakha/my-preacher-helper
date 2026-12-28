'use client';

import { useEffect, useMemo, useReducer, useRef } from 'react';

import { BIBLES, type BibleId } from '@/utils/bibles';
import { answeringOf, chooseReading } from '@/utils/bibleSearch/lineChoice';
import { readWords } from '@/utils/bibleSearch/wordSets';

import { tellCount, useSearchCounts, type SearchHistoryEntry } from '../searchHistoryStore';
import { useOwnWords } from '../wordPick/useOwnWords';
import { useLearnedSenses } from '../wordPick/wordSenses';

import { buildSearchModel, hasThought, opensWith, SHOWN_VERSES } from './searchModel';
import { fromDictionary, learnedNow, thoughtNow, useThoughtsRead, wordsPhrase } from './thoughts';
import { dictionaryFinds, knownTo } from './useDictionary';
import { foundOfWords } from './useFoundVerses';
import { similarOf } from './useSimilar';

import type { AppLocale } from '@/utils/appLocale';
import type { BookGroups } from '@/utils/bibleSearch/query';
import type { SearchIndexState } from '@/utils/bibleSearch/searchIndexStore';
import type { BibleThought } from '@/utils/bibleThought';
import type { TFunction } from 'i18next';

type Place = { bible: BibleId; books: BookGroups; order: readonly string[]; index: SearchIndexState; guest: boolean; uid: string | null; locale: AppLocale; t: TFunction };
type Lexicon = { senses: Parameters<typeof foundOfWords>[1]['senses']; own: Parameters<typeof foundOfWords>[1]['own'] };

const idOf = ({ at, line, asWords, words }: SearchHistoryEntry) => `${at}:${words ? 2 : asWords ? 1 : 0}:${line}`;
/** Between two searches the person comes first: a touch or a scroll is answered before the next is counted. */
const BETWEEN_MS = 250;
/** The screen is free between the walks of one search. */
const breathe = (ms = 0) => new Promise<void>((done) => { setTimeout(done, ms); });

/** How many verses a search of the history opens with: its own list is made, by the rules of the list, and counted. Null — it opens a place, not verses. */
async function countOf(entry: SearchHistoryEntry, { bible, books, order, index, guest, locale, t }: Place, lexicon: Lexicon, isStale: () => boolean): Promise<number | null> {
  const { language } = BIBLES[bible];
  const read = async (thought: BibleThought | null) => { if (thought) await readWords(index.index, thought, language, isStale); };
  if (entry.words) {
    const phrase = wordsPhrase(entry.words, bible);
    const thought = phrase && thoughtNow(phrase).known;
    await read(thought);
    return isStale() ? null : foundOfWords(entry.words, { bible, order, index, thought, ...lexicon }).verses.length;
  }
  const choice = chooseReading(entry.line, { bible, books, asWords: entry.asWords }, answeringOf(index.index, index.indexed, books, index.wordFormsReady));
  const { reading, answer, layoutFixed, booksBegun } = choice;
  if (reading.kind !== 'search') return null;
  await breathe();
  if (isStale()) return null;
  const similar = similarOf(choice, index, language);
  await breathe();
  if (isStale()) return null;
  const state = !guest && hasThought(reading) ? thoughtNow({ bible, phrase: reading.query.text }) : null;
  const thought = state?.known ? state : null;
  const byDictionary = state && !thought ? fromDictionary(bible, reading.query.text, knownTo(index.index, language)) : null;
  await read(thought?.known ?? byDictionary);
  if (isStale()) return null;
  const model = buildSearchModel({
    reading, books, answer, index, bible, locale, t, wide: true, asWords: Boolean(entry.asWords), bookReadAs: null, allBooks: false, fixChapters: false,
    opened: new Set(), limit: SHOWN_VERSES, offline: false, canAsk: !guest, layoutFixed, booksBegun, similar, thought,
    byDictionary: byDictionary && dictionaryFinds(index.index, byDictionary, language),
  }, (bookId, chapter, verse) => index.index.verseText(bookId, chapter, verse));
  return opensWith(model, answer?.hits ?? []);
}

/**
 * THE NUMBERS OF THE SEARCH HISTORY: how many verses each search opens with now (BUG-20261228-history-says-no-verses: only the verses
 * with every word were counted, and a question answered with dozens stood with «0 стихов»). A search tells its number itself while its
 * list is on the screen (`tellCount`). One that never did is counted here, once: while the history is in sight and over the whole index
 * — a count while books still arrive would change under the eye — one after another; null until then.
 */
export function useHistoryCounts(entries: readonly SearchHistoryEntry[], active: boolean, place: Place): (number | null)[] {
  const { bible, index, guest, uid } = place;
  const told = useSearchCounts(uid);
  useThoughtsRead();
  const senses = useLearnedSenses();
  const { words: own } = useOwnWords(active && entries.some(({ words }) => words));
  const lexicon = useMemo(() => ({ senses, own }), [senses, own]);
  const counted = useRef<{ of: string; lexicon: Lexicon; by: Map<string, number | null> } | null>(null);
  const [, again] = useReducer((times: number) => times + 1, 0);
  // What his searches by the thought found is read from the device first: before it, they would be counted by their words.
  const isReady = active && !index.loading && index.indexed > 0 && index.wordFormsReady && (guest || !thoughtNow({ bible, phrase: '' }).waits);
  const of = `${index.index.id} ${index.version} ${learnedNow()} ${guest} ${uid}`;
  const ids = entries.map(idOf).join('|');
  useEffect(() => {
    if (!isReady) return undefined;
    if (counted.current?.of !== of || counted.current.lexicon !== lexicon) counted.current = { of, lexicon, by: new Map() };
    const { by } = counted.current;
    let left = false;
    void (async () => {
      for (const entry of entries) {
        if (told(entry) !== undefined || by.has(idOf(entry))) continue;
        await breathe(BETWEEN_MS);
        if (left) return;
        const count = await countOf(entry, place, lexicon, () => left);
        if (left) return;
        by.set(idOf(entry), count);
        // Of a part of the Bible the number is not the search's own: it is shown, not kept.
        if (count !== null && place.index.indexed >= place.index.total) tellCount(entry, uid, count);
        again();
      }
    })();
    return () => { left = true; };
    // `ids` stands for the entries; `of` for the Bible searched and what is known of his phrases.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isReady, of, ids, lexicon]);
  const now = isReady && counted.current?.of === of && counted.current.lexicon === lexicon ? counted.current.by : null;
  return entries.map((entry) => told(entry) ?? now?.get(idOf(entry)) ?? null);
}
