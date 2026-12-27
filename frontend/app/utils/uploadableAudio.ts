import { getExtensionFromMimeType } from '@/utils/audioFileUtils';
import { answerWithin } from '@/utils/deviceStorage';

/**
 * A RECORDING OF ANY LENGTH THE APP ALLOWS MUST FIT INTO ONE REQUEST (the owner, 2026-12-26: 3:27 from an iPad weighed
 * 4.8 MB and was refused on every attempt). The host refuses a request over 4.5 MB before our route sees it. Recorders are
 * asked for a speech bitrate (`SPEECH_BITS_PER_SECOND`), but a browser may ignore it, and recordings made before that wait
 * on devices: a heavy one is packed again as mono MP3 for speech right before it is sent. The stored recording is not touched.
 */
export const SPEECH_BITS_PER_SECOND = 64_000;
const SAFE_BYTES = 4_000_000;
const SPEECH_RATE = 16_000;
const MP3_KBPS = 48;
const SAMPLES_PER_FRAME = 1152;
/** About six seconds of speech between two breaths of the page. */
const FRAMES_AT_ONCE = 80;

/** Five minutes of speech take a few seconds; a browser that never answers must not hold the line. */
const PACK_WITHIN_MS = 60_000;

/** What the host itself would answer; the screen says it in words (`transcriptionFailureWords`). */
class RecordingTooLargeError extends Error {
  readonly status = 413;
  readonly kind = 'too_large';
  constructor(readonly cause: unknown) { super('The recording does not fit into one request'); }
}

async function decode(blob: Blob): Promise<AudioBuffer> {
  const bytes = await blob.arrayBuffer();
  // Decoding brings the sound to the rate of its context, so nothing has to be resampled by hand.
  return new OfflineAudioContext(1, 1, SPEECH_RATE).decodeAudioData(bytes);
}

function toMono(audio: AudioBuffer): Int16Array {
  const channels = Array.from({ length: audio.numberOfChannels }, (_, index) => audio.getChannelData(index));
  const mono = new Int16Array(audio.length);
  for (let i = 0; i < mono.length; i += 1) {
    let sum = 0;
    for (const channel of channels) sum += channel[i];
    mono[i] = Math.round(Math.max(-1, Math.min(1, sum / channels.length)) * 32_767);
  }
  return mono;
}

async function pack(blob: Blob): Promise<Blob> {
  const audio = await decode(blob);
  const { Mp3Encoder } = await import('@breezystack/lamejs');
  const encoder = new Mp3Encoder(1, audio.sampleRate, MP3_KBPS);
  const samples = toMono(audio);
  const parts: BlobPart[] = [];
  const step = SAMPLES_PER_FRAME * FRAMES_AT_ONCE;
  for (let from = 0; from < samples.length; from += step) {
    parts.push(new Uint8Array(encoder.encodeBuffer(samples.subarray(from, from + step))));
    await new Promise(resolve => setTimeout(resolve, 0));
  }
  parts.push(new Uint8Array(encoder.flush()));
  return new Blob(parts, { type: 'audio/mpeg' });
}

const packed = new WeakMap<Blob, Promise<Blob>>();

/** The recording as it can be sent: itself, or its lighter copy. Every upload of a voice goes through here. */
export function uploadableAudio(blob: Blob): Promise<Blob> {
  if (blob.size <= SAFE_BYTES) return Promise.resolve(blob);
  let ready = packed.get(blob);
  if (!ready) {
    ready = answerWithin(pack(blob), PACK_WITHIN_MS).then(answer => {
      if (!answer.answered) throw new Error('Packing did not end');
      const lighter = answer.value;
      if (!lighter.size || lighter.size > SAFE_BYTES) throw new Error(`Packed to ${lighter.size} bytes`);
      return lighter;
    }).catch(cause => {
      packed.delete(blob); // The next attempt tries anew.
      throw new RecordingTooLargeError(cause);
    });
    packed.set(blob, ready);
  }
  return ready;
}

/** Under the name of what it is: the recognition service goes by the extension. */
export function appendRecording(formData: FormData, recording: Blob): void {
  formData.append('audio', recording, `recording.${getExtensionFromMimeType(recording.type || 'audio/webm')}`);
}
