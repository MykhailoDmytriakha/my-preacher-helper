import { getLocalizedAbbrev, getLocalizedBookName } from '@/utils/bibleBooks';
import { verseEndChapter, CANONICAL_BIBLE, passagesIn, referenceBibleFor, withStoredBible, type Passage } from '@/utils/scriptureReferenceNumbering';

import type { AppLocale } from '@/utils/appLocale';
import type { BibleId } from '@/utils/bibles';

/**
 * A SCRIPTURE REFERENCE AS TEXT — one reading of its shape, three faces.
 *
 * Eight functions used to do this, each with its own opinion: whether a verse beats a leftover
 * chapter range, whether "5:17-17" is a range, whether Psalm 23 of the King James is Psalm 22 in
 * a Russian Bible. They drifted exactly as copies do — the calendar printed
 * "Luke 5:17-26" under a note whose own chips read "Лк.5:17-26".
 *
 * The SHAPE is read once, here. What legitimately differs is only the FACE:
 *
 * - `short`     — "Лк.5:17-26". Chips, compact labels. The book abbreviated in the interface
 *                 language.
 * - `long`      — "От Луки 5:17-26". Text a person reads: cards, previews, search.
 * - `canonical` — "Luke 5:17-26". The stored English name in the King James numbering, for AI
 *                 prompts and anything a machine compares. Never shown as the interface's words.
 *
 * The NUMBERS are the reader's Bible's: a reference is kept in the Bible it was written in and
 * shown in the Bible of the interface's language by default. A reading surface can name the Bible
 * it displays: "Пс 50:12" in the Synodal Bible is "Пс.51:10" in the King James, even with a
 * Russian interface (`scriptureReferenceNumbering.ts`).
 */
export type ScriptureRefStyle = 'short' | 'long' | 'canonical';

export interface ScriptureRefShape {
  /** The Bible whose numbering the chapter and verses are in; absent on references written before it was kept. */
  bible?: BibleId;
  book: string;
  chapter?: number;
  toChapter?: number;
  fromVerse?: number;
  /** Exact verse-range endpoint; distinct from the legacy whole-chapter range toChapter. */
  endChapter?: number;
  toVerse?: number;
  /** The chapter `toVerse` stands in, for a run of verses past its chapter's end (`ScriptureReference.toVerseChapter`). */
  toVerseChapter?: number;
}

export interface ScriptureRefFormat {
  /**
   * The interface language. Omitted for `short`, the book is abbreviated in Russian — the
   * behaviour the app has always had for a missing locale.
   */
  locale?: AppLocale;
  style?: ScriptureRefStyle;
  /**
   * The Bible whose numbers to print, where the reference stands over that Bible's text: the verse
   * window reads in the Bible the device chose, so its title is "Пс.23" over the King James text a
   * Russian reader opened, as the Bible page names it. Omitted, the Bible of the interface's language.
   * The canonical face ignores it.
   */
  bible?: BibleId;
}

function bookFor(book: string, { locale, style = 'short' }: ScriptureRefFormat): string {
  if (style === 'canonical') return book;
  if (style === 'long') return getLocalizedBookName(book, locale ?? 'en');
  return getLocalizedAbbrev(book, locale ?? 'ru');
}

/**
 * The reference in the Bible it is read in: the canonical face in the King James, the others in
 * the Bible named for the text beside it, else the Bible of the interface's language, and with
 * neither as it was written. A reference that does not name its Bible is read the way the interface
 * typed it before Bibles were kept. A verse wins over a chapter range left beside it — old data
 * carries both.
 */
function inReadersBible(ref: ScriptureRefShape, { locale, style = 'short', bible }: ScriptureRefFormat): Passage[] {
  if (style === 'canonical') return passagesIn(ref, CANONICAL_BIBLE);
  if (!locale) return passagesIn(ref, bible);
  return passagesIn(withStoredBible(ref, locale), bible ?? referenceBibleFor(locale));
}

