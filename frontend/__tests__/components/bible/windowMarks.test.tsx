import { fireEvent, render, screen, waitFor } from '@testing-library/react';

import '@testing-library/jest-dom';
import * as bands from '@/components/bible/marks/markBands';
import { marksDocumentId } from '@/components/bible/marks/markStore';
import { resetMinePrefsForTests } from '@/components/bible/minePrefs';
import { VerseSheet } from '@/components/bible/VerseSheet';
import { useDataCollection } from '@/data-engine/react.client';
import { fetchBookText } from '@/utils/bibleText';

/*
 * The owner, 2026-12-27: a place opened over a sermon's plan showed bare text, though the verse is marked in his Bible.
 */
jest.mock('@/utils/bibleText', () => ({ ...jest.requireActual('@/utils/bibleText'), fetchBookText: jest.fn() }));
jest.mock('@/hooks/useResolvedUid', () => ({ useResolvedUid: jest.fn(() => ({ uid: mockUid.now, isAuthLoading: false })) }));
jest.mock('@/data-engine/react.client', () => ({ ...jest.requireActual('@/data-engine/react.client'), useDataCollection: jest.fn() }));

const mockUid: { now: string | undefined } = { now: 'alice' };
const collection = jest.mocked(useDataCollection);
let encoded: unknown;
const kept = (bible: 'rst' | 'kjv') => ({
  resource: { collection: 'bibleMarks', id: marksDocumentId('alice', bible, 'Ruth') },
  value: { userId: 'alice', bible, book: 'Ruth', verses: encoded },
});
const list = (documents: unknown[]) => collection.mockImplementation((name) => ({ state: name ? { documents, complete: true } : null, loading: false, error: null }) as never);
const painted = () => [...document.querySelectorAll<HTMLElement>('[data-verse]')].flatMap((row) => bands.fillsPaintedOn(row).map(([color, range]) => [row.dataset.verse, color, range.toString()]));
const open = () => render(<VerseSheet reference={{ bible: 'rst', book: 'Ruth', chapter: 1, fromVerse: 2 }} onClose={jest.fn()} />);

beforeAll(() => {
  const { encodeBookMarks } = jest.requireActual('@/utils/bibleMarks') as typeof import('@/utils/bibleMarks');
  encoded = encodeBookMarks({ '1:2': { m: [[0, 1, 'yellow']] } });
  Object.defineProperty(globalThis, 'CSS', { configurable: true, value: { highlights: { set: jest.fn(), delete: jest.fn() } } });
  Object.defineProperty(window, 'Highlight', { configurable: true, value: Set });
  Object.defineProperty(Range.prototype, 'getClientRects', { configurable: true, value: () => [{ left: 10, right: 60, top: 4, bottom: 26, width: 50, height: 22 }] });
});
afterAll(() => {
  Reflect.deleteProperty(globalThis, 'CSS');
  Reflect.deleteProperty(window, 'Highlight');
  Reflect.deleteProperty(Range.prototype, 'getClientRects');
});
beforeEach(() => {
  window.localStorage.clear();
  window.localStorage.setItem('bible:translation', 'rst');
  resetMinePrefsForTests();
  mockUid.now = 'alice';
  jest.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({ left: 0, top: 0, right: 300, bottom: 40, width: 300, height: 40, x: 0, y: 0, toJSON: () => ({}) });
  jest.mocked(fetchBookText).mockResolvedValue({ id: 'Ruth', chapters: [['Первый стих', 'Второй стих книги', 'Третий']] } as never);
  list([kept('rst')]);
});
afterEach(() => { jest.restoreAllMocks(); });

it('shows the marks of the book in the window, and the switch hides and shows them, remembered', async () => {
  const { unmount } = open();
  await waitFor(() => expect(painted()).toEqual([['1:2', 'yellow', 'Второй стих']]));
  fireEvent.click(screen.getByRole('button', { name: 'bible.sheet.hideMarks' }));
  expect(painted()).toEqual([]);
  unmount();
  open();
  const show = await screen.findByRole('button', { name: 'bible.sheet.showMarks' });
  await screen.findByText(/Второй стих/);
  expect(painted()).toEqual([]);
  fireEvent.click(show);
  await waitFor(() => expect(painted()).toHaveLength(1));
});

it('offers no switch where there is nothing to show: no marks in this book and Bible, or nobody signed in', async () => {
  list([kept('kjv')]);
  const { unmount } = open();
  await screen.findByText(/Второй стих/);
  expect(screen.queryByTestId('window-marks-switch')).toBeNull();
  expect(painted()).toEqual([]);
  unmount();
  mockUid.now = undefined;
  open();
  await screen.findByText(/Второй стих/);
  expect(screen.queryByTestId('window-marks-switch')).toBeNull();
  expect(collection).toHaveBeenLastCalledWith(null);
});
