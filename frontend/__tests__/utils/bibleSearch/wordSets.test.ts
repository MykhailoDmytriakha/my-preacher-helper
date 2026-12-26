import { prepareWordForms } from '../../../test-utils/bibleWordForms';

prepareWordForms(['ru']);

import fs from 'fs';
import path from 'path';

import { bookSequence, SYNODAL_BOOKS } from '@/components/bible/bookOrder';
import { BibleSearchIndex } from '@/utils/bibleSearch/searchIndex';
import { versesOfSets } from '@/utils/bibleSearch/wordSets';
import { bookSlug, type BookText } from '@/utils/bibleText';
import { thoughtOf, type BibleThought, type ThoughtPart } from '@/utils/bibleThought';

/** Over the real Synodal text. The owner, 2026-12-25: «при сочетании определенных слов… будет выстраиваться группа стихов». */
const order = bookSequence(SYNODAL_BOOKS);
const index = new BibleSearchIndex(order);
for (const book of order) index.addBook(JSON.parse(fs.readFileSync(path.join(__dirname, '../../../public/bible-text/rst/v1', `${bookSlug(book)}.json`), 'utf8')) as BookText);

const map = (ideas: Record<string, string[]>, sets: string[][], ...more: ThoughtPart[]) =>
  thoughtOf([{ kind: 'answer', thought: '', ideas: Object.entries(ideas).map(([name, words]) => ({ name, words })), sets, shades: [] }, ...more]) as BibleThought;
const keys = (known: BibleThought) => versesOfSets(index, known, 'ru').hits.map(({ key }) => key);
const ZEAL = { ревность: ['ревность', 'усердие', 'старание'], покаяние: ['покаяться', 'обратиться'] };

it('finds the verses that have all the words of a set, in any form and order', () => {
  const found = versesOfSets(index, map({ грех: ['грех', 'беззаконие'], рождение: ['родиться', 'зачать'] }, [['зачать', 'беззаконие']]), 'ru').hits;
  expect(found[0]).toMatchObject({ key: 'Psalms 50:7', ideas: [0, 1] });
});

it('another word of the same idea stands for a word of a set, after the set’s own words', () => {
  const found = keys(map(ZEAL, [['ревность', 'покаяться']]));
  expect(found[0]).toBe('Revelation 3:19');
  // «обратиться» for «покаяться»: Phinehas turned the anger away with zeal.
  expect(found.length).toBeGreaterThan(1);
});

it('a word alone in too many verses tells nothing and brings none', () => {
  expect(keys(map({ путь: ['оставить'] }, [['оставить']]))).toEqual([]);
  expect(keys(map({ ревность: ['ревностный'] }, [['ревностный']]))).toContain('Titus 2:14');
});

it('a word put out takes its root with it, and comes back; his own is searched beside the sets', () => {
  const sets = [['ревность', 'покаяться'], ['усердие']];
  const whole = keys(map(ZEAL, sets));
  expect(whole).toEqual(expect.arrayContaining(['Revelation 3:19', 'Romans 12:11']));
  const without = keys(map(ZEAL, sets, { kind: 'word', idea: 'ревность', word: 'усердие', is: 'out' }));
  expect(without).toContain('Revelation 3:19');
  expect(without).not.toContain('Romans 12:11');
  expect(keys(map(ZEAL, sets, { kind: 'word', idea: 'ревность', word: 'усердие', is: 'out' }, { kind: 'word', idea: 'ревность', word: 'усердие', is: 'in' }))).toEqual(whole);
  const his = keys(map({ ревность: ['ревность'] }, [['ревность']], { kind: 'word', idea: 'ревность', word: 'усердие', is: 'own' }));
  expect(his).toContain('Romans 12:11');
});

it('a root that would drown the word is left out: «сердце» is no «усердие»', () => {
  const found = keys(map({ ревность: ['усердие'] }, [['усердие']]));
  expect(found).toContain('Romans 12:11');
  expect(found).not.toContain('Genesis 6:6');
});

it('words this Bible does not have are not shown', () => {
  expect(versesOfSets(index, map({ ревность: ['усердие', 'ревневать', 'сверхревность'] }, [['усердие']]), 'ru').ideas[0].words.map(({ word }) => word)).toEqual(['усердие']);
});

it('words of one root are shown as one, by his own when he has one', () => {
  const known = map({ ревность: ['ревностный', 'ревность', 'ревновать', 'усердие'] }, [['ревность']], { kind: 'word', idea: 'ревность', word: 'ревнитель', is: 'own' });
  expect(versesOfSets(index, known, 'ru').ideas[0].words.map(({ word }) => word)).toEqual(['ревнитель', 'усердие']);
});
