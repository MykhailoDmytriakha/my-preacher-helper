"use client";

import { useState, useRef, useEffect, useCallback, type MouseEventHandler } from "react";

import "@locales/i18n";
import { MicrophoneIcon } from "@/components/Icons";
import { useRecordingDiscard } from '@/hooks/useRecordingDiscard';
import { sayFailure, type FailureWords } from '@/utils/actionFailureMessage';
import { buildRecordingFilename, downloadBlobToDevice, getBestSupportedFormat, logAudioInfo, hasKnownIssues } from "@/utils/audioFormatUtils";
import { getAudioGracePeriod, getAudioRecordingDuration } from "@/utils/audioRecorderConfig";
import { SPEECH_BITS_PER_SECOND } from '@/utils/uploadableAudio';
import { useTranslation } from '@locales/useTranslation';

import { AudioRecoveryPanel } from "./audio-recorder/AudioRecorderControls";
import { useRecordingSession } from "./audio-recorder/useRecordingSession";

// Error translation key constant to avoid duplicate strings
const ERROR_AUDIO_PROCESSING = 'errors.audioProcessing';
const AUDIO_NEW_RECORDING = 'audio.newRecording';

interface FocusRecorderButtonProps {
  onRecordingComplete: (audioBlob: Blob) => void;
  isProcessing?: boolean;
  maxDuration?: number; // in seconds, default 90
  /** A failure of the recorder itself, as words the host says where it shows them. */
  onError?: (error: FailureWords) => void;
  disabled?: boolean;
  title?: string;
  size?: 'normal' | 'small' | 'field'; // Size variant for different contexts
  /** The window is about speaking: the microphone at rest is green, as «New recording» is. */
  inviting?: boolean;
  /** Recordings whose words are still on their way: the circle itself says so, and is free for the next one. Absent where the page shows them another way. */
  inWork?: number;
  /** Where the panel of a take whose words did not come opens. Over a microphone at the foot of a window: under it there is no room, and the whole window was carried up by it. */
  recoverySide?: 'below' | 'above';
  onRetry?: () => void;
  /** Kept as words and said here, in the language on screen when drawn. */
  transcriptionError?: FailureWords | null;
  /** The month's allowance is spent: the same step cannot succeed on a second press. */
  transcriptionLimitReached?: boolean;
  /** The take `transcriptionError` speaks of; absent — the last one recorded here. */
  failedAudio?: Blob | null;
  onClearError?: () => void;
  onDiscardRecording?: () => void | Promise<void>;
  onRecordingStateChange?: (active: boolean) => void;
  /** A recording control can be pressed while a nearby text editor keeps its caret. */
  preserveFocusOnPress?: () => boolean;
}

type ButtonState = 'processing' | 'initializing' | 'paused' | 'recording' | 'idle';
type TranslateFn = (key: string) => string;

type SizeVariant = NonNullable<FocusRecorderButtonProps['size']>;

type SizeConfig = {
  buttonSize: string;
  iconSize: string;
  spinnerSize: string;
  cancelSize: string;
  controlIconSize: string;
  fontSize: string;
  workRing: string;
  countSize: string;
  /** How far the pause and the cancel stand out of the circle: over a small one they would cover «Stop». */
  controlOffset: { left: string; right: string };
};

const CONTROLS_AT_EDGE = { left: '-top-1 -left-1', right: '-top-1 -right-1' };

