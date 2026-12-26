import type { FailureWords } from "@/utils/actionFailureMessage";
import type { ReactNode } from "react";


export type TranslationFn = (key: string) => string;
export type RecorderVariant = "standard" | "mini";
export type RecordingState = "processing" | "initializing" | "paused" | "recording" | "idle";

export interface AudioRecorderProps {
  onRecordingComplete: (audioBlob: Blob) => void;
  isProcessing?: boolean;
  maxDuration?: number;
  onError?: (error: FailureWords) => void;
  disabled?: boolean;
  title?: string;
  className?: string;
  onRetry?: () => void;
  retryCount?: number;
  maxRetries?: number;
  transcriptionError?: FailureWords | null;
  /** The month's allowance is spent: the same step cannot succeed on a second press. */
  transcriptionLimitReached?: boolean;
  onClearError?: () => void;
  /** The person deleted the failed recording on purpose — unlike a clear, which also precedes every retry. */
  onDiscardRecording?: () => void | Promise<void>;
  variant?: RecorderVariant;
  autoStart?: boolean;
  hideKeyboardShortcuts?: boolean;
  onRecordingStateChange?: (isActive: boolean) => void;
  splitLeft?: ReactNode;
  splitRight?: ReactNode;
  /** Render the split controls as two separate buttons (gap) instead of one welded pill. */
  splitSeparate?: boolean;
  /** Hide the record button so a split control can own the whole row. */
  hideRecordButton?: boolean;
  enableAudioLevelMonitoring?: boolean;
}

export interface MainRecordButtonProps {
  show: boolean;
  appliedVariant: RecorderVariant;
  isRecording: boolean;
  isPaused: boolean;
  isButtonDisabled: boolean;
  recordingState: RecordingState;
  onStart: () => void;
  onStop: () => void;
  t: TranslationFn;
  title?: string;
}

export interface RecordingActionButtonsProps {
  isRecording: boolean;
  isInitializing?: boolean;
  isPaused: boolean;
  appliedVariant: RecorderVariant;
  onStop: () => void;
  onPause: () => void;
  onResume: () => void;
  onCancel: () => void;
  t: TranslationFn;
}

export interface RetryTranscriptionButtonProps {
  show: boolean;
  onRetry: () => void;
  appliedVariant: RecorderVariant;
  retryCount: number;
  maxRetries: number;
  t: TranslationFn;
}

export interface AudioRecoveryPanelProps {
  show: boolean;
  audioUrl: string | null;
  errorMessage: string | null;
  appliedVariant: RecorderVariant;
  retryCount: number;
  maxRetries: number;
  isProcessing: boolean;
  /** The month's allowance is spent, so trying the same step again cannot succeed. */
  limitReached?: boolean;
  onRetry: () => void;
  /** Absent where the microphone is free anyway. */
  onRecordAgain?: () => void;
  onDiscard: () => void;
  /** Save the recording to disk — the last line of defense against losing a thought. */
  onDownload?: () => void;
  t: TranslationFn;
  className?: string;
  titleKey?: string;
  /** Anchored recovery beside a microphone, rather than an ordinary in-flow card. */
  floating?: boolean;
}

export interface RecordingProgressProps {
  isRecording: boolean;
  isPaused: boolean;
  appliedVariant: RecorderVariant;
  formatTime: (seconds: number) => string;
  recordingTime: number;
  maxDuration: number;
  progressPercentage: number;
  isInGracePeriod?: boolean;
  gracePeriodRemaining?: number;
}

export interface ErrorBannerProps {
  errorMessage: string | null;
  appliedVariant: RecorderVariant;
  onClose: () => void;
  t: TranslationFn;
}

export interface AudioLevelIndicatorProps {
  isRecording: boolean;
  isPaused: boolean;
  audioLevel: number;
  t: TranslationFn;
}

export interface SplitRecordButtonProps {
  splitLeft?: ReactNode;
  splitRight?: ReactNode;
  isButtonDisabled: boolean;
  onStart: () => void;
  t: TranslationFn;
  title?: string;
  /** When true, render splitLeft/mic/splitRight as separate rounded buttons with a gap. */
  separate?: boolean;
  /**
   * Drop the record button and let the split control own the whole row — used when the
   * side control expands into a panel and the row must read as that one mode.
   */
  hideRecordButton?: boolean;
}

export interface UseAudioRecorderLifecycleArgs {
  onRecordingComplete: (audioBlob: Blob) => void;
  isProcessing: boolean;
  maxDuration: number;
  onError?: (error: FailureWords) => void;
  disabled: boolean;
  onRetry?: () => void;
  transcriptionError?: FailureWords | null;
  onClearError?: () => void;
  autoStart: boolean;
  hideKeyboardShortcuts: boolean;
  onRecordingStateChange?: (isActive: boolean) => void;
  enableAudioLevelMonitoring?: boolean;
  t: TranslationFn;
}

export interface UseAudioRecorderLifecycleResult {
  recordingTime: number;
  isRecording: boolean;
  isPaused: boolean;
  audioLevel: number;
  isInitializing: boolean;
  isInGracePeriod: boolean;
  gracePeriodRemaining: number;
  recordingState: RecordingState;
  transcriptionErrorMessage: string | null;
  hasStoredAudio: boolean;
  storedAudioUrl: string | null;
  startRecording: () => Promise<void>;
  stopRecording: () => void;
  cancelRecording: () => void;
  pauseRecording: () => void;
  resumeRecording: () => void;
  retryTranscription: () => void;
  recordAgain: () => void;
  discardStoredAudio: () => void;
  downloadStoredAudio: () => void;
  closeError: () => void;
}
