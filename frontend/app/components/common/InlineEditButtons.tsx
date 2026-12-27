import { CheckIcon, XMarkIcon } from '@heroicons/react/20/solid';

import { useTranslation } from '@locales/useTranslation';

interface InlineEditButtonsProps {
  saving: boolean;
  disabled: boolean;
  onSave: () => void;
  onCancel: () => void;
  sizeClass: string;
  paddingClass: string;
}

/** The tick and the cross of words edited in their place (`useInlineTextEdit`); the tick turns while the words are saved. */
export default function InlineEditButtons({ saving, disabled, onSave, onCancel, sizeClass, paddingClass }: InlineEditButtonsProps) {
  const { t } = useTranslation();
  return (
    <>
      <button
        onClick={onSave}
        className={`${paddingClass} text-green-600 hover:bg-green-100 dark:hover:bg-gray-600 rounded-full disabled:opacity-50`}
        disabled={saving || disabled}
        title={t('common.save')}
      >
        {saving ? (
          <svg className={`animate-spin text-blue-600 ${sizeClass}`} xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24">
            <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4"></circle>
            <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"></path>
          </svg>
        ) : (
          <CheckIcon className={sizeClass} />
        )}
      </button>
      <button
        onClick={onCancel}
        className={`${paddingClass} text-red-600 hover:bg-red-100 dark:hover:bg-gray-600 rounded-full disabled:opacity-50`}
        disabled={saving || disabled}
        title={t('common.cancel')}
      >
        <XMarkIcon className={sizeClass} />
      </button>
    </>
  );
}
