import 'server-only';

import { readBookText } from '@/services/bibleText.server';
import { getBookIds } from '@/utils/bibleBooks';
import { verseWords } from '@/utils/bibleText';

import type { BibleId } from '@/utils/bibles';
import type { VersePlace } from '@/utils/versification';

/** A verse as a browser names it to the server, «Revelation 3:19», and its words read from the app's own Bible. */
const PLACE = /^([1-3]? ?[A-Za-z ]+) (\d{1,3}):(\d{1,3})$/;
const BOOKS = new Set(getBookIds());

export function versePlaceOf(name: unknown): VersePlace | null {
  const at = typeof name === 'string' ? PLACE.exec(name) : null;
  return at && BOOKS.has(at[1]) && Number(at[2]) > 0 && Number(at[3]) > 0 ? { book: at[1], chapter: Number(at[2]), verse: Number(at[3]) } : null;
}

/** The names as places, each once; null when there are more than `most`, or one is no place. */
export function versePlacesOf(names: unknown, most: number): VersePlace[] | null {
  if (!Array.isArray(names) || names.length > most) return null;
  const places = [...new Set(names)].map(versePlaceOf);
  return places.every((place): place is VersePlace => place !== null) ? places : null;
}

export const verseNameOf = ({ book, chapter, verse }: VersePlace): string => `${book} ${chapter}:${verse}`;

export async function verseTextOf({ book, chapter, verse }: VersePlace, bible: BibleId): Promise<string | null> {
  const raw = (await readBookText(book, bible)).chapters[chapter - 1]?.[verse - 1];
  return raw ? verseWords(raw) : null;
}
