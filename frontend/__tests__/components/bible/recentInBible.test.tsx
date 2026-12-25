import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import { BibleBookList } from '@/components/bible/BibleBookList';
import { RecentInBibleHome, RecentInBibleList, useRecentInBible } from '@/components/bible/recent/RecentInBible';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const mockCollections: Record<string, unknown[]> = {};
jest.mock('@/hooks/useResolvedUid', () => ({ useResolvedUid: () => ({ uid: 'u', isAuthLoading: false }) }));
jest.mock('@/data-engine/react.client', () => ({
  ...jest.requireActual('@/data-engine/react.client'),
  useDataCollection: (name: string | null) => ({
    loading: false, error: null,
    state: { complete: true, documents: (mockCollections[name ?? ''] ?? []).map((value) => ({ resource: { collection: name, id: (value as { id: string }).id }, value })) },
  }),
}));

const today = new Date();
const marks = (book: string, verses: object, markedAt: object = {}, owner = 'u') =>
  ({ id: `${owner}-${book}`, userId: owner, bible: 'rst', book, verses, markedAt, updatedAt: '2026-01-01T00:00:00.000Z' });

beforeEach(() => {
  Object.keys(mockCollections).forEach((name) => { delete mockCollections[name]; });
  window.matchMedia = jest.fn(() => ({ matches: false, addEventListener: jest.fn(), removeEventListener: jest.fn() })) as unknown as typeof window.matchMedia;
  global.fetch = jest.fn(async (url: string) => {
    const file = /bible-text\/(.+\.json)/.exec(String(url))?.[1];
    if (!file) throw new Error('offline');
    const body = readFileSync(join(process.cwd(), 'public/bible-text', file), 'utf8');
    return { ok: true, status: 200, headers: new Headers(), json: async () => JSON.parse(body), text: async () => body, clone() { return this; } };
  }) as unknown as typeof fetch;
});

function Home() {
  return <RecentInBibleHome recent={useRecentInBible('ru')} reading="rst" locale="ru" />;
}

describe('Home', () => {
  it('shows the marked words with a way to their verse, and the way to all of them', async () => {
    mockCollections.bibleMarks = [marks('Romans', { v8_1: { p: '1-4-blue' } }, { v8_1: today.toISOString() })];
    render(<Home />);
    const block = screen.getByRole('region', { name: 'bible.recent.title' });
    await waitFor(() => expect(block).toHaveTextContent('нет ныне никакого осуждения'));
    expect(block).not.toHaveTextContent('Итак');
    expect(block).toHaveTextContent('dashboardHome.time.today');
    const [all, chapter] = within(block).getAllByRole('link');
    expect(all).toHaveAttribute('href', '/bible?view=recent');
    expect(chapter).toHaveAttribute('href', '/bible?book=romans&at=8%3A1&to=1&tr=rst&from=%2Fdashboard');
  });

  it('is not there for a person with nothing marked, nor for another person\'s marks', () => {
    mockCollections.bibleMarks = [marks('Romans', { v8_1: { p: '1-4-blue' } }, {}, 'someone')];
    const { container } = render(<Home />);
    expect(container).toBeEmptyDOMElement();
  });
});

describe('the Bible\'s first page', () => {
  it('says plainly that an old mark\'s day was not recorded', () => {
    mockCollections.bibleMarks = [marks('Isaiah', { v40_31: { p: '0-3-yellow' } })];
    render(<RecentInBibleList bible="rst" locale="ru" />);
    expect(screen.getByRole('region', { name: 'bible.recent.earlier' })).toHaveTextContent('bible.recent.noDay');
  });

  it('opens a place marked in another translation in that translation, for this visit', async () => {
    mockCollections.bibleMarks = [marks('Isaiah', { v40_31: { p: '0-3-yellow' } })];
    const onOpenHref = jest.fn();
    render(<RecentInBibleList bible="kjv" locale="en" onOpenHref={onOpenHref} />);
    await userEvent.click(screen.getByRole('link'));
    expect(onOpenHref).toHaveBeenCalledWith(expect.stringContaining('visit=rst'));
  });

  it('says so when a book\'s text did not come, and keeps the place to open', async () => {
    global.fetch = jest.fn(async () => { throw new Error('offline'); }) as unknown as typeof fetch;
    mockCollections.bibleMarks = [marks('Isaiah', { v40_31: { p: '0-3-yellow' } })];
    render(<RecentInBibleList bible="rst" locale="ru" />);
    expect(await screen.findByText('bible.placeTextFailed')).toBeInTheDocument();
    expect(screen.getByRole('link')).toHaveTextContent('40:31');
  });

  it('comes back to as many places as it showed', async () => {
    mockCollections.bibleMarks = [marks('Psalms', Object.fromEntries(Array.from({ length: 30 }, (_, index) => [`v${index + 1}_1`, { p: '0-0-gray' }])))];
    const list = <RecentInBibleList bible="rst" locale="ru" />;
    const { unmount } = render(list);
    expect(screen.getAllByRole('link')).toHaveLength(20);
    await userEvent.click(screen.getByRole('button', { name: 'bible.recent.showMore' }));
    unmount();
    render(list);
    expect(screen.getAllByRole('link')).toHaveLength(30);
    window.history.replaceState(null, '');
  });

  it('switches between the books and the recent places', async () => {
    const onView = jest.fn();
    const page = (view: 'books' | 'recent') => <BibleBookList bible="rst" lastPlace={null} onOpen={jest.fn()} onChangeBible={jest.fn()} view={view} onView={onView} />;
    const { rerender } = render(page('books'));
    expect(screen.queryByText('bible.recent.empty')).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'bible.recent.recent' }));
    expect(onView).toHaveBeenCalledWith('recent');
    rerender(page('recent'));
    expect(screen.getByRole('button', { name: 'bible.recent.recent' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByText('bible.recent.empty')).toBeInTheDocument();
  });
});
