'use client';


import { ArrowsUpDownIcon, LightBulbIcon, XMarkIcon } from '@heroicons/react/24/outline';
import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import TextareaAutosize from 'react-textarea-autosize';

import { ScriptureText } from '@/components/bible/ScriptureLinks';
import hoverActions from '@/components/ui/HoverActions.module.css';
import { useConfirm, type ConfirmKey } from '@/hooks/useConfirm';
import { useTranslation } from '@locales/useTranslation';

import type { SaveSermonNoteText } from '@/utils/sermonNoteText';

export const noteAddOnHoverClass = `${hoverActions.actions} max-lg:opacity-100 max-lg:pointer-events-auto`;

interface PointNoteProps {
  /** Current note text (undefined/empty = no note). */
  note?: string;
  /** Persist a new value; `undefined` clears the note. */
  onChange: (note: string | undefined) => void;
  /** Bind saving to what the person saw when they opened the field. */
  captureSave?: () => SaveSermonNoteText;
  isReadOnly?: boolean;
  /** Left indent so the note lines up under the point / sub-point text. */
  indentClass?: string;
  /**
   * Extra classes for the empty "+ note" affordance — the PARENT owns the hover group,
   * so it decides how the affordance reveals.
   */
  addRevealClass?: string;
  /** The host provides the delete button and asks before deleting, including on an empty edit. */
  hostHandlesDelete?: boolean;
  /** Open the host's move window for this filled note. */
  onMove?: () => void;
  /**
   * Accent family for the note affordance. `'note'` (default) = the amber "idea/lightbulb"
   * styling used in the structure columns. `'neutral'` = gray + violet-focus,
   * used where amber would collide (e.g. the scratch capture screen).
   */
  tone?: 'note' | 'neutral';
  /**
   * `'reminder'` (default) — a small italic hint with a lightbulb under a structure point.
   * `'body'` — the words themselves at reading size, for hosts where the note IS the content
   * (a scratch note on the sorting board).
   */
  appearance?: 'reminder' | 'body';
  /** `false`: a click on the words does not open editing; the host opens it with `editSignal`. */
  clickToEdit?: boolean;
  /** Each new non-zero value opens editing (the host's own «edit» button). */
  editSignal?: number;
  /** Visible «Cancel» / «Save» under the field, for hosts where Enter, Escape and a click away are not obvious. */
  editActions?: { save: string; cancel: string };
  /** Tells the host when editing opens and closes (it may hide its own buttons meanwhile). */
  onEditingChange?: (editing: boolean) => void;
  /** Keep the host's view mounted until the edit ends, including a rejected save. */
  holdWhileEditing?: () => () => void;
  /** Wording supplied by the host for the kind of note it edits. */
  labels: {
    /** Tooltip on the filled note / aria-label on the empty affordance. */
    label: string;
    /** Placeholder of the edit field. */
    placeholder: string;
    /** aria-label of the inline clear button. */
    clear: string;
    /** Text of the empty "+ note" affordance. */
    add: string;
    /** Title of the question asked before clearing the note, said when the question is shown. */
    deleteConfirm: ConfirmKey;
  };
}

/**
 * Reminder note ("what I want to say here") shown under a plan point or sub-point —
 * a skeleton hint jotted BEFORE the point is filled with full thoughts, kept separate
 * from them. Buttonless editing: click away (blur) or Enter saves, Escape cancels; a
 * faint × deletes after asking — the hosts autosave, so a cleared note is gone for good.
 * The structure columns and scratch board share the editor's self-contained edit state.
 */
