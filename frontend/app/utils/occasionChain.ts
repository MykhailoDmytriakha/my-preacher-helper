import { namesAPlace } from '@/utils/bibleLink';
import { parseReferenceText } from '@/utils/scriptureReferenceParser';
import { normalizeScriptureDashes, SCRIPTURE_RANGE_DASHES } from '@/utils/scriptureReferenceSyntax';

import type { OwnPlaceRef } from '@/hooks/useOccasionPlaces';
import type { AppLocale } from '@/utils/appLocale';
import type { BibleId } from '@/utils/bibles';

/** The longest chain a document keeps (`resourceSchemas.ts`, `occasionPlaces.refs` — the engine test ties the two). */
export const CHAIN_PLACES_MAX = 50;

/**
 * A CHAIN OF PLACES — the word for the occasion's place that is several passages read in order
 * (the owner, 2026-11-28: «первый, второй, третий — в связке дают красивую картину»; Евр 9:27 and
 * 1 Кор 15:53 for a funeral). A plain place is a chain of one.
 *
 * Typed, a chain is the places separated by semicolons, the way a reader of the Bible lists them
 * («Евр 9:27; 1 Кор 15:53»); a place written without its book belongs to the book before it
 * («Ин 3:16; 5:24», «Ин 3:16; 4»), as the app reads lists elsewhere (`utils/bibleLink`). Each place is read in
 * the Bible the pastor writes in and must be one that Bible has (`namesAPlace`).
 */

/**
 * A typed place as the field reads it: closing signs dropped («Ин 4 - 22,» is «Ин 4 - 22») and every dash written
 * as «-» before the chain resolves each part and its short list syntax.
 */
const fieldText = (typed: string): string => normalizeScriptureDashes(typed.trim().replace(/[\s.,;:!?]+$/u, ''));

/** One typed place as kept: the Bible written in, the chapter required, a run of whole chapters keeping its end. */
export function readTypedPlace(typed: string, bible: BibleId, locale: AppLocale): OwnPlaceRef | null {
  typed = fieldText(typed);
  const parsed = parseReferenceText(typed, { locale });
  if (!parsed?.book || !parsed.chapter) return null;
  const place = { ...parsed, bible, chapter: parsed.chapter } as OwnPlaceRef;
  // A place this Bible has, every end of it: "Ин 3:16-999" names no place (`namesAPlace`, the reader's own rule).
  if (!namesAPlace(place)) return null;
  return {
    bible, book: place.book, chapter: place.chapter,
    ...(place.fromVerse !== undefined && { fromVerse: place.fromVerse }),
    ...(place.toVerse !== undefined && { toVerse: place.toVerse }),
    ...(place.endChapter !== undefined && { endChapter: place.endChapter }),
    // "Мф 5-7": a run of whole chapters keeps its end (Codex review, 2026-11-10).
    ...(place.toChapter !== undefined && place.toChapter !== place.chapter && { toChapter: place.toChapter }),
  };
}

/**
 * What follows a book's name in a typed place — every number and sign after it, «3:16», «3 16», «4 - 5» —
 * dropped to find the book: «Ин 3 16» is the book «Ин», never «Ин 3» (Codex acceptance, 2026-11-28).
 */
// The dashes first in the class: after «,» a «-» would make a range of letters.
const NUMBERS_AT_END = new RegExp(`[${SCRIPTURE_RANGE_DASHES}\\s\\d:.,]+$`, 'u');
/**
 * A place written without its book — only numbers: a chapter and its verses («5:24»), a whole chapter («4») or a run
 * of them («4-5»); after a semicolon the numbers are a chapter of the book before, as the app reads lists elsewhere
 * (`utils/bibleLink`, Codex acceptance 2026-11-28: «Ин 3:16; 4» is John 4).
 */
const WITHOUT_BOOK = new RegExp(`^\\d+(?:\\s*[:.,]\\s*\\d+)?(?:\\s*[${SCRIPTURE_RANGE_DASHES}]\\s*\\d+(?:\\s*[:.]\\s*\\d+)?)?\\.?$`, 'u');

/**
 * A typed line as a chain: every place it names, in order, and the parts that name none — said to
 * the pastor rather than dropped. Empty parts between semicolons are nothing.
 */
export function readTypedChain(typed: string, bible: BibleId, locale: AppLocale): { places: OwnPlaceRef[]; unread: string[] } {
  const places: OwnPlaceRef[] = [];
  const unread: string[] = [];
  let book = '';
  for (const part of typed.split(/[;\n]+/u).map((piece) => piece.trim()).filter(Boolean)) {
    // A part of numbers alone belongs to the book before — read as the field reads it, closing signs dropped — and
    // with no book before it is no place: never «2 - 3» as 2 Samuel 3 (a check over every form, 2026-11-28).
    const withoutBook = WITHOUT_BOOK.test(fieldText(part));
    const place = withoutBook ? (book ? readTypedPlace(`${book} ${part}`, bible, locale) : null) : readTypedPlace(part, bible, locale);
    if (!place) { unread.push(part); continue; }
    places.push(place);
    // The book as written, for a next place that leaves it out: "1 Кор 15:53" → "1 Кор".
    const written = part.replace(NUMBERS_AT_END, '').trim();
    if (written && !withoutBook) book = written;
  }
  return { places, unread };
}

/** Words to look for in the Bible: a part that names no place, with letters and no numbers — «что Бог сочетал». */
export function searchableWords(part: string | undefined): string | null {
  const words = part?.trim() ?? '';
  return words && /\p{L}{3}/u.test(words) && !/\d/u.test(words) ? words : null;
}

/**
 * The typed line after a place was chosen in the Bible (`AddPlaceForm`): the words it was found by give way to it, in
 * their turn; with no words it joins the end, a chain in the order the places were chosen. A place written after the
 * words without its book leaned on the book written before them, and keeps that book in words — the chosen place must
 * not lend it its own: «Ин 3:16; что Бог сочетал; 5:24» → «Ин 3:16; Мк.10:9; Ин 5:24», never Мк 5:24 (Codex review,
 * 2026-11-29). `chosen` is written as the app names a place («Мк.10:9»), which this field reads back as that place.
 */
export function withChosenPlace(typed: string, chosen: string, words: string | null, bible: BibleId, locale: AppLocale): string {
  const parts = typed.split(/[;\n]+/u).map((piece) => piece.trim()).filter(Boolean);
  const at = words ? parts.lastIndexOf(words.trim()) : -1;
  if (at < 0) return [...parts, chosen].join('; ');
  let book = '';
  return parts.map((part, index) => {
    if (index === at) return chosen;
    const withoutBook = WITHOUT_BOOK.test(fieldText(part));
    const written = withoutBook && index > at && book ? `${book} ${part}` : part;
    if (!withoutBook && readTypedPlace(part, bible, locale)) book = part.replace(NUMBERS_AT_END, '').trim() || book;
    return written;
  }).join('; ');
}

/** The longest chain whose label names every place; a longer one names its first two and how many more. */
export const CHAIN_LABEL_NAMES = 3;

/** A chain's label in parts: the names it shows and how many it leaves for «… ещё N» (none when all fit). */
export function chainLabelParts(names: readonly string[]): { shown: string; more: number } {
  if (names.length <= CHAIN_LABEL_NAMES) return { shown: names.join('; '), more: 0 };
  return { shown: names.slice(0, 2).join('; '), more: names.length - 2 };
}
