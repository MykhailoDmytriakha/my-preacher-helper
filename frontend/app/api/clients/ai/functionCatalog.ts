import type { ProviderId } from './providerId';

export const aiFunctionIds = ['text', 'transcription', 'tts'] as const;
export type AiFunctionId = (typeof aiFunctionIds)[number];

export interface FunctionCatalogEntry {
  fn: AiFunctionId;
  providerId: ProviderId;
  modelId: string;
  providerLabel: 'OpenAI' | 'OpenRouter' | 'Google';
  priceLabel: string;
  quality: 1 | 2 | 3 | 4 | 5;
  cost: 1 | 2 | 3 | 4 | 5;
  isDefault: boolean;
}

/** The model spelled in several places below: in the catalog, in the pair, and as the new name of the old one. */
const GEMINI_3_1_LITE = 'gemini-3.1-flash-lite';

/**
 * Curated models shown in Settings and enforced on the server. Keep the scores
 * literal: they are product metadata that the owner can adjust without changing
 * UI logic. Admin price labels come from
 * docs/openrouter-model-research-2026-07-13.md and provider pricing; `est.` marks
 * TTS rates normalized from token/audio billing to an approximate 1M characters.
 */
export const functionCatalog = [
  { fn: 'text', providerId: 'openrouter', modelId: 'qwen/qwen3.7-plus', providerLabel: 'OpenRouter', priceLabel: '$0.32 in / $1.28 out / 1M tok', quality: 5, cost: 3, isDefault: false },
  { fn: 'text', providerId: 'openrouter', modelId: 'deepseek/deepseek-v4-pro', providerLabel: 'OpenRouter', priceLabel: '$0.435 in / $0.87 out / 1M tok', quality: 4, cost: 3, isDefault: false },
  { fn: 'text', providerId: 'gemini', modelId: 'gemini-3.5-flash-lite', providerLabel: 'Google', priceLabel: '$0.30 in / $2.50 out / 1M tok', quality: 4, cost: 3, isDefault: true },
  { fn: 'text', providerId: 'gemini', modelId: GEMINI_3_1_LITE, providerLabel: 'Google', priceLabel: '$0.25 in / $1.50 out / 1M tok', quality: 3, cost: 2, isDefault: false },
  { fn: 'text', providerId: 'openrouter', modelId: 'deepseek/deepseek-v4-flash', providerLabel: 'OpenRouter', priceLabel: '$0.09 in / $0.18 out / 1M tok', quality: 2, cost: 1, isDefault: false },
  { fn: 'transcription', providerId: 'openai', modelId: 'gpt-4o-transcribe', providerLabel: 'OpenAI', priceLabel: '$0.006 / min', quality: 5, cost: 3, isDefault: true },
  { fn: 'transcription', providerId: 'openai', modelId: 'gpt-4o-mini-transcribe', providerLabel: 'OpenAI', priceLabel: '$0.003 / min', quality: 4, cost: 2, isDefault: false },
  { fn: 'tts', providerId: 'gemini', modelId: 'gemini-3.1-flash-tts', providerLabel: 'Google', priceLabel: '~$36 est. / 1M chars', quality: 5, cost: 4, isDefault: true },
  { fn: 'tts', providerId: 'gemini', modelId: 'gemini-2.5-flash-tts', providerLabel: 'Google', priceLabel: '~$18 est. / 1M chars', quality: 4, cost: 3, isDefault: false },
  { fn: 'tts', providerId: 'openai', modelId: 'gpt-4o-mini-tts', providerLabel: 'OpenAI', priceLabel: '~$17 est. / 1M chars', quality: 4, cost: 2, isDefault: false },
] as const satisfies readonly FunctionCatalogEntry[];

export type FunctionModelTarget = Pick<FunctionCatalogEntry, 'providerId' | 'modelId'>;

/**
 * A MODEL THE PROVIDER RENAMED: the old name may still be saved as the administrator's default or as a person's choice, and it
 * means the same model. Read as unknown, it would hand a person the default instead of what they chose.
 */
const RENAMED_MODELS: Readonly<Partial<Record<ProviderId, Readonly<Record<string, string>>>>> = {
  gemini: { 'gemini-3.1-flash-lite-preview': GEMINI_3_1_LITE },
};

/** The target under the name its model has now. */
export const withCurrentModelName = <T extends { providerId: ProviderId; modelId: string }>(target: T): T => {
  const modelId = RENAMED_MODELS[target.providerId]?.[target.modelId];
  return modelId ? { ...target, modelId } : target;
};

/**
 * TWO MODELS THAT STAND IN FOR EACH OTHER, the first of them asked first. The Gemini key is on the free plan: 500 requests a day
 * for each model (the refusal's own words, 2026-12-20). That day a night of checks spent one model's day, and the next of the
 * chain thought past the 45 seconds a route has: every AI button of the owner said «did not come». A neighbour on the same key has
 * a day's count of its own and answers as fast, so it is asked right behind — for a free person too: the provider being busy is
 * not a matter of the plan a person pays for.
 */
const TEXT_PAIR: readonly [FunctionModelTarget, FunctionModelTarget] = [
  { providerId: 'gemini', modelId: 'gemini-3.5-flash-lite' },
  { providerId: 'gemini', modelId: GEMINI_3_1_LITE },
];

const isSameTarget = (left: FunctionModelTarget, right: FunctionModelTarget): boolean =>
  left.providerId === right.providerId && left.modelId === right.modelId;

/** The other model of the pair; none for a model outside it. */
export const textStandIn = (target: FunctionModelTarget): FunctionModelTarget | undefined => {
  const current = withCurrentModelName(target);
  return TEXT_PAIR.some((model) => isSameTarget(model, current))
    ? TEXT_PAIR.find((model) => !isSameTarget(model, current))
    : undefined;
};

/** The text models in the order they are asked: the first, the pair behind it, then the others; each of them once. */
export const orderTextChain = (
  first: FunctionModelTarget,
  others: readonly FunctionModelTarget[]
): [FunctionModelTarget, ...FunctionModelTarget[]] => {
  const pair = TEXT_PAIR.filter((model) => !isSameTarget(model, first));
  const rest = others.filter((target) => !isSameTarget(target, first) && !pair.some((model) => isSameTarget(model, target)));
  return [first, ...pair, ...rest];
};

const compareCatalogEntries = (left: FunctionCatalogEntry, right: FunctionCatalogEntry) =>
  right.quality - left.quality || left.cost - right.cost;

export function getFunctionCatalog(fn: AiFunctionId): FunctionCatalogEntry[] {
  return functionCatalog.filter((entry) => entry.fn === fn).sort(compareCatalogEntries);
}

export function getFunctionDefault(fn: AiFunctionId): FunctionCatalogEntry {
  const defaultEntry = functionCatalog.find((entry) => entry.fn === fn && entry.isDefault);
  if (!defaultEntry) throw new Error(`Missing default model for ${fn}`);
  return defaultEntry;
}

export function isFunctionCatalogTarget(
  fn: AiFunctionId,
  target: FunctionModelTarget
): boolean {
  return functionCatalog.some((entry) =>
    entry.fn === fn
    && entry.providerId === target.providerId
    && entry.modelId === target.modelId);
}
