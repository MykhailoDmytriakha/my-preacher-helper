"use client";

import { BookOpenIcon } from "@heroicons/react/24/outline";
import { useMemo } from "react";

import { MonthlyPreachEntry } from "@/components/calendar/calendarAnalytics";
import { useAppLocale } from '@/hooks/useAppLocale';
import { formatMonthName } from '@/utils/appLocale';
import { useTranslation } from "@locales/useTranslation";

import PreachedSermonsWindow from './PreachedSermonsWindow';

interface MonthlySermonsModalProps {
    isOpen: boolean;
    onClose: () => void;
    monthKey: string | null;
    entries: MonthlyPreachEntry[];
}

export default function MonthlySermonsModal({
    isOpen,
    onClose,
    monthKey,
    entries
}: MonthlySermonsModalProps) {
    const { t } = useTranslation();
    const { dateLocale } = useAppLocale();

    const formattedMonth = useMemo(() => {
        if (!monthKey) return "";
        const [year, month] = monthKey.split("-").map(Number);
        const date = new Date(year, month - 1, 1);
        // Inside the title sentence, so the month keeps its own case: "Проповеди за август 2026".
        return formatMonthName(date, dateLocale);
    }, [monthKey, dateLocale]);

    if (!isOpen || !monthKey) return null;

    const modalTitle = t('calendar.analytics.monthModalTitle', {
        month: formattedMonth,
        defaultValue: `Sermons in ${formattedMonth}`
    });
    const countLabel = t('calendar.analytics.monthModalCount', {
        count: entries.length,
        defaultValue: `${entries.length} sermons`
    });

    return (
        <PreachedSermonsWindow
            title={modalTitle}
            count={countLabel}
            empty={t('calendar.analytics.monthModalEmpty', { defaultValue: 'No sermons for this month yet' })}
            entries={entries}
            onClose={onClose}
            testId="monthly-sermons-modal"
            renderVerse={(sermon) => sermon.verse && (
                <div className="mt-2 flex items-start gap-2 text-sm text-gray-600 dark:text-gray-300">
                    <BookOpenIcon className="w-4 h-4 mt-0.5 text-purple-500" />
                    <span className="break-words whitespace-pre-line flex-1">
                        {sermon.verse}
                    </span>
                </div>
            )}
        />
    );
}
