'use client';

import { useCallback, useEffect, useMemo, useRef } from 'react';

import { useDiscardQuestion } from '@/hooks/useConfirm';
import { useDurableDraft } from '@/hooks/useDurableDraft';
import { useAuth } from '@/providers/AuthProvider';
import { newClientId } from '@/utils/clientId';
import { serializeContent } from '@/utils/contentFingerprint';
import { clearDraft, draftKey } from '@/utils/durableDraft';

import type { ReactElement } from 'react';

/**
 * WORDS TYPED IN A WINDOW THAT KEEPS THEM ONLY IN THE COMPONENT, kept on the device until the write is accepted.
 *
 * One hook for every such window (a prayer's answer, update and form, the feedback form, a new question, basis, theme or
 * group), over the same `useDurableDraft` and `UnsavedDraftOffer` the notes and comments use. Nothing here is a second
 * store: the key holds the owner, the place (which kind of window) and the record it is about, so the draft of one account is
 * never found by another, and the draft of one prayer never offered on another.
 *
 *  - It is WRITTEN while the person types (coalesced), and on `pagehide` / `visibilitychange`.
 *  - It is OFFERED when the window opens again, never put into a field by itself and never over what is typed now: `restore`
 *    asks first when the window already holds words of its own.
 *  - It leaves ONLY when the write was accepted (`saved`), when the person throws the offer away (`discard`), or when he
 *    confirms in the close question that the words may go (`forget`). A refused write, a failed save, a key change or an empty
 *    field never delete it.
 *  - Two tabs write under two keys of one place and record: the later edit is offered first, nothing is merged.
 */
export interface WindowDraftOptions<T> {
  /** Which kind of window: a stable word such as `prayer-answer`. */
  place: string;
  /** The record the window is about (a prayer's id, a theme's id), or `new` for a window that makes one. */
  record: string;
  /** What the window holds now, as one plain value. */
  value: T;
  /** What the window opened with: words equal to it are never written. */
  opening: T;
  /** False while the window cannot yet be typed in. */
  enabled?: boolean;
}

export interface WindowDraft<T> {
  /** The words kept from last time, or null. Read once for this opening; they never change under the person. */
  offered: T | null;
  /** Put the offered words into the window through `apply`; asks first when the window already holds other words. */
  restore: (apply: (value: T) => void) => void;
  /** The person threw the offered words away. */
  discard: () => void;
  /** The write of `value` was accepted: this draft, and an offered copy of the same words, are done. Never call it on a refusal. */
  saved: (value?: T) => void;
  /** The person confirmed that the typed words may go: this window's own copy is removed, and not written again on leaving. */
  forget: () => void;
  /** The question «replace what you typed?»: render it once inside the window. */
  dialog: ReactElement;
}

export function useWindowDraft<T>({ place, record, value, opening, enabled = true }: WindowDraftOptions<T>): WindowDraft<T> {
  const { user } = useAuth();
  const uid = user?.uid ?? null;
  const writerId = useMemo(() => newClientId(), []);
  const { askBeforeDiscard, discardDialog } = useDiscardQuestion();
  const aggregate = `window:${place}`;
  const draft = useDurableDraft<T>({ uid, docId: record, aggregate, writerId, value, enabled: enabled && Boolean(uid) });
  // No explicit `confirmedValue`: with one the hook would put the opening back as «confirmed» on every render and undo `saved`, and the
  // window closing after an accepted write would write its words again as unsent. The first value shown is the opening.
  const valueRef = useRef(value);
  valueRef.current = value;
  const openingRef = useRef(opening);
  openingRef.current = opening;

  const ownKey = uid ? draftKey(uid, record, aggregate, writerId) : null;
  const ownKeyRef = useRef(ownKey);
  ownKeyRef.current = ownKey;
  // The copy the person took into the window: it is done when these words are written or dropped, also when it was never written again under this
  // window's key. It belongs to the record and the account it was taken for, and to nothing the window shows later.
  const restored = useRef<{ key: string | null; retire: () => void } | null>(null);
  const retireRestored = useCallback(() => {
    if (restored.current?.key === ownKeyRef.current) restored.current?.retire();
    restored.current = null;
  }, []);

  // «Forget» must outlive the hook's own flush on leaving: it writes the words once more as the window unmounts.
  const forgotten = useRef(false);
  useEffect(() => () => { if (forgotten.current && ownKeyRef.current) clearDraft(ownKeyRef.current); }, []);

  const { recovered, acceptRecovered, discardRecovered, captureRecoveredDiscard, markSaved } = draft;
  const restore = useCallback((apply: (words: T) => void) => {
    if (recovered === null) return;
    const typedNow = serializeContent(valueRef.current) !== serializeContent(openingRef.current);
    void askBeforeDiscard(typedNow, () => {
      restored.current = { key: ownKeyRef.current, retire: captureRecoveredDiscard() };
      acceptRecovered({ transferToWriter: true });
      apply(recovered);
    });
  }, [recovered, acceptRecovered, askBeforeDiscard, captureRecoveredDiscard]);
  const saved = useCallback((words?: T) => {
    const written = words ?? valueRef.current;
    markSaved(written);
    retireRestored();
    // The same words, typed again instead of restored: the offer has nothing left to say.
    if (recovered !== null && serializeContent(recovered) === serializeContent(written)) discardRecovered();
  }, [markSaved, recovered, discardRecovered, retireRestored]);
  const forget = useCallback(() => {
    forgotten.current = true;
    retireRestored();
    if (ownKeyRef.current) clearDraft(ownKeyRef.current);
  }, [retireRestored]);

  return { offered: recovered, restore, discard: discardRecovered, saved, forget, dialog: discardDialog };
}
