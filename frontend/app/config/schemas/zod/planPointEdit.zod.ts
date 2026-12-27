import { z } from 'zod';

import { PLAN_EDIT_KINDS } from '@/utils/planLineEdits';

/**
 * The answer of one round of edits: the new plan line by line, a kept line by its address alone (`utils/planLineEdits.ts`).
 * Every field is required and nullable, every object inline: an optional field over a reused object hung Gemini
 * (`planPointParts.zod.ts`).
 */
export const PlanPointEditSchema = z.object({
  goal: z.string().describe('One sentence: where ALL his edits together lead this plan, and what the NEW EDIT asks to do now.'),
  removed: z.array(z.string()).describe('The addresses of the lines that go, e.g. «L7»: only those he asked to take out, or to replace. Empty when none.'),
  cells: z.array(z.object({
    cell: z.number().int().describe('The number of the CELL, exactly as PRESENT PLAN numbers it.'),
    lines: z.array(z.object({
      from: z.string().nullable().describe('The address of the line of PRESENT PLAN that stands here, e.g. «L3»; null for a line that was not there.'),
      kind: z.enum(PLAN_EDIT_KINDS).nullable().describe('null for a line that keeps what it is. For a new line, or one that becomes another part: step — the name of a new step; '
        + 'verse — a place of Scripture; item — one more line of the part right above; plain — a line without a name; closing — a line after the last step, under none of them; '
        + 'the rest are the parts of the law.'),
      place: z.string().nullable().describe('For a new or changed verse: the place exactly as PLACES lists it. Otherwise null.'),
      text: z.string().nullable().describe('null for a line that stays as it is: it is copied letter for letter. For a changed or a new line: its words alone, without number, label, dash or stars. '
        + 'For a verse: the few key words of it to print, copied letter by letter from PLACES, or null.'),
    })).describe('EVERY line of the new plan of this cell from top to bottom, the ones that stay included.'),
  })).describe('EVERY cell of PRESENT PLAN, each once, in their order.'),
});
export type PlanPointEdit = z.infer<typeof PlanPointEditSchema>;
