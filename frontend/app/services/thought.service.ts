
import { Thought } from '@/models/models';
import { logFailureOnce } from '@/utils/actionFailureMessage';
import { withStatus } from '@/utils/aiTimeFailure';
import { apiClient } from '@/utils/apiClient';
import { isConnectionFailure } from '@/utils/connectionFailure';
import { getTranscriptionAuthorizationHeaders } from '@/utils/transcriptionRetryClient';

const AUDIO_RETRY_DELAY_MS = process.env.NODE_ENV === 'test' ? 0 : 1200;

type AudioThoughtErrorResponse = {
  error?: string;
  originalText?: string;
  retryable?: boolean;
  phase?: string;
  /** What kind of failure it was, for the screen to say in its own words. */
  kind?: string;
};

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

function buildTranscriptionFailureMessage(params: {
  errorText: string;
  originalText?: string | null;
  retryCount: number;
  maxRetries: number;
}) {
  const { errorText, originalText, retryCount, maxRetries } = params;
  const baseMessage = `Transcription failed (attempt ${retryCount + 1}/${maxRetries + 1}): ${errorText}`;

  return originalText
    ? `${baseMessage}. Recognized text: "${originalText}"`
    : baseMessage;
}

function audioThoughtForm(audioBlob: Blob, sermonId: string, outlinePointId?: string, subPointId?: string,
  recording?: { id: string; sectionId?: string }): FormData {
  const formData = new FormData();
  formData.append("audio", audioBlob, "recording.webm");
  formData.append("sermonId", sermonId);
  if (recording) {
    formData.append('recordingId', recording.id);
    if (recording.sectionId) formData.append('sectionId', recording.sectionId);
  }
  if (outlinePointId) {
    formData.append("outlinePointId", outlinePointId);
  }
  if (subPointId) {
    formData.append("subPointId", subPointId);
  }

  return formData;
}

export const createAudioThought = async (
  audioBlob: Blob,
  sermonId: string,
  retryCount: number = 0,
  maxRetries: number = 3,
  outlinePointId?: string,
  subPointId?: string,
  recording?: { id: string; sectionId?: string }
): Promise<Thought> => {
  // maxRetries means retries after the first attempt, so attempt indexes are 0..maxRetries.
  if (retryCount > maxRetries) {
    throw new Error(`Transcription failed after all retries: Maximum retry attempts exceeded`);
  }

  try {
    console.log(`transcribeAudio: Starting transcription process. Attempt ${retryCount + 1}/${maxRetries + 1}`);

    const formData = audioThoughtForm(audioBlob, sermonId, outlinePointId, subPointId, recording);

    console.log(
      `transcribeAudio: Sending audio blob and sermon id ${sermonId} to /api/thoughts.`
    );

    const headers = await getTranscriptionAuthorizationHeaders();

    const response = await apiClient('/api/thoughts', {
      method: "POST",
      body: formData,
      category: 'audio',
      headers,
    });

    console.log("transcribeAudio: Received response:", response);
    
    if (!response.ok) {
      console.warn(
        "transcribeAudio: Transcription failed with status",
        response.status
      );
      
      let errorText = `HTTP ${response.status}`;
      let originalText = null;
      let retryable = false;
      let phase: string | undefined;
      let kind: string | undefined;
      try {
        const errorResponse = await response.json() as AudioThoughtErrorResponse;
        errorText = errorResponse.error || errorText;
        originalText = errorResponse.originalText || null;
        retryable = Boolean(errorResponse.retryable);
        phase = errorResponse.phase;
        kind = errorResponse.kind;
      } catch {
        // If we can't parse JSON, use the status text
        errorText = response.statusText || errorText;
      }
      console.warn("transcribeAudio: Error response:", errorText);
      
      if (retryable && phase === 'transcribe_audio' && retryCount < maxRetries) {
        console.warn(
          `transcribeAudio: Retrying retryable transcription failure. Next attempt ${retryCount + 2}/${maxRetries + 1}`
        );
        await wait(AUDIO_RETRY_DELAY_MS * (retryCount + 1));
        return createAudioThought(
          audioBlob,
          sermonId,
          retryCount + 1,
          maxRetries,
          outlinePointId,
          subPointId,
          recording
        );
      }
      
      const exhaustedRetryableFailure = retryable && retryCount >= maxRetries;
      const failureMessage = exhaustedRetryableFailure
        ? `Transcription failed after all retries: ${errorText}${originalText ? `. Recognized text: "${originalText}"` : ''}`
        : buildTranscriptionFailureMessage({ errorText, originalText, retryCount, maxRetries });

      throw Object.assign(withStatus(new Error(failureMessage), response.status), kind ? { kind } : {});
    }

    // Success - clear stored audio if available
    if (typeof window !== 'undefined') {
      const maybeWindow = window as Window & { clearAudioRecorderStorage?: () => void };
      maybeWindow.clearAudioRecorderStorage?.();
    }

    // Return the accepted thought, including a prior result for the same recording.
    const thought = await response.json();
    console.log("transcribeAudio: Transcription succeeded. Thought:", thought);
    // Success is announced by the screen, in its language: this one was a second toast, always in Russian.
    return thought;
  } catch (error) {
    // Once per error: each retry level rethrows the same one, and the screen's catch logs through the same door.
    logFailureOnce(error, "createAudioThought: Error creating thought");
    throw error;
  }
};

// New function for retrying transcription
export const retryAudioTranscription = async (
  audioBlob: Blob,
  sermonId: string,
  retryCount: number,
  maxRetries: number = 3
): Promise<Thought> => {
  return createAudioThought(audioBlob, sermonId, retryCount, maxRetries);
};

type ThoughtTranscriptionResult = {
  polishedText: string;
  originalText: string;
  warning?: string;
};

export const transcribeThoughtAudio = async (audioBlob: Blob): Promise<ThoughtTranscriptionResult> => {
  try {
    const formData = new FormData();
    formData.append("audio", audioBlob, "recording.webm");
    const headers = await getTranscriptionAuthorizationHeaders();

    const response = await apiClient('/api/thoughts/transcribe', {
      method: "POST",
      body: formData,
      category: 'audio',
      headers,
    });

    let data: { success?: boolean; polishedText?: string; originalText?: string; warning?: string; error?: string; kind?: string } | null = null;
    try {
      data = await response.json();
    } catch (error) {
      // An answer cut off on its way is the network's failure, not an empty answer: it is worth trying again.
      if (isConnectionFailure(error)) throw error;
      data = null;
    }

    if (!response.ok || !data?.success) {
      const errorMessage = data?.error || response.statusText || `HTTP ${response.status}`;
      throw Object.assign(withStatus(new Error(errorMessage), response.status), data?.kind ? { kind: data.kind } : {});
    }

    return {
      polishedText: data.polishedText ?? data.originalText ?? '',
      originalText: data.originalText ?? data.polishedText ?? '',
      warning: data.warning,
    };
  } catch (error) {
    logFailureOnce(error, "transcribeThoughtAudio: Error transcribing audio");
    throw error;
  }
};
