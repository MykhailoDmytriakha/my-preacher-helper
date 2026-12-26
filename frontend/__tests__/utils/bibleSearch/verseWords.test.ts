import { prepareWordForms } from '../../../test-utils/bibleWordForms';

prepareWordForms(['ru', 'uk']);

import fs from 'fs';
import path from 'path';

import { bookSequence, booksOf, SYNODAL_BOOKS } from '@/components/bible/bookOrder';
import { BibleSearchIndex } from '@/utils/bibleSearch/searchIndex';
import { canTakeWord, searchVerseWords, verseName, versesInCloseWords, type VerseWordsSearch, writtenWord } from '@/utils/bibleSearch/verseWords';
import { bookSlug, type BookText } from '@/utils/bibleText';

/** The whole Synodal text from the files the app serves: the numbers below are the real ones. */
const order = bookSequence(SYNODAL_BOOKS);
const rst = new BibleSearchIndex(order);
for (const bookId of order) {
  const file = path.join(__dirname, '../../../public/bible-text/rst/v1', `${bookSlug(bookId)}.json`);
  rst.addBook(JSON.parse(fs.readFileSync(file, 'utf8')) as BookText);
}

/** Revelation 3:19 in its sense: a person's zeal for God and good; and what the same root says of a husband and of envy. */
const ZEAL = new Set(['Revelation 3:19', 'Titus 2:14', 'John 2:17', '2 Corinthians 7:11']);
const JEALOUSY = new Set(['Numbers 5:14', 'Numbers 5:30', 'Proverbs 6:34']);
const ask = (search: Omit<VerseWordsSearch, 'language'>, index = rst, language: VerseWordsSearch['language'] = 'ru') => searchVerseWords(index, { language, ...search });
const places = (hits: { key: string }[]) => hits.map((hit) => hit.key);
const inBibleOrder = (hits: { book: string; chapter: number; verse: number }[]) => {
  const ranks = hits.map((hit) => order.indexOf(hit.book) * 1e6 + hit.chapter * 1e3 + hit.verse);
  return ranks.every((rank, at) => at === 0 || ranks[at - 1] < rank);
};

