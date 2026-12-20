import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

import { bookTextUrl, type BookText } from '@/utils/bibleText';

import type { BibleId } from '@/utils/bibles';

/** The app's own Bible files, for a test that must compare with the very words the reader shows. */
export const bookFromFiles = async (book: string, bible: BibleId): Promise<BookText> =>
  JSON.parse(await readFile(join(process.cwd(), 'public', bookTextUrl(book, bible)), 'utf8'));