const SIZE_CONFIG: Record<SizeVariant, SizeConfig> = {
  small: {
    buttonSize: 'w-10 h-10', // 40px for outline point headers
    iconSize: 'w-4 h-4',
    spinnerSize: 'h-4 w-4',
    cancelSize: 'w-4 h-4',
    controlIconSize: 'w-3 h-3',
    fontSize: 'text-xs',
    workRing: 'inset-1 border-2',
    countSize: 'h-4 min-w-4 text-[10px]',
    controlOffset: CONTROLS_AT_EDGE,
  },
  normal: {
    buttonSize: 'w-16 h-16', // 64px for focus mode sidebar
    iconSize: 'w-6 h-6',
    spinnerSize: 'h-6 w-6',
    cancelSize: 'w-6 h-6',
    controlIconSize: 'w-4 h-4',
    fontSize: 'text-sm',
    workRing: 'inset-1.5 border-[3px]',
    countSize: 'h-6 min-w-6 text-xs',
    controlOffset: CONTROLS_AT_EDGE,
  },
  field: {
    buttonSize: 'w-12 h-12', // 48px inside a text field, beside its words
    iconSize: 'w-6 h-6',
    spinnerSize: 'h-5 w-5',
    cancelSize: 'w-7 h-7',
    controlIconSize: 'w-4 h-4',
    fontSize: 'text-xs',
    workRing: 'inset-1 border-[3px]',
    countSize: 'h-5 min-w-5 text-xs',
    controlOffset: { left: '-top-5 -left-3', right: '-top-5 -right-3' },
  },
};

const MAIN_BUTTON_STATE_STYLES: Record<ButtonState, string> = {
  idle: 'bg-gray-500 hover:bg-green-700 focus:ring-green-400',
  recording: 'bg-red-600 animate-pulse focus:ring-red-400 shadow-lg shadow-red-500/50',
  paused: 'bg-red-600 focus:ring-red-400 shadow-lg shadow-red-500/50',
  initializing: 'bg-amber-700 focus:ring-yellow-400',
  processing: 'bg-blue-600 focus:ring-blue-400',
};

const WORKING_STYLE = 'bg-blue-600 hover:bg-blue-700 focus:ring-blue-400';
const INVITING_STYLE = 'bg-green-700 hover:bg-green-800 focus:ring-green-400';

const MAIN_BUTTON_LABEL_KEYS: Record<ButtonState, string> = {
  idle: AUDIO_NEW_RECORDING,
  processing: AUDIO_NEW_RECORDING,
  initializing: AUDIO_NEW_RECORDING,
  paused: AUDIO_NEW_RECORDING,
  recording: 'audio.stopRecording',
};

const formatCountdownTime = (seconds: number) => {
  const mins = Math.floor(seconds / 60);
  const secs = seconds % 60;
  return `${mins}:${secs.toString().padStart(2, "0")}`;
};

const getButtonState = ({
  isProcessing,
  isInitializing,
  isRecording,
  isPaused,
}: {
  isProcessing: boolean;
  isInitializing: boolean;
  isRecording: boolean;
  isPaused: boolean;
}): ButtonState => {
  if (isProcessing) return 'processing';
  if (isInitializing) return 'initializing';
  if (isRecording && isPaused) return 'paused';
  if (isRecording) return 'recording';
  return 'idle';
};

const RECORDING_CIRCLE_RADIUS = 46;
const RECORDING_CIRCLE_CIRCUMFERENCE = 2 * Math.PI * RECORDING_CIRCLE_RADIUS;

const ProgressIndicator = ({
  buttonState,
  progressPercentage,
}: {
  buttonState: ButtonState;
  progressPercentage: number;
}) => {
  if (buttonState !== 'recording' && buttonState !== 'paused') {
    return null;
  }

  return (
    <svg
      className="absolute inset-0 w-full h-full -rotate-90 pointer-events-none"
      viewBox="0 0 100 100"
    >
      <circle
        cx="50"
        cy="50"
        r={RECORDING_CIRCLE_RADIUS}
        fill="none"
        stroke="rgba(255, 255, 255, 0.3)"
        strokeWidth="4"
      />
      <circle
        cx="50"
        cy="50"
        r={RECORDING_CIRCLE_RADIUS}
        fill="none"
        stroke="white"
        strokeWidth="4"
        strokeDasharray={`${RECORDING_CIRCLE_CIRCUMFERENCE}`}
        strokeDashoffset={`${RECORDING_CIRCLE_CIRCUMFERENCE * (1 - progressPercentage / 100)}`}
        className={buttonState === 'paused' ? '' : 'transition-all duration-1000 ease-linear'}
      />
    </svg>
  );
};

