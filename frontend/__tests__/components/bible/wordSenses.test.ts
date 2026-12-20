import { prepareWordForms } from '../../../test-utils/bibleWordForms';

prepareWordForms(['ru']);

import fs from 'fs';
import path from 'path';

import { bookSequence, SYNODAL_BOOKS } from '@/components/bible/bookOrder';
import { learnSense, resetWordSensesForTests, senseKnown, senseState, VERSES_ASKED, type WordSense } from '@/components/bible/wordPick/wordSenses';
import { askWordSense } from '@/services/bibleWordSense.service';
import { BibleSearchIndex } from '@/utils/bibleSearch/searchIndex';
import { bookSlug, type BookText } from '@/utils/bibleText';

jest.mock('@/services/bibleWordSense.service', () => ({ askWordSense: jest.fn() }));
const ask = jest.mocked(askWordSense);

/** The whole Synodal text from the files the app serves. */
const order = bookSequence(SYNODAL_BOOKS);
const index = new BibleSearchIndex(order);
for (const bookId of order) index.addBook(JSON.parse(fs.readFileSync(path.join(__dirname, '../../../public/bible-text/rst/v1', `${bookSlug(bookId)}.json`), 'utf8')) as BookText);

const kept = (): WordSense[] => JSON.parse(window.localStorage.getItem('bible:word-senses') ?? '{"entries":[]}').entries;
const zeal = { bible: 'rst' as const, book: 'Revelation', chapter: 3, verse: 19, term: 'ревностен', shown: 'ревностен', translation: 'Синодальный', index };
const jealousy = { ...zeal, book: 'Numbers', chapter: 5, verse: 14, term: 'ревности', shown: 'ревности' };
/** Answers with the places given, as the model names them by number. */
const answering = (sense: string, places: string[], close: string[], otherPlaces: string[] = []) => ask.mockImplementationOnce(async ({ others }) => {
  const at = (names: string[]) => names.map((place) => others.findIndex((one) => one.place === place));
  return { sense, close, same: at(places), other: at(otherPlaces) };
});

beforeEach(() => {
  window.localStorage.clear();
  resetWordSensesForTests();
  ask.mockReset();
});

describe('the map of words, kept by sense', () => {
  it('asks in the verse, with the verses found by form and root, and keeps places, never their text', async () => {
    answering('усердное стремление', ['Тит 2:14', 'Ин 2:17'], ['усердие'], ['Чис 5:14']);
    await learnSense(zeal);
    const question = ask.mock.calls[0][0];
    expect(question).toMatchObject({ place: 'Откр 3:19', word: 'ревностен', translation: 'Синодальный' });
    expect(question.others).toHaveLength(78);
    expect(question.others.map((other) => other.place)).not.toContain('Откр 3:19');
    // The word's own forms are judged first.
    expect(question.others[0].place).toBe('2Пар 31:4');
    expect(kept()).toEqual([{ bible: 'rst', verse: 'Revelation 3:19', term: 'ревностен', sense: 'усердное стремление', same: ['Titus 2:14', 'John 2:17'], other: ['Numbers 5:14'], close: ['усердие'] }]);
  });

  it('the same word of the same verse is not asked twice, nor while the question is on its way', async () => {
    answering('усердное стремление', [], []);
    await Promise.all([learnSense(zeal), learnSense(zeal)]);
    await learnSense(zeal);
    expect(ask).toHaveBeenCalledTimes(1);
  });

  it('a verse an answer named is known by it, seen from its own place', async () => {
    answering('усердное стремление', ['Ин 2:17', 'Тит 2:14'], ['усердие']);
    await learnSense(zeal);
    await learnSense({ ...zeal, book: 'John', chapter: 2, verse: 17, term: 'ревность', shown: 'ревность' });
    expect(ask).toHaveBeenCalledTimes(1);
    expect(senseKnown(kept(), 'rst', 'John 2:17', 'ревность')).toMatchObject({ sense: 'усердное стремление', same: ['Revelation 3:19', 'Titus 2:14'], close: ['усердие'] });
    // Another word of that verse is another question.
    expect(senseKnown(kept(), 'rst', 'John 2:17', 'доме')).toBeNull();
  });

  it('one root, two senses, two entries: Numbers 5:14 never answers for Revelation 3:19', async () => {
    answering('супружеское подозрение', ['Чис 5:30'], ['ярость']);
    await learnSense(jealousy);
    expect(senseKnown(kept(), 'rst', 'Revelation 3:19', 'ревностен')).toBeNull();
    answering('усердное стремление', ['Тит 2:14'], ['усердие']);
    await learnSense(zeal);
    expect(ask).toHaveBeenCalledTimes(2);
    expect(senseKnown(kept(), 'rst', 'Numbers 5:30', 'ревности')?.close).toEqual(['ярость']);
    expect(senseKnown(kept(), 'rst', 'Titus 2:14', 'ревностный')?.close).toEqual(['усердие']);
  });

  it('a refusal is said and not repeated by itself; asked again, it is learned', async () => {
    ask.mockRejectedValueOnce(new Error('no network'));
    await learnSense(zeal);
    expect(senseState(kept(), 'rst', 'Revelation 3:19', 'ревностен')).toEqual({ known: null, asking: false, refused: true });
    await learnSense(zeal);
    expect(ask).toHaveBeenCalledTimes(1);
    answering('усердное стремление', [], ['усердие']);
    await learnSense({ ...zeal, again: true });
    expect(senseState(kept(), 'rst', 'Revelation 3:19', 'ревностен')).toMatchObject({ known: { close: ['усердие'] }, refused: false });
  });

  it('a word on every page sends no more verses than a question holds', async () => {
    answering('быть', [], []);
    await learnSense({ ...zeal, term: 'будь', shown: 'будь' });
    expect(ask.mock.calls[0][0].others).toHaveLength(VERSES_ASKED);
  });

  it('a spoiled copy on the device is an empty map', () => {
    window.localStorage.setItem('bible:word-senses', '{"entries":[{"bible":"rst"},5,null]}');
    resetWordSensesForTests();
    expect(senseKnown(kept().filter((one) => one && typeof one === 'object' && 'same' in one), 'rst', 'Revelation 3:19', 'ревностен')).toBeNull();
  });

  // Codex review, 2026-12-20: read while the page draws, before the word forms came, the map threw and took the reader with it.
  it('read before the word forms are here, it knows the same spelling and throws at nothing', () => {
    const entry: WordSense = { bible: 'rst', verse: 'Revelation 3:19', term: 'ревностен', sense: 'усердное стремление', same: ['Titus 2:14'], other: [], close: [] };
    jest.isolateModules(() => {
      const fresh = jest.requireActual<typeof import('@/components/bible/wordPick/wordSenses')>('@/components/bible/wordPick/wordSenses');
      expect(fresh.senseKnown([entry], 'rst', 'Titus 2:14', 'ревностный')).toBeNull();
      expect(fresh.senseKnown([entry], 'rst', 'Revelation 3:19', 'ревностен')).toMatchObject({ sense: 'усердное стремление' });
    });
  });
});
