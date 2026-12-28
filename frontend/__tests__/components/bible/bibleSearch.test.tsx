import { prepareWordForms } from '../../../test-utils/bibleWordForms';

prepareWordForms(["ru"]);

import fs from 'fs';
import path from 'path';

import { act, cleanup, fireEvent, render, renderHook, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useCallback, useState } from 'react';

import { BibleBookList } from '@/components/bible/BibleBookList';
import { BookNavigator, SearchPicker } from '@/components/bible/BiblePicker';
import { BibleSearch } from '@/components/bible/search/BibleSearch';
import { closeFound, showFound, useFoundSearch } from '@/components/bible/search/foundInBible';
import { foundOrder } from '@/components/bible/search/foundOrder';
import { rememberOpened, resetLastSearchForTests } from '@/components/bible/search/lastSearch';
import { endSearch, liveSearch, resetLiveSearchForTests } from '@/components/bible/search/liveSearch';
import { isByMeaning, lineOf, resetThoughtsForTests } from '@/components/bible/search/thoughts';
import { useFoundVerses } from '@/components/bible/search/useFoundVerses';
import { clearSearchHistory, rememberSearch, rememberWords, resetSearchHistoryForTests, useSearchCounts } from '@/components/bible/searchHistoryStore';
import { AddPlaceForm } from '@/components/care/word/AddPlaceForm';
import { SermonScripturePicker } from '@/components/sermon/SermonScripturePicker';
import { fetchBibleThought, fetchVersesSaying } from '@/services/bibleThought.service';
import { leadingReference } from '@/utils/bibleLink';
import { resetSearchIndexesForTests } from '@/utils/bibleSearch/searchIndexStore';
import { bookSlug, fetchBookText } from '@/utils/bibleText';

/*
 * The one line of the Bible (canvas v58, the owner 2026-10-23): a place opens with Enter; words are
 * found where the first words say, with the forms found and the wider places to look; «?» and the clock
 * open «Как искать» and the search history. The search runs over the real Synodal text.
 */
jest.mock('@/utils/bibleText', () => {
  const actual = jest.requireActual('@/utils/bibleText');
  const readBook = (bookId: string, bible: string) =>
    JSON.parse(jest.requireActual('fs').readFileSync(jest.requireActual('path').join(process.cwd(), 'public/bible-text', bible, 'v1', `${actual.bookSlug(bookId)}.json`), 'utf8'));
  return { ...actual, fetchBookText: jest.fn(async (bookId: string, bible: string) => readBook(bookId, bible)) };
});

/** What is known of a phrase is kept by the data engine: here in memory, the same for every screen, as on another day. */
const mockKept = { documents: [] as { resource: { collection: string; id: string }; value: unknown; deleting: boolean }[], state: { complete: true, documents: [] as unknown[] }, listeners: new Set<() => void>() };
jest.mock('@/data-engine/react.client', () => {
  const { useSyncExternalStore } = jest.requireActual<typeof import('react')>('react');
  const actions = { create: async (resource: { collection: string; id: string }, value: unknown) => {
    mockKept.documents = [...mockKept.documents, { resource, value, deleting: false }];
    mockKept.state = { complete: true, documents: mockKept.documents };
    mockKept.listeners.forEach((listener) => listener());
  } };
  return {
    ...jest.requireActual('@/data-engine/react.client'),
    useDataCollection: (collection: string | null) => {
      const state = useSyncExternalStore((listener: () => void) => { mockKept.listeners.add(listener); return () => { mockKept.listeners.delete(listener); }; }, () => mockKept.state);
      return { state: collection === 'bibleThoughts' ? state : null, loading: false };
    },
    useDocumentActions: () => actions,
  };
});
const mockAuth = { now: { user: { uid: 'owner' } } };
jest.mock('@/providers/AuthProvider', () => ({ ...jest.requireActual('@/providers/AuthProvider'), useAuth: () => mockAuth.now }));
jest.mock('@/services/bibleThought.service', () => ({ fetchBibleThought: jest.fn(), fetchVersesSaying: jest.fn() }));
const askThought = jest.mocked(fetchBibleThought);
const askSaying = jest.mocked(fetchVersesSaying);

// The words with what they were given: «bible.search.verses{"count":9}».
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
  resetLiveSearchForTests();
  resetThoughtsForTests();
  mockKept.documents = [];
  mockAuth.now = { user: { uid: 'owner' } };
  mockKept.state = { complete: true, documents: [] };
  askThought.mockReset();
  askSaying.mockReset().mockRejectedValue(new Error('silent'));
  closeFound();
});

it.each([false, true])('opens sermon verse selection without focusing an input (wide: %s)', async (wide) => {
  const media = jest.mocked(window.matchMedia).getMockImplementation()!;
  jest.mocked(window.matchMedia).mockImplementation(query => ({
    ...media(query),
    matches: query === '(pointer: coarse)' || (wide && query === '(min-width: 640px)'),
  }));
  render(<><input aria-label="Sermon draft" /><SermonScripturePicker disabled={false} onPick={jest.fn()} /></>);
  const draft = screen.getByRole('textbox', { name: 'Sermon draft' });
  const trigger = screen.getByRole('button', { name: 'addSermon.chooseFromBible' });
  act(() => draft.focus());
  fireEvent.click(trigger);

  const picker = screen.getByRole('dialog', { name: 'bible.chooseBook' });
  const search = within(picker).getByRole('combobox');
  expect(picker).toContainElement(document.activeElement as HTMLElement);
  expect(draft).not.toHaveFocus();
  expect(search).not.toHaveFocus();
  await userEvent.click(search);
  expect(search).toHaveFocus();

  fireEvent.keyDown(search, { key: 'Escape' });
  expect(picker).not.toBeInTheDocument();
  expect(trigger).toHaveFocus();
});

// Many rows: the options are read from the page itself — a role query names each of a hundred rows and alone
// took seconds on the build machine (2026-10-23).
const options = () => Array.from(document.querySelectorAll<HTMLElement>('[role="option"]'));
const showMore = () => screen.getByText(/^bible\.search\.showMore/);

function renderLine(props: Partial<React.ComponentProps<typeof BibleSearch>> = {}) {
  const onOpen = jest.fn();
  render(<BibleSearch bible="rst" locale="ru" wide surface="page" onOpen={onOpen} {...props}><p>the books</p></BibleSearch>);
  return { onOpen, line: screen.getByRole('combobox') };
}

