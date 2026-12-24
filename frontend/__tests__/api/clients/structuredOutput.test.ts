import { z } from 'zod';

import { AiResultPendingError } from '@/api/errors/aiResultRecovery.server';
import { recoverableAiResult } from '@/services/recoverableAiResult.server';

const openaiParseMock = jest.fn();
const geminiParseMock = jest.fn();
const openRouterParseMock = jest.fn();
const emitStructuredTelemetryEvent = jest.fn();
const openStructuredTelemetryEvent = jest.fn();
const logger = {
  info: jest.fn(),
  debug: jest.fn(),
  warn: jest.fn(),
  error: jest.fn(),
  success: jest.fn(),
};
const formatDuration = jest.fn(() => '10ms');
const buildSimplePromptBlueprint = jest.fn();
const zodResponseFormat = jest.fn(() => ({ mocked: true }));
const mockGetUserEntitlementServerSide = jest.fn();
const mockAssertAiUsageAvailable = jest.fn();
const mockConsumeAiUsage = jest.fn();
const mockAiResultReceipt = jest.fn();
jest.mock('@/data-engine/aiOperations.server', () => ({ aiResultReceipt: mockAiResultReceipt }));
const mockIsUsageAdmitted = jest.fn();
const mockGetAiModelDefaults = jest.fn();

class MockUsageCapReachedError extends Error {
  readonly code = 'USAGE_CAP_REACHED';
}

function mockSdkParse(parse: jest.Mock) {
  return (...args: unknown[]) => {
    const result = parse(...args);
    if (result?.asResponse) return result;
    const completion = Promise.resolve(result);
    return Object.assign(completion, {
      asResponse: () => completion.then(() => ({ status: 200 })),
    });
  };
}

jest.mock('openai', () => ({
  __esModule: true,
  default: jest.fn().mockImplementation((options?: { baseURL?: string }) => ({
    beta: {
      chat: {
        completions: {
          parse: mockSdkParse(options?.baseURL?.includes('generativelanguage.googleapis.com')
            ? geminiParseMock
            : options?.baseURL?.includes('openrouter.ai')
              ? openRouterParseMock
              : openaiParseMock),
        },
      },
    },
  })),
}));

jest.mock('openai/helpers/zod', () => ({
  zodResponseFormat,
}));

jest.mock('@/api/clients/aiTelemetry.server', () => ({
  ...jest.requireActual('@/api/clients/aiTelemetry.server'),
  emitStructuredTelemetryEvent,
  openStructuredTelemetryEvent,
}));

jest.mock('@/api/clients/openAIHelpers', () => ({
  logger,
  formatDuration,
}));

jest.mock('@/api/clients/promptBuilder', () => ({
  buildSimplePromptBlueprint,
  detectDominantLanguage: () => 'English',
}));

jest.mock('@/services/userEntitlement.server', () => ({
  getUserEntitlementServerSide: mockGetUserEntitlementServerSide,
  resolveEffectiveTier: (entitlement?: { paidTier?: string } | null) => entitlement?.paidTier ?? 'free',
}));

jest.mock('@/services/usageLimits.server', () => ({
  assertAiUsageAvailable: mockAssertAiUsageAvailable,
  consumeAiUsage: mockConsumeAiUsage,
  isUsageAdmitted: mockIsUsageAdmitted,
  UsageCapReachedError: MockUsageCapReachedError,
}));

jest.mock('@/services/aiModelDefaults.server', () => ({
  getAiModelDefaults: mockGetAiModelDefaults,
}));

