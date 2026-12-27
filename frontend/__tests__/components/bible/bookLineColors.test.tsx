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
let width = 1200;
const mockPhoneTool = { inHand: null, color: 'yellow', pencilColor: 'gray', palette: null, penTool: null, pressColored: jest.fn(), pressEraser: jest.fn(), pickColor: jest.fn(), pickPencilColor: jest.fn(), putAway: jest.fn() };
/** A `min-width` query in px or rem against the reader's width. */
const wideEnough = (query: string) => {
  const [, value, unit] = /min-width:\s*(\d+)(px|rem)/.exec(query) ?? [];
  return Boolean(value) && Number(value) * (unit === 'rem' ? 16 : 1) <= width;
};
jest.mock('@/components/bible/marks/useReaderMarks', () => {
  const actual = jest.requireActual('@/components/bible/marks/useReaderMarks');
  const { createElement } = jest.requireActual('react');
  return {
    ...actual,
    useReaderMarks: (...args: unknown[]) => ({ ...actual.useReaderMarks(...args), tools: createElement('span', { 'data-testid': 'line-tools' }), phoneTool: mockPhoneTool, toolsRoom: true, colorsOut: mockColorsOut }),
  };
});

const book = { id: 'Ruth', chapters: [['¶Павел, Апостол', 'Тимофею'], ['¶Итак прежде всего'], ['¶Третья глава'], ['¶Четвёртая глава']] };

beforeEach(() => {
  mockColorsOut = false;
  width = 1200;
  document.documentElement.removeAttribute('data-inside-beside');
  window.matchMedia = jest.fn((query: string) => ({
    matches: query === '(hover: hover)' || wideEnough(query), media: query, onchange: null,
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
// 67 rem; while a tool's colours are out the search folds to its magnifier and gives them its room.
it('folds the book line\'s search while a tool\'s colours are out, and keeps the line one row', async () => {
  const { rerender } = render(<BibleBookReader bible="rst" initialBible="rst" onChangeBible={jest.fn()} bookId="Ruth" initialPlace={null} onOpenBook={jest.fn()} />);
  await screen.findByText('Третья глава');
  const line = screen.getByRole('heading', { level: 1, name: 'Ruth' }).closest('header') as HTMLElement;
  expect(within(line).getByTestId('line-tools')).toBeInTheDocument();
  expect(line).toHaveClass('[@media(min-width:42rem)]:flex-nowrap');
  expect(within(line).getByRole('button', { name: 'bible.search.openSearch' })).toHaveTextContent('bible.search.searchButton');

  mockColorsOut = true;
  rerender(<BibleBookReader bible="rst" initialBible="rst" onChangeBible={jest.fn()} bookId="Ruth" initialPlace={null} onOpenBook={jest.fn()} />);
  expect(within(line).getByRole('button', { name: 'bible.search.openSearch' })).not.toHaveTextContent('bible.search.searchButton');
});

const openReader = async () => {
  render(<BibleBookReader bible="rst" initialBible="rst" onChangeBible={jest.fn()} bookId="Ruth" initialPlace={null} onOpenBook={jest.fn()} />);
  await screen.findByText('Третья глава');
  return screen.getByRole('heading', { level: 1, name: 'Ruth' }).closest('header') as HTMLElement;
};

// The owner, 2026-12-26, on his iPad with the Bible beside a sermon (796 px of 1600): the tools and the translation stood on a
// second row, half empty. «Либо они помещаются наверх, либо вниз уходят, как на мобильном».
it('keeps the tools in one row with the search in half of an iPad: the search is its magnifier alone', async () => {
  width = 796;
  document.documentElement.setAttribute('data-inside-beside', '');
  const line = await openReader();
  expect(within(line).getByTestId('line-tools')).toBeInTheDocument();
  expect(line).toHaveClass('[@media(min-width:42rem)]:flex-nowrap');
  expect(within(line).getByRole('button', { name: 'bible.search.openSearch' })).not.toHaveTextContent('bible.search.searchButton');
  expect(screen.queryByRole('toolbar', { name: 'bible.marks.toolbar' })).not.toBeInTheDocument();
});

it('puts the tools at the bottom, as on a phone, in a Bible beside a page too narrow for them, and leaves the translation in the line', async () => {
  width = 716;
  document.documentElement.setAttribute('data-inside-beside', '');
  const line = await openReader();
  expect(within(line).queryByTestId('line-tools')).not.toBeInTheDocument();
  expect(within(line).getByRole('button', { name: 'bible.changeTranslation' })).toBeInTheDocument();
  const capsule = screen.getByRole('toolbar', { name: 'bible.marks.toolbar' });
  expect(line).not.toContainElement(capsule);
  expect(capsule.parentElement).toHaveClass('fixed', 'inset-x-0');
  expect(screen.getAllByRole('button', { name: /textScale.open|Text size/ })).toHaveLength(1);
});
