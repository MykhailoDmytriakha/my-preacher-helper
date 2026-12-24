jest.mock('@/config/firebaseAdminConfig', () => ({
  adminDb: { collection: jest.fn() },
}));

jest.mock('@/services/aiModelDefaults.server', () => ({
  getAiModelDefaults: jest.fn(),
}));

import { getFunctionCatalog, getFunctionDefault } from '../functionCatalog';
import {
  TIER_LIMITS,
  getTierModelPolicy,
  getAllowedFunctionTargets,
  resolveUserTranscriptionTarget,
  resolveUserTextTargets,
  resolveUserTtsTarget,
} from '../tierPolicy';

const { getAiModelDefaults: mockGetAiModelDefaults } = jest.requireMock(
  '@/services/aiModelDefaults.server'
) as { getAiModelDefaults: jest.Mock };

describe('resolveUserTextTargets', () => {
  const now = new Date('2026-07-12T12:00:00.000Z');
  const catalogDefaults = {
    transcription: { providerId: 'openai' as const, modelId: 'gpt-4o-transcribe' },
    text: { providerId: 'gemini' as const, modelId: 'gemini-3.5-flash-lite' },
    tts: { providerId: 'gemini' as const, modelId: 'gemini-3.1-flash-tts' },
  };

  beforeEach(() => {
    mockGetAiModelDefaults.mockResolvedValue(catalogDefaults);
  });

  // The administrator's default outside the pair: no stand-in is invented for a free person.
  it('gives a free person the configured default alone when it is outside the pair', async () => {
    const configuredDefault = { providerId: 'openrouter' as const, modelId: 'deepseek/deepseek-v4-flash' };
    mockGetAiModelDefaults.mockResolvedValue({ ...catalogDefaults, text: configuredDefault });

    const policy = await getTierModelPolicy();

    // The free allowlist is exactly the configured default (no escalation).
    expect(policy.free).toEqual({
      default: configuredDefault,
      allowed: [configuredDefault],
    });
    await expect(resolveUserTextTargets({ paidTier: 'free' }, undefined, now))
      .resolves.toEqual([configuredDefault]);
  });

  it('exposes the complete text catalog to every paid tier', async () => {
    const catalogTargets = getFunctionCatalog('text').map(({ providerId, modelId }) => ({ providerId, modelId }));
    const policy = await getTierModelPolicy();
    for (const tier of ['tier1', 'tier2', 'tier3', 'tier4'] as const) {
      expect(policy[tier].allowed).toEqual(catalogTargets);
    }
  });

  it('keeps every tier limit positive and paid tiers above the free defaults', () => {
    expect(TIER_LIMITS.free.aiCallsPerPeriod).toBeGreaterThan(0);
    expect(TIER_LIMITS.free.transcriptionSecondsPerPeriod).toBeGreaterThan(0);
    for (const tier of ['tier1', 'tier2', 'tier3', 'tier4'] as const) {
      expect(TIER_LIMITS[tier].aiCallsPerPeriod).toBeGreaterThan(TIER_LIMITS.free.aiCallsPerPeriod);
      expect(TIER_LIMITS[tier].transcriptionSecondsPerPeriod).toBeGreaterThan(TIER_LIMITS.free.transcriptionSecondsPerPeriod);
    }
  });

  it('defines the audio allowance for every tier', () => {
    expect(Object.fromEntries(
      Object.entries(TIER_LIMITS).map(([tier, limits]) => [tier, limits.audioSecondsPerPeriod])
    )).toEqual({
      free: 1_200,
      tier1: 6_000,
      tier2: 12_000,
      tier3: 30_000,
      tier4: 60_000,
    });
  });

  it('does not escalate a free user who stores a paid-model preference', async () => {
    const defaultTarget = getFunctionDefault('text');
    await expect(resolveUserTextTargets(
      { paidTier: 'free' },
      { providerId: 'openrouter', modelId: 'deepseek/deepseek-v4-pro' },
      now
    )).resolves.toEqual([
      { providerId: defaultTarget.providerId, modelId: defaultTarget.modelId },
      { providerId: 'gemini', modelId: 'gemini-3.1-flash-lite' },
    ]);
  });

  // 2026-12-20: the free day of the default model was spent, and the next of the chain answered later than a route may wait.
  const G35 = 'gemini-3.5-flash-lite';
  const G31 = 'gemini-3.1-flash-lite';
  const [QWEN, PRO, FLASH] = ['qwen/qwen3.7-plus', 'deepseek/deepseek-v4-pro', 'deepseek/deepseek-v4-flash'];
  it.each([
    ['free, nothing chosen', 'free', undefined, [G35, G31]],
    ['free, 3.1 stored', 'free', { providerId: 'gemini' as const, modelId: G31 }, [G35, G31]],
    ['paid, nothing chosen', 'tier1', undefined, [G35, G31, QWEN, PRO, FLASH]],
    ['paid, 3.5 chosen', 'tier1', { providerId: 'gemini' as const, modelId: G35 }, [G35, G31, QWEN, PRO, FLASH]],
    ['paid, 3.1 chosen', 'tier1', { providerId: 'gemini' as const, modelId: G31 }, [G31, G35, QWEN, PRO, FLASH]],
    ['paid, Qwen chosen', 'tier2', { providerId: 'openrouter' as const, modelId: QWEN }, [QWEN, G35, G31, PRO, FLASH]],
    ['paid, DeepSeek Flash chosen', 'tier4', { providerId: 'openrouter' as const, modelId: FLASH }, [FLASH, G35, G31, QWEN, PRO]],
  ] as const)('asks the models in order: %s', async (_case, paidTier, preferred, expected) => {
    const chain = await resolveUserTextTargets({ paidTier }, preferred, now);
    expect(chain.map((target) => target.modelId)).toEqual(expected);
  });

  it('puts 3.5 behind an administrator\'s 3.1, on a free plan too', async () => {
    mockGetAiModelDefaults.mockResolvedValue({ ...catalogDefaults, text: { providerId: 'gemini', modelId: G31 } });
    expect((await resolveUserTextTargets({ paidTier: 'free' }, undefined, now)).map((target) => target.modelId)).toEqual([G31, G35]);
  });

  it('lets a paid person choose either model of the pair, and a free one neither', async () => {
    const offered = async (paidTier: 'free' | 'tier1') =>
      (await getAllowedFunctionTargets('text', { paidTier }, now)).map((target) => target.modelId);
    expect(await offered('tier1')).toEqual([QWEN, PRO, G35, G31, FLASH]);
    expect(await offered('free')).toEqual([G35]);
  });

  it('uses the configured paid default when a full preference is not allowed', async () => {
    const configuredDefault = { providerId: 'openrouter' as const, modelId: 'qwen/qwen3.7-plus' };
    mockGetAiModelDefaults.mockResolvedValue({ ...catalogDefaults, text: configuredDefault });

    const targets = await resolveUserTextTargets(
      { paidTier: 'tier1' },
      { providerId: 'openai', modelId: 'gpt-5-mini' },
      now
    );

    expect(targets[0]).toEqual(configuredDefault);
  });
});

