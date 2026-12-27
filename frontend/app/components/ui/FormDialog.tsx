'use client';

import { XMarkIcon } from '@heroicons/react/24/outline';
import React, { useCallback, useId, useLayoutEffect, useRef, useState, type ReactNode, type ButtonHTMLAttributes, type FocusEvent, type RefObject } from 'react';
import { createPortal } from 'react-dom';

import { useDiscardQuestion } from '@/hooks/useConfirm';
import { useModalLayer } from '@/hooks/useModalLayer';
import { CARD_SIDE } from '@/utils/phoneWidth';
import { FORM_COLORS } from '@/utils/themeColors';
import { useTranslation } from '@locales/useTranslation';

import Chip from './Chip';

type FormTone = 'blue' | 'emerald' | 'rose';
interface FormDialogProps {
  title: ReactNode;
  /**
   * A small control beside the title, outside it — the window keeps the title alone as its name for a screen reader
   * (a comment's place and the button that moves it).
   */
  titleAction?: ReactNode;
  /** What `titleAction` opens: a full-width strip right under the title, in the description's place while it is there. */
  titlePanel?: ReactNode;
  /** One action of the whole window in its top right corner, such as deleting what it edits (`DeleteIconButton`). */
  cornerAction?: ReactNode;
  /** Omitted by sheet-shaped dialogs, whose head is the title and nothing else. */
  eyebrow?: string;
  description?: string;
  tone?: FormTone;
  size?: 'standard' | 'compact' | 'wide' | 'form';
  dismissOnBackdrop?: boolean;
  closeDisabled?: boolean;
  onClose: () => void;
  /** A surviving control when this dialog replaces a temporary opener such as a menu item. */
  returnFocusTo?: RefObject<HTMLElement | null>;
  /**
   * THE FOOTER IS THE SHAPE SWITCH, and deliberately so.
   *
   * Given one, this dialog becomes three bands — a head that stays, a middle that
   * scrolls, a foot that stays — and rises from the bottom edge on a phone. Without one
   * it is the single scrolling panel every other caller already uses. Making the shape a
   * separate flag would allow the two nonsense combinations ("bands without a foot",
   * "a foot that scrolls away"), which is exactly the state the sermon forms were in
   * before: the buttons scrolled off the screen and each form grew its own shell to
   * escape that.
   */
  footer?: ReactNode;
  /** Wraps the whole dialog in a form, so a submit button may live in the sticky foot. */
  onSubmit?: (event: React.FormEvent) => void;
  /** For a form that reports missing fields in its own words instead of the browser's bubbles. */
  noValidate?: boolean;
  children: ReactNode;
  /** A separate dismiss action when the footer's Cancel explicitly discards a draft. */
  showCloseButton?: boolean;
  /**
   * The window's layer, when it opens over another window of the app rather than over a page — over the reader's
   * windows and the analysis page (z-[120]) a new sermon stands at z-[130]; as `ReaderSheet` and `BookNavigator` take it.
   */
  layerClassName?: string;
  /**
   * Stepped aside while the page under it is used for the window's own sake — a comment's verses chosen in the reader
   * (case 2026-10-12-block-diagram, phase 9): out of sight and no longer a window over the page (no held page, no Escape,
   * no ring for Tab), yet kept, with everything typed in it, until it comes back.
   */
  away?: boolean;
  /**
   * The window holds words not yet saved: every way out — ✕, Escape, a press beside it, the browser's Back — asks before
   * they go (`useDiscardQuestion`); Back runs that same close policy through the registry's modal history. Pass a plain `onClose`: the
   * question is this window's (BUG-20261101-browser-back-closes-window-unasked).
   */
  unsaved?: boolean;
}

const WIDTH_BY_SIZE: Record<NonNullable<FormDialogProps['size']>, string> = {
  compact: 'sm:max-w-md',
  form: 'sm:max-w-[560px]',
  standard: 'sm:max-w-2xl',
  wide: 'sm:max-w-4xl',
};

function revealSheetFocus({ currentTarget, target }: FocusEvent<HTMLDivElement>) {
  // The modal's Tab wrap moves focus with preventScroll; the short sheet owns the reveal.
  if (currentTarget.contains(target) && target.matches(':focus-visible')) {
    target.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
  }
}