describe('the one line', () => {
  it.each(['Івана 3 розділ 16 вірш', 'Івана 3 глава 16 вірш', 'Івана 3-тя глава 16-й вірш'])('opens the complete Ukrainian citation %s on Enter', async raw => {
    const { onOpen, line } = renderLine({bible:'ubio',locale:'uk'});
    await userEvent.type(line, raw+'{Enter}');
    expect(onOpen).toHaveBeenCalledWith({bookId:'John',chapter:3,verse:16,toVerse:16});
  });

  it('opens a place typed or said, with Enter', async () => {
    const { onOpen, line } = renderLine();
    await userEvent.type(line, 'Иоанна три шестнадцать{Enter}');
    expect(onOpen).toHaveBeenCalledWith({ bookId: 'John', chapter: 3, verse: 16, toVerse: 16 });
  });

  it.each([
    ['Ин 3:35-4:2', 'Ин.3:35-4:2', { fromVerse: 35, endChapter: 4, toVerse: 2 }],
    ['Ин 3–4', 'Ин.3-4', { toChapter: 4 }],
  ])('picks %s from the Bible window and saves the entire passage in an occasion topic', async (typed, written, endpoint) => {
    const onAdd = jest.fn(async () => {});
    render(<AddPlaceForm bible="rst" readingBible="rst" locale="ru" isKnown={() => false} onAdd={onAdd} onClose={jest.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: 'careWord.own.fromBible' }));
    const picker = screen.getByRole('dialog', { name: 'bible.chooseBook' });
    const line = within(picker).getByRole('combobox');
    fireEvent.change(line, { target: { value: typed } });
    fireEvent.keyDown(line, { key: 'Enter' });

    expect(screen.getByRole('textbox', { name: 'careWord.own.fieldLabel' })).toHaveValue(written);
    fireEvent.click(screen.getByRole('button', { name: 'careWord.own.save' }));
    await waitFor(() => expect(onAdd).toHaveBeenCalledWith([{ bible: 'rst', book: 'John', chapter: 3, ...endpoint }]));
  });

  it('quotes the verses from both chapters when opening a passage in the sermon picker', async () => {
    const onPick = jest.fn();
    render(<SermonScripturePicker disabled={false} onPick={onPick} />);
    fireEvent.click(screen.getByRole('button', { name: 'addSermon.chooseFromBible' }));
    const line = within(screen.getByRole('dialog', { name: 'bible.chooseBook' })).getByRole('combobox');
    fireEvent.change(line, { target: { value: 'Ин 3:35-4:2' } });
    fireEvent.keyDown(line, { key: 'Enter' });

    await waitFor(() => expect(onPick).toHaveBeenCalledWith(expect.stringMatching(/^Ин 3:35[-–]4:2: ".*Отец любит Сына.*Сам Иисус не крестил/u)));
    expect(leadingReference(onPick.mock.calls[0][0], { locale: 'ru' })?.reference)
      .toMatchObject({ bible: 'rst', book: 'John', chapter: 3, fromVerse: 35, endChapter: 4, toVerse: 2 });
  });

  it('inserts only the complete reference when a cached text is missing its final verse', async () => {
    const fetch = jest.mocked(fetchBookText);
    const completeText = fetch.getMockImplementation()!;
    fetch.mockImplementation(async (bookId, bible) => {
      const text = await completeText(bookId, bible);
      const chapters = text.chapters.map((verses, index) => index === 3 ? verses.slice(0, 1) : verses);
      return { ...text, chapters };
    });
    try {
      const onPick = jest.fn();
      render(<SermonScripturePicker disabled={false} onPick={onPick} />);
      fireEvent.click(screen.getByRole('button', { name: 'addSermon.chooseFromBible' }));
      const line = within(screen.getByRole('dialog', { name: 'bible.chooseBook' })).getByRole('combobox');
      fireEvent.change(line, { target: { value: 'Ин 3:35-4:2' } });
      fireEvent.keyDown(line, { key: 'Enter' });

      await waitFor(() => expect(onPick).toHaveBeenCalledWith('Ин 3:35–4:2', {
        bible: 'rst', reference: { bible: 'rst', book: 'John', chapter: 3, fromVerse: 35, endChapter: 4, toVerse: 2 },
      }));
    } finally {
      fetch.mockImplementation(completeText);
    }
  });

  it('shows the place with its verse and «Открыть», and hides the page below while it holds words', async () => {
    const { line } = renderLine();
    expect(screen.getByText('the books')).toBeInTheDocument();
    await userEvent.type(line, 'Ин 3:16');
    expect(await screen.findByText(/так возлюбил Бог мир/)).toBeInTheDocument();
    // The place is the option itself; «Открыть ↵» on it shows what Enter does.
    expect(screen.getByRole('option', { name: /^От Иоанна 3:16/ })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByText('bible.search.open')).toBeInTheDocument();
    expect(screen.queryByText('the books')).not.toBeInTheDocument();
  });

  it('finds words where the first words say, with the forms and the wider places', async () => {
    const { line } = renderLine();
    await userEvent.type(line, 'Рим 4 вера');
    // 9 of «вера» and Rom 4:24 «верующим» — its kin, since 2026-10-27.
    expect(await screen.findByText('bible.search.verses{"count":10}')).toBeInTheDocument();
    expect(screen.getByText('bible.search.scopeChapter{"book":"К Римлянам","chapter":4}')).toBeInTheDocument();
    expect(screen.getByText('bible.search.formsFound')).toBeInTheDocument();
    expect(screen.getAllByRole('option')).toHaveLength(10);
    // A wider step writes its place into the line.
    await userEvent.click(screen.getByRole('button', { name: /bible\.search\.widerBook/ }));
    expect(line).toHaveValue('Рим вера');
    expect(await screen.findByText('bible.search.verses{"count":53}')).toBeInTheDocument();
  });

  // The owner, 2026-10-27: «нажал на стих — он пока что просто выделяется»; the search stays, to think over it.
  it('a verse pressed is only chosen; its own buttons copy it, with a tick, or open it in the Bible', async () => {
    const writeText = jest.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    Object.defineProperty(window, 'isSecureContext', { value: true, configurable: true });
    const { onOpen, line } = renderLine();
    await userEvent.type(line, '"хлеб жизни"');
    await screen.findByText('bible.search.verses{"count":2}');
    const [, second] = screen.getAllByRole('option');
    await userEvent.click(second);
    expect(onOpen).not.toHaveBeenCalled();
    expect(second).toHaveAttribute('aria-selected', 'true');
    expect(line).toHaveValue('"хлеб жизни"');
    await userEvent.click(within(second).getByRole('button', { name: /bible\.copy\.copy/, hidden: true }));
    expect(writeText).toHaveBeenCalledWith(expect.stringMatching(/^Ин 6:48: "Я есмь хлеб жизни/));
    expect(second.querySelector('[data-copied]')).not.toBeNull();
    expect(onOpen).not.toHaveBeenCalled();
    await userEvent.click(within(second).getByRole('button', { name: /bible\.search\.openInBible/, hidden: true }));
    expect(onOpen).toHaveBeenCalledWith({ bookId: 'John', chapter: 6, verse: 48, toVerse: 48 }, { line: '"хлеб жизни"', asWords: false });
  });

  // The owner, 2026-12-27: «хочу вспомнить контекст чуть выше, чуть ниже» — and be back at the same results.
  it('reads a found verse among its neighbours over the results, and leaves the search as it was', async () => {
    const { onOpen, line } = renderLine();
    await userEvent.type(line, '"хлеб жизни"');
    await screen.findByText('bible.search.verses{"count":2}');
    const [, second] = screen.getAllByRole('option');
    await userEvent.click(second);
    const names = within(second).getAllByRole('button', { hidden: true }).map((button) => button.textContent);
    expect(names).toEqual(['bible.copy.copy', 'bible.search.inContext', 'bible.search.openInBible']);
    await userEvent.click(within(second).getByRole('button', { name: 'bible.search.inContext', hidden: true }));
    const chapter = await screen.findByRole('dialog', { name: 'Ин.6:48' });
    await waitFor(() => expect(chapter.querySelector('[data-verse="6:48"]')).toHaveAttribute('data-arrival', 'on'));
    expect(chapter.querySelector('[data-verse="6:47"]')).not.toBeNull();
    expect(chapter.querySelector('[data-verse="6:49"]')).not.toBeNull();
    // Escape closes the chapter alone: the words, the verses and the one chosen stay.
    await userEvent.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(line).toHaveValue('"хлеб жизни"');
    expect(line).toHaveFocus();
    expect(screen.getAllByRole('option')[1]).toHaveAttribute('aria-selected', 'true');
    expect(onOpen).not.toHaveBeenCalled();
  });

  // Without its bar of signs the line is shorter, and every verse stands higher than it was left.
  it('gives a touch screen its bar of signs back with the line, once the chapter is closed', async () => {
    const media = jest.mocked(window.matchMedia).getMockImplementation()!;
    jest.mocked(window.matchMedia).mockImplementation((query) => ({ ...media(query), matches: query.includes('coarse') }));
    const { line } = renderLine();
    await userEvent.type(line, '"хлеб жизни"');
    await screen.findByText('bible.search.verses{"count":2}');
    const sign = () => screen.queryByText('*');
    expect(sign()).toBeInTheDocument();
    await userEvent.keyboard('{ArrowDown}{Shift>}{Enter}{/Shift}');
    await screen.findByRole('dialog', { name: 'Ин.6:48' });
    await waitFor(() => expect(sign()).not.toBeInTheDocument());
    await userEvent.keyboard('{Escape}');
    expect(line).toHaveFocus();
    expect(sign()).toBeInTheDocument();
  });

  it('opens the verse in the Bible from its chapter as its own button does, with the search it was found by', async () => {
    const { onOpen, line } = renderLine();
    await userEvent.type(line, '"хлеб жизни"');
    await screen.findByText('bible.search.verses{"count":2}');
    await userEvent.keyboard('{ArrowDown}{Shift>}{Enter}{/Shift}');
    expect(onOpen).not.toHaveBeenCalled();
    const chapter = await screen.findByRole('dialog', { name: 'Ин.6:48' });
    await userEvent.click(within(chapter).getByRole('button', { name: 'bible.sheet.openInBible' }));
    expect(onOpen).toHaveBeenCalledTimes(1);
    expect(onOpen).toHaveBeenCalledWith({ bookId: 'John', chapter: 6, verse: 48, toVerse: 48 }, { line: '"хлеб жизни"', asWords: false });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('only shows the chapter where a verse is chosen for something else, and adds no second way where the main button reads it', async () => {
    const { line } = renderLine({ actionLabel: 'Сюда' });
    await userEvent.type(line, '"хлеб жизни"');
    await screen.findByText('bible.search.verses{"count":2}');
    await userEvent.keyboard('{Shift>}{Enter}{/Shift}');
    const chapter = await screen.findByRole('dialog', { name: 'Ин.6:35' });
    expect(within(chapter).queryByRole('button', { name: 'bible.sheet.openInBible' })).not.toBeInTheDocument();
    cleanup();
    const again = renderLine({ readLabels: { verse: 'Открыть в главе', chapter: 'Читать главу' } });
    await userEvent.type(again.line, '"хлеб жизни"');
    await screen.findByText('bible.search.verses{"count":2}');
    await userEvent.click(screen.getAllByRole('option')[1]);
    expect(screen.queryByRole('button', { name: 'bible.search.inContext', hidden: true })).not.toBeInTheDocument();
  });

  // «Поиск → Библия» (the owner's choice on the canvas «Путь в Библию», 30.10).
  it('offers «Все N — в Библии» only where the reader can keep the found verses, and opens the search on the first of its list', async () => {
    const plain = renderLine();
    await userEvent.type(plain.line, 'пс 118 ожив');
    await screen.findByText(/^bible\.search\.verses/);
    expect(screen.queryByRole('button', { name: /^bible\.search\.allInBible/ })).not.toBeInTheDocument();
    document.body.innerHTML = '';
    const onOpenFound = jest.fn();
    const { line, onOpen } = renderLine({ onOpenFound });
    await userEvent.type(line, 'пс 118 ожив');
    await screen.findByText(/^bible\.search\.verses/);
    await userEvent.click(screen.getByRole('button', { name: /^bible\.search\.allInBible/ }));
    // The window starts with «оживи», and so does the list by meaning. In the Bible's order the related «жить» comes first.
    expect(options()[0].textContent).toContain('118:25');
    expect(onOpenFound).toHaveBeenLastCalledWith({ line: 'пс 118 ожив', asWords: false }, { bookId: 'Psalms', chapter: 118, verse: 25 });
    act(() => foundOrder.save({ by: 'books' }));
    await userEvent.click(screen.getByRole('button', { name: /^bible\.search\.allInBible/ }));
    expect(onOpenFound).toHaveBeenLastCalledWith({ line: 'пс 118 ожив', asWords: false }, { bookId: 'Psalms', chapter: 118, verse: 17 });
    act(() => foundOrder.save({ by: 'meaning' }));
    expect(onOpen).not.toHaveBeenCalled();
  });

  // The owner, 2026-11-29: «перенести внутрь поиска, чтобы она всегда была видна» — the button stands in the line beside
  // the words, not in the results that scroll away.
  it('keeps «Все N — в Библии» in the line itself, not over the results', async () => {
    const { line } = renderLine({ onOpenFound: jest.fn() });
    await userEvent.type(line, 'пс 118 ожив');
    await screen.findByText(/^bible\.search\.verses/);
    const button = screen.getByRole('button', { name: /^bible\.search\.allInBible/ });
    expect(line.parentElement).toContainElement(button);
  });

  // BUG-20261030-open-in-bible-shows-found-column: Open in the Bible also opened the column of all found verses.
  it('opens one found verse alone — Open in the Bible and Enter — even where the reader could keep them all', async () => {
    const onOpenFound = jest.fn();
    const { line, onOpen } = renderLine({ onOpenFound });
    await userEvent.type(line, '"хлеб жизни"');
    await screen.findByText('bible.search.verses{"count":2}');
    const [, second] = screen.getAllByRole('option');
    await userEvent.click(second);
    await userEvent.click(within(second).getByRole('button', { name: /bible\.search\.openInBible/, hidden: true }));
    expect(onOpen).toHaveBeenCalledWith({ bookId: 'John', chapter: 6, verse: 48, toVerse: 48 }, { line: '"хлеб жизни"', asWords: false });
    await userEvent.type(line, '{Enter}');
    expect(onOpen).toHaveBeenCalledTimes(2);
    expect(onOpenFound).not.toHaveBeenCalled();
  });

  it('opens on the search «К поиску» asks for, its arrows on the verse last stood at', async () => {
    rememberOpened('rst', 'пс 118 ожив', false, 'Psalms 118:107', 100);
    const { line } = renderLine({ startSearch: { line: 'пс 118 ожив', asWords: false } });
    expect(line).toHaveValue('пс 118 ожив');
    await screen.findByText(/^bible\.search\.verses/);
    await waitFor(() => expect(options().find((option) => option.getAttribute('aria-selected') === 'true')?.textContent).toMatch(/118:107/));
  });

  // Codex review, 30.10: a search kept beside the text came back beside a verse of a later search opened from the Bible's page.
  it('the Bible\'s page puts away the found verses kept beside the text when a verse of another search opens from it, and keeps them for a place typed', async () => {
    showFound({ bible: 'rst', line: 'пс 118 ожив', asWords: false });
    const kept = renderHook(() => useFoundSearch());
    const onOpen = jest.fn();
    render(<BibleBookList bible="rst" lastPlace={null} onOpen={onOpen} onChangeBible={jest.fn()} />);
    const line = screen.getByRole('combobox');
    await userEvent.type(line, 'Ин 3:16{Enter}');
    expect(onOpen).toHaveBeenCalledWith('john', { chapter: 3, verse: 16, toVerse: 16 });
    expect(kept.result.current).toEqual({ bible: 'rst', line: 'пс 118 ожив', asWords: false });

    await userEvent.clear(line);
    await userEvent.type(line, '"хлеб жизни"');
    await screen.findByText('bible.search.verses{"count":2}');
    const [, second] = screen.getAllByRole('option');
    await userEvent.click(second);
    await userEvent.click(within(second).getByRole('button', { name: /bible\.search\.openInBible/, hidden: true }));
    expect(onOpen).toHaveBeenLastCalledWith('john', { chapter: 6, verse: 48, toVerse: 48 });
    expect(kept.result.current).toBeNull();
  });

  // Codex review, 30.10: the line also chooses a comment's new place; choosing one is not leaving the found verses.
  it('says which search a verse opened alone was found by, and puts nothing away itself', async () => {
    showFound({ bible: 'rst', line: 'пс 118 ожив', asWords: false });
    const kept = renderHook(() => useFoundSearch());
    const { line, onOpen } = renderLine({ actionLabel: 'Сюда' });
    await userEvent.type(line, '"хлеб жизни"');
    await screen.findByText('bible.search.verses{"count":2}');
    const [, second] = screen.getAllByRole('option');
    await userEvent.click(second);
    await userEvent.click(within(second).getByRole('button', { name: 'Сюда', hidden: true }));
    expect(onOpen).toHaveBeenCalledWith({ bookId: 'John', chapter: 6, verse: 48, toVerse: 48 }, { line: '"хлеб жизни"', asWords: false });
    expect(kept.result.current).toEqual({ bible: 'rst', line: 'пс 118 ожив', asWords: false });
  });

  // Codex review r3, 30.10: the book window's line and the phone's search window lost which search a verse came from,
  // so the reader could not put away a search kept beside the text.
  it.each([
    ['the window of every book', (onOpen: jest.Mock) => <BookNavigator start="books" bookId="Ruth" bible="rst" currentChapter={1} currentVerse={1} text={null} locale="ru" wide anchorRef={{ current: null }} onClose={jest.fn()} onOpen={onOpen} />],
    ['the search window without room for the found verses', (onOpen: jest.Mock) => <SearchPicker bookId="Ruth" bible="rst" locale="ru" wide={false} look="header" onOpen={onOpen} />],
  ])('%s says which search a verse opened was found by', async (_, ui) => {
    const onOpen = jest.fn();
    render(ui(onOpen));
    if (!screen.queryByRole('combobox')) await userEvent.click(screen.getByRole('button', { name: 'bible.search.openSearch' }));
    await userEvent.type(screen.getByRole('combobox'), '"хлеб жизни"');
    await screen.findByText('bible.search.verses{"count":2}');
    const [, second] = screen.getAllByRole('option');
    await userEvent.click(second);
    await userEvent.click(within(second).getByRole('button', { name: /bible\.search\.openInBible/, hidden: true }));
    expect(onOpen).toHaveBeenCalledWith('John', { chapter: 6, verse: 48, toVerse: 48 }, { line: '"хлеб жизни"', asWords: false });
  });

  // Codex review, 30.10: the reader's search window opened again on an old «К поиску» each time it was made anew.
  it('opens the reader\'s search window once for one «К поиску»: a window made anew opens nothing', async () => {
    function Reader() {
      const [request, setRequest] = useState<{ line: string; asWords: boolean } | null>(null);
      const [lineShown, setLineShown] = useState(true);
      const take = useCallback(() => setRequest(null), []);
      return (
        <>
          <button type="button" onClick={() => setRequest({ line: 'пс 118 ожив', asWords: false })}>back to the search</button>
          <button type="button" onClick={() => setLineShown((shown) => !shown)}>the line made anew</button>
          {lineShown ? <SearchPicker bookId="Psalms" bible="rst" locale="ru" wide look="line" onOpen={jest.fn()} request={request} onRequestTaken={take} /> : null}
        </>
      );
    }
    render(<Reader />);
    fireEvent.click(screen.getByRole('button', { name: 'back to the search' }));
    expect(await screen.findByRole('combobox')).toHaveValue('пс 118 ожив');
    fireEvent.click(screen.getByRole('button', { name: 'the line made anew', hidden: true }));
    await waitFor(() => expect(screen.queryByRole('combobox')).not.toBeInTheDocument());
    fireEvent.click(screen.getByRole('button', { name: 'the line made anew', hidden: true }));
    await act(async () => {});
    expect(screen.queryByRole('combobox')).not.toBeInTheDocument();
  });

  // A comment moved (case 2026-10-12-block-diagram): the window chooses a place, and its buttons say so, not «Открыть».
  it('says what a press does where the line chooses a place: a place and a chosen verse, «Сюда»', async () => {
    const { onOpen, line } = renderLine({ actionLabel: 'Сюда' });
    await userEvent.type(line, 'Ин 3:16');
    await screen.findByText(/так возлюбил Бог мир/);
    expect(screen.getByText('Сюда')).toBeInTheDocument();
    expect(screen.queryByText('bible.search.open')).not.toBeInTheDocument();
    await userEvent.clear(line);
    await userEvent.type(line, '"хлеб жизни"');
    await screen.findByText('bible.search.verses{"count":2}');
    const [, second] = screen.getAllByRole('option');
    await userEvent.click(second);
    expect(screen.queryByRole('button', { name: /bible\.search\.openInBible/, hidden: true })).not.toBeInTheDocument();
    await userEvent.click(within(second).getByRole('button', { name: 'Сюда', hidden: true }));
    expect(onOpen).toHaveBeenCalledWith({ bookId: 'John', chapter: 6, verse: 48, toVerse: 48 }, { line: '"хлеб жизни"', asWords: false });
  });

  // Codex review, 2026-10-27: the buttons are for a mouse and a finger; the keyboard copies the chosen verse with
  // ⌘C / Ctrl+C while nothing is selected in the line, and a press keeps the line its keys in a narrow window too.
  it('copies the chosen verse from the keyboard, and a press in a narrow window keeps the line its keys', async () => {
    const writeText = jest.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    Object.defineProperty(window, 'isSecureContext', { value: true, configurable: true });
    const { line } = renderLine({ wide: false });
    await userEvent.type(line, '"хлеб жизни"');
    await screen.findByText('bible.search.verses{"count":2}');
    const [, second] = screen.getAllByRole('option');
    await userEvent.click(second);
    expect(line).toHaveFocus();
    await userEvent.keyboard('{Control>}c{/Control}');
    expect(writeText).toHaveBeenCalledWith(expect.stringMatching(/^Ин 6:48: "/));
    expect(second.querySelector('[data-copied]')).not.toBeNull();
    // A selection in the line is the line's to copy.
    writeText.mockClear();
    (line as HTMLInputElement).setSelectionRange(1, 5);
    await userEvent.keyboard('{Control>}c{/Control}');
    expect(writeText).not.toHaveBeenCalledWith(expect.stringMatching(/^Ин /));
  });

  // Codex review, 2026-10-27: a screen reader on a touch screen reaches the chosen verse's Copy and Open outside the
  // list; an iPad's keyboard arrows light the verse they reach.
  it('gives the chosen verse its Copy and Open outside the list, and lights a verse the arrows reach on a touch screen', async () => {
    const writeText = jest.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    Object.defineProperty(window, 'isSecureContext', { value: true, configurable: true });
    const matchMedia = window.matchMedia;
    window.matchMedia = ((query: string) => ({
      matches: query.includes('coarse'), media: query, onchange: null,
      addEventListener: () => undefined, removeEventListener: () => undefined, addListener: () => undefined, removeListener: () => undefined, dispatchEvent: () => false,
    })) as unknown as typeof window.matchMedia;
    try {
      const { onOpen, line } = renderLine();
      await userEvent.type(line, '"хлеб жизни"');
      await screen.findByText('bible.search.verses{"count":2}');
      const [first, second] = screen.getAllByRole('option');
      // On a touch screen the first row is chosen only for Enter: nothing is lit until a press or an arrow.
      expect(first).toHaveAttribute('aria-selected', 'false');
      await userEvent.keyboard('{ArrowDown}');
      expect(second).toHaveAttribute('aria-selected', 'true');
      const actions = screen.getByRole('group', { name: 'bible.copy.menu{"place":"Ин 6:48"}' });
      await userEvent.click(within(actions).getByRole('button', { name: 'bible.copy.copy' }));
      expect(writeText).toHaveBeenCalledWith(expect.stringMatching(/^Ин 6:48: "/));
      await userEvent.click(within(actions).getByRole('button', { name: 'bible.search.openInBible' }));
      expect(onOpen).toHaveBeenCalledWith({ bookId: 'John', chapter: 6, verse: 48, toVerse: 48 }, { line: '"хлеб жизни"', asWords: false });
    } finally {
      window.matchMedia = matchMedia;
    }
  });

  it('moves the choice with the arrows and opens it with Enter, lighting the verse', async () => {
    const { onOpen, line } = renderLine();
    await userEvent.type(line, '"хлеб жизни"');
    await screen.findByText('bible.search.verses{"count":2}');
    const [first, second] = screen.getAllByRole('option');
    expect(first).toHaveAttribute('aria-selected', 'true');
    await userEvent.keyboard('{ArrowDown}');
    expect(second).toHaveAttribute('aria-selected', 'true');
    expect(line).toHaveAttribute('aria-activedescendant', second.id);
    await userEvent.keyboard('{Enter}');
    expect(onOpen).toHaveBeenCalledWith({ bookId: 'John', chapter: 6, verse: 48, toVerse: 48 }, { line: '"хлеб жизни"', asWords: false });
  });

  it('says where nothing was found, how much there is everywhere, and widens in one tap', async () => {
    const { line } = renderLine();
    await userEvent.type(line, 'Рим хлеб');
    expect(await screen.findByText('bible.search.notInBook{"book":"К Римлянам"}')).toBeInTheDocument();
    // The name also has a word meaning, so the existing secondary action now names only the widened term.
    await userEvent.click(screen.getByRole('button', { name: 'bible.search.searchOnly{"words":"«хлеб»"}' }));
    expect(line).toHaveValue('хлеб');
    expect(await screen.findByText(/^bible\.search\.verses/)).toBeInTheDocument();
    expect(options().some(row => row.textContent?.includes('Быт 3:19'))).toBe(true);
  });

  it('reads a book whose name is a word as the book, and searches the words on request', async () => {
    const { line } = renderLine();
    await userEvent.type(line, 'плач скрежет');
    await screen.findByText('bible.search.verses{"count":1}');
    expect(options()[0].textContent).toContain('Плач 2:16');
    await userEvent.click(screen.getByRole('button', { name: 'bible.search.asWordLink{"word":"плач"}' }));
    expect(await screen.findByText('bible.search.verses{"count":7}')).toBeInTheDocument();
    expect(screen.getByText('bible.search.asWords')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /bible\.search\.searchInBook/ })).toBeInTheDocument();
  });

  it('clears with Escape', async () => {
    const { line } = renderLine();
    await userEvent.type(line, 'хлеб');
    await userEvent.keyboard('{Escape}');
    expect(line).toHaveValue('');
    expect(screen.getByText('the books')).toBeInTheDocument();
  });

  it('«?» opens «Как искать», and an example tapped is written into the line and searched', async () => {
    const { line } = renderLine();
    await userEvent.click(screen.getByRole('button', { name: 'bible.search.help' }));
    expect(screen.getByText('bible.search.sections.where')).toBeInTheDocument();
    // The way without typing is told where opening a verse is: a press a step, a hold at once.
    expect(screen.getByText('bible.search.byFingerNote')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'bible.search.examples.rst.book' }));
    expect(line).toHaveValue('bible.search.examples.rst.book');
    expect(screen.queryByText('bible.search.sections.where')).not.toBeInTheDocument();
  });

  it('keeps a search a verse was opened from, and the clock brings it back', async () => {
    const { onOpen, line } = renderLine();
    await userEvent.type(line, 'Иоанна хлеб');
    await screen.findByText('bible.search.verses{"count":21}');
    await userEvent.keyboard('{Enter}');
    expect(onOpen).toHaveBeenCalledWith({ bookId: 'John', chapter: 6, verse: 5, toVerse: 5 }, { line: 'Иоанна хлеб', asWords: false });
    await userEvent.clear(line);
    await userEvent.click(screen.getByRole('button', { name: 'bible.search.history' }));
    const history = screen.getByRole('region', { name: 'bible.search.history' });
    await userEvent.click(within(history).getByRole('button', { name: /^Иоанна хлеб/ }));
    expect(line).toHaveValue('Иоанна хлеб');
  });

  it('takes one search out of the history with its own named button', async () => {
    rememberSearch('пастырь мой', 'rst');
    rememberSearch('Иоанна хлеб', 'rst');
    renderLine();
    await userEvent.click(screen.getByRole('button', { name: 'bible.search.history' }));
    await userEvent.click(screen.getByRole('button', { name: 'bible.search.historyRemove{"line":"пастырь мой"}' }));
    expect(screen.queryByText('пастырь мой')).not.toBeInTheDocument();
    expect(screen.getByText('Иоанна хлеб')).toBeInTheDocument();
  });

  it('clears the history and offers it back once', async () => {
    rememberSearch('пастырь мой', 'rst');
    renderLine();
    await userEvent.click(screen.getByRole('button', { name: 'bible.search.history' }));
    await userEvent.click(screen.getByRole('button', { name: 'bible.search.historyClear' }));
    expect(screen.queryByText('пастырь мой')).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'bible.search.historyUndo' }));
    expect(screen.getByText('пастырь мой')).toBeInTheDocument();
  });

  it('opens empty in the reader, the searches kept under it; one of them comes back with the verses opened from it', async () => {
    const first = renderLine();
    await userEvent.type(first.line, 'Иоанна хлеб');
    await screen.findByText('bible.search.verses{"count":21}');
    await userEvent.keyboard('{Enter}');
    document.body.innerHTML = '';
    render(<BibleSearch bible="rst" locale="ru" wide surface="window" openWithRecent autoFocus onOpen={jest.fn()} />);
    const line = screen.getByRole('combobox') as HTMLInputElement;
    // The owner, 2026-10-23: the window showed the last search again, even after it was cleared.
    expect(line).toHaveValue('');
    await userEvent.click(screen.getByText('Иоанна хлеб'));
    expect(line).toHaveValue('Иоанна хлеб');
    expect(await screen.findByText('bible.search.seen')).toBeInTheDocument();
  });

  it('opens «Как искать» in the reader while nothing was searched yet', () => {
    render(<BibleSearch bible="rst" locale="ru" wide surface="window" openWithRecent onOpen={jest.fn()} />);
    expect(screen.getByRole('combobox')).toHaveValue('');
    expect(screen.getByRole('heading', { name: 'bible.search.help' })).toBeInTheDocument();
  });

  // Lines are pasted, not typed, where the test is about what follows: every keystroke searches the whole
  // New Testament again, and the build machine (two cores) ran out of its 15 s on a typed one (2026-10-23).
  // The owner, 2026-10-27: a hundred at a time, not forty.
  it('shows a hundred verses, and the next hundred at a press, the arrows on the first of them', async () => {
    const { line } = renderLine();
    await userEvent.click(line);
    await userEvent.paste('НЗ благодать');
    await screen.findByText('bible.search.verses{"count":122}');
    expect(options()).toHaveLength(101);
    expect(showMore().closest('[role="option"]')).toBe(options()[100]);
    expect(screen.getByText('bible.search.shownOf{"shown":100,"count":122}')).toBeInTheDocument();
    // The rest at the press — the word's own 120 verses, then its 2 of the same stem under their line — and nothing is
    // left to press (Enter on it: `rowForEnter`, searchModel.test.ts).
    await userEvent.click(showMore());
    expect(options()).toHaveLength(122);
    expect(options()[100]).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByText(/^bible\.search\.kinHead/)).toBeInTheDocument();
    expect(screen.queryByText(/^bible\.search\.showMore/)).not.toBeInTheDocument();
    // Another line starts again from the first hundred.
    await userEvent.paste(' Христа');
    await waitFor(() => expect(options().length).toBeLessThanOrEqual(101));
  });

  // A page is a hundred now; the books are still offered past forty, as when forty were a page.
  it('offers the books of a search past forty verses, though they fit in one page: «Евангелия хлеб»', async () => {
    const { line } = renderLine();
    await userEvent.click(line);
    await userEvent.paste('Евангелия хлеб');
    await screen.findByText('bible.search.verses{"count":80}');
    expect(screen.queryByText(/^bible\.search\.showMore/)).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^От Матфея/ })).toBeInTheDocument();
  });

  describe('on a touch screen', () => {
    beforeEach(() => {
      window.matchMedia = jest.fn((query: string) => ({
        matches: query.includes('coarse'), media: query, onchange: null,
        addEventListener: jest.fn(), removeEventListener: jest.fn(), addListener: jest.fn(), removeListener: jest.fn(), dispatchEvent: jest.fn(),
      })) as unknown as typeof window.matchMedia;
    });

    it('puts the signs of a search one tap away while the line is in use, without taking the focus', async () => {
      const { line } = renderLine({ wide: false });
      await userEvent.click(line);
      await userEvent.type(line, 'благодат');
      await userEvent.click(screen.getByRole('button', { name: 'bible.search.signs.star' }));
      await waitFor(() => expect(line).toHaveValue('благодат*'));
      await act(async () => { await new Promise((resolve) => requestAnimationFrame(resolve)); });
      expect(line).toHaveFocus();
    });
  });

  it('keeps the place of a fresh line to open even when Enter comes before the rows catch up', async () => {
    const { onOpen, line } = renderLine();
    await userEvent.type(line, 'Пс 22{Enter}');
    expect(onOpen).toHaveBeenCalledWith({ bookId: 'Psalms', chapter: 22, verse: 1 });
    expect(fs.existsSync(path.join(process.cwd(), 'public/bible-text/rst/v1', `${bookSlug('Psalms')}.json`))).toBe(true);
  });
});

