import { isAiResultRecoveryError } from '@/api/errors/aiResultRecovery.server';
import { planPointEditSystemPrompt } from '@/config/prompts/system/planPointEdit';
import { createPlanPointEditUserMessage } from '@/config/prompts/user/planPointEditTemplate';
import { PlanPointEditSchema, type PlanPointEdit } from '@/config/schemas/zod/planPointEdit.zod';
import { readBookText } from '@/services/bibleText.server';
import { StoreUnavailableError } from '@/services/storeAvailability.server';
import { isUsageCapReachedError } from '@/services/usageLimits';
import { addressPlan, applyPlanEdit, type PlanEditCell } from '@/utils/planLineEdits';
import { editedPlanPoint, storedPlanPoint, type PlanPointAnswer, type PlanPointReceipt } from '@/utils/planPointMarkdown';
import { placesInThoughts, planVerseWriter, withoutBracketedNumbers } from '@/utils/planVerses';
import { shareFrom } from '@/utils/planWords';
import { noteWrittenLanguage } from '@/utils/scriptureReferenceNumbering';
import { sortSubPointsByPosition } from '@/utils/subPoints';

import { bibleMark, LANGUAGE_NAMES, LAW_NAMES, type PlanPointInput } from './planPoint.structured';
import { buildSimplePromptBlueprint } from './promptBuilder';
import { callWithStructuredOutput, type StructuredOutputResult } from './structuredOutput';

import type { AiResultRecovery, SettleParsedAiResult } from '@/services/recoverableAiResult.server';
import type { PlanEditRequest } from '@/utils/planEdits';

export type PlanPointEditInput = Omit<PlanPointInput, 'keyFragments' | 'context'> & { pointId: string; edit: PlanEditRequest };

/**
 * ONE ROUND OF HIS EDITS OVER THE PLAN OF A POINT. The model is given the plan on the screen line by line, his thoughts
 * and every edit in the order he said them; what he did not speak of is copied by the code. The answer has the form of a
 * generated point, so it is kept, offered and turned over as every other text of the point.
 */
export async function editPlanPointContent(
  input: PlanPointEditInput, userId?: string, operation?: { recovery: AiResultRecovery; deadline: number },
): Promise<PlanPointAnswer & { success: boolean }> {
  const { sermonTitle, sermonVerse, point, pointId, section, thoughts, subPoints, style = 'memory', edit } = input;
  const cells: PlanEditCell[] = [{ nodeId: pointId, title: point }, ...sortSubPointsByPosition(subPoints).map(({ id, text }) => ({ nodeId: id, title: text }))]
    .map((cell) => ({ ...cell, text: edit.cells[cell.nodeId] ?? '' }));
  const said = [...edit.earlier, edit.round.text];
  const texts = [...thoughts.map(({ content }) => content), ...cells.map(({ text }) => text), ...said];
  const language = noteWrittenLanguage({ content: withoutBracketedNumbers(texts.join('\n')) }, input.documentLanguage ?? input.interfaceLanguage);
  try {
    const places = await placesInThoughts(texts, language, readBookText);
    const verses = planVerseWriter(places, language, bibleMark(language, input.documentLanguage ?? language));
    const lines = addressPlan(cells);
    const write = (answer: PlanPointEdit): PlanPointReceipt => {
      const { content, ...rest } = editedPlanPoint(applyPlanEdit(cells, lines, answer, {
        label: (part) => LAW_NAMES[language][part].name, verse: (place, words) => verses.quote(place, words),
        his: (words) => shareFrom([...texts, point].join('\n'), words),
      }), subPoints);
      return { markdown: content, ...rest };
    };
    const system = `${planPointEditSystemPrompt}\n\n// 6. THIS REQUEST\nLANGUAGE: ${LANGUAGE_NAMES[language]}.`;
    const user = createPlanPointEditUserMessage({ sermonTitle, mainText: sermonVerse, point, style, thoughts, places, cells, lines, earlier: edit.earlier, edit: edit.round.text });
    const inputInfo = {
      sermonTitle, outlinePointText: point, sectionName: section, style, language, thoughtsCount: thoughts.length,
      linesCount: lines.length, earlierEditsCount: edit.earlier.length, placesCount: places.length,
    };
    const promptBlueprint = buildSimplePromptBlueprint({
      promptName: 'sermon.conspect.point.edit', promptVersion: 'v1', expectedLanguage: language, systemPrompt: system, userMessage: user, context: inputInfo,
    });
    const generate = async (settle?: SettleParsedAiResult): Promise<StructuredOutputResult<PlanPointReceipt>> => {
      const result = await callWithStructuredOutput(promptBlueprint.systemPrompt, promptBlueprint.userMessage, PlanPointEditSchema, {
        formatName: 'plan_point_edit', userId, promptBlueprint, logContext: inputInfo,
        ...(settle && { settleParsedResult: (parsed: unknown) => settle(write(PlanPointEditSchema.parse(parsed))) }),
        ...(operation && { requestOptions: { timeout: Math.max(1, Math.floor(operation.deadline - performance.now())), maxRetries: 0 } }),
      });
      return { ...result, data: result.data && write(result.data) };
    };
    const result = operation
      ? await operation.recovery.run((value) => { const { content, ...rest } = storedPlanPoint(value); return { markdown: content, ...rest }; }, generate)
      : await generate();
    // Asked to take the only line out, the plan is empty, and that is the answer: he sees it before it is saved.
    return result.success && result.data ? { ...storedPlanPoint(result.data), success: true } : { content: '', success: false };
  } catch (error) {
    if (isAiResultRecoveryError(error) || isUsageCapReachedError(error) || error instanceof StoreUnavailableError) throw error;
    console.error(`ERROR: Failed to edit the plan of outline point "${point}":`, error);
    return { content: '', success: false };
  }
}
