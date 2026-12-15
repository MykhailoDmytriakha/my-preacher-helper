import { fireEvent, render, screen, within } from '@testing-library/react';
import { readFileSync } from 'fs';
import path from 'path';
import { createRef } from 'react';

import { BookNavigator } from '@/components/bible/BiblePicker';

import { fetchBookText, type BookText } from '@/utils/bibleText';
import type React from 'react';

/*
 * A VERSE IS CHOSEN BY ITS WORDS, THEN HANDED OVER BY THE DOOR'S BUTTON (the owner, 2026-12-14: Proverbs 21:14 pressed for
 * 21:13 went into the sermon at once). In a window choosing a verse, a chapter is read as text; a press only chooses a
 * verse, a neighbour pressed takes the choice over, and the place leaves the window only by the button under the text.
 * The line above opens the same chapter: a verse found or typed arrives chosen, a whole chapter arrives to be read.
 */
const searchProps: Array<Record<string, unknown>> = [];
jest.mock('@/components/bible/search/BibleSearch', () => ({
  BibleSearch: (props: { children: React.ReactNode; onOpen: (target: object, fromSearch?: object, fromLine?: object) => void; startSearch: unknown }) => {
    searchProps.push(props);
    return (
      <div>
        <p data-testid="line-start">{JSON.stringify(props.startSearch)}</p>
        <button type="button" onClick={() => props.onOpen({ bookId: 'Proverbs', chapter: 21, verse: 14, toVerse: 14 }, { line: 'Прит дар', asWords: false }, { line: 'Прит дар', asWords: false })}>found 21:14</button>
        <button type="button" onClick={() => props.onOpen({ bookId: 'Proverbs', chapter: 21, verse: 13, toVerse: 14 }, undefined, { line: 'Прит 21:13-14', asWords: false })}>typed 21:13-14</button>
        <button type="button" onClick={() => props.onOpen({ bookId: 'Proverbs', chapter: 21, verse: 1 }, undefined, { line: 'Притчи 21', asWords: false })}>typed Proverbs 21</button>
        <button type="button" onClick={() => props.onOpen({ bookId: 'Proverbs', chapter: 21, verse: 30, toVerse: 2, endChapter: 22 })}>typed 21:30-22:2</button>
        {props.children}
      </div>
    );
  },
}));
jest.mock('@/components/bible/search/useFoundVerses', () => ({
  useFoundVerses: (found: unknown) => (found
    ? { verses: [{ key: 'Proverbs 21:14', bookId: 'Proverbs', chapter: 21, verse: 14, text: '' }], piecesOf: (text: string) => [{ text, lit: false }], windowOrder: [], loading: false }
    : null),
}));
jest.mock('@/utils/bibleText', () => ({ ...jest.requireActual('@/utils/bibleText'), fetchBookText: jest.fn(() => new Promise(() => undefined)) }));

const proverbs: BookText = JSON.parse(readFileSync(path.join(process.cwd(), 'public/bible-text/rst/v1/proverbs.json'), 'utf8'));

function open(props: Partial<React.ComponentProps<typeof BookNavigator>> = {}) {
  const anchorRef = createRef<HTMLButtonElement>();
  const onOpen = jest.fn();
  const view = render(
    <>
      <button ref={anchorRef} type="button">anchor</button>
      <BookNavigator start="chapters" bookId="Proverbs" bible="rst" currentChapter={1} currentVerse={1} text={proverbs} locale="ru" wide anchorRef={anchorRef} onClose={jest.fn()} onOpen={onOpen} choosing="verse" actionLabel="Insert" label="window" {...props} />
    </>,
  );
  const verse = (number: number) => view.container.ownerDocument.querySelector(`[data-chapter-verse="${number}"]`) as HTMLElement;
  const chosen = () => [...view.container.ownerDocument.querySelectorAll('[data-chapter-verse][aria-pressed="true"]')].map((row) => Number((row as HTMLElement).dataset.chapterVerse));
  return { onOpen, verse, chosen };
}

const pressChapter = (number: number) => fireEvent.click(screen.getAllByRole('button', { name: 'bible.chapter' })[number - 1]);

beforeEach(() => {
  searchProps.length = 0;
  jest.mocked(fetchBookText).mockImplementation(() => new Promise(() => undefined));
});

