import { z } from "zod";

/** Which of the verses found by close words say the thought (`/api/bible/thought/saying`): every verse is judged by
 * itself, and what it says is named before the verdict: asked only for the numbers, a model named four of thirty, or none (2026-12-25). */
export const BibleSayingResponseSchema = z.object({
  verses: z
    .array(z.object({
      number: z.number(),
      what: z.string().describe("Who does what to whom in this verse, 2 to 5 words."),
      says: z.boolean().describe("Whether the verse says the idea."),
    }))
    .describe("Every verse of the list, in its order."),
});

export type BibleSayingResponse = z.infer<typeof BibleSayingResponseSchema>;
