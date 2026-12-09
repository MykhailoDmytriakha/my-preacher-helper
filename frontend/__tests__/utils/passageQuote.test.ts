import { verseReferences } from '@/utils/bibleLink';
import { getLocalizedAbbrev } from '@/utils/bibleBooks';
import { BIBLES } from '@/utils/bibles';
import { namesVerses, passageLine, placeAsWritten, quotePassage, quoteWrittenPlace } from '@/utils/passageQuote';

import type { BookText } from '@/utils/bibleText';

const ACTS_19 = Array.from({ length: 41 }, (_, index) => `стих ${index + 1}.`);
ACTS_19[20] = '¶Когда же это совершилось, Павел положил в духе, пройдя Македонию и Ахаию, идти в Иерусалим, сказав: побывав там, я должен видеть и Рим.';
const JONAH_1 = Array.from({ length: 17 }, (_, index) => `стих ${index + 1}.`);
JONAH_1[1] = 'встань, иди в Ниневию, город великий, и проповедуй в нем, ибо злодеяния его дошли до Меня.';
JONAH_1[2] = 'И встал Иона, чтобы бежать в Фарсис от лица Господня…';
JONAH_1[3] = 'Но Господь воздвиг на море крепкий ветер…';

const BOOKS: Record<string, string[][]> = {
  Acts: Array.from({ length: 28 }, (_, index) => (index === 18 ? ACTS_19 : ['стих.'])),
  Jonah: [JONAH_1],
};
const fetchText = jest.fn(async (book: string): Promise<BookText> => {
  if (!BOOKS[book]) throw new Error('not cached');
  return { id: book, chapters: BOOKS[book] } as unknown as BookText;
});
const names = (book: string) => ({ book: book === 'Acts' ? 'Деян' : 'Ион' });
const options = { locale: 'ru' as const, bible: 'rst' as const, names, fetchText };

describe('passageQuote', () => {
  it('names verses only where a place holds verses: a chapter or a stored chapter range is written as a reference', () => {
    expect(namesVerses({ book: 'Acts', chapter: 19, fromVerse: 21 })).toBe(true);
    expect(namesVerses({ book: 'John', chapter: 3, fromVerse: 35, toVerseChapter: 4, toVerse: 2 })).toBe(true);
    expect(namesVerses({ book: 'Psalms', chapter: 22 })).toBe(false);
    expect(namesVerses({ book: '1 Chronicles', chapter: 1, toChapter: 9, fromVerse: 1 })).toBe(false);
  });

  it('quotes a place as the Bible\'s copy does: the place, then all its words', async () => {
    const quote = await quotePassage({ book: 'Acts', chapter: 19, fromVerse: 21, bible: 'rst' }, 'rst', names('Acts'), { fetchText });
    expect(quote).toEqual({
      text: 'Деян 19:21: "Когда же это совершилось, Павел положил в духе, пройдя Македонию и Ахаию, идти в Иерусалим, сказав: побывав там, я должен видеть и Рим."',
      quoted: true,
    });
    expect(passageLine({ book: 'Jonah', chapter: 1, fromVerse: 2, toVerse: 4, bible: 'rst' }, 'rst', names('Jonah'))).toBe('Ион 1:2–4');
  });

  it('writes the place alone when its book is not at hand', async () => {
    const quote = await quotePassage({ book: 'Romans', chapter: 8, fromVerse: 28, bible: 'rst' }, 'rst', { book: 'Рим' }, { fetchText });
    expect(quote).toEqual({ text: 'Рим 8:28', quoted: false });
  });

  it.each(['Ион.1:2-4', 'Ион 1:2-4'])('quotes a key passage written %s — every form a note writes', async (written) => {
    const quote = await quoteWrittenPlace(written, options);
    expect(quote.place).toBe(written);
    expect(quote.quoted).toBe(true);
    // A verse that opens mid-sentence is marked as cut, as the Bible's copy marks it.
    expect(quote.text).toMatch(/^Ион 1:2–4: "…встань, иди в Ниневию.*крепкий ветер…"$/u);
  });

  it.each([
    ['words of one\'s own', 'Бог есть любовь'],
    ['a place followed by words', 'Деян 19:21 и дальше'],
    ['a whole chapter', 'Пс 22'],
  ])('leaves %s exactly as written', async (_case, written) => {
    const quote = await quoteWrittenPlace(written, options);
    expect(quote).toEqual({ text: written, quoted: false, place: null });
  });

  it('keeps a typed place as typed when its words are not at hand, and says it was a place', async () => {
    const quote = await quoteWrittenPlace('Рим 8:28', options);
    expect(quote).toEqual({ text: 'Рим 8:28', quoted: false, place: 'Рим 8:28' });
  });
});

