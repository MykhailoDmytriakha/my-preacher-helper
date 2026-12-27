import { toast } from 'sonner';

import DictationInWork from '@/components/audio-recorder/DictationInWork';
import RecordingDraftBanner from '@/components/audio-recorder/RecordingDraftBanner';
import { FocusRecorderButton } from '@/components/FocusRecorderButton';
import { sayFailure } from '@/utils/actionFailureMessage';
import { useTranslation } from '@locales/useTranslation';

import type { useTextDictation } from '@/hooks/useTextDictation';

interface ThoughtTextHeaderProps {
  dictation: ReturnType<typeof useTextDictation>;
  saving: boolean;
  readOnly?: boolean;
  showDictation?: boolean;
  labelKey?: string;
}

export function ThoughtTextHeader({ dictation, saving, readOnly = false, showDictation = true, labelKey = 'editThought.textLabel' }: ThoughtTextHeaderProps) {
  const { t } = useTranslation();
  // Not disabled by the connection icon (owner, 2026-10-10): a recording that cannot be sent says so
  // when it is sent, like any request — the icon only shows.
  const disabled = readOnly || dictation.transcriptionBlocked;
  // Named by whichever allowance actually ran out — dictation spends two.
  const quotaLabel = dictation.blockedLabelKey ? t(dictation.blockedLabelKey) : undefined;
  return <><div className="flex min-h-[48px] flex-wrap items-center justify-between gap-3">
    <label className="text-sm font-medium text-gray-700 dark:text-gray-300">{t(labelKey)}</label>
    {showDictation && <div className={`flex items-center gap-2 transition-opacity duration-300 ${disabled ? 'opacity-40 grayscale' : ''}`}
      aria-disabled={disabled} title={quotaLabel}>
      <span className="whitespace-nowrap text-xs text-gray-500 dark:text-gray-400">{t('editThought.appendDictation')}</span>
      <div className="relative flex h-12 w-12 shrink-0 items-center justify-center">
        <FocusRecorderButton key={dictation.recordingKey} size="small" onRecordingComplete={dictation.complete} failedAudio={dictation.failedAudio} onRecordingStateChange={dictation.setIsRecording}
          disabled={saving || disabled} title={quotaLabel} transcriptionError={dictation.error} onRetry={dictation.retry} onClearError={dictation.clear} onDiscardRecording={dictation.discard}
          onError={words => toast.error(sayFailure(words, t))} />
      </div>
    </div>}
  </div>
  <DictationInWork takes={dictation.inWork} className="justify-end" />
  {dictation.recordingContext && <RecordingDraftBanner
    context={dictation.recordingContext.context} contextId={dictation.recordingContext.contextId}
    onResend={(_blob, draft) => dictation.recover(draft)}
    excludeDraftIds={dictation.appliedDraftIds}
    isProcessing={saving || dictation.isProcessing || dictation.isRecording}
    resendDisabled={dictation.transcriptionBlocked} />}
  </>;
}
