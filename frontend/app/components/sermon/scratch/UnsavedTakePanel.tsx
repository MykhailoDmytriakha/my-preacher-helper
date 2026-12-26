"use client";

import React, { useEffect, useState } from 'react';

import { AudioRecoveryPanel } from '@/components/audio-recorder/AudioRecorderControls';
import { buildRecordingFilename, downloadBlobToDevice } from '@/utils/audioFormatUtils';
import { useTranslation } from '@locales/useTranslation';

/** A take the device refused to keep: its audio lives only on this screen, so it can be heard, downloaded or saved again. */
export default function UnsavedTakePanel({ blob, onRetry, onDiscard }: { blob: Blob; onRetry: () => void; onDiscard: () => void }) {
  const { t } = useTranslation();
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    const created = URL.createObjectURL(blob);
    setUrl(created);
    return () => URL.revokeObjectURL(created);
  }, [blob]);
  return <AudioRecoveryPanel show titleKey="audio.draft.unsavedTitle" audioUrl={url} errorMessage={t('audio.draft.saveFailed')} appliedVariant="standard"
    retryCount={0} maxRetries={3} isProcessing={false} onRetry={onRetry} onDiscard={onDiscard}
    onDownload={() => downloadBlobToDevice(blob, buildRecordingFilename(blob.type))} t={t} className="mt-2" />;
}