describe('the line under pressure (Codex review, 2026-10-23)', () => {
  it('gives the keys to the history while it is open: Enter there never opens a hidden result', async () => {
    const { onOpen, line } = renderLine();
    await userEvent.type(line, 'Иоанна хлеб');
    await screen.findByText('bible.search.verses{"count":21}');
    await userEvent.click(screen.getByRole('button', { name: 'bible.search.history' }));
    await userEvent.keyboard('{ArrowDown}{Enter}');
    expect(onOpen).not.toHaveBeenCalled();
  });

  it('clears on Escape pressed on a control of the results, and the window around it stays', async () => {
    const outside = jest.fn();
    window.addEventListener('keydown', outside);
    const { line } = renderLine();
    await userEvent.type(line, 'Иоанна хлеб');
    await screen.findByText('bible.search.verses{"count":21}');
    // A control of the results in focus, not the line.
    screen.getByRole('button', { name: /bible\.search\.widerNew/ }).focus();
    await userEvent.keyboard('{Escape}');
    expect(line).toHaveValue('');
    expect(outside).not.toHaveBeenCalledWith(expect.objectContaining({ key: 'Escape' }));
    window.removeEventListener('keydown', outside);
  });

  it('keeps «search as words» through the history', async () => {
    const { line } = renderLine();
    await userEvent.type(line, 'плач скрежет');
    await userEvent.click(await screen.findByRole('button', { name: 'bible.search.asWordLink{"word":"плач"}' }));
    await screen.findByText('bible.search.verses{"count":7}');
    await userEvent.keyboard('{Enter}');
    await userEvent.clear(line);
    await userEvent.click(screen.getByRole('button', { name: 'bible.search.history' }));
    await userEvent.click(within(screen.getByRole('region', { name: 'bible.search.history' })).getByRole('button', { name: /^плач скрежет/ }));
    expect(await screen.findByText('bible.search.verses{"count":7}')).toBeInTheDocument();
    expect(screen.getByText('bible.search.asWords')).toBeInTheDocument();
  });

  it('widens to the whole Bible without turning a word into a book: «Мф плач» → «плач» as a word', async () => {
    const { line } = renderLine();
    await userEvent.type(line, 'Мф плач');
    await screen.findByText(/bible\.search\.verses/);
    await userEvent.click(screen.getByRole('button', { name: /bible\.search\.widerBible/ }));
    expect(line).toHaveValue('плач');
    expect(await screen.findByText('bible.search.asWords')).toBeInTheDocument();
    expect(screen.queryByText(/bible\.chapterCount/)).not.toBeInTheDocument();
  });

  // Typed with the English layout too: the search is «НЗ благодать», the field holds what was typed (Codex review r6);
  // and with two spaces between the words, which the history keeps as one (r7).
  it.each(['НЗ благодать', 'YP ,kfujlfnm', 'НЗ  благодать', 'YP  ,kfujlfnm'])('a search of the history comes back on a verse found after «Показать ещё», the same verses shown: «%s» (Codex review, 2026-10-23)', async (typed) => {
    const first = renderLine();
    await userEvent.click(first.line);
    await userEvent.paste(typed);
    await screen.findByText('bible.search.verses{"count":122}');
    await userEvent.click(showMore());
    await userEvent.keyboard('{Enter}');                     // the 101st verse, where «Показать ещё» put the arrows
    const opened = first.onOpen.mock.calls[0][0];
    document.body.innerHTML = '';
    render(<BibleSearch bible="rst" locale="ru" wide surface="window" openWithRecent autoFocus onOpen={jest.fn()} />);
    await userEvent.keyboard('{Enter}');                     // the first search of the history
    // All 122 shown again, as when the verse was opened.
    await waitFor(() => expect(options()).toHaveLength(122));
    const selected = await waitFor(() => {
      const chosen = document.querySelector<HTMLElement>('[role="option"][aria-selected="true"]');
      expect(chosen).not.toBeNull();
      return chosen as HTMLElement;
    });
    expect(selected.textContent).toContain(`${opened.chapter}:${opened.verse}`);
    expect(selected.textContent).toContain('bible.search.seen');
  });

  it('one search whatever its case: verses opened from «НЗ благодать» and «нз благодать» are both marked (Codex review r8)', async () => {
    const first = renderLine();
    await userEvent.click(first.line);
    await userEvent.paste('НЗ благодать');
    await screen.findByText('bible.search.verses{"count":122}');
    await userEvent.keyboard('{Enter}');                     // A, the first verse
    await userEvent.clear(first.line);
    await userEvent.paste('нз благодать');
    await screen.findByText('bible.search.verses{"count":122}');
    await userEvent.keyboard('{ArrowDown}{Enter}');          // B, the second
    document.body.innerHTML = '';
    render(<BibleSearch bible="rst" locale="ru" wide surface="window" openWithRecent autoFocus onOpen={jest.fn()} />);
    expect(screen.getAllByRole('button', { name: /благодать/i }).filter((button) => !/historyRemove/.test(button.getAttribute('aria-label') ?? ''))).toHaveLength(1);
    await userEvent.keyboard('{Enter}');
    await screen.findByText('bible.search.verses{"count":122}');
    expect(screen.getAllByText('bible.search.seen')).toHaveLength(2);
  });

  it('a search of the history comes back on the verse opened last: A, then B, then A again', async () => {
    const first = renderLine();
    await userEvent.type(first.line, '"хлеб жизни"');
    await screen.findByText('bible.search.verses{"count":2}');
    await userEvent.keyboard('{Enter}');                     // John 6:35
    await userEvent.keyboard('{ArrowDown}{Enter}');          // John 6:48
    await userEvent.keyboard('{ArrowUp}{Enter}');            // John 6:35 again
    document.body.innerHTML = '';
    render(<BibleSearch bible="rst" locale="ru" wide surface="window" openWithRecent autoFocus onOpen={jest.fn()} />);
    await userEvent.keyboard('{Enter}');                     // the first search of the history
    await screen.findByText('bible.search.verses{"count":2}');
    await waitFor(() => expect(screen.getAllByRole('option')[0]).toHaveAttribute('aria-selected', 'true'));
  });
});

