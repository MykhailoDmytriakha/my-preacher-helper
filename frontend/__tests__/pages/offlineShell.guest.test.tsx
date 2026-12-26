import { render, screen, waitFor } from '@testing-library/react';

import OfflineShell from '@/~offline/page';
import { isGuestVisit } from '@/utils/guestVisit';

jest.mock('next/navigation', () => ({
  ...jest.requireActual('next/navigation'),
  useRouter: () => ({ push: jest.fn(), replace: jest.fn(), back: jest.fn(), prefetch: jest.fn() }),
  usePathname: () => '/~offline',
  useSearchParams: () => new URLSearchParams(''),
}));
jest.mock('@/providers/AuthProvider', () => ({ useAuth: () => ({ user: null, loading: false }) }));
jest.mock('@/(pages)/(private)/dashboard/page', () => () => <p>Home content</p>);
jest.mock('@/(pages)/(private)/bible/page', () => () => <p>Bible text</p>);

afterEach(() => window.history.replaceState(null, '', '/'));

it('opens the Bible to a guest when the document itself did not come', async () => {
  window.history.replaceState(null, '', '/bible?book=zephaniah&at=2:5&tr=rst');
  render(<OfflineShell />);
  expect(await screen.findByText('Bible text')).toBeInTheDocument();
  expect(isGuestVisit()).toBe(true);
});

it('still gives a guest the card for a private page', async () => {
  window.history.replaceState(null, '', '/dashboard');
  render(<OfflineShell />);
  await waitFor(() => expect(screen.getByRole('link')).toHaveAttribute('href', '/dashboard'));
  expect(screen.queryByText('Home content')).not.toBeInTheDocument();
});