describe('per-function audio model resolvers', () => {
  const now = new Date('2026-07-12T12:00:00.000Z');
  const defaults = {
    text: { providerId: 'gemini' as const, modelId: 'gemini-3.5-flash-lite' },
    transcription: { providerId: 'openai' as const, modelId: 'gpt-4o-mini-transcribe' },
    tts: { providerId: 'gemini' as const, modelId: 'gemini-3.1-flash-tts' },
  };

  beforeEach(() => {
    mockGetAiModelDefaults.mockResolvedValue(defaults);
  });

  it('locks free transcription to the configured default and ignores an escalation preference', async () => {
    await expect(resolveUserTranscriptionTarget(
      { paidTier: 'free' },
      { providerId: 'openai', modelId: 'gpt-4o-transcribe' },
      now
    )).resolves.toEqual(defaults.transcription);
    await expect(getAllowedFunctionTargets('transcription', { paidTier: 'free' }, now))
      .resolves.toEqual([defaults.transcription]);
  });

  it('honors a paid transcription preference only on strict provider and model equality', async () => {
    const allowed = { providerId: 'openai' as const, modelId: 'gpt-4o-transcribe' };
    await expect(resolveUserTranscriptionTarget({ paidTier: 'tier1' }, allowed, now))
      .resolves.toEqual(allowed);
    await expect(resolveUserTranscriptionTarget(
      { paidTier: 'tier1' },
      { providerId: 'gemini', modelId: allowed.modelId },
      now
    )).resolves.toEqual(defaults.transcription);
  });

  it('locks free TTS to the configured default but lets paid users choose any TTS catalog target', async () => {
    const openaiTts = { providerId: 'openai' as const, modelId: 'gpt-4o-mini-tts' };
    await expect(resolveUserTtsTarget({ paidTier: 'free' }, openaiTts, now))
      .resolves.toEqual(defaults.tts);
    await expect(resolveUserTtsTarget({ paidTier: 'tier2' }, openaiTts, now))
      .resolves.toEqual(openaiTts);
    await expect(getAllowedFunctionTargets('tts', { paidTier: 'tier2' }, now))
      .resolves.toEqual(getFunctionCatalog('tts').map(({ providerId, modelId }) => ({ providerId, modelId })));
  });

  it('uses the catalog baseline when admin default reads fail', async () => {
    mockGetAiModelDefaults.mockRejectedValueOnce(new Error('config unavailable'));
    const fallback = getFunctionDefault('tts');
    await expect(resolveUserTtsTarget({ paidTier: 'free' }, undefined, now)).resolves.toEqual({
      providerId: fallback.providerId,
      modelId: fallback.modelId,
    });
  });
});