describe('words taken from a verse', () => {
  // The owner, 2026-12-20: «возревновал» of Zechariah 1:14 was not found beside «ревностью»; 33 verses of the root were missing, Elijah among them.
  it('finds the whole root, whichever of its words the verse has', () => {
    const { hits } = ask({ words: [{ term: 'ревностен' }] });
    expect(places(hits)).toEqual(expect.arrayContaining(['1 Kings 19:10', 'Exodus 20:5', 'Galatians 4:18', '1 Peter 3:13', '1 Corinthians 12:31', 'Zechariah 1:14']));
    expect(places(hits)).toEqual(expect.arrayContaining([15, 18, 25, 29].map(verse => 'Numbers 5:' + verse)));
    expect(hits).toHaveLength(83);
    expect(inBibleOrder(hits)).toBe(true);
    // Taken from another verse of the root it finds the same verses.
    expect(places(ask({ words: [{ term: 'возревновал' }] }).hits)).toEqual(places(hits));
  });

  it('lights every word of the root in a verse as one word', () => {
    const { lights } = ask({ words: [{ term: 'ревностен' }] });
    const lit = (word: string) => lights.find(({ matcher }) => matcher.test(word));
    expect([lit('возревновал'), lit('ревностью')].map((light) => light && { word: light.word, close: light.close })).toEqual([{ word: 0, close: false }, { word: 0, close: false }]);
    expect(lit('великою')).toBeUndefined();
  });

  it('until the sense is told, the word itself stands before its kin', () => {
    const { nearest, hits } = ask({ words: [{ term: 'ревностен' }] });
    expect(places(nearest).slice(0, 5)).toEqual(['2 Chronicles 31:4', 'Nehemiah 3:20', '2 Corinthians 5:9', 'Titus 2:14', 'Revelation 3:19']);
    expect(nearest).toHaveLength(hits.length);
  });

  it('the same sense comes first, another one last, and no verse is lost', () => {
    const { nearest, hits } = ask({ words: [{ term: 'ревностен', same: ZEAL, other: JEALOUSY }] });
    expect(places(nearest).slice(0, 4)).toEqual(['John 2:17', '2 Corinthians 7:11', 'Titus 2:14', 'Revelation 3:19']);
    expect(places(nearest).slice(-3)).toEqual(['Numbers 5:14', 'Numbers 5:30', 'Proverbs 6:34']);
    expect(places(nearest).sort()).toEqual(places(hits).sort());
  });

  it('a close word is offered with its count and searched only when asked for', () => {
    const words = [{ term: 'ревностен', same: ZEAL, close: ['усердие', 'энтузиазм', 'ревность', 'усердию'] }];
    const quiet = ask({ words });
    // Not one this Bible lacks, nor one the word's own root covers, nor the same word twice.
    expect(quiet.close).toEqual([{ of: 'ревностен', word: 'усердие', count: 34 }]);
    expect(quiet.hits).toHaveLength(83);
    const asked = ask({ words, closeTaken: new Set(['усердие']) });
    expect(asked.close).toEqual(quiet.close);
    expect(places(asked.hits)).toEqual(expect.arrayContaining([...places(quiet.hits), 'Romans 12:11']));
    const added = asked.hits.filter((hit) => !places(quiet.hits).includes(hit.key));
    expect(added.length).toBeGreaterThan(20);
    // Its own forms only: «усердие» does not bring «сердце».
    expect(added.every((hit) => /усерд/i.test(hit.text))).toBe(true);
    // Found by its letters in any sense it has, it stands below the word itself.
    const at = (key: string) => places(asked.nearest).indexOf(key);
    expect(at('Romans 12:11')).toBeGreaterThan(at('1 Kings 19:10'));
    expect(asked.lights.find(({ matcher }) => matcher.test('усердии'))).toMatchObject({ word: 0, close: true });
  });

  // The owner's picture, 2026-12-20: «вожделенную страну» lit «дороги» and «устраните» of Isaiah 30:11.
  it('a close word is not searched in a form that is another word, nor a root through a word that only sounds like it', () => {
    const { lights } = ask({ words: [{ term: 'вожделенную', close: ['дорогой'] }, { term: 'страну' }], closeTaken: new Set(['дорогой']) });
    const lit = (word: string) => lights.some(({ matcher }) => matcher.test(word));
    expect(['дороги', 'устраните', 'странник'].map(lit)).toEqual([false, false, false]);
    expect(['дорогое', 'стране', 'вожделенною'].map(lit)).toEqual([true, true, true]);
  });

  // Codex review, 2026-12-20.
  it.each([
    ['вода', 'водитесь', false], ['живой', 'жизнь', true], ['умер', 'смертью', true], ['предал', 'дал', false], ['искушение', 'искушает', true], ['искушение', 'искусный', false], ['покайся', 'раскаяния', true],
  ])('the root of «%s» and «%s»: %s', (term, other, akin) => {
    expect(ask({ words: [{ term }] }).lights.some(({ matcher }) => matcher.test(other))).toBe(akin);
  });

  it.each([['zeal', 'zealous', true], ['adder', 'additions', false], ['tend', 'tenderness', false]])('in English «%s» and «%s»: %s', (term, other, akin) => {
    const kjv = new BibleSearchIndex(['Galatians']);
    expect(ask({ words: [{ term }] }, kjv, 'en').lights.some(({ matcher }) => matcher.test(other))).toBe(akin);
  });

  it('several words: the verses where they meet come first, then those of one word', () => {
    const words = [{ term: 'ревностен' }, { term: 'покайся' }];
    const { hits, nearest, together } = ask({ words });
    expect(together).toBe(1);
    expect(places(nearest)[0]).toBe('Revelation 3:19');
    expect(places(hits)).toEqual(expect.arrayContaining(['Acts 8:22', '1 Kings 19:10']));
    expect(inBibleOrder(hits)).toBe(true);
  });

  it('a word told to speak of something else does not count as met', () => {
    const { nearest, together } = ask({ words: [{ term: 'обличаю', other: new Set(['Revelation 3:19']) }, { term: 'наказываю' }] });
    expect(together).toBeGreaterThan(0);
    expect(nearest.find((hit) => hit.key === 'Revelation 3:19')?.together).toBe(1);
  });

  // Codex review, 2026-12-19: 3,935 verses, Genesis 1:1 with its one «Бог» among them.
  it('two words of one root need two places: one «Бог» is not both «Бог» and «Божию»', () => {
    const { hits } = ask({ words: [{ term: 'бог' }, { term: 'божию' }] });
    const met = new Map(hits.map((hit) => [hit.key, hit.together]));
    expect(met.get('Genesis 1:27')).toBe(2);
    expect(met.get('Genesis 1:1')).toBe(1);
  });

  it('a form told by its capital stays another word: «ад» does not bring the name «Ада»', () => {
    const { hits } = ask({ words: [{ term: 'ад' }] });
    expect(places(hits)).not.toContain('Genesis 4:19');
    expect(hits.length).toBeGreaterThan(0);
  });

  it('nothing taken finds nothing', () => {
    expect(ask({ words: [] }).hits).toEqual([]);
  });

  it.each([['и', false], ['я', false], ['ад', true], ['бог', true], ['итак', true]])('«%s» can be taken: %s', (term, can) => {
    expect(canTakeWord(term, 'ru')).toBe(can);
  });
});

