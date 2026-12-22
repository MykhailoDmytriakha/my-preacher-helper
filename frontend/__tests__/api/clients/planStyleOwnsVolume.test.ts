import { generateNotePlanPoint } from '@/api/clients/openAI.client';
import { generatePlanPointContent } from '@/api/clients/planPoint.structured';
import { NotePlanResponseSchema } from '@/config/schemas/zod/notePlan.zod';
import { PlanPointMainSchema } from '@/config/schemas/zod/planPointParts.zod';
import { PLAN_PART_LINES } from '@/utils/planSteps';

import type { NotePlanInput } from '@/config/prompts/user/notePlanTemplate';
import type { PlanStyle } from '@/api/clients/planTypes';

jest.mock('@clients/structuredOutput', () => ({
  callWithStructuredOutput: jest.fn(),
}));

/**
 * ONLY THE PLAN LENGTH SETTING MAY SAY HOW MUCH TO PRODUCE, AND IN ONE PLACE.
 *
 * "Plan volume" once reached the model and changed nothing, because the SAME request also said "2-5 cues" in a field
 * description, which outweighs a sentence of the prompt: every length landed on 5 cues.
 *
 * Since 2026-12-20 a point made from thoughts does not ask the model for a number at all: it sorts every sentence and
 * weighs it, and the code keeps as many lines as the length allows (`PLAN_PART_LINES`, `utils/planSteps.ts`;
 * `planPointMarkdown.test`). The plan made from a note still states its count in the prompt's length block.
 */

const structuredOutput = () =>
  jest.requireMock('@clients/structuredOutput') as { callWithStructuredOutput: jest.Mock };

/**
 * A plan from a note changes only its leaves with the length: thoughts per step (`notePlanLengthInstructions`);
 * the steps and their verses stay (owner, 2026-11-21).
 */
const NOTE_TARGET: Record<PlanStyle, string> = {
  memory: '0-1 thought per step',
  narrative: '1-3 thoughts per step',
  exegetical: '2-5 thoughts per step',
};

const noteInput = (): NotePlanInput => ({
  title: 'A sermon in progress',
  verse: '1 Chronicles 4:9-10',
  section: 'introduction',
  point: { id: 'p1', text: 'Who stood out' } as NotePlanInput['point'],
  outline: [{ section: 'introduction', title: 'Who stood out', subPoints: [] }],
  notes: [{ id: 'n1', title: 'Jabez', content: 'He called on the God of Israel', scriptureRefs: [] }],
  thoughts: [],
});

/** Ranges stated anywhere in the text, e.g. "2-5" or "10–18". */
const ranges = (text: string) => text.match(/\b\d{1,2}\s*[-–]\s*\d{1,2}\b/g) ?? [];

const capturedSystemPrompt = (): string => {
  const call = structuredOutput().callWithStructuredOutput.mock.calls[0];
  expect(call).toBeDefined();
  return call[0] as string;
};

beforeEach(() => {
  jest.clearAllMocks();
  structuredOutput().callWithStructuredOutput.mockResolvedValue({
    success: true,
    data: { nodes: [{ nodeId: 'p1', entry: null, refs: [], table: null, steps: [], conclusion: null, missingMaterial: null }] },
    refusal: null,
  });
});

describe('the plan length setting is the only thing that states cue volume', () => {
  it.each(['memory', 'narrative', 'exegetical'] as const)(
    'sends the %s target, and no competing count of thoughts outside the length block, to the note editor',
    async (style) => {
      await generateNotePlanPoint(noteInput(), style, 'user-1');
      const systemPrompt = capturedSystemPrompt();
      const [beforeLength, lengthBlock] = systemPrompt.split('PLAN LENGTH');

      expect(lengthBlock).toContain(NOTE_TARGET[style]);
      // The same steps and verses at every length — said in the block itself.
      expect(lengthBlock).toMatch(/only the number of thoughts per step changes/);
      beforeLength
        .split('\n')
        .filter((line) => /\bthoughts?\b/i.test(line))
        .forEach((line) => expect(ranges(line)).toEqual([]));
      expect(ranges(NotePlanResponseSchema.shape.nodes.element.shape.steps.element.shape.thoughts.description ?? '')).toEqual([]);
    }
  );

  it('asks the model of a point made from thoughts for no count, at any length: the code keeps the lines', async () => {
    structuredOutput().callWithStructuredOutput.mockResolvedValue({ success: true, data: { places: [], steps: [], lines: [] }, refusal: null });
    const prompts: string[] = [];
    for (const style of Object.keys(PLAN_PART_LINES) as PlanStyle[]) {
      structuredOutput().callWithStructuredOutput.mockClear();
      await generatePlanPointContent({
        sermonTitle: 'A sermon in progress', sermonVerse: '1 Chronicles 4:9-10', point: 'Who stood out', section: 'main',
        thoughts: [{ content: 'A thought about who stood out among them' }], style,
      }, 'user-1');
      prompts.push(capturedSystemPrompt());
    }
    expect(new Set(prompts).size).toBe(1);
    expect(prompts[0]).toMatch(/every sentence, in turn, none passed by/);
    expect(ranges(PlanPointMainSchema.shape.lines.description ?? '')).toEqual([]);
    expect(ranges(PlanPointMainSchema.shape.steps.description ?? '')).toEqual([]);
  });

  it('names the plan length block as the authority on volume for the note editor', async () => {
    await generateNotePlanPoint(noteInput(), 'exegetical', 'user-1');

    expect(capturedSystemPrompt()).toMatch(/PLAN LENGTH/);
  });
});
