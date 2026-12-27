import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { sayFailure, type FailureWords } from "@/utils/actionFailureMessage";
import {
  buildRecordingFilename,
  createConfiguredMediaRecorder,
  downloadBlobToDevice,
  getAllSupportedFormats,
  getBestSupportedFormat,
  hasKnownIssues,
  logAudioInfo,
} from "@/utils/audioFormatUtils";
import { getAudioGracePeriod } from "@/utils/audioRecorderConfig";

import { ERROR_KEYS } from "./constants";
import { useRecordingSession } from "./useRecordingSession";

import type {
  RecordingState,
  UseAudioRecorderLifecycleArgs,
  UseAudioRecorderLifecycleResult,
} from "./types";

export function useAudioRecorderLifecycle({
  onRecordingComplete,
  isProcessing,
  maxDuration,
  onError,
  disabled,
  onRetry,
  transcriptionError,
  onClearError,
  autoStart,
  hideKeyboardShortcuts,
  onRecordingStateChange,
  enableAudioLevelMonitoring = true,
  t,
}: UseAudioRecorderLifecycleArgs): UseAudioRecorderLifecycleResult {
  const { isActive: isSessionActive, begin, owns, finish } = useRecordingSession(onRecordingStateChange);
  const [recordingTime, setRecordingTime] = useState(0);
  const [isRecording, setIsRecording] = useState(false);
  const [isPaused, setIsPaused] = useState(false);
  const [audioLevel, setAudioLevel] = useState(0);
  const [isInitializing, setIsInitializing] = useState(false);
  const [storedAudioBlob, setStoredAudioBlob] = useState<Blob | null>(null);
  const [storedAudioUrl, setStoredAudioUrl] = useState<string | null>(null);
  const [transcriptionErrorState, setTranscriptionErrorState] = useState<FailureWords | null>(null);
  const gracePeriodDuration = getAudioGracePeriod();
  const [isInGracePeriod, setIsInGracePeriod] = useState(false);
  const [gracePeriodRemaining, setGracePeriodRemaining] = useState(gracePeriodDuration);

  const mediaRecorder = useRef<MediaRecorder | null>(null);
  const timerRef = useRef<NodeJS.Timeout | null>(null);
  const audioContextRef = useRef<AudioContext | null>(null);
  const analyserRef = useRef<AnalyserNode | null>(null);
  const animationFrameRef = useRef<number | null>(null);
  const chunks = useRef<Blob[]>([]);
  const streamRef = useRef<MediaStream | null>(null);
  const hasAutoStartedRef = useRef(false);
  const isRecordingRef = useRef(false);
  const isPausedRef = useRef(false);
  /** The attempt «Stop» was pressed on: its audio is handed over even if the screen is left before the browser finishes it. */
  const stoppedSession = useRef<number | null>(null);
  const activeSession = useRef<number | null>(null);

  const cleanup = useCallback(() => {
    if (timerRef.current) {
      clearInterval(timerRef.current);
      timerRef.current = null;
    }

    if (animationFrameRef.current) {
      cancelAnimationFrame(animationFrameRef.current);
      animationFrameRef.current = null;
    }

    if (streamRef.current) {
      streamRef.current.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
    }

    if (audioContextRef.current && audioContextRef.current.state !== "closed") {
      audioContextRef.current.close();
      audioContextRef.current = null;
    }

    analyserRef.current = null;
    mediaRecorder.current = null;
    chunks.current = [];
    isRecordingRef.current = false;
    isPausedRef.current = false;
    setAudioLevel(0);
    finish();
  }, [finish]);

  const handleError = useCallback(
    (error: Error, messageKey: string) => {
      console.error("AudioRecorder error:", error);
      if (onError) {
        onError({ key: messageKey });
      } else {
        alert(t(messageKey));
      }
      isRecordingRef.current = false;
      isPausedRef.current = false;
      cleanup();
      setIsRecording(false);
      setIsPaused(false);
      setIsInitializing(false);
    },
    [cleanup, onError, t]
  );

  const monitorAudioLevel = useCallback(() => {
    animationFrameRef.current = null;
    if (!analyserRef.current) return;

    const bufferLength = analyserRef.current.frequencyBinCount;
    const dataArray = new Uint8Array(bufferLength);
    analyserRef.current.getByteFrequencyData(dataArray);

    let sum = 0;
    for (let index = 0; index < bufferLength; index += 1) {
      sum += dataArray[index];
    }

    const average = sum / bufferLength;
    setAudioLevel(Math.min(100, (average / 128) * 100));

    if (isRecordingRef.current && !isPausedRef.current) {
      animationFrameRef.current = requestAnimationFrame(monitorAudioLevel);
    }
  }, []);

  const validateRecordingPrerequisites = useCallback(() => {
    console.log("AudioRecorder: startRecording called", { disabled, isProcessing, isInitializing });

    if (disabled || isProcessing || isInitializing) {
      console.log("AudioRecorder: Start conditions not met - returning early");
      return false;
    }

    console.log("AudioRecorder: Starting new recording...");
    return true;
  }, [disabled, isInitializing, isProcessing]);

  const initializeRecordingState = useCallback(() => {
    chunks.current = [];
    console.log("AudioRecorder: Cleared chunks array before starting");
    setIsInitializing(true);
    setAudioLevel(0);
    // A recording cancelled in its last seconds must not hand its countdown to the next one.
    setRecordingTime(0);
    setIsInGracePeriod(false);
    setGracePeriodRemaining(gracePeriodDuration);
  }, [gracePeriodDuration]);

  const acquireMediaStream = useCallback(async (): Promise<MediaStream> => {
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
      },
    });

    return stream;
  }, []);

  const setupAudioMonitoring = useCallback((stream: MediaStream) => {
    if (!enableAudioLevelMonitoring) {
      return;
    }

    try {
      audioContextRef.current = new AudioContext();
      const source = audioContextRef.current.createMediaStreamSource(stream);
      analyserRef.current = audioContextRef.current.createAnalyser();
      analyserRef.current.fftSize = 256;
      source.connect(analyserRef.current);
    } catch (audioContextError) {
      console.warn("Could not create audio context for level monitoring:", audioContextError);
    }
  }, [enableAudioLevelMonitoring]);

  const initiateRecording = useCallback(() => {
    mediaRecorder.current!.start();
    isRecordingRef.current = true;
    isPausedRef.current = false;
    setIsRecording(true);
    setIsPaused(false);
    setIsInitializing(false);

    if (analyserRef.current) {
      animationFrameRef.current = requestAnimationFrame(monitorAudioLevel);
    }
  }, [monitorAudioLevel]);

  const startRecording = useCallback(async () => {
    if (!validateRecordingPrerequisites()) {
      return;
    }

    const session = begin();
    if (session === null) return;
    activeSession.current = session;
    initializeRecordingState();
    const taken = chunks.current;

    try {
      const stream = await acquireMediaStream();
      if (!owns(session)) {
        stream.getTracks().forEach(track => track.stop());
        return;
      }
      streamRef.current = stream;
      setupAudioMonitoring(stream);

      const bestFormat = getBestSupportedFormat();
      const allSupported = getAllSupportedFormats();

      console.log(`AudioRecorder: Selected format: ${bestFormat}`);
      console.log(`AudioRecorder: Browser supports: ${allSupported.join(", ")}`);
      console.log(`AudioRecorder: Browser: ${navigator.userAgent}`);

      if (hasKnownIssues(bestFormat)) {
        console.warn(`⚠️ AudioRecorder: Format ${bestFormat} has known compatibility issues with OpenAI`);
        console.warn("⚠️ AudioRecorder: Your browser doesn't support better formats (MP4/MP3/WAV)");
        console.warn("⚠️ AudioRecorder: Consider using Chrome/Firefox latest version for better compatibility");
      }

      const handleDataAvailable = (event: BlobEvent) => {
        if ((owns(session) || stoppedSession.current === session) && event.data.size > 0) {
          taken.push(event.data);
        }
      };

      const handleStop = async () => {
        if (!owns(session)) {
          if (stoppedSession.current === session && taken.length > 0) onRecordingComplete(new Blob(taken, { type: recorder.mimeType || bestFormat }));
          return;
        }
        // The browser can end it by itself: a phone call takes the microphone away.
        isRecordingRef.current = false;
        isPausedRef.current = false;
        setIsRecording(false);
        setIsPaused(false);
        try {
          if (chunks.current.length > 0) {
            const mimeType = mediaRecorder.current?.mimeType || bestFormat;
            const blob = new Blob(chunks.current, { type: mimeType });

            // Never before the hand-off: a person who leaves right after «Stop» would lose the take to a log line.
            void logAudioInfo(blob, "AudioRecorder Output").catch(() => undefined);
            console.log(`AudioRecorder: Chunks count: ${chunks.current.length}`);

            if (blob.size === 0) {
              console.error("AudioRecorder: Empty blob created");
              handleError(new Error("Recording failed - empty audio"), ERROR_KEYS.AUDIO_PROCESSING);
              cleanup();
              return;
            }

            if (blob.size < 1000) {
              console.warn(`AudioRecorder: Very small blob (${blob.size} bytes) - recording might be too short`);
            }

            setStoredAudioBlob(blob);
            onRecordingComplete(blob);
          } else {
            console.error("AudioRecorder: No chunks recorded");
            handleError(new Error("Recording failed - no data"), ERROR_KEYS.AUDIO_PROCESSING);
          }

        } finally {
          if (owns(session)) cleanup();
        }
      };

      const handleRecorderError = () => {
        if (owns(session)) handleError(new Error("MediaRecorder error"), ERROR_KEYS.AUDIO_PROCESSING);
      };

      const recorder = createConfiguredMediaRecorder(
        stream,
        bestFormat,
        handleDataAvailable,
        handleStop,
        handleRecorderError
      );
      mediaRecorder.current = recorder;

      initiateRecording();
      setStoredAudioBlob(null);
      setTranscriptionErrorState(null);
      onClearError?.();
    } catch (error) {
      if (owns(session)) handleError(error as Error, ERROR_KEYS.MICROPHONE_UNAVAILABLE);
    }
  }, [
    acquireMediaStream,
    begin,
    owns,
    onClearError,
    cleanup,
    handleError,
    initializeRecordingState,
    initiateRecording,
    onRecordingComplete,
    setupAudioMonitoring,
    validateRecordingPrerequisites,
  ]);

  const stopRecording = useCallback(() => {
    if (!isRecording || !mediaRecorder.current) return;

    try {
      stoppedSession.current = activeSession.current;
      mediaRecorder.current.stop();
      isRecordingRef.current = false;
      isPausedRef.current = false;
      setIsRecording(false);
      setIsPaused(false);
    } catch (error) {
      handleError(error as Error, ERROR_KEYS.AUDIO_PROCESSING);
    }
  }, [handleError, isRecording]);

  const cancelRecording = useCallback(() => {
    if (isInitializing) {
      cleanup();
      setIsInitializing(false);
      return;
    }
    console.log("AudioRecorder: cancelRecording called", {
      isRecording,
      hasMediaRecorder: Boolean(mediaRecorder.current),
    });

    if (!isRecording || !mediaRecorder.current) {
      console.log("AudioRecorder: Cancel conditions not met - returning early");
      return;
    }

    console.log("AudioRecorder: Canceling recording...");

    try {
      chunks.current = [];
      console.log("AudioRecorder: Cleared chunks array");

      mediaRecorder.current.onstop = null;
      mediaRecorder.current.ondataavailable = null;
      mediaRecorder.current.stop();

      isRecordingRef.current = false;
      isPausedRef.current = false;
      setIsRecording(false);
      setIsPaused(false);
      setRecordingTime(0);
      setStoredAudioBlob(null);
      setTranscriptionErrorState(null);
      onClearError?.();

      cleanup();
      console.log("AudioRecorder: Recording canceled successfully");
    } catch (error) {
      console.error("Error canceling recording:", error);
      chunks.current = [];
      isRecordingRef.current = false;
      isPausedRef.current = false;
      cleanup();
      setIsRecording(false);
      setIsPaused(false);
      setRecordingTime(0);
      setStoredAudioBlob(null);
      setTranscriptionErrorState(null);
      onClearError?.();
    }
  }, [cleanup, isRecording, isInitializing, onClearError]);

  const pauseRecording = useCallback(() => {
    console.log("AudioRecorder: pauseRecording called", {
      isRecording,
      isPaused,
      hasMediaRecorder: Boolean(mediaRecorder.current),
    });

    if (!isRecording || isPaused || !mediaRecorder.current) {
      console.log("AudioRecorder: Pause conditions not met - returning early");
      return;
    }

    console.log("AudioRecorder: Pausing recording...");

    try {
      mediaRecorder.current.pause();
      isPausedRef.current = true;
      if (animationFrameRef.current !== null) {
        cancelAnimationFrame(animationFrameRef.current);
        animationFrameRef.current = null;
      }
      setIsPaused(true);
      console.log("AudioRecorder: Recording paused successfully");
    } catch (error) {
      console.error("Error pausing recording:", error);
      handleError(error as Error, ERROR_KEYS.AUDIO_PROCESSING);
    }
  }, [handleError, isPaused, isRecording]);

  const resumeRecording = useCallback(() => {
    console.log("AudioRecorder: resumeRecording called", {
      isRecording,
      isPaused,
      hasMediaRecorder: Boolean(mediaRecorder.current),
    });

    if (!isRecording || !isPaused || !mediaRecorder.current) {
      console.log("AudioRecorder: Resume conditions not met - returning early");
      return;
    }

    console.log("AudioRecorder: Resuming recording...");

    try {
      mediaRecorder.current.resume();
      isPausedRef.current = false;
      if (analyserRef.current && animationFrameRef.current === null) {
        animationFrameRef.current = requestAnimationFrame(monitorAudioLevel);
      }
      setIsPaused(false);
      console.log("AudioRecorder: Recording resumed successfully");
    } catch (error) {
      console.error("Error resuming recording:", error);
      handleError(error as Error, ERROR_KEYS.AUDIO_PROCESSING);
    }
  }, [handleError, isPaused, isRecording, monitorAudioLevel]);

  const retryTranscription = useCallback(() => {
    if (isProcessing || isSessionActive || !storedAudioBlob) {
      return;
    }

    setTranscriptionErrorState(null);

    if (onRetry) {
      onRetry();
      return;
    }

    onRecordingComplete(storedAudioBlob);
  }, [isProcessing, isSessionActive, onRecordingComplete, onRetry, storedAudioBlob]);

  const discardStoredAudio = useCallback(() => {
    setStoredAudioBlob(null);
    setTranscriptionErrorState(null);
    onClearError?.();
  }, [onClearError]);

  const downloadStoredAudio = useCallback(() => {
    if (!storedAudioBlob) {
      return;
    }

    downloadBlobToDevice(storedAudioBlob, buildRecordingFilename(storedAudioBlob.type));
  }, [storedAudioBlob]);

  const recordAgain = useCallback(() => {
    void startRecording();
  }, [startRecording]);

  const closeError = useCallback(() => {
    discardStoredAudio();
  }, [discardStoredAudio]);

  useEffect(() => {
    if (!storedAudioBlob || typeof URL === "undefined" || typeof URL.createObjectURL !== "function") {
      setStoredAudioUrl(null);
      return;
    }

    const objectUrl = URL.createObjectURL(storedAudioBlob);
    setStoredAudioUrl(objectUrl);

    return () => {
      if (typeof URL.revokeObjectURL === "function") {
        URL.revokeObjectURL(objectUrl);
      }
    };
  }, [storedAudioBlob]);

  useEffect(() => {
    setTranscriptionErrorState(transcriptionError ?? null);
  }, [transcriptionError]);

  useEffect(() => {
    if (isRecording && !isPaused) {
      timerRef.current = setInterval(() => {
        if (isInGracePeriod) {
          setGracePeriodRemaining((previous) => {
            const nextRemaining = previous - 1;
            if (nextRemaining <= 0) {
              stopRecording();
              return 0;
            }
            return nextRemaining;
          });
          return;
        }

        setRecordingTime((previous) => {
          const nextTime = previous + 1;
          if (nextTime >= maxDuration) {
            if (gracePeriodDuration > 0) {
              setIsInGracePeriod(true);
              setGracePeriodRemaining(gracePeriodDuration);
              return maxDuration;
            }

            stopRecording();
            return maxDuration;
          }

          return nextTime;
        });
      }, 1000);
    } else {
      if (!isRecording && recordingTime > 0 && !isProcessing) {
        setRecordingTime(0);
        setIsInGracePeriod(false);
        setGracePeriodRemaining(gracePeriodDuration);
      }
    }

    return () => {
      if (timerRef.current) {
        clearInterval(timerRef.current);
        timerRef.current = null;
      }
    };
  }, [
    gracePeriodDuration,
    isInGracePeriod,
    isPaused,
    isProcessing,
    isRecording,
    maxDuration,
    recordingTime,
    stopRecording,
  ]);

  // Leaving the screen is «Stop», not «Cancel»: what was already said is handed over (`stoppedSession`).
  const stopOnLeave = useRef(() => undefined as void);
  stopOnLeave.current = () => {
    const recorder = mediaRecorder.current;
    if (!recorder || recorder.state === "inactive") return;
    stoppedSession.current = activeSession.current;
    try { recorder.stop(); } catch { /* Nothing was being recorded. */ }
  };
  useEffect(() => () => { stopOnLeave.current(); cleanup(); }, [cleanup]);

  useEffect(() => {
    if (hideKeyboardShortcuts) return;

    const handleKeyPress = (event: KeyboardEvent) => {
      if (event.target instanceof HTMLInputElement || event.target instanceof HTMLTextAreaElement) {
        return;
      }

      if (event.code === "Space" && event.ctrlKey) {
        event.preventDefault();
        if (isRecording) {
          stopRecording();
        } else {
          void startRecording();
        }
        return;
      }

      if (event.code === "Escape" && isRecording) {
        event.preventDefault();
        cancelRecording();
      }
    };

    document.addEventListener("keydown", handleKeyPress);
    return () => {
      document.removeEventListener("keydown", handleKeyPress);
    };
  }, [cancelRecording, hideKeyboardShortcuts, isRecording, startRecording, stopRecording]);

  // By reference: a host drawn anew in this very moment (a thought arriving on the board) must not cancel the start.
  const startNow = useRef(startRecording); startNow.current = startRecording;
  useEffect(() => {
    if (!autoStart) {
      // Turned off again: the next turn on starts a new recording. A host that keeps one recorder for a whole screen
      // asks for one start at a time (the folded scratch pool's microphone); a constant `autoStart` still starts once.
      hasAutoStartedRef.current = false;
      return;
    }
    if (hasAutoStartedRef.current) {
      return;
    }

    const id = setTimeout(() => {
      hasAutoStartedRef.current = true;
      void startNow.current();
    }, 0);

    return () => {
      clearTimeout(id);
    };
  }, [autoStart]);

  const recordingState = useMemo<RecordingState>(() => {
    if (isProcessing || (isSessionActive && !isRecording && !isInitializing)) return "processing";
    if (isInitializing) return "initializing";
    if (isRecording && isPaused) return "paused";
    if (isRecording) return "recording";
    return "idle";
  }, [isInitializing, isPaused, isProcessing, isRecording, isSessionActive]);

  const keptError = transcriptionErrorState ?? transcriptionError ?? null;
  return {
    recordingTime,
    isRecording,
    isPaused,
    audioLevel,
    isInitializing,
    isInGracePeriod,
    gracePeriodRemaining,
    recordingState,
    // Kept as words, said now: a language switch re-says the failure on screen.
    transcriptionErrorMessage: keptError ? sayFailure(keptError, t) : null,
    hasStoredAudio: Boolean(storedAudioBlob),
    storedAudioUrl,
    startRecording,
    stopRecording,
    cancelRecording,
    pauseRecording,
    resumeRecording,
    retryTranscription,
    recordAgain,
    discardStoredAudio,
    downloadStoredAudio,
    closeError,
  };
}
