import { z } from "zod";

import { getBookIds } from "@/utils/bibleBooks";

/**
 * The answer about a phrase searched by its thought (`/api/bible/thought`): words to look through the Bible by, and the verses the
 * model remembers itself. `words` of a place are its proof: a model numbers the Psalms as another Bible does, and names a verse that
 * says something else; the server looks for these words in the verse.
 */
const PlaceSchema = z.object({
  book: z.enum(getBookIds() as [string, ...string[]]),
  chapter: z.number(),
  verse: z.number(),
  words: z.string().describe("3 to 6 words in a row of that verse, as this translation prints them."),
});

export const BibleThoughtResponseSchema = z.object({
  heard: z.string().describe("The phrase as he most likely said it: dictation split, joined or misheard words put right; the phrase as it is when nothing is wrong."),
  about: z.string().describe("When he asks a question, asks for verses about something or thinks aloud at length: the thing itself in 1 to 3 of his own words; empty otherwise."),
  thought: z.string().describe("The idea looked for behind the phrase, one short sentence in the language named in the question."),
  meant: z.array(PlaceSchema.extend({ last: z.number().describe("The last verse of the passage, the same as `verse` for one verse.") }))
    .describe("The one place he most likely has in mind; empty when there is no such one."),
  ideas: z
    .array(z.object({
      name: z.string().describe("This part of the idea in 1 to 3 words, in the language named in the question."),
      of: z.string().describe("The word of the phrase this part is about, exactly as the phrase has it; empty when it is about no single word."),
      sense: z.string().describe("What it means in this phrase, 2 to 6 words, in the language named in the question."),
      words: z.array(z.string()).describe("8 to 16 single words by which this translation says this part, dictionary form, lower case, nearest first."),
    }))
    .describe("The 1 to 4 parts the idea is made of."),
  sets: z
    .array(z.array(z.string()))
    .describe("25 to 40 sets of 1 to 3 words; a verse that has all the words of a set most likely says the idea. The surest first."),
  pictures: z
    .array(z.object({
      picture: z.string().describe("The picture in 1 to 5 words, in the language named in the question."),
      places: z.array(PlaceSchema).describe("The verses where it stands for this idea."),
    }))
    .describe("The 1 to 4 pictures by which the Bible itself says this idea."),
  shades: z
    .array(z.object({
      says: z.string().describe("This side of the idea in 2 to 6 words, in the language named in the question."),
      places: z
        .array(PlaceSchema)
        .describe("The verses that say this side of the idea, the plainest first."),
    }))
    .describe("The sides of the idea, the nearest to the phrase first; one when it has only one."),
});

export type BibleThoughtResponse = z.infer<typeof BibleThoughtResponseSchema>;
