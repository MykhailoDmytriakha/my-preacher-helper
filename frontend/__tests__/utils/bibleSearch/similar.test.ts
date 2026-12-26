import { prepareWordForms } from '../../../test-utils/bibleWordForms';

prepareWordForms(['ru', 'uk']);

import fs from 'fs';
import path from 'path';

import { bookSequence, booksOf } from '@/components/bible/bookOrder';
import { BibleSearchIndex } from '@/utils/bibleSearch/searchIndex';
import { lettersApart, SIMILAR_SHOWN, similarTo } from '@/utils/bibleSearch/similar';
import { matcherOf } from '@/utils/bibleSearch/wordForms';
import { familyMatcher } from '@/utils/bibleSearch/wordFamilies';
import { bookSlug, type BookText } from '@/utils/bibleText';

import type { BibleId } from '@/utils/bibles';

/** The whole Bibles from the files the app serves. */
function wholeBible(bible: BibleId): BibleSearchIndex {
  const order = bookSequence(booksOf(bible));
  const index = new BibleSearchIndex(order);
  order.forEach((bookId) => index.addBook(JSON.parse(fs.readFileSync(path.join(__dirname, '../../../public/bible-text', bible, 'v1', `${bookSlug(bookId)}.json`), 'utf8')) as BookText));
  return index;
}
const rst = wholeBible('rst');
const placesFor = (line: string, index = rst, language: 'ru' | 'uk' | 'en' = 'ru') => similarTo(index, line, language).hits.map((hit) => `${hit.book} ${hit.chapter}:${hit.verse}`);

describe('verses like the line', () => {
  // The owner's own lines first, 2026-12-25.
  it.each([
    ['свет великий просветил', 'Isaiah 9:2'],
    ['свет воссиял из', '2 Corinthians 4:6'],
    ['звезда бога вашего римфана', 'Amos 5:26'],
    ['скиния молоха', 'Amos 5:26'],
    ['свет велекий', 'Isaiah 9:2'],
    // Dictation wrote what it heard: a word split in two.
    ['Скинь я Молоха', 'Amos 5:26'],
    ['впрочем не я а благодать которая со мною', '1 Corinthians 15:10'],
    ['благодать которая во мне', '1 Corinthians 15:10'],
    ['сам спасется как бы через огонь', '1 Corinthians 3:15'],
    ['господь пастух мой ни в чем не нуждаюсь', 'Psalms 22:1'],
    ['придите ко мне все уставшие и обремененные', 'Matthew 11:28'],
    ['ибо так полюбил бог мир что отдал сына', 'John 3:16'],
  ])('«%s» remembered loosely begins with %s', (line, first) => {
    expect(placesFor(line)[0]).toBe(first);
  });

  it('works in the other two Bibles', () => {
    expect(placesFor('бог так полюбив світ що дав сина', wholeBible('ubio'), 'uk')[0]).toBe('John 3:16');
    expect(placesFor('the lord is my sheperd i shall not need', wholeBible('kjv'), 'en')[0]).toBe('Psalms 23:1');
  });

  it('is silent where nothing is like the line, and never long', () => {
    expect(['асдфгх', 'ипотека кредит банк', 'карбюратор', '', '«»'].map((line) => placesFor(line))).toEqual([[], [], [], [], []]);
    expect(placesFor('свет великий').length).toBeLessThanOrEqual(SIMILAR_SHOWN);
  });

  it('lights the words it went by, the mistyped one as the Bible has it, and not the words that only join', () => {
    const { matchers } = similarTo(rst, 'свет велекий из', 'ru');
    const lit = (word: string) => matchers.some((matcher) => matcher.test(word));
    expect(['свет', 'великий', 'из'].map(lit)).toEqual([true, true, false]);
  });

  it('counts a letter changed, left out, put in and two swapped as one', () => {
    expect([['велекий', 'великий'], ['велкий', 'великий'], ['великиий', 'великий'], ['вилекий', 'великий'], ['веилкий', 'великий']].map(([a, b]) => lettersApart(a, b, 2))).toEqual([1, 1, 1, 2, 1]);
    expect(lettersApart('свет', 'пастырь', 2)).toBe(3);
  });
});

// «воссиял» did not find «воссияет» of Isaiah 9:2: the dictionaries link the verb with no other word, and its own forms went with them.
it('a word linked with no other keeps all its own forms', () => {
  const kin = familyMatcher(matcherOf('воссиял', 'ru'), 'ru');
  expect(['воссияет', 'воссиять', 'свет'].map((word) => kin?.test(word))).toEqual([true, true, false]);
});
