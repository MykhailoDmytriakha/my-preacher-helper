"use client";

import { MicrophoneIcon, SignalSlashIcon } from '@heroicons/react/24/outline';
import React from 'react';

import { useTranslation } from '@locales/useTranslation';

import type { QueuedTake } from '@/hooks/useRecordingLine';

const WORDS: Record<QueuedTake['state'], string> = {
  working: 'audio.processingRecording', waiting: 'audio.line.waiting', offline: 'audio.line.offline',
};

/** A dictated note or thought on its way: it stands where what was dictated will appear. */
export default function IncomingTakeRow({ take }: { take: Pick<QueuedTake, 'id' | 'state'> }) {
  const { t } = useTranslation();
  return (
    <div role="status" data-testid={`incoming-take-${take.id}`} data-state={take.state}
      className="flex min-h-14 items-center gap-3 rounded-xl border border-dashed border-violet-300 bg-violet-50/60 px-4 py-3 text-sm text-violet-900 dark:border-violet-700 dark:bg-violet-950/30 dark:text-violet-100">
      {take.state === 'working'
        ? <span aria-hidden="true" className="h-5 w-5 shrink-0 animate-spin rounded-full border-2 border-violet-600 border-t-transparent motion-reduce:animate-none dark:border-violet-300 dark:border-t-transparent" />
        : take.state === 'offline'
          ? <SignalSlashIcon aria-hidden="true" className="h-5 w-5 shrink-0" />
          : <MicrophoneIcon aria-hidden="true" className="h-5 w-5 shrink-0" />}
      <span className="min-w-0 flex-1">{t(WORDS[take.state])}</span>
    </div>
  );
}
