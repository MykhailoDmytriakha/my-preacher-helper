import { act, fireEvent, renderHook, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';

import { closeFound, drawnAround, foundAt, foundInOrder, foundListPlace, foundSteps, heldOrder, keepFoundList, listSteps, openedAlone, showFound, shownFor, useChosenFound, useFoundSearch } from '@/components/bible/search/foundInBible';
import { withOpened } from '@/components/bible/search/searchModel';
import { FoundPanel } from '@/components/bible/search/FoundPanel';

import type { FoundVerses } from '@/components/bible/search/useFoundVerses';

const t = (key: string, options?: Record<string, unknown>) => (options && Object.keys(options).length ? `${key}${JSON.stringify(options)}` : key);
jest.mock('react-i18next', () => ({ useTranslation: () => ({ t, i18n: { language: 'ru' } }) }));

/*
 * «Поиск → Библия» (the owner's choice on the canvas «Путь в Библию», 30.10): the found verses beside the reader's text,
 * read in the Bible's order, the one the reading stands at framed, «К поиску» back to the same window.
 */
const hit = (book: string, chapter: number, verse: number) => ({ book, chapter, verse, text: `${book} ${chapter}:${verse} оживи меня` });

describe('the found verses in the Bible\'s order', () => {
  it('reads them book by book in the Bible\'s order, then by chapter and verse — not the window\'s order of forms', () => {
    // The window lists «оживи» first and its kin after: 118:107 before 118:50.
    const verses = foundInOrder([hit('Psalms', 118, 107), hit('Psalms', 118, 50), hit('Ezekiel', 37, 5), hit('Psalms', 29, 4)], ['Psalms', 'Ezekiel']);
    expect(verses.map((verse) => verse.key)).toEqual(['Psalms 29:4', 'Psalms 118:50', 'Psalms 118:107', 'Ezekiel 37:5']);
  });

  it('stands at the last found verse at or above the reading in this book, before the first at the first, none in another book', () => {
    const verses = foundInOrder([hit('Psalms', 118, 25), hit('Psalms', 118, 50), hit('Ezekiel', 37, 5)], ['Psalms', 'Ezekiel']);
    expect(foundAt(verses, 'Psalms', 118, 40)?.key).toBe('Psalms 118:25');
    expect(foundAt(verses, 'Psalms', 118, 50)?.key).toBe('Psalms 118:50');
    expect(foundAt(verses, 'Psalms', 1, 1)?.key).toBe('Psalms 118:25');
    expect(foundAt(verses, 'John', 3, 16)).toBeNull();
  });

  // The narrow screen's ‹ › (the owner's choice on the canvas «Отзыв 29.11 — поиск на Fold», 2026-11-29).
  it('steps to the found verse nearest before and after the verse read, across books, none past the ends', () => {
    const order = ['Psalms', 'Proverbs', 'Ezekiel'];
    const verses = foundInOrder([hit('Psalms', 118, 25), hit('Psalms', 118, 50), hit('Ezekiel', 37, 5)], order);
    // Standing on a found verse: its neighbours.
    expect(foundSteps(verses, order, 'Psalms', 118, 50)).toEqual({ prev: 0, next: 2 });
    // Read on past one: ‹ comes back to it first, › goes on.
    expect(foundSteps(verses, order, 'Psalms', 118, 40)).toEqual({ prev: 0, next: 1 });
    // Above the book's first: › goes onto it; nothing before it.
    expect(foundSteps(verses, order, 'Psalms', 1, 1)).toEqual({ prev: null, next: 0 });
    // A book with none of them, between two that have: the nearest on each side.
    expect(foundSteps(verses, order, 'Proverbs', 3, 5)).toEqual({ prev: 1, next: 2 });
    // The last: nothing after it.
    expect(foundSteps(verses, order, 'Ezekiel', 37, 5)).toEqual({ prev: 1, next: null });
    expect(foundSteps([], order, 'Psalms', 1, 1)).toEqual({ prev: null, next: null });
  });

  it('asks the window to show enough verses for the one stood at to be among them', () => {
    const order = Array.from({ length: 250 }, (_, index) => `Psalms 1:${index + 1}`);
    expect(shownFor(order, 'Psalms 1:5', 100)).toBe(100);
    expect(shownFor(order, 'Psalms 1:150', 100)).toBe(200);
    expect(shownFor(order, 'John 3:16', 100)).toBe(100);
  });

  // Codex review, 30.10: standing at the last of 6,855 drew every verse before it.
  it('draws the hundred that holds the verse read; the next hundred joins as the reading reaches it; a jump draws its own alone', () => {
    expect(drawnAround(null, -1, 100, 10000)).toEqual({ from: 0, to: 100 });
    expect(drawnAround(null, 6850, 100, 10000)).toEqual({ from: 6800, to: 6900 });
    const range = { from: 300, to: 400 };
    expect(drawnAround(range, 350, 100, 10000)).toBe(range);
    expect(drawnAround(range, -1, 100, 10000)).toBe(range);
    expect(drawnAround(range, 420, 100, 10000)).toEqual({ from: 300, to: 500 });
    expect(drawnAround(range, 250, 100, 10000)).toEqual({ from: 200, to: 400 });
    expect(drawnAround(range, 5000, 100, 10000)).toEqual({ from: 5000, to: 5100 });
    expect(drawnAround(range, 10, 100, 10000)).toEqual({ from: 0, to: 100 });
    // A list grown shorter than the range drawn starts again rather than draw nothing.
    expect(drawnAround(range, -1, 100, 50)).toEqual({ from: 0, to: 100 });
  });
});

// BUG-20261030-open-in-bible-shows-found-column: a verse opened alone is no request for the column, and of the same
// search it does not take the column away either.
describe('a verse of a search opened alone', () => {
  beforeEach(() => closeFound());

  it('keeps the found verses of the same search — whatever its case and spaces, in the same Bible — and puts away another search\'s', () => {
    showFound({ bible: 'rst', line: 'пс 118 ожив', asWords: false });
    const kept = renderHook(() => useFoundSearch());
    act(() => {
      openedAlone('rst', undefined, 'Psalms 119:50');
      openedAlone('rst', { line: '  Пс  118 ОЖИВ ', asWords: false }, 'Psalms 119:50');
    });
    expect(kept.result.current).toEqual({ bible: 'rst', line: 'пс 118 ожив', asWords: false });
    act(() => openedAlone('rst', { line: 'пс 118 ожив', asWords: true }, 'Psalms 119:50'));
    expect(kept.result.current).toBeNull();
    act(() => showFound({ bible: 'rst', line: 'пс 118 ожив', asWords: false }));
    act(() => openedAlone('rst', { line: '"хлеб жизни"', asWords: false }, 'Psalms 119:50'));
    expect(kept.result.current).toBeNull();
    // The same words in another Bible are another search (Codex review of the fix).
    act(() => showFound({ bible: 'rst', line: 'Авраам', asWords: false }));
    act(() => openedAlone('ubio', { line: 'Авраам', asWords: false }, 'Psalms 119:50'));
    expect(kept.result.current).toBeNull();
  });

  it('a verse opened from the same search is the one chosen now; a place typed leaves the choice, another search has none of it', () => {
    showFound({ bible: 'rst', line: 'ожив', asWords: false }, 'Psalms 118:25');
    const chosen = renderHook(() => useChosenFound());
    act(() => openedAlone('rst', undefined, 'Genesis 1:1'));
    expect(chosen.result.current).toBe('Psalms 118:25');
    act(() => openedAlone('rst', { line: 'ожив', asWords: false }, 'Psalms 118:50'));
    expect(chosen.result.current).toBe('Psalms 118:50');
    act(() => openedAlone('rst', { line: 'хлеб', asWords: false }, 'John 6:35'));
    expect(chosen.result.current).toBeNull();
    // Words taken from a verse: that verse is what the others are compared with.
    act(() => showFound({ bible: 'rst', line: 'исход', asWords: true, words: { terms: ['исход'], offered: [{ term: 'исход', shown: 'исход', verse: 'Psalms 18:7' }], close: [] } }));
    expect(chosen.result.current).toBe('Psalms 18:7');
  });

  // Codex review, 2026-12-19: words taken from a verse kept their list beside a verse of a typed search of the same letters.
  it('a verse of a typed line puts away the words taken from a verse, though the letters are the same', () => {
    showFound({ bible: 'rst', line: 'исход', asWords: true, words: { terms: ['исход'], offered: [{ term: 'исход', shown: 'исход', verse: 'Psalms 18:7' }], close: [] } });
    const kept = renderHook(() => useFoundSearch());
    act(() => openedAlone('rst', { line: 'исход', asWords: true }, 'Psalms 119:50'));
    expect(kept.result.current).toBeNull();
  });
});

// BUG-20261226-found-list-older-than-search: the search was known by its line alone, and the column kept the list from before.
describe('a verse opened from a list grown since', () => {
  // Codex review, 2026-12-27: the verses shown «без проверки» are in no list of the answer.
  it('one shown apart from the answer joins the list it is taken with', () => {
    const at = (chapter: number, verse: number, text: string) => ({ book: 'John', chapter, verse, text });
    const row = { type: 'verse' as const, key: 'John 10:2', ref: '', pieces: [{ text: 'а входящий ', lit: false }, { text: 'пастырь', lit: true }], seen: false, run: { kind: 'help' } as never };
    const answer = [at(10, 11, 'Я есмь пастырь добрый')];
    expect(withOpened(answer, { bookId: 'John', chapter: 10, verse: 2 }, [row])).toEqual([...answer, at(10, 2, 'а входящий пастырь')]);
    expect(withOpened(answer, { bookId: 'John', chapter: 10, verse: 11 }, [row])).toBe(answer);
  });

  const listOf = (...keys: string[]) => ({
    verses: keys.map((key) => ({ key, bookId: key.slice(0, key.lastIndexOf(' ')), chapter: 1, verse: 1, text: '' })), windowOrder: keys, matchers: [],
  });
  const line = { line: 'пастырь', asWords: false };
  const kept = () => renderHook(() => ({ search: useFoundSearch(), chosen: useChosenFound() })).result.current;
  beforeEach(() => closeFound());

  it.each([
    ['the verses like the found came after it was shown', undefined, listOf('John 10:11', 'Psalms 23:1'), 'Psalms 23:1', ['John 10:11', 'Psalms 23:1']],
    ['the answer brought others', listOf('John 10:11'), listOf('Psalms 23:1', 'Hebrews 13:20'), 'Hebrews 13:20', ['Psalms 23:1', 'Hebrews 13:20']],
    ['the window has not listed them again yet, the column has', listOf('John 10:11', 'Psalms 23:1'), undefined, 'Psalms 23:1', ['John 10:11', 'Psalms 23:1']],
    ['found by the words alone, and the column has it not', listOf('Psalms 23:1'), undefined, 'John 10:11', undefined],
  ] as const)('is marked in the list it was opened from: %s', (_, was, now, verse, listed) => {
    showFound({ bible: 'rst', ...line, ...(was && { byThought: was }) }, 'John 10:11');
    act(() => openedAlone('rst', { ...line, ...(now && { byThought: now }) }, verse));
    expect(kept().chosen).toBe(verse);
    expect(kept().search?.byThought?.verses.map(({ key }) => key)).toEqual(listed);
  });

  it('the same list opened from again stays the very same: it is not drawn anew', () => {
    showFound({ bible: 'rst', ...line, byThought: listOf('John 10:11', 'Psalms 23:1') }, 'John 10:11');
    const { search } = kept();
    act(() => openedAlone('rst', { ...line, byThought: listOf('John 10:11', 'Psalms 23:1') }, 'Psalms 23:1'));
    expect(kept().search?.byThought).toBe(search?.byThought);
    expect(kept().chosen).toBe('Psalms 23:1');
  });

  it('the same verses under other headings are taken as the window has them now', () => {
    const groups = [{ from: 'John 10:11', title: 'Ваши слова · 2' }];
    showFound({ bible: 'rst', ...line, byThought: listOf('John 10:11', 'Psalms 23:1') }, 'John 10:11');
    act(() => openedAlone('rst', { ...line, byThought: { ...listOf('John 10:11', 'Psalms 23:1'), groups } }, 'Psalms 23:1'));
    expect(kept().search?.byThought?.groups).toEqual(groups);
  });
});

describe('the steps through a list with an order of its own', () => {
  const list = ['John 2:17', 'Titus 2:14', 'Exodus 20:5'].map((key) => ({ key, bookId: key.split(' ')[0], chapter: 1, verse: 1, text: '' }));
  it.each([[null, -1, null, 0], ['John 2:17', 0, null, 1], ['Titus 2:14', 1, 0, 2], ['Exodus 20:5', 2, 1, null], ['Genesis 1:1', -1, null, 0]] as const)('from %s', (key, at, prev, next) => {
    expect(listSteps(list, key)).toEqual({ at, prev, next });
  });
});

describe('the order a list keeps while it is read further down', () => {
  const list = ['John 2:17', 'Titus 2:14'].map((key) => ({ key, bookId: key.split(' ')[0], chapter: 1, verse: 1, text: '' }));
  const place = { of: 'words', range: { from: 0, to: 100 }, pressed: null, list };
  it('is the order of the steps too, until he is back at the top or asks anew', () => {
    keepFoundList({ ...place, top: 600 });
    expect(heldOrder('words')).toBe(list);
    expect(heldOrder('other words')).toBeUndefined();
    keepFoundList({ ...place, top: 0 });
    expect(heldOrder('words')).toBeUndefined();
    keepFoundList({ ...place, top: 600 });
    act(() => showFound({ bible: 'rst', line: 'ревностен', asWords: true, words: { terms: ['ревностен'], offered: [{ term: 'ревностен', shown: 'ревностен', verse: 'Revelation 3:19' }], close: [] } }));
    expect(heldOrder('words')).toBeUndefined();
  });
});

describe('the found verses beside the text', () => {
  // The found word marked as the search marks it: here, any word beginning «ожив».
  const piecesOf = (text: string) => text.split(/(ожив\S*)/).filter(Boolean).map((piece) => ({ text: piece, lit: piece.startsWith('ожив') }));
  const found: FoundVerses = {
    verses: [
      { key: 'Psalms 118:25', bookId: 'Psalms', chapter: 118, verse: 25, text: 'Душа моя повержена в прах; оживи меня' },
      { key: 'Psalms 118:50', bookId: 'Psalms', chapter: 118, verse: 50, text: 'слово Твое оживляет меня' },
    ],
    piecesOf,
    windowOrder: ['Psalms 118:25', 'Psalms 118:50'],
    loading: false,
  };
  const props = () => ({ onGo: jest.fn(), onBack: jest.fn(), onClose: jest.fn() });

  it('names the search and where the reading stands by its count, lights no row, and underlines the found words', () => {
    render(<FoundPanel line="пс 118 ожив" found={found} atKey="Psalms 118:50" locale="ru" {...props()} />);
    expect(screen.getByText('«пс 118 ожив»')).toBeInTheDocument();
    expect(screen.getByText(/bible\.found\.position\{"at":2,"count":2\}/)).toBeInTheDocument();
    const rows = Array.from(document.querySelectorAll('[data-found-row]'));
    // Said to a screen reader, not lit (the owner, 30.10: «здесь подсветку не нужно делать»).
    expect(rows.map((row) => row.getAttribute('aria-current'))).toEqual([null, 'location']);
    rows.forEach((row) => expect(row.className).not.toMatch(/ring-amber/));
    expect(within(rows[0] as HTMLElement).getByText('оживи')).toHaveClass('underline');
  });

  it('puts the text on a verse pressed, goes back to the search and closes — and offers no wider place: what was searched is shown', async () => {
    const handlers = props();
    render(<FoundPanel line="пс 118 ожив" found={found} atKey="Psalms 118:25" locale="ru" {...handlers} />);
    await userEvent.click(document.querySelectorAll<HTMLElement>('[data-found-row]')[1]);
    expect(handlers.onGo).toHaveBeenCalledWith(found.verses[1]);
    await userEvent.click(screen.getByRole('button', { name: 'bible.found.back' }));
    expect(handlers.onBack).toHaveBeenCalled();
    // The owner, 30.10: «мы видим то, по чём искали, что видели на экране, то и запустили».
    expect(screen.queryByRole('button', { name: /bible\.search\.wider/ })).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'bible.found.close' }));
    expect(handlers.onClose).toHaveBeenCalled();
  });

  // Codex review, 30.10: «Господь» finds 6,855 verses, and the column drew every one of them on each step of the reading.
  const many = (count: number): FoundVerses => ({
    verses: Array.from({ length: count }, (_, index) => ({ key: `Psalms 1:${index + 1}`, bookId: 'Psalms', chapter: 1, verse: index + 1, text: 'оживи меня' })),
    piecesOf: jest.fn(piecesOf),
    windowOrder: [],
    loading: false,
  });
  const rows = () => Array.from(document.querySelectorAll('[data-found-row]')).map((row) => row.getAttribute('data-found-row'));

  it('draws a word found on every page a hundred at a time, as the search window does, and draws on as the reading reaches the end', async () => {
    const found250 = many(250);
    const view = render(<FoundPanel line="ожив" found={found250} atKey={null} locale="ru" {...props()} />);
    expect(rows()).toHaveLength(100);
    // The words are marked for the rows drawn, not for all the search found.
    expect(found250.piecesOf).toHaveBeenCalledTimes(100);
    expect(screen.queryByText(/bible\.found\.showEarlier/)).not.toBeInTheDocument();
    expect(screen.getByText(/bible\.search\.showMore\{"count":100\}/)).toBeInTheDocument();
    await userEvent.click(screen.getByText(/bible\.search\.showMore/));
    expect(rows()).toHaveLength(200);
    expect(screen.getByText(/bible\.search\.showMore\{"count":50\}/)).toBeInTheDocument();

    // Read on to the 230th: drawn to it; read back to the 1st: the list stays as long as it was.
    view.rerender(<FoundPanel line="ожив" found={found250} atKey="Psalms 1:230" locale="ru" {...props()} />);
    expect(rows()).toHaveLength(250);
    expect(screen.queryByText(/bible\.search\.showMore/)).not.toBeInTheDocument();
    view.rerender(<FoundPanel line="ожив" found={found250} atKey="Psalms 1:1" locale="ru" {...props()} />);
    expect(rows()).toHaveLength(250);
  });

  it('opened at a verse far down, draws the hundred around it, with the earlier ones a press away — never all before it', async () => {
    const lord = many(6855);
    const view = render(<FoundPanel line="Господь" found={lord} atKey="Psalms 1:6850" locale="ru" {...props()} />);
    expect(rows()).toHaveLength(55);
    expect(rows()[0]).toBe('Psalms 1:6801');
    expect(lord.piecesOf).toHaveBeenCalledTimes(55);
    expect(screen.getByText(/bible\.found\.showEarlier\{"count":100\}/)).toBeInTheDocument();
    expect(screen.queryByText(/bible\.search\.showMore/)).not.toBeInTheDocument();
    await userEvent.click(screen.getByText(/bible\.found\.showEarlier/));
    expect(rows()).toHaveLength(155);
    expect(rows()[0]).toBe('Psalms 1:6701');

    // A jump back to the start of the book: its own hundred, alone.
    view.rerender(<FoundPanel line="Господь" found={lord} atKey="Psalms 1:3" locale="ru" {...props()} />);
    expect(rows()).toHaveLength(100);
    expect(rows()[0]).toBe('Psalms 1:1');
    expect(screen.queryByText(/bible\.found\.showEarlier/)).not.toBeInTheDocument();
  });

  // Codex review, 30.10, live: opened in Revelation the list showed its first verses, 22:20 far out of sight.
  it('brings the verse arrived at into the list\'s middle when out of sight; reading on or a verse pressed in sight leaves it as scrolled; verses drawn above stay put', async () => {
    // Rows 40 px tall, the list 400 px: geometry jsdom does not lay out.
    const realRect = Element.prototype.getBoundingClientRect;
    const box = (top: number, height: number) => ({ top, bottom: top + height, left: 0, right: 244, width: 244, height, x: 0, y: top, toJSON: () => ({}) }) as DOMRect;
    const items = (list: Element) => Array.from(list.children);
    Element.prototype.getBoundingClientRect = function (this: Element) {
      if (this.tagName === 'OL') return box(0, 400);
      const item = this.closest('li');
      const list = item?.parentElement;
      return list ? box(items(list).indexOf(item as Element) * 40 - list.scrollTop, 40) : realRect.call(this);
    };
    const height = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'clientHeight');
    const scrollHeight = Object.getOwnPropertyDescriptor(Element.prototype, 'scrollHeight');
    Object.defineProperty(HTMLElement.prototype, 'clientHeight', { configurable: true, get() { return this.tagName === 'OL' ? 400 : 0; } });
    Object.defineProperty(Element.prototype, 'scrollHeight', { configurable: true, get() { return this.tagName === 'OL' ? this.children.length * 40 : 0; } });
    try {
      const found300 = many(300);
      const panel = (atKey: string, arrived: { key: string; of: object }) => <FoundPanel line="ожив" found={found300} atKey={atKey} arrived={arrived} locale="ru" {...props()} />;
      const arrival = (key: string) => ({ key, of: {} });
      const first = arrival('Psalms 1:150');
      const view = render(panel('Psalms 1:150', first));
      const list = document.querySelector('[data-found-panel] ol') as HTMLElement;
      // 101–200 drawn under «выше»: 1:150 is the 51st item, 2000 px down — brought to the middle.
      expect(list.scrollTop).toBe(50 * 40 - (400 - 40) / 2);
      const middle = list.scrollTop;
      // Reading on: no arrival, the list stays — also when the person scrolled it away.
      view.rerender(panel('Psalms 1:152', first));
      expect(list.scrollTop).toBe(middle);
      list.scrollTop = 0;
      view.rerender(panel('Psalms 1:153', first));
      expect(list.scrollTop).toBe(0);
      // Arriving at 1:150 again is an arrival of its own: brought back (Codex review r3).
      view.rerender(panel('Psalms 1:150', arrival('Psalms 1:150')));
      expect(list.scrollTop).toBe(middle);
      // A verse pressed in sight: an arrival, already in sight.
      view.rerender(panel('Psalms 1:146', arrival('Psalms 1:146')));
      expect(list.scrollTop).toBe(middle);
      view.rerender(panel('Psalms 1:101', arrival('Psalms 1:101')));
      expect(list.scrollTop).toBe(0);

      // «Показать … выше» at the top: the hundred drawn over them, those in sight stay where they stood.
      await userEvent.click(screen.getByText(/bible\.found\.showEarlier/));
      expect(rows()).toHaveLength(200);
      expect(list.scrollTop).toBe(100 * 40 - 40);
    } finally {
      Element.prototype.getBoundingClientRect = realRect;
      if (height) Object.defineProperty(HTMLElement.prototype, 'clientHeight', height);
      if (scrollHeight) Object.defineProperty(Element.prototype, 'scrollHeight', scrollHeight);
    }
  });

  // The owner, 2026-12-28: «там отсортировалось по порядку. А я бы хотел, чтобы у меня тоже была такая вот сортировка по смыслам».
  describe('in the order of the search window', () => {
    const verse = (bookId: string, chapter: number, at: number) => ({ key: `${bookId} ${chapter}:${at}`, bookId, chapter, verse: at, text: 'оживи меня' });
    const [job, mark, ephesians, peter] = [verse('Job', 2, 4), verse('Mark', 13, 34), verse('Ephesians', 4, 27), verse('1 Peter', 5, 8)];
    const twoOrders: FoundVerses = {
      verses: [job, mark, ephesians, peter], nearest: [ephesians, mark, peter, job],
      groups: [{ from: 'Ephesians 4:27', title: 'Скорее всего, вы искали' }, { from: 'Mark 13:34', title: 'Близкие слова · 3' }],
      piecesOf, windowOrder: [], loading: false,
    };
    /** Headings and verses, as they stand. */
    const list = () => Array.from(document.querySelectorAll('[data-found-row], [data-found-head]')).map((row) => row.getAttribute('data-found-row') ?? row.textContent);
    const Panel = ({ found: shown = twoOrders, at = 'Ephesians 4:27' }: { found?: FoundVerses; at?: string }) => {
      const [by, onOrder] = useState<'meaning' | 'books'>('meaning');
      return <FoundPanel line="не давайте места диаволу" found={shown} order={{ by, isOffered: Boolean(shown.nearest), onOrder }} atKey={at} chosenKey="Ephesians 4:27" locale="ru" {...props()} />;
    };

    it('stands under the same headings; by the books it goes as the Bible does, without them', async () => {
      render(<Panel />);
      expect(list()).toEqual(['Скорее всего, вы искали', 'Ephesians 4:27', 'Близкие слова · 3', 'Mark 13:34', '1 Peter 5:8', 'Job 2:4']);
      expect(screen.getByText(/bible\.found\.position\{"at":1,"count":4\}/)).toBeInTheDocument();
      await userEvent.click(screen.getByRole('button', { name: 'bible.wordPick.orders.books' }));
      expect(list()).toEqual(['Job 2:4', 'Mark 13:34', 'Ephesians 4:27', '1 Peter 5:8']);
      expect(screen.getByText(/bible\.found\.position\{"at":3,"count":4\}/)).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'bible.found.back' })).toBeInTheDocument();
    });

    it('a list with one order offers no choice; what comes with the last books waits while he reads further down', () => {
      const few: FoundVerses = { ...twoOrders, verses: [job, mark], nearest: undefined, groups: undefined };
      const view = render(<Panel found={few} />);
      expect(screen.queryByRole('button', { name: 'bible.wordPick.orders.books' })).not.toBeInTheDocument();
      const scroller = document.querySelector('[data-found-panel] ol') as HTMLElement;
      scroller.scrollTop = 300;
      fireEvent.scroll(scroller);
      view.rerender(<Panel />);
      expect(screen.getByRole('button', { name: 'bible.wordPick.orders.books' })).toBeInTheDocument();
      expect(list()).toEqual(['Job 2:4', 'Mark 13:34']);
      expect(scroller.scrollTop).toBe(300);
      scroller.scrollTop = 0;
      fireEvent.scroll(scroller);
      expect(list()).toHaveLength(6);
    });

    it('the order already chosen, pressed again, leaves the list where it is', async () => {
      render(<Panel />);
      const scroller = document.querySelector('[data-found-panel] ol') as HTMLElement;
      scroller.scrollTop = 300;
      await userEvent.click(screen.getByRole('button', { name: 'bible.wordPick.orders.meaning' }));
      expect(scroller.scrollTop).toBe(300);
    });

    it('reading on among the found verses never carries a long list from one end to the other', () => {
      const { verses } = many(300);
      const long: FoundVerses = { ...twoOrders, verses: [ephesians, ...verses], nearest: [ephesians, ...[...verses].reverse()] };
      const view = render(<Panel found={long} at="Psalms 1:300" />);
      const drawn = rows();
      expect(drawn).toHaveLength(100);
      view.rerender(<Panel found={long} at="Psalms 1:1" />);
      expect(rows()).toEqual(drawn);
    });
  });

  // Codex review, 2026-11-30: unfolded into a column, the list centred on the last place arrived at, not where the person read on to.
  it('a list just shown brings the verse stood at into its middle, not an older arrival', () => {
    const realRect = Element.prototype.getBoundingClientRect;
    const box = (top: number, height: number) => ({ top, bottom: top + height, left: 0, right: 244, width: 244, height, x: 0, y: top, toJSON: () => ({}) }) as DOMRect;
    Element.prototype.getBoundingClientRect = function (this: Element) {
      if (this.tagName === 'OL') return box(0, 400);
      const item = this.closest('li');
      const list = item?.parentElement;
      return list ? box(Array.from(list.children).indexOf(item as Element) * 40 - list.scrollTop, 40) : realRect.call(this);
    };
    const height = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'clientHeight');
    Object.defineProperty(HTMLElement.prototype, 'clientHeight', { configurable: true, get() { return this.tagName === 'OL' ? 400 : 0; } });
    try {
      // Arrived at 1:10, then read on to 1:60: the list shown now stands at 1:60.
      const old = { key: 'Psalms 1:10', of: {} };
      const sheet = (atKey: string) => <FoundPanel line="ожив" found={many(100)} atKey={atKey} arrived={old} locale="ru" look="sheet" {...props()} />;
      const view = render(sheet('Psalms 1:60'));
      const list = document.querySelector('[data-found-panel] ol') as HTMLElement;
      expect(list.scrollTop).toBe(59 * 40 - (400 - 40) / 2);
      // Reading on: the old arrival does not pull the list back to itself (Codex review r2) — nor when the reading later
      // comes back to it by scrolling (r3).
      view.rerender(sheet('Psalms 1:61'));
      expect(list.scrollTop).toBe(59 * 40 - (400 - 40) / 2);
      view.rerender(sheet('Psalms 1:10'));
      expect(list.scrollTop).toBe(59 * 40 - (400 - 40) / 2);
      view.unmount();
      // A column shown while the text still travels to a fresh arrival (Codex review r2): the verse stood at first, the
      // arrival once the reading stands at it.
      const fresh = { key: 'Psalms 1:60', of: {} };
      const column = (atKey: string) => <FoundPanel line="ожив" found={many(100)} atKey={atKey} arrived={fresh} locale="ru" {...props()} />;
      const again = render(column('Psalms 1:30'));
      const columnList = document.querySelector('[data-found-panel] ol') as HTMLElement;
      expect(columnList.scrollTop).toBe(29 * 40 - (400 - 40) / 2);
      again.rerender(column('Psalms 1:60'));
      expect(columnList.scrollTop).toBe(59 * 40 - (400 - 40) / 2);
    } finally {
      Element.prototype.getBoundingClientRect = realRect;
      if (height) Object.defineProperty(HTMLElement.prototype, 'clientHeight', height);
    }
  });

  // BUG-20261219-found-column-jumps (the owner's iPad): the list jumped from under the finger.
  describe('a verse pressed in the list', () => {
    const realRect = Element.prototype.getBoundingClientRect;
    const height = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'clientHeight');
    const arrival = (key: string) => ({ key, of: {} });
    const listed = () => document.querySelector('[data-found-panel] ol') as HTMLElement;
    const standsAt = (key: string) => document.querySelector(`[data-found-row="${key}"]`)?.getBoundingClientRect().top;
    const column = (verses: FoundVerses, atKey: string | null, arrived: { key: string; of: object } | null) =>
      <FoundPanel line="ожив" found={verses} atKey={atKey} arrived={arrived} locale="ru" keepAs="rst:false:ожив" {...props()} />;

    beforeEach(() => {
      showFound({ bible: 'rst', line: 'ожив', asWords: false });
      closeFound();
      showFound({ bible: 'rst', line: 'ожив', asWords: false });
      const box = (top: number, size: number) => ({ top, bottom: top + size, left: 0, right: 244, width: 244, height: size, x: 0, y: top, toJSON: () => ({}) }) as DOMRect;
      Element.prototype.getBoundingClientRect = function (this: Element) {
        if (this.tagName === 'OL') return box(0, 400);
        const item = this.closest('li');
        const list = item?.parentElement;
        return list ? box(Array.from(list.children).indexOf(item as Element) * 40 - list.scrollTop, 40) : realRect.call(this);
      };
      Object.defineProperty(HTMLElement.prototype, 'clientHeight', { configurable: true, get() { return this.tagName === 'OL' ? 400 : 0; } });
    });
    afterEach(() => {
      Element.prototype.getBoundingClientRect = realRect;
      if (height) Object.defineProperty(HTMLElement.prototype, 'clientHeight', height);
    });

    it('is in sight though the list\'s edge cuts it: the list stays; the same verse come to another way is brought into the middle', async () => {
      const verses = many(90);
      const view = render(column(verses, 'Psalms 1:3', arrival('Psalms 1:3')));
      listed().scrollTop = 20 * 40 + 25;
      fireEvent.scroll(listed());
      expect(standsAt('Psalms 1:21')).toBe(-25);
      await userEvent.click(document.querySelector<HTMLElement>('[data-found-row="Psalms 1:21"]') as HTMLElement);
      view.rerender(column(verses, 'Psalms 1:21', arrival('Psalms 1:21')));
      expect(standsAt('Psalms 1:21')).toBe(-25);
      // The way back to it: not pressed here, half hidden — brought.
      view.rerender(column(verses, 'Psalms 1:21', arrival('Psalms 1:21')));
      expect(standsAt('Psalms 1:21')).toBe(180);
    });

    it('in another book finds the list made anew as it was left: the verses drawn, the place, the cut row', async () => {
      const verses = many(450);
      const old = render(column(verses, 'Psalms 1:230', arrival('Psalms 1:230')));
      await userEvent.click(screen.getByText(/bible\.search\.showMore/));
      expect(rows()).toHaveLength(200);
      listed().scrollTop = 130 * 40 + 11;
      fireEvent.scroll(listed());
      const pressed = 'Psalms 1:330';
      const stood = standsAt(pressed);
      expect(stood).toBe(-11);
      await userEvent.click(document.querySelector<HTMLElement>(`[data-found-row="${pressed}"]`) as HTMLElement);

      // The new reader draws its list before the old one goes, its place not open yet.
      const next = render(column(verses, null, null), { container: document.body.appendChild(document.createElement('div')) });
      old.unmount();
      expect(rows()).toHaveLength(200);
      expect(standsAt(pressed)).toBe(stood);
      next.rerender(column(verses, pressed, arrival(pressed)));
      expect(standsAt(pressed)).toBe(stood);
    });

    // Seen in the running app, not in jsdom: drawn before the reader's panes take the screen's height, the list is as tall as
    // its verses and the browser puts any place back to 0.
    it('takes its place once it has a height to scroll in, and keeps no other place meanwhile', () => {
      const verses = many(90);
      const old = render(column(verses, 'Psalms 1:3', arrival('Psalms 1:3')));
      listed().scrollTop = 700;
      fireEvent.scroll(listed());
      old.unmount();

      const reports: Array<() => void> = [];
      const RealObserver = globalThis.ResizeObserver;
      globalThis.ResizeObserver = class {
        constructor(report: () => void) { reports.push(report); }
        observe() {}
        unobserve() {}
        disconnect() {}
      } as unknown as typeof ResizeObserver;
      const real = Object.getOwnPropertyDescriptor(Element.prototype, 'scrollTop') as PropertyDescriptor;
      let bounded = false;
      Object.defineProperty(Element.prototype, 'scrollTop', { ...real, set(this: Element, top: number) { real.set?.call(this, this.tagName === 'OL' && !bounded ? 0 : top); } });
      try {
        const next = render(column(verses, null, null));
        expect(listed().scrollTop).toBe(0);
        expect(foundListPlace('rst:false:ожив')).toMatchObject({ top: 700 });
        bounded = true;
        act(() => reports.forEach((report) => report()));
        expect(listed().scrollTop).toBe(700);
        next.rerender(column(verses, 'Psalms 1:20', arrival('Psalms 1:20')));
        expect(listed().scrollTop).toBe(700);
        next.unmount();

        // Codex review: shown again beside a verse already stood at (a fold opened), the place kept came last and hid it.
        bounded = false;
        reports.length = 0;
        render(column(verses, 'Psalms 1:71', arrival('Psalms 1:71')));
        bounded = true;
        act(() => reports.forEach((report) => report()));
        expect(standsAt('Psalms 1:71')).toBe(180);
      } finally {
        Object.defineProperty(Element.prototype, 'scrollTop', real);
        globalThis.ResizeObserver = RealObserver;
      }
    });

    it('a place out of the list\'s sight in another book — the way back — is still brought into the middle', () => {
      const verses = many(90);
      const old = render(column(verses, 'Psalms 1:3', arrival('Psalms 1:3')));
      listed().scrollTop = 400;
      fireEvent.scroll(listed());
      old.unmount();
      const next = render(column(verses, null, null));
      expect(listed().scrollTop).toBe(400);
      next.rerender(column(verses, 'Psalms 1:71', arrival('Psalms 1:71')));
      expect(standsAt('Psalms 1:71')).toBe(180);
    });

    it('the place is the search\'s: another search, and one closed and shown again, start afresh', () => {
      keepFoundList({ of: 'rst:false:ожив', range: { from: 100, to: 200 }, top: 900, pressed: null });
      expect(foundListPlace('rst:false:ожив')).toMatchObject({ top: 900 });
      expect(foundListPlace('rst:true:ожив')).toBeNull();
      expect(foundListPlace(undefined)).toBeNull();
      act(() => closeFound());
      expect(foundListPlace('rst:false:ожив')).toBeNull();
    });
  });

  it('draws again only the rows whose «here» changed as the reading moves', () => {
    const counted: FoundVerses = { ...found, piecesOf: jest.fn(piecesOf) };
    const onGo = jest.fn();
    const view = render(<FoundPanel line="ожив" found={counted} atKey="Psalms 118:25" locale="ru" onGo={onGo} onBack={jest.fn()} onClose={jest.fn()} />);
    expect(counted.piecesOf).toHaveBeenCalledTimes(2);
    view.rerender(<FoundPanel line="ожив" found={counted} atKey="Psalms 118:50" locale="ru" onGo={onGo} onBack={jest.fn()} onClose={jest.fn()} />);
    expect(counted.piecesOf).toHaveBeenCalledTimes(4);
    view.rerender(<FoundPanel line="ожив" found={counted} atKey="Psalms 118:50" locale="ru" onGo={onGo} onBack={jest.fn()} onClose={jest.fn()} />);
    expect(counted.piecesOf).toHaveBeenCalledTimes(4);
  });
});
