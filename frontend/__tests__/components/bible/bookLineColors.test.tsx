import { ReaderShell } from '../../../test-utils/reader-shell';

import { render as renderUI, screen, within } from '@testing-library/react';

import { BibleBookReader } from '@/components/bible/BibleBookReader';
import { resetPlaceTrailForTests } from '@/components/bible/placeTrailStore';

const render = (ui: React.ReactNode) => renderUI(ui, { wrapper: ReaderShell });

// The reader's marks keep one form of the data engine per book; these tests mount no engine.
jest.mock('@/data-engine/react.client', () => ({
  ...jest.requireActual('@/data-engine/react.client'),
  useDataDocument: () => ({ data: null, loading: true, commit: jest.fn(), status: null, recoveryIdentity: {} }),
}));

// The marks as they are, with tools in the line and their colours out or not: what the book line is given.
let mockColorsOut = false;
jest.mock('@/components/bible/marks/useReaderMarks', () => {
  const actual = jest.requireActual('@/components/bible/marks/useReaderMarks');
  const { createElement } = jest.requireActual('react');
  return {
    ...actual,
    useReaderMarks: (...args: unknown[]) => ({ ...actual.useReaderMarks(...args), tools: createElement('span', { 'data-testid': 'line-tools' }), colorsOut: mockColorsOut }),
  };
});

const book = { id: 'Ruth', chapters: [['¶Павел, Апостол', 'Тимофею'], ['¶Итак прежде всего'], ['¶Третья глава'], ['¶Четвёртая глава']] };

beforeEach(() => {
  mockColorsOut = false;
  window.matchMedia = jest.fn((query: string) => ({
    matches: query === '(hover: hover)' || Number(/min-width:\s*(\d+)px/.exec(query)?.[1] ?? Infinity) <= 1200, media: query, onchange: null,
    addEventListener: jest.fn(), removeEventListener: jest.fn(), addListener: jest.fn(), removeListener: jest.fn(), dispatchEvent: jest.fn(),
  })) as unknown as typeof window.matchMedia;
  window.history.replaceState(null, '');
  window.sessionStorage.clear();
  window.localStorage.clear();
  resetPlaceTrailForTests();
  global.fetch = jest.fn(async () => ({ ok: true, status: 200, json: async () => book, clone() { return this; } })) as unknown as typeof fetch;
  Element.prototype.scrollIntoView = jest.fn();
  window.scrollTo = jest.fn() as unknown as typeof window.scrollTo;
});

// The owner, 2026-12-18 (variant 6 on the canvas): book, place, search, the three tools and the translation on one line from
// 73.75 rem; while a tool's colours are out the search folds to its magnifier and gives them its room.
it('folds the book line\'s search while a tool\'s colours are out, and keeps the line one row from 73.75 rem', async () => {
  const { rerender } = render(<BibleBookReader bible="rst" initialBible="rst" onChangeBible={jest.fn()} bookId="Ruth" initialPlace={null} onOpenBook={jest.fn()} />);
  await screen.findByText('Третья глава');
  const line = screen.getByRole('heading', { level: 1, name: 'Ruth' }).closest('header') as HTMLElement;
  expect(within(line).getByTestId('line-tools')).toBeInTheDocument();
  expect(line).toHaveClass('[@media(min-width:73.75rem)]:flex-nowrap');
  expect(within(line).getByRole('button', { name: 'bible.search.openSearch' })).toHaveTextContent('bible.search.searchButton');

  mockColorsOut = true;
  rerender(<BibleBookReader bible="rst" initialBible="rst" onChangeBible={jest.fn()} bookId="Ruth" initialPlace={null} onOpenBook={jest.fn()} />);
  expect(within(line).getByRole('button', { name: 'bible.search.openSearch' })).not.toHaveTextContent('bible.search.searchButton');
});
