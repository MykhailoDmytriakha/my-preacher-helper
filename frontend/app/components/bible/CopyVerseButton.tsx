'use client';

import { CheckIcon, DocumentDuplicateIcon } from '@heroicons/react/24/outline';
import { toast } from 'sonner';

import { useClipboard } from '@/hooks/useClipboard';
import { useTranslation } from '@locales/useTranslation';

/**
 * The verse's copy sign, at the end of its words (the owner, 2026-10-27: a known sign needs no caption; it stands
 * after the text, a little low). Pressed, it turns into a tick for a moment: the verse is in the clipboard.
 */
export function CopyVerseButton({ text, place, revealOnHover = false }: { text: string; place: string; revealOnHover?: boolean }) {
  const { t } = useTranslation();
  const { isCopied, copyToClipboard } = useClipboard({ successDuration: 2000, onError: () => toast.error(t('bible.copy.failed')) });
  const label = t(isCopied ? 'bible.copy.copiedVerse' : 'bible.copy.copyVerse', { place });
  return (
    <button
      type="button"
      onClick={() => { void copyToClipboard(text); }}
      aria-label={label}
      title={label}
      className={`-my-2 ml-0.5 inline-flex h-8 w-8 items-center justify-center rounded-lg align-[-0.5rem] text-indigo-600 hover:bg-gray-100 dark:text-indigo-300 dark:hover:bg-gray-800 ${revealOnHover ? `relative z-10 transition-opacity focus-visible:opacity-100 group-hover:opacity-100 [@media(hover:none)]:opacity-100 ${isCopied ? 'opacity-100' : 'opacity-0'}` : ''}`}
    >
      {isCopied
        ? <CheckIcon className="h-5 w-5 text-green-600 dark:text-green-400" aria-hidden="true" />
        : <DocumentDuplicateIcon className="h-5 w-5" aria-hidden="true" />}
    </button>
  );
}
