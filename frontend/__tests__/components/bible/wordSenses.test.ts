import { prepareWordForms } from '../../../test-utils/bibleWordForms';

prepareWordForms(['ru']);

import fs from 'fs';
import path from 'path';

import { bookSequence, SYNODAL_BOOKS } from '@/components/bible/bookOrder';
import { readSenses as kept } from '@/components/bible/wordPick/senseStore.client';
import { learnSense, ownWordsFor, resetWordSensesForTests, senseKnown, senseState } from '@/components/bible/wordPick/wordSenses';
import { askWordSense } from '@/services/bibleWordSense.service';
import { BibleSearchIndex } from '@/utils/bibleSearch/searchIndex';
import { bookSlug, type BookText } from '@/utils/bibleText';
import { VERSES_ASKED, type WordSense } from '@/utils/wordSense';

jest.mock('idb-keyval', () => ({ entries: jest.fn(async () => []), setMany: jest.fn(async () => undefined), createStore: jest.fn() }));
jest.mock('@/services/bibleWordSense.service', () => ({ askWordSense: jest.fn(), fetchSensesSince: jest.fn() }));
const ask = jest.mocked(askWordSense);

/** The whole Synodal text from the files the app serves. */
const order = bookSequence(SYNODAL_BOOKS);
const index = new BibleSearchIndex(order);
for (const bookId of order) index.addBook(JSON.parse(fs.readFileSync(path.join(__dirname, '../../../public/bible-text/rst/v1', `${bookSlug(bookId)}.json`), 'utf8')) as BookText);

const zeal = { bible: 'rst' as const, book: 'Revelation', chapter: 3, verse: 19, term: 'ревностен', shown: 'ревностен', index };
const jealousy = { ...zeal, book: 'Numbers', chapter: 5, verse: 14, term: 'ревности', shown: 'ревности' };
let moment = 0;
/** An answer of the map: places as the search names them. */
const answering = (sense: string, same: string[], close: string[], other: string[] = []) => ask.mockImplementationOnce(async ({ bible, verse, term, others }) => ({
  bible, verse, term, sense, same, other, close, asked: others.length, at: (moment += 1),
}));

beforeEach(() => {
  resetWordSensesForTests();
  ask.mockReset();
});