/** The part of the screen the keyboard leaves free, for a window that fills it; `body` holds the field to keep in sight. */
export function useSheetViewport(active: boolean, body: RefObject<HTMLDivElement | null>) {
  const [visible, setVisible] = useState<{ top: number; height: number } | null>(null);

  useLayoutEffect(() => {
    const viewport = window.visualViewport;
    if (!active || !viewport) return;
    const fit = () => {
      const { height, offsetTop, scale } = viewport;
      // Account for zoom before comparing the two viewports. Zoom alone belongs to native browser panning.
      const occluded = height > 0 && height * scale < window.innerHeight - 1;
      setVisible(occluded ? { top: offsetTop, height } : null);
    };
    fit();
    viewport.addEventListener('resize', fit);
    viewport.addEventListener('scroll', fit);
    window.addEventListener('resize', fit);
    return () => {
      viewport.removeEventListener('resize', fit);
      viewport.removeEventListener('scroll', fit);
      window.removeEventListener('resize', fit);
    };
  }, [active]);

  const height = active ? visible?.height : undefined;
  useLayoutEffect(() => {
    if (height === undefined) return;
    const field = document.activeElement;
    // The input may have been shown before its scroll area shrank, without a new focus event.
    if (field instanceof HTMLElement && body.current?.contains(field)) {
      field.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
    }
  }, [height, body]);

  return active && visible ? {
    // The shade goes on under what covers the window's foot: over a hardware keyboard's bar the page would show through.
    style: { top: visible.top, bottom: 'auto', height: visible.height, boxShadow: `0 ${visible.height}px rgb(0 0 0 / 0.5)` },
    onFocus: revealSheetFocus,
  } : undefined;
}

/**
 * A STRIP OPENED UNDER THE TITLE COMES OUT RIGHT WHERE IT WAS PRESSED (the owner, 2026-12-25): a centred window grows both
 * ways, and its title would go up from under the finger. The window keeps its top instead, as far as there is room below.
 * A sheet that stands on the screen's bottom has none, and grows up as before.
 */
function useTopHeld(panel: RefObject<HTMLDivElement | null>, open: boolean): number {
  const [margin, setMargin] = useState(0);
  const topBefore = useRef<number | null>(null);
  useLayoutEffect(() => {
    const box = panel.current?.getBoundingClientRect();
    if (!open && box) topBefore.current = box.top;
  });
  useLayoutEffect(() => {
    const dialog = panel.current;
    const layer = dialog?.parentElement;
    if (!open || !dialog || !layer || topBefore.current === null) { setMargin(0); return undefined; }
    const box = dialog.getBoundingClientRect();
    const room = layer.getBoundingClientRect().bottom - Number.parseFloat(getComputedStyle(layer).paddingBottom || '0') - box.bottom;
    // A margin above a centred box moves it down by half of itself.
    setMargin(2 * Math.max(0, Math.min(topBefore.current - box.top, room)));
    // The screen turned or resized: the room measured is gone, and the window is centred again.
    const forget = () => setMargin(0);
    window.addEventListener('resize', forget);
    return () => window.removeEventListener('resize', forget);
  }, [open, panel]);
  return margin;
}

