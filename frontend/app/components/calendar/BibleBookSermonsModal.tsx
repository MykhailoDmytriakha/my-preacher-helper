"use client";

import { BibleIcon } from '@/components/bible/BibleIcon';
import { useAppLocale } from '@/hooks/useAppLocale';
import { PreachDate, Sermon } from "@/models/models";
import { BookInfo } from "@/utils/bibleBooks";
import { useTranslation } from "@locales/useTranslation";

import PreachedSermonsWindow from './PreachedSermonsWindow';

interface BibleBookSermonsModalProps {
    isOpen: boolean;
    onClose: () => void;
    book: BookInfo | null;
    entries: Array<{ sermon: Sermon; preachDate: PreachDate }>;
}

export default function BibleBookSermonsModal({
    isOpen,
    onClose,
    book,
    entries
}: BibleBookSermonsModalProps) {
    const { t } = useTranslation();
    // The book is named in the language of the interface, decided in one place.
    const { locale: bibleLocale } = useAppLocale();

    if (!isOpen || !book) return null;

    const bookName = book.names[bibleLocale] || book.names.en;
    const modalTitle = t('calendar.analytics.bookModalTitle', {
        book: bookName,
        defaultValue: `Sermons in ${bookName}`
    });
    const countLabel = t('calendar.analytics.bookModalCount', {
        count: entries.length,
        defaultValue: `${entries.length} sermons`
    });

    return (
        <PreachedSermonsWindow
            title={modalTitle}
            count={countLabel}
            empty={t('calendar.analytics.bookModalEmpty', { defaultValue: 'No sermons for this book yet' })}
            entries={entries}
            onClose={onClose}
            testId="book-sermons-modal"
            renderVerse={(sermon) => (
                <div className="mt-2 flex items-start gap-2 text-sm text-gray-600 dark:text-gray-300">
                    <BibleIcon className="w-4 h-4 mt-0.5 shrink-0 text-purple-500" aria-hidden="true" />
                    <span className="break-words whitespace-pre-line flex-1">
                        {sermon.verse || t('calendar.analytics.bookModalNoVerse', { defaultValue: 'No scripture provided' })}
                    </span>
                </div>
            )}
        />
    );
}
