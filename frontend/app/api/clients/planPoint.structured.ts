import { isAiResultRecoveryError } from '@/api/errors/aiResultRecovery.server';
import { planPointSystemPrompt } from '@/config/prompts/system/planPointContent';
import { createPlanPointContentUserMessage, type PlanPointThought } from '@/config/prompts/user/planPointTemplate';
import { PlanPointConclusionSchema, PlanPointIntroductionSchema, PlanPointMainSchema, type PlanPointParts } from '@/config/schemas/zod/planPointParts.zod';
import { readBookText } from '@/services/bibleText.server';
import { StoreUnavailableError } from '@/services/storeAvailability.server';
import { isUsageCapReachedError } from '@/services/usageLimits';
import { bibleForLocale, type BibleId } from '@/utils/bibles';
import { planPartOfName, type LabelledPart, type PlanSection } from '@/utils/planLaw';
import { assemblePlanPoint, storedPlanPoint, type PlanPointAnswer, type PlanPointReceipt, type PlanPointWriter } from '@/utils/planPointMarkdown';
import { planSentences } from '@/utils/planThoughts';
import { placesInThoughts, planVerseWriter, withoutBracketedNumbers } from '@/utils/planVerses';
import { noteWrittenLanguage } from '@/utils/scriptureReferenceNumbering';
import en from '@locales/en/translation.json';
import ru from '@locales/ru/translation.json';
import uk from '@locales/uk/translation.json';

import { buildSimplePromptBlueprint } from './promptBuilder';
import { callWithStructuredOutput, type StructuredOutputResult } from './structuredOutput';

import type { PlanContext, PlanStyle } from './planTypes';
import type { SubPoint } from '@/models/models';
import type { AiResultRecovery, SettleParsedAiResult } from '@/services/recoverableAiResult.server';
import type { AppLocale } from '@/utils/appLocale';
import type { z } from 'zod';

export interface PlanPointInput {
  sermonTitle: string;
  /** The sermon's «Текст из Писания». */
  sermonVerse: string;
  point: string;
  section: PlanSection;
  thoughts: PlanPointThought[];
  keyFragments?: string[];
  subPoints?: SubPoint[];
  context?: PlanContext;
  style?: PlanStyle;
  /** The language of the whole sermon (`sermonLanguage`), by which its screens read the plan's references. */
  documentLanguage?: AppLocale | null;
  /** The language of the interface: it decides only where neither the thoughts nor the sermon tell Russian from Ukrainian. */
  interfaceLanguage?: AppLocale;
}

const LOCALES = { en, ru, uk };
export const LAW_NAMES: Record<AppLocale, Record<LabelledPart, { name: string }>> = { en: en.plan.law, ru: ru.plan.law, uk: uk.plan.law };
export const LANGUAGE_NAMES: Record<AppLocale, string> = { en: 'English', ru: 'Russian', uk: 'Ukrainian' };

/** The short name of a Bible the sermon's own language would not open: the reader of the plan must open this very one. */
export const bibleMark = (language: AppLocale, document: AppLocale) => (bible: BibleId): string | undefined =>
  (bible === bibleForLocale(document) ? undefined : LOCALES[language].bible.translations[bible].short);

function systemPrompt({ section, context, keyFragments }: PlanPointInput, language: AppLocale): string {
  const adjacent = context?.previousPoint || context?.nextPoint
    ? `NEIGHBOURING POINTS (only to keep to this one; write nothing for them):\n- before: ${context.previousPoint?.text || 'none'}\n- after: ${context.nextPoint?.text || 'none'}`
    : '';
  return [
    planPointSystemPrompt(section),
    '// 8. THIS REQUEST',
    `LANGUAGE: ${LANGUAGE_NAMES[language]}, the language of the THOUGHTS, in every field.`,
    adjacent,
    keyFragments?.length ? 'The words he underlined are anchors: keep them as they stand when their thought comes.' : '',
  ].filter(Boolean).join('\n\n');
}

/** Each section has its own schema, so the model never sees a part its section does not have. */
const SCHEMAS = { introduction: PlanPointIntroductionSchema, main: PlanPointMainSchema, conclusion: PlanPointConclusionSchema } as const;

/**
 * ONE PLAN POINT FROM THE PREACHER'S THOUGHTS (the law: `utils/planLaw.ts`). The places the thoughts name are read from
 * the app's Bible first and given to the model with their words; the model returns parts and names places; the text is
 * assembled here, with the Bible's own words. What is kept for another device is that finished text.
 */