/** Presentation only: submission, draft retention and dismissal belong to the caller. */
export default function FormDialog({ title, titleAction, titlePanel, cornerAction, eyebrow, description, tone = 'blue', size, dismissOnBackdrop = false, closeDisabled = false, onClose, returnFocusTo, footer, onSubmit, noValidate, children, showCloseButton = false, layerClassName, away = false, unsaved = false }: FormDialogProps) {
  const { t } = useTranslation();
  const titleId = useId();
  const descriptionId = useId();
  /*
   * What being a modal window means — holding the page still, answering Escape, knowing
   * whether it is the topmost — is one rule for every window in the app (`useModalLayer`).
   * This dialog is simply one of its callers.
   */
  const { askBeforeDiscard, discardDialog } = useDiscardQuestion();
  const close = useCallback(() => { void askBeforeDiscard(unsaved, onClose); }, [askBeforeDiscard, onClose, unsaved]);
  const layer = useModalLayer({ onClose: close, closeDisabled, returnFocusTo, active: !away });
  const banded = footer !== undefined;
  const bodyRef = useRef<HTMLDivElement>(null);
  const sheetViewport = useSheetViewport(banded && !away, bodyRef);
  // Keep the same scrolling body as the keyboard opens. If the fixed bands leave
  // less than one field's worth of space, the panel can also scroll to reach them.
  const bodyHeight = sheetViewport ? 'min-h-20' : 'min-h-0';
  const panelOverflow = sheetViewport ? 'overflow-y-auto overscroll-contain' : 'overflow-hidden';
  const panelRef = useRef<HTMLDivElement>(null);
  const heldMargin = useTopHeld(panelRef, Boolean(titlePanel));
  const width = WIDTH_BY_SIZE[size ?? (banded ? 'form' : 'standard')];

  const described = Boolean(description && !titlePanel);
  const headRow = (
    <div className="flex items-start justify-between gap-4">
      <div className="min-w-0">
        {eyebrow && <Chip tone={tone} size="sm">{eyebrow}</Chip>}
        {titleAction ? (
          <div className="flex items-center gap-1">
            <h2 id={titleId} className={`min-w-0 break-words font-bold text-gray-900 dark:text-gray-100 ${banded ? 'text-lg' : 'mt-2 text-2xl'}`}>{title}</h2>
            {titleAction}
          </div>
        ) : (
          <h2 id={titleId} className={`break-words font-bold text-gray-900 dark:text-gray-100 ${banded ? 'text-lg' : 'mt-2 text-2xl'}`}>{title}</h2>
        )}
        {described && <p id={descriptionId} className="mt-1 text-sm text-gray-500 dark:text-gray-400">{description}</p>}
      </div>
      {(cornerAction || !banded || showCloseButton) && (
        <div className="-my-1 -mr-2 flex shrink-0 items-center gap-1">
          {cornerAction}
          {(!banded || showCloseButton) && (
            <button type="button" onClick={close} aria-label={t('common.close')} disabled={closeDisabled}
              className="shrink-0 rounded-xl p-2 text-gray-500 hover:bg-gray-100 disabled:cursor-not-allowed disabled:opacity-50 dark:text-gray-400 dark:hover:bg-gray-800">
              <XMarkIcon className="h-6 w-6" />
            </button>
          )}
        </div>
      )}
    </div>
  );
  const head = titlePanel ? <>{headRow}<div className="mt-3">{titlePanel}</div></> : headRow;

  if (banded) {
    const bands = (
      <div className="flex min-h-0 flex-col">
        <div className={`shrink-0 border-b border-gray-200 ${CARD_SIDE[5]} py-3 dark:border-gray-800 sm:py-4`}>{head}</div>
        <div ref={bodyRef} className={`${bodyHeight} flex-1 space-y-6 overflow-y-auto ${CARD_SIDE[5]} py-4 sm:py-5`}>{children}</div>
        <div className={`shrink-0 border-t border-gray-200 ${CARD_SIDE[5]} py-3 dark:border-gray-800 sm:py-4`}>{footer}</div>
      </div>
    );
    return createPortal(
      <div {...layer} hidden={away} className={`fixed inset-0 ${layerClassName ?? 'z-[110]'} flex items-end justify-center overscroll-contain bg-black/50 p-0 sm:items-center sm:p-4 ${away ? 'hidden' : ''}`}
        style={sheetViewport?.style}
        onClick={event => { if (dismissOnBackdrop && !closeDisabled && event.target === event.currentTarget) close(); }}>
        <div role="dialog" aria-modal="true" aria-labelledby={titleId} aria-describedby={described ? descriptionId : undefined}
          ref={panelRef} style={heldMargin ? { marginTop: heldMargin } : undefined}
          onClick={event => event.stopPropagation()} onFocus={sheetViewport?.onFocus}
          className={`flex max-h-[min(92vh,100%)] w-full flex-col rounded-t-2xl bg-gray-50 shadow-xl dark:bg-gray-900 sm:max-h-[min(85vh,100%)] sm:rounded-2xl ${panelOverflow} ${width}`}>
          {onSubmit ? <form onSubmit={onSubmit} noValidate={noValidate} className="flex min-h-0 flex-col">{bands}</form> : bands}
        </div>
        {discardDialog}
      </div>, document.body,
    );
  }

  return createPortal(
    <div {...layer} hidden={away} className={`fixed inset-0 ${layerClassName ?? 'z-[100]'} flex items-center justify-center overscroll-contain bg-black/50 backdrop-blur-sm sm:px-4 ${away ? 'hidden' : ''}`}
      onClick={event => { if (dismissOnBackdrop && !closeDisabled && event.target === event.currentTarget) close(); }}>
      <div role="dialog" aria-modal="true" aria-labelledby={titleId} aria-describedby={described ? descriptionId : undefined}
        className={`flex h-[100dvh] w-full flex-col overflow-hidden border border-gray-200/70 bg-white shadow-2xl dark:border-gray-800 dark:bg-gray-900 sm:h-auto sm:max-h-[85vh] sm:rounded-2xl ${width}`}>
        <div className={`h-1 w-full shrink-0 bg-gradient-to-r ${FORM_COLORS[tone].gradient}`} />
        <div className={`min-h-0 flex-1 overflow-y-auto py-5 sm:py-7 ${CARD_SIDE[7]}`}>
          {head}
          {children}
        </div>
      </div>
      {discardDialog}
    </div>, document.body,
  );
}