// The owner, 2026-12-25: «хотелось бы, чтобы был нечёткий поиск», and from the same line the search by the thought.
describe('verses like the line, and the line by its thought', () => {
  const verses = () => options().filter((row) => row.getAttribute('role') === 'option').map((row) => row.textContent ?? '');
  const byMeaning = () => screen.getByRole('button', { name: 'bible.search.meaning.widen' });
  const FIRE = { thought: 'Бог спасает от гибели.', shades: [{ says: 'Спасенный из огня', places: ['Amos 4:11', '1 Corinthians 3:15'] }, { says: 'Спасать других', places: ['Jude 1:23'] }], ideas: [], sets: [] };

  it('a line no verse has whole shows the verses like it, the mistyped word lit', async () => {
    const { line } = renderLine();
    fireEvent.change(line, { target: { value: 'звезда бога вашего римфана' } });
    expect(await screen.findByText('bible.search.similar.head{"count":2}', {}, { timeout: 5000 })).toBeInTheDocument();
    expect(screen.getByText('bible.search.similar.noneExact')).toBeInTheDocument();
    expect(verses()[0]).toContain('Ам 5:26');
    expect(screen.getAllByText('Ремфана')[0].tagName).toBe('MARK');
    expect(askThought).not.toHaveBeenCalled();
  });

  it('stands after the verses found and never repeats them; words in quotes stay to the letter', async () => {
    const { line } = renderLine();
    fireEvent.change(line, { target: { value: 'головня из огня' } });
    await screen.findByText(/^bible\.search\.similar\.head/, {}, { timeout: 5000 });
    const found = verses().map((text) => /^\S+ \d+:\d+/.exec(text)?.[0]);
    expect(found.slice(0, 2)).toEqual(['Ам 4:11', 'Зах 3:2']);
    expect(new Set(found).size).toBe(found.length);
    fireEvent.change(line, { target: { value: '"свет велекий"' } });
    await screen.findByText('bible.search.nothingTitle');
    expect(screen.queryByRole('button', { name: 'bible.search.meaning.widen' })).not.toBeInTheDocument();
  });

  // BUG-20261226-all-in-bible-leaves-out-similar: the button counted and opened only the verses with the words themselves.
  it.each(['головня из огня', 'звезда бога вашего римфана'])('«All N in the Bible» opens the verses like the line too: %s', async (typed) => {
    const onOpenFound = jest.fn();
    const { line } = renderLine({ onOpenFound });
    fireEvent.change(line, { target: { value: typed } });
    await screen.findByText(/^bible\.search\.similar\.head/, {}, { timeout: 5000 });
    const listed = options().map((row) => row.id.replace(/^.*-option-/, ''));
    // One number everywhere: over the list as on the button.
    if (typed === 'головня из огня') expect(screen.getByText(`bible.search.verses{"count":${listed.length}}`)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: `bible.search.allInBible{"count":${listed.length}}` }));
    const [search, first] = onOpenFound.mock.calls[0];
    const opened: string[] = search.byThought.verses.map(({ key }: { key: string }) => key);
    const idOf = (key: string) => key.replace(/[^a-zA-Z0-9-]/g, '-');
    // The same verses, in the Bible's order beside the text and in the window's order for the way back to it.
    expect(opened.map(idOf).sort()).toEqual([...listed].sort());
    expect(search.byThought.windowOrder.map(idOf)).toEqual(listed);
    expect(`${first.bookId} ${first.chapter}:${first.verse}`).toBe(search.byThought.windowOrder[0]);
    // And the window's headings over the verses they stand over there.
    const headed = search.byThought.groups.map(({ from }: { from: string }) => idOf(from));
    expect(headed[0]).toBe(listed[0]);
    expect(search.byThought.groups.at(-1).title).toMatch(/^bible\.search\.(similar\.head|meaning\.byDictionary)/);
  });

  it('inside a part of the Bible the wider places stand without the counts of the exact words alone', async () => {
    const { line } = renderLine({ onOpenFound: jest.fn() });
    fireEvent.change(line, { target: { value: 'ВЗ свет великий просветил' } });
    await screen.findByText(/^bible\.search\.similar\.head/, {}, { timeout: 5000 });
    expect(screen.getByText(`bible.search.verses{"count":${options().length}}`)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^bible\.search\.widerBible/ }).textContent).not.toMatch(/\d/);
  });

  it('a search with nothing beside its own verses stays a search of its line, not a list handed over', async () => {
    const onOpenFound = jest.fn();
    const { line } = renderLine({ onOpenFound });
    fireEvent.change(line, { target: { value: '"хлеб жизни"' } });
    await userEvent.click(await screen.findByRole('button', { name: 'bible.search.allInBible{"count":2}' }));
    expect(onOpenFound.mock.calls[0][0]).toEqual({ line: '"хлеб жизни"', asWords: false });
  });

  const found = () => verses().map((text) => /^\S+ \d+:\d+/.exec(text)?.[0]).filter(Boolean);
  const history = () => (JSON.parse(window.localStorage.getItem('bible:search-history') ?? '{"entries":[]}') as { entries: unknown[] }).entries;

  // The owner, 2026-12-25: «когда я переключаюсь, я могу увидеть меньше стихов» — each circle adds and takes nothing away.
  it('widens in circles: his words stay, the same thought joins them; the phrase opens so again by itself, without asking', async () => {
    askThought.mockResolvedValue(FIRE);
    const { line } = renderLine();
    fireEvent.change(line, { target: { value: 'головня из огня' } });
    await screen.findByText(/^bible\.search\.verses/, {}, { timeout: 5000 });
    const byWords = found().slice(0, 2);
    expect(byWords).toEqual(['Ам 4:11', 'Зах 3:2']);
    await userEvent.click(byMeaning());
    expect(await screen.findByText('Бог спасает от гибели.')).toBeInTheDocument();
    expect(askThought.mock.calls[0][0]).toMatchObject({ bible: 'rst', phrase: 'головня из огня', found: ['Amos 4:11', 'Zechariah 3:2'] });
    expect(found().slice(0, 4)).toEqual(['Ам 4:11', 'Зах 3:2', '1Кор 3:15', 'Иуд 1:23']);
    const [own, thought] = [screen.getByText('bible.search.meaning.circles.own · 2'), screen.getByText('bible.search.meaning.circles.thought · 2')];
    expect(own.compareDocumentPosition(thought)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    // One circle whole, its sides named; then all of them again.
    await userEvent.click(screen.getByRole('button', { name: /^bible\.search\.meaning\.circles\.thought/ }));
    expect(found()).toEqual(['1Кор 3:15', 'Иуд 1:23']);
    expect(screen.getByText('Спасать других · 1')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: /^bible\.search\.meaning\.circles\.all/ }));
    expect(found().slice(0, 4)).toEqual(['Ам 4:11', 'Зах 3:2', '1Кор 3:15', 'Иуд 1:23']);
    // Another line is searched by its words again; this one opens as it was left.
    fireEvent.change(line, { target: { value: 'головня' } });
    await waitFor(() => expect(screen.queryByText('Бог спасает от гибели.')).not.toBeInTheDocument());
    fireEvent.change(line, { target: { value: 'головня из огня' } });
    expect(await screen.findByText('Бог спасает от гибели.')).toBeInTheDocument();
    expect(askThought).toHaveBeenCalledTimes(1);
  });

  it('while the AI is asked the verses with his words stand; refused, they stay, with the way to ask again', async () => {
    let fail: (reason: Error) => void = () => undefined;
    askThought.mockReturnValue(new Promise((_, reject) => { fail = reject; }));
    const { line } = renderLine();
    fireEvent.change(line, { target: { value: 'головня из огня' } });
    await screen.findByText(/^bible\.search\.verses/, {}, { timeout: 5000 });
    await userEvent.click(byMeaning());
    expect(await screen.findByText('bible.search.meaning.asking')).toBeInTheDocument();
    expect(found().slice(0, 2)).toEqual(['Ам 4:11', 'Зах 3:2']);
    await act(async () => { fail(new Error('silent')); });
    expect(await screen.findByText('bible.search.meaning.refusedTitle')).toBeInTheDocument();
    expect(found().slice(0, 2)).toEqual(['Ам 4:11', 'Зах 3:2']);
    expect(isByMeaning(lineOf('rst', 'головня из огня', false))).toBe(false);
  });

  // Codex review, 2026-12-25.
  it('a search taken out of the history while the answer is on its way is not put back', async () => {
    let give: (value: typeof FIRE) => void = () => undefined;
    askThought.mockReturnValue(new Promise((done) => { give = done; }));
    rememberSearch('головня из огня', 'rst');
    const { line } = renderLine();
    fireEvent.change(line, { target: { value: 'головня из огня' } });
    await screen.findByText(/^bible\.search\.verses/, {}, { timeout: 5000 });
    await userEvent.click(byMeaning());
    await userEvent.click(screen.getByRole('button', { name: 'bible.search.history' }));
    await userEvent.click(screen.getByRole('button', { name: /^bible\.search\.historyRemove/ }));
    await act(async () => { give(FIRE); });
    expect(history()).toEqual([]);
  });

  it('a search kept by its thought opens so from the history, before the words of the Bible are here too; Enter opens its verse', async () => {
    askThought.mockResolvedValue(FIRE);
    const first = render(<BibleSearch bible="rst" locale="ru" wide surface="page" onOpen={jest.fn()} />);
    fireEvent.change(screen.getByRole('combobox'), { target: { value: 'НЗ головня из огня' } });
    await waitFor(() => expect(byMeaning()).toBeInTheDocument(), { timeout: 5000 });
    await userEvent.click(byMeaning());
    await screen.findByText('Бог спасает от гибели.');
    first.unmount();
    resetSearchIndexesForTests();
    jest.mocked(fetchBookText).mockImplementationOnce(() => new Promise(() => undefined));
    const { line, onOpen } = renderLine({ startSearch: { line: 'НЗ головня из огня', asWords: false } });
    expect(await screen.findByText('Бог спасает от гибели.')).toBeInTheDocument();
    await waitFor(() => expect(verses()[0]).toContain('впрочем сам спасется'), { timeout: 5000 });
    fireEvent.keyDown(line, { key: 'Enter' });
    expect(onOpen.mock.calls[0][0]).toMatchObject({ bookId: '1 Corinthians', chapter: 3, verse: 15 });
    expect(askThought).toHaveBeenCalledTimes(1);
  });

  // BUG-20261228-history-says-no-verses: the history counted only the verses with every word of the line, and said «0 стихов» of a
  // question that opens with dozens. The number is the one the search opens with.
  const countsOf = async (typed: string) => {
    await userEvent.click(screen.getByRole('button', { name: 'bible.search.history' }));
    const row = within(screen.getByRole('region', { name: 'bible.search.history' })).getByRole('button', { name: new RegExp(`^${typed}`) });
    await waitFor(() => expect(row.textContent).toMatch(/bible\.search\.verses/), { timeout: 5000 });
    return { row, count: Number(/"count":(\d+)/.exec(row.textContent ?? '')?.[1]) };
  };
  it('the history tells of a search by its thought as many verses as it opens with', async () => {
    askThought.mockResolvedValue({ ...FIRE, shades: [{ says: 'Отец не обуздывал сыновей', places: ['1 Samuel 3:13', '1 Samuel 2:29'] }] });
    const typed = 'отец который не обуздывал сына';
    const { line } = renderLine({ onOpenFound: jest.fn() });
    fireEvent.change(line, { target: { value: typed } });
    await waitFor(() => expect(byMeaning()).toBeInTheDocument(), { timeout: 5000 });
    await userEvent.click(byMeaning());
    await screen.findByText('Бог спасает от гибели.');
    const { row, count } = await countsOf(typed);
    expect(count).toBeGreaterThanOrEqual(2);
    await userEvent.click(row);
    expect(await screen.findByRole('button', { name: `bible.search.allInBible{"count":${count}}` }, { timeout: 5000 })).toBeInTheDocument();
  });

  it('the history counts the verses like the line too, and says none only of a search that opens with none', async () => {
    rememberSearch('звезда бога вашего римфана', 'rst');
    const { line } = renderLine({ onOpenFound: jest.fn() });
    fireEvent.change(line, { target: { value: 'хлеб' } });
    await screen.findByText(/^bible\.search\.verses/, {}, { timeout: 5000 });
    expect((await countsOf('звезда бога')).count).toBe(2);
    act(() => rememberSearch('"свет велекий"', 'rst'));
    await waitFor(() => expect(screen.getByRole('button', { name: /свет велекий.*"count":0/ })).toBeInTheDocument(), { timeout: 5000 });
  });

  const keptAnswer = (phrase: string, places: string[], more: string[] = []) => ({ resource: { collection: 'bibleThoughts', id: phrase }, value: { userId: 'owner', bible: 'rst', phrase: `rst||${phrase}`, part: JSON.stringify({ kind: 'answer', thought: phrase, ideas: [], sets: [], shades: [{ says: 'а', places }, { says: 'б', places: more }] }), createdAt: '1' }, deleting: false });
  it('a circle chosen in one search does not narrow another taken from the history, so it opens with as many verses as were told', async () => {
    mockKept.documents = [keptAnswer('головня из огня', ['Jude 1:23', '1 Corinthians 3:15']), keptAnswer('звезда бога вашего римфана', ['Acts 7:42', 'Acts 7:41'])];
    mockKept.state = { complete: true, documents: mockKept.documents };
    rememberSearch('звезда бога вашего римфана', 'rst');
    const { line } = renderLine({ onOpenFound: jest.fn() });
    fireEvent.change(line, { target: { value: 'головня из огня' } });
    await userEvent.click(await screen.findByRole('button', { name: /^bible\.search\.meaning\.circles\.thought/ }, { timeout: 5000 }));
    const { row, count } = await countsOf('звезда бога');
    await userEvent.click(row);
    expect(await screen.findByRole('button', { name: `bible.search.allInBible{"count":${count}}` }, { timeout: 5000 })).toBeInTheDocument();
  });

  it('with a book missing on the device the history still counts the places told from it', async () => {
    const read = jest.mocked(fetchBookText).getMockImplementation()!;
    jest.mocked(fetchBookText).mockImplementation((...asked) => (JSON.stringify(asked).toLowerCase().includes('jude') ? Promise.reject(new Error('offline')) : read(...asked)));
    try {
      mockKept.documents = [keptAnswer('абвгд ежзик', ['Jude 1:23'])];
      mockKept.state = { complete: true, documents: mockKept.documents };
      rememberSearch('абвгд ежзик', 'rst');
      renderLine({ onOpenFound: jest.fn() });
      expect((await countsOf('абвгд')).count).toBe(1);
    } finally {
      jest.mocked(fetchBookText).mockImplementation(read);
    }
  });

  it('a list on the screen tells the history its number, and the history shows it at once, before the Bible is read again', async () => {
    rememberSearch('звезда бога вашего римфана', 'rst');
    const first = renderLine({ onOpenFound: jest.fn() });
    fireEvent.change(first.line, { target: { value: 'звезда бога вашего римфана' } });
    await screen.findByText('bible.search.similar.head{"count":2}', {}, { timeout: 5000 });
    const kept = () => Object.values((JSON.parse(window.localStorage.getItem('bible:search-counts') ?? '{}') as { counts?: Record<string, number> }).counts ?? {});
    await waitFor(() => expect(kept()).toEqual([2]), { timeout: 5000 });
    // Another account has not asked what this one did: its number is its own.
    expect(renderHook(() => useSearchCounts('owner')).result.current({ line: 'звезда бога вашего римфана', bible: 'rst' })).toBe(2);
    expect(renderHook(() => useSearchCounts('another')).result.current({ line: 'звезда бога вашего римфана', bible: 'rst' })).toBeUndefined();
    cleanup();
    resetSearchIndexesForTests();
    jest.mocked(fetchBookText).mockImplementationOnce(() => new Promise(() => undefined));
    renderLine({ onOpenFound: jest.fn() });
    await userEvent.click(screen.getByRole('button', { name: 'bible.search.history' }));
    expect(screen.getByRole('button', { name: /^звезда бога.*"count":2/ })).toBeInTheDocument();
    act(() => { clearSearchHistory(); });
    expect(kept()).toEqual([]);
  });

  it('the history counts words taken from a verse as the list beside the text has them, the verses that say their thought too', async () => {
    const words = { terms: ['отошла', 'слава'], close: [], offered: [{ term: 'отошла', shown: 'отошла', verse: '1 Samuel 4:22' }, { term: 'слава', shown: 'слава', verse: '1 Samuel 4:22' }] };
    const answer = { kind: 'answer', thought: 'Бог оставил Свой народ.', ideas: [], sets: [], shades: [{ says: 'Бог скрыл лицо', places: ['Deuteronomy 31:17'] }] };
    mockKept.documents = [{ resource: { collection: 'bibleThoughts', id: '1' }, value: { userId: 'owner', bible: 'rst', phrase: 'rst|1 Samuel 4:22|отошла слава', part: JSON.stringify(answer), createdAt: '1' }, deleting: false }];
    mockKept.state = { complete: true, documents: mockKept.documents };
    act(() => rememberWords(words, 'rst'));
    renderLine({ onOpenFound: jest.fn() });
    const { count } = await countsOf('отошла');
    const { result } = renderHook(() => useFoundVerses({ bible: 'rst', line: 'отошла слава', asWords: true, words }, 'rst'));
    await waitFor(() => expect(result.current?.verses.map(({ key }) => key)).toContain('Deuteronomy 31:17'), { timeout: 5000 });
    expect(count).toBe(result.current?.verses.length);
  });

  // The owner, 2026-12-25: «помиловал Господь… сжалился или пожалел — вот эти вот не собралось».
  const MERCY = {
    thought: 'Бог милует людей.', shades: [{ says: 'Он милует', places: ['Isaiah 49:13', 'Psalms 102:13'] }],
    ideas: [{ name: 'Милость', words: ['помиловать', 'сжалиться', 'пожалеть', 'умилосердиться'] }, { name: 'Господь', words: ['господь', 'бог'] }], sets: [['помиловать', 'господь'], ['сжалиться', 'господь']],
  };
  const searchMercy = async () => {
    askThought.mockResolvedValueOnce(MERCY);
    const { line } = renderLine();
    fireEvent.change(line, { target: { value: 'помиловал Господь' } });
    await screen.findByText(/^bible\.search\.verses/, {}, { timeout: 5000 });
    await userEvent.click(byMeaning());
    await screen.findByText('Бог милует людей.');
    return { line };
  };
  const circle = (which: string) => screen.getByRole('button', { name: new RegExp(`^bible\\.search\\.meaning\\.circles\\.${which}`) });

  // The owner, 2026-12-25: «помиловал Господь… сжалился или пожалел — вот эти вот не собралось», and «мы должны искать из слова».
  it('the words near his find verses over the whole Bible; those read and found to say the thought join the list', async () => {
    let give: (value: { yes: string[]; no: string[] }) => void = () => undefined;
    askSaying.mockReturnValue(new Promise((done) => { give = done; }));
    await searchMercy();
    expect(await screen.findByText(/^bible\.search\.meaning\.judging/)).toBeInTheDocument();
    const [asked] = askSaying.mock.calls[0];
    expect(asked).toMatchObject({ bible: 'rst', phrase: 'помиловал господь', thought: 'Бог милует людей.' });
    expect(asked.verses).toEqual(expect.arrayContaining(['Luke 7:13', '2 Kings 13:23', 'Philippians 2:27']));
    expect(asked.verses).not.toContain('Isaiah 49:13');
    const own = screen.getByText(/^bible\.search\.meaning\.circles\.own · \d+$/).textContent;
    await act(async () => { give({ yes: ['Luke 7:13'], no: asked.verses.filter((name) => name !== 'Luke 7:13') }); });
    expect(found()).toContain('Лк 7:13');
    // Judged to say something else, a verse with his own words is still his.
    expect(screen.getByText(/^bible\.search\.meaning\.circles\.own · \d+$/)).toHaveTextContent(own as string);
    await userEvent.click(circle('near'));
    expect(found()).toEqual(['Лк 7:13']);
    expect(askSaying).toHaveBeenCalledTimes(1);
  });

  it('those not read yet are counted, never dropped in silence', async () => {
    await searchMercy();
    expect(await screen.findByText(/^bible\.search\.meaning\.readMoreText/)).toBeInTheDocument();
    askSaying.mockImplementation(async ({ verses: asked }) => ({ yes: asked, no: [] }));
    await userEvent.click(screen.getByRole('button', { name: /^bible\.search\.meaning\.readMore/ }));
    await waitFor(() => expect(circle('near')).toBeInTheDocument());
    await userEvent.click(circle('near'));
    expect(found()).toContain('Лк 7:13');
  });

  // The owner, 2026-12-26: «я не увидел… кружочек, динамически показывающий загрузку».
  it('whatever is being asked, a circle turns; the button pressed turns until all of it has come, and what it added is told', async () => {
    const circles = () => document.querySelectorAll('[data-busy-circle]').length;
    let give: (value: { yes: string[]; no: string[] }) => void = () => undefined;
    const hold = () => askSaying.mockReturnValue(new Promise((done) => { give = done; }));
    hold();
    await searchMercy();
    // The first reading: under the thought, over the verses.
    const reading = await screen.findByText(/^bible\.search\.meaning\.judging/);
    expect(circles()).toBe(1);
    expect(reading.compareDocumentPosition(screen.getByRole('listbox')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    await act(async () => { give({ yes: [], no: ['Luke 7:13'] }); });
    expect(circles()).toBe(0);

    hold();
    const button = screen.getByRole('button', { name: /^bible\.search\.meaning\.readMore/ });
    await userEvent.click(button);
    expect(button).toHaveAttribute('aria-busy', 'true');
    expect(button).toBeDisabled();
    expect(button.querySelector('[data-busy-circle]')).not.toBeNull();
    expect(screen.queryByText(/^bible\.search\.meaning\.judging/)).not.toBeInTheDocument();
    const { verses: wanted } = askSaying.mock.calls[1][0];
    await act(async () => { give({ yes: wanted.slice(0, 1), no: wanted.slice(1) }); });
    // Open, right over the button, and in no folded list: «добавлено стихов 16, я не вижу в своих списках» (the owner, 2026-12-26).
    const heading = await screen.findByText('bible.search.meaning.newVerses{"count":1}');
    expect(circles()).toBe(0);
    const options = screen.getAllByRole('option');
    expect(heading.nextElementSibling).toBe(options[options.length - 1]);
    expect(new Set(found()).size).toBe(found().length);

    askThought.mockResolvedValueOnce({ ...MERCY });
    await userEvent.click(screen.getByRole('button', { name: /^bible\.search\.meaning\.findMore/ }));
    expect(await screen.findByText('bible.search.meaning.noMore')).toBeInTheDocument();
  });

  // The owner, 2026-12-26: «что такое Сион… я ожидал, что найдётся текст, который отвечает на этот вопрос».
  it('a question is answered first, Enter sends it, and the words that only ask are not searched', async () => {
    askThought.mockResolvedValueOnce({ ...MERCY, about: 'помиловал' });
    const { line, onOpen } = renderLine();
    fireEvent.change(line, { target: { value: 'кого помиловал Господь' } });
    await waitFor(() => expect(byMeaning()).toBeInTheDocument(), { timeout: 5000 });
    fireEvent.keyDown(line, { key: 'Enter' });
    await screen.findByText('bible.search.meaning.looksFor');
    expect(onOpen).not.toHaveBeenCalled();
    expect(screen.getByText('bible.search.meaning.circles.answers · 2')).toBeInTheDocument();
    expect(found().slice(0, 2)).toEqual(['Ис 49:13', 'Пс 102:13']);
    expect(screen.queryByRole('button', { name: /circles\.like/ })).not.toBeInTheDocument();
  });

  it('the verses not read are shown all in a list of their own, and put away; what was found opens beside the text', async () => {
    const onOpenFound = jest.fn();
    askThought.mockResolvedValueOnce(MERCY);
    const { line } = renderLine({ onOpenFound });
    fireEvent.change(line, { target: { value: 'помиловал Господь' } });
    await waitFor(() => expect(byMeaning()).toBeInTheDocument(), { timeout: 5000 });
    await userEvent.click(byMeaning());
    const before = (await screen.findByText('Бог милует людей.')) && found().length;
    await userEvent.click(await screen.findByRole('button', { name: /^bible\.search\.meaning\.showUnread/ }));
    const heading = screen.getByText(/^bible\.search\.meaning\.unreadHead/);
    expect(found().length).toBeGreaterThan(before);
    expect(new Set(found()).size).toBe(found().length);
    expect(heading.compareDocumentPosition(screen.getByRole('button', { name: /^bible\.search\.meaning\.readMore/ })) & Node.DOCUMENT_POSITION_PRECEDING).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: /^bible\.search\.meaning\.hideUnread/ }));
    expect(found()).toHaveLength(before);
    expect(screen.getByRole('button', { name: /^bible\.search\.meaning\.showUnread/ })).toHaveFocus();

    await userEvent.click(screen.getByRole('button', { name: /^bible\.search\.allInBible/ }));
    const [search] = onOpenFound.mock.calls[0];
    expect(search.byThought.verses.map(({ key }: { key: string }) => key)).toEqual(expect.arrayContaining(['Isaiah 49:13', 'Psalms 102:13']));
    // The owner, 2026-12-28: «такая вот сортировка по смыслам… вот в таком порядке, чтобы тоже было».
    const printed = screen.getAllByText(/^bible\.search\.meaning\.circles\.\w+ · \d+$/).map((head) => head.textContent);
    expect(search.byThought.groups.map(({ title }: { title: string }) => title)).toEqual(printed);
  });

  // The owner, 2026-12-28: «когда нажимаешь „показать все“, оно переходит на вкладку „близкие слова“, не раскрывает список дальше».
  describe('«Показать все N» under a circle', () => {
    // Read from the page itself, as `options` is: a role query names each of a hundred rows.
    const lists = () => options().map((row) => (/^\S+ \d+:\d+/.exec(row.textContent ?? '')?.[0] ?? row.textContent) as string);
    const nearCount = () => Number(/· (\d+)$/.exec(screen.getByText(/^bible\.search\.meaning\.circles\.near · /).textContent ?? '')?.[1]);
    /** His own words have a button like it: this one is of the near words. */
    const showAll = () => lists().indexOf(`bible.search.meaning.showCircle{"count":${nearCount()}}`);
    const fold = () => lists().indexOf('bible.search.collapse');
    /** One circle longer than its first five: every verse found by the near words says the thought. */
    const searchLong = async (props: Parameters<typeof renderLine>[0] = {}) => {
      askSaying.mockImplementation(async ({ verses: asked }) => ({ yes: asked, no: [] }));
      askThought.mockResolvedValueOnce(MERCY);
      const { line } = renderLine(props);
      fireEvent.change(line, { target: { value: 'помиловал Господь' } });
      await waitFor(() => expect(byMeaning()).toBeInTheDocument(), { timeout: 5000 });
      fireEvent.click(byMeaning());
      await waitFor(() => expect(showAll()).toBeGreaterThan(0), { timeout: 5000 });
      return { line };
    };
    const WINDOW = { livesOn: true, overReload: 'window', surface: 'window' } as const;

    it('goes on with the list in its place: the tab, the verses above and the circles below stay; pressed again, it folds', async () => {
      const { line } = await searchLong();
      const near = nearCount();
      const folded = lists();
      const at = showAll();
      fireEvent.click(options()[at]);
      expect(circle('all')).toHaveAttribute('aria-pressed', 'true');
      const open = lists();
      expect(open).toHaveLength(folded.length + near - 5);
      expect(open.slice(0, at)).toEqual(folded.slice(0, at));
      expect(open.slice(fold() + 1)).toEqual(folded.slice(at + 1));
      expect(new Set(open).size).toBe(open.length);
      // The arrows go on from the first verse it brought.
      expect(options()[at]).toHaveAttribute('aria-selected', 'true');
      fireEvent.keyDown(line, { key: 'ArrowDown' });
      expect(options()[at + 1]).toHaveAttribute('aria-selected', 'true');
      fireEvent.click(options()[fold()]);
      expect(lists()).toEqual(folded);
    });

    // The owner, 2026-12-28: «когда я нажимаю „показать“, иногда что-то прыгает». His buttons gone, the rows under the verse moved up.
    it('a verse he chose keeps its buttons on a touch screen, whatever is opened or folded under it, until it is folded away', async () => {
      const media = jest.mocked(window.matchMedia).getMockImplementation()!;
      jest.mocked(window.matchMedia).mockImplementation((query) => ({ ...media(query), matches: query.includes('coarse') }));
      await searchLong();
      const lit = () => options().flatMap((row, at) => (row.getAttribute('aria-selected') === 'true' ? [lists()[at]] : []));
      const [first] = lists();
      fireEvent.click(options()[0]);
      expect(lit()).toEqual([first]);
      const at = showAll();
      fireEvent.click(options()[at]);
      expect(lit()).toEqual([first]);
      fireEvent.click(options()[fold()]);
      expect(lit()).toEqual([first]);
      fireEvent.click(options()[at]);
      const inside = lists()[at];
      fireEvent.click(options()[at]);
      expect(lit()).toEqual([inside]);
      fireEvent.click(options()[fold()]);
      expect(lists()).not.toContain(inside);
      expect(lit()).toEqual([]);
    });

    it('stands open when the search comes back', async () => {
      await searchLong(WINDOW);
      fireEvent.click(options()[showAll()]);
      const open = lists();
      cleanup();
      renderLine({ ...WINDOW, live: liveSearch('rst') });
      await waitFor(() => expect(lists()).toEqual(open), { timeout: 5000 });
    });

    it('opens by itself for the verse of it chosen beside the text, and folds over it', async () => {
      await searchLong(WINDOW);
      const folded = lists();
      expect(folded).not.toContain('Флп 2:27');
      cleanup();
      renderLine({ ...WINDOW, live: { ...liveSearch('rst')!, chosen: 'Philippians 2:27', at: null, top: null } });
      await waitFor(() => expect(options()[lists().indexOf('Флп 2:27')]).toHaveAttribute('aria-selected', 'true'), { timeout: 5000 });
      // Another verse chosen, it stays open; folded by him, it stays folded, though the verse opened last is in it.
      const open = lists();
      fireEvent.click(options()[0]);
      expect(lists()).toEqual(open);
      act(() => rememberOpened('rst', 'помиловал Господь', false, 'Philippians 2:27', 100));
      fireEvent.click(options()[fold()]);
      expect(lists()).toEqual(folded);
      cleanup();
      expect(liveSearch('rst')).toMatchObject({ unfolded: { near: 0 } });
      renderLine({ ...WINDOW, live: { ...liveSearch('rst')!, chosen: 'Philippians 2:27' } });
      await waitFor(() => expect(lists()).toEqual(folded), { timeout: 5000 });
    });

    it('another tab left behind gives way to the verse chosen beside the text', async () => {
      await searchLong(WINDOW);
      fireEvent.click(circle('own'));
      cleanup();
      renderLine({ ...WINDOW, live: { ...liveSearch('rst')!, chosen: 'Philippians 2:27', at: null, top: null } });
      await waitFor(() => expect(circle('all')).toHaveAttribute('aria-pressed', 'true'), { timeout: 5000 });
      expect(options()[lists().indexOf('Флп 2:27')]).toHaveAttribute('aria-selected', 'true');
    });

    it('the line erased, the same words typed again begin folded', async () => {
      const { line } = await searchLong();
      const folded = lists();
      fireEvent.click(options()[showAll()]);
      fireEvent.click(screen.getByRole('button', { name: 'bible.search.clear' }));
      fireEvent.change(line, { target: { value: 'помиловал Господь' } });
      await waitFor(() => expect(lists()).toEqual(folded), { timeout: 5000 });
    });
  });

  it('a word is put out of the search and brought back, his own is added and its verses read at once', async () => {
    askSaying.mockImplementation(async ({ verses: asked }) => ({ yes: asked, no: [] }));
    await searchMercy();
    await waitFor(() => expect(circle('near')).toBeInTheDocument());
    await userEvent.click(circle('near'));
    expect(found()).toContain('Лк 7:13');
    await userEvent.click(screen.getByRole('button', { name: /^Милость:/ }));
    await userEvent.click(screen.getByRole('button', { name: /^сжалиться/ }));
    expect(found()).not.toContain('Лк 7:13');
    await userEvent.click(screen.getByRole('button', { name: /^сжалиться/ }));
    expect(found()).toContain('Лк 7:13');
    const before = askSaying.mock.calls.length;
    await userEvent.click(screen.getByRole('button', { name: 'bible.search.meaning.addWord{"idea":"Милость"}' }));
    await userEvent.type(screen.getByRole('textbox', { name: 'bible.wordPick.near.own' }), 'пощадить{Enter}');
    await waitFor(() => expect(askSaying.mock.calls.length).toBe(before + 1));
    expect(screen.getByRole('button', { name: /^пощадить/ })).toHaveAttribute('aria-pressed', 'true');
  });

  it('«Подобрать ещё слова» shows the model what is known and joins what it answers; another day all of it opens by itself', async () => {
    askSaying.mockImplementation(async ({ verses: asked }) => ({ yes: asked, no: [] }));
    await searchMercy();
    askThought.mockResolvedValueOnce({ thought: 'Иначе.', shades: [{ says: 'Псалом', places: ['Psalms 150:1'] }], ideas: [{ name: 'Милость', words: ['щедрота'] }], sets: [] });
    await userEvent.click(await screen.findByRole('button', { name: /^bible\.search\.meaning\.findMore/ }));
    await waitFor(() => expect(found()).toContain('Пс 150:1'));
    expect(askThought.mock.calls[1][0]).toMatchObject({ known: { places: ['Isaiah 49:13', 'Psalms 102:13'], ideas: [{ name: 'Милость', words: MERCY.ideas[0].words }, { name: 'Господь' }] } });
    expect(screen.getByText('Бог милует людей.')).toBeInTheDocument();
    cleanup();
    resetThoughtsForTests();
    window.localStorage.clear();
    const { line } = renderLine();
    fireEvent.change(line, { target: { value: 'помиловал Господь' } });
    await screen.findByText('Бог милует людей.', {}, { timeout: 5000 });
    expect(found()).toContain('Пс 150:1');
    expect(askThought).toHaveBeenCalledTimes(2);
  });

  // The owner, 2026-12-25: «так бы получался и словарь синонимов».
  it('a new phrase brings the synonyms its words had in earlier ones, his own first, what he put out left out', async () => {
    const part = (id: string, phrase: string, value: unknown) => ({ resource: { collection: 'bibleThoughts', id }, value: { userId: 'owner', bible: 'rst', phrase, part: JSON.stringify(value), createdAt: id }, deleting: false });
    const ideas = [{ name: 'Милость', of: 'милует', sense: 'прощает и щадит', words: ['сжалиться', 'пожалеть'] }, { name: 'Бог', of: 'бог', sense: 'Творец', words: ['господь'] }];
    mockKept.documents = [part('1', 'rst||кого милует бог', { kind: 'answer', about: '', thought: 'а', ideas, sets: [], shades: [] }), part('2', 'rst||кого милует бог', { kind: 'word', idea: 'Милость', word: 'щадить', is: 'own' }), part('3', 'rst||кого милует бог', { kind: 'word', idea: 'Милость', word: 'пожалеть', is: 'out' }), part('4', 'kjv||he spares', { kind: 'answer', about: '', thought: 'а', ideas, sets: [], shades: [] })];
    mockKept.state = { complete: true, documents: mockKept.documents };
    await searchMercy();
    expect(askThought.mock.calls[0][0].dictionary).toEqual([{ of: 'милует', sense: 'прощает и щадит', words: ['щадить', 'сжалиться'], out: ['пожалеть'] }]);
  });

  it('refused by the AI, a phrase is read by the dictionary of earlier searches; the verse meant stands first', async () => {
    const entry = { kind: 'answer', about: '', thought: 'а', ideas: [{ name: 'Милость', of: 'милует', sense: 'щадит', words: ['сжалиться', 'умилосердиться'] }], sets: [], shades: [] };
    mockKept.documents = [{ resource: { collection: 'bibleThoughts', id: '1' }, value: { userId: 'owner', bible: 'rst', phrase: 'rst||кого милует', part: JSON.stringify(entry), createdAt: '1' }, deleting: false }];
    mockKept.state = { complete: true, documents: mockKept.documents };
    askThought.mockRejectedValueOnce(new Error('silent')).mockResolvedValueOnce({ ...MERCY, heard: 'помиловал их Господь', meant: '2 Kings 13:23' });
    const { line } = renderLine();
    fireEvent.change(line, { target: { value: 'помиловал Господь' } });
    await screen.findByText(/^bible\.search\.verses/, {}, { timeout: 5000 });
    // Before the AI is asked, and when it does not answer, his dictionary widens the words.
    expect(await screen.findByText(/^bible\.search\.meaning\.byDictionary/, {}, { timeout: 5000 })).toBeInTheDocument();
    await userEvent.click(byMeaning());
    expect(await screen.findByText('bible.search.meaning.refusedTitle')).toBeInTheDocument();
    expect(screen.getByText(/^bible\.search\.meaning\.byDictionary/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'bible.search.meaning.again' }));
    expect(await screen.findByText('«помиловал их Господь»')).toBeInTheDocument();
    expect(found()[0]).toBe('4Цар 13:23');
    expect(found().filter((place) => place === '4Цар 13:23')).toHaveLength(1);
  });

  // Codex review, 2026-12-25.
  it('an answer that comes after another person signed in is neither shown to him nor kept as his', async () => {
    let give: (value: typeof FIRE) => void = () => undefined;
    askThought.mockReturnValue(new Promise((done) => { give = done; }));
    const screenOf = () => <BibleSearch bible="rst" locale="ru" wide surface="page" onOpen={jest.fn()} />;
    const { rerender } = render(screenOf());
    fireEvent.change(screen.getByRole('combobox'), { target: { value: 'головня из огня' } });
    await screen.findByText(/^bible\.search\.verses/, {}, { timeout: 5000 });
    await userEvent.click(byMeaning());
    await waitFor(() => expect(askThought).toHaveBeenCalled());
    mockAuth.now = { user: { uid: 'another' } };
    rerender(<BibleSearch bible="rst" locale="ru" wide={false} surface="page" onOpen={jest.fn()} />);
    await act(async () => { give(FIRE); });
    expect(screen.queryByText('Бог спасает от гибели.')).not.toBeInTheDocument();
    expect(mockKept.documents).toEqual([]);
  });

  it('a thought with no words to search by is told whole, its verses there', async () => {
    askThought.mockResolvedValue({ ...FIRE, heard: 'голова без огня' });
    const { line } = renderLine();
    fireEvent.change(line, { target: { value: 'головня из огня' } });
    await screen.findByText(/^bible\.search\.verses/, {}, { timeout: 5000 });
    await userEvent.click(byMeaning());
    await screen.findByText('Бог спасает от гибели.');
    expect(screen.queryByText('bible.search.meaning.walking')).not.toBeInTheDocument();
    // The phrase put right finds nothing of its own: the verses with his letters stay.
    expect(found()).toEqual(expect.arrayContaining(['Ам 4:11', 'Зах 3:2', '1Кор 3:15']));
  });

  it('pressed before the whole Bible is here, waits for it to see where the line comes from', async () => {
    let bring: () => void = () => undefined;
    const read = jest.mocked(fetchBookText).getMockImplementation() as typeof fetchBookText;
    const held = new Promise<void>((done) => { bring = done; });
    jest.mocked(fetchBookText).mockImplementation(async (...args) => { if (args[0] === 'Amos') await held; return read(...args); });
    askThought.mockResolvedValue(FIRE);
    const { line } = renderLine();
    fireEvent.change(line, { target: { value: 'головня из огня' } });
    await waitFor(() => expect(byMeaning()).toBeInTheDocument(), { timeout: 5000 });
    await userEvent.click(byMeaning());
    expect(await screen.findByText('bible.search.meaning.asking')).toBeInTheDocument();
    expect(askThought).not.toHaveBeenCalled();
    await act(async () => { bring(); });
    await screen.findByText('Бог спасает от гибели.', {}, { timeout: 5000 });
    expect(askThought.mock.calls[0][0].found).toContain('Amos 4:11');
    jest.mocked(fetchBookText).mockImplementation(read);
  });

  it('a place named before the words holds the thought in it, and a refusal is said with the way on', async () => {
    askThought.mockRejectedValueOnce(new Error('silent')).mockResolvedValue(FIRE);
    const { line } = renderLine();
    fireEvent.change(line, { target: { value: 'НЗ головня из огня' } });
    await waitFor(() => expect(byMeaning()).toBeInTheDocument(), { timeout: 5000 });
    await userEvent.click(byMeaning());
    await userEvent.click(await screen.findByRole('button', { name: 'bible.search.meaning.again' }));
    await screen.findByText('Бог спасает от гибели.');
    expect(found()).toEqual(expect.arrayContaining(['1Кор 3:15', 'Иуд 1:23']));
    expect(found()).not.toContain('Ам 4:11');
  });
});

