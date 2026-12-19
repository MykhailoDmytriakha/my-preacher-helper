'use client';

import { ArrowPathIcon } from '@heroicons/react/24/outline';
import { useEffect, useState } from 'react';

import Tooltip from '@/components/ui/Tooltip';
import { usePageReloading } from '@/hooks/usePageReloading';
import { reloadPage } from '@/utils/reloadPage';
import { isRunningBuildBehind } from '@/utils/runningBuild';
import { useTranslation } from '@locales/useTranslation';
import { isIPadStandalonePwa } from '@utils/pwaEnv';

/**
 * "A NEWER VERSION OF THE APP IS READY" / "RELOAD PAGE ON IPAD PWA"
 *
 * In general:
 * This replaces a toast that sat over the interface with `duration: Infinity` and
 * said "this updates THE PROGRAM ITSELF, not your records. Reload?". The words
 * frightened people more than the event does: "reload" reads as "something is about
 * to be lost", and it could appear mid-sentence while a thought was being dictated.
 *
 * Nothing about the update is urgent — until the server refuses a change because its rules moved
 * on past this tab's code; that moment is said beside the refusal itself, by `OutdatedTabNotice`
 * (BUG-20261107-outdated-tab-refusal-unexplained). Otherwise it is simply something the person MAY do — so
 * it belongs where the other things they may do live: a small icon in the header,
 * present only while there is actually something to update, explaining itself on
 * hover.
 *
 * WHY A RELOAD IS UNAVOIDABLE HERE, unlike refreshing a record: the app's code is
 * already running in memory. Swapping running code for a new build is not something
 * a browser can do, and navigating inside the app does not help — those are not real
 * page loads, the same running program simply redraws the screen. The update does
 * arrive on its own the next time the app is opened from scratch; this button exists
 * so it can arrive TODAY instead.
 *
 * Fires only on a genuine UPDATE: the very first service worker install also claims
 * the page, and prompting then would ask people to reload into what they already
 * have.
 *
 * ⚠️ IPAD STANDALONE PWA SUPPORT:
 * In iPadOS Standalone PWA mode, WebKit deliberately disables native pull-to-refresh
 * gestures, and there is no Safari address bar reload button. Therefore, on iPad PWA,
 * this reload button remains accessible so users can refresh the page without needing
 * a physical keyboard (⌘+R) or force-quitting the app from App Switcher.
 * There it is a quiet icon; a genuine new build turns it into the filled pad with a blue dot, as on every device.
 *
 * ⚠️ AN EVENT IS NOT AN ANSWER, and this is the whole correction.
 *
 * `controllerchange` reports that a new worker took charge. It says NOTHING about which code
 * this tab is running — and an ordinary reload fetches the new bundle over the network long
 * before the worker gets around to swapping places. Measured on production: the page loaded
 * the new build at second one (its new labels were on screen), the changeover fired at 255s,
 * and the button appeared at 256s, offering an update to what was already open. A button that
 * sometimes cries wolf is a button people stop reading, and then the real one is missed too.
 *
 * So the changeover is only the PROMPT to ask; the question itself is a comparison of
 * versions: the one baked into this bundle against the one the server is serving right now
 * (`/api/health`). Cannot ask ⇒ say nothing: guessing "probably newer" is exactly how the
 * false button appeared, and a missed one costs nothing, because the update arrives by itself
 * the next time the app is opened from scratch.
 */
export function AppUpdateButton() {
  const { t } = useTranslation();
  const [updateReady, setUpdateReady] = useState(false);
  const [isIPadPwa, setIsIPadPwa] = useState(false);
  const reloading = usePageReloading();

  useEffect(() => {
    setIsIPadPwa(isIPadStandalonePwa());
  }, []);

  useEffect(() => {
    if (typeof window === 'undefined' || !('serviceWorker' in navigator)) return;

    const container = navigator.serviceWorker;
    const hadControllerAtBoot = Boolean(container.controller);

    let cancelled = false;

    const onControllerChange = async () => {
      if (!hadControllerAtBoot) return;
      // The comparison and its silence on anything unproven live in one place (`runningBuild.ts`).
      if (await isRunningBuildBehind() && !cancelled) setUpdateReady(true);
    };

    container.addEventListener('controllerchange', onControllerChange);
    return () => {
      cancelled = true;
      container.removeEventListener('controllerchange', onControllerChange);
    };
  }, []);

  if (!updateReady && !isIPadPwa) return null;

  const tooltipText = updateReady
    ? t('pwa.updateAvailable.hint')
    : t('pwa.reload.hint');
  const actionLabel = updateReady
    ? t('pwa.updateAvailable.action')
    : t('pwa.reload.action');

  return (
    <Tooltip content={tooltipText}>
      <button
        type="button"
        onClick={reloadPage}
        aria-label={actionLabel}
        aria-busy={reloading}
        data-testid="app-update-button"
        data-kind={updateReady ? 'update' : 'reload'}
        /* TWO THINGS, TWO LOOKS (the owner, 2026-11-29: «нужно отличать, где обновилась версия… а где это просто
           обычная кнопка для перезагрузки»). The plain reload of an iPad home-screen app is a quiet icon, like the
           settings gear beside it. A new version is the filled round pad — dark-on-light, the pairing the old update
           prompt had — with a blue dot, on every device. Before, both were the same filled pad and only a pin-head
           dot told them apart. An earlier attempt put the dot on a bare icon: it overlapped the arrow and read as a
           broken glyph, so the dot only ever sits on the filled pad. */
        className={updateReady
          ? 'relative flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-slate-900 text-white shadow-sm transition-all duration-300 hover:bg-slate-700 active:scale-95 dark:bg-slate-100 dark:text-slate-900 dark:hover:bg-white'
          : 'inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-transparent text-gray-500 transition hover:border-gray-200 hover:bg-white hover:text-gray-950 active:scale-95 dark:text-gray-300 dark:hover:border-gray-600 dark:hover:bg-gray-800 dark:hover:text-white'}
      >
        {/* Heroicons, the set the rest of the header already draws from, rather than
            a hand-rolled arc: its rotation glyph carries a proper gap between the
            arrowhead and the start of the stroke, where the previous one nearly
            closed the circle and read as a smudge at this size. */}
        <ArrowPathIcon className={`h-4 w-4 ${reloading ? 'animate-spin' : ''}`} strokeWidth={2} aria-hidden="true" />
        {updateReady && (
          <span
            data-testid="app-update-badge"
            className="absolute top-0 right-0 h-2.5 w-2.5 rounded-full bg-blue-500 ring-2 ring-white dark:ring-slate-900"
          />
        )}
      </button>
    </Tooltip>
  );
}