interface FormButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  tone?: FormTone;
  variant?: 'primary' | 'secondary';
}

export function FormButton({ tone = 'blue', variant = 'primary', className = '', ...props }: FormButtonProps) {
  const appearance = variant === 'secondary'
    ? 'border border-gray-200 px-4 text-gray-700 hover:bg-gray-50 disabled:cursor-not-allowed disabled:opacity-50 dark:border-gray-700 dark:text-gray-200 dark:hover:bg-gray-800'
    : `px-5 text-white shadow-sm disabled:opacity-60 ${FORM_COLORS[tone].action}`;
  return <button type="button" className={`inline-flex items-center justify-center gap-2 rounded-xl py-3 text-sm font-semibold transition ${appearance} ${className}`} {...props} />;
}

interface DeleteConfirmationActionsProps {
  onCancel: () => void;
  cancelLabel: string;
  onConfirm: () => void;
  confirmLabel: string;
  confirmDisabled: boolean;
}

export function DeleteConfirmationActions({
  onCancel, cancelLabel, onConfirm, confirmLabel, confirmDisabled,
}: DeleteConfirmationActionsProps) {
  return (
    <div className="flex flex-wrap justify-end gap-3">
      <FormButton variant="secondary" onClick={onCancel}>{cancelLabel}</FormButton>
      <button type="button" disabled={confirmDisabled}
        className="rounded-lg bg-red-600 px-4 py-2 text-white disabled:opacity-50" onClick={onConfirm}>
        {confirmLabel}
      </button>
    </div>
  );
}

interface FormActionsProps {
  onCancel: () => void;
  cancelLabel: string;
  submitLabel: string;
  saving: boolean;
  submitDisabled?: boolean;
  cancelDisabled?: boolean;
  savingLabel?: string;
  tone?: FormTone;
  /** Cancel would throw away changes made here: it asks first (`useDiscardQuestion`). */
  unsaved?: boolean;
}

export function FormActions({ onCancel, cancelLabel, submitLabel, saving, submitDisabled = false, cancelDisabled = false, savingLabel, tone = 'blue', unsaved = false }: FormActionsProps) {
  const { t } = useTranslation();
  const { askBeforeDiscard, discardDialog } = useDiscardQuestion();
  return (
    /*
     * One line on a phone too: one under the other, the two buttons took a sixth of the screen from the fields. The
     * columns are fixed there, so a longer word moves nothing; the wider one is for the action.
     */
    <div className="grid grid-cols-[minmax(0,2fr)_minmax(0,3fr)] gap-3 sm:flex sm:justify-end sm:pt-2">
      {/*
        CANCEL STAYS LIVE WHILE A SAVE RUNS, on purpose (frozen by `FormDialog.test.tsx`): the
        person may always walk away from a dialog, and the write has its own recovery if it
        lands afterwards. Only the caller may shut it, through `cancelDisabled`.
      */}
      <FormButton variant="secondary" onClick={() => { void askBeforeDiscard(unsaved, onCancel); }} disabled={cancelDisabled}>
        {cancelLabel}
      </FormButton>
      {/*
        THE ROOM FOR "SAVING…" IS TAKEN BEFORE IT IS NEEDED. Otherwise the button grows the
        moment it is pressed and shoves Cancel out from under the finger going for it.
      */}
      <FormButton
        type="submit"
        tone={tone}
        disabled={saving || submitDisabled}
        aria-busy={saving}
        className="sm:min-w-[9.5rem]"
      >
        {saving && (
          <span
            className="h-4 w-4 animate-spin rounded-full border-2 border-white/80 border-b-transparent"
            aria-hidden="true"
          />
        )}
        <span>{saving ? savingLabel ?? t('common.saving') : submitLabel}</span>
      </FormButton>
      {discardDialog}
    </div>
  );
}
