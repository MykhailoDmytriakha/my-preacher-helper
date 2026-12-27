import { useRef } from 'react';

import { useRecordingLine } from '@/hooks/useRecordingLine';
import { useTextDictation } from '@/hooks/useTextDictation';

import type { FailureWords } from '@/utils/actionFailureMessage';
import type { RecordingDraftContext } from '@/utils/recordingDraftStore';

interface DictationQueueOptions {
  context: RecordingDraftContext;
  contextId: string;
  transcribe: (blob: Blob) => Promise<{ polishedText?: string; originalText?: string }>;
  /**
   * Resolves once the text is durably kept: the audio is let go right after it.
   * `recordedAt` comes only with a recording sent again: its place is below those spoken after it.
   */
  onText: (text: string, sourceId: string, recordedAt?: number) => Promise<void>;
  onFailed: (words: FailureWords) => void;
  fallbackErrorKey: string;
  paused: boolean;
}

/** The line (`useRecordingLine`) of takes whose words this screen writes itself: every take becomes one text. */
export function useDictationQueue(options: DictationQueueOptions) {
  const { context, contextId, paused, onFailed, fallbackErrorKey } = options;
  const callbacks = useRef(options); callbacks.current = options;
  const line = useRef<ReturnType<typeof useRecordingLine> | null>(null);
  const voice = useTextDictation({
    recordingContext: { context, contextId },
    transcribe: options.transcribe,
    fallbackErrorKey,
    acceptAfterText: true,
    onText: async (text, sourceId) => {
      if (!sourceId) throw new Error('The recording identity is required');
      await callbacks.current.onText(text, sourceId, line.current?.spokenAt(sourceId));
      line.current?.settle(sourceId);
    },
    onEmpty: () => undefined,
  });
  const { recordingKey, transcriptionBlocked } = voice;
  const { enqueue, ...rest } = line.current = useRecordingLine({
    scope: recordingKey, context, contextId, attempt: voice.attempt, busy: voice.isProcessing,
    blocked: transcriptionBlocked, paused, onFailed, fallbackErrorKey,
  });
  return { ...rest, recordingKey, transcriptionBlocked, enqueue: (blob: Blob) => enqueue(blob, { context, contextId }) };
}
