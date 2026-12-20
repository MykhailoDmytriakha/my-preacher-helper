import 'server-only';

import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

import { bookTextUrl, isBookText, type BookText } from '@/utils/bibleText';

import type { BibleId } from '@/utils/bibles';

const books = new Map<string, Promise<BookText>>();

/**
 * One book of the app's Bible on the server, from the very files the reader fetches (`public/bible-text`), checked by
 * the same rule. The routes that read it carry the files with them: `outputFileTracingIncludes` in `next.config.mjs`.
 * A book is read once for the life of the function; a failed read is not kept.
 */
export function readBookText(bookId: string, bible: BibleId): Promise<BookText> {
  const url = bookTextUrl(bookId, bible);
  const kept = books.get(url);
  if (kept) return kept;
  const reading = readFile(join(process.cwd(), 'public', url), 'utf8').then((json) => {
    const value: unknown = JSON.parse(json);
    if (!isBookText(value, bookId, bible)) throw new Error(`Bible text for ${bookId}: not this book`);
    return value;
  });
  books.set(url, reading);
  reading.catch(() => books.delete(url));
  return reading;
}