describe('a word a person writes beside a word of a verse', () => {
  const brings = (name: string, beside: string[] = []) => writtenWord(rst, 'ревностен', name, 'ru', beside);
  it.each([
    ['a word this Bible has', 'Старание', { is: 'new' }],
    ['a form of it, as dictated', 'старания', { is: 'new' }],
    ['a word it does not have', 'энтузиазм', { is: 'absent' }],
    ['the word itself in another form', 'ревностный', { is: 'covered' }],
    ['a word of its root', 'ревность', { is: 'covered' }],
    ['a joining word', 'и', { is: 'short' }],
  ])('%s: «%s»', (_, name, told) => {
    expect(brings(name)).toEqual(told);
  });

  it('a word that stands there already, in whatever form, is that one', () => {
    expect(brings('старанием', ['усердие', 'старание'])).toEqual({ is: 'here', word: 'старание' });
  });

  it('is found as a close word is, whether a model named it or not', () => {
    const { close, hits } = ask({ words: [{ term: 'ревностен', close: ['старание'] }], closeTaken: new Set(['старание']) });
    expect(close).toEqual([{ of: 'ревностен', word: 'старание', count: hits.length - 83 }]);
  });
});

// The owner, 2026-12-25: «помиловал Господь» did not bring «сжалился», «пожалел»: named in dictionary form, a close word was found
// in that form and few others — «сжалиться» in one verse of fourteen, «умилосердиться» in none of sixteen — and only when pressed.
describe('a close word is found in all its forms, and beside the rest of the line', () => {
  const MERCY = ['сжалиться', 'пожалеть', 'умилосердиться'];
  it('counts every form of the word named', () => {
    const { close } = ask({ words: [{ term: 'помиловал', close: MERCY }] });
    expect(close.map(({ word, count }) => `${word} ${count}`)).toEqual(['сжалиться 14', 'пожалеть 26', 'умилосердиться 16']);
  });

  it('gives the verses where each word of the line stands, itself or by a close word, the nearest words first', () => {
    const near = versesInCloseWords(rst, ['помиловал', 'Господь'], [{ of: 'помиловал', words: MERCY }, { of: 'господь', words: ['бог'] }], 'ru');
    const found = near.hits.map(verseName);
    expect(found).toEqual(expect.arrayContaining(['Luke 7:13', 'Amos 7:3', 'Psalms 84:2', 'Philippians 2:27']));
    // Compassion of another, and the line in its own words.
    expect(found).not.toEqual(expect.arrayContaining(['Matthew 14:14']));
    expect(found).not.toContain('Mark 5:19');
    expect(found.indexOf('Luke 7:13')).toBeLessThan(found.indexOf('Psalms 84:2'));
    const all = versesInCloseWords(rst, ['помиловал', 'Господь'], [{ of: 'помиловал', words: MERCY }], 'ru', { andItself: true });
    expect(all.hits.slice(0, 5).map(verseName)).toEqual(expect.arrayContaining(['2 Kings 13:23', 'Mark 5:19']));
  });

  // Codex review, 2026-12-25: each word took the nearest place for itself, and two of them the same one.
  it('seats the words apart, though one stands nearest to two of them', () => {
    const kjvOrder = bookSequence(booksOf('kjv'));
    const malachi = new BibleSearchIndex(kjvOrder);
    malachi.addBook(JSON.parse(fs.readFileSync(path.join(__dirname, '../../../public/bible-text/kjv/v1/malachi.json'), 'utf8')) as BookText);
    const near = versesInCloseWords(malachi, ['lord', 'god'], [{ of: 'lord', words: ['master'] }, { of: 'god', words: ['lord'] }], 'en');
    expect(near.hits.map(verseName)).toContain('Malachi 1:6');
  });

  it('has nothing to say without a close word', () => {
    expect(versesInCloseWords(rst, ['помиловал', 'Господь'], [], 'ru').hits).toEqual([]);
  });
});
