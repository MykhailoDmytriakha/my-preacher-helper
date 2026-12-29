import { z } from 'zod';

/**
 * The structure of a sermon as the model gives it. Every field is required and every object inline: an optional field over a
 * reused object hung Gemini (`planPointParts.zod.ts`). `from` never leaves the server: naming the thoughts a name grew from
 * keeps the model to his thoughts.
 */
const from = () => z.array(z.string()).describe('The keys of the thoughts this name grew from, e.g. «n4».');
const edge = (words: string) => z.array(z.object({
  name: z.string().describe('1 to 4 words.'), from: from(),
  subPoints: z.array(z.string()).describe('Empty, unless the preacher asked for sub-points here.'),
})).describe(words);

export const SermonStructureResponseSchema = z.object({
  goal: z.string().describe('One sentence: how the sermon ends, who or what moves through it, and what the NEW EDIT asks to do now, if there is one.'),
  introduction: edge('The hook: one name, a second only if the hook needs it.'),
  main: z.array(z.object({
    name: z.string().describe('A heading of 2 to 4 plain words, understood without reading the thoughts; the same hero and the same form as the other points. Never a bare verb.'),
    subPoints: z.array(z.object({ name: z.string().describe('1 to 4 words the eye can see.'), from: from() })).describe('Two, three only if two lose something he cannot do without.'),
  })).describe('Three points, four at the very most.'),
  conclusion: edge('How it is applied, and the last thing he says: 1 or 2 names.'),
});
export type SermonStructureResponse = z.infer<typeof SermonStructureResponseSchema>;
