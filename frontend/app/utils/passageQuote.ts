import { leadingReference } from '@/utils/bibleLink';
import { fetchBookText, type BookText } from '@/utils/bibleText';
import { passagesIn, versesHeldIn } from '@/utils/scriptureReferenceNumbering';
import { copiedPassageLine, passageCopyText, type CopyNames } from '@/utils/verseCopy';

import type { AppLocale } from '@/utils/appLocale';
import type { BibleId } from '@/utils/bibles';
import type { ScriptureRefShape } from '@/utils/scriptureReference';

/**
 * A PLACE AS A SERMON'S VERSE: the place and all its words, as the Bible's «Копировать» gives them
 * («Деян 19:21: "Когда же это совершилось…"»), or the place alone when its words are not at hand.
 *
 * One rule for every door that writes a sermon's verse from a place — «Выбрать из Библии», a note's
 * places in «Новая проповедь из этой заметки», a key passage the cut named — so a verse reads the same
 * whichever way it came. The owner, 31.10: «как будто скопировал из Библии и вставил».
 */
export type PassageQuote = {
  /** What goes into the verse field. */
  text: string;
  /** False when only the place could be written: its book did not load, or the text lacks a verse. */
  quoted: boolean;
};

export type PassageSelection = { reference: ScriptureRefShape; bible: BibleId };

/**
 * Whether a place is worth quoting into a verse: it names verses. A whole chapter, and a chapter range
 * the notes store with `fromVerse: 1` beside a `toChapter` (`pickVerseFromRefs`'s old reading), would put
 * chapters of text into one field — such a place is written as a reference.
 */
export function namesVerses(ref: ScriptureRefShape): boolean {
  return typeof ref.fromVerse === 'number' && ref.fromVerse > 0 && !storedChapterRange(ref);
}

/**
 * Two stored shapes carry a `toChapter` beside a verse. «1 Пар 1-9» is a chapter range kept with `fromVerse: 1`
 * and no last verse; «Ин 3:16–18» kept with a `toChapter` 4 is a run of verses, and there the verse wins
 * (`verseEndChapter`, `scriptureReferenceNumbering.ts`).
 */
function storedChapterRange(ref: ScriptureRefShape): boolean {
  return typeof ref.toChapter === 'number' && ref.toChapter !== ref.chapter
    && (ref.fromVerse === undefined || ref.fromVerse === 1) && ref.toVerse === undefined;
}

/**
 * A place as its author meant it. A chapter range is stored with `fromVerse: 1` beside its `toChapter`
 * («1 Пар 1-9»); read as it stands it would be verse 1:1, so the verse is dropped and the chapters stay.
 */
export function placeAsWritten<R extends ScriptureRefShape>(ref: R): R {
  return storedChapterRange(ref) ? { ...ref, fromVerse: undefined, toVerse: undefined } : ref;
}

/** The place alone, as «Копировать» names it in the Bible `bible` read: «Деян 19:21». Null when it names no chapter. */
export function passageLine(ref: ScriptureRefShape, bible: BibleId, names: CopyNames): string | null {
  const passages = passagesIn(ref, bible);
  return passages.length ? passages.map((passage) => copiedPassageLine(passage, names, bible, ref.book)).join('; ') : null;
}

/** Several places of one verse, one to a line, as a sermon's verse lists them («Евр 9:27: "…";\n1Кор 15:53: "…"»). */
const PLACES_APART = ';\n';

/**
 * The verse a place gives in the Bible `bible` read: `passagesIn` renumbers it there, its book's text is
 * fetched, and every verse it holds must be in that text — a cached book missing a verse writes the place
 * alone rather than a quote with a hole. Null when the place names no chapter.
 */
export async function quotePassage(
  ref: ScriptureRefShape,
  bible: BibleId,
  names: CopyNames,
  { fetchText = fetchBookText }: { fetchText?: (book: string, bible: BibleId) => Promise<BookText> } = {},
): Promise<PassageQuote | null> {
  // A gap in the reading Bible parts a place in two (King James Romans 16:24-27 is Synodal 14:24-26 and 16:24):
  // every part is quoted, none dropped.
  const passages = passagesIn(ref, bible);
  if (!passages.length) return null;
  const lines = passages.map((passage) => copiedPassageLine(passage, names, bible, ref.book));
  const bookText = await fetchText(ref.book, bible).catch(() => null);
  const verses = versesHeldIn(ref, bible);
  const complete = bookText && verses.length > 0
    && verses.every(({ chapter, verse }) => typeof bookText.chapters[chapter - 1]?.[verse - 1] === 'string');
  const quotes = complete ? passages.map((passage, index) => passageCopyText(bookText.chapters, passage, names, lines[index])) : [];
  return quotes.length && quotes.every(Boolean)
    ? { text: quotes.join(PLACES_APART), quoted: true }
    : { text: lines.join('; '), quoted: false };
}

/**
 * A VERSE WRITTEN AS TEXT — what a person typed and did not pick, or the key passage a note's cut named
 * («Деян 19:21», «Ион.1:2-4») — quoted when the whole text is one place that names verses. Read by
 * `leadingReference`, the reader of a sermon's verse, which takes every written form a note uses (the
 * Bible search's `readPlace` misses «Ион.1:2-4», measured 2026-12-05). Anything else — words of one's own,
 * a place followed by words, a whole chapter — stays exactly as written: nothing typed is replaced silently.
 */
export async function quoteWrittenPlace(
  text: string,
  { locale, written: writtenIn, bible, names, fetchText }: {
    locale: AppLocale;
    /** The language the text was written in, when known: «1Цар» is 1 Samuel in Russian and 1 Kings in Ukrainian. */
    written?: AppLocale | null;
    bible: BibleId;
    names: (book: string) => CopyNames;
    fetchText?: (book: string, bible: BibleId) => Promise<BookText>;
  },
): Promise<PassageQuote & { place: string | null }> {
  // A place in brackets, or with the mark that ended the sentence it was typed in, is still one place.
  const written = text.trim().replace(/[.,;!?]+$/u, '').replace(/^[([]([\s\S]*)[)\]]$/u, '$1').replace(/[.,;!?]+$/u, '').trim();
  const opening = written ? leadingReference(written, { locale, ...(writtenIn ? { written: writtenIn } : {}) }) : null;
  if (!opening || written.slice(opening.end).trim() || opening.rest?.length || !namesVerses(opening.reference)) {
    return { text, quoted: false, place: null };
  }
  const quote = await quotePassage(opening.reference, bible, names(opening.reference.book), { fetchText });
  const place = written.slice(0, opening.end);
  // Words not at hand: what was written stays, as written — not renamed into the reader's Bible.
  return quote?.quoted ? { ...quote, place } : { text, quoted: false, place: quote ? place : null };
}
