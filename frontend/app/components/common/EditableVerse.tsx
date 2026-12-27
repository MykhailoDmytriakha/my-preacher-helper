'use client';

import { PencilIcon } from '@heroicons/react/20/solid';
import React, { useRef, useEffect } from 'react';

import hoverActions from '@/components/ui/HoverActions.module.css';
import { sayFailure } from '@/utils/actionFailureMessage';
import { useTranslation } from '@locales/useTranslation';

import InlineEditButtons from './InlineEditButtons';
import { PENCIL_AFTER_TEXT, TEXT_BEFORE_PENCIL } from './pencilAtTextEnd';
import ScriptureOpening from './ScriptureOpening';
import { useInlineTextEdit } from './useInlineTextEdit';

import type { ManualTextBinding } from './manualTextBinding';
import type { LinkedReference } from '@/utils/bibleLink';

interface EditableVerseProps {
  initialVerse: string;
  onSave: (newVerse: string) => Promise<void>;
  /** Every place the verse names (`verseReferences`): links that open the way the page opens references (`ScriptureOpening`). */
  verseReferences?: readonly LinkedReference[];
  onOpenReference?: (href: string) => void;
  disabled?: boolean;
  manual?: ManualTextBinding;
  textSizeClass?: string;
  inputSizeClass?: string;
  buttonSizeClass?: string;
  buttonPaddingClass?: string;
  containerClass?: string;
}

const EditableVerse: React.FC<EditableVerseProps> = ({
  initialVerse,
  onSave,
  verseReferences = [],
  onOpenReference,
  disabled = false,
  manual,
  textSizeClass = 'text-sm',
  inputSizeClass = 'text-sm',
  buttonSizeClass = 'w-4 h-4',
  buttonPaddingClass = 'p-1.5',
  containerClass = 'flex items-center gap-2 flex-grow min-w-0',
}) => {
  const { t } = useTranslation();
  const edit = useInlineTextEdit({ initial: initialVerse, onSave, disabled, manual, failureKey: 'errors.failedToSaveVerse' });
  const { isEditing, isSaving, error } = edit;
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  // Focus textarea when editing starts and adjust height
  useEffect(() => {
    if (isEditing && textareaRef.current) {
      textareaRef.current.focus();
      textareaRef.current.select();
      adjustTextareaHeight();
    }
  }, [isEditing]);

  // Adjust textarea height based on content
  const adjustTextareaHeight = () => {
    if (textareaRef.current) {
      textareaRef.current.style.height = 'auto';
      const scrollHeight = textareaRef.current.scrollHeight;
      const lineHeight = 20; // Approximate line height in pixels
      const maxHeight = lineHeight * 10; // Max 10 lines
      textareaRef.current.style.height = `${Math.min(scrollHeight, maxHeight)}px`;
    }
  };

  // Handle textarea input to adjust height
  const handleTextareaChange = (e: React.ChangeEvent<HTMLTextAreaElement>) => {
    edit.change(e.target.value);
    adjustTextareaHeight();
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (disabled) return;
    if (e.key === 'Enter' && e.ctrlKey) {
      void edit.save();
    } else if (e.key === 'Escape') {
      edit.cancel();
    }
  };

  // Don't render if verse is empty and not editing
  if (!initialVerse && !isEditing) {
    return null;
  }

  return (
    <div className={containerClass}>
      {isEditing ? (
        <div className="flex flex-col gap-2 w-full">
          <textarea
            ref={textareaRef}
            value={edit.value}
            onChange={handleTextareaChange}
            onKeyDown={handleKeyDown}
            className={`flex-grow px-2 py-1 border rounded bg-white dark:bg-gray-700 dark:text-white focus:outline-none focus:ring-1 resize-none overflow-hidden ${inputSizeClass} ${error ? 'border-red-500 focus:ring-red-500' : 'border-blue-500 focus:ring-blue-500'}`}
            disabled={isSaving || disabled}
            rows={1}
            aria-label={t('editSermon.verseLabel')}
            aria-invalid={!!error}
            aria-describedby={error ? "verse-error" : undefined}
            placeholder={t('editSermon.versePlaceholder')}
            style={{ minHeight: '20px', maxHeight: '200px' }}
          />
          <div className="flex items-center gap-2">
            <InlineEditButtons saving={isSaving} disabled={disabled} onSave={() => void edit.save()} onCancel={edit.cancel}
              sizeClass={buttonSizeClass} paddingClass={buttonPaddingClass} />
            {error && <p id="verse-error" className="text-red-500 text-xs">{sayFailure(error, t)}</p>}
          </div>
        </div>
      ) : (
        <div className={`min-w-0 [overflow-wrap:anywhere] ${textSizeClass} ${hoverActions.row}`}>
          <p className={`${TEXT_BEFORE_PENCIL} whitespace-pre-line font-medium text-gray-600 dark:text-gray-300`}>
            <ScriptureOpening text={initialVerse} places={verseReferences} onOpen={onOpenReference} />
          </p>
          <button
            onClick={edit.begin}
            className={`${PENCIL_AFTER_TEXT} ${buttonPaddingClass} text-gray-500 dark:text-gray-400 ${hoverActions.actions} transition-opacity hover:bg-gray-200 dark:hover:bg-gray-700 rounded-full disabled:opacity-50 disabled:hover:bg-transparent`}
            disabled={edit.beginDisabled}
            title={t('common.edit')}
          >
            <PencilIcon className={buttonSizeClass} />
          </button>
        </div>
      )}
      {!isEditing && error && <p role="alert" className="text-red-500 text-xs">{sayFailure(error, t)}</p>}
    </div>
  );
};

export default EditableVerse;
