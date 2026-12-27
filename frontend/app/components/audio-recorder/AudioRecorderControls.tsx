import { PauseIcon, PlayIcon, XMarkIcon } from "@heroicons/react/24/solid";
import { useEffect, useRef } from "react";

import { usePanelPosition } from "@/hooks/usePanelPosition";
import { MicFilledIcon } from "@components/Icons";

import {
  AUDIO_TRANSLATION_KEYS,
  CSS_ANIMATIONS,
} from "./constants";

import type {
  AudioLevelIndicatorProps,
  AudioRecoveryPanelProps,
  ErrorBannerProps,
  RecordingBarProps,
  SplitRecordButtonProps,
} from "./types";

const SEGMENT = "flex shrink-0 items-center justify-center border-l border-white/20 transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-current";

/**
 * A RECORDING THAT IS ON IS ONE BAR in the place and of the height of «New recording» (the owner's drawing, 2026-12-26):
 * the wide part stops it and shows the time, its fill is the time spent; pause and cancel stand beside it. The page does not
 * move when a recording starts, pauses or ends.
 */
export const RecordingBar = ({
  isInitializing, isPaused, appliedVariant, formatTime, recordingTime, maxDuration, progressPercentage,
  isInGracePeriod = false, gracePeriodRemaining = 0, height, onStop, onPause, onResume, onCancel, t,
}: RecordingBarProps) => {
  const countdown = isInGracePeriod && gracePeriodRemaining > 0;
  const pauseLabel = t(isPaused ? AUDIO_TRANSLATION_KEYS.RESUME_RECORDING : AUDIO_TRANSLATION_KEYS.PAUSE_RECORDING);
  const compact = appliedVariant === "mini";
  const segmentWidth = compact ? "w-12" : "w-14";
  return (
    <div data-testid="recording-bar" data-paused={isPaused || undefined} style={{ height }}
      className="flex min-h-12 w-full items-stretch overflow-hidden rounded-xl shadow-lg">
      {isInitializing ? (
        <div role="status" className="flex min-w-0 flex-1 items-center justify-center gap-2 bg-amber-700 px-4 font-medium text-white">
          <MicFilledIcon className={`h-5 w-5 shrink-0 ${CSS_ANIMATIONS.PULSE}`} />
          <span className="truncate">{t("audio.initializing")}</span>
        </div>
      ) : (
        <button type="button" onClick={onStop} aria-label={t(AUDIO_TRANSLATION_KEYS.STOP_RECORDING)} title={t(AUDIO_TRANSLATION_KEYS.STOP_RECORDING)}
          className="relative min-w-0 flex-1 overflow-hidden bg-rose-800 px-3 text-white transition-colors hover:bg-rose-900 focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-white">
          <span aria-hidden="true" data-testid="recording-fill"
            className={`absolute inset-y-0 left-0 bg-rose-600 ${isPaused ? "" : "transition-[width] duration-1000 ease-linear motion-reduce:transition-none"}`}
            style={{ width: `${progressPercentage}%` }} />
          <span className={`relative flex h-full items-center ${compact ? "justify-center gap-2.5" : "justify-between gap-4"}`}>
            <span className="flex min-w-0 items-center gap-2.5">
              <span aria-hidden="true" className={`h-3.5 w-3.5 shrink-0 rounded-[3px] bg-white ${isPaused ? "opacity-60" : CSS_ANIMATIONS.PULSE}`} />
              {!compact && <span className="truncate font-medium">{t(AUDIO_TRANSLATION_KEYS.STOP_RECORDING)}</span>}
            </span>
            <span className={compact ? "flex min-w-0 flex-col items-start leading-tight" : "shrink-0"}>
              {compact && <span className="max-w-full truncate text-sm font-medium">{t(AUDIO_TRANSLATION_KEYS.STOP_RECORDING)}</span>}
              {countdown ? (
                <span key={gracePeriodRemaining} className={`font-mono font-bold tabular-nums ${compact ? "text-xs" : "text-xl"} ${CSS_ANIMATIONS.COUNTDOWN_POP}`}>{gracePeriodRemaining}</span>
              ) : (
                <span className={`font-mono tabular-nums ${compact ? "text-xs" : "text-sm"}`}>{formatTime(recordingTime)} / {formatTime(maxDuration)}</span>
              )}
            </span>
          </span>
        </button>
      )}
      {!isInitializing && (
        <button type="button" onClick={isPaused ? onResume : onPause} aria-label={pauseLabel} title={pauseLabel}
          className={`${SEGMENT} ${segmentWidth} text-white ${isPaused ? "bg-green-700 hover:bg-green-800" : "bg-amber-700 hover:bg-amber-800"}`}>
          {isPaused ? <PlayIcon className="h-5 w-5" /> : <PauseIcon className="h-5 w-5" />}
        </button>
      )}
      <button type="button" onClick={onCancel} aria-label={t(AUDIO_TRANSLATION_KEYS.CANCEL_RECORDING)} title={`${t(AUDIO_TRANSLATION_KEYS.CANCEL_RECORDING)} (Esc)`}
        className={`${SEGMENT} ${segmentWidth} bg-gray-100 text-gray-600 hover:bg-gray-200 dark:bg-gray-700 dark:text-gray-200 dark:hover:bg-gray-600`}>
        <XMarkIcon className="h-5 w-5" />
      </button>
    </div>
  );
};