/** "5", "9-10", "5:17", "5:17-26", "9:19-10:4". */
export function formatPassageNumbers({ chapter, toChapter, fromVerse, toVerse }: Passage): string {
  if (fromVerse === undefined) return toChapter !== chapter ? `${chapter}-${toChapter}` : String(chapter);
  if (toChapter !== chapter) return `${chapter}:${fromVerse}-${toChapter}:${toVerse}`;
  return toVerse !== undefined && toVerse !== fromVerse ? `${chapter}:${fromVerse}-${toVerse}` : `${chapter}:${fromVerse}`;
}

export function formatScriptureReference(stored: ScriptureRefShape, format: ScriptureRefFormat = {}): string {
  const book = bookFor(stored.book, format);
  if (stored.chapter === undefined) return book;

  // The short face glues the book to the chapter ("Лк.5"); the other two read as prose. A reference
  // a gap parts in the reader's Bible names every piece: "К Римлянам 14:24-26, 16:24".
  const joint = (format.style ?? 'short') === 'short' ? '.' : ' ';
  return `${book}${joint}${inReadersBible(stored, format).map(formatPassageNumbers).join(', ')}`;
}

/**
 * Several references as one line, or `undefined` when there is nothing to say — so a caller can
 * write `formatted ?? fallback` instead of testing for an empty string.
 */
export function formatScriptureReferences(
  refs: readonly ScriptureRefShape[] | undefined | null,
  format: ScriptureRefFormat & { limit?: number; separator?: string } = {}
): string | undefined {
  const { limit, separator = '; ', ...face } = format;
  const chosen = limit === undefined ? refs ?? [] : (refs ?? []).slice(0, limit);
  const parts = chosen.map((ref) => formatScriptureReference(ref, face)).filter(Boolean);
  return parts.length > 0 ? parts.join(separator) : undefined;
}

/**
 * WHAT A SEARCH MAY MATCH A REFERENCE BY — the forms a person can see, lowercased.
 *
 * The studies list searched the spelled-out name with the STORED Psalm number, while its own
 * cards displayed the renumbered one; the sermon's note picker searched the abbreviation. So
 * "Псалтирь 22", read straight off a card, did not find that card. Both forms are offered here,
 * both renumbered the way the reader's Bible numbers them, and every search uses this.
 */
export function scriptureReferenceSearchText(ref: ScriptureRefShape, locale: AppLocale): string {
  const short = formatScriptureReference(ref, { locale, style: 'short' });
  const long = formatScriptureReference(ref, { locale, style: 'long' });
  return `${short} ${long}`.toLowerCase();
}

/**
 * Everything a study note is found by, lower-cased — its references as the card shows them, both
 * forms (BUG-20260927-study-search-drops-by-short-reference: a hand-built full-name-only text
 * dropped a note the person searched for by the abbreviation on its card).
 */
export function studyNoteSearchText(
  note: { title?: string; content?: string; tags?: readonly string[]; scriptureRefs?: readonly ScriptureRefShape[] },
  locale: AppLocale
): string {
  const refs = (note.scriptureRefs ?? []).map((ref) => `${scriptureReferenceSearchText(ref, locale)} ${storedNumberingSearchText(ref, locale)}`).join(' ');
  return `${note.title ?? ''} ${note.content ?? ''} ${(note.tags ?? []).join(' ')} ${refs}`.toLowerCase();
}

/**
 * EXACTLY the text this search matched before it learned the displayed forms: the full name with
 * the STORED chapter number, as the pre-filter used to build it (missing parts included, so a
 * search that found a note before still does). The stored numbers are those of the Bible the
 * reference was written in, and may differ from the ones shown; the number a person knows must still find it.
 */
function storedNumberingSearchText(ref: ScriptureRefShape, locale: AppLocale): string {
  const ending = verseEndChapter(ref);
  return `${getLocalizedBookName(ref.book, locale)} ${ref.chapter}:${ref.fromVerse}${ending !== undefined && ending !== ref.chapter ? `-${ending}:${ref.toVerse}` : ref.toVerse ? '-' + ref.toVerse : ''}`;
}
