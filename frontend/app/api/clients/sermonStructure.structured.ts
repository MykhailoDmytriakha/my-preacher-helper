import { sermonStructureSystemPrompt } from '@/config/prompts/system/sermonStructure';
import { createSermonStructureUserMessage } from '@/config/prompts/user/sermonStructureTemplate';
import { SermonStructureResponseSchema, type SermonStructureResponse } from '@/config/schemas/zod/sermonStructure.zod';
import { stoppedAtDeadline } from '@/utils/aiTimeFailure';
import { noteWrittenLanguage } from '@/utils/scriptureReferenceNumbering';
import { cleanStructure, sermonStructure, type SermonStructure, type SermonStructureRequest } from '@/utils/sermonStructure';

import { LANGUAGE_NAMES } from './planPoint.structured';
import { buildSimplePromptBlueprint } from './promptBuilder';
import { callWithStructuredOutput, type StructuredOutputResult } from './structuredOutput';

import type { AiResultRecovery, SettleParsedAiResult } from '@/services/recoverableAiResult.server';

/** Under the 60 s wall of the route: a stalled provider is stopped by us, with an answer the screen can say. */
export const SERMON_STRUCTURE_DEADLINE_MS = 45_000;

/** The names alone, as the screen shows and keeps them. */
export const structureOfAnswer = ({ introduction, main, conclusion }: SermonStructureResponse): SermonStructure => cleanStructure({
  introduction: introduction.map(({ name, subPoints }) => ({ name, subPoints })),
  main: main.map(({ name, subPoints }) => ({ name, subPoints: subPoints.map((sub) => sub.name) })),
  conclusion: conclusion.map(({ name, subPoints }) => ({ name, subPoints })),
});

/** What the screen could not take — no main part, or beyond the limits it reads by — is refused before it is kept and paid for. */
function usable(structure: SermonStructure): SermonStructure {
  if (!structure.main.length) throw new Error('The model gave a structure without a main part');
  return sermonStructure.parse(structure);
}

/** One round: the structure his thoughts already hold, or the one on the screen changed by his words. */
export async function askSermonStructure(sermonId: string, request: SermonStructureRequest, userId: string, operation: { recovery: AiResultRecovery; deadline: number }):
  Promise<{ structure: SermonStructure | null; timedOut?: boolean }> {
  const language = noteWrittenLanguage({ content: request.thoughts.join('\n') });
  const systemPrompt = `${sermonStructureSystemPrompt}\n\nLANGUAGE: ${LANGUAGE_NAMES[language]}.`;
  const context = { sermonId, sermonTitle: request.title, thoughtsCount: request.thoughts.length, earlierEditsCount: request.earlier.length, change: request.edit !== null };
  const promptBlueprint = buildSimplePromptBlueprint({
    promptName: 'sermon.structure.overview', promptVersion: 'v1', expectedLanguage: language, systemPrompt, userMessage: createSermonStructureUserMessage(request), context,
  });
  const generate = async (settle: SettleParsedAiResult): Promise<StructuredOutputResult<SermonStructure>> => {
    const result = await callWithStructuredOutput(promptBlueprint.systemPrompt, promptBlueprint.userMessage, SermonStructureResponseSchema, {
      formatName: 'sermon_structure', userId, promptBlueprint, logContext: context,
      settleParsedResult: (parsed: unknown) => settle(usable(structureOfAnswer(SermonStructureResponseSchema.parse(parsed)))),
      requestOptions: { timeout: Math.max(1, Math.floor(operation.deadline - performance.now())), maxRetries: 0 },
    });
    return { ...result, data: result.data && structureOfAnswer(result.data) };
  };
  const result = await operation.recovery.run((value) => sermonStructure.parse(value), generate);
  if (!result.success || !result.data?.main.length) return { structure: null, timedOut: stoppedAtDeadline(result.error) };
  return { structure: result.data };
}
