'use client';

import { useState, useEffect, useRef } from "react";
import { createPortal } from "react-dom";

import FeedbackForm from "@/components/navigation/FeedbackForm";
import "@locales/i18n";
import { useDiscardQuestion } from '@/hooks/useConfirm';
import { useModalLayer } from '@/hooks/useModalLayer';
import { CARD_SIDE } from '@/utils/phoneWidth';
import { useTranslation } from "@locales/useTranslation";

interface FeedbackModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSubmit: (text: string, type: string, images: string[], diagnostics?: Record<string, unknown>) => Promise<boolean | void>;
}

export default function FeedbackModal({ isOpen, onClose, onSubmit }: FeedbackModalProps) {
  // Words typed here are asked about before they go: Escape, Back, the press beside the window, ✕ and «Cancel» all come through this.
  const { askBeforeDiscard, discardDialog } = useDiscardQuestion();
  const controller = useRef({ dirty: false, busy: false, forget: () => undefined as void });
  // While the letter is being sent the window stays: a refused letter must find its words here.
  const leave = () => {
    if (controller.current.busy) return;
    void askBeforeDiscard(controller.current.dirty, () => { if (controller.current.busy) return; controller.current.forget(); onClose(); });
  };
  /* Holds the page still and answers Escape — one rule for every window (`useModalLayer`). */
  const layer = useModalLayer({ onClose: leave, active: isOpen });
  const { t } = useTranslation();
  const [mounted, setMounted] = useState(false);

  useEffect(() => {
    setMounted(true);
    return () => setMounted(false);
  }, []);

  if (!isOpen) return null;

  const modalContent = (
    <div {...layer} className="fixed inset-0 z-50 overflow-y-auto overscroll-contain" aria-labelledby="feedback-modal" role="dialog" aria-modal="true">
      <div className="flex items-center justify-center min-h-screen p-4">
        {/* Modal backdrop */}
        <div className="fixed inset-0 bg-black bg-opacity-40 transition-opacity" aria-hidden="true" onClick={leave}></div>

        {/* Modal content */}
        <div className={`relative bg-white dark:bg-gray-800 rounded-lg shadow-xl max-w-md w-full py-6 ${CARD_SIDE[6]}`}>
          <div className="flex justify-between items-center mb-4">
            <h3 className="text-lg font-semibold text-gray-900 dark:text-white" suppressHydrationWarning={true}>
              {t('feedback.title') || 'Send Feedback'}
            </h3>
            <button
              type="button"
              className="text-gray-400 hover:text-gray-500 focus:outline-none"
              onClick={leave}
            >
              <span className="sr-only">Close</span>
              <svg className="h-6 w-6" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
              </svg>
            </button>
          </div>

          {/*
            The viewer button used to live here. It promised an action on the feedback and
            delivered a wall of JSON to copy by hand; the form now attaches that report
            itself, through a checkbox beside the other attachments. The viewer remains
            where it is genuinely a viewer — next to a freshness warning someone is
            looking at.
          */}
          <FeedbackForm onSubmit={onSubmit} onCancel={leave} controller={controller} />
          {discardDialog}
        </div>
      </div>
    </div>
  );

  if (mounted) {
    return createPortal(modalContent, document.body);
  }
  return null;
} 