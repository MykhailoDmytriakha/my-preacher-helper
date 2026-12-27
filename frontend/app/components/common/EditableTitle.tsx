'use client';

import { PencilIcon } from '@heroicons/react/20/solid';
import React, { useRef, useEffect } from 'react';

import { sayFailure } from '@/utils/actionFailureMessage';
import { useTranslation } from '@locales/useTranslation';

import InlineEditButtons from './InlineEditButtons';
import { PENCIL_AFTER_TEXT, TEXT_BEFORE_PENCIL } from './pencilAtTextEnd';
import { useInlineTextEdit } from './useInlineTextEdit';

import type { ManualTextBinding } from './manualTextBinding';

interface EditableTitleProps {
  initialTitle: string;
  onSave: (newTitle: string) => Promise<void>; // Expects a promise to handle async save
  disabled?: boolean;
  manual?: ManualTextBinding;
  textSizeClass?: string; // e.g., "text-2xl sm:text-3xl"
  inputSizeClass?: string; // e.g., "text-2xl sm:text-3xl"
  buttonSizeClass?: string; // e.g., "w-5 h-5"
  buttonPaddingClass?: string; // e.g., "p-1.5"
  containerClass?: string; // e.g., "flex items-center gap-2 flex-grow min-w-0"
}

const EditableTitle: React.FC<EditableTitleProps> = ({
  initialTitle,
  onSave,
  disabled = false,
  manual,
  textSizeClass = 'text-2xl sm:text-3xl',
  inputSizeClass = 'text-2xl sm:text-3xl',
  buttonSizeClass = 'w-5 h-5',
  buttonPaddingClass = 'p-1.5',
  containerClass = 'flex items-center gap-2 flex-grow min-w-0',
}) => {
  const { t } = useTranslation();
  const edit = useInlineTextEdit({ initial: initialTitle, onSave, disabled, manual, failureKey: 'errors.failedToSaveTitle' });
  const { isEditing, isSaving, error } = edit;
  const inputRef = useRef<HTMLInputElement>(null);

  // Focus input when editing starts
  useEffect(() => {
    if (isEditing && inputRef.current) {
      inputRef.current.focus();
      inputRef.current.select(); // Select the text
    }
  }, [isEditing]);

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (disabled) return;
    if (e.key === 'Enter') {
      void edit.save();
    } else if (e.key === 'Escape') {
      edit.cancel();
    }
  };

  return (
    <div className={containerClass}>
      {isEditing ? (
        <div className="grid w-full min-w-0 grid-cols-[minmax(0,1fr)_auto_auto] items-center gap-2">
          <input
            ref={inputRef}
            type="text"
            value={edit.value}
            onChange={(e) => edit.change(e.target.value)}
            onKeyDown={handleKeyDown}
            className={`w-full min-w-0 px-2 py-1 font-bold border rounded bg-white dark:bg-gray-700 dark:text-white focus:outline-none focus:ring-1 ${inputSizeClass} ${error ? 'border-red-500 focus:ring-red-500' : 'border-blue-500 focus:ring-blue-500'}`}
            disabled={isSaving || disabled}
            aria-label={t('common.editTitleInput')}
            aria-invalid={!!error}
            aria-describedby={error ? "title-error" : undefined}
          />
          <InlineEditButtons saving={isSaving} disabled={disabled} onSave={() => void edit.save()} onCancel={edit.cancel}
            sizeClass={buttonSizeClass} paddingClass={buttonPaddingClass} />
          {error && <p id="title-error" className="col-span-full text-red-500 text-xs">{sayFailure(error, t)}</p>}
        </div>
      ) : (
        // The gradient is the block's, so every line of a long title starts blue; the words and the pencil flow inside it.
        <div className={`min-w-0 bg-gradient-to-r from-blue-600 to-purple-600 bg-clip-text font-bold [overflow-wrap:anywhere] ${textSizeClass}`}>
          <h1 className={`${TEXT_BEFORE_PENCIL} ${textSizeClass} text-transparent`}>{edit.value}</h1>
          <button
            onClick={edit.begin}
            className={`${PENCIL_AFTER_TEXT} ${buttonPaddingClass} text-gray-500 dark:text-gray-400 transition-colors hover:bg-gray-200 dark:hover:bg-gray-700 rounded-full disabled:opacity-50 disabled:hover:bg-transparent`}
            disabled={edit.beginDisabled}
            title={t('common.edit')}
          >
            <PencilIcon className="h-4 w-4" />
          </button>
        </div>
      )}
      {!isEditing && error && <p role="alert" className="text-red-500 text-xs">{sayFailure(error, t)}</p>}
    </div>
  );
};

export default EditableTitle;