const PointNote: React.FC<PointNoteProps> = ({
  note,
  onChange,
  captureSave,
  isReadOnly = false,
  indentClass = '',
  addRevealClass = 'opacity-100',
  hostHandlesDelete = false,
  onMove,
  tone = 'note',
  appearance = 'reminder',
  clickToEdit = true,
  editSignal = 0,
  editActions,
  onEditingChange,
  holdWhileEditing,
  labels,
}) => {
  const body = appearance === 'body';
  const { t } = useTranslation();
  const { label: labelText, placeholder: placeholderText, clear: clearText, add: addText } = labels;
  const { confirm, confirmDialog, withdraw } = useConfirm();
  // The answer comes after an await. By then the host may have re-rendered: with a newer
  // outline (its old onChange would write the outline as it was when we asked), locked, or
  // with different note text — and a "yes" was given to the text in the question, not to that.
  const latestRef = useRef({ onChange, isReadOnly, note });
  useLayoutEffect(() => {
    latestRef.current = { onChange, isReadOnly, note };
  });
  /**
   * The open question and the note text it is about; null while nothing is asked. A new question
   * replaces this ticket, and only the continuation holding the current ticket may act — an
   * older, replaced question settles as "no" and must not touch what the newer one tracks.
   */
  const askedRef = useRef<{ text: string } | null>(null);
  useEffect(() => {
    if (askedRef.current && askedRef.current.text !== note) withdraw();
  }, [note, withdraw]);
  const clearButtonRef = useRef<HTMLButtonElement>(null);
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState('');
  const openingText = useRef<string | undefined>(undefined);
  const openedSave = useRef<SaveSermonNoteText | undefined>(undefined);
  const awaitingCapture = useRef(false);
  const [capturing, setCapturing] = useState(false);
  // Distinguishes a real blur-save from an Escape-cancel (Escape also blurs the field).
  const blurSaveRef = useRef(true);

  const neutral = tone === 'neutral';
  const editFieldClass = neutral
    ? 'bg-gray-50 dark:bg-gray-800/60 text-gray-700 dark:text-gray-100 border-gray-300 dark:border-gray-600 focus:ring-violet-400 placeholder:text-gray-500/50 dark:placeholder:text-gray-400/40'
    : 'bg-amber-50 dark:bg-amber-900/15 text-slate-700 dark:text-amber-50/90 border-amber-300 dark:border-amber-700/50 focus:ring-amber-400 placeholder:text-amber-700/40 dark:placeholder:text-amber-200/30';
  const bulbClass = neutral
    ? 'text-gray-400 dark:text-gray-500'
    : 'text-amber-500/80 dark:text-amber-400/70';
  const addHoverClass = neutral
    ? 'hover:text-violet-600 dark:hover:text-violet-400 focus-visible:ring-violet-400/50'
    : 'hover:text-amber-600 dark:hover:text-amber-400 focus-visible:ring-amber-400/50';

  const startEdit = () => {
    if (isReadOnly) return;
    blurSaveRef.current = true;
    openingText.current = note;
    openedSave.current = captureSave?.();
    setText(note ?? '');
    setEditing(true);
  };
  const startEditRef = useRef(startEdit);
  startEditRef.current = startEdit;
  useEffect(() => { if (editSignal) startEditRef.current(); }, [editSignal]);
  const editingChangeRef = useRef(onEditingChange);
  editingChangeRef.current = onEditingChange;
  useEffect(() => { editingChangeRef.current?.(editing); }, [editing]);
  const holdEditRef = useRef(holdWhileEditing);
  holdEditRef.current = holdWhileEditing;
  useLayoutEffect(() => {
    if (editing) return holdEditRef.current?.();
  }, [editing]);

  const finishCapture = (capture: Promise<void | boolean>) => {
    awaitingCapture.current = true;
    setCapturing(true);
    void capture.then(close => {
      if (close !== false) setEditing(false);
    }, () => undefined).finally(() => {
      awaitingCapture.current = false;
      setCapturing(false);
    });
  };

  const clearAfterAsking = async (original: string, save: SaveSermonNoteText | undefined) => {
    const ticket = { text: original };
    askedRef.current = ticket;
    const confirmed = await confirm({
      title: labels.deleteConfirm,
      description: { said: ticket.text },
      confirmText: { key: 'common.delete' },
    });
    if (askedRef.current !== ticket) return false;
    askedRef.current = null;
    const latest = latestRef.current;
    if (!confirmed) {
      clearButtonRef.current?.focus();
      return false;
    }
    if (latest.isReadOnly || latest.note !== ticket.text) return false;
    await (save ?? latest.onChange)(undefined);
    return true;
  };

  const commit = (keepEditorOnDecline: boolean) => {
    if (awaitingCapture.current) return;
    const next = text.trim() || undefined;
    const opening = openingText.current;
    if (next === (opening?.trim() || undefined) || next === note) {
      setEditing(false);
      return;
    }
    if (!next && !hostHandlesDelete) {
      // Erasing the words you opened cannot authorize erasing replacement words.
      if (!opening || opening !== note || isReadOnly) {
        setEditing(false);
        return;
      }
      finishCapture(clearAfterAsking(opening, openedSave.current).then(cleared => {
        if (cleared || !keepEditorOnDecline || latestRef.current.note !== opening || latestRef.current.isReadOnly) return true;
        // Restore the saved words into the same field so the question can return keyboard focus to it.
        setText(opening);
        return false;
      }));
      return;
    }
    // Keep a single declared signature so incremental TypeScript checks retain the Promise return type.
    const save: SaveSermonNoteText = openedSave.current ?? onChange;
    const capture = save(next);
    if (capture) finishCapture(capture);
    else setEditing(false);
  };

  const cancel = () => {
    if (awaitingCapture.current) return;
    blurSaveRef.current = false; // the imminent blur must NOT save
    setEditing(false);
  };

  const commitFromBlur = () => {
    if (!blurSaveRef.current) {
      blurSaveRef.current = true;
      return;
    }
    commit(false);
  };

  // A portal's clicks still bubble through React to the note's host.
  const deleteQuestion = <span className="contents" onClick={(e) => e.stopPropagation()}>{confirmDialog}</span>;

  if (editing) {
    return (
      <div className={`${indentClass} mt-1`}>
        <TextareaAutosize
          value={text}
          readOnly={capturing || isReadOnly}
          onChange={(e) => setText(e.target.value)}
          onBlur={commitFromBlur}
          onKeyDown={(e) => {
            if (e.key === 'Escape') {
              e.preventDefault();
              // Answered here: the window the note sits in stays open.
              e.stopPropagation();
              cancel();
            } else if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault();
              commit(true);
            }
          }}
          placeholder={placeholderText}
          minRows={2}
          className={`w-full resize-none overflow-hidden rounded border focus:outline-none focus:ring-1 ${body ? 'px-2.5 py-1.5 text-base leading-snug md:text-sm' : 'px-2 py-1 text-xs'} ${editFieldClass}`}
          autoFocus
        />
        {editActions && (
          <div className="mt-2 flex items-center justify-end gap-2">
            <button type="button" onMouseDown={(e) => e.preventDefault()} onClick={cancel} disabled={capturing}
              className="inline-flex h-9 items-center rounded-lg border border-gray-300 bg-white px-3 text-sm font-medium text-gray-700 hover:bg-gray-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-violet-500 disabled:opacity-50 dark:border-gray-600 dark:bg-gray-800 dark:text-gray-200 dark:hover:bg-gray-700">
              {editActions.cancel}
            </button>
            <button type="button" onMouseDown={(e) => e.preventDefault()} onClick={() => commit(true)} disabled={capturing}
              className="inline-flex h-9 items-center rounded-lg bg-violet-600 px-3 text-sm font-semibold text-white hover:bg-violet-700 focus:outline-none focus-visible:ring-2 focus-visible:ring-violet-500 focus-visible:ring-offset-2 disabled:opacity-50 dark:bg-violet-500 dark:hover:bg-violet-400">
              {editActions.save}
            </button>
          </div>
        )}
        {deleteQuestion}
      </div>
    );
  }

  if (note) {
    return (
      <>
        {/* The × is the note's own delete: with a mouse it shows while the note is pointed at, on touch always
            (`HoverActions.module.css`; the owner's rule of 26.11, for the notes under a point 05.12). */}
        <div
          className={`${indentClass} ${hoverActions.row} flex items-start gap-1 ${body
            ? 'text-[15px] leading-snug text-gray-800 md:text-sm dark:text-gray-100'
            : 'mt-1 text-xs italic text-slate-500 dark:text-gray-400'} ${
            isReadOnly || !clickToEdit ? '' : body ? 'cursor-text' : 'cursor-text hover:text-slate-700 dark:hover:text-gray-300'
          }`}
          onClick={isReadOnly || !clickToEdit ? undefined : startEdit}
          title={isReadOnly || !clickToEdit ? undefined : labelText}
        >
          {!body && <LightBulbIcon className={`mt-px h-3 w-3 flex-shrink-0 not-italic ${bulbClass}`} />}
          <span className="min-w-0 flex-1 break-words whitespace-pre-wrap"><ScriptureText text={note} /></span>
          {!isReadOnly && onMove && (
            <button type="button" onClick={(e) => { e.stopPropagation(); onMove(); }}
              className={`${hoverActions.actions} not-italic flex-shrink-0 rounded p-0.5 text-slate-400 hover:text-blue-600 dark:text-gray-500 dark:hover:text-blue-400 focus:outline-none focus-visible:ring-1 focus-visible:ring-blue-400/50`}
              aria-label={t('structure.movePoint')} title={t('structure.movePoint')}>
              <ArrowsUpDownIcon className="h-3 w-3" aria-hidden="true" />
            </button>
          )}
          {!isReadOnly && !hostHandlesDelete && (
            <button type="button"
              ref={clearButtonRef}
              onClick={(e) => {
                e.stopPropagation();
                void clearAfterAsking(note, captureSave?.()).catch(() => undefined);
              }}
              className={`${hoverActions.actions} not-italic flex-shrink-0 rounded p-0.5 text-slate-300 hover:text-red-500 dark:text-gray-600 dark:hover:text-red-400 focus:outline-none focus-visible:ring-1 focus-visible:ring-red-400/50`}
              aria-label={clearText}
            >
              <XMarkIcon className="h-3 w-3" />
            </button>
          )}
        </div>
        {deleteQuestion}
      </>
    );
  }

  if (isReadOnly) return null;

  return (
    <button type="button"
      onClick={startEdit}
      className={`${indentClass} mt-1 inline-flex items-center gap-1 rounded text-xs text-slate-400 dark:text-gray-500 transition-colors focus:outline-none focus-visible:ring-1 ${addHoverClass} ${addRevealClass}`}
      aria-label={labelText}
    >
      <LightBulbIcon className="h-3 w-3" />
      <span>{addText}</span>
    </button>
  );
};

export default PointNote;
