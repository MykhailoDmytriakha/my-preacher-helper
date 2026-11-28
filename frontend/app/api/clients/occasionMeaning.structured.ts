/**
 * "Find by meaning" in the word for the occasion: a pastor's line — a word or a situation in his own
 * words — and the topics of the index that answer it.
 *
 * The model sees the request and every topic the pastor has (the Gideons' 231 and his own) as
 * `id — name`, and answers which topics help most and a few short words for the situation. It never
 * writes Scripture or comment: the index keeps its own places, and the app gives no words but
 * Scripture (`utils/wordForOccasion.ts`). Ids it invents are dropped here, so a topic can only be one
 * the request listed.
 */

import { OccasionMeaningResponseSchema } from '@/config/schemas/zod';

import { callWithStructuredOutput } from './structuredOutput';

export type MeaningTopic = { id: string; name: string };
export type MeaningAnswer = { topics: string[]; words: string[] };

const SYSTEM_PROMPT = `You help a pastor find the right topics in a topical index of Scripture before he visits or speaks to someone.

The pastor types a word or a situation in his own words ("похороны", "трагедия после аварии", "сын в армии"). The index's topics are headings such as "Bereaved", "Facing death", "Sick", with their places of Scripture already gathered.

Return:
1. "topics": the ids of the topics that would help most in this situation — up to 10, most helpful first. Think of everyone involved: the person in trouble, the family around them, those who listen. Copy ids exactly from the list. If nothing fits, return an empty list.
2. "words": 2 to 6 single words a pastor would type to look for this situation again, in the language of the request, lower case: first the situation's own words from the request in their dictionary form ("аварии" → "авария"), then close synonyms. Never a personal name, never a whole phrase.

Answer only with the ids and the words. No Scripture, no comment.`;

function buildPrompt(query: string, topics: readonly MeaningTopic[]): string {
  return [
    `Request: ${query}`,
    '',
    'Topics (id — name):',
    ...topics.map((topic) => `${topic.id} — ${topic.name}`),
  ].join('\n');
}

const SHORT_WORD = /^[\p{L}\p{N}'’ʼ-]{2,40}$/u;

export async function findOccasionsByMeaning(query: string, topics: readonly MeaningTopic[], userId: string): Promise<MeaningAnswer> {
  const result = await callWithStructuredOutput(SYSTEM_PROMPT, buildPrompt(query, topics), OccasionMeaningResponseSchema, {
    formatName: 'occasion_meaning',
    userId,
    promptName: 'care.word.meaning',
    promptVersion: 'v1',
    logContext: { queryLength: query.length, topicsCount: topics.length },
    requestOptions: { timeout: 45_000, maxRetries: 0 },
  });
  if (!result.success || !result.data) throw new Error(result.error?.message ?? result.refusal ?? 'No answer from the model');
  const known = new Set(topics.map((topic) => topic.id));
  return {
    topics: [...new Set(result.data.topics.map((id) => id.trim()).filter((id) => known.has(id)))].slice(0, 10),
    // A word the model wrote with a capital is a name, whatever it was told: only lower-case words are kept.
    words: [...new Set(result.data.words.map((word) => word.trim()).filter((word) => SHORT_WORD.test(word) && word === word.toLocaleLowerCase()))].slice(0, 6),
  };
}
