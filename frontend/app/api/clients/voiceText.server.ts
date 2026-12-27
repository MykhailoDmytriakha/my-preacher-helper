import { NextResponse } from 'next/server';

import { getRequiredAuthenticatedUid } from '@/api/auth/requireAuthenticatedUid.server';
import { usageCapResponse } from '@/api/errors/usageCapResponse';
import { StoreUnavailableError, storeUnavailableResponse, withStore } from '@/services/storeAvailability.server';
import { isUsageCapReachedError } from '@/services/usageLimits';
import { validateAudioDuration } from '@/utils/server/audioServerUtils';
import { transcriptionResponseInit } from '@/utils/transcriptionResponse';

import { createApiPerformanceTracker } from './apiPerformanceTelemetry';
import { polishTranscription } from './polishTranscription.structured';
import {
  createTranscriptionWithRetry,
  mapTranscriptionError,
  type TranscriptionErrorResponse,
} from './transcriptionRetry';

/** Which route answers: its address and operation in the telemetry, its name in the logs. */
interface VoiceTextRoute {
  route: string;
  operation: string;
  name: string;
}

/**
 * A RECORDING BECOMES TEXT, the one way for every route that only gives words back (a thought's field, a note, a prayer):
 * who asks, is the audio whole and short enough, the words recognized and counted, then smoothed; words that could not be
 * smoothed come back as they were heard. The route that also makes a thought of them is `/api/thoughts`.
 *
 * Request: FormData with an 'audio' file.
 * Response: { success, polishedText?, originalText?, warning?, error?, kind?, retryable?, phase? }
 */
export async function answerVoiceText(request: Request, { route, operation, name }: VoiceTextRoute) {
  console.log(`${name}: Received POST request.`);
  const tracker = createApiPerformanceTracker({
    route,
    method: "POST",
    operation,
  });

  const errorResponse = (
    errorMessage: string,
    status: number,
    extra?: Pick<TranscriptionErrorResponse, 'retryable' | 'phase' | 'kind'>
  ) => {
    tracker.emit({
      status: "error",
      httpStatus: status,
      errorMessage,
    });
    return NextResponse.json(
      { success: false, error: errorMessage, ...extra },
      transcriptionResponseInit(status, extra?.retryable)
    );
  };

  try {
    const uid = await getRequiredAuthenticatedUid(request);
    if (!uid) return errorResponse('Unauthorized', 401);

    const formData = await tracker.timePhase("parse_form_data", () => request.formData());
    const audioFile = formData.get('audio');
    tracker.addContext({
      audioPresent: audioFile instanceof Blob,
    });

    // Validate audio file
    if (!(audioFile instanceof Blob)) {
      console.error(`${name}: Invalid audio format received.`);
      return errorResponse('Invalid audio format', 400, { kind: 'invalid_audio' });
    }

    tracker.addContext({
      audioSizeBytes: audioFile.size,
      audioType: audioFile.type || null,
    });

    if (audioFile.size === 0) {
      console.error(`${name}: Empty audio file.`);
      return errorResponse('Audio file is empty', 400, { kind: 'invalid_audio' });
    }

    // Validate audio duration
    const durationValidation = await tracker.timePhase(
      "validate_audio_duration",
      () => validateAudioDuration(audioFile),
      {
        audioSizeBytes: audioFile.size,
        audioType: audioFile.type || null,
      }
    );
    tracker.addContext({
      audioDurationSeconds: durationValidation.duration ?? null,
      audioMaxAllowedSeconds: durationValidation.maxAllowed ?? null,
    });
    if (!durationValidation.valid) {
      console.error(`${name}: Audio duration validation failed.`, durationValidation);
      return errorResponse(durationValidation.error || 'Audio file is too long', 400, { kind: 'too_long' });
    }

    const usageSeconds = Math.ceil(
      durationValidation.duration ?? durationValidation.maxAllowed ?? 0
    );
    const [
      { getUserEntitlementServerSide },
      { createUsageAdmission, consumeTranscriptionSeconds },
    ] = await Promise.all([
      import('@/services/userEntitlement.server'),
      import('@/services/usageLimits.server'),
    ]);
    const now = new Date();
    const entitlement = await withStore(() => getUserEntitlementServerSide(uid, { reconcileTextReceipts: true }));
    const usageAdmission = createUsageAdmission(
      uid,
      entitlement,
      ['transcription', 'ai'],
      now
    );

    console.log(`${name}: Starting transcription`, {
      fileSize: audioFile.size,
      fileType: audioFile.type,
      duration: durationValidation.duration,
    });

    let transcriptionText: string;
    try {
      transcriptionText = await tracker.timePhase(
        "transcribe_audio",
        () => createTranscriptionWithRetry(audioFile as Blob, {
          userId: uid,
          onRetry: ({ attempt, maxAttempts }) => {
            tracker.addContext({
              transcriptionRetryAttempt: attempt,
              transcriptionMaxAttempts: maxAttempts,
            });
          },
        }),
        {
          audioSizeBytes: audioFile.size,
          audioType: audioFile.type || null,
        }
      );
      tracker.addContext({
        transcriptionLength: transcriptionText.length,
      });
      await consumeTranscriptionSeconds(uid, usageSeconds, now);
    } catch (transcriptionError) {
      console.error(`${name}: Transcription failed:`, transcriptionError);

      if (isUsageCapReachedError(transcriptionError)) {
        return usageCapResponse(transcriptionError);
      }

      const mappedError = mapTranscriptionError(transcriptionError);
      if (mappedError) {
        return errorResponse(mappedError.error, mappedError.status, {
          retryable: mappedError.retryable,
          phase: mappedError.phase,
          kind: mappedError.kind,
        });
      }

      return errorResponse('Failed to transcribe audio. Please try again.', 500);
    }

    console.log(`${name}: Transcription successful`, {
      textLength: transcriptionText.length,
      textPreview: transcriptionText.substring(0, 100),
    });

    // Step 2: Polish the transcription (remove filler words, fix grammar)
    const polishResult = await tracker.timePhase(
      "polish_transcription",
      () => polishTranscription(transcriptionText, uid, usageAdmission),
      {
        transcriptionLength: transcriptionText.length,
      }
    );

    if (!polishResult.success || !polishResult.polishedText) {
      console.warn(`${name}: Polish failed, returning original`, polishResult.error);
      tracker.emit({
        status: "success",
        httpStatus: 200,
        context: {
          polishSuccess: false,
          usedFallback: true,
          polishedLength: transcriptionText.length,
        },
      });
      return NextResponse.json({
        success: true,
        polishedText: transcriptionText,
        originalText: transcriptionText,
        warning: 'Could not polish transcription, returning original',
      });
    }

    console.log(`${name}: Polish successful`, {
      originalLength: transcriptionText.length,
      polishedLength: polishResult.polishedText.length,
    });

    tracker.emit({
      status: "success",
      httpStatus: 200,
      context: {
        polishSuccess: true,
        usedFallback: false,
        polishedLength: polishResult.polishedText.length,
      },
    });
    return NextResponse.json({
      success: true,
      polishedText: polishResult.polishedText,
      originalText: transcriptionText,
    });
  } catch (error) {
    console.error(`${name}: Error`, error);
    if (isUsageCapReachedError(error)) {
      return usageCapResponse(error);
    }
    if (error instanceof StoreUnavailableError) return storeUnavailableResponse(error);
    tracker.emit({
      status: "error",
      httpStatus: 500,
      error,
      errorMessage: 'Failed to process audio',
    });
    return NextResponse.json(
      { success: false, error: 'Failed to process audio' },
      { status: 500 }
    );
  }
}
