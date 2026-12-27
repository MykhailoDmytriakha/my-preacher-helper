"use client";

import { useTranslation } from '@locales/useTranslation';

/**
 * Words on their way into the field beside the microphone, said aloud. To the eye the circle itself says it: blue and
 * turning (`FocusRecorderButton`, `inWork`; the owner, 2026-12-27: «обработку нужно запустить в самом круге»).
 */
export default function DictationInWork({ takes }: { takes: number }) {
  const { t } = useTranslation();
  if (!takes) return null;
  return (
    <div role="status" data-testid="dictation-in-work" className="sr-only">
      {takes === 1 ? t('audio.processingRecording') : t('audio.line.inWork', { number: takes })}
    </div>
  );
}
