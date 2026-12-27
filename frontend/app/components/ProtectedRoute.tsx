'use client';

import { useRouter } from 'next/navigation';
import { useEffect } from 'react';

import { PageSpinner } from '@/components/ui/PageSpinner';
import { useGuestVisit } from '@/hooks/useGuestVisit';
import { useAuth } from '@/providers/AuthProvider';
import { useLocalRecordsReady } from '@/utils/localMirror.client';

interface ProtectedRouteProps {
  children: React.ReactNode;
  redirectTo?: string;
  /** What a page open to guests shows without an account (`utils/guestVisit.ts`); without it the guest is led to sign in. */
  guest?: React.ReactNode;
}

export default function ProtectedRoute({ children, redirectTo = '/', guest }: ProtectedRouteProps) {
  const { user, loading } = useAuth();
  const router = useRouter();
  const guestVisit = useGuestVisit();
  const recordsReady = useLocalRecordsReady();

  const asksToSignIn = guest === undefined;

  useEffect(() => {
    if (!loading && !user && asksToSignIn) router.replace(redirectTo);
  }, [user, loading, router, redirectTo, asksToSignIn]);

  // The provider waits for Firebase's persisted-session restoration. Storage keys and elapsed time
  // cannot prove that the person is signed in (BUG-20260810-auth-mirrors-in-localstorage).
  // Signed in while a guest's page is open (another tab): that visit ends first, so the person's page begins as their own.
  // Nor is a page drawn over records the device has lost and is getting back (`localMirror.client.ts`).
  if (loading || !recordsReady || (user && guestVisit)) return <PageSpinner />;
  if (!user) return guest ?? <PageSpinner />;
  return <>{children}</>;
}
