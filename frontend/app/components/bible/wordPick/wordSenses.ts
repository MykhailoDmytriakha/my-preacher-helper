'use client';

import { useSyncExternalStore } from 'react';

import { askWordSense } from '@/services/bibleWordSense.service';
import { BIBLES, type BibleId } from '@/utils/bibles';
import { searchVerseWords } from '@/utils/bibleSearch/verseWords';
import { familyMatcher } from '@/utils/bibleSearch/wordFamilies';
import { wordFormLexiconReady } from '@/utils/bibleSearch/wordFormLexicon';
import { matcherOf } from '@/utils/bibleSearch/wordForms';
import { VERSES_ASKED, type WordSense } from '@/utils/wordSense';

import { keepSenses, loadSenses, readSenses, resetSenseStoreForTests, useSenses } from './senseStore.client';

import type { BibleSearchIndex } from '@/utils/bibleSearch/searchIndex';

/*
 * ASKING WHAT A WORD MEANS (the owner, 2026-12-19: «слово кешируется… и так карта постепенно нарастает»). A word is asked once, in
 * the verse it was taken from, and the answer goes into the map (`senseStore.client.ts`). It is kept BY SENSE, not by word:
 * «ревность» of Numbers 5:14 is a husband's jealousy, of John 2:17 zeal for God, and one entry for the word would give one of them
 * the other's answer. So a word is known when it was asked in this verse, or when this verse is among those an answer named as
 * having the same sense; then nothing is asked again, with a network or without.
 */

/** Two spellings of one word or one root: an answer about «ревностен» may speak of «ревность», never of another word of the verse. */
function sameRoot(one: string, other: string, bible: BibleId): boolean {
  if (one === other) return true;
  const { language } = BIBLES[bible];
  // Roots are compared by the word forms: until they are here, only the same spelling is known to be the same word.
  if (language !== 'en' && !wordFormLexiconReady(language)) return false;
  const own = matcherOf(one, language);
  return own.test(other) || Boolean(familyMatcher(own, language)?.test(other));
}

type Places = { here: ReadonlyMap<string, WordSense>; through: ReadonlyMap<string, readonly WordSense[]> };
const placed = new WeakMap<readonly WordSense[], Places>();
/** The map by its verses, worked out once for each state of it: the list asks for every word at every drawing. */
function placesOf(entries: readonly WordSense[]): Places {
  const ready = placed.get(entries);
  if (ready) return ready;
  const here = new Map<string, WordSense>();
  const through = new Map<string, WordSense[]>();
  entries.forEach((one) => {
    const key = questionKey(one.bible, one.verse, one.term);
    if (!here.has(key)) here.set(key, one);
    one.same.forEach((verse) => { const at = `${one.bible} ${verse}`; const others = through.get(at); if (others) others.push(one); else through.set(at, [one]); });
  });
  const places = { here, through };
  placed.set(entries, places);
  return places;
}

/** The entry of the map that speaks for the word in this verse: asked here, or here by another verse's answer. */
function entryFor(entries: readonly WordSense[], bible: BibleId, verse: string, term: string): WordSense | undefined {
  const { here, through } = placesOf(entries);
  return here.get(questionKey(bible, verse, term)) ?? through.get(`${bible} ${verse}`)?.find((one) => sameRoot(one.term, term, bible));
}

/** What the map knows of the word in this verse, seen from this verse. */
export function senseKnown(entries: readonly WordSense[], bible: BibleId, verse: string, term: string): WordSense | null {
  const by = entryFor(entries, bible, verse, term);
  if (!by || (by.verse === verse && by.term === term)) return by ?? null;
  return { ...by, verse, term, same: [by.verse, ...by.same.filter((one) => one !== verse)] };
}

/**
 * The words a person wrote beside this word (`useOwnWords.ts`): in this verse, or in one that speaks of the same thing, as the
 * map's own close words go.
 */
export function ownWordsFor<T extends Pick<WordSense, 'bible' | 'verse' | 'term'>>(own: readonly T[], entries: readonly WordSense[], bible: BibleId, verse: string, term: string): T[] {
  const same = new Set(senseKnown(entries, bible, verse, term)?.same);
  return own.filter((one) => one.bible === bible && (one.verse === verse ? one.term === term : same.has(one.verse) && sameRoot(one.term, term, bible)));
}

const questionKey = (bible: BibleId, verse: string, term: string) => `${bible} ${verse} ${term}`;
// What is being asked and what could not be: kept for the page, as the reader is made anew for each book.
const asking = new Set<string>();
const refused = new Set<string>();
/** How many times the person asked about a word once more: each time is his request, and the list is read from its top. */
const askedAgain = new Map<string, number>();
let stirred = 0;
const listeners = new Set<() => void>();
const tell = () => { stirred += 1; listeners.forEach((listener) => listener()); };

export type SenseState = { known: WordSense | null; asking: boolean; refused: boolean; again: number };

export function senseState(entries: readonly WordSense[], bible: BibleId, verse: string, term: string): SenseState {
  const key = questionKey(bible, verse, term);
  return { known: senseKnown(entries, bible, verse, term), asking: asking.has(key), refused: refused.has(key), again: askedAgain.get(key) ?? 0 };
}

/**
 * Asks what the word means in its verse, unless the map knows, the question is on its way, or it was refused. The person's own
 * press (`again`) asks whatever is known: the verses are judged anew and other close words looked for, and those the list has stay
 * (the owner, 2026-12-20: «не с тем, чтобы стереть слова, а чтобы проверить или добавить какие-то новые»). The verses to judge by
 * are those the search finds by the word's forms and root.
 */
export async function learnSense({ bible, book, chapter, verse, term, shown, index, again = false }: {
  bible: BibleId; book: string; chapter: number; verse: number; term: string; shown: string; index: BibleSearchIndex; again?: boolean;
}): Promise<void> {
  const at = `${book} ${chapter}:${verse}`;
  const key = questionKey(bible, at, term);
  const known = () => entryFor(readSenses(), bible, at, term);
  if (asking.has(key) || (!again && (refused.has(key) || known()))) return;
  asking.add(key);
  refused.delete(key);
  if (again) askedAgain.set(key, (askedAgain.get(key) ?? 0) + 1);
  tell();
  try {
    // The copy on the device may still be on its way: what it knows is not asked.
    await loadSenses();
    const entry = known();
    if (entry && !again) return;
    const others = searchVerseWords(index, { words: [{ term }], language: BIBLES[bible].language }).nearest.filter((hit) => hit.key !== at).slice(0, VERSES_ASKED);
    const answer = await askWordSense({ bible, verse: at, term, shown, others: others.map((other) => other.key), ...(entry && { again: { verse: entry.verse, term: entry.term } }) });
    // The map may have lost the entry this device still has: its words stay here all the same.
    keepSenses([{ ...answer, close: [...new Set([...(entry?.close ?? []), ...answer.close])] }]);
  } catch {
    // The verses found by form and root stand as they are; the list says the sense did not come, and offers to ask again.
    refused.add(key);
  } finally {
    asking.delete(key);
    tell();
  }
}

export function useLearnedSenses(): readonly WordSense[] {
  useSyncExternalStore((listener) => { listeners.add(listener); return () => { listeners.delete(listener); }; }, () => stirred, () => 0);
  return useSenses();
}

export function resetWordSensesForTests(): void {
  asking.clear();
  refused.clear();
  askedAgain.clear();
  resetSenseStoreForTests();
}
