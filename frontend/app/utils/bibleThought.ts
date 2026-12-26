/**
 * A PHRASE SEARCHED BY ITS THOUGHT (the owner, 2026-12-25: beside «головня из огня» he looked for «сам спасется, но так, как бы из
 * огня»): what is looked for behind it, and the verses of this Bible that say it, «1 Corinthians 3:15», whether they have its words or not.
 */
/** One side of the thought, in a few words, with its verses, nearest first (the owner, 2026-12-25: «оттенки какие-то разные увидеть»). */
export type ThoughtShade = { says: string; places: string[] };
/** `close` — for a word of the phrase, the words by which this Bible says the same there: «сжалиться», «пожалеть» of «помиловал». */
export type CloseOf = { of: string; words: string[] };
/** `saying` — of the verses found by the close words, those that say the thought, once they were read for it. */
export type BibleThought = { thought: string; shades: ThoughtShade[]; close: CloseOf[]; saying?: string[] };

/** Every verse of the thought, side by side, each once. */
export const placesOfThought = ({ shades }: BibleThought): string[] => [...new Set(shades.flatMap(({ places }) => places))];

export const LONGEST_PHRASE = 200;
/** So many verses the words of the phrase were found in a question may hold. */
export const FOUND_ASKED = 5;
/** And so many the cross references link with those. */
export const BESIDE_ASKED = 60;
/** So many verses found by the close words are read for the thought, the nearest by their words. */
export const JUDGED_MOST = 100;
export const LONGEST_THOUGHT = 600;

const areTexts = (value: unknown): value is string[] => Array.isArray(value) && value.every((one) => typeof one === 'string');

export function isBibleThought(value: unknown): value is BibleThought {
  const one = value as Partial<BibleThought> | null;
  return typeof one?.thought === 'string' && Array.isArray(one.shades) && one.shades.every((shade) => typeof shade?.says === 'string' && areTexts(shade.places))
    && Array.isArray(one.close) && one.close.every((each) => typeof each?.of === 'string' && areTexts(each.words))
    && (one.saying === undefined || areTexts(one.saying));
}