describe('a verse chosen in its chapter, handed over by the button', () => {
  it('reads a chapter as text, moves the choice to the verse pressed, and hands nothing until the button', () => {
    const { onOpen, verse, chosen } = open();
    pressChapter(21);
    expect(verse(13)).toHaveTextContent('Кто затыкает ухо свое от вопля бедного');
    fireEvent.click(verse(14));
    expect(chosen()).toEqual([14]);
    fireEvent.click(verse(13));
    expect(chosen()).toEqual([13]);
    expect(onOpen).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Insert' }));
    expect(onOpen).toHaveBeenCalledWith('Proverbs', { chapter: 21, verse: 13, toVerse: 13 });
  });

  it('widens and narrows the run from the bar, and hands the run', () => {
    const { onOpen, verse, chosen } = open();
    pressChapter(21);
    fireEvent.click(verse(13));
    fireEvent.click(screen.getByRole('button', { name: 'bible.choose.addVerseLabel' }));
    expect(chosen()).toEqual([13, 14]);
    fireEvent.click(screen.getByRole('button', { name: 'bible.choose.addVerseLabel' }));
    fireEvent.click(screen.getByRole('button', { name: 'bible.choose.dropVerseLabel' }));
    expect(chosen()).toEqual([13, 14]);
    fireEvent.click(screen.getByRole('button', { name: 'Insert' }));
    expect(onOpen).toHaveBeenCalledWith('Proverbs', { chapter: 21, verse: 13, toVerse: 14 });
  });

  it('chooses a verse by its number in the numbers view, then shows it in the text', () => {
    const { onOpen, chosen } = open();
    pressChapter(21);
    fireEvent.click(screen.getByRole('button', { name: 'bible.choose.numbers' }));
    fireEvent.click(screen.getAllByRole('button', { name: 'bible.verseNumber' })[12]);
    expect(chosen()).toEqual([13]);
    expect(onOpen).not.toHaveBeenCalled();
  });

  it('hands a whole chapter as a chapter, as a found chapter was handed before', () => {
    const { onOpen } = open();
    pressChapter(21);
    fireEvent.click(screen.getByRole('button', { name: 'bible.choose.wholeChapter' }));
    fireEvent.click(screen.getByRole('button', { name: 'Insert' }));
    expect(onOpen).toHaveBeenCalledWith('Proverbs', { chapter: 21, verse: 1 });
  });

  it('moves to the next chapter with nothing chosen there', () => {
    const { verse, chosen } = open();
    pressChapter(21);
    fireEvent.click(verse(13));
    fireEvent.click(screen.getAllByRole('button', { name: 'bible.chapter' }).at(-1)!);
    expect(verse(1)).toHaveTextContent('Доброе имя лучше большого богатства');
    expect(chosen()).toEqual([]);
  });
});

describe('the line opens the chapter to read', () => {
  it('opens a verse found by a search in its chapter, chosen, its number ringed; «К поиску» writes the search back', () => {
    const { onOpen, verse, chosen } = open({ start: 'books' });
    fireEvent.click(screen.getByRole('button', { name: 'found 21:14' }));
    expect(onOpen).not.toHaveBeenCalled();
    expect(chosen()).toEqual([14]);
    expect(within(verse(14)).getByText('14').className).toContain('ring-amber');
    expect(searchProps.at(-1)).toMatchObject({ actionLabel: 'Insert', readLabels: { verse: 'bible.choose.openInChapter', chapter: 'bible.choose.readChapter' } });
    fireEvent.click(screen.getByRole('button', { name: 'bible.found.back' }));
    expect(screen.getByTestId('line-start')).toHaveTextContent('{"line":"Прит дар","asWords":false}');
  });

  it('opens a typed whole chapter with nothing chosen; «К поиску» writes the line back', () => {
    const { onOpen, verse, chosen } = open({ start: 'books' });
    fireEvent.click(screen.getByRole('button', { name: 'typed Proverbs 21' }));
    expect(verse(1)).toBeTruthy();
    expect(chosen()).toEqual([]);
    expect(onOpen).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'bible.found.back' }));
    expect(screen.getByTestId('line-start')).toHaveTextContent('{"line":"Притчи 21","asWords":false}');
  });

  it('reads a place typed without its book in the book open in the window, not the door\'s opening book', () => {
    open({ start: 'books', bookId: 'Genesis', text: null });
    expect(searchProps.at(-1)).toMatchObject({ hereBook: 'Genesis' });
    fireEvent.click(screen.getByRole('button', { name: 'typed Proverbs 21' }));
    expect(searchProps.at(-1)).toMatchObject({ hereBook: 'Proverbs' });
    // «К поиску» writes the line back with no chapter open: it is still read in that book.
    fireEvent.click(screen.getByRole('button', { name: 'bible.found.back' }));
    expect(searchProps.at(-1)).toMatchObject({ hereBook: 'Proverbs', startSearch: { line: 'Притчи 21', asWords: false } });
  });

  it('gives the focus to the verse it opens on when the line that opened it has left the window', () => {
    const { verse } = open({ start: 'books' });
    const opener = screen.getByRole('button', { name: 'found 21:14' });
    opener.focus();
    fireEvent.click(opener);
    expect(document.activeElement).toBe(verse(14));
  });

  it('goes back to the chapters from a chapter pressed among them', () => {
    open();
    pressChapter(21);
    fireEvent.click(screen.getByRole('button', { name: 'bible.chaptersBack' }));
    expect(screen.getAllByRole('button', { name: 'bible.chapter' })).toHaveLength(31);
  });

  it('hands a run over two chapters at once: there is no one chapter to read it in', () => {
    const { onOpen } = open({ start: 'books' });
    fireEvent.click(screen.getByRole('button', { name: 'typed 21:30-22:2' }));
    expect(onOpen).toHaveBeenCalledWith('Proverbs', { chapter: 21, verse: 30, toVerse: 2, endChapter: 22 }, undefined);
  });
});

