import { readTypedChain, searchableWords, withChosenPlace } from '@/utils/occasionChain';
import { formatScriptureReference } from '@/utils/scriptureReference';

import type { AppLocale } from '@/utils/appLocale';
import type { BibleId } from '@/utils/bibles';

/*
 * One field for a place or its words (the owner's pick, 2026-11-29). A place chosen in the Bible is written into the
 * field as the app names it, and the field must read that writing back as the very same place — in every interface
 * language and its Bible, for a verse, a run of verses, a book with a number and the Psalms' own numbering.
 */
const cases: [AppLocale, BibleId, { book: string; chapter: number; fromVerse: number; toVerse?: number }][] = [
  ['ru', 'rst', { book: 'Mark', chapter: 10, fromVerse: 9 }],
  ['ru', 'rst', { book: '1 Corinthians', chapter: 7, fromVerse: 10, toVerse: 11 }],
  ['ru', 'rst', { book: 'Psalms', chapter: 22, fromVerse: 4 }],
  ['ru', 'rst', { book: 'Song of Solomon', chapter: 8, fromVerse: 6, toVerse: 7 }],
  ['uk', 'ubio', { book: 'John', chapter: 3, fromVerse: 16 }],
  ['uk', 'ubio', { book: '2 Timothy', chapter: 4, fromVerse: 7, toVerse: 8 }],
  ['en', 'kjv', { book: 'Psalms', chapter: 23, fromVerse: 4 }],
  ['en', 'kjv', { book: '1 John', chapter: 1, fromVerse: 9 }],
];

describe('a place chosen in the Bible, written into the field', () => {
  it.each(cases)('reads back as the same place (%s, %s)', (locale, bible, place) => {
    const written = formatScriptureReference({ bible, ...place }, { locale, style: 'short', bible });
    const read = readTypedChain(written, bible, locale);
    expect(read.unread).toEqual([]);
    expect(read.places).toEqual([expect.objectContaining({ bible, ...place })]);
  });

  it('joins the places already written as a chain, in the order chosen', () => {
    const next = withChosenPlace('Мф 19:6', 'Мк.10:9', null, 'rst', 'ru');
    expect(next).toBe('Мф 19:6; Мк.10:9');
    expect(readTypedChain(next, 'rst', 'ru').places.map((place) => place.book)).toEqual(['Matthew', 'Mark']);
    expect(withChosenPlace('Мф 19:6; ', 'Мк.10:9', null, 'rst', 'ru')).toBe('Мф 19:6; Мк.10:9');
    expect(withChosenPlace('', 'Мк.10:9', null, 'rst', 'ru')).toBe('Мк.10:9');
  });

  it('puts the place found by words in the words\' stead, the places before them kept', () => {
    expect(withChosenPlace('что Бог сочетал', 'Мк.10:9', 'что Бог сочетал', 'rst', 'ru')).toBe('Мк.10:9');
    expect(withChosenPlace('Мф 19:6; что Бог сочетал', 'Мк.10:9', 'что Бог сочетал', 'rst', 'ru')).toBe('Мф 19:6; Мк.10:9');
  });

  // Codex review, 2026-11-29: «Ин 3:16; что Бог сочетал; 5:24» read 5:24 as John's; once Мк 10:9 took the words' place,
  // it was read as Mark's — a real place, so nothing warned. A place after the words keeps the book it leaned on.
  it('keeps the book a place after the words leaned on, never lending it the chosen place\'s book', () => {
    const before = readTypedChain('Ин 3:16; что Бог сочетал; 5:24', 'rst', 'ru').places.map((place) => [place.book, place.chapter, place.fromVerse]);
    expect(before).toEqual([['John', 3, 16], ['John', 5, 24]]);
    const next = withChosenPlace('Ин 3:16; что Бог сочетал; 5:24; 6:35', 'Мк.10:9', 'что Бог сочетал', 'rst', 'ru');
    expect(readTypedChain(next, 'rst', 'ru').places.map((place) => [place.book, place.chapter, place.fromVerse]))
      .toEqual([['John', 3, 16], ['Mark', 10, 9], ['John', 5, 24], ['John', 6, 35]]);
  });

  // A whole chapter chosen in the Bible is kept whole, never as its first verse (Codex review, 2026-11-29).
  it('writes a whole chapter as a chapter, which the field reads back whole', () => {
    const written = formatScriptureReference({ bible: 'rst', book: 'Psalms', chapter: 22 }, { locale: 'ru', style: 'short', bible: 'rst' });
    const read = readTypedChain(written, 'rst', 'ru');
    expect(read.unread).toEqual([]);
    expect(read.places).toEqual([expect.objectContaining({ book: 'Psalms', chapter: 22 })]);
    expect(read.places[0].fromVerse).toBeUndefined();
  });
});

describe('words to look for', () => {
  it('are a part with letters and no numbers; a mistyped place is not words', () => {
    expect(searchableWords('что Бог сочетал')).toBe('что Бог сочетал');
    expect(searchableWords('Мк 10:99')).toBeNull();
    expect(searchableWords('ab')).toBeNull();
    expect(searchableWords(undefined)).toBeNull();
  });
});
