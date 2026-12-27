"use client";

import { useCallback, useMemo } from "react";

import "@locales/i18n";

import { useRecordingDiscard } from '@/hooks/useRecordingDiscard';
import { getAudioRecordingDuration } from "@/utils/audioRecorderConfig";
import { useTranslation } from "@locales/useTranslation";

import {
  AudioLevelIndicator,
  AudioRecoveryPanel,
  ErrorBanner,
  MainRecordButton,
  RecordingActionButtons,
  RecordingProgress,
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

  // A reason not to start (the allowance ran out meanwhile) never takes «Stop» away from a recording that is on.
  const isButtonDisabled = (disabled && !isRecording) || isProcessing || isInitializing || recordingState === "processing";
  const { discardSource, isDiscarding } = useRecordingDiscard({
    source: storedAudioUrl, discard: onDiscardRecording, clear: discardStoredAudio, onError,
    blocked: isProcessing || disabled || recordingState !== 'idle',
  });

  const shouldShowRecovery = Boolean(transcriptionErrorMessage && hasStoredAudio && storedAudioUrl);
  const isIdle = recordingState === "idle";

  return (
    <div data-active-recorder={!isIdle || undefined} className={`space-y-4 ${className} ${appliedVariant === "mini" ? "space-y-3" : ""}`}>
      {(splitLeft || splitRight) && isIdle ? (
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
      ) : (
        <div
          className={
            appliedVariant === "mini"
              ? "flex flex-col gap-3"
              : "flex w-full flex-col items-start gap-4 sm:flex-row sm:items-center"
          }
        >
          <MainRecordButton
            show={!isRecording || appliedVariant === "standard"}
            appliedVariant={appliedVariant}
            isRecording={isRecording}
            isPaused={isPaused}
            isButtonDisabled={isButtonDisabled || isDiscarding}
            recordingState={recordingState}
            onStart={startRecording}
            onStop={stopRecording}
            t={t}
            title={title}
          />

          <RecordingActionButtons
            isRecording={isRecording}
            isInitializing={isInitializing}
            isPaused={isPaused}
            appliedVariant={appliedVariant}
            onStop={stopRecording}
            onPause={pauseRecording}
            onResume={resumeRecording}
            onCancel={cancelRecording}
            t={t}
          />

          <RecordingProgress
            isRecording={isRecording}
            isPaused={isPaused}
            appliedVariant={appliedVariant}
            formatTime={formatTime}
            recordingTime={recordingTime}
            maxDuration={maxDuration}
            progressPercentage={progressPercentage}
            isInGracePeriod={isInGracePeriod}
            gracePeriodRemaining={gracePeriodRemaining}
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
