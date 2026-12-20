'use client';

import { useSyncExternalStore } from 'react';

import { askWordSense } from '@/services/bibleWordSense.service';
import { getLocalizedAbbrev } from '@/utils/bibleBooks';
import { BIBLES, isBibleId, type BibleId } from '@/utils/bibles';
import { searchVerseWords } from '@/utils/bibleSearch/verseWords';
import { familyMatcher } from '@/utils/bibleSearch/wordFamilies';
import { wordFormLexiconReady } from '@/utils/bibleSearch/wordFormLexicon';
import { matcherOf } from '@/utils/bibleSearch/wordForms';
import { deviceChoice } from '@/utils/deviceChoice';

import type { BibleSearchIndex } from '@/utils/bibleSearch/searchIndex';

/*
 * THE MAP OF WORDS THIS DEVICE HAS LEARNED (the owner, 2026-12-19: «слово кешируется… и так карта постепенно нарастает»).
 * What a word means is asked of the model once, in the verse it was taken from, and kept: the sense, the verses that
 * speak of the same thing and of another one, the close words. It is kept BY SENSE, not by word: «ревность» of Numbers 5:14 is a husband's jealousy, of John 2:17 zeal
 * for God, and one entry for the word would give one of them the other's answer. So a word is known when it was asked in this
 * verse, or when this verse is among those an answer named as having the same sense; then nothing is asked again, with a network or
 * without.
 *
 * It lives on the device, as the history of searches does: the words of a Bible say nothing about the person, and another device
 * asks again in a second. The text of the verses is not kept, only their places.
 */
export type WordSense = {
  bible: BibleId;
  /** The verse asked in, «Revelation 3:19». */
  verse: string;
  term: string;
  sense: string;
  same: string[];
  other: string[];
  close: string[];
};
type Map = { entries: WordSense[] };

/** Newest first; about 400 bytes each. */
const KEPT = 300;
/** As many verses as one question holds (the route's own limit): the word's own forms first. */
export const VERSES_ASKED = 120;
const EMPTY: Map = { entries: [] };

const strings = (value: unknown): value is string[] => Array.isArray(value) && value.every((one) => typeof one === 'string');
function isSense(value: unknown): value is WordSense {
  const one = value as Partial<WordSense> | null;
  return Boolean(one) && isBibleId(one?.bible) && typeof one?.verse === 'string' && typeof one?.term === 'string' && typeof one?.sense === 'string'
    && strings(one?.same) && strings(one?.other) && strings(one?.close);
}
function parse(raw: string | null): Map {
  if (!raw) return EMPTY;
  try {
    const { entries } = JSON.parse(raw) as { entries?: unknown };
    return Array.isArray(entries) ? { entries: entries.filter(isSense).slice(0, KEPT) } : EMPTY;
  } catch {
    return EMPTY;
  }
}
const learned = deviceChoice<Map>({ key: 'bible:word-senses', parse, fallback: EMPTY });

/** Two spellings of one word or one root: an answer about «ревностен» may speak of «ревность», never of another word of the verse. */
function sameRoot(one: string, other: string, bible: BibleId): boolean {
  if (one === other) return true;
  const { language } = BIBLES[bible];
  // Roots are compared by the word forms: until they are here, only the same spelling is known to be the same word.
  if (language !== 'en' && !wordFormLexiconReady(language)) return false;
  const own = matcherOf(one, language);
  return own.test(other) || Boolean(familyMatcher(own, language)?.test(other));
}

/** What the map knows of the word in this verse: asked here, or here by another verse's answer, seen from this one. */
export function senseKnown(entries: readonly WordSense[], bible: BibleId, verse: string, term: string): WordSense | null {
  const here = entries.find((one) => one.bible === bible && one.verse === verse && one.term === term);
  if (here) return here;
  const by = entries.find((one) => one.bible === bible && one.same.includes(verse) && sameRoot(one.term, term, bible));
  return by ? { ...by, verse, term, same: [by.verse, ...by.same.filter((one) => one !== verse)] } : null;
}

const questionKey = (bible: BibleId, verse: string, term: string) => `${bible} ${verse} ${term}`;
// What is being asked and what could not be: kept for the page, as the reader is made anew for each book.
const asking = new Set<string>();
const refused = new Set<string>();
let stirred = 0;
const listeners = new Set<() => void>();
const tell = () => { stirred += 1; listeners.forEach((listener) => listener()); };

export type SenseState = { known: WordSense | null; asking: boolean; refused: boolean };

export function senseState(entries: readonly WordSense[], bible: BibleId, verse: string, term: string): SenseState {
  const key = questionKey(bible, verse, term);
  return { known: senseKnown(entries, bible, verse, term), asking: asking.has(key), refused: refused.has(key) };
}

/**
 * Asks what the word means in its verse, unless the map knows, the question is on its way, or it was refused and the person has
 * not asked again (`again`). The verses to judge by are those the search finds by the word's forms and root.
 */
export async function learnSense({ bible, book, chapter, verse, term, shown, translation, index, again = false }: {
  bible: BibleId; book: string; chapter: number; verse: number; term: string; shown: string; translation: string; index: BibleSearchIndex; again?: boolean;
}): Promise<void> {
  const at = `${book} ${chapter}:${verse}`;
  const key = questionKey(bible, at, term);
  if (asking.has(key) || (refused.has(key) && !again) || senseKnown(learned.readFresh().entries, bible, at, term)) return;
  const text = index.verseText(book, chapter, verse);
  if (!text) return;
  const { language } = BIBLES[bible];
  const others = searchVerseWords(index, { words: [{ term }], language }).nearest.filter((hit) => hit.key !== at).slice(0, VERSES_ASKED);
  const placeOf = (one: { book: string; chapter: number; verse: number }) => `${getLocalizedAbbrev(one.book, language)} ${one.chapter}:${one.verse}`;
  asking.add(key);
  refused.delete(key);
  tell();
  try {
    const answer = await askWordSense({ translation, place: placeOf({ book, chapter, verse }), verse: text, word: shown, others: others.map((other) => ({ place: placeOf(other), text: other.text })) });
    const entry: WordSense = { bible, verse: at, term, sense: answer.sense, same: answer.same.map((one) => others[one].key), other: answer.other.map((one) => others[one].key), close: answer.close };
    const rest = learned.readFresh().entries.filter((one) => !(one.bible === bible && one.verse === at && one.term === term));
    learned.save({ entries: [entry, ...rest].slice(0, KEPT) });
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
  return learned.useChoice().entries;
}

export function resetWordSensesForTests(): void {
  asking.clear();
  refused.clear();
  learned.resetForTests();
}