// The owner, 2026-10-27: «сделал поиск, прошло 10 секунд и не поменял — в историю; выбрал стих — в историю; подбери и
// другие случаи». The cases weighed with Codex: `searchKeeping.ts`.
describe('the search history fills with the searches worked with', () => {
  const kept = () => (JSON.parse(window.localStorage.getItem('bible:search-history') ?? '{"entries":[]}') as { entries: Array<{ line: string }> }).entries.map((entry) => entry.line);
  const setVisibility = (state: 'visible' | 'hidden') => {
    Object.defineProperty(document, 'visibilityState', { value: state, configurable: true });
    document.dispatchEvent(new Event('visibilitychange'));
  };
  beforeEach(() => jest.useFakeTimers({ doNotFake: ['queueMicrotask', 'nextTick'] }));
  afterEach(() => {
    jest.useRealTimers();
    setVisibility('visible');
  });
  const typeLine = async (text: string) => {
    const user = userEvent.setup({ advanceTimers: jest.advanceTimersByTime });
    const { line } = renderLine();
    await user.type(line, text);
    return { user, line };
  };
  const wait = (ms: number) => act(async () => { jest.advanceTimersByTime(ms); });

  it('keeps a search that stood ten seconds in sight, and never the letters on the way to it', async () => {
    const { user, line } = await typeLine('хлеб');
    await screen.findByText(/^bible\.search\.verses/);
    await wait(6000);
    await user.type(line, ' жизни');
    await screen.findByText(/^bible\.search\.verses/);
    await wait(9000);
    expect(kept()).toEqual([]);
    await wait(1500);
    expect(kept()).toEqual(['хлеб жизни']);
  });

  it('keeps a search at once when a verse is chosen in it, or copied', async () => {
    Object.defineProperty(navigator, 'clipboard', { value: { writeText: jest.fn().mockResolvedValue(undefined) }, configurable: true });
    Object.defineProperty(window, 'isSecureContext', { value: true, configurable: true });
    const { user, line } = await typeLine('"хлеб жизни"');
    await screen.findByText('bible.search.verses{"count":2}');
    await user.click(screen.getAllByRole('option')[1]);
    expect(kept()).toEqual(['"хлеб жизни"']);
    await user.clear(line);
    await user.type(line, 'Иоанна хлеб');
    await screen.findByText('bible.search.verses{"count":21}');
    await user.keyboard('{Control>}c{/Control}');
    expect(kept()).toEqual(['Иоанна хлеб', '"хлеб жизни"']);
  });

  it('lets the clock keep nothing while the tab is hidden, a lone word that begins books, or a search that found nothing', async () => {
    const { user, line } = await typeLine('хлеб жизни');
    await screen.findByText(/^bible\.search\.verses/);
    await wait(5000);
    setVisibility('hidden');
    await wait(30000);
    expect(kept()).toEqual([]);
    setVisibility('visible');
    await wait(5500);
    expect(kept()).toEqual(['хлеб жизни']);
    // «ад» finds verses, but two letters show only books for now: nothing shown, nothing kept (Codex review, 2026-10-27).
    for (const text of ['Ио', 'хлебщзш', 'ад']) {
      await user.clear(line);
      await user.type(line, text);
      await wait(12000);
    }
    expect(kept()).toEqual(['хлеб жизни']);
  });

  it('a search taken out of the history is not kept back by the clock; «Вернуть» keeps what came since', async () => {
    // Kept on an earlier visit, typed again, and taken out while its clock still runs.
    rememberSearch('хлеб жизни', 'rst');
    const { user, line } = await typeLine('хлеб жизни');
    await screen.findByText(/^bible\.search\.verses/);
    await wait(3000);
    await user.click(screen.getByRole('button', { name: 'bible.search.history' }));
    await user.click(screen.getByRole('button', { name: 'bible.search.historyRemove{"line":"хлеб жизни"}' }));
    await user.click(screen.getByRole('button', { name: 'bible.search.history' }));
    await wait(15000);
    expect(kept()).toEqual([]);
    // Cleared, a search worked with after it, then «Вернуть»: both are there, the later on top.
    rememberSearch('пастырь мой', 'rst');
    await user.click(screen.getByRole('button', { name: 'bible.search.history' }));
    await user.click(screen.getByRole('button', { name: 'bible.search.historyClear' }));
    rememberSearch('свет миру', 'rst');
    await user.click(screen.getByRole('button', { name: 'bible.search.historyUndo' }));
    expect(kept()).toEqual(['свет миру', 'пастырь мой']);
    expect(line).toHaveValue('хлеб жизни');
  });

  it('clearing the history while a search waits on the clock leaves it cleared', async () => {
    const { user } = await typeLine('хлеб жизни');
    await screen.findByText(/^bible\.search\.verses/);
    await wait(4000);
    rememberSearch('пастырь мой', 'rst');
    await user.click(screen.getByRole('button', { name: 'bible.search.history' }));
    await user.click(screen.getByRole('button', { name: 'bible.search.historyClear' }));
    await user.click(screen.getByRole('button', { name: 'bible.search.history' }));
    await wait(15000);
    expect(kept()).toEqual([]);
  });

  // Codex review, 2026-10-27: four ways the history went wrong.
  it('starts the clock again on any edit — a space too — and waits while an IME composes', async () => {
    const { user, line } = await typeLine('хлеб жизни');
    await screen.findByText(/^bible\.search\.verses/);
    await wait(9000);
    await user.type(line, ' ');
    await wait(2000);
    expect(kept()).toEqual([]);
    fireEvent.compositionStart(line);
    await wait(15000);
    expect(kept()).toEqual([]);
    fireEvent.compositionEnd(line);
    await wait(10500);
    expect(kept()).toEqual(['хлеб жизни']);
  });

  it('keeps a search a press on its results set off as soon as it answers, never a book name the arrows pass', async () => {
    const { user, line } = await typeLine('Иоа');
    await screen.findAllByText(/^bible\.search\.booksHead/);
    await user.keyboard('{ArrowDown}');
    expect(kept()).toEqual([]);
    await user.clear(line);
    await user.type(line, 'Рим 4 вера');
    await screen.findByText('bible.search.verses{"count":10}');
    await user.click(screen.getByRole('button', { name: /bible\.search\.widerBook/ }));
    await screen.findByText('bible.search.verses{"count":53}');
    expect(kept()).toEqual(['Рим вера']);
  });
});

