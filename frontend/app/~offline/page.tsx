'use client';

import { useRouter, useSearchParams } from 'next/navigation';
import {
  Component,
  Suspense,
  lazy,
  useEffect,
  useState,
  type ComponentType,
  type ReactNode,
} from 'react';

import DashboardPage from '@/(pages)/(private)/dashboard/page';
import { GuestBible } from '@/components/bible/GuestBible';
import { PrivateChrome, PrivateWorkspace } from '@/components/PrivateWorkspace';
import { useAuth } from '@/providers/AuthProvider';
import { recordDiagnostic } from '@/utils/appDiagnostics';
import { getConnectivityStatus, subscribeToConnectivity } from '@/utils/connectivity';
import { isOpenToGuests } from '@/utils/guestVisit';
import { useLocalRecordsReady } from '@/utils/localMirror.client';
import { isPreachingShellDocument, resolveOfflineShellRoute, type OfflineShellRoute } from '@/utils/offlineShellRoutes';
import { runtimeErrorDetails } from '@/utils/runtimeErrorDetails';
import { useTranslation } from '@locales/useTranslation';

// Route-agnostic offline app-shell. The service worker serves this precached
// document as the navigation fallback whenever an offline navigation misses the
// cache (App Router SPA-visited routes only cache their RSC, not the HTML, so
// reloading them offline used to dead-end at /offline.html). The shell boots the
// React app from cache and dispatches on the requested path so high-value routes
// render their REAL content from the Firestore offline cache (deep per-route
// render — Phase 4 Increment 2) instead of a generic notice.
//
// Keep the dashboard in the shell bootstrap and other routes lazy so the shell stays small.
// Serwist independently precaches emitted application JS/CSS, including lazy route chunks;
// the build policy rejects missing code. A first view can happen before worker control,
// so runtime interception alone cannot guarantee that its code is retained for offline use.
// A never-viewed route can still lack its data even when its application code is available.
//
// This file renders on a failed document or after a weak-network deadline. Auth and the React Query client live in the ROOT layout; the
// data engine, the settings and the chrome come from the same PrivateWorkspace the
// private layout renders its pages in. The Suspense boundary covers pages reading
// useSearchParams (e.g. /sermons). Param detail routes (/sermons/[id] etc.) are
// wired too: their pages read the id via useRouteId (useParams ?? location.pathname),
// so they self-resolve the id when rendered in the shell — no body extraction needed.

type OfflineRoute = {
  Component: ComponentType;
  Layout?: ComponentType<{ children: ReactNode }>;
};