describe('the map of words, kept by sense', () => {
  it('asks in the verse, with the verses found by form and root, and keeps places, never their text', async () => {
    answering('усердное стремление', ['Titus 2:14', 'John 2:17'], ['усердие'], ['Numbers 5:14']);
    await learnSense(zeal);
    const question = ask.mock.calls[0][0];
    expect(question).toMatchObject({ bible: 'rst', verse: 'Revelation 3:19', term: 'ревностен', shown: 'ревностен' });
    expect(question.others).toHaveLength(82); // All 83 verses except the one being read.
    expect(question.others).toEqual(expect.arrayContaining([15, 18, 25, 29].map(verse => 'Numbers 5:' + verse)));
    expect(question.others).not.toContain('Revelation 3:19');
    // The word's own forms are judged first.
    expect(question.others[0]).toBe('2 Chronicles 31:4');
    expect(kept()).toEqual([{ bible: 'rst', verse: 'Revelation 3:19', term: 'ревностен', sense: 'усердное стремление', same: ['Titus 2:14', 'John 2:17'], other: ['Numbers 5:14'], close: ['усердие'], asked: question.others.length, at: expect.any(Number) }]);
  });

  it('the same word of the same verse is not asked twice, nor while the question is on its way', async () => {
    answering('усердное стремление', [], []);
    await Promise.all([learnSense(zeal), learnSense(zeal)]);
    await learnSense(zeal);
    expect(ask).toHaveBeenCalledTimes(1);
  });

  it('a verse an answer named is known by it, seen from its own place', async () => {
    answering('усердное стремление', ['John 2:17', 'Titus 2:14'], ['усердие']);
    await learnSense(zeal);
    await learnSense({ ...zeal, book: 'John', chapter: 2, verse: 17, term: 'ревность', shown: 'ревность' });
    expect(ask).toHaveBeenCalledTimes(1);
    expect(senseKnown(kept(), 'rst', 'John 2:17', 'ревность')).toMatchObject({ sense: 'усердное стремление', same: ['Revelation 3:19', 'Titus 2:14'], close: ['усердие'] });
    // Another word of that verse is another question.
    expect(senseKnown(kept(), 'rst', 'John 2:17', 'доме')).toBeNull();
  });

  it('one root, two senses, two entries: Numbers 5:14 never answers for Revelation 3:19', async () => {
    answering('супружеское подозрение', ['Numbers 5:30'], ['ярость']);
    await learnSense(jealousy);
    expect(senseKnown(kept(), 'rst', 'Revelation 3:19', 'ревностен')).toBeNull();
    answering('усердное стремление', ['Titus 2:14'], ['усердие']);
    await learnSense(zeal);
    expect(ask).toHaveBeenCalledTimes(2);
    expect(senseKnown(kept(), 'rst', 'Numbers 5:30', 'ревности')?.close).toEqual(['ярость']);
    expect(senseKnown(kept(), 'rst', 'Titus 2:14', 'ревностный')?.close).toEqual(['усердие']);
  });

  it('a refusal is said and not repeated by itself; asked again, it is learned', async () => {
    ask.mockRejectedValueOnce(new Error('no network'));
    await learnSense(zeal);
    expect(senseState(kept(), 'rst', 'Revelation 3:19', 'ревностен')).toEqual({ known: null, asking: false, refused: true, again: 0 });
    await learnSense(zeal);
    expect(ask).toHaveBeenCalledTimes(1);
    answering('усердное стремление', [], ['усердие']);
    await learnSense({ ...zeal, again: true });
    expect(senseState(kept(), 'rst', 'Revelation 3:19', 'ревностен')).toMatchObject({ known: { close: ['усердие'] }, refused: false });
  });

  // The owner, 2026-12-20: «не с тем, чтобы стереть слова, а чтобы проверить или добавить какие-то новые».
  it('known, it is asked once more by the person\'s press: the verses anew, the words there were and the others', async () => {
    answering('усердное стремление', ['Titus 2:14'], ['усердие']);
    await learnSense(zeal);
    answering('горячее усердие', ['Titus 2:14', 'John 2:17'], ['старание']);
    await learnSense({ ...zeal, again: true });
    expect(ask.mock.calls[0][0]).not.toHaveProperty('again');
    expect(ask.mock.calls[1][0]).toMatchObject({ verse: 'Revelation 3:19', again: { verse: 'Revelation 3:19', term: 'ревностен' } });
    // A map that lost the entry answers without its words: this device still has them.
    expect(senseState(kept(), 'rst', 'Revelation 3:19', 'ревностен')).toMatchObject({ known: { sense: 'горячее усердие', same: ['Titus 2:14', 'John 2:17'], close: ['усердие', 'старание'] }, again: 1 });
  });

  it('asked once more in a verse another one speaks for, it names that one, and then answers for itself', async () => {
    answering('усердное стремление', ['Titus 2:14'], ['усердие']);
    await learnSense(zeal);
    answering('старательный', ['Revelation 3:19'], ['старание']);
    await learnSense({ ...zeal, book: 'Titus', chapter: 2, verse: 14, term: 'ревностный', shown: 'ревностный', again: true });
    expect(ask.mock.calls[1][0]).toMatchObject({ verse: 'Titus 2:14', again: { verse: 'Revelation 3:19', term: 'ревностен' } });
    expect(senseKnown(kept(), 'rst', 'Titus 2:14', 'ревностный')).toMatchObject({ sense: 'старательный', close: ['усердие', 'старание'] });
    expect(senseKnown(kept(), 'rst', 'Revelation 3:19', 'ревностен')).toMatchObject({ sense: 'усердное стремление', close: ['усердие'] });
  });

  it('a question that failed leaves the answer there was', async () => {
    answering('усердное стремление', ['Titus 2:14'], ['усердие']);
    await learnSense(zeal);
    ask.mockRejectedValueOnce(new Error('no network'));
    await learnSense({ ...zeal, again: true });
    expect(senseState(kept(), 'rst', 'Revelation 3:19', 'ревностен')).toMatchObject({ known: { sense: 'усердное стремление', close: ['усердие'] }, refused: true, asking: false });
  });

  it('a person\'s own word goes where the sense goes, and to no other word or Bible', async () => {
    answering('усердное стремление', ['Titus 2:14'], []);
    await learnSense(zeal);
    const own = [{ bible: 'rst' as const, verse: 'Revelation 3:19', term: 'ревностен', word: 'рвение' }];
    const words = (verse: string, term: string, bible: 'rst' | 'kjv' = 'rst') => ownWordsFor(own, kept(), bible, verse, term).map((one) => one.word);
    expect(words('Revelation 3:19', 'ревностен')).toEqual(['рвение']);
    expect(words('Titus 2:14', 'ревностный')).toEqual(['рвение']);
    expect([words('Revelation 3:19', 'покайся'), words('Titus 2:14', 'делам'), words('Numbers 5:14', 'ревности'), words('Revelation 3:19', 'ревностен', 'kjv')]).toEqual([[], [], [], []]);
    // Without an answer of the model the word is still his, in its own verse.
    expect(ownWordsFor(own, [], 'rst', 'Revelation 3:19', 'ревностен')).toEqual(own);
  });

  it('a word on every page sends no more verses than a question holds', async () => {
    answering('быть', [], []);
    await learnSense({ ...zeal, term: 'будь', shown: 'будь' });
    expect(ask.mock.calls[0][0].others).toHaveLength(VERSES_ASKED);
  });

  // Codex review, 2026-12-20: read while the page draws, before the word forms came, the map threw and took the reader with it.
  it('read before the word forms are here, it knows the same spelling and throws at nothing', () => {
    const entry: WordSense = { bible: 'rst', verse: 'Revelation 3:19', term: 'ревностен', sense: 'усердное стремление', same: ['Titus 2:14'], other: [], close: [], asked: 78, at: 1 };
    jest.isolateModules(() => {
      const fresh = jest.requireActual<typeof import('@/components/bible/wordPick/wordSenses')>('@/components/bible/wordPick/wordSenses');
      expect(fresh.senseKnown([entry], 'rst', 'Titus 2:14', 'ревностный')).toBeNull();
      expect(fresh.senseKnown([entry], 'rst', 'Revelation 3:19', 'ревностен')).toMatchObject({ sense: 'усердное стремление' });
    });
  });
});
