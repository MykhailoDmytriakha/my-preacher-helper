/**
 * Zod schemas of a plan point built from the preacher's thoughts (v16): one shape, with the parts of the law
 * (`utils/planLaw.ts`) that its section has. The model SORTS: it says what each place and each sentence is and cuts the
 * sentence to a line. The words of a verse are laid in from the app's Bible (`utils/planVerses.ts`); the order, the form,
 * the length and the check that nothing was passed by are the code's (`assemblePlanPoint`, `utils/planPointMarkdown.ts`).
 *
 * The order of the fields is the order of the work: what each place is → the steps that follow from it → every sentence.
 * Every object is declared INLINE through a factory and every field is REQUIRED (nullable or empty when absent): a
 * reused object plus an optional field is what the converter hoists into self-referential definitions — the cycle that
 * hung Gemini (see `structuredOutputSchemas.test`). No field says how many lines: that is the code's, by PLAN LENGTH.
 */
import { z } from 'zod';

type Names = [string, ...string[]];

const places = <T extends Names>(uses: T, meaning: string) => z.array(z.object({
  place: z.string().describe('The place exactly as PLACES lists it, e.g. «Ион 1:3».'),
  use: z.enum(uses).describe(meaning),
  words: z.string().nullable().describe('The KEY WORDS of that place to print: the few words that bring the verse back at a glance, copied letter by letter from PLACES, '
    + 'in their order: one piece of 2-7 words, or two joined by « … » when the verse turns on two; together at most about 10 words. Every «не», «если», «но» that governs the words you keep stays. '
    + 'Never the whole verse. Null only for a place he merely names. Never his retelling.'),
})).describe('EVERY place of PLACES, each once, in their order.');

const steps = (purpose: string) => z.array(z.object({
  subPoint: z.number().int().nullable().describe('The number of the SUB-POINT this step stands under; null when there are no sub-points.'),
  thoughts: z.array(z.number().int()).describe('The numbers of the THOUGHTS that stand in this step. Every thought stands in exactly one step, whole.'),
  text: z.string().nullable().describe('The ONE place the step stands on, the one he explains in these thoughts, exactly as PLACES lists it; null when they name none.'),
  who: z.string().nullable().describe('The person, the people or the event of Scripture or of life this step tells of, 1-3 words as his sentences name them, in the nominative: «Иона», «семь колен». '
    + 'Null when the step explains a word or an idea.'),
  names: z.array(z.string()).describe('THREE names for this step, the best first, each of 2-6 words COPIED from ONE sentence of its thoughts: their words, '
    + 'their endings, their order. It says the THOUGHT of the step: who does what, or the thing the step is about. The verse stands right under the name, so the words of the verse '
    + 'are no name while he says anything of his own. No word that does not stand in that sentence. No number, no reference.'),
})).describe(purpose);

const lines = <T extends Names>(parts: T, meaning: string) => z.array(z.object({
  sentence: z.string().describe('The address of the sentence, e.g. «2.3».'),
  part: z.enum(parts).describe(meaning),
  line: z.string().describe('This very sentence with words CROSSED OUT and nothing written in: what is left keeps its words, endings and order. It keeps '
    + 'who acts and the verb, the image, both sides of a contrast, and every «не», «если», «только», «но» of the part it keeps. No reference in brackets, '
    + 'and not the words of the verse: the verse stands right above the line, the line is what he says ABOUT it.'),
  weight: z.enum(['core', 'anchor', 'support', 'remark']).describe('core — the ONE sentence of a thought it was told for: where it turns or what it comes to, often near its end; '
    + 'exactly one in every thought. anchor — he cannot preach the step without it: the image, the contrast, the sense of '
    + 'the word, the deed, the point of the thought. support — it helps. remark — he only announces, connects, retells the verse that stands '
    + 'here anyway, or repeats what another line says.'),
})).describe('EVERY sentence of the THOUGHTS in turn, none passed by; a sentence that holds two parts gives two lines.');

const THIS_PART = 'What he does in this sentence. explanation — tells the sense of the text. example — an image, a comparison, a story. argument — the '
  + 'cause, the root, what it leads to. call — turns to the LISTENER and asks for a deed; what people of the text did or failed to do is never a call.';
const THIS_USE = 'How he brings it in. explained — the thought turns around it: he tells what it says. story — he retells it to light up another '
  + 'thought («вспомним историю…»). beside — he names it to confirm, compare, continue or set against.';

export const PlanPointMainSchema = z.object({
  places: places(['explained', 'story', 'beside'], THIS_USE),
  steps: steps('The steps in the order they are preached: one for each key text he explains.'),
  lines: lines(['explanation', 'example', 'argument', 'call'], THIS_PART),
});

export const PlanPointIntroductionSchema = z.object({
  places: places(['explained', 'story', 'beside'], `${THIS_USE} Two texts he sets against each other are both «explained».`),
  steps: steps('One step with every thought in it — or one for each sub-point when there are sub-points.'),
  lines: lines(['explanation', 'example', 'bridge'], `explanation — tells the sense of the text. example — an image, a comparison, a case from life with all that happens in it. bridge — the question or the conclusion the introduction ends on.`),
});

export const PlanPointConclusionSchema = z.object({
  places: places(['explained', 'story', 'beside', 'named'], `${THIS_USE} named — it only stands in brackets after a repetition or a deed.`),
  steps: steps('One step with every thought in it — or one for each sub-point when there are sub-points. Its text is the LAST TEXT the sermon closes on: '
    + 'the place this thought opens first and comes back to; null when the point only repeats or only applies.'),
  lines: lines(['recap', 'call', 'explanation', 'example', 'argument'], `${THIS_PART} recap — what the sermon said, repeated.`),
  keyPhrase: z.string().nullable().describe('The few words of the last text the listener takes home, copied letter by letter from PLACES; null when there is no last text.'),
});

export type PlanPointMain = z.infer<typeof PlanPointMainSchema>;
export type PlanPointIntroduction = z.infer<typeof PlanPointIntroductionSchema>;
export type PlanPointConclusion = z.infer<typeof PlanPointConclusionSchema>;

/** One answer as the assembler reads it, whatever the section: parts a section does not have never come. */
export type PlanPointParts = {
  places: { place: string; use: string; words: string | null }[];
  steps: { subPoint: number | null; thoughts: number[]; text: string | null; who?: string | null; names: string[] }[];
  lines: { sentence: string; part: string; line: string; weight: 'core' | 'anchor' | 'support' | 'remark' }[];
  keyPhrase?: string | null;
};