/**
 * NOTHING WAS LOST HERE, AND THE PANEL HAS TO LOOK LIKE IT.
 *
 * It was dressed as an alarm — amber field, warning triangle — for the one moment when the
 * app has just succeeded at its most important job: the dictated thought is on the device and
 * cannot slip away. What actually failed is one step afterwards. So the surface is calm, the
 * mark is a saved microphone rather than a hazard sign, and the words lead with the good news.
 *
 * The actions were four buttons in four colours, each sized by its own text, wrapping to three
 * lines on a narrow card — nothing said which one to press. There is one thing to do (try that
 * step again) and three ways out, so exactly one button is filled and the rest are quiet and
 * equal. Past the monthly limit the filled button is not offered at all: trying again cannot
 * succeed while the limit stands, and offering it is how the panel asked for a pointless click.
 */
export const AudioRecoveryPanel = ({
  show,
  audioUrl,
  errorMessage,
  appliedVariant,
  isProcessing,
  limitReached = false,
  onRetry,
  onRecordAgain,
  onDiscard,
  onDownload,
  t,
  className = "",
  floating = false,
  titleKey = "audio.savedRecording",
}: AudioRecoveryPanelProps) => {
  const panelRef = useRef<HTMLDivElement | null>(null);
  const floats = Boolean(floating && show && audioUrl && errorMessage);
  usePanelPosition(panelRef, floats, className);
  // In a low window on a phone only its first lines were in sight, and the way to try again was under the edge.
  useEffect(() => { if (floats) panelRef.current?.scrollIntoView?.({ block: 'nearest' }); }, [floats]);
  if (!show || !audioUrl || !errorMessage) return null;

  const canRetry = !limitReached && !isProcessing;
  const compact = appliedVariant === "mini";
  const quietAction =
    "inline-flex min-w-fit flex-1 items-center justify-center whitespace-nowrap rounded-xl px-3 py-2.5 text-sm font-medium text-slate-600 ring-1 ring-inset ring-slate-200 transition hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50 dark:text-slate-300 dark:ring-slate-700 dark:hover:bg-slate-800";

  return (
    <div
      className={`${compact ? "p-4" : "p-5"} rounded-2xl border border-slate-200 bg-white shadow-sm dark:border-slate-700 dark:bg-slate-900 ${className}`}
      ref={panelRef}
      data-testid="audio-recovery-panel"
    >
      <div className="flex min-w-0 items-start gap-3">
        <span className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-emerald-50 text-emerald-600 dark:bg-emerald-950/50 dark:text-emerald-300">
          <svg aria-hidden="true" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth={1.8} viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" d="M12 15a3 3 0 0 0 3-3V6a3 3 0 1 0-6 0v6a3 3 0 0 0 3 3Z" />
            <path strokeLinecap="round" strokeLinejoin="round" d="M19 12a7 7 0 0 1-14 0M12 19v3" />
          </svg>
        </span>
        <div className="min-w-0 flex-1">
          <p className="text-sm font-semibold text-slate-900 dark:text-white">{t(titleKey)}</p>
          <p className="mt-0.5 text-sm leading-6 text-slate-500 dark:text-slate-400">{errorMessage}</p>
        </div>
      </div>

      <audio
        controls
        src={audioUrl}
        preload="metadata"
        className="mt-4 h-10 w-full min-w-0"
        aria-label={t("audio.playRecording")}
      />

      {!limitReached && (
        /**
         * Present but refusing is right while the attempt is in flight. Attempts are not counted: «2/3» read as
         * if the third failure would lose the thought (the owner, 2026-12-26), while nothing ever does. Past the limit
         * it is gone instead: it cannot come back this month, and a permanently dead control
         * is a question with no answer.
         */
        <button
          type="button"
          onClick={onRetry}
          disabled={!canRetry}
          className="mt-4 inline-flex w-full items-center justify-center gap-2 rounded-xl bg-blue-600 px-4 py-3 text-sm font-semibold text-white shadow-sm transition hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-50"
          aria-label={t(AUDIO_TRANSLATION_KEYS.RETRY_TRANSCRIPTION)}
        >
          {t(AUDIO_TRANSLATION_KEYS.RETRY_TRANSCRIPTION)}
        </button>
      )}

      <div className="mt-2 flex flex-wrap gap-2">
        {onRecordAgain && <button type="button" onClick={onRecordAgain} disabled={isProcessing} className={quietAction}>
          {t("audio.recordAgain")}
        </button>}
        {onDownload && (
          <button type="button" onClick={onDownload} className={quietAction}>
            {t("audio.downloadRecording")}
          </button>
        )}
        <button type="button" onClick={onDiscard} disabled={isProcessing} className={quietAction}>
          {t("audio.discardRecording")}
        </button>
      </div>
    </div>
  );
};