describe('whole chapters of single-chapter books', () => {
  it.each([
    ['Obadiah', 'rst', 21], ['Philemon', 'kjv', 25], ['2 John', 'ubio', 13],
    ['3 John', 'kjv', 14], ['3 John', 'rst', 15], ['Jude', 'rst', 25],
  ] as const)('opens all the verses of %s in %s from a quote or an address alone', async (book, bible, last) => {
    const locale = BIBLES[bible].language;
    const ref = { book, chapter: 1, bible };
    const copyNames = { book: getLocalizedAbbrev(book, locale) };
    const words = Array.from({ length: last }, (_, index) => `Verse ${index + 1}.`);
    const complete = async (): Promise<BookText> => ({ id: book, chapters: [words] } as unknown as BookText);
    const address = passageLine(ref, bible, copyNames)!;
    const quote = await quotePassage(ref, bible, copyNames, { fetchText: complete });
    const offline = await quotePassage(ref, bible, copyNames, { fetchText });

    expect(quote).toEqual({ text: `${address}: "${words.join(' ')}"`, quoted: true });
    expect(offline).toEqual({ text: address, quoted: false });
    for (const text of [address, quote!.text, offline!.text]) {
      const [link, ...others] = verseReferences(text, { locale });
      expect(others).toEqual([]);
      expect(link.reference).toMatchObject({ book, bible, chapter: 1, fromVerse: 1, toVerse: last });
      expect(new URLSearchParams(link.href.split('?')[1]).get('to')).toBe(String(last));
    }
  });

  it('leaves typed shorthand for an individual verse and a picked chapter of a longer book intact', () => {
    expect(verseReferences('Иуд 3', { locale: 'ru' })[0]?.reference).toMatchObject({ book: 'Jude', chapter: 1, fromVerse: 3 });
    expect(passageLine({ book: 'Jonah', chapter: 1, bible: 'rst' }, 'rst', { book: 'Ион' })).toBe('Ион 1');
  });
});

describe('placeAsWritten', () => {
  it('reads a stored chapter range as its chapters, not as verse 1', () => {
    const range = { book: '1 Chronicles', chapter: 1, toChapter: 9, fromVerse: 1, bible: 'rst' as const };
    expect(passageLine(range, 'rst', { book: '1Пар' })).toBe('1Пар 1:1');
    expect(passageLine(placeAsWritten(range), 'rst', { book: '1Пар' })).toBe('1Пар 1–9');
    const verse = { book: 'Acts', chapter: 19, fromVerse: 21 };
    expect(placeAsWritten(verse)).toBe(verse);
  });
});

describe('a place parted by the reading Bible, and a stored run of verses', () => {
  it('quotes every part of a place the reading Bible parts in two, none dropped', async () => {
    // King James Romans 16:24-27 is Synodal 14:24-26 and 16:24.
    const ROMANS = Array.from({ length: 16 }, () => Array.from({ length: 33 }, (_, index) => `стих ${index + 1}.`));
    ROMANS[13][23] = 'Могущему же утвердить вас…';
    ROMANS[15][23] = 'Благодать Господа нашего Иисуса Христа со всеми вами.';
    const romans = jest.fn(async (): Promise<BookText> => ({ id: 'Romans', chapters: ROMANS } as unknown as BookText));
    const quote = await quotePassage({ book: 'Romans', chapter: 16, fromVerse: 24, toVerse: 27, bible: 'kjv' }, 'rst', { book: 'Рим' }, { fetchText: romans });
    expect(quote?.quoted).toBe(true);
    expect(quote?.text.split(';\n')).toEqual([
      expect.stringMatching(/^Рим 14:24–26: "Могущему же утвердить вас/u),
      expect.stringMatching(/^Рим 16:24: "Благодать Господа нашего/u),
    ]);
  });

  it('keeps the verses of a run stored with a chapter range left beside it — the verse wins', () => {
    const run = { book: 'John', chapter: 3, fromVerse: 16, toVerse: 18, toChapter: 4, bible: 'rst' as const };
    expect(placeAsWritten(run)).toBe(run);
    expect(namesVerses(run)).toBe(true);
    expect(passageLine(run, 'rst', { book: 'Ин' })).toBe('Ин 3:16–18');
  });

  it('reads a key passage in the note\'s own language: «1Цар» of a Ukrainian note is 1 Kings', async () => {
    const kings = jest.fn(async (book: string): Promise<BookText> => {
      if (book !== '1 Kings') throw new Error('not cached');
      return { id: book, chapters: [['a.'], ['b.'], Array.from({ length: 28 }, (_, index) => (index === 4 ? 'В Гаваоне явился Господь Соломону во сне ночью.' : 'стих.'))] } as unknown as BookText;
    });
    const quote = await quoteWrittenPlace('1Цар 3:5', { locale: 'ru', written: 'uk', bible: 'rst', names: () => ({ book: '3Цар' }), fetchText: kings });
    expect(quote.quoted).toBe(true);
    expect(quote.text).toContain('явился Господь Соломону');
  });

  it('takes a place typed as a sentence, with its full stop', async () => {
    const quote = await quoteWrittenPlace('Деян 19:21.', options);
    expect(quote.quoted).toBe(true);
    expect(quote.text).toMatch(/^Деян 19:21: "Когда же это совершилось/u);
  });
});

describe('a place written in brackets or with a closing mark', () => {
  it.each(['(Деян 19:21).', '[Деян 19:21]', 'Деян 19:21!'])('quotes %s', async (written) => {
    const quote = await quoteWrittenPlace(written, options);
    expect(quote.quoted).toBe(true);
    expect(quote.text).toMatch(/^Деян 19:21: "Когда же/u);
  });
});
