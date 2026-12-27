import * as studiesTranscribeRoute from 'app/api/studies/transcribe/route';

import { createTranscription } from '@clients/openAI.client';
import { polishTranscription } from '@clients/polishTranscription.structured';
import { validateAudioDuration } from '@/utils/server/audioServerUtils';

const mockVerifyIdToken = jest.fn();
const mockGetUserEntitlementServerSide = jest.fn();
const mockCreateUsageAdmission = jest.fn();
const mockConsumeTranscriptionSeconds = jest.fn();

const RETRYABLE_ERROR_MESSAGE = 'Temporary transcription connection issue. The recording looked valid, but the transcription service connection failed. Please try again.';

jest.mock('@clients/openAI.client', () => ({
  createTranscription: jest.fn(),
}));

jest.mock('@clients/polishTranscription.structured', () => ({
  polishTranscription: jest.fn(),
}));

jest.mock('@/utils/server/audioServerUtils', () => ({
  validateAudioDuration: jest.fn(),
}));

jest.mock('@/config/firebaseAdminConfig', () => ({
  adminAuth: { verifyIdToken: mockVerifyIdToken },
}));

jest.mock('@/services/userEntitlement.server', () => ({
  getUserEntitlementServerSide: mockGetUserEntitlementServerSide,
}));

jest.mock('@/services/usageLimits.server', () => ({
  createUsageAdmission: mockCreateUsageAdmission,
  consumeTranscriptionSeconds: mockConsumeTranscriptionSeconds,
}));

jest.mock('next/server', () => ({
  NextResponse: {
    json: jest.fn().mockImplementation((data, options = {}) => ({
      status: options.status || 200,
      json: async () => data,
    })),
  },
}));

describe('Studies transcribe route', () => {
  const buildRequest = (
    audio: unknown,
    authorization: string | null = 'Bearer valid-token'
  ): Request => ({
    formData: async () => ({
      get: (key: string) => (key === 'audio' ? audio : null),
    }),
    headers: new Headers(authorization ? { authorization } : undefined),
  } as unknown as Request);

  beforeEach(() => {
    jest.clearAllMocks();
    (validateAudioDuration as jest.Mock).mockResolvedValue({
      valid: true,
      duration: 2,
      maxAllowed: 97,
    });
    mockVerifyIdToken.mockResolvedValue({ uid: 'study-user-1' });
    mockGetUserEntitlementServerSide.mockResolvedValue({ paidTier: 'free' });
    mockCreateUsageAdmission.mockReturnValue({
      userId: 'study-user-1',
      resources: ['transcription', 'ai'],
    });
    mockConsumeTranscriptionSeconds.mockResolvedValue(undefined);
  });

  it('returns 401 without a bearer token and never reaches a provider', async () => {
    const response = await studiesTranscribeRoute.POST(
      buildRequest(new Blob(['audio'], { type: 'audio/webm' }), null)
    );

    expect(response.status).toBe(401);
    expect(createTranscription).not.toHaveBeenCalled();
    expect(polishTranscription).not.toHaveBeenCalled();
    expect(mockCreateUsageAdmission).not.toHaveBeenCalled();
  });

  it('returns polished study transcription when transcription and polish succeed', async () => {
    (createTranscription as jest.Mock).mockResolvedValue('Raw study note');
    (polishTranscription as jest.Mock).mockResolvedValue({
      success: true,
      polishedText: 'Polished study note',
      originalText: 'Raw study note',
      error: null,
    });

    const response = await studiesTranscribeRoute.POST(buildRequest(new Blob(['audio'], { type: 'audio/webm' })));
    const data = await response.json();

    expect(response.status).toBe(200);
    expect(data.success).toBe(true);
    expect(data.polishedText).toBe('Polished study note');
    expect(data.originalText).toBe('Raw study note');
    expect(createTranscription).toHaveBeenCalledWith(expect.any(Blob), 'study-user-1');
    expect(mockCreateUsageAdmission).toHaveBeenCalledWith(
      'study-user-1',
      { paidTier: 'free' },
      ['transcription', 'ai'],
      expect.any(Date)
    );
    expect(mockConsumeTranscriptionSeconds).toHaveBeenCalledWith(
      'study-user-1',
      2,
      expect.any(Date)
    );
    expect(polishTranscription).toHaveBeenCalledWith(
      'Raw study note',
      'study-user-1',
      expect.objectContaining({ userId: 'study-user-1' })
    );
  });

  it('says what is wrong with a recording that cannot be taken, as the route of a thought does', async () => {
    const answer = async (audio: unknown) => (await studiesTranscribeRoute.POST(buildRequest(audio))).json();
    expect(await answer(null)).toMatchObject({ success: false, kind: 'invalid_audio' });
    expect(await answer(new Blob([]))).toMatchObject({ success: false, kind: 'invalid_audio' });
    (validateAudioDuration as jest.Mock).mockResolvedValue({ valid: false, duration: 900, maxAllowed: 97, error: 'Too long' });
    expect(await answer(new Blob(['audio']))).toMatchObject({ success: false, kind: 'too_long' });
    expect(createTranscription).not.toHaveBeenCalled();
  });

  it('returns retryable 503 when transient transcription errors persist', async () => {
    (createTranscription as jest.Mock).mockRejectedValue(new Error('Connection error. read ECONNRESET'));

    const response = await studiesTranscribeRoute.POST(buildRequest(new Blob(['audio'], { type: 'audio/webm' })));
    const data = await response.json();

    expect(response.status).toBe(503);
    expect(data).toEqual({
      success: false,
      error: RETRYABLE_ERROR_MESSAGE,
      retryable: true,
      phase: 'transcribe_audio',
      kind: 'network',
    });
    // One attempt per invocation now — the CLIENT retries with fresh requests
    // (each with its own 60s Vercel budget), so the server no longer loops.
    expect(createTranscription).toHaveBeenCalledTimes(1);
  });
});