const MainButtonContent = ({
  buttonState,
  formattedRemainingTime,
  sizeConfig,
  isInGracePeriod = false,
  gracePeriodRemaining = 0,
  working = false,
}: {
  buttonState: ButtonState;
  formattedRemainingTime: string;
  sizeConfig: SizeConfig;
  isInGracePeriod?: boolean;
  gracePeriodRemaining?: number;
  working?: boolean;
}) => {
  if (working) {
    return <>
      <span aria-hidden="true" className={`absolute ${sizeConfig.workRing} animate-spin rounded-full border-white/30 border-t-white motion-reduce:animate-none`} />
      <MicrophoneIcon className={sizeConfig.iconSize} />
    </>;
  }

  if (buttonState === 'recording' || buttonState === 'paused') {
    // During grace period, show countdown with urgent styling
    // Use white text with shadow for visibility on the red button background
    if (isInGracePeriod && gracePeriodRemaining > 0) {
      // Faster pulse on final second for heightened urgency
      const pulseClass = gracePeriodRemaining === 1 ? 'animate-pulse-fast' : 'animate-pulse';

      return (
        <span
          key={gracePeriodRemaining}
          className={`${sizeConfig.fontSize === 'text-xs' ? 'text-2xl' : 'text-3xl'} font-black tabular-nums text-white drop-shadow-[0_2px_4px_rgba(0,0,0,0.5)] animate-countdown-pop ${pulseClass}`}
          style={{ textShadow: '0 0 10px rgba(255,255,255,0.8), 0 2px 4px rgba(0,0,0,0.4)' }}
        >
          {gracePeriodRemaining}
        </span>
      );
    }

    return (
      <span className={`${sizeConfig.fontSize} font-mono font-bold`}>
        {formattedRemainingTime}
      </span>
    );
  }

  if (buttonState === 'processing') {
    return (
      <div className={`animate-spin rounded-full ${sizeConfig.spinnerSize} border-2 border-white border-t-transparent`}></div>
    );
  }

  if (buttonState === 'initializing') {
    return <MicrophoneIcon className={`${sizeConfig.iconSize} animate-pulse`} />;
  }

  return <MicrophoneIcon className={sizeConfig.iconSize} />;
};

const PauseResumeButton = ({
  buttonState,
  isPaused,
  onPause,
  onResume,
  sizeConfig,
  onMouseDown,
  t,
}: {
  buttonState: ButtonState;
  isPaused: boolean;
  onPause: () => void;
  onResume: () => void;
  sizeConfig: SizeConfig;
  onMouseDown: MouseEventHandler<HTMLButtonElement>;
  t: TranslateFn;
}) => {
  if (buttonState !== 'recording' && buttonState !== 'paused') {
    return null;
  }

  const label = isPaused ? t('audio.resumeRecording') : t('audio.pauseRecording');
  const stateClasses = isPaused
    ? 'bg-green-700 hover:bg-green-800 focus:ring-green-400'
    : 'bg-amber-700 hover:bg-amber-800 focus:ring-yellow-400';

  return (
    <button
      type="button"
      onMouseDown={onMouseDown}
      onClick={(e) => {
        e.stopPropagation();
        if (isPaused) {
          console.log('FocusRecorderButton: Resume button clicked');
          onResume();
        } else {
          console.log('FocusRecorderButton: Pause button clicked');
          onPause();
        }
      }}
      className={`absolute ${sizeConfig.controlOffset.left} ${sizeConfig.cancelSize} rounded-full ${stateClasses} shadow-md transition-all duration-200 hover:scale-125 active:scale-110 focus:outline-none focus:ring-2 flex items-center justify-center group z-10`}
      aria-label={label}
      title={label}
    >
      {isPaused ? (
        // Play/Resume icon
        <svg
          className={`${sizeConfig.controlIconSize} text-white`}
          fill="currentColor"
          viewBox="0 0 24 24"
        >
          <path d="M8 5v14l11-7z" />
        </svg>
      ) : (
        // Pause icon
        <svg
          className={`${sizeConfig.controlIconSize} text-white`}
          fill="currentColor"
          viewBox="0 0 24 24"
        >
          <path d="M6 4h4v16H6V4zm8 0h4v16h-4V4z" />
        </svg>
      )}
    </button>
  );
};

