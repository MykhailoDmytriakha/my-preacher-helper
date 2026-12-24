jest.mock('@/config/firebaseAdminConfig', () => ({
  adminDb: { collection: jest.fn() },
}));

import { getFunctionDefault } from '@/api/clients/ai/functionCatalog';
import { adminDb } from '@/config/firebaseAdminConfig';
import { getAiModelDefaults, getAiModelDefaultsState } from '@/services/aiModelDefaults.server';

const mockGet = jest.fn();
const mockDoc = jest.fn(() => ({ get: mockGet }));
const mockCollection = adminDb.collection as jest.Mock;

describe('aiModelDefaults.server', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockCollection.mockReturnValue({ doc: mockDoc });
  });

  it('falls back independently to corrected catalog defaults when the document is absent', async () => {
    mockGet.mockResolvedValue({ exists: false, data: jest.fn() });

    await expect(getAiModelDefaults()).resolves.toEqual({
      transcription: expect.objectContaining({
        providerId: getFunctionDefault('transcription').providerId,
        modelId: getFunctionDefault('transcription').modelId,
      }),
      text: expect.objectContaining({
        providerId: getFunctionDefault('text').providerId,
        modelId: getFunctionDefault('text').modelId,
      }),
      tts: expect.objectContaining({
        providerId: getFunctionDefault('tts').providerId,
        modelId: getFunctionDefault('tts').modelId,
      }),
    });
    expect(mockCollection).toHaveBeenCalledWith('config');
    expect(mockDoc).toHaveBeenCalledWith('aiModelDefaults');
  });

  it('reads a default saved under the old name of a renamed model as that model', async () => {
    mockGet.mockResolvedValue({
      exists: true,
      data: () => ({ text: { providerId: 'gemini', modelId: 'gemini-3.1-flash-lite-preview' } }),
    });

    const renamed = { providerId: 'gemini', modelId: 'gemini-3.1-flash-lite' };
    await expect(getAiModelDefaultsState()).resolves.toMatchObject({ stored: { text: renamed }, effective: { text: renamed } });
  });

  it('returns valid stored defaults and falls back for missing or invalid functions', async () => {
    mockGet.mockResolvedValue({
      exists: true,
      data: () => ({
        text: { providerId: 'openrouter', modelId: 'deepseek/deepseek-v4-pro' },
        transcription: { providerId: 'openai', modelId: 'not-in-catalog' },
      }),
    });

    await expect(getAiModelDefaultsState()).resolves.toEqual({
      stored: {
        text: { providerId: 'openrouter', modelId: 'deepseek/deepseek-v4-pro' },
      },
      effective: {
        transcription: expect.objectContaining({
          providerId: getFunctionDefault('transcription').providerId,
          modelId: getFunctionDefault('transcription').modelId,
        }),
        text: { providerId: 'openrouter', modelId: 'deepseek/deepseek-v4-pro' },
        tts: expect.objectContaining({
          providerId: getFunctionDefault('tts').providerId,
          modelId: getFunctionDefault('tts').modelId,
        }),
      },
    });
  });
});