export const ErrorBanner = ({
  errorMessage,
  appliedVariant,
  onClose,
  t,
}: ErrorBannerProps) => {
  if (!errorMessage) return null;

  return (
    <div className={`${appliedVariant === "mini" ? "p-3" : "p-3"} rounded-lg border border-red-200 bg-red-50 dark:border-red-800 dark:bg-red-900/30`}>
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2 text-red-700 dark:text-red-300">
          <svg className="h-4 w-4" fill="currentColor" viewBox="0 0 20 20">
            <path fillRule="evenodd" d="M18 10a8 8 0 11-16 0 8 8 0 0116 0zm-7 4a1 1 0 11-2 0 1 1 0 012 0zm-1-9a1 1 0 00-1 1v4a1 1 0 102 0V6a1 1 0 00-1-1z" clipRule="evenodd" />
          </svg>
          <span className={`${appliedVariant === "mini" ? "text-sm" : "text-sm"} font-medium`}>{errorMessage}</span>
        </div>
        <button
          type="button"
          onClick={onClose}
          className="rounded-full p-1 text-red-500 transition-colors hover:text-red-700 focus:outline-none focus-visible:ring-2 focus-visible:ring-red-500 focus-visible:ring-offset-2 dark:text-red-400 dark:hover:text-red-200"
          aria-label={t("audio.closeError")}
          title={t("audio.closeError")}
        >
          <svg className="h-4 w-4" fill="currentColor" viewBox="0 0 20 20">
            <path fillRule="evenodd" d="M4.293 4.293a1 1 0 011.414 0L10 8.586l4.293-4.293a1 1 0 111.414 1.414L11.414 10l4.293 4.293a1 1 0 01-1.414 1.414L10 11.414l-4.293 4.293a1 1 0 01-1.414-1.414L8.586 10 4.293 5.707a1 1 0 010-1.414z" clipRule="evenodd" />
          </svg>
        </button>
      </div>
    </div>
  );
};

export const AudioLevelIndicator = ({
  isRecording,
  isPaused,
  audioLevel,
  t,
}: AudioLevelIndicatorProps) => {
  if (!isRecording || isPaused || audioLevel <= 0) return null;

  return (
    <div className="w-full">
      <div className="mt-3">
        <div className="flex items-center gap-2 text-xs text-gray-500 dark:text-gray-400">
          <span className="font-medium">{t("audio.audioLevel")}:</span>
          <div className="h-2 flex-1 overflow-hidden rounded-full bg-gray-200 dark:bg-gray-700">
            <div
              className="h-full bg-gradient-to-r from-green-400 via-yellow-400 to-red-500 transition-all duration-100"
              style={{ width: `${audioLevel}%` }}
            />
          </div>
          <span className="w-8 text-right font-mono">{Math.round(audioLevel)}%</span>
        </div>
      </div>
    </div>
  );
};

export const SplitRecordButton = ({
  splitLeft,
  splitRight,
  isButtonDisabled,
  onStart,
  t,
  title,
  separate = false,
  hideRecordButton = false,
}: SplitRecordButtonProps) => {
  return (
    <div className={separate ? "flex w-full gap-3" : "flex w-full overflow-hidden rounded-xl shadow-lg"}>
      {splitLeft ? (
        <>
          {splitLeft}
          {!separate && !hideRecordButton && <div className="w-px self-stretch bg-white/20" />}
        </>
      ) : null}
      {!hideRecordButton && (
        <button
          type="button"
          onClick={onStart}
          disabled={isButtonDisabled}
          className={`flex-1 bg-green-700 px-6 py-3 font-medium text-white transition-all duration-200 active:scale-[0.98] hover:bg-green-800 focus:outline-none focus-visible:ring-2 focus-visible:ring-green-500 focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-70 disabled:hover:bg-green-700 disabled:active:scale-100 ${separate ? "rounded-xl shadow-lg" : ""}`}
          aria-label={t(AUDIO_TRANSLATION_KEYS.NEW_RECORDING)}
          title={title ?? `${t(AUDIO_TRANSLATION_KEYS.NEW_RECORDING)} (Ctrl+Space)`}
        >
          <div className="flex items-center justify-center">
            <MicFilledIcon className="mr-2 h-5 w-5" />
            {t(AUDIO_TRANSLATION_KEYS.NEW_RECORDING)}
          </div>
        </button>
      )}
      {splitRight ? (
        <>
          {!separate && !hideRecordButton && <div className="w-px self-stretch bg-white/20" />}
          {splitRight}
        </>
      ) : null}
    </div>
  );
};
