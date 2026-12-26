import { z } from "zod";

import { getBookIds } from "@/utils/bibleBooks";

/**
 * The answer about a phrase searched by its thought (`/api/bible/thought`). `words` are the proof of a place: a model numbers the
 * Psalms as another Bible does, and names a verse that says something else; the server looks for these words in the verse.
 */
export const BibleThoughtResponseSchema = z.object({
  thought: z.string().describe("The idea looked for behind the phrase, one short sentence in the language named in the question."),
  shades: z
    .array(z.object({
      says: z.string().describe("This side of the idea in 2 to 6 words, in the language named in the question."),
      places: z
        .array(z.object({
          book: z.enum(getBookIds() as [string, ...string[]]),
          chapter: z.number(),
          verse: z.number(),
          words: z.string().describe("3 to 6 words in a row of that verse, as this translation prints them."),
        }))
        .describe("The verses that say this side of the idea, the plainest first."),
    }))
    .describe("The sides of the idea, the nearest to the phrase first; one when it has only one."),
  close: z
    .array(z.object({
      of: z.string().describe("A word of the phrase, exactly as the phrase has it."),
      words: z.array(z.string()).describe("8 to 12 single words of this translation that say the same in its place, dictionary form, lower case, nearest first."),
    }))
    .describe("The words of the phrase that carry its meaning, each with its close words; empty for a teaching, a story, a question."),
});

export type BibleThoughtResponse = z.infer<typeof BibleThoughtResponseSchema>;