const CancelButton = ({
  buttonState,
  onCancel,
  sizeConfig,
  onMouseDown,
  t,
}: {
  buttonState: ButtonState;
  onCancel: () => void;
  sizeConfig: SizeConfig;
  onMouseDown: MouseEventHandler<HTMLButtonElement>;
  t: TranslateFn;
}) => {
  if (buttonState !== 'recording' && buttonState !== 'paused' && buttonState !== 'initializing') {
    return null;
  }

  return (
    <button
      type="button"
      onMouseDown={onMouseDown}
      onClick={(e) => {
        e.stopPropagation();
        console.log('FocusRecorderButton: Cancel button (X) clicked');
        onCancel();
      }}
      className={`absolute ${sizeConfig.controlOffset.right} ${sizeConfig.cancelSize} rounded-full bg-white hover:bg-gray-100 shadow-md transition-all duration-200 hover:scale-125 active:scale-110 focus:outline-none focus:ring-2 focus:ring-red-400 flex items-center justify-center group z-10`}
      aria-label={t('audio.cancelRecording')}
      title={t('audio.cancelRecording')}
    >
      <svg
        className={`${sizeConfig.controlIconSize} text-gray-700 group-hover:text-red-600 transition-colors`}
        fill="currentColor"
        viewBox="0 0 20 20"
      >
        <path
          fillRule="evenodd"
          d="M4.293 4.293a1 1 0 011.414 0L10 8.586l4.293-4.293a1 1 0 111.414 1.414L11.414 10l4.293 4.293a1 1 0 01-1.414 1.414L10 11.414l-4.293 4.293a1 1 0 01-1.414-1.414L8.586 10 4.293 5.707a1 1 0 010-1.414z"
          clipRule="evenodd"
        />
      </svg>
    </button>
  );
};