describe('structuredOutput client', () => {
  const schema = z.object({
    answer: z.string(),
  });

  beforeEach(() => {
    jest.resetModules();
    jest.clearAllMocks();
    openaiParseMock.mockReset();
    geminiParseMock.mockReset();
    openRouterParseMock.mockReset();
    process.env.OPENAI_GPT_MODEL = 'gpt-test';
    process.env.GEMINI_MODEL = 'gemini-test';
    process.env.OPENAI_OPTIMIZATION_MODEL = 'gpt-optimization-test';
    process.env.AI_MODEL_TO_USE = 'OPENAI';
    process.env.DEBUG_MODE = 'true';

    buildSimplePromptBlueprint.mockReturnValue({
      promptName: 'test',
      promptVersion: 'v1',
      expectedLanguage: null,
      context: { source: 'test' },
      systemPrompt: 'SYS',
      userMessage: 'USR',
    });
    openStructuredTelemetryEvent.mockResolvedValue(undefined);
    mockGetUserEntitlementServerSide.mockResolvedValue({ paidTier: 'free' });
    mockConsumeAiUsage.mockResolvedValue(undefined);
    mockIsUsageAdmitted.mockReturnValue(false);
    mockGetAiModelDefaults.mockResolvedValue({
      transcription: { providerId: 'openai', modelId: 'gpt-4o-transcribe' },
      text: { providerId: 'gemini', modelId: 'gemini-3.5-flash-lite' },
      tts: { providerId: 'gemini', modelId: 'gemini-3.1-flash-tts' },
    });
  });

  afterEach(() => {
    delete process.env.OPENAI_GPT_MODEL;
    delete process.env.GEMINI_MODEL;
    delete process.env.OPENAI_OPTIMIZATION_MODEL;
    delete process.env.AI_MODEL_TO_USE;
    delete process.env.DEBUG_MODE;
  });

  // BUG-20261019-routes-hang-when-store-refuses (Codex review): analysing an unsaved note reaches the
  // store first here, through the user's plan; with the daily quota spent it waited until the wall.
  it('gives up on a plan read the store does not answer within its deadline, and never asks a model', async () => {
    jest.useFakeTimers();
    try {
      mockGetUserEntitlementServerSide.mockImplementation(() => new Promise(() => undefined));
      const mod = await import('@/api/clients/structuredOutput');
      let outcome: unknown = 'pending';
      void mod.callWithStructuredOutput('System prompt', 'User prompt', schema, {
        formatName: 'test-format',
        logContext: { source: 'test' },
        userId: 'user-1',
      }).then((value) => { outcome = value; }, (error: unknown) => { outcome = error; });
      await jest.advanceTimersByTimeAsync(3_000);
      expect(outcome).toMatchObject({ code: 'unavailable', status: 503 });
      expect(openaiParseMock).not.toHaveBeenCalled();
      expect(geminiParseMock).not.toHaveBeenCalled();
    } finally {
      jest.useRealTimers();
    }
  });

  it('returns parsed payload on success and emits telemetry', async () => {
    openaiParseMock.mockResolvedValueOnce({
      choices: [{ message: { parsed: { answer: 'ok' }, content: 'raw' } }],
      usage: {
        prompt_tokens: 10,
        completion_tokens: 20,
        total_tokens: 30,
      },
    });

    const mod = await import('@/api/clients/structuredOutput');
    const result = await mod.callWithStructuredOutput('System prompt', 'User prompt', schema, {
      formatName: 'test-format',
      logContext: { source: 'test' },
    });

    expect(result).toEqual({
      success: true,
      data: { answer: 'ok' },
      refusal: null,
      error: null,
    });
    expect(openaiParseMock).toHaveBeenCalledWith(
      expect.objectContaining({
        model: 'gpt-test',
        messages: [
          { role: 'system', content: 'SYS' },
          { role: 'user', content: 'USR' }
        ],
      })
    );
    expect(zodResponseFormat).toHaveBeenCalledWith(schema, 'test-format');
    expect(emitStructuredTelemetryEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        provider: 'OPENAI',
        status: 'success',
        parsedOutput: { answer: 'ok' },
      })
    );
    expect(mockGetUserEntitlementServerSide).not.toHaveBeenCalled();
  });

  it('stamps the turnstile BEFORE calling the provider and settles the same record', async () => {
    openaiParseMock.mockResolvedValueOnce({
      choices: [{ message: { parsed: { answer: 'ok' }, content: 'raw' } }],
    });

    const mod = await import('@/api/clients/structuredOutput');
    await mod.callWithStructuredOutput('System prompt', 'User prompt', schema, {
      formatName: 'test-format',
      logContext: { source: 'test' },
    });

    // Отметка входа обязана лечь ДО вызова модели: иначе убитый потолком вызов
    // не оставит следа, и «не вернулся» будет неотличимо от «не начинался».
    expect(openStructuredTelemetryEvent).toHaveBeenCalledTimes(1);
    expect(openStructuredTelemetryEvent.mock.invocationCallOrder[0])
      .toBeLessThan(openaiParseMock.mock.invocationCallOrder[0]);

    expect(openStructuredTelemetryEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        provider: 'OPENAI',
        model: 'gpt-test',
        formatName: 'test-format',
        promptName: 'test',
      })
    );

    // Выход дописывает ТУ ЖЕ карточку, а не создаёт вторую.
    expect(emitStructuredTelemetryEvent).toHaveBeenCalledWith(
      expect.objectContaining({ opening: openStructuredTelemetryEvent.mock.calls[0][0], status: 'success' })
    );
  });

  it('settles the turnstile record when the provider call fails', async () => {
    openaiParseMock.mockRejectedValueOnce(new Error('provider exploded'));

    const mod = await import('@/api/clients/structuredOutput');
    const result = await mod.callWithStructuredOutput('System prompt', 'User prompt', schema, {
      formatName: 'test-format',
    });

    expect(result.success).toBe(false);
    // Живая, известная ошибка не должна оставлять карточку висеть в `started`.
    expect(emitStructuredTelemetryEvent).toHaveBeenCalledWith(
      expect.objectContaining({ opening: openStructuredTelemetryEvent.mock.calls[0][0], status: 'error' })
    );
  });

  it('returns refusal when model declines response', async () => {
    openaiParseMock.mockResolvedValueOnce({
      choices: [{ message: { refusal: 'policy', content: 'nope' } }],
      usage: undefined,
    });

    const mod = await import('@/api/clients/structuredOutput');
    const result = await mod.callWithStructuredOutput('System prompt', 'User prompt', schema, {
      formatName: 'test-format',
    });

    expect(result.success).toBe(false);
    expect(result.refusal).toBe('policy');
    expect(result.error).toBeNull();
    expect(emitStructuredTelemetryEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        status: 'refusal',
        refusal: 'policy',
      })
    );
  });

  it('returns error result when parsed payload is missing', async () => {
    openaiParseMock.mockResolvedValueOnce({
      choices: [{ message: { content: 'raw' } }],
      usage: undefined,
    });

    const mod = await import('@/api/clients/structuredOutput');
    const result = await mod.callWithStructuredOutput('System prompt', 'User prompt', schema, {
      formatName: 'test-format',
    });

    expect(result.success).toBe(false);
    expect(result.data).toBeNull();
    expect(result.error?.message).toBe('No parsed data in response');
    expect(emitStructuredTelemetryEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        status: 'invalid_response',
      })
    );
  });

  it('returns normalized error when parse throws', async () => {
    openaiParseMock.mockRejectedValueOnce('broken');

    const mod = await import('@/api/clients/structuredOutput');
    const result = await mod.callWithStructuredOutput('System prompt', 'User prompt', schema, {
      formatName: 'test-format',
      model: 'model-override',
    });

    expect(result.success).toBe(false);
    expect(result.error).toBeInstanceOf(Error);
    expect(result.error?.message).toBe('broken');
    expect(emitStructuredTelemetryEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        status: 'error',
        model: 'model-override',
      })
    );
  });

  it('resolves the requested workload before executing the structured call', async () => {
    openaiParseMock.mockResolvedValueOnce({
      choices: [{ message: { parsed: { answer: 'optimized' } } }],
      usage: undefined,
    });

    const mod = await import('@/api/clients/structuredOutput');
    const result = await mod.callWithStructuredOutput('System prompt', 'User prompt', schema, {
      formatName: 'speech-optimization',
      workload: 'structured.speechOptimization',
    });

    expect(result.success).toBe(true);
    expect(openaiParseMock).toHaveBeenCalledWith(
      expect.objectContaining({
        model: 'gpt-optimization-test',
      })
    );
  });

  it('emits the executed Gemini target as the telemetry provider', async () => {
    process.env.AI_MODEL_TO_USE = 'GEMINI';
    geminiParseMock.mockResolvedValueOnce({
      choices: [{ message: { parsed: { answer: 'gemini' } } }],
      usage: undefined,
    });

    const mod = await import('@/api/clients/structuredOutput');
    await mod.callWithStructuredOutput('System prompt', 'User prompt', schema, {
      formatName: 'test-format',
    });

    expect(geminiParseMock).toHaveBeenCalledWith(
      expect.objectContaining({
        model: 'gemini-test',
      })
    );
    expect(openaiParseMock).not.toHaveBeenCalled();
    expect(emitStructuredTelemetryEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        provider: 'GEMINI',
        model: 'gemini-test',
      })
    );
  });

  it('keeps a free user on the configured default even with a paid-model preference', async () => {
    mockGetUserEntitlementServerSide.mockResolvedValueOnce({
      paidTier: 'free',
      preferredText: { providerId: 'openrouter', modelId: 'deepseek/deepseek-v4-pro' },
    });
    geminiParseMock.mockResolvedValueOnce({
      choices: [{ message: { parsed: { answer: 'free' } } }],
      usage: undefined,
    });

    const mod = await import('@/api/clients/structuredOutput');
    const result = await mod.callWithStructuredOutput('System prompt', 'User prompt', schema, {
      formatName: 'test-format',
      userId: 'free-user',
      model: 'gpt-5-mini',
    });

    expect(result.success).toBe(true);
    expect(mockGetUserEntitlementServerSide).toHaveBeenCalledTimes(1);
    expect(mockGetUserEntitlementServerSide).toHaveBeenCalledWith('free-user', {
      includeTextPreference: true,
      reconcileTextReceipts: true,
    });
    expect(geminiParseMock).toHaveBeenCalledTimes(1);
    expect(geminiParseMock).toHaveBeenCalledWith(expect.objectContaining({ model: 'gemini-3.5-flash-lite' }));
    expect(mockAssertAiUsageAvailable).toHaveBeenCalledTimes(1);
    expect(mockConsumeAiUsage).toHaveBeenCalledWith('free-user', expect.any(Date));
  });

  it('rethrows a cap error before the provider call and does not count further', async () => {
    mockGetUserEntitlementServerSide.mockResolvedValueOnce({ paidTier: 'free' });
    mockAssertAiUsageAvailable.mockImplementationOnce(() => {
      throw new MockUsageCapReachedError('AI usage cap reached');
    });

    const mod = await import('@/api/clients/structuredOutput');
    await expect(mod.callWithStructuredOutput('System prompt', 'User prompt', schema, {
      formatName: 'test-format',
      userId: 'at-limit-user',
    })).rejects.toBeInstanceOf(MockUsageCapReachedError);
    expect(openaiParseMock).not.toHaveBeenCalled();
    expect(geminiParseMock).not.toHaveBeenCalled();
    expect(mockConsumeAiUsage).not.toHaveBeenCalled();
    expect(mockGetUserEntitlementServerSide).toHaveBeenCalledTimes(1);
  });

  it('uses one request admission across retries while charging each success', async () => {
    const admission = { userId: 'paid-user', resources: ['ai'] as const };
    mockIsUsageAdmitted.mockReturnValue(true);
    geminiParseMock
      .mockResolvedValueOnce({ choices: [{ message: { parsed: { answer: 'first' } } }] })
      .mockResolvedValueOnce({ choices: [{ message: { parsed: { answer: 'second' } } }] });

    const mod = await import('@/api/clients/structuredOutput');
    await mod.callWithStructuredOutput('System prompt', 'First', schema, {
      formatName: 'test-format',
      userId: 'paid-user',
      usageAdmission: admission,
    });
    await mod.callWithStructuredOutput('System prompt', 'Second', schema, {
      formatName: 'test-format',
      userId: 'paid-user',
      usageAdmission: admission,
    });

    expect(mockIsUsageAdmitted).toHaveBeenCalledTimes(2);
    expect(mockAssertAiUsageAvailable).not.toHaveBeenCalled();
    expect(mockConsumeAiUsage).toHaveBeenCalledTimes(2);
  });

  // 2026-12-20: the default's free day was spent; the other providers answered later than a route may wait.
  it.each([
    ['free', 429], ['free', 503], ['tier1', 429], ['tier1', 503],
  ])('for a %s person a default that answers %s is stood in for by its neighbour, and one call is counted', async (paidTier, status) => {
    mockGetUserEntitlementServerSide.mockResolvedValueOnce({ paidTier });
    geminiParseMock
      .mockRejectedValueOnce({ status })
      .mockResolvedValueOnce({ choices: [{ message: { parsed: { answer: 'neighbour' } } }], usage: undefined });

    const mod = await import('@/api/clients/structuredOutput');
    const result = await mod.callWithStructuredOutput('System prompt', 'User prompt', schema, { formatName: 'test-format', userId: 'user-1' });

    expect(result.data).toEqual({ answer: 'neighbour' });
    expect(geminiParseMock.mock.calls.map(([request]) => (request as { model: string }).model)).toEqual(['gemini-3.5-flash-lite', 'gemini-3.1-flash-lite']);
    expect(openRouterParseMock).not.toHaveBeenCalled();
    expect(mockConsumeAiUsage).toHaveBeenCalledTimes(1);
  });

  it('asks a free person no paid model when both free ones refuse, and counts nothing', async () => {
    geminiParseMock.mockRejectedValue({ status: 503 });

    const mod = await import('@/api/clients/structuredOutput');
    const result = await mod.callWithStructuredOutput('System prompt', 'User prompt', schema, { formatName: 'test-format', userId: 'free-user' });

    expect(result.success).toBe(false);
    expect(geminiParseMock).toHaveBeenCalledTimes(2);
    expect(openRouterParseMock).not.toHaveBeenCalled();
    expect(mockConsumeAiUsage).not.toHaveBeenCalled();
  });

  it('crosses providers after a try-next-target failure', async () => {
    mockGetUserEntitlementServerSide.mockResolvedValueOnce({
      paidTier: 'tier1',
      preferredText: { providerId: 'gemini', modelId: 'gemini-3.1-flash-lite' },
    });
    geminiParseMock
      .mockRejectedValueOnce({ status: 429, code: 'insufficient_quota' })
      .mockRejectedValueOnce({ status: 429, code: 'insufficient_quota' });
    openRouterParseMock.mockResolvedValueOnce({
      choices: [{ message: { parsed: { answer: 'openrouter-fallback' } } }],
      usage: undefined,
    });

    const mod = await import('@/api/clients/structuredOutput');
    const result = await mod.callWithStructuredOutput('System prompt', 'User prompt', schema, {
      formatName: 'test-format',
      userId: 'paid-user',
    });

    expect(result.success).toBe(true);
    expect(geminiParseMock).toHaveBeenCalledTimes(2);
    expect(openRouterParseMock).toHaveBeenCalledWith(expect.objectContaining({ model: 'qwen/qwen3.7-plus' }));
    expect(emitStructuredTelemetryEvent).toHaveBeenCalledWith(expect.objectContaining({
      provider: 'OPENROUTER',
      model: 'qwen/qwen3.7-plus',
      status: 'success',
    }));
  });

  it('advances once to the next target after a retryable provider failure', async () => {
    mockGetUserEntitlementServerSide.mockResolvedValueOnce({
      paidTier: 'tier3',
      preferredText: { providerId: 'openrouter', modelId: 'qwen/qwen3.7-plus' },
    });
    openRouterParseMock.mockRejectedValueOnce({ status: 429, code: 'rate_limit_exceeded' });
    geminiParseMock.mockResolvedValueOnce({
      choices: [{ message: { parsed: { answer: 'fallback' } } }],
      usage: undefined,
    });

    const mod = await import('@/api/clients/structuredOutput');
    const result = await mod.callWithStructuredOutput('System prompt', 'User prompt', schema, {
      formatName: 'test-format',
      userId: 'paid-user',
    });

    expect(result).toEqual({
      success: true,
      data: { answer: 'fallback' },
      refusal: null,
      error: null,
    });
    expect(openRouterParseMock).toHaveBeenCalledTimes(1);
    expect(openRouterParseMock).toHaveBeenCalledWith(expect.objectContaining({ model: 'qwen/qwen3.7-plus' }));
    expect(geminiParseMock).toHaveBeenCalledTimes(1);
    expect(geminiParseMock).toHaveBeenCalledWith(expect.objectContaining({ model: 'gemini-3.5-flash-lite' }));
    expect(emitStructuredTelemetryEvent).toHaveBeenCalledWith(expect.objectContaining({
      provider: 'GEMINI',
      model: 'gemini-3.5-flash-lite',
      status: 'success',
    }));
  });

  /**
   * ONE DEADLINE FOR THE WHOLE CHAIN (BUG-20261003-ai-chain-deadline-not-whole-chain). A caller behind
   * the 60 s wall sets its own deadline; the chain — reading the plan, the first model, a fallback, a
   * retry — fits inside it, or refuses before the wall instead of being killed by it.
   */
  describe('one deadline for the whole chain', () => {
    const answer = { choices: [{ message: { parsed: { answer: 'fallback' } } }], usage: undefined };
    let clock = 0;
    let now: jest.SpyInstance;
    beforeEach(() => {
      clock = 0;
      now = jest.spyOn(performance, 'now').mockImplementation(() => clock);
      mockGetUserEntitlementServerSide.mockResolvedValue({
        paidTier: 'tier3',
        preferredText: { providerId: 'openrouter', modelId: 'qwen/qwen3.7-plus' },
      });
    });
    afterEach(() => now.mockRestore());
    const timeoutOf = (request: jest.Mock) => (request.mock.calls[0][1] as { timeout: number }).timeout;

    it('gives the next model only what is left of the deadline', async () => {
      openRouterParseMock.mockImplementationOnce(async () => { clock += 10_000; throw { status: 429, code: 'rate_limit_exceeded' }; });
      geminiParseMock.mockResolvedValueOnce(answer);

      const mod = await import('@/api/clients/structuredOutput');
      const result = await mod.callWithStructuredOutput('System prompt', 'User prompt', schema, {
        formatName: 'test-format',
        userId: 'paid-user',
        requestOptions: { timeout: 45_000, maxRetries: 0 },
      });

      expect(result.success).toBe(true);
      expect(geminiParseMock).toHaveBeenCalledTimes(1);
      expect(Number.isInteger(timeoutOf(geminiParseMock))).toBe(true);
      expect(timeoutOf(geminiParseMock)).toBeLessThanOrEqual(35_000);
      expect(timeoutOf(geminiParseMock)).toBeGreaterThan(30_000);
    });

    it('still asks the next model with a few seconds left, within them', async () => {
      openRouterParseMock.mockImplementationOnce(async () => { clock += 37_000; throw { status: 429, code: 'rate_limit_exceeded' }; });
      geminiParseMock.mockResolvedValueOnce(answer);

      const mod = await import('@/api/clients/structuredOutput');
      const result = await mod.callWithStructuredOutput('System prompt', 'User prompt', schema, {
        formatName: 'test-format',
        userId: 'paid-user',
        requestOptions: { timeout: 45_000, maxRetries: 0 },
      });

      expect(result.success).toBe(true);
      expect(timeoutOf(geminiParseMock)).toBeLessThanOrEqual(8_000);
    });

    it('asks no other model when no real time is left, and says it timed out', async () => {
      openRouterParseMock.mockImplementationOnce(async () => { clock += 44_500; throw { status: 429, code: 'rate_limit_exceeded' }; });
      geminiParseMock.mockResolvedValueOnce(answer);

      const mod = await import('@/api/clients/structuredOutput');
      const result = await mod.callWithStructuredOutput('System prompt', 'User prompt', schema, {
        formatName: 'test-format',
        userId: 'paid-user',
        requestOptions: { timeout: 45_000, maxRetries: 0 },
      });

      expect(result.success).toBe(false);
      expect(openRouterParseMock).toHaveBeenCalledTimes(1);
      expect(geminiParseMock).not.toHaveBeenCalled();
      expect(String(result.error?.message)).toMatch(/timed out/);
    });

    it('sends no request with only half a second of the deadline left', async () => {
      // Preparation ends inside the deadline, but with no real time left for an answer.
      openStructuredTelemetryEvent.mockImplementation(async () => { clock += 44_500; });

      const mod = await import('@/api/clients/structuredOutput');
      const result = await mod.callWithStructuredOutput('System prompt', 'User prompt', schema, {
        formatName: 'test-format',
        userId: 'paid-user',
        requestOptions: { timeout: 45_000, maxRetries: 0 },
      });

      expect(result.success).toBe(false);
      expect(openRouterParseMock).not.toHaveBeenCalled();
      expect(String(result.error?.message)).toMatch(/timed out/);
    });

    it('does not even start reading the plan once the deadline has run out', async () => {
      const mod = await import('@/api/clients/structuredOutput');
      const result = await mod.callWithStructuredOutput('System prompt', 'User prompt', schema, {
        formatName: 'test-format',
        userId: 'paid-user',
        requestOptions: { timeout: 0, maxRetries: 0 },
      });

      expect(result.success).toBe(false);
      expect(mockGetUserEntitlementServerSide).not.toHaveBeenCalled();
      expect(String(result.error?.message)).toMatch(/timed out/);
    });

    it('does not wait for a plan read longer than the deadline', async () => {
      mockGetUserEntitlementServerSide.mockImplementation(() => new Promise(() => undefined));

      const mod = await import('@/api/clients/structuredOutput');
      const result = await mod.callWithStructuredOutput('System prompt', 'User prompt', schema, {
        formatName: 'test-format',
        userId: 'paid-user',
        requestOptions: { timeout: 50, maxRetries: 0 },
      });

      expect(result.success).toBe(false);
      expect(openRouterParseMock).not.toHaveBeenCalled();
      expect(String(result.error?.message)).toMatch(/timed out/);
    });

    it.each([false, true])('responds by the deadline when the telemetry opening stalls (terminal write stalls: %s)', async (stallTerminal) => {
      let finishOpening!: () => void;
      openStructuredTelemetryEvent.mockReturnValueOnce(new Promise<void>((resolve) => {
        finishOpening = resolve;
      }));

      jest.useFakeTimers({ doNotFake: ['performance'] });
      const startedAt = Date.now();
      now.mockImplementation(() => Date.now() - startedAt);
      let finishTerminal: (() => void) | undefined;
      if (stallTerminal) {
        emitStructuredTelemetryEvent.mockReturnValueOnce(new Promise<void>((resolve) => {
          finishTerminal = resolve;
        }));
      }
      const mod = await import('@/api/clients/structuredOutput');
      let settled = false;
      const call = mod.callWithStructuredOutput('System prompt', 'User prompt', schema, {
        formatName: 'test-format',
        userId: 'paid-user',
        requestOptions: { timeout: 45_000, maxRetries: 0 },
      }).finally(() => { settled = true; });

      try {
        await jest.advanceTimersByTimeAsync(0);
        expect(openStructuredTelemetryEvent).toHaveBeenCalledTimes(1);
        await jest.advanceTimersByTimeAsync(44_000);
        expect(emitStructuredTelemetryEvent).toHaveBeenCalledTimes(1);
        expect(settled).toBe(!stallTerminal);
        await jest.advanceTimersByTimeAsync(1_000);
        expect(openRouterParseMock).not.toHaveBeenCalled();
        expect(settled).toBe(true);
        const result = await call;
        expect(result.success).toBe(false);
        expect(result.error?.message).toMatch(/timed out/);
        expect(emitStructuredTelemetryEvent).toHaveBeenCalledTimes(1);
        expect(emitStructuredTelemetryEvent).toHaveBeenCalledWith(expect.objectContaining({
          opening: openStructuredTelemetryEvent.mock.calls[0][0],
          status: 'error',
        }));
      } finally {
        finishOpening();
        finishTerminal?.();
        await call;
        jest.useRealTimers();
      }
    });

    it('returns a bounded pending answer and recovers the ready result after the usage transaction stalls', async () => {
      jest.useFakeTimers({ doNotFake: ['performance'] });
      const startedAt = Date.now();
      now.mockImplementation(() => Date.now() - startedAt);
      const mod = await import('@/api/clients/structuredOutput');
      let finishConsumption!: (record: { value: unknown; completedAtMs: number }) => void;
      const settledRecord = { value: { answer: 'fallback' }, completedAtMs: startedAt + 44_000 };
      const save = jest.fn().mockResolvedValue(undefined);
      const fail = jest.fn().mockResolvedValue(undefined);
      const claim = jest.fn()
        .mockResolvedValueOnce({ state: 'claimed', save, fail })
        .mockResolvedValueOnce({ state: 'ready' });
      const settle = jest.fn()
        .mockReturnValueOnce(new Promise(resolve => { finishConsumption = resolve; }))
        .mockResolvedValueOnce(settledRecord);
      mockAiResultReceipt.mockReturnValue({ claim, settle });
      openRouterParseMock.mockImplementationOnce(() => new Promise(resolve => setTimeout(() => resolve(answer), 44_000)));

      const run = (deadline: number) => recoverableAiResult({
        ownerId: 'paid-user', operationId: 'test-operation-1', fingerprint: 'source', deadline,
      }).run(value => schema.parse(value), settleParsedResult =>
        mod.callWithStructuredOutput('System prompt', 'User prompt', schema, {
          formatName: 'test-format',
          userId: 'paid-user',
          requestOptions: { timeout: 45_000, maxRetries: 0 },
          settleParsedResult,
        }));
      let finished = false;
      const original = run(56_000).catch(error => error).finally(() => { finished = true; });

      try {
        await jest.advanceTimersByTimeAsync(44_000);
        expect(save).toHaveBeenCalledWith(settledRecord.value);
        expect(settle).toHaveBeenCalledTimes(1);
        expect(finished).toBe(false);

        await jest.advanceTimersByTimeAsync(12_000);
        expect(finished).toBe(true);
        expect(await original).toBeInstanceOf(AiResultPendingError);

        await expect(run(57_000)).resolves.toMatchObject({
          success: true, data: settledRecord.value, completedAtMs: settledRecord.completedAtMs,
        });
        expect(openRouterParseMock).toHaveBeenCalledTimes(1);
        expect(save).toHaveBeenCalledTimes(1);
        expect(fail).not.toHaveBeenCalled();
        expect(mockConsumeAiUsage).not.toHaveBeenCalled();
      } finally {
        finishConsumption(settledRecord);
        await original;
        jest.useRealTimers();
      }
    });

    it('cuts an answer whose body is still being read when the deadline runs out, and says it timed out', async () => {
      // The SDK's own timer stops once the headers arrive; only the caller's signal still reaches the body.
      openRouterParseMock.mockImplementationOnce((_params: unknown, options: { signal?: AbortSignal }) => new Promise((_resolve, reject) => {
        options.signal?.addEventListener('abort', () => reject(Object.assign(new Error('This operation was aborted'), { name: 'AbortError' })));
      }));
      jest.useFakeTimers();
      try {
        const mod = await import('@/api/clients/structuredOutput');
        let settled = false;
        const call = mod.callWithStructuredOutput('System prompt', 'User prompt', schema, {
          formatName: 'test-format',
          userId: 'paid-user',
          requestOptions: { timeout: 45_000, maxRetries: 0 },
        }).finally(() => { settled = true; });

        await jest.advanceTimersByTimeAsync(45_000);
        expect(settled).toBe(true);
        const result = await call;
        expect(result.success).toBe(false);
        expect(String(result.error?.message)).toMatch(/timed out/);
      } finally {
        jest.useRealTimers();
      }
    });

    it('counts reading the plan inside the deadline', async () => {
      mockGetUserEntitlementServerSide.mockImplementation(async () => {
        clock += 30_000;
        return { paidTier: 'tier3', preferredText: { providerId: 'openrouter', modelId: 'qwen/qwen3.7-plus' } };
      });
      openRouterParseMock.mockResolvedValueOnce(answer);

      const mod = await import('@/api/clients/structuredOutput');
      await mod.callWithStructuredOutput('System prompt', 'User prompt', schema, {
        formatName: 'test-format',
        userId: 'paid-user',
        requestOptions: { timeout: 45_000, maxRetries: 0 },
      });

      expect(timeoutOf(openRouterParseMock)).toBeLessThanOrEqual(15_000);
      expect(timeoutOf(openRouterParseMock)).toBeGreaterThan(10_000);
    });
  });

  describe('a passing provider hiccup (BUG-20260905-ai-chain-never-retries-same-model)', () => {
    const hiccup = { status: 503, message: 'Service Unavailable' };
    const answer = { choices: [{ message: { parsed: { answer: 'second try' } } }], usage: undefined };

    it('retries the last model of the chain once for a caller that took retries over from the SDK', async () => {
      geminiParseMock.mockRejectedValueOnce(hiccup).mockRejectedValueOnce(hiccup).mockResolvedValueOnce(answer);

      const mod = await import('@/api/clients/structuredOutput');
      const result = await mod.callWithStructuredOutput('System prompt', 'User prompt', schema, {
        formatName: 'test-format',
        userId: 'free-user',
        requestOptions: { timeout: 45_000, maxRetries: 0 },
      });

      expect(result).toEqual({ success: true, data: { answer: 'second try' }, refusal: null, error: null });
      expect(geminiParseMock).toHaveBeenCalledTimes(3);
      expect(geminiParseMock).toHaveBeenNthCalledWith(3, expect.objectContaining({ model: 'gemini-3.1-flash-lite' }), expect.anything());
      // The retry lives inside the caller's own deadline, never on top of it.
      const retryOptions = geminiParseMock.mock.calls[2][1] as { timeout: number; maxRetries: number };
      expect(retryOptions.maxRetries).toBe(0);
      // The SDK refuses a fractional timeout and the retry would never leave.
      expect(Number.isInteger(retryOptions.timeout)).toBe(true);
      expect(retryOptions.timeout).toBeLessThan(45_000);
      expect(retryOptions.timeout).toBeGreaterThan(40_000);
    });

    it('adds no retry of its own where the SDK already retried', async () => {
      geminiParseMock.mockRejectedValueOnce(hiccup).mockRejectedValueOnce(hiccup).mockResolvedValueOnce(answer);

      const mod = await import('@/api/clients/structuredOutput');
      const result = await mod.callWithStructuredOutput('System prompt', 'User prompt', schema, {
        formatName: 'test-format',
        userId: 'free-user',
      });

      expect(result.success).toBe(false);
      expect(geminiParseMock).toHaveBeenCalledTimes(2);
    });

    it('checks the deadline again after the pause, not only before it', async () => {
      geminiParseMock.mockRejectedValueOnce(hiccup).mockRejectedValueOnce(hiccup).mockResolvedValueOnce(answer);
      let clock = 0;
      const now = jest.spyOn(performance, 'now').mockImplementation(() => clock);
      const realSetTimeout = global.setTimeout;
      const pause = jest.spyOn(global, 'setTimeout').mockImplementation(((callback: () => void, ms?: number) => {
        if (ms === 500) clock += 2_000; // the pause itself ran late
        return realSetTimeout(callback, 0);
      }) as typeof setTimeout);

      const mod = await import('@/api/clients/structuredOutput');
      const result = await mod.callWithStructuredOutput('System prompt', 'User prompt', schema, {
        formatName: 'test-format',
        userId: 'free-user',
        requestOptions: { timeout: 11_000, maxRetries: 0 },
      });

      now.mockRestore();
      pause.mockRestore();
      expect(result.success).toBe(false);
      expect(geminiParseMock).toHaveBeenCalledTimes(2);
    });

    it('does not retry when too little of the caller\'s deadline is left', async () => {
      geminiParseMock.mockRejectedValueOnce(hiccup).mockRejectedValueOnce(hiccup).mockResolvedValueOnce(answer);

      const mod = await import('@/api/clients/structuredOutput');
      const result = await mod.callWithStructuredOutput('System prompt', 'User prompt', schema, {
        formatName: 'test-format',
        userId: 'free-user',
        requestOptions: { timeout: 5_000, maxRetries: 0 },
      });

      expect(result.success).toBe(false);
      expect(geminiParseMock).toHaveBeenCalledTimes(2);
    });
  });

  it('does not send another note cut after a successful response stalls in its body', async () => {
    const cutAnswer = { choices: [{ message: { parsed: {
      keyPassage: '', sections: [{ heading: 'a', claims: [{ text: 'x', scripture: '' }] }],
    } } }] };
    geminiParseMock.mockImplementationOnce((_params: unknown, options: { signal: AbortSignal }) => Object.assign(
      new Promise((_resolve, reject) => {
        options.signal.addEventListener('abort', () => reject(new Error('Body read aborted')));
      }),
      { asResponse: async () => ({ status: 200 }) },
    )).mockResolvedValueOnce(cutAnswer);
    jest.useFakeTimers();
    try {
      const { cutStudyNoteIntoScratch } = await import('@/api/clients/studyNoteCut.structured');
      const cut = cutStudyNoteIntoScratch({ content: 'A saved note to cut', userId: 'free-user', budgetMs: 50_000 });
      await jest.advanceTimersByTimeAsync(31_000);
      const result = await cut;
      expect(geminiParseMock).toHaveBeenCalledTimes(1);
      expect(result).toMatchObject({ success: false, timedOut: true });
      expect(mockConsumeAiUsage).not.toHaveBeenCalled();
    } finally {
      jest.useRealTimers();
    }
  });

  it('does not switch models after a successful response breaks while being read', async () => {
    mockGetUserEntitlementServerSide.mockResolvedValue({
      paidTier: 'tier3',
      preferredText: { providerId: 'openrouter', modelId: 'qwen/qwen3.7-plus' },
    });
    openRouterParseMock.mockImplementationOnce(() => Object.assign(
      Promise.reject(Object.assign(new Error('socket hang up'), { code: 'ECONNRESET' })),
      { asResponse: async () => ({ status: 200 }) },
    )).mockResolvedValueOnce({ choices: [{ message: { parsed: { answer: 'fallback' } } }] });

    const { callWithStructuredOutput } = await import('@/api/clients/structuredOutput');
    const result = await callWithStructuredOutput('System prompt', 'User prompt', schema, {
      formatName: 'test-format',
      userId: 'paid-user',
    });

    expect(openRouterParseMock).toHaveBeenCalledTimes(1);
    expect(result).toMatchObject({ success: false, error: { message: 'socket hang up' } });
    expect(mockConsumeAiUsage).not.toHaveBeenCalled();
  });

  it('stops after one attempt on a terminal provider failure', async () => {
    mockGetUserEntitlementServerSide.mockResolvedValueOnce({ paidTier: 'tier3' });
    geminiParseMock.mockRejectedValueOnce({ status: 400, code: 'invalid_request_error' });

    const mod = await import('@/api/clients/structuredOutput');
    const result = await mod.callWithStructuredOutput('System prompt', 'User prompt', schema, {
      formatName: 'test-format',
      userId: 'paid-user',
    });

    expect(result.success).toBe(false);
    expect(result.error).toBeInstanceOf(Error);
    expect(geminiParseMock).toHaveBeenCalledTimes(1);
    expect(openRouterParseMock).not.toHaveBeenCalled();
    expect(mockConsumeAiUsage).not.toHaveBeenCalled();
  });

  it('converts an entitlement-read failure at the public result boundary', async () => {
    mockGetUserEntitlementServerSide.mockRejectedValueOnce(new Error('entitlement unavailable'));

    const mod = await import('@/api/clients/structuredOutput');
    const result = await mod.callWithStructuredOutput('System prompt', 'User prompt', schema, {
      formatName: 'test-format',
      userId: 'user-1',
    });

    expect(result).toEqual({
      success: false,
      data: null,
      refusal: null,
      error: new Error('entitlement unavailable'),
    });
    expect(openaiParseMock).not.toHaveBeenCalled();
    expect(geminiParseMock).not.toHaveBeenCalled();
  });

  it('exposes current model/provider helpers', async () => {
    const mod = await import('@/api/clients/structuredOutput');
    expect(mod.getCurrentAIModel()).toBe('gpt-test');
    expect(mod.getCurrentAIProvider()).toBe('OPENAI');

    process.env.AI_MODEL_TO_USE = 'GEMINI';
    expect(mod.getCurrentAIModel()).toBe('gemini-test');
    expect(mod.getCurrentAIProvider()).toBe('GEMINI');
  });
});
