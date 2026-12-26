'use client';

import { ArrowRightEndOnRectangleIcon, BookOpenIcon } from '@heroicons/react/24/outline';
import Link from 'next/link';
import { Suspense, useEffect, useState, type ReactNode } from 'react';

import LanguageSwitcher from '@/components/navigation/LanguageSwitcher';
import PageGestures from '@/components/navigation/PageGestures';
import { PHONE_ROW_PADDING, PublishedRow, type PhoneRow } from '@/components/navigation/PublishedRow';
import { ShellHeaderProvider, usePublishedShellHeader, useShellHeaderCollapse } from '@/components/navigation/shellHeader';
import ThemeModeToggle from '@/components/navigation/ThemeModeToggle';
import { PageSpinner } from '@/components/ui/PageSpinner';
import { WithoutDataEngine } from '@/data-engine/react.client';
import { beginGuestVisit } from '@/utils/guestVisit';
import { TOP_BAR_SURFACE } from '@/utils/themeColors';
import { useTranslation } from '@locales/useTranslation';

/**
 * THE BIBLE WITHOUT AN ACCOUNT (the owner, 2026-12-26): the same page a signed-in person reads, in a frame of its own. The
 * private workspace is not mounted at all — no data engine, no settings, no queue of unsent work, no sections — so there is
 * nothing here to read or write anybody's records with. What the reader leaves out for a guest: `utils/guestVisit.ts`.
 */
export function GuestBible({ children }: { children: ReactNode }) {
  const [begun, setBegun] = useState(false);
  return (
    <>
      {begun ? (
        <WithoutDataEngine><ShellHeaderProvider>
          <Suspense fallback={<PageSpinner />}>
            <PageGestures className="min-h-screen bg-white dark:bg-gray-900">
              <GuestBar />
              <main id="main-content" tabIndex={-1} className="mx-auto px-4 sm:px-6 lg:px-8 py-4 sm:py-6">
                {children}
              </main>
            </PageGestures>
          </Suspense>
        </ShellHeaderProvider></WithoutDataEngine>
      ) : <PageSpinner />}
      <Visit onBegun={setBegun} />
    </>
  );
}

/**
 * Begins the visit after the reader it takes the place of has written down where it stopped, and ends it after its own
 * reader has: React runs passive effects of what leaves the page first, in the order drawn — so this stands last.
 */
function Visit({ onBegun }: { onBegun: (begun: boolean) => void }) {
  useEffect(() => {
    const end = beginGuestVisit();
    onBegun(true);
    return end;
  }, [onBegun]);
  return null;
}

function GuestBar() {
  const { t } = useTranslation();
  const header = usePublishedShellHeader();
  const { rowRef, collapsed, expand } = useShellHeaderCollapse(header !== null);
  const row: PhoneRow = !header ? 'own' : collapsed ? 'folded' : 'open';
  return (
    <nav aria-label={t('navigation.primary')} className={`sticky top-0 z-40 border-b border-gray-200 shadow-sm dark:border-gray-700/70 ${TOP_BAR_SURFACE}`}>
      <div ref={rowRef} className={`flex min-w-0 items-center gap-2 px-4 sm:px-6 lg:px-8 ${PHONE_ROW_PADDING[row]}`}>
        {header ? <PublishedRow header={header} folded={row === 'folded'} onExpand={expand} /> : (
          <>
            <Link href="/" className="flex min-h-11 min-w-0 items-center gap-2 font-semibold text-gray-950 dark:text-gray-100">
              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-blue-600 to-indigo-600 text-white">
                <BookOpenIcon className="h-5 w-5" aria-hidden="true" />
              </span>
              <span className="truncate max-sm:sr-only">{t('navigation.appName')}</span>
            </Link>
            <div className="ml-auto flex shrink-0 items-center gap-1">
              <ThemeModeToggle variant="compact" />
              <LanguageSwitcher />
            </div>
          </>
        )}
        {row === 'folded' ? null : (
          <Link href="/" aria-label={t('bible.guest.signIn')} title={t('bible.guest.signIn')}
            className="inline-flex min-h-11 shrink-0 items-center gap-1.5 rounded-xl px-2.5 text-sm font-semibold text-indigo-700 transition hover:bg-indigo-50 dark:text-indigo-300 dark:hover:bg-indigo-950/40">
            <ArrowRightEndOnRectangleIcon className="h-5 w-5" aria-hidden="true" />
            <span className={header ? 'max-sm:hidden' : ''}>{t('bible.guest.signIn')}</span>
          </Link>
        )}
      </div>
    </nav>
  );
}