// BUG-20261027-search-book-name-that-is-a-word: exact names retain the book and expose the existing word choice.
it.each([
  { raw: 'Рим Павел', word: 'рим', bookVerse: 'Рим 1:1', wordVerse: 'Деян 28:16' },
  { raw: 'Иоанн крест', word: 'иоанн', bookVerse: 'Ин 19:17', wordVerse: 'Мф 3:1' },
])('can search $raw as words and return to its original book without rewriting the line', async ({ raw, word, bookVerse, wordVerse }) => {
  const { line } = renderLine();
  fireEvent.change(line, { target: { value: raw } });
  await screen.findByText(bookVerse);
  await userEvent.click(screen.getByRole('button', { name: `bible.search.asWordLink{"word":"${word}"}` }));
  await screen.findByText(wordVerse);
  expect(line).toHaveValue(raw);
  await userEvent.click(screen.getByRole('button', { name: /bible\.search\.searchInBook/ }));
  await screen.findByText(bookVerse);
  expect(line).toHaveValue(raw);
});

it('offers the word choice when an exact name has no results in its book', async () => {
  const { line } = renderLine();
  fireEvent.change(line, { target: { value: 'Иуда целованием' } });
  await userEvent.click(await screen.findByRole('button', { name: 'bible.search.searchAsWords{"words":"иуда целованием"}' }));
  await screen.findByText(/^bible\.search\.verses/);
  expect(line).toHaveValue('Иуда целованием');
  expect(options().some(row => row.textContent?.includes('Лк 22:48'))).toBe(true);
  await userEvent.click(screen.getByRole('button', { name: /bible\.search\.searchInBook/ }));
  expect(await screen.findByRole('button', { name: 'bible.search.searchAsWords{"words":"иуда целованием"}' })).toBeInTheDocument();
  expect(line).toHaveValue('Иуда целованием');
});

