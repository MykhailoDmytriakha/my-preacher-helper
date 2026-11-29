import { z } from "zod";

/**
 * The answer to "find by meaning" in the word for the occasion (`/api/care/word/meaning`).
 *
 * `topics` — ids from the list the request sent, most helpful first; `words` — a few short single words
 * a pastor would type for this situation, in the request's language. The words become a reference the
 * pastor's fast search keeps (`useOccasionWords`), so the next time those words find the topics at once
 * and offline. Flat string arrays, no optional fields: the shape every provider decodes reliably
 * (`__tests__/api/clients/structuredOutputSchemas.test.ts`).
 */
export const OccasionMeaningResponseSchema = z.object({
  topics: z
    .array(z.string().describe("An id copied exactly from the list of topics."))
    .describe("Up to 10 topic ids from the list that would help most in this situation, most helpful first. Empty when none fits."),
  words: z
    .array(z.string().describe("One short word, lower case, in the language of the request; never a personal name."))
    .describe("2 to 6 single words a pastor would type to look for this situation again: the situation's own words from the request in their dictionary form, then close synonyms."),
});

export type OccasionMeaningResponse = z.infer<typeof OccasionMeaningResponseSchema>;
