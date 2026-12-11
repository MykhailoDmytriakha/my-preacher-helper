"use client";

import { useEffect, useState } from 'react';

import { EngineCreateSermonModal } from '@/components/sermon/EngineCreateSermonModal';
import { SERMON_ACTION } from '@/utils/themeColors';
import { PlusIcon } from "@components/Icons";
import { useTranslation } from '@locales/useTranslation';

interface AddSermonModalProps {
  onCancel?: () => void;
  preSelectedSeriesId?: string;
  isOpen?: boolean;
  onClose?: () => void;
  showTriggerButton?: boolean;
  allowPlannedDate?: boolean;
  /** Called with the new sermon's id once the engine holds it on this device. */
  onCreated?: (sermonId: string) => void;
  /** Raised while this modal is on screen, for whoever renders what it covers. */
  onOpenChange?: (isOpen: boolean) => void;
}

const NEW_SERMON_KEY = 'addSermon.newSermon';

/** Delivery belongs to the engine: the stage owns the new id, typing and the series choice. */
export default function AddSermonModal({ isOpen, onClose, onCancel, showTriggerButton = true, allowPlannedDate = false,
  preSelectedSeriesId, onCreated, onOpenChange }: AddSermonModalProps) {
  const { t } = useTranslation();
  const [internalOpen, setInternalOpen] = useState(false);
  const open = isOpen ?? internalOpen;
  const close = onClose ?? onCancel ?? (() => setInternalOpen(false));
  useEffect(() => { onOpenChange?.(open); }, [open, onOpenChange]);
  return <>
    {showTriggerButton && <button type="button" onClick={() => setInternalOpen(true)}
      className={`inline-flex min-h-10 min-w-10 items-center justify-center gap-2 rounded-lg px-3 py-2 text-sm font-semibold shadow-sm sm:px-4 ${SERMON_ACTION} transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 focus-visible:ring-offset-2 focus-visible:ring-offset-white dark:focus-visible:ring-blue-400 dark:focus-visible:ring-offset-gray-900`} aria-label={t(NEW_SERMON_KEY)}>
      <PlusIcon className="h-4 w-4" /><span className="hidden sm:inline">{t(NEW_SERMON_KEY)}</span>
    </button>}
    {open && <EngineCreateSermonModal preSelectedSeriesId={preSelectedSeriesId} allowPlannedDate={allowPlannedDate}
      onClose={close} onQueued={(sermonId) => { close(); onCreated?.(sermonId); }} />}
  </>;
}