// The owner, 2026-12-18 (variant 6 on the canvas): while a marking tool's colours are out in the book's line, its search
// folds to the magnifier and gives the colours its room; it still opens the search and keeps its name for a screen reader.
it('folds the book line\'s search to its magnifier while a tool\'s colours are out', async () => {
  const { rerender } = render(<SearchPicker bookId="Ruth" bible="rst" locale="ru" wide look="line" onOpen={jest.fn()} />);
  const trigger = screen.getByRole('button', { name: 'bible.search.openSearch' });
  expect(trigger).toHaveTextContent('bible.search.searchButton');
  rerender(<SearchPicker bookId="Ruth" bible="rst" locale="ru" wide look="line" folded onOpen={jest.fn()} />);
  expect(screen.getByRole('button', { name: 'bible.search.openSearch' })).not.toHaveTextContent('bible.search.searchButton');
  await userEvent.click(screen.getByRole('button', { name: 'bible.search.openSearch' }));
  expect(await screen.findByRole('dialog')).toBeInTheDocument();
});

/*
 * The owner, 2026-12-27: «если я его где-то закрыл, он сворачивается, он должен остаться, пока я его в поиске не закрою явно… я хоть по
 * Библии хожу, но состояние поиска сохраняется».
 */
describe('the search lives until it is closed', () => {
  const LINE = '"хлеб жизни"';
  type ReaderProps = { bookId?: string; bible?: 'rst' | 'kjv'; onOpen?: jest.Mock };
  const reader = ({ bookId = 'Ruth', bible = 'rst', onOpen = jest.fn() }: ReaderProps = {}) => (
    <SearchPicker key={bookId} bookId={bookId} bible={bible} locale="ru" wide look="line" onOpen={onOpen} onOpenFound={jest.fn()} />
  );
  const magnifier = () => userEvent.click(screen.getByRole('button', { name: 'bible.search.openSearch' }));
  const field = () => screen.getByRole('combobox');
  const search = async (line = LINE) => {
    await magnifier();
    await userEvent.clear(field());
    await userEvent.type(field(), line);
    await waitFor(() => expect(screen.getAllByRole('option').length).toBeGreaterThan(1), { timeout: 15000 });
  };
  const gone = () => waitFor(() => expect(screen.queryByRole('combobox')).not.toBeInTheDocument());
  const openVerse = async (at: number) => {
    const row = screen.getAllByRole('option')[at];
    await userEvent.click(row);
    await userEvent.click(within(row).getByRole('button', { name: /bible\.search\.openInBible/, hidden: true }));
    await gone();
  };

  it('a verse opened from it, and the magnifier again: the same line and results, on that verse', async () => {
    render(reader());
    await search();
    const chosen = screen.getAllByRole('option')[1].id.split('option-')[1];
    await openVerse(1);
    await magnifier();
    expect(field()).toHaveValue(LINE);
    await waitFor(() => expect(field().getAttribute('aria-activedescendant')).toContain(chosen));
  });

  // BUG-20261227-arrows-back-to-first-after-more-and-reload: the arrows were back on the first verse, far above the ones in sight.
  it('keeps the place of the arrows on the first verse «Показать ещё» has brought, until another is opened', async () => {
    render(reader());
    await magnifier();
    await userEvent.click(field());
    await userEvent.paste('НЗ благодать');
    await waitFor(() => expect(options()).toHaveLength(101), { timeout: 15000 });
    await userEvent.click(showMore());
    await waitFor(() => expect(options()).toHaveLength(122));
    const arrows = () => options().findIndex((row) => row.getAttribute('aria-selected') === 'true');
    expect(arrows()).toBe(100);
    await userEvent.keyboard('{Escape}');
    await gone();
    await magnifier();
    await waitFor(() => expect(options()).toHaveLength(122));
    expect(arrows()).toBe(100);
    await openVerse(3);
    await magnifier();
    await waitFor(() => expect(arrows()).toBe(3));
  });

  it.each([
    ['✕ of the window', () => userEvent.click(screen.getByRole('button', { name: 'bible.closePicker' }))],
    ['Escape', () => userEvent.keyboard('{Escape}')],
    ['the magnifier', () => userEvent.click(screen.getByRole('button', { name: 'bible.search.openSearch', hidden: true }))],
  ])('is folded, not closed, by %s', async (_, putAway) => {
    render(reader());
    await search();
    await putAway();
    await gone();
    await magnifier();
    expect(field()).toHaveValue(LINE);
  });

  it('goes with him into another book', async () => {
    const { rerender } = render(reader());
    await search();
    await openVerse(1);
    rerender(reader({ bookId: 'John' }));
    await magnifier();
    expect(field()).toHaveValue(LINE);
  });

  it('ends with its words erased: the magnifier opens the empty line with the searches kept', async () => {
    render(reader());
    await search();
    await openVerse(1);
    await magnifier();
    await userEvent.click(screen.getByRole('button', { name: 'bible.search.clear' }));
    await userEvent.keyboard('{Escape}');
    await gone();
    await magnifier();
    expect(field()).toHaveValue('');
    expect(screen.getByRole('region', { name: 'bible.search.history' })).toBeInTheDocument();
  });

  it('ends by the ✕ of its found verses', async () => {
    render(reader());
    await search();
    await openVerse(1);
    act(() => endSearch('rst'));
    await magnifier();
    expect(field()).toHaveValue('');
  });

  it('stays through a place typed, and gives way to another search', async () => {
    render(reader());
    await search();
    await openVerse(1);
    await magnifier();
    fireEvent.change(field(), { target: { value: 'Ин 3:16' } });
    await userEvent.keyboard('{Enter}');
    await gone();
    await magnifier();
    expect(field()).toHaveValue(LINE);
    fireEvent.change(field(), { target: { value: '"свет миру"' } });
    await waitFor(() => expect(screen.getAllByRole('option').length).toBeGreaterThan(0));
    await screen.findByText(/bible\.search\.verses/);
    await userEvent.click(screen.getByRole('button', { name: 'bible.closePicker' }));
    await gone();
    await magnifier();
    expect(field()).toHaveValue('"свет миру"');
  });

  it('a verse read in its chapter over it changes nothing: one Escape puts the chapter away, the next folds the search', async () => {
    render(reader());
    await search();
    const row = screen.getAllByRole('option')[1];
    const chosen = row.id.split('option-')[1];
    await userEvent.click(row);
    await userEvent.click(within(row).getByRole('button', { name: /bible\.search\.inContext/, hidden: true }));
    await waitFor(() => expect(screen.getAllByRole('dialog', { hidden: true })).toHaveLength(2));
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(screen.getAllByRole('dialog', { hidden: true })).toHaveLength(1));
    expect(field()).toHaveValue(LINE);
    await userEvent.keyboard('{Escape}');
    await gone();
    await magnifier();
    expect(field()).toHaveValue(LINE);
    await waitFor(() => expect(field().getAttribute('aria-activedescendant')).toContain(chosen));
  });

  it('is of its own Bible, and there again when he is back in it', async () => {
    const { rerender } = render(reader());
    await search();
    await openVerse(1);
    rerender(reader({ bible: 'kjv' }));
    await magnifier();
    expect(field()).toHaveValue('');
    fireEvent.change(field(), { target: { value: '"bread of life"' } });
    await screen.findByText(/bible\.search\.verses/, undefined, { timeout: 15000 });
    await userEvent.keyboard('{Escape}');
    await gone();
    await magnifier();
    expect(field()).toHaveValue('"bread of life"');
    await userEvent.keyboard('{Escape}');
    await gone();
    rerender(reader());
    await magnifier();
    expect(field()).toHaveValue(LINE);
  });

  it('a search of the found verses beside the text opens by the magnifier too, on the verse chosen there', async () => {
    render(reader());
    act(() => showFound({ bible: 'rst', line: LINE, asWords: false }, 'John 6:48'));
    await magnifier();
    expect(field()).toHaveValue(LINE);
  });

  it('a window that chooses a place for something neither shows it nor changes it', async () => {
    const { unmount } = render(reader());
    await search();
    await openVerse(1);
    unmount();
    const choosing = render(<BookNavigator start="books" choosing="verse" bookId="Ruth" bible="rst" currentChapter={1} currentVerse={1} text={null} locale="ru" wide anchorRef={{ current: null }} onClose={jest.fn()} onOpen={jest.fn()} />);
    expect(field()).toHaveValue('');
    fireEvent.change(field(), { target: { value: '"свет миру"' } });
    await screen.findByText(/bible\.search\.verses/);
    choosing.unmount();
    render(reader());
    await magnifier();
    expect(field()).toHaveValue(LINE);
  });

  it('opens on its results without the keyboard of a touch screen, until the line itself is pressed', async () => {
    const media = jest.mocked(window.matchMedia).getMockImplementation()!;
    jest.mocked(window.matchMedia).mockImplementation((query) => ({ ...media(query), matches: query === '(pointer: coarse)' }));
    render(reader());
    await search();
    await openVerse(1);
    await magnifier();
    expect(field()).toHaveValue(LINE);
    expect(field()).not.toHaveFocus();
    await userEvent.click(field());
    expect(field()).toHaveFocus();
  });
});