export const FocusRecorderButton = ({
  onRecordingComplete,
  isProcessing = false,
  maxDuration = getAudioRecordingDuration(),
  onError,
  disabled = false,
  title,
  size = 'normal',
  inviting = false,
  inWork,
  recoverySide = 'below',
  onRetry,
  transcriptionError,
  transcriptionLimitReached = false,
  failedAudio,
  onClearError,
  onDiscardRecording,
  onRecordingStateChange,
  preserveFocusOnPress,
}: FocusRecorderButtonProps) => {
  const { isActive: isSessionActive, begin, owns, finish } = useRecordingSession(onRecordingStateChange);
  const [recordingTime, setRecordingTime] = useState(0);
  const [isRecording, setIsRecording] = useState(false);
  const [isPaused, setIsPaused] = useState(false);
  const [isInitializing, setIsInitializing] = useState(false);
  const [lastRecording, setStoredAudioBlob] = useState<Blob | null>(null);
  const storedAudioBlob = failedAudio ?? lastRecording;
  const [storedAudioUrl, setStoredAudioUrl] = useState<string | null>(null);

  // Grace period state
  const gracePeriodDuration = getAudioGracePeriod();
  const [isInGracePeriod, setIsInGracePeriod] = useState(false);
  const [gracePeriodRemaining, setGracePeriodRemaining] = useState(gracePeriodDuration);

  const mediaRecorder = useRef<MediaRecorder | null>(null);
  const timerRef = useRef<NodeJS.Timeout | null>(null);
  const audioContextRef = useRef<AudioContext | null>(null);
  const analyserRef = useRef<AnalyserNode | null>(null);
  const animationFrameRef = useRef<number | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  /** The attempt «Stop» was pressed on: its audio is handed over even if the screen is left before the browser finishes it. */
  const stoppedSession = useRef<number | null>(null);
  const activeSession = useRef<number | null>(null);
  const { t } = useTranslation();

  const clearStoredAudio = useCallback(() => {
    setStoredAudioBlob(null);
    onClearError?.();
  }, [onClearError]);

  const { discardSource: discardStoredAudio, isDiscarding } = useRecordingDiscard({
    source: storedAudioBlob, discard: onDiscardRecording, clear: clearStoredAudio, onError,
    blocked: isProcessing || isSessionActive,
  });

  // Cleanup function to properly dispose of resources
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
    if (audioContextRef.current && audioContextRef.current.state !== 'closed') {
      audioContextRef.current.close();
      audioContextRef.current = null;
    }
    analyserRef.current = null;
    mediaRecorder.current = null;
    finish();
  }, [finish]);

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

  // Error handler
  const handleError = useCallback((error: Error, messageKey: string) => {
    console.error("FocusRecorderButton error:", error);
    if (onError) {
      onError({ key: messageKey });
    } else {
      alert(t(messageKey));
    }
    cleanup();
    setIsRecording(false);
    setIsPaused(false); // Reset pause state on error
    setIsInitializing(false);
  }, [t, onError, cleanup]);

  // Start recording function
  const startRecording = useCallback(async () => {
    console.log('FocusRecorderButton: startRecording called', { disabled, isProcessing, isInitializing, isRecording });

    if (disabled || isProcessing || isInitializing || isRecording) {
      console.log('FocusRecorderButton: Start conditions not met - returning early');
      return;
    }

    console.log('FocusRecorderButton: Starting recording...');
    const session = begin();
    if (session === null) return;
    activeSession.current = session;
    const taken: Blob[] = [];
    setIsInitializing(true);
    // A recording cancelled in its last seconds must not hand its countdown to the next one.
    setRecordingTime(0);
    setIsInGracePeriod(false);
    setGracePeriodRemaining(gracePeriodDuration);

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        }
      });

      if (!owns(session)) {
        stream.getTracks().forEach(track => track.stop());
        return;
      }
      streamRef.current = stream;

      // Setup audio context for level monitoring
      try {
        audioContextRef.current = new AudioContext();
        const source = audioContextRef.current.createMediaStreamSource(stream);
        analyserRef.current = audioContextRef.current.createAnalyser();
        analyserRef.current.fftSize = 256;
        source.connect(analyserRef.current);
      } catch (audioContextError) {
        console.warn("Could not create audio context for level monitoring:", audioContextError);
      }

      // Setup MediaRecorder with best supported format
      const bestFormat = getBestSupportedFormat();
      console.log(`FocusRecorderButton: Selected audio format: ${bestFormat}`);

      if (hasKnownIssues(bestFormat)) {
        console.warn(`⚠️ FocusRecorderButton: Format ${bestFormat} has known compatibility issues with OpenAI`);
        console.warn(`⚠️ FocusRecorderButton: Your browser doesn't support better formats (MP4/MP3/WAV)`);
      }

      mediaRecorder.current = new MediaRecorder(stream, {
        mimeType: bestFormat,
        audioBitsPerSecond: SPEECH_BITS_PER_SECOND,
      });

      const recorder = mediaRecorder.current;
      recorder.ondataavailable = (e) => {
        if ((owns(session) || stoppedSession.current === session) && e.data.size > 0) {
          taken.push(e.data);
        }
      };

      recorder.onstop = () => {
        const blob = taken.length > 0 ? new Blob(taken, { type: recorder.mimeType || bestFormat }) : null;
        if (!owns(session)) {
          if (blob && stoppedSession.current === session) onRecordingComplete(blob);
          return;
        }
        // The browser can end it by itself: a phone call takes the microphone away.
        setIsRecording(false);
        setIsPaused(false);
        try {
          if (blob) {
            // Never before the hand-off: a person who leaves right after «Stop» would lose the take to a log line.
            void logAudioInfo(blob, 'FocusRecorderButton Output').catch(() => undefined);
            setStoredAudioBlob(blob);
            onRecordingComplete(blob);
          }
        } finally {
          if (owns(session)) cleanup();
        }
      };

      recorder.onerror = () => {
        if (owns(session)) handleError(new Error('MediaRecorder error'), ERROR_AUDIO_PROCESSING);
      };

      recorder.start();
      // Acquiring or constructing a replacement can fail: retain the old source until start succeeds.
      setStoredAudioBlob(null);
      onClearError?.();
      setIsRecording(true);
      setIsInitializing(false);

    } catch (error) {
      if (owns(session)) handleError(error as Error, 'errors.microphoneUnavailable');
    }
  }, [disabled, isProcessing, isInitializing, isRecording, onClearError, onRecordingComplete, handleError, cleanup, begin, owns, gracePeriodDuration]);

  // Stop recording function
  const stopRecording = useCallback(() => {
    if (!isRecording || !mediaRecorder.current) return;

    try {
      stoppedSession.current = activeSession.current;
      mediaRecorder.current.stop();
      setIsRecording(false);
      setIsPaused(false); // Reset pause state when stopping
    } catch (error) {
      handleError(error as Error, ERROR_AUDIO_PROCESSING);
    }
  }, [isRecording, handleError]);

  // Cancel recording function
  const cancelRecording = useCallback(() => {
    if (isInitializing) {
      cleanup();
      setIsInitializing(false);
      return;
    }
    console.log('FocusRecorderButton: cancelRecording called', { isRecording, hasMediaRecorder: !!mediaRecorder.current });

    if (!isRecording || !mediaRecorder.current) {
      console.log('FocusRecorderButton: Cancel conditions not met - returning early');
      return;
    }

    console.log('FocusRecorderButton: Canceling recording...');

    try {
      // Prevent both onstop and ondataavailable from processing canceled data
      mediaRecorder.current.onstop = null;
      mediaRecorder.current.ondataavailable = null;
      mediaRecorder.current.stop();
      setIsRecording(false);
      setIsPaused(false);
      setRecordingTime(0);
      setStoredAudioBlob(null);
      onClearError?.();
      cleanup();
      console.log('FocusRecorderButton: Recording canceled successfully');
    } catch (error) {
      console.error("FocusRecorderButton: Error canceling recording:", error);
      cleanup();
      setIsRecording(false);
      setIsPaused(false);
      setRecordingTime(0);
      setStoredAudioBlob(null);
      onClearError?.();
    }
  }, [isRecording, isInitializing, cleanup, onClearError]);

  // Pause recording function
  const pauseRecording = useCallback(() => {
    console.log('FocusRecorderButton: pauseRecording called', { isRecording, isPaused, hasMediaRecorder: !!mediaRecorder.current });

    if (!isRecording || isPaused || !mediaRecorder.current) {
      console.log('FocusRecorderButton: Pause conditions not met - returning early');
      return;
    }

    console.log('FocusRecorderButton: Pausing recording...');

    try {
      mediaRecorder.current.pause();
      setIsPaused(true);
      console.log('FocusRecorderButton: Recording paused successfully');
    } catch (error) {
      console.error("Error pausing recording:", error);
      handleError(error as Error, ERROR_AUDIO_PROCESSING);
    }
  }, [isRecording, isPaused, handleError]);

  // Resume recording function
  const resumeRecording = useCallback(() => {
    console.log('FocusRecorderButton: resumeRecording called', { isRecording, isPaused, hasMediaRecorder: !!mediaRecorder.current });

    if (!isRecording || !isPaused || !mediaRecorder.current) {
      console.log('FocusRecorderButton: Resume conditions not met - returning early');
      return;
    }

    console.log('FocusRecorderButton: Resuming recording...');

    try {
      mediaRecorder.current.resume();
      setIsPaused(false);
      console.log('FocusRecorderButton: Recording resumed successfully');
    } catch (error) {
      console.error("Error resuming recording:", error);
      handleError(error as Error, ERROR_AUDIO_PROCESSING);
    }
  }, [isRecording, isPaused, handleError]);

  const retrySavedRecording = useCallback(() => {
    if (!storedAudioBlob || isProcessing || isSessionActive) {
      return;
    }

    // Do NOT call onClearError here: consumers bind it to a DESTRUCTIVE handler
    // that nulls the stored blob + deletes the persisted draft. Calling it before
    // the retry would delete exactly what the retry needs (Popper Critical 2).
    // The error display clears when the re-transcription runs.
    if (onRetry) {
      onRetry();
      return;
    }

    onRecordingComplete(storedAudioBlob);
  }, [isProcessing, isSessionActive, onRecordingComplete, onRetry, storedAudioBlob]);

  const recordAgain = useCallback(() => {
    if (disabled || isProcessing || isInitializing || isRecording) {
      return;
    }

    void startRecording();
  }, [disabled, isInitializing, isProcessing, isRecording, startRecording]);

  // Timer effect - pause timer when recording is paused, includes grace period logic
  useEffect(() => {
    if (isRecording && !isPaused) {
      timerRef.current = setInterval(() => {
        // If in grace period, count down
        if (isInGracePeriod) {
          setGracePeriodRemaining((prev) => {
            const newRemaining = prev - 1;
            if (newRemaining <= 0) {
              // Grace period ended, stop recording
              stopRecording();
              return 0;
            }
            return newRemaining;
          });
        } else {
          // Normal recording time
          setRecordingTime((prev) => {
            const newTime = prev + 1;
            if (newTime >= maxDuration) {
              // Enter grace period instead of stopping immediately
              if (gracePeriodDuration > 0) {
                setIsInGracePeriod(true);
                setGracePeriodRemaining(gracePeriodDuration);
                return maxDuration; // Cap at maxDuration
              } else {
                // No grace period configured, stop immediately
                stopRecording();
                return maxDuration;
              }
            }
            return newTime;
          });
        }
      }, 1000);
    } else {
      if (timerRef.current) {
        clearInterval(timerRef.current);
        timerRef.current = null;
      }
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
  }, [isRecording, isPaused, maxDuration, stopRecording, recordingTime, isProcessing, isInGracePeriod, gracePeriodDuration]);

  // Leaving the screen is «Stop», not «Cancel»: what was already said is handed over (`stoppedSession`).
  const stopOnLeave = useRef(() => undefined as void);
  stopOnLeave.current = () => {
    const recorder = mediaRecorder.current;
    if (!recorder || recorder.state === 'inactive') return;
    stoppedSession.current = activeSession.current;
    try { recorder.stop(); } catch { /* Nothing was being recorded. */ }
  };
  useEffect(() => () => { stopOnLeave.current(); cleanup(); }, [cleanup]);

  // Calculate remaining time (countdown)
  const remainingTime = maxDuration - recordingTime;
  const formattedRemainingTime = formatCountdownTime(remainingTime);

  // Calculate progress percentage (fills up as time progresses)
  const progressPercentage = (recordingTime / maxDuration) * 100;

  const isFinalizing = isSessionActive && !isInitializing && !isRecording;
  const buttonState = getButtonState({ isProcessing: isProcessing || isFinalizing, isInitializing, isRecording, isPaused });
  // A reason not to start (the allowance ran out meanwhile) never takes «Stop» away from a recording that is on.
  const isButtonDisabled = (disabled && !isRecording) || isProcessing || isInitializing || isFinalizing;

  const sizeConfig = SIZE_CONFIG[size];
  // The moment a take is handed over belongs to the same blue as the work on it: no grey or green blinks between.
  const showsWork = inWork !== undefined;
  const takes = inWork ?? 0;
  const working = showsWork && (buttonState === 'processing' || (buttonState === 'idle' && takes > 0));
  // One take is told by the blue; more of them, or one behind the recording that is on, by their number.
  const counted = takes > (isRecording ? 0 : 1);
  const mainButtonLabel = t(MAIN_BUTTON_LABEL_KEYS[buttonState]);
  const shouldShowRecovery = Boolean(transcriptionError && storedAudioUrl && storedAudioBlob && !isRecording);
  const recoverySideClass = recoverySide === 'above' ? 'bottom-full mb-3' : size === 'small' ? 'top-full mt-2' : 'top-full mt-3';
  const recoveryPanelClassName = `absolute z-50 max-w-[calc(100vw-2rem)] ${recoverySideClass} ${size === 'small' ? 'right-0 w-[320px]' : 'left-1/2 w-[340px] -translate-x-1/2'}`;

  const handleControlMouseDown: MouseEventHandler<HTMLButtonElement> = event => {
    // The browser moves focus before click. A start or stop can then disable the focused button.
    if (event.button === 0 && preserveFocusOnPress?.()) event.preventDefault();
  };

  const handleMainButtonClick = useCallback(() => {
    console.log('FocusRecorderButton: Main button clicked', { isRecording, isPaused, isProcessing, isInitializing });
    if (isRecording) {
      // Main button always stops recording (even when paused)
      console.log('FocusRecorderButton: Calling stopRecording');
      stopRecording();
      return;
    }

    if (!isProcessing && !isInitializing && !isFinalizing) {
      console.log('FocusRecorderButton: Calling startRecording');
      startRecording();
      return;
    }

    console.log('FocusRecorderButton: Button disabled - not calling any function');
  }, [isRecording, isPaused, isProcessing, isInitializing, isFinalizing, stopRecording, startRecording]);

  return (
    <div data-active-recorder={isSessionActive || undefined} className="relative inline-flex items-center justify-center">
      {/* Main circular button */}
      <button
        type="button"
        onMouseDown={handleControlMouseDown}
        onClick={handleMainButtonClick}
        disabled={isButtonDisabled}
        className={`relative ${sizeConfig.buttonSize} rounded-full transition-all duration-300 focus:outline-none focus:ring-2 focus:ring-offset-2 ${working ? '' : 'disabled:opacity-50'} disabled:cursor-not-allowed ${working ? WORKING_STYLE : inviting && buttonState === 'idle' ? INVITING_STYLE : MAIN_BUTTON_STATE_STYLES[buttonState]
          }`}
        aria-label={mainButtonLabel}
        // In a window about speaking the hint would only lie over the microphone it names.
        title={title ?? (inviting ? undefined : mainButtonLabel)}
      >
        {/* Circular progress indicator */}
        <ProgressIndicator buttonState={buttonState} progressPercentage={progressPercentage} />

        {/* Icon or timer */}
        <div className="relative z-10 flex items-center justify-center w-full h-full text-white">
          <MainButtonContent
            buttonState={buttonState}
            formattedRemainingTime={formattedRemainingTime}
            sizeConfig={sizeConfig}
            isInGracePeriod={isInGracePeriod}
            gracePeriodRemaining={gracePeriodRemaining}
            working={working}
          />
        </div>
      </button>

      {counted && <span aria-hidden="true" data-testid="takes-in-work"
        className={`pointer-events-none absolute -bottom-1 -right-1 z-10 flex items-center justify-center rounded-full bg-white px-1 font-bold tabular-nums leading-none text-blue-700 shadow-md ${sizeConfig.countSize}`}>{takes}</span>}

      {/* Pause/Resume button (top left) - only show when recording or paused */}
      <PauseResumeButton
        buttonState={buttonState}
        isPaused={isPaused}
        onPause={pauseRecording}
        onResume={resumeRecording}
        sizeConfig={sizeConfig}
        onMouseDown={handleControlMouseDown}
        t={t}
      />

      {/* Cancel button (top right) - only show when recording or paused */}
      <CancelButton
        buttonState={buttonState}
        onCancel={cancelRecording}
        sizeConfig={sizeConfig}
        onMouseDown={handleControlMouseDown}
        t={t}
      />

      <AudioRecoveryPanel
        floating
        limitReached={transcriptionLimitReached}
        show={shouldShowRecovery}
        audioUrl={storedAudioUrl}
        errorMessage={transcriptionError ? sayFailure(transcriptionError, t) : null}
        appliedVariant="mini"
        isProcessing={isProcessing || isDiscarding || disabled || isSessionActive}
        onRetry={retrySavedRecording}
        onRecordAgain={recordAgain}
        onDiscard={() => { void discardStoredAudio(); }}
        onDownload={storedAudioBlob ? () => downloadBlobToDevice(storedAudioBlob, buildRecordingFilename(storedAudioBlob.type)) : undefined}
        t={t}
        className={recoveryPanelClassName}
      />
    </div>
  );
};
