import { prepareWordForms } from '../../../test-utils/bibleWordForms';

prepareWordForms(['ru']);

import fs from 'fs';
import path from 'path';

import { bookSequence, SYNODAL_BOOKS } from '@/components/bible/bookOrder';
import { companionsOf } from '@/utils/bibleSearch/companions';
import { BibleSearchIndex } from '@/utils/bibleSearch/searchIndex';
import { bookSlug, type BookText } from '@/utils/bibleText';

const order = bookSequence(SYNODAL_BOOKS);
const index = new BibleSearchIndex(order);
for (const book of order) index.addBook(JSON.parse(fs.readFileSync(path.join(__dirname, '../../../public/bible-text/rst/v1', `${bookSlug(book)}.json`), 'utf8')) as BookText);

// The owner, 2026-12-25: «когда идёт поиск про вино, там и сикера появляется».
it('names the words this Bible sets beside a word, its rarest companion first, and none by chance', () => {
  expect(companionsOf(index, 'вино', 'ru')[0]).toBe('сикера');
  expect(companionsOf(index, 'скиния', 'ru')).toContain('собрания');
  expect(companionsOf(index, 'награда', 'ru')).toEqual([]);
  expect(companionsOf(index, 'асдфгх', 'ru')).toEqual([]);
});
