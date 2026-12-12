import { render, screen, within } from '@testing-library/react';
import React from 'react';

import DashboardContent from '@/components/dashboard/DashboardContent';

import type { Sermon } from '@/models/models';

// Headings in Russian, counts interpolated, so the test reads what a person reads.
jest.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, options?: { count?: number }) => (key === 'calendar.analytics.monthModalCount' ? `${options?.count} проп.` : key),
    i18n: { language: 'ru', resolvedLanguage: 'ru' },
  }),
}));
// The card is its own subject; here only which card stands under which heading.
jest.mock('@/components/dashboard/SermonCard', () => ({ __esModule: true, default: ({ sermon }: { sermon: Sermon }) => <article>{sermon.title}</article> }));

const church = { id: 'c', name: 'Church' };
const preached = (id: string, date: string): Sermon => ({ id, title: id, verse: '', date: '2025-01-01', thoughts: [], userId: 'u',
  preachDates: [{ id: `${id}-d`, date, status: 'preached', church, createdAt: '2025-01-01T00:00:00Z' }] } as Sermon);
const active = (id: string): Sermon => ({ id, title: id, verse: '', date: '2025-01-01', thoughts: [], userId: 'u' } as Sermon);
const props = (tab: 'active' | 'preached' | 'all', list: Sermon[]) => ({
  loading: false, sermons: list, processedSermons: list, searchSnippetsById: {}, allSeries: [], searchQuery: '', setSearchQuery: jest.fn(), activeTab: tab,
});
const sections = () => screen.getAllByRole('region').map((region) => ({
  heading: within(region).getByTestId('sermon-month-heading').textContent,
  cards: within(region).queryAllByRole('article').map((a) => a.textContent),
}));

describe('the sermon list by month', () => {
  it('«Preached» stands by month, latest first, each heading the month in words and its count', () => {
    render(<DashboardContent {...props('preached', [preached('may', '2025-05-25'), preached('dec', '2026-12-06'), preached('nov', '2026-11-22'), preached('nov-2', '2026-11-30')])} />);
    const shown = sections();
    expect(shown.map((s) => s.cards)).toEqual([['dec'], ['nov-2', 'nov'], ['may']]);
    expect(shown.map((s) => s.heading)).toEqual(['Декабрь 20261 проп.', 'Ноябрь 20262 проп.', 'Май 20251 проп.']);
  });

  it('a sermon preached twice in one month is two cards, with no key clash', () => {
    const error = jest.spyOn(console, 'error').mockImplementation(() => {});
    const twice = { ...preached('twice', '2026-12-06'), preachDates: [
      { id: 'a', date: '2026-12-06', status: 'preached' as const, church, createdAt: '2025-01-01T00:00:00Z' },
      { id: 'b', date: '2026-12-20', status: 'preached' as const, church, createdAt: '2025-01-01T00:00:00Z' },
    ] } as Sermon;
    render(<DashboardContent {...props('preached', [twice])} />);
    expect(sections()).toEqual([{ heading: 'Декабрь 20262 проп.', cards: ['twice', 'twice'] }]);
    expect(error.mock.calls.some((call) => String(call[0]).includes('same key'))).toBe(false);
    error.mockRestore();
  });

  it('«All» puts the active sermons first, then the months', () => {
    render(<DashboardContent {...props('all', [preached('dec', '2026-12-06'), active('draft')])} />);
    expect(sections().map((s) => s.cards)).toEqual([['draft'], ['dec']]);
  });

  it('«Active» stays one grid, with no month headings', () => {
    render(<DashboardContent {...props('active', [active('a'), active('b')])} />);
    expect(screen.queryAllByTestId('sermon-month-heading')).toHaveLength(0);
    expect(screen.getAllByRole('article')).toHaveLength(2);
  });
});
