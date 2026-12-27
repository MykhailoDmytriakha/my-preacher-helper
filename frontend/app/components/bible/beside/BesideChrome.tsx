'use client';

import { useRouter } from 'next/navigation';
import { useEffect, type ReactNode } from 'react';

import PageGestures from '@/components/navigation/PageGestures';
import { usePublishedShellHeader, useShellHeaderCollapse } from '@/components/navigation/shellHeader';
import { OfflinePageMemory } from '@/components/OfflinePageMemory';
import { TOP_BAR_SURFACE } from '@/utils/themeColors';
import { useTranslation } from '@locales/useTranslation';

import { BesideCloseButton } from './BesideCloseButton';
import { askPage, hrefForPage, insideBeside, isBiblePath } from './frame';
import { keepScrollInFrame } from './frameScroll';
import { keepTouchInFrame } from './frameTouch';

if (insideBeside()) {
  keepScrollInFrame();
  keepTouchInFrame();
}

/** A narrow reader lends its controls to the bar above it, as to the app's bar on a phone (`shellHeader.tsx`). */
function BesideBar() {
  const { t } = useTranslation();
  const header = usePublishedShellHeader();
  const { rowRef, collapsed, expand } = useShellHeaderCollapse(header !== null);
  return (
    <nav aria-label={t('bible.title')} className={`sticky top-0 z-40 ${header ? 'border-b border-gray-200 dark:border-gray-700/70' : ''} ${TOP_BAR_SURFACE}`}>
      {/* The bar stays in the page: what sticks under it measures it from the start (`useStickyOffsets`). */}
      {header ? <div ref={rowRef} className={`flex items-center gap-1 pl-3 pr-1 ${collapsed ? 'py-0' : 'py-1'}`}>
        <div className="min-w-0 flex-1">
          {collapsed ? (
            <button type="button" onClick={expand} aria-label={t('bible.expandHeader')}
              className="block h-9 w-full truncate pl-10 text-center text-sm font-semibold text-gray-900 dark:text-gray-100">
              {header.compact}
            </button>
          ) : header.content}
        </div>
        <BesideCloseButton className={collapsed ? 'h-9' : ''} />
      </div> : null}
    </nav>
  );
}

/**
 * THE FRAME'S SIDE of the Bible beside a page (`frame.ts`): the reader without the app's bar, its notices and the workers of
 * the queues — the page has them, and two would say everything twice. Whatever leads out of the Bible opens in the page.
 */
export function BesideChrome({ pathname, search, children }: { pathname: string; search: string; children: ReactNode }) {
  const router = useRouter();
  const bible = isBiblePath(pathname);

  useEffect(() => askPage({ ask: 'ready' }), []);
  useEffect(() => {
    const onClick = (event: MouseEvent) => {
      if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      const link = (event.target as Element | null)?.closest?.('a[href]');
      const href = link instanceof HTMLAnchorElement ? hrefForPage(link) : null;
      if (!href) return;
      // The link's own handlers still run (a window closing behind it); the router sees the press is taken.
      event.preventDefault();
      askPage({ ask: 'open', href });
    };
    document.addEventListener('click', onClick, true);
    return () => document.removeEventListener('click', onClick, true);
  }, []);

  // A move the router made by itself (a row of a window, a toast's button): the page goes there, the Bible goes back.
  useEffect(() => {
    if (bible) return;
    askPage({ ask: 'open', href: `${pathname}${search ? `?${search}` : ''}${window.location.hash}` });
    router.back();
  }, [bible, pathname, router, search]);

  return (
    <PageGestures enabled={false} className="min-h-screen bg-white dark:bg-gray-900">
      <OfflinePageMemory address={`${pathname}?${search}`} />
      <BesideBar />
      <main id="main-content" tabIndex={-1} className="mx-auto px-4 py-3">
        {bible ? children : null}
      </main>
    </PageGestures>
  );
}
