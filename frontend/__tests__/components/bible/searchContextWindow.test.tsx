import { prepareWordForms } from '../../../test-utils/bibleWordForms';

prepareWordForms(['ru']);

import { act, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import { BibleSearch } from '@/components/bible/search/BibleSearch';
import { resetLastSearchForTests } from '@/components/bible/search/lastSearch';
import { resetSearchHistoryForTests } from '@/components/bible/searchHistoryStore';
import { resetSearchIndexesForTests } from '@/utils/bibleSearch/searchIndexStore';

import type { VerseSheet } from '@/components/bible/VerseSheet';

/*
 * What leaves the window «В контексте» opens over the results (Codex review, 2026-12-27): the verse itself goes with
 * the search it was found by, a cross-reference read there is a place of its own.
 */
jest.mock('@/utils/bibleText', () => {
  const actual = jest.requireActual('@/utils/bibleText');
  const readBook = (bookId: string, bible: string) =>
    JSON.parse(jest.requireActual('fs').readFileSync(jest.requireActual('path').join(process.cwd(), 'public/bible-text', bible, 'v1', `${actual.bookSlug(bookId)}.json`), 'utf8'));
  return { ...actual, fetchBookText: jest.fn(async (bookId: string, bible: string) => readBook(bookId, bible)) };
});

type SheetProps = React.ComponentProps<typeof VerseSheet>;
const mockSheet: { props: SheetProps | null } = { props: null };
jest.mock('@/components/bible/VerseSheet', () => ({ VerseSheet: (props: SheetProps) => { mockSheet.props = props; return null; } }));
jest.mock('@/hooks/useGuestVisit', () => ({ useGuestVisit: () => true }));
const t = (key: string, options?: Record<string, unknown>) => (options && Object.keys(options).length ? `${key}${JSON.stringify(options)}` : key);
jest.mock('react-i18next', () => ({ useTranslation: () => ({ t, i18n: { language: 'ru' } }) }));

beforeEach(() => {
  window.matchMedia = jest.fn((query: string) => ({
    matches: false, media: query, onchange: null,
    addEventListener: jest.fn(), removeEventListener: jest.fn(), addListener: jest.fn(), removeListener: jest.fn(), dispatchEvent: jest.fn(),
  })) as unknown as typeof window.matchMedia;
  window.localStorage.clear();
  resetSearchIndexesForTests();
  resetSearchHistoryForTests();
  resetLastSearchForTests();
  mockSheet.props = null;
});

async function openContext() {
  const onOpen = jest.fn();
  render(<BibleSearch bible="rst" locale="ru" wide surface="page" onOpen={onOpen} />);
  const line = screen.getByRole('combobox');
  await userEvent.type(line, '"хлеб жизни"');
  await screen.findByText('bible.search.verses{"count":2}');
  await userEvent.keyboard('{ArrowDown}{Shift>}{Enter}{/Shift}');
  expect(mockSheet.props?.reference).toEqual({ bible: 'rst', visitBible: 'rst', book: 'John', chapter: 6, fromVerse: 48, toVerse: 48 });
  return { onOpen, line };
}

it('opens a cross-reference that begins at the very verse whole, and not as the search found it', async () => {
  const { onOpen } = await openContext();
  act(() => mockSheet.props!.openInBible!({ bible: 'rst', visitBible: 'rst', book: 'John', chapter: 6, fromVerse: 48, toVerse: 58 }));
  expect(onOpen.mock.calls).toEqual([[{ bookId: 'John', chapter: 6, verse: 48, toVerse: 58 }]]);
  expect(mockSheet.props!.reference).toBeNull();
});

it('opens the verse with the search it was shown by, though the line has gone on behind the window', async () => {
  const { onOpen, line } = await openContext();
  fireEvent.change(line, { target: { value: 'так возлюбил Бог' } });
  await screen.findByText(/^bible\.search\.verses(?!\{"count":2\})/);
  act(() => mockSheet.props!.openInBible!(mockSheet.props!.reference!));
  expect(onOpen).toHaveBeenCalledWith({ bookId: 'John', chapter: 6, verse: 48, toVerse: 48 }, { line: '"хлеб жизни"', asWords: false });
});