export async function generatePlanPointContent(
  input: PlanPointInput, userId?: string, operation?: { recovery: AiResultRecovery; deadline: number },
): Promise<PlanPointAnswer & { success: boolean }> {
  const { sermonTitle, sermonVerse, point, section, thoughts, keyFragments = [], subPoints, style = 'memory' } = input;
  const texts = thoughts.map(({ content }) => content);
  // Sermon and Bible in one language: the one the thoughts are written in, and the sermon's where a short thought does
  // not tell it — «1Цар» is one book in Russian and another in Ukrainian — whatever the interface speaks.
  const language = noteWrittenLanguage({ content: withoutBracketedNumbers(texts.join('\n')) }, input.documentLanguage ?? input.interfaceLanguage);
  try {
    const places = await placesInThoughts(texts, language, readBookText);
    const sentences = planSentences(texts, language);
    const writer: PlanPointWriter = {
      section, style, language, sentences, closes: section === 'conclusion' && !input.context?.nextPoint, roles: (source) => thoughts[source]?.tags?.flatMap((tag) => planPartOfName(tag) ?? []) ?? [],
      subPoints, thoughtSubPoints: thoughts.map(({ subPointId }) => subPointId),
      verses: planVerseWriter(places, language, bibleMark(language, input.documentLanguage ?? language)), label: (part) => LAW_NAMES[language][part].name,
    };
    const receipt = ({ content, ...cells }: PlanPointAnswer): PlanPointReceipt => ({ markdown: content, ...cells });
    const write = (parts: PlanPointParts): PlanPointReceipt => receipt(assemblePlanPoint(parts, writer));
    const system = systemPrompt(input, language);
    const user = createPlanPointContentUserMessage({ sermonTitle, mainText: sermonVerse, point, thoughts, sentences, keyFragments, subPoints, places });
    const inputInfo = {
      sermonTitle, sermonVerse, outlinePointText: point, sectionName: section, style,
      thoughtsCount: thoughts.length, taggedThoughtsCount: thoughts.filter(({ tags }) => tags?.length).length,
      keyFragmentsCount: keyFragments.length, sentencesCount: sentences.length, placesCount: places.length, language,
    };
    const promptBlueprint = buildSimplePromptBlueprint({
      promptName: 'sermon.conspect.point', promptVersion: 'v16', expectedLanguage: language, systemPrompt: system, userMessage: user, context: inputInfo,
    });
    // An empty plan is never kept: offered later, it would clear his cell.
    const written = (kept: PlanPointReceipt): PlanPointReceipt => { if (!kept.markdown) throw new Error('The answer holds no plan'); return kept; };
    const schema: z.ZodType<PlanPointParts> = SCHEMAS[section];
    const generate = async (settle?: SettleParsedAiResult): Promise<StructuredOutputResult<PlanPointReceipt>> => {
      const result = await callWithStructuredOutput(promptBlueprint.systemPrompt, promptBlueprint.userMessage, schema, {
        formatName: `plan_point_${section}`, userId, promptBlueprint, logContext: inputInfo,
        ...(settle && { settleParsedResult: (parsed: unknown) => settle(written(write(schema.parse(parsed)))) }),
        ...(operation && { requestOptions: { timeout: Math.max(1, Math.floor(operation.deadline - performance.now())), maxRetries: 0 } }),
      });
      return { ...result, data: result.data && write(result.data) };
    };
    const result = operation
      ? await operation.recovery.run((value) => receipt(storedPlanPoint(value)), generate)
      : await generate();
    const answer = result.success && result.data ? storedPlanPoint(result.data) : { content: '' };
    return { ...answer, success: answer.content.length > 0 };
  } catch (error) {
    if (isAiResultRecoveryError(error) || isUsageCapReachedError(error) || error instanceof StoreUnavailableError) throw error;
    console.error(`ERROR: Failed to generate plan for outline point "${point}":`, error);
    return { content: '', success: false };
  }
}

/** A recovery-only receipt can return the settled answer without reading live inputs. */
export async function recoverPlanPointContent(recovery: AiResultRecovery): Promise<PlanPointAnswer> {
  const result = await recovery.run((value) => storedPlanPoint(value), async () => {
    throw new Error('Plan result recovery cannot invoke the model');
  });
  if (!result.success || result.data === null || result.data === undefined) throw new Error('The plan result could not be read');
  return result.data;
}
