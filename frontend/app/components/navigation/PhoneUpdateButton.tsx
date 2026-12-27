'use client';

import { ArrowPathIcon } from '@heroicons/react/24/outline';

import { useIPadStandalonePwa } from '@/hooks/useIPadStandalonePwa';
import { useNewerBuildReady } from '@/hooks/useNewerBuildReady';
import { useOnlineStatus } from '@/hooks/useOnlineStatus';
import { usePageReloading, usePageStayedAfterReload } from '@/hooks/usePageReloading';
import { reloadPage } from '@/utils/reloadPage';
import { useTranslation } from '@locales/useTranslation';

import { UPDATE_DOT, UPDATE_PAD } from './updatePad';

/**
 * WHERE A NEW VERSION IS OFFERED ON A PHONE: in the place of the menu button, not in a row of its own under it, which made the
 * header taller (the owner, 2026-12-27). One place at a time, and the person is never left without the menu:
 *
 * - `menuPlace` — the update holds the menu button's place while it can be taken: there is a connection and no reload has failed.
 *   An open menu keeps its button until it is closed.
 * - `menuList` — a reload was asked for and the page stayed: the menu has its place back for good, and the update waits inside it.
 *
 * An iPad's home-screen app keeps its reload button in the row where it always stands; there the new version only changes its look.
 */
export function usePhoneUpdate(menuOpen: boolean): { menuPlace: boolean; menuList: boolean; rowButton: boolean } {
  const iPadPwa = useIPadStandalonePwa();
  const updateReady = useNewerBuildReady() && !iPadPwa;
  const online = useOnlineStatus();
  const reloading = usePageReloading();
  const stayed = usePageStayedAfterReload();
  return {
    menuPlace: updateReady && !menuOpen && (reloading || (online && !stayed)),
    menuList: updateReady && stayed,
    rowButton: iPadPwa,
  };
}

/** Drawn to the menu button's measure, so nothing in the header moves when one takes the other's place. */
export function PhoneUpdateButton({ sizeClass, folded }: { sizeClass: string; folded: boolean }) {
  const { t } = useTranslation();
  const reloading = usePageReloading();
  return (
    <button
      type="button"
      onClick={reloadPage}
      aria-label={t('pwa.updateAvailable.action')}
      aria-busy={reloading}
      data-testid="phone-update-button"
      className={`flex shrink-0 ${sizeClass} flex-col items-center justify-center gap-0.5 rounded-xl text-gray-500 transition hover:bg-gray-100 hover:text-gray-700 focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue-600 dark:text-gray-300 dark:hover:bg-white/10 dark:hover:text-gray-100`}
    >
      {/* Counted as the 24 px of the menu icon, so its word stands on one line with «Feedback». */}
      <span className={`${UPDATE_PAD} -my-0.5 h-7 w-7`}>
        <ArrowPathIcon className={`h-4 w-4 ${reloading ? 'animate-spin' : ''}`} strokeWidth={2} aria-hidden="true" />
        <span className={`${UPDATE_DOT} -right-0.5 -top-0.5 h-2 w-2`} />
      </span>
      {folded ? null : <span className="whitespace-nowrap text-[10px] font-medium leading-tight">{t('pwa.updateAvailable.short')}</span>}
    </button>
  );
}
