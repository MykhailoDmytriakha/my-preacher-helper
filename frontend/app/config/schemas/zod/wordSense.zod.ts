import { z } from "zod";

/**
 * The answer about a word of a verse (`/api/bible/word-sense`): what it means there, which of the listed verses speak
 * of the same thing and which of something else, and by which other words this Bible says it. Flat, no optional fields: the shape every provider decodes reliably
 * (`__tests__/api/clients/structuredOutputSchemas.test.ts`).
 */
export const WordSenseResponseSchema = z.object({
  sense: z.string().describe("What this one word means in this verse: 3 to 7 other words, in the language of the verse, never the words of the verse again."),
  same: z.array(z.number()).describe("Numbers of the listed verses a preacher on this verse would read beside it."),
  other: z.array(z.number()).describe("Numbers of the listed verses where the word speaks of something else."),
  close: z
    .array(z.string().describe("One word of this translation, dictionary form, lower case."))
    .describe("Up to 6 single words of this translation that say the same thing as the word does in this verse, in any part of speech, dictionary form, lower case, nearest first. Never the word itself or a word of its root. Empty when there is none."),
});

export type WordSenseResponse = z.infer<typeof WordSenseResponseSchema>;