describe('«Сменить место»: the window opens on the place put in before', () => {
  it('opens that chapter with the place chosen, and hands a neighbour chosen there', () => {
    const { onOpen, verse, chosen } = open({ start: 'books', startPlace: { bookId: 'Proverbs', place: { chapter: 21, verse: 13, toVerse: 14 } } });
    expect(chosen()).toEqual([13, 14]);
    fireEvent.click(verse(12));
    fireEvent.click(screen.getByRole('button', { name: 'Insert' }));
    expect(onOpen).toHaveBeenCalledWith('Proverbs', { chapter: 21, verse: 12, toVerse: 12 });
  });

  it('opens a whole chapter put in before as the chapter chosen whole', () => {
    const { chosen } = open({ start: 'books', startPlace: { bookId: 'Proverbs', place: { chapter: 21, verse: 1 } } });
    expect(chosen()).toHaveLength(31);
  });
});

describe('a place typed in the line', () => {
  it('arrives chosen in its chapter, and «К поиску» writes the line back', () => {
    const { onOpen, chosen } = open({ start: 'books' });
    fireEvent.click(screen.getByRole('button', { name: 'typed 21:13-14' }));
    expect(chosen()).toEqual([13, 14]);
    expect(onOpen).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'bible.found.back' }));
    expect(screen.getByTestId('line-start')).toHaveTextContent('{"line":"Прит 21:13-14","asWords":false}');
  });
});

describe('a door that takes one verse (a comment moved keeps its own length)', () => {
  it('chooses one verse: a typed run arrives as its first verse, and no run or whole chapter is offered', () => {
    const { onOpen, chosen } = open({ start: 'books', chooseOne: true });
    fireEvent.click(screen.getByRole('button', { name: 'typed 21:13-14' }));
    expect(chosen()).toEqual([13]);
    expect(screen.queryByRole('button', { name: 'bible.choose.addVerseLabel' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'bible.choose.wholeChapter' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Insert' }));
    expect(onOpen).toHaveBeenCalledWith('Proverbs', { chapter: 21, verse: 13, toVerse: 13 });
  });
});

describe('a chapter whose text did not come', () => {
  it('says so, and still chooses the chapter whole by its numbers', async () => {
    jest.mocked(fetchBookText).mockImplementation(() => Promise.reject(new Error('offline')));
    const { onOpen } = open({ text: null, bookId: 'Genesis' });
    pressChapter(2);
    expect(await screen.findByText('bible.choose.textRefused')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'bible.choose.wholeChapter' }));
    fireEvent.click(screen.getByRole('button', { name: 'Insert' }));
    expect(onOpen).toHaveBeenCalledWith('Genesis', { chapter: 2, verse: 1 });
  });

  it('still chooses by number: the numbers are the Bible\'s, not the text\'s', () => {
    const { onOpen } = open({ text: null, bookId: 'Genesis' });
    pressChapter(1);
    fireEvent.click(screen.getByRole('button', { name: 'bible.choose.numbers' }));
    expect(screen.getAllByRole('button', { name: 'bible.verseNumber' })).toHaveLength(31);
    fireEvent.click(screen.getAllByRole('button', { name: 'bible.verseNumber' })[30]);
    fireEvent.click(screen.getByRole('button', { name: 'Insert' }));
    expect(onOpen).toHaveBeenCalledWith('Genesis', { chapter: 1, verse: 31, toVerse: 31 });
  });
});

describe('a window choosing a chapter', () => {
  it('still hands the chapter pressed at once, with the door\'s own word in the line', () => {
    const { onOpen } = open({ choosing: 'chapter' });
    pressChapter(21);
    expect(onOpen).toHaveBeenCalledWith('Proverbs', { chapter: 21, verse: 1 });
    expect(searchProps.at(-1)).toMatchObject({ actionLabel: 'Insert', readLabels: undefined });
  });
});
