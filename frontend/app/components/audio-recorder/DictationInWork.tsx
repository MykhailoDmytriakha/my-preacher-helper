"use client";

import { useTranslation } from '@locales/useTranslation';

/** Words on their way into the field beside the microphone, which is free meanwhile. */
export default function DictationInWork({ takes, className = '' }: { takes: number; className?: string }) {
  const { t } = useTranslation();
  if (!takes) return null;
  return (
    <div role="status" data-testid="dictation-in-work" className={`flex items-center gap-2 text-xs text-gray-600 dark:text-gray-300 ${className}`}>
      <span aria-hidden="true" className="h-3.5 w-3.5 shrink-0 animate-spin rounded-full border-2 border-current border-t-transparent motion-reduce:animate-none" />
      <span>{takes === 1 ? t('audio.processingRecording') : t('audio.line.inWork', { number: takes })}</span>
    </div>
  );
}
