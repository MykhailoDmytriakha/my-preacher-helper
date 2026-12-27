import { useEffect, useState } from 'react';

import type { ManualTextBinding } from './manualTextBinding';
import type { FailureWords } from '@/utils/actionFailureMessage';

interface InlineTextEdit {
  /** The saved words: shown at rest, and what an edit starts from. */
  initial: string;
  onSave: (text: string) => Promise<void>;
  disabled: boolean;
  /** The engine's manual form keeps the draft; without it the draft lives here. */
  manual?: ManualTextBinding;
  /** What is said when the save fails. */
  failureKey: string;
}

/**
 * WORDS CHANGED IN THEIR OWN PLACE — a sermon's title, its verse: the pencil opens a field, the tick saves, the cross and
 * Escape give the edit up. Empty words are never saved, and words left as they were are not sent. A failed save says so and
 * keeps the field open with what was typed.
 */
export function useInlineTextEdit({ initial, onSave, disabled, manual, failureKey }: InlineTextEdit) {
  const [localEditing, setLocalEditing] = useState(false);
  const isEditing = manual?.active ?? localEditing;
  const [localValue, setLocalValue] = useState(initial);
  const value = manual?.value ?? localValue;
  const [localSaving, setLocalSaving] = useState(false);
  const isSaving = localSaving || Boolean(manual?.busy);
  const [error, setError] = useState<FailureWords | null>(null);

  useEffect(() => {
    if (!isEditing) setLocalValue(initial);
  }, [initial, isEditing]);

  const manualAction = async (action: () => Promise<void>) => {
    setError(null);
    try { await action(); } catch { setError({ key: failureKey }); }
  };
  const close = () => {
    setLocalEditing(false);
    setError(null);
  };

  const beginDisabled = disabled || isSaving || manual?.ready === false;
  const begin = () => {
    if (beginDisabled) return;
    if (manual) { void manualAction(() => manual.begin()); return; }
    setLocalValue(initial);
    setLocalEditing(true);
    setError(null);
  };
  const change = (text: string) => {
    if (manual) void manualAction(() => manual.update(text));
    else setLocalValue(text);
  };
  const cancel = () => {
    if (manual) { void manualAction(() => manual.cancel()); return; }
    setLocalValue(initial);
    close();
  };
  const save = async () => {
    if (disabled || isSaving) return;
    const text = value.trim();
    if (!text || (!manual && text === initial)) {
      if (manual) await manualAction(() => manual.cancel());
      else close();
      return;
    }
    setLocalSaving(true);
    setError(null);
    try {
      await (manual ? manual.save(text) : onSave(text));
      setLocalEditing(false);
    } catch (cause) {
      console.error('Inline text save failed:', failureKey, cause);
      setError({ key: failureKey });
    } finally {
      setLocalSaving(false);
    }
  };

  return { isEditing, value, isSaving, error, beginDisabled, begin, change, cancel, save };
}