// Reuse the layout and page modules a normal visit already loads.
const SettingsSectionLayout = lazy(() => import('@/(pages)/(private)/settings/layout'));
const LAZY_ROUTES: Record<Exclude<OfflineShellRoute, 'dashboard'>, OfflineRoute> = {
  admin: { Component: lazy(() => import('@/(pages)/(private)/admin/page')) },
  settings: { Component: lazy(() => import('@/(pages)/(private)/settings/page')), Layout: SettingsSectionLayout },
  'settings:user': { Component: lazy(() => import('@/(pages)/(private)/settings/user/page')), Layout: SettingsSectionLayout },
  'settings:limits': { Component: lazy(() => import('@/(pages)/(private)/settings/limits/page')), Layout: SettingsSectionLayout },
  'settings:tags': { Component: lazy(() => import('@/(pages)/(private)/settings/tags/page')), Layout: SettingsSectionLayout },
  'settings:templates': { Component: lazy(() => import('@/(pages)/(private)/settings/templates/page')), Layout: SettingsSectionLayout },
  'settings:bible': { Component: lazy(() => import('@/(pages)/(private)/settings/bible/page')), Layout: SettingsSectionLayout },
  sermons: { Component: lazy(() => import('@/(pages)/(private)/sermons/page')) },
  series: { Component: lazy(() => import('@/(pages)/(private)/series/page')) },
  groups: { Component: lazy(() => import('@/(pages)/(private)/groups/page')) },
  prayers: { Component: lazy(() => import('@/(pages)/(private)/prayers/page')) },
  studies: { Component: lazy(() => import('@/(pages)/(private)/studies/page')) },
  studyShares: { Component: lazy(() => import('@/(pages)/(private)/studies/share-links/page')) },
  bible: { Component: lazy(() => import('@/(pages)/(private)/bible/page')) },
  calendar: { Component: lazy(() => import('@/(pages)/(private)/calendar/page')) },
  care: { Component: lazy(() => import('@/(pages)/(private)/care/page')) },
  councils: { Component: lazy(() => import('@/(pages)/(private)/care/council/page')) },
  orders: { Component: lazy(() => import('@/(pages)/(private)/care/orders/page')) },
  council: { Component: lazy(() => import('@/(pages)/(private)/care/council/[id]/page')) },
  councilConduct: { Component: lazy(() => import('@/(pages)/(private)/care/council/[id]/conduct/page')) },
  order: { Component: lazy(() => import('@/(pages)/(private)/care/orders/[id]/page')) },
  words: { Component: lazy(() => import('@/(pages)/(private)/care/word/page')) },
  word: { Component: lazy(() => import('@/(pages)/(private)/care/word/[id]/page')) },
  hardQuestions: { Component: lazy(() => import('@/(pages)/(private)/care/questions/page')) },
  hardQuestionTheme: { Component: lazy(() => import('@/(pages)/(private)/care/questions/[themeId]/page')) },
  hardQuestionBasis: { Component: lazy(() => import('@/(pages)/(private)/care/questions/[themeId]/basis/[basisId]/page')) },
  hardQuestion: { Component: lazy(() => import('@/(pages)/(private)/care/questions/[themeId]/[questionId]/page')) },
  groupConduct: { Component: lazy(() => import('@/(pages)/(private)/groups/[id]/conduct/page')) },
  prayer: { Component: lazy(() => import('@/(pages)/(private)/prayers/[id]/page')) },
  sermon: { Component: lazy(() => import('@/(pages)/(private)/sermons/[id]/page')) },
  seriesDetail: { Component: lazy(() => import('@/(pages)/(private)/series/[id]/page')) },
  study: { Component: lazy(() => import('@/(pages)/(private)/studies/[id]/page')) },
  group: { Component: lazy(() => import('@/(pages)/(private)/groups/[id]/page')) },
  sermonPlan: { Component: lazy(() => import('@/(pages)/(private)/sermons/[id]/plan/page')) },
  sermonManualPlan: { Component: lazy(() => import('@/(pages)/(private)/sermons/[id]/plan/manual/page')) },
  sermonStructure: { Component: lazy(() => import('@/(pages)/(private)/sermons/[id]/structure/page')) },
};

// Renders the generic card if a lazy route's chunk can't be loaded (offline +
// never visited online, so defaultCache never cached the chunk) or the page throws.
class OfflineRouteBoundary extends Component<{ fallback: ReactNode; children: ReactNode }, { hasError: boolean }> {
  state = { hasError: false };
  static getDerivedStateFromError() {
    return { hasError: true };
  }
  // The card says «not available here» for a missing chunk and for a page that failed alike; the technical report
  // must tell them apart. An error a boundary took does not reach the window, where the recorder listens.
  componentDidCatch(error: unknown) {
    recordDiagnostic('runtime-error', {
      ...runtimeErrorDetails({ error }, window.location, process.env.NEXT_PUBLIC_APP_VERSION ?? 'dev'),
      source: 'offline-shell',
    });
  }
  render() {
    return this.state.hasError ? this.props.fallback : this.props.children;
  }
}

function GenericOfflineCard({ requestedPath, pending = false }: { requestedPath: string; pending?: boolean }) {
  const { t } = useTranslation();
  return (
    <main className="min-h-screen grid place-items-center bg-[#0b1220] px-6 text-slate-100">
      <div className="min-w-0 w-full max-w-md rounded-2xl border border-slate-700/60 bg-slate-900/60 p-8 text-center shadow-xl">
        <div className="mx-auto mb-4 grid h-12 w-12 place-items-center rounded-full bg-amber-500/15 text-2xl">
          📡
        </div>
        <h1 className="mb-2 text-xl font-semibold">{t(pending ? 'connection.offlinePage.opening' : 'connection.offlinePage.title')}</h1>
        <p role={pending ? 'status' : undefined} className="mb-1 text-sm text-slate-300">
          {t(pending ? 'connection.offlinePage.waiting' : 'connection.offlinePage.fromCache')}
        </p>
        {requestedPath ? (
          <p className="mb-6 truncate text-xs text-slate-500">{t('connection.offlinePage.requested', { path: requestedPath })}</p>
        ) : (
          <div className="mb-6" />
        )}

        <div className="flex flex-col gap-3">
          <a
            href="/dashboard"
            className="rounded-lg bg-blue-600 px-4 py-2.5 text-sm font-medium text-white transition hover:bg-blue-700"
          >
            {t('connection.offlinePage.home')}
          </a>
          <button
            type="button"
            onClick={() => window.location.reload()}
            className="rounded-lg border border-slate-600 px-4 py-2.5 text-sm font-medium text-slate-200 transition hover:bg-slate-800"
          >
            {t('buttons.retry')}
          </button>
        </div>
      </div>
    </main>
  );
}

