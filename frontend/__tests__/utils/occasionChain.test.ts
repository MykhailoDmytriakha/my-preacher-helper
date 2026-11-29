import { chainLabelParts, readTypedChain, readTypedPlace } from '@/utils/occasionChain';

/**
 * A chain of places in the word for the occasion: typed as the places separated by semicolons, in the
 * order they are read; a place without its book belongs to the book before it; a part that names no
 * place is said, not dropped. The owner's pair for a funeral is Евр 9:27 and 1 Кор 15:53.
 */
describe('a chain of places typed by the pastor', () => {
  it('reads a pair across two books, in the order typed', () => {
    const { places, unread } = readTypedChain('Евр 9:27; 1 Кор 15:53', 'rst', 'ru');
    expect(unread).toEqual([]);
    expect(places).toEqual([
      { bible: 'rst', book: 'Hebrews', chapter: 9, fromVerse: 27 },
      { bible: 'rst', book: '1 Corinthians', chapter: 15, fromVerse: 53 },
    ]);
  });

  it('reads one place as a chain of one, as the field read it before', () => {
    expect(readTypedChain('Пс 22:4', 'rst', 'ru')).toEqual({ places: [{ bible: 'rst', book: 'Psalms', chapter: 22, fromVerse: 4 }], unread: [] });
    expect(readTypedPlace('Мф 5-7', 'rst', 'ru')).toEqual({ bible: 'rst', book: 'Matthew', chapter: 5, toChapter: 7 });
  });

  it('gives a place written without its book the book before it — «Ин 3:16; 5:24», «1 Кор 15:53; 15:55»', () => {
    expect(readTypedChain('Ин 3:16; 5:24', 'rst', 'ru').places.map((place) => [place.book, place.chapter, place.fromVerse]))
      .toEqual([['John', 3, 16], ['John', 5, 24]]);
    expect(readTypedChain('1 Кор 15:53; 15:55', 'rst', 'ru').places.map((place) => [place.book, place.chapter, place.fromVerse]))
      .toEqual([['1 Corinthians', 15, 53], ['1 Corinthians', 15, 55]]);
  });

  it('reads numbers alone after a semicolon as a chapter of the book before — «Ин 3:16; 4», «Ин 3:16; 4-5», as links elsewhere read them', () => {
    expect(readTypedChain('Ин 3:16; 4', 'rst', 'ru')).toEqual({
      places: [{ bible: 'rst', book: 'John', chapter: 3, fromVerse: 16 }, { bible: 'rst', book: 'John', chapter: 4 }],
      unread: [],
    });
    expect(readTypedChain('Ин 3:16; 4-5', 'rst', 'ru').places[1]).toEqual({ bible: 'rst', book: 'John', chapter: 4, toChapter: 5 });
    // Spaces around the dash are chapters still, never chapter 4 verse 5; a book written «Ин 3 16» is «Ин», not «Ин 3».
    expect(readTypedChain('Ин 3:16; 4 - 5', 'rst', 'ru').places[1]).toEqual({ bible: 'rst', book: 'John', chapter: 4, toChapter: 5 });
    expect(readTypedChain('1 Ин 3:16; 4 - 5', 'rst', 'ru').places[1]).toEqual({ bible: 'rst', book: '1 John', chapter: 4, toChapter: 5 });
    expect(readTypedChain('Ин 3 16; 4', 'rst', 'ru').places[1]).toEqual({ bible: 'rst', book: 'John', chapter: 4 });
    // A book named again starts its own list: «1 Кор» is not a chapter of John.
    expect(readTypedChain('Ин 3:16; 1 Кор 15:53', 'rst', 'ru').places[1]).toEqual({ bible: 'rst', book: '1 Corinthians', chapter: 15, fromVerse: 53 });
  });

  it('reads a run of whole chapters as typed in the field — numbered book, spaces round the dash, a full stop — and refuses one backwards', () => {
    // Codex acceptance, 2026-11-28: the shared parser read these as chapter 4, verse 5; it reads free text and stays as
    // it is — the field where a place is typed alone reads them here.
    expect(readTypedPlace('1 Ин 4-5', 'rst', 'ru')).toEqual({ bible: 'rst', book: '1 John', chapter: 4, toChapter: 5 });
    expect(readTypedPlace('Ин 4 - 5', 'rst', 'ru')).toEqual({ bible: 'rst', book: 'John', chapter: 4, toChapter: 5 });
    expect(readTypedPlace('John 4 – 5.', 'kjv', 'en')).toEqual({ bible: 'kjv', book: 'John', chapter: 4, toChapter: 5 });
    expect(readTypedPlace('Ин 5 - 4', 'rst', 'ru')).toBeNull();
    // Verses stay verses; words that are not a book whole are no place.
    expect(readTypedPlace('Ин 3:16 - 18', 'rst', 'ru')).toEqual({ bible: 'rst', book: 'John', chapter: 3, fromVerse: 16, toVerse: 18 });
    expect(readTypedPlace('Mark appointment 4 - 5', 'kjv', 'en')).toBeNull();
    expect(readTypedChain('John 4 − 5; 6:1', 'kjv', 'en').places.map((place) => [place.book, place.chapter, place.fromVerse, place.toChapter]))
      .toEqual([['John', 4, undefined, 5], ['John', 6, 1, undefined]]);
    // The abbreviation's full stop, any dash, both ends the same — and a full stop after a run without its book.
    expect(readTypedPlace('Ин. 4 - 5', 'rst', 'ru')).toEqual({ bible: 'rst', book: 'John', chapter: 4, toChapter: 5 });
    expect(readTypedPlace('Ин 4-4', 'rst', 'ru')).toEqual({ bible: 'rst', book: 'John', chapter: 4 });
    expect(readTypedPlace('John 5‒4', 'kjv', 'en')).toBeNull();
    // An abbreviation's full stop with no space; a run the Bible lacks is no place, never a verse of the first chapter.
    expect(readTypedPlace('Ин.4 - 5', 'rst', 'ru')).toEqual({ bible: 'rst', book: 'John', chapter: 4, toChapter: 5 });
    expect(readTypedPlace('Ин.5 - 4', 'rst', 'ru')).toBeNull();
    expect(readTypedPlace('John 4‐5', 'kjv', 'en')).toEqual({ bible: 'kjv', book: 'John', chapter: 4, toChapter: 5 });
    expect(readTypedChain('John 3:16; 4 - 22.', 'kjv', 'en').unread).toEqual(['4 - 22.']);
    // Closing signs never let a run slip to the shared parser as a verse; a run of numbers alone belongs to the book
    // before, and with none before it is no place («2 - 3» is never 2 Samuel 3).
    expect(readTypedChain('John 3:16; John 4 - 22,', 'kjv', 'en').unread).toEqual(['John 4 - 22,']);
    expect(readTypedPlace('Ин 4 - 5,', 'rst', 'ru')).toEqual({ bible: 'rst', book: 'John', chapter: 4, toChapter: 5 });
    expect(readTypedChain('Ин 3:16; 2 - 3', 'rst', 'ru').places[1]).toEqual({ bible: 'rst', book: 'John', chapter: 2, toChapter: 3 });
    expect(readTypedChain('2 - 3', 'rst', 'ru')).toEqual({ places: [], unread: ['2 - 3'] });
    // Every dash in a run of verses too.
    expect(readTypedChain('John 3:16; 4:1‐3', 'kjv', 'en').places[1]).toEqual({ bible: 'kjv', book: 'John', chapter: 4, fromVerse: 1, toVerse: 3 });
    expect(readTypedChain('John 3:16; 4 – 5.', 'kjv', 'en')).toEqual({
      places: [{ bible: 'kjv', book: 'John', chapter: 3, fromVerse: 16 }, { bible: 'kjv', book: 'John', chapter: 4, toChapter: 5 }],
      unread: [],
    });
  });

  it('keeps ten places and more, in their order', () => {
    const typed = 'Евр 9:27; 1 Кор 15:53; Ин 11:25-26; 1 Фес 4:13-14; 2 Кор 5:1; Флп 1:21; Пс 22:4; Ин 14:2-3; 1 Кор 15:55; Откр 21:4; Рим 6:23';
    const { places, unread } = readTypedChain(typed, 'rst', 'ru');
    expect(unread).toEqual([]);
    expect(places).toHaveLength(11);
    expect(places.map((place) => place.book)).toEqual(['Hebrews', '1 Corinthians', 'John', '1 Thessalonians', '2 Corinthians', 'Philippians', 'Psalms', 'John', '1 Corinthians', 'Revelation', 'Romans']);
  });

  it('says every part that names no place, keeps the rest, and ignores empty parts and lines', () => {
    const { places, unread } = readTypedChain('Евр 9:27;; Рим 99:1;\nпохороны; 1 Кор 15:53', 'rst', 'ru');
    expect(places.map((place) => place.book)).toEqual(['Hebrews', '1 Corinthians']);
    expect(unread).toEqual(['Рим 99:1', 'похороны']);
    expect(readTypedChain('  ;  ', 'rst', 'ru')).toEqual({ places: [], unread: [] });
  });

  it('labels a chain by every name up to three, then by its first two and how many more', () => {
    expect(chainLabelParts(['Евр.9:27'])).toEqual({ shown: 'Евр.9:27', more: 0 });
    expect(chainLabelParts(['Евр.9:27', '1Кор.15:53', 'Ин.11:25-26'])).toEqual({ shown: 'Евр.9:27; 1Кор.15:53; Ин.11:25-26', more: 0 });
    expect(chainLabelParts(['Евр.9:27', '1Кор.15:53', 'Ин.11:25-26', 'Откр.21:4'])).toEqual({ shown: 'Евр.9:27; 1Кор.15:53', more: 2 });
    expect(chainLabelParts(Array.from({ length: 10 }, (_, i) => `P${i}`))).toEqual({ shown: 'P0; P1', more: 8 });
  });
});
