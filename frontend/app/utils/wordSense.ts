import { isBibleId, type BibleId } from '@/utils/bibles';

/**
 * WHAT A WORD MEANS IN ITS VERSE, as the map of words keeps it: in the database for everyone (`services/bibleWordSenses.server.ts`)
 * and on each device (`components/bible/wordPick/senseStore.client.ts`). Places and words of a Bible only: nothing of the person
 * who asked.
 */
export type WordSense = {
  bible: BibleId;
  /** The verse asked in, «Revelation 3:19». */
  verse: string;
  /** The word as the search compares it (`normalizeWord`). */
  term: string;
  sense: string;
  /** The verses where the word speaks of the same thing, and those where it speaks of another one. */
  same: string[];
  other: string[];
  close: string[];
  /** How many verses the answer was judged by: an answer that saw far fewer than there are now is asked again. */
  asked: number;
  /** When the database took it, in milliseconds. */
  at: number;
};

/** The edition of the question. Another wording of it is another map: an answer of the old one is not mixed with the new. */
export const SENSE_EDITION = 1;
/** As many verses as one question holds: the word's own forms first. */
export const VERSES_ASKED = 120;

export const senseKey = (sense: Pick<WordSense, 'bible' | 'verse' | 'term'>): string => `${sense.bible} ${sense.verse} ${sense.term}`;

const strings = (value: unknown): value is string[] => Array.isArray(value) && value.every((one) => typeof one === 'string');

export function isWordSense(value: unknown): value is WordSense {
  const one = value as Partial<WordSense> | null;
  return Boolean(one) && isBibleId(one?.bible) && typeof one?.verse === 'string' && typeof one?.term === 'string' && typeof one?.sense === 'string'
    && strings(one?.same) && strings(one?.other) && strings(one?.close) && Number.isFinite(one?.asked) && Number.isFinite(one?.at);
}

/** Whether an answer still holds for a word that `now` verses have: the search has learned more of the root since, and those were not judged. */
export const senseHolds = (sense: Pick<WordSense, 'asked'>, now: number): boolean => Math.min(now, VERSES_ASKED) <= sense.asked * 1.25 + 1;