// A page rendered by the shell sits in the same workspace and chrome the private layout
// gives it online. The router stands at /~offline here, so the address comes from the window.
function ShellWorkspace({ pathname, children }: { pathname: string; children: ReactNode }) {
  // Draws the chrome again when the page takes another view of itself (`utils/pageView.ts`): it leaves the screen for preaching.
  useSearchParams();
  return (
    <PrivateWorkspace>
      <PrivateChrome pathname={pathname} search={window.location.search.slice(1)}>
        {children}
      </PrivateChrome>
    </PrivateWorkspace>
  );
}

export default function OfflineShell() {
  // Keep the build-time and first client render identical until the real address is read.
  const [requestedPath, setRequestedPath] = useState<string | null>(null);
  const { user, loading } = useAuth();
  const recordsReady = useLocalRecordsReady();
  const router = useRouter();

  useEffect(() => {
    setRequestedPath(window.location.pathname);
  }, []);

  useEffect(() => {
    if (loading || user || !isPreachingShellDocument(new URL(window.location.href))) return;
    // An online preaching fallback keeps the sign-in behavior of the private layout.
    const openSignIn = () => { if (getConnectivityStatus()) router.replace('/'); };
    const unsubscribe = subscribeToConnectivity(openSignIn);
    openSignIn();
    return unsubscribe;
  }, [loading, user, router]);

  if (requestedPath === null) {
    return <GenericOfflineCard requestedPath="" pending />;
  }

  // The Bible opens without an account online, so it does here: a slow signal must not turn the link into a card.
  if (!loading && !user && isOpenToGuests(requestedPath)) {
    const { Component: Bible } = LAZY_ROUTES.bible;
    return (
      <OfflineRouteBoundary fallback={<GenericOfflineCard requestedPath={requestedPath} />}>
        <GuestBible>
          <Suspense fallback={<GenericOfflineCard requestedPath={requestedPath} pending />}><Bible /></Suspense>
        </GuestBible>
      </OfflineRouteBoundary>
    );
  }

  // The shell stands in for private pages, which the private layout guards online. Someone signed out
  // on this device gets the card, not a private page: the worker opens this shell at the start of the
  // app on a weak signal too (BUG-20261004-weak-network-delays-offline-navigation).
  // Nor is one drawn over records the device is getting back, as online (`ProtectedRoute`).
  if (loading || !user || !recordsReady) {
    return <GenericOfflineCard requestedPath={requestedPath} pending={loading || !recordsReady} />;
  }

  // Dashboard: static, guaranteed offline (the home).
  const route = resolveOfflineShellRoute(requestedPath);
  if (route === 'dashboard') {
    return (
      <ShellWorkspace pathname={requestedPath}>
        <Suspense fallback={<GenericOfflineCard requestedPath={requestedPath} pending />}>
          <DashboardPage />
        </Suspense>
      </ShellWorkspace>
    );
  }

  // Other routes: lazy chunk (cached on online visit) + graceful fallback.
  const lazyMatch = route ? LAZY_ROUTES[route] : null;
  if (lazyMatch) {
    const RouteComponent = lazyMatch.Component;
    const RouteLayout = lazyMatch.Layout;
    const content = <RouteComponent />;
    // The chrome hides itself for ?planView=preaching, offline as online.
    return (
      <OfflineRouteBoundary fallback={<GenericOfflineCard requestedPath={requestedPath} />}>
        <ShellWorkspace pathname={requestedPath}>
          <Suspense fallback={<GenericOfflineCard requestedPath={requestedPath} pending />}>
            {RouteLayout ? <RouteLayout>{content}</RouteLayout> : content}
          </Suspense>
        </ShellWorkspace>
      </OfflineRouteBoundary>
    );
  }

  return <GenericOfflineCard requestedPath={requestedPath} />;
}
