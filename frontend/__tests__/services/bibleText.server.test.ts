/** @jest-environment node */
import { readFileSync } from 'node:fs';

import { readBookText } from '@/services/bibleText.server';
import { BIBLE_IDS } from '@/utils/bibles';

describe('the Bible on the server', () => {
  it.each(BIBLE_IDS)('reads a book of %s from the files the reader is served, once', async (bible) => {
    const book = await readBookText('Isaiah', bible);
    expect(book.chapters).toHaveLength(66);
    expect(await readBookText('Isaiah', bible)).toBe(book);
  });

  it('refuses a book it does not have', async () => {
    await expect(readBookText('No such book', 'rst')).rejects.toThrow();
  });

  it('travels with the route that reads it: a serverless function ships only what the build names', () => {
    expect(readFileSync('next.config.mjs', 'utf8')).toContain('"/api/sermons/[id]/plan": ["./public/bible-text/**/*"]');
  });
});
