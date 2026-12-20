/**
 * A word of a verse, asked about in its verse (the owner, 2026-12-19: «сначала смысл этого стиха, потом остальное»).
 *
 * One root carries several senses: «ревность» is zeal for God in Revelation 3:19 and a husband's jealousy in Numbers 5:14. So the
 * question is never «synonyms of a word» but «what it means here», with the verses the search has already found to judge by.
 * The model writes no Scripture and no comment: it answers with numbers of the listed verses and single words, and what is not
 * in the list or not a word is dropped here. Whether this Bible has a close word at all is decided by the search
 * (`utils/bibleSearch/verseWords.ts`).
 */

import { WordSenseResponseSchema } from '@/config/schemas/zod';

import { callWithStructuredOutput } from './structuredOutput';

export type WordSenseVerse = { place: string; text: string };
export type WordSenseQuestion = { translation: string; place: string; verse: string; word: string; others: readonly WordSenseVerse[] };
/** `same` and `other` — positions in `others`, from 0: the verses that speak of the same thing and of another one; the rest is unsure. */
export type WordSenseAnswer = { sense: string; same: number[]; other: number[]; close: string[] };

const SYSTEM_PROMPT = `You help a preacher study one word of a Bible verse.

You are given the translation, a verse, one word of it, and a numbered list of other verses of the same translation that have this word or a word of the same root. One root can carry several senses: zeal for God is not a husband's jealousy.

Return:
1. "sense": what the word means in this verse, in 2 to 6 words of the verse's language.
2. "same": the numbers of the listed verses where the word speaks of the same thing, so that a preacher on this verse would read them beside it. Take the sense in its full breadth: for "be zealous" both diligence in a good work and zeal for God, whoever has it, also when it is misguided. Not one shade alone.
3. "other": the numbers of the listed verses where the word speaks of something else: another person's feeling toward another object, or a vice where the verse speaks of a virtue. For "be zealous": a husband's jealousy, envy between people. A verse you are unsure of goes into neither list.
4. "close": up to 6 single words of another root by which this translation says the same thing, in any part of speech, dictionary form, lower case, nearest first. The test: a verse with that word says of the person what this verse says with the chosen word. Beside "zealous" pass "earnest" and "diligent"; "love", "faith" and "care" fail, since they only go along with zeal. Use this translation's own vocabulary, not modern words it does not have.

Answer only with these fields. No comment, no doctrine.`;

function buildPrompt({ translation, place, verse, word, others }: WordSenseQuestion): string {
  return [
    `Translation: ${translation}`,
    `Verse ${place}: ${verse}`,
    `Word: ${word}`,
    '',
    'Other verses:',
    ...others.map((other, at) => `${at + 1}. ${other.place} ${other.text}`),
  ].join('\n');
}

const ONE_WORD = /^[\p{L}'’ʼ-]{2,40}$/u;
const LONGEST_SENSE = 120;

export async function askWordSense(question: WordSenseQuestion, userId: string): Promise<WordSenseAnswer> {
  const result = await callWithStructuredOutput(SYSTEM_PROMPT, buildPrompt(question), WordSenseResponseSchema, {
    formatName: 'word_sense',
    userId,
    promptName: 'bible.word.sense',
    promptVersion: 'v1',
    logContext: { versesCount: question.others.length },
    requestOptions: { timeout: 45_000, maxRetries: 0 },
  });
  if (!result.success || !result.data) throw new Error(result.error?.message ?? result.refusal ?? 'No answer from the model');
  const { sense, same, other, close } = result.data;
  const placesOf = (numbers: readonly number[]) => [...new Set(numbers)]
    .filter((number) => Number.isInteger(number) && number >= 1 && number <= question.others.length).map((number) => number - 1).sort((a, b) => a - b);
  const near = placesOf(same);
  return {
    sense: sense.trim().slice(0, LONGEST_SENSE),
    same: near,
    // Named in both lists it is not told apart: it stays among the near.
    other: placesOf(other).filter((place) => !near.includes(place)),
    close: [...new Set(close.map((word) => word.trim().toLocaleLowerCase()).filter((word) => ONE_WORD.test(word)))].slice(0, 6),
  };
}
