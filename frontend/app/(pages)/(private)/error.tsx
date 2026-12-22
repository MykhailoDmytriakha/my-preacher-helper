'use client';

import { ArrowLeftIcon, ArrowPathIcon } from '@heroicons/react/24/outline';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';

import { recordDiagnostic } from '@/utils/appDiagnostics';
import { isChunkLoadFailure, reloadBlockedByWords, reloadOnceWhenWordsAreSafe, retryChunkLoad } from '@/utils/chunkLoadRecovery';
import { canGoBackToPage } from '@/utils/modalHistory.client';
import { PAGE_SIDE } from '@/utils/phoneWidth';
import { reloadPage } from '@/utils/reloadPage';
import { runtimeErrorDetails } from '@/utils/runtimeErrorDetails';
import { useTranslation } from '@locales/useTranslation';

/**
 * A page of the signed-in app failed to draw. The shell around it stays — header, menu — and the person leaves by a
 * button: the installed app on an iPad has no address bar and no reload, so without this screen the only way out of
 * a failed page was to close the app and open it again (owner, 2026-12-08).
 *
 * The failure goes into the device's technical report here: an error a boundary has taken is not always reported to
 * the window, where `DiagnosticsRecorder` listens.
 */
export default function PrivatePageError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  const { t } = useTranslation();
  const router = useRouter();
  const heading = useRef<HTMLHeadingElement>(null);

  useEffect(() => { heading.current?.focus(); }, []);

  useEffect(() => {
    recordDiagnostic('runtime-error', {
      ...runtimeErrorDetails({ error }, window.location, process.env.NEXT_PUBLIC_APP_VERSION ?? 'dev'),
      source: 'page-boundary',
    });
  }, [error]);
  // The reload comes once the failed page's editors have handed their words over, and not at all while any are still on their way.
  const [wordsKept, setWordsKept] = useState(false);
  useEffect(() => reloadOnceWhenWordsAreSafe(error, reloadPage, outcome => setWordsKept(reloadBlockedByWords(outcome))), [error]);
  // A page whose code failed to load is drawn again only by loading the document anew: `reset` meets the same failure.
  const retry = isChunkLoadFailure(error) ? () => retryChunkLoad(reloadPage, () => setWordsKept(true)) : reset;

  // The framework lets go of a failed page when the path changes. A step back that changes only what follows the `?`
  // (a tab of the same page) leaves it standing: let go of it here, as soon as the address is another one.
  const pathname = usePathname() ?? '';
  const address = `${pathname}?${useSearchParams()?.toString() ?? ''}`;
  const failedAt = useRef(address);
  useEffect(() => {
    if (address !== failedAt.current) reset();
  }, [address, reset]);

  // The page before this one when there is one. A page opened directly has none: the dashboard is the way out, and
  // a dashboard that failed itself is drawn again.
  const back = () => {
    if (canGoBackToPage()) router.back();
    else if (pathname === '/dashboard') reset();
    else router.push('/dashboard');
  };

  return (
    <section role="alert" className={`mx-auto flex min-h-[60vh] max-w-md flex-col items-center justify-center gap-4 ${PAGE_SIDE[6]} py-12 text-center`}>
      <h1 ref={heading} tabIndex={-1} className="text-xl font-semibold text-gray-900 dark:text-gray-100">{t('pageError.title')}</h1>
      <button type="button" onClick={back} className="group order-first flex flex-col items-center gap-2 focus:outline-none">
        <span className="flex h-14 w-14 items-center justify-center rounded-full bg-blue-600 text-white shadow-md transition-colors group-hover:bg-blue-700 group-focus-visible:ring-2 group-focus-visible:ring-blue-400 group-focus-visible:ring-offset-2 dark:group-focus-visible:ring-offset-gray-900">
          <ArrowLeftIcon className="h-6 w-6" aria-hidden="true" />
        </span>
        <span className="text-sm font-medium text-blue-700 dark:text-blue-300">{t('pageError.back')}</span>
      </button>
      <p className="text-sm text-gray-600 dark:text-gray-300">{t('pageError.body')}</p>
      {wordsKept && <p role="status" className="text-sm font-medium text-amber-800 dark:text-amber-300">{t('pageError.wordsKept')}</p>}
      <p className="text-sm text-gray-500 dark:text-gray-400">{t('pageError.report')}</p>
      <button type="button" onClick={retry}
        className="mt-2 inline-flex items-center gap-2 rounded-lg border border-gray-300 px-4 py-2 text-sm font-medium text-gray-700 hover:bg-gray-50 dark:border-gray-600 dark:text-gray-200 dark:hover:bg-gray-800">
        <ArrowPathIcon className="h-4 w-4" aria-hidden="true" />
        {t('pageError.retry')}
      </button>
    </section>
  );
}
