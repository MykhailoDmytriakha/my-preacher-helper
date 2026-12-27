import { act, render, screen, waitFor } from '@testing-library/react';

import PrivateLayout from '@/(pages)/(private)/layout';
import BiblePage from '@/(pages)/(private)/bible/page';
import { GuestBible } from '@/components/bible/GuestBible';
import ProtectedRoute from '@/components/ProtectedRoute';
import { createBrowserDataEngine } from '@/data-engine/browser.client';
import { isGuestVisit } from '@/utils/guestVisit';

import rstZephaniah from '../../public/bible-text/rst/v1/zephaniah.json';

/**
 * A LINK TO A VERSE OPENS WITHOUT AN ACCOUNT (the owner, 2026-12-26). The real layout and the real reader: what a guest is
 * given, and that nothing of the private workspace is mounted for them.
 */
let mockPath = '/bible';
const mockReplace = jest.fn();
let mockUser: { uid: string } | null = null;

jest.mock('next/navigation', () => ({
  ...jest.requireActual('next/navigation'),
  useRouter: () => ({ push: jest.fn(), replace: mockReplace, back: jest.fn(), prefetch: jest.fn() }),
  usePathname: () => mockPath,
  useSearchParams: () => new URLSearchParams(window.location.search),
}));
jest.mock('@/providers/AuthProvider', () => ({ useAuth: () => ({ user: mockUser, loading: false, isAuthenticated: Boolean(mockUser) }) }));
jest.mock('@/data-engine/browser.client', () => ({ createBrowserDataEngine: jest.fn(() => { throw new Error('no engine for a guest'); }) }));

const requested = () => (global.fetch as jest.Mock).mock.calls.map(([url]) => String(url));

beforeEach(() => {
  mockPath = '/bible';
  mockUser = null;
  mockReplace.mockClear();
  window.localStorage.clear();
  window.sessionStorage.clear();
  document.cookie = 'lang=; Max-Age=0; path=/';
  window.history.replaceState(null, '', '/bible?book=zephaniah&at=2:5&tr=rst');
  window.matchMedia = jest.fn((query: string) => ({
    matches: true, media: query, onchange: null, addEventListener: jest.fn(), removeEventListener: jest.fn(),
    addListener: jest.fn(), removeListener: jest.fn(), dispatchEvent: jest.fn(),
  })) as unknown as typeof window.matchMedia;
  window.scrollTo = jest.fn();
  Element.prototype.scrollIntoView = jest.fn();
  global.fetch = jest.fn(async () => ({
    ok: true, status: 200, json: async () => rstZephaniah, clone() { return this; },
  })) as unknown as typeof fetch;
});

const open = async () => {
  const view = render(<PrivateLayout><BiblePage /></PrivateLayout>);
  await waitFor(() => expect(document.querySelector('[data-verse="2:5"]')).toBeInTheDocument());
  await act(async () => { await new Promise((done) => { setTimeout(done, 50); }); });
  return view;
};

it('opens the book of the link in the Bible of the link, though the device reads another', async () => {
  window.localStorage.setItem('bible:translation', 'kjv');
  await open();
  expect(requested().some((url) => url.includes('/rst/'))).toBe(true);
  expect(requested().some((url) => url.includes('/kjv/'))).toBe(false);
  expect(window.localStorage.getItem('bible:translation')).toBe('kjv');
  expect(mockReplace).not.toHaveBeenCalled();
});

it('asks no route of the server, opens no data engine and leaves no trace of the person on the device', async () => {
  window.localStorage.setItem('bible:place-trail', JSON.stringify({ links: [{ book: 'Ruth', chapter: 2, verse: 4, bible: 'rst' }], at: 0 }));
  const before = window.localStorage.getItem('bible:place-trail');
  const { unmount } = await open();
  expect(requested().filter((url) => url.includes('/api/'))).toEqual([]);
  expect(createBrowserDataEngine).not.toHaveBeenCalled();
  unmount();
  expect(window.localStorage.getItem('bible:place-trail')).toBe(before);
  expect(window.localStorage.getItem('bible:last-place')).toBeNull();
  expect(isGuestVisit()).toBe(false);
});

it('reads the choice of the person again when they sign in while the page is open', async () => {
  window.localStorage.setItem('bible:translation', 'kjv');
  const view = await open();
  expect(requested().some((url) => url.includes('/kjv/'))).toBe(false);
  mockUser = { uid: 'person' };
  const wasGuest: boolean[] = [];
  const Page = () => { wasGuest.push(isGuestVisit()); return <p>Own page</p>; };
  view.rerender(<ProtectedRoute guest={<GuestBible><Page /></GuestBible>}><Page /></ProtectedRoute>);
  expect(await screen.findByText('Own page')).toBeInTheDocument();
  expect(wasGuest).not.toContain(true);
});

it('shows the text without waiting for the offline copy to be prepared', async () => {
  window.__mphOfflineWorkerReady = new Promise(() => undefined);
  try {
    await open();
  } finally {
    delete window.__mphOfflineWorkerReady;
  }
});

it('offers the way in, and none of the sections or settings', async () => {
  await open();
  const links = screen.getAllByRole('link').map((link) => link.getAttribute('href'));
  expect(new Set(links)).toEqual(new Set(['/']));
});

it('ignores an analysis, a way back and the recent places named in an address', async () => {
  window.history.replaceState(null, '', '/bible?book=zephaniah&at=2:5&tr=rst&analysis=somebody&from=%2Fsermons%2Fsomebody&view=recent');
  await open();
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  expect(createBrowserDataEngine).not.toHaveBeenCalled();
  expect(document.body.innerHTML).not.toContain('/sermons');
});

it.each(['/dashboard', '/sermons/1', '/studies', '/settings/bible'])('leads a guest of %s to sign in, as before', (path) => {
  mockPath = path;
  render(<PrivateLayout><p>Private words</p></PrivateLayout>);
  expect(screen.queryByText('Private words')).not.toBeInTheDocument();
  expect(mockReplace).toHaveBeenCalledWith('/');
});
