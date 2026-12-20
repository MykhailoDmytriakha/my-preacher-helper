import { wordKey } from '@/utils/planWords';

import partNames from './planPartNames.json';

/**
 * THE LAW OF A PLAN POINT (owner, 2026-12-20): «текст лежит во главе, потом объяснение, примеры, аргументация,
 * применение». A sermon grows from Scripture read, so a point is one or several STEPS, and a step is a thought with its
 * text under it: the verse first, then what it says, an image of it, why it is true, what to do.
 *
 * - INTRODUCTION stands on a hook — the text read or an example — and ends with a lead-in to the main thought.
 * - CONCLUSION repeats the points, applies them, and closes on the last text with its key phrase.
 *
 * ONE PLACE for the names, the order and the meaning of the parts. The guide beside a point of the structure, the plan
 * built from thoughts, the plan built from a note, the colours of the labels and the line about a missing part all read
 * it from here. What a part is CALLED on screen lives in the locales (`plan.law.<part>.name`); every name a part has
 * ever been written with — a label in a saved plan, the preacher's own tag — is kept in `planPartNames.json`, so a plan
 * written in one language is still read when the interface speaks another.
 */
export const STEP_PARTS = ['text', 'explanation', 'example', 'argument', 'application'] as const;
export type StepPart = (typeof STEP_PARTS)[number];
export type PlanPart = StepPart | 'bridge' | 'recap' | 'keyPhrase';
/** A part whose name stands in the plan before its words; the text names itself by its reference. */
export type LabelledPart = Exclude<PlanPart, 'text'>;

export type PlanSection = 'introduction' | 'main' | 'conclusion';

/** What each part is, in the words the model is given. The preacher's own guide says the same in his language. */
export const PART_MEANING: Record<PlanPart, string> = {
  text: 'the Scripture the preacher READS and EXPLAINS here. It stands first',
  explanation: 'what the text says and what its author meant: the sense of a word, who speaks to whom, what is happening in it',
  example: 'an image, a comparison, a story or a case from life that lights the truth up. A story FROM SCRIPTURE retold as history is an example too, with its own place',
  argument: 'why this is true and why it matters: context, cause, consequence, logic, and the other places of Scripture that say the same',
  application: 'what the listener is to do',
  bridge: 'the lead-in: the question or the sentence that turns the listener from the hook to the main thought of the sermon',
  recap: 'the points of the sermon said once more, one line for each',
  keyPhrase: 'the few words of the last text that the listener takes home',
};

/**
 * What the quiet line beside a plan may call missing (`planMissingParts.ts`). A point of the main part is asked for
 * itself; an introduction and a conclusion are one movement over all their points. The hook is a text OR an example.
 */
export const EXPECTED_PARTS = {
  introduction: ['hook', 'bridge'],
  main: ['explanation', 'example', 'application'],
  conclusion: ['recap', 'application', 'text'],
} as const satisfies Record<PlanSection, readonly (PlanPart | 'hook')[]>;
export type ExpectedPart = (typeof EXPECTED_PARTS)[PlanSection][number];

/** The law of a step as one sentence for a prompt, in order: «explanation (…), then example (…), …». */
export const stepLawForPrompt = (parts: readonly PlanPart[] = STEP_PARTS): string =>
  parts.map((part, index) => `${index + 1}. ${part} — ${PART_MEANING[part]}.`).join('\n');

/** The order of what is said of a text, for a plan that does not name its parts (the plan made from a note). */
export const SAID_IN_ORDER = STEP_PARTS.filter((part) => part !== 'text').join(', then ');

const nameKey = (name: string): string => wordKey(name).replace(/[\s:：.]+$/u, '').replace(/\s+/g, ' ').trim();
const PART_BY_NAME = new Map<string, PlanPart>(
  (Object.keys(partNames) as PlanPart[]).flatMap((part) => partNames[part].map((name): [string, PlanPart] => [nameKey(name), part])),
);

/** The part a name stands for — a label of a plan («Пример:») or the preacher's own tag («Примеры»); null for any other word. */
export const planPartOfName = (name: string): PlanPart | null => PART_BY_NAME.get(nameKey(name)) ?? null;
