'use client';

import { useEffect, useRef, useState } from 'react';

import { recordDiagnostic } from '@/utils/appDiagnostics';
import { isChunkLoadFailure, reloadBlockedByWords, reloadOnceWhenWordsAreSafe, retryChunkLoad } from '@/utils/chunkLoadRecovery';
import { runtimeErrorDetails } from '@/utils/runtimeErrorDetails';
import { useTranslation } from '@locales/useTranslation';

import './globals.css';

/**
 * The whole app failed to draw — a failure above every page's own screen (`(pages)/(private)/error.tsx`). Nothing of
 * the shell is left, so the ways out are the plainest: one step back in history, a fresh load of the dashboard, or
 * this address again. Without this screen the installed app showed the framework's bare «Application error» and had
 * to be closed and opened again (owner, 2026-12-08).
 *
 * «Назад» promises nothing it cannot keep: a step back may lead to the same address (a window's extra history entry)
 * or nowhere (the first entry), and then the dashboard link is the way out — it is a link, it loads the app anew.
 */
export default function GlobalError({ error }: { error: Error & { digest?: string } }) {
  const { t, language } = useTranslation();
  const heading = useRef<HTMLHeadingElement>(null);

  useEffect(() => { heading.current?.focus(); }, []);

  useEffect(() => {
    recordDiagnostic('runtime-error', {
      ...runtimeErrorDetails({ error }, window.location, process.env.NEXT_PUBLIC_APP_VERSION ?? 'dev'),
      source: 'app-boundary',
    });
  }, [error]);
  const [wordsKept, setWordsKept] = useState(false);
  useEffect(() => reloadOnceWhenWordsAreSafe(error, () => window.location.reload(), outcome => setWordsKept(reloadBlockedByWords(outcome))), [error]);

  const retry = () => {
    if (isChunkLoadFailure(error)) retryChunkLoad(() => window.location.reload(), () => setWordsKept(true));
    else window.location.reload();
  };

  const outline = 'rounded-lg border border-gray-300 px-4 py-2 text-sm font-medium text-gray-700 dark:border-gray-600 dark:text-gray-200';
  return (
    <html lang={language}>
      <body className="bg-white text-gray-900 dark:bg-gray-900 dark:text-gray-100">
        <main className="mx-auto flex min-h-screen max-w-md flex-col items-center justify-center px-6 py-12 text-center">
          <div role="alert" className="flex flex-col items-center gap-4">
            <h1 ref={heading} tabIndex={-1} className="text-xl font-semibold">{t('pageError.title')}</h1>
            <button type="button" onClick={() => window.history.back()} className="order-first flex flex-col items-center gap-2">
              <span className="flex h-14 w-14 items-center justify-center rounded-full bg-blue-600 text-2xl text-white shadow-md" aria-hidden="true">←</span>
              <span className="text-sm font-medium text-blue-700 dark:text-blue-300">{t('pageError.back')}</span>
            </button>
            <p className="text-sm text-gray-600 dark:text-gray-300">{t('pageError.body')}</p>
            {wordsKept && <p role="status" className="text-sm font-medium text-amber-800 dark:text-amber-300">{t('pageError.wordsKept')}</p>}
            <p className="text-sm text-gray-500 dark:text-gray-400">{t('pageError.report')}</p>
            <div className="mt-2 flex flex-wrap items-center justify-center gap-3">
              {/* A link on purpose: it loads the app anew, which a router that has failed cannot do. */}
              {/* eslint-disable-next-line @next/next/no-html-link-for-pages */}
              <a href="/dashboard" className={outline}>{t('pageError.home')}</a>
              <button type="button" onClick={retry} className={outline}>{t('pageError.retry')}</button>
            </div>
          </div>
        </main>
      </body>
    </html>
  );
}
