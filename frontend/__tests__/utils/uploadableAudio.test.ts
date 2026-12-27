import { transcriptionFailureWords, transcribeAudioWithRetry } from '@/utils/transcriptionRetryClient';
import { appendRecording, uploadableAudio } from '@/utils/uploadableAudio';

const encoded: number[] = [];
let mockFrameBytes = 100;
jest.mock('@breezystack/lamejs', () => ({
  Mp3Encoder: class {
    constructor(readonly channels: number, readonly rate: number) {}
    encodeBuffer(samples: Int16Array) { encoded.push(...[samples[0], samples.length]); return new Uint8Array(mockFrameBytes); }
    flush() { return new Uint8Array(1); }
  },
}));

const heavy = () => {
  const blob = new Blob(['voice'], { type: 'audio/webm' });
  Object.defineProperty(blob, 'size', { value: 4_816_414 });
  Object.defineProperty(blob, 'arrayBuffer', { value: async () => new ArrayBuffer(8) });
  return blob;
};
const decodeAudioData = jest.fn();
beforeEach(() => {
  encoded.length = 0; mockFrameBytes = 100;
  const channel = (value: number) => new Float32Array(400_000).fill(value);
  decodeAudioData.mockReset().mockResolvedValue({ numberOfChannels: 2, length: 400_000, sampleRate: 16_000,
    getChannelData: (index: number) => channel(index ? 1 : 0) });
  Object.assign(globalThis, { OfflineAudioContext: class { decodeAudioData = decodeAudioData; } });
});

it('sends a light recording as it is', async () => {
  const blob = new Blob(['short'], { type: 'audio/webm' });
  expect(await uploadableAudio(blob)).toBe(blob);
  expect(decodeAudioData).not.toHaveBeenCalled();
});

it('packs a heavy one once, whole and in mono, and names it for what it is', async () => {
  const blob = heavy();
  const [first, second] = await Promise.all([uploadableAudio(blob), uploadableAudio(blob)]);
  expect(second).toBe(first);
  expect(first.type).toBe('audio/mpeg');
  expect(decodeAudioData).toHaveBeenCalledTimes(1);
  expect(encoded.filter((_, index) => index % 2).reduce((sum, length) => sum + length, 0)).toBe(400_000);
  expect(encoded[0]).toBe(16_384); // Both channels heard, half of each.
  const form = new FormData();
  appendRecording(form, first);
  expect((form.get('audio') as File).name).toBe('recording.mp3');
});

it('says plainly that the recording is too large when it cannot be packed, sends nothing, and tries anew next time', async () => {
  const blob = heavy();
  decodeAudioData.mockRejectedValueOnce(new Error('EncodingError'));
  const fetchImpl = jest.fn();
  const failure = await transcribeAudioWithRetry(blob, { endpoint: '/api/thoughts/transcribe', fetchImpl }).catch((error: unknown) => error);
  expect(transcriptionFailureWords(failure)).toEqual({ key: 'audio.transcribeError.too_large' });
  expect(fetchImpl).not.toHaveBeenCalled();
  expect((await uploadableAudio(blob)).type).toBe('audio/mpeg');
});

it('does not send a packed recording that is still too heavy', async () => {
  mockFrameBytes = 3_000_000;
  await expect(uploadableAudio(heavy())).rejects.toMatchObject({ status: 413, kind: 'too_large' });
});

it('names the refusal of the host itself', () => {
  expect(transcriptionFailureWords(Object.assign(new Error('HTTP 413'), { status: 413 }), 'errors.audioProcessing')).toEqual({ key: 'audio.transcribeError.too_large' });
});
