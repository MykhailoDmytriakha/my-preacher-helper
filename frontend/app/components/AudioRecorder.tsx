"use client";

import { useCallback, useLayoutEffect, useMemo, useRef } from "react";

import "@locales/i18n";

import { useRecordingDiscard } from '@/hooks/useRecordingDiscard';
import { getAudioRecordingDuration } from "@/utils/audioRecorderConfig";
import { useTranslation } from "@locales/useTranslation";

import {
  AudioLevelIndicator,
  AudioRecoveryPanel,
  ErrorBanner,
  RecordingBar,
  SplitRecordButton,
} from "./audio-recorder/AudioRecorderControls";
import { useAudioRecorderLifecycle } from "./audio-recorder/useAudioRecorderLifecycle";
import { useResponsiveRecorderVariant } from "./audio-recorder/useResponsiveRecorderVariant";

import type { AudioRecorderProps } from "./audio-recorder/types";

export const AudioRecorder = ({
  onRecordingComplete,
  isProcessing = false,
  maxDuration = getAudioRecordingDuration(),
  onError,
  disabled = false,
  title,
  className = "",
  onRetry,
  transcriptionError,
  transcriptionLimitReached = false,
  onClearError,
  onDiscardRecording,
  variant = "standard",
  autoStart = false,
  hideKeyboardShortcuts = false,
  onRecordingStateChange,
  splitLeft,
  splitRight,
  splitSeparate,
  hideRecordButton = false,
  enableAudioLevelMonitoring = true,
}: AudioRecorderProps) => {
  const { t } = useTranslation();
  const appliedVariant = useResponsiveRecorderVariant(variant);
  const shouldEnableAudioLevelMonitoring = enableAudioLevelMonitoring && appliedVariant === 'standard';
  const {
    recordingTime,
    isRecording,
    isPaused,
    audioLevel,
    isInitializing,
    isInGracePeriod,
    gracePeriodRemaining,
    recordingState,
    transcriptionErrorMessage,
    hasStoredAudio,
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
  } = useAudioRecorderLifecycle({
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
    enableAudioLevelMonitoring: shouldEnableAudioLevelMonitoring,
    t,
  });

  const formatTime = useCallback((seconds: number) => {
    const mins = Math.floor(seconds / 60);
    const secs = seconds % 60;
    return `${mins}:${secs.toString().padStart(2, "0")}`;
  }, []);

  const progressPercentage = useMemo(
    () => Math.min(100, (recordingTime / maxDuration) * 100),
    [maxDuration, recordingTime]
  );

  const isButtonDisabled = disabled || isProcessing || isInitializing || recordingState === "processing";
  const { discardSource, isDiscarding } = useRecordingDiscard({
    source: storedAudioUrl, discard: onDiscardRecording, clear: discardStoredAudio, onError,
    blocked: isProcessing || disabled || recordingState !== 'idle',
  });

  const shouldShowRecovery = Boolean(transcriptionErrorMessage && hasStoredAudio && storedAudioUrl);
  // The bar of a recording takes the height of the row it replaces, so nothing below moves.
  const idleRow = useRef<HTMLDivElement | null>(null);
  const idleHeight = useRef(0);
  useLayoutEffect(() => { if (idleRow.current) idleHeight.current = idleRow.current.offsetHeight; });
  const isIdle = recordingState === "idle";

  return (
    <div data-active-recorder={!isIdle || undefined} className={`space-y-4 ${className} ${appliedVariant === "mini" ? "space-y-3" : ""}`}>
      {isRecording || isInitializing ? (
        <RecordingBar
          height={idleHeight.current || undefined}
          isInitializing={isInitializing}
          isPaused={isPaused}
          appliedVariant={appliedVariant}
          formatTime={formatTime}
          recordingTime={recordingTime}
          maxDuration={maxDuration}
          progressPercentage={progressPercentage}
          isInGracePeriod={isInGracePeriod}
          gracePeriodRemaining={gracePeriodRemaining}
          onStop={stopRecording}
          onPause={pauseRecording}
          onResume={resumeRecording}
          onCancel={cancelRecording}
          t={t}
        />
      ) : (
        // Between «Stop» and the finished audio, a moment, it stands the same and cannot be pressed.
        <div ref={idleRow}>
        <SplitRecordButton
          splitLeft={splitLeft}
          splitRight={splitRight}
          isButtonDisabled={isButtonDisabled || isDiscarding}
          onStart={startRecording}
          t={t}
          title={title}
          separate={splitSeparate}
          hideRecordButton={hideRecordButton}
        />
        </div>
      )}

      <AudioRecoveryPanel
        limitReached={transcriptionLimitReached}
        show={shouldShowRecovery}
        audioUrl={storedAudioUrl}
        errorMessage={transcriptionErrorMessage}
        appliedVariant={appliedVariant}
        isProcessing={isProcessing || isDiscarding || disabled || recordingState !== "idle"}
        onRetry={retryTranscription}
        onRecordAgain={recordAgain}
        onDiscard={() => { void discardSource(); }}
        onDownload={downloadStoredAudio}
        t={t}
      />

      <ErrorBanner
        errorMessage={shouldShowRecovery ? null : transcriptionErrorMessage}
        appliedVariant={appliedVariant}
        onClose={closeError}
        t={t}
      />

      {shouldEnableAudioLevelMonitoring ? (
        <AudioLevelIndicator
          isRecording={isRecording}
          isPaused={isPaused}
          audioLevel={audioLevel}
          t={t}
        />
      ) : null}
    </div>
  );
};
