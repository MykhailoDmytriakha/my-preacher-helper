import { useTranslation } from '@locales/useTranslation';

/** What the Bible's first page shows under its search line. */
export type BibleListView = 'books' | 'recent';

export const RECENT_IN_BIBLE_HREF = '/bible?view=recent';

const VIEWS: readonly BibleListView[] = ['books', 'recent'];

/** "Books / Recent" in the page's title row: at its left on a phone, in its middle where the page's name stands. */
export function BibleListSwitch({ view, onView }: { view: BibleListView; onView: (view: BibleListView) => void }) {
  const { t } = useTranslation();
  return (
    <div
      role="group"
      aria-label={t('bible.recent.view')}
      className="flex w-52 shrink-0 gap-0.5 rounded-xl border border-gray-200 bg-gray-50 p-[3px] sm:absolute sm:left-1/2 sm:w-72 sm:-translate-x-1/2 dark:border-gray-700 dark:bg-gray-950"
    >
      {VIEWS.map((each) => (
        <button
          key={each}
          type="button"
          aria-pressed={each === view}
          onClick={() => { if (each !== view) onView(each); }}
          className={`min-h-10 flex-1 rounded-[9px] px-2 text-sm font-semibold transition focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 ${each === view
            ? 'bg-indigo-100 text-indigo-800 dark:bg-indigo-900 dark:text-indigo-100'
            : 'text-gray-600 hover:bg-gray-100 dark:text-gray-300 dark:hover:bg-gray-800'}`}
        >
          {t(`bible.recent.${each}`)}
        </button>
      ))}
    </div>
  );
}
