import { getBookById } from '@/utils/bibleBooks';
import { readMarkedAt } from '@/utils/bibleMarkDays';
import { decodeBookMarks, type VerseMarks } from '@/utils/bibleMarks';
import { isBibleId, type BibleId } from '@/utils/bibles';
import { bookIdFromSlug, bookSlug } from '@/utils/bibleText';
import { toLocalDateOnlyKey } from '@/utils/dateOnly';
import { markdownPreviewText } from '@/utils/markdownUtils';
import { passagesIn, withNoteReferenceBibles, type Passage } from '@/utils/scriptureReferenceNumbering';

import { isParagraphComment } from '../commentParagraphs';

import type { StudyNote } from '@/models/models';
import type { AppLocale } from '@/utils/appLocale';

/*
 * WHAT THE PERSON DID IN THE BIBLE LATELY (the owner, 2026-12-25): he comes to church, wants to tell someone what he read,
 * and opens the app to remember it. One rule for Home's block and the Bible's "Recent": marks (underlines, the marker),
 * paragraphs, comments and analyses, gathered by day and chapter, the latest first. Reading alone leaves nothing here.
 *
 * A mark's day is `markedAt` (`utils/bibleMarkDays.ts`); a note's, its last change. Marks from before days were kept come
 * last, under no day: the book's own last change orders them but is not said as theirs. A mark lies on the words of its
 * translation, so a chapter marked in two translations is two entries.
 */
export type RecentLine = { id: string; at: string | null; verse: number } & (
  | { kind: 'marks'; marks: VerseMarks }
  | { kind: 'paragraph' | 'comment' | 'analysis'; text: string; passage: Passage }
);
export type RecentChapter = {
  key: string;
  bible: BibleId;
  book: string;
  chapter: number;
  /** The person's own day, "2026-12-24"; null — it was not recorded. */
  day: string | null;
  /** The latest moment, the order among entries. */
  at: string;
  /** In the order of the text. */
  lines: RecentLine[];
};

/** A `bibleMarks` document as it is stored. */
export type MarksDocument = { bible?: unknown; book?: unknown; verses?: unknown; markedAt?: unknown; updatedAt?: unknown };

const NOTE_KINDS: ReadonlySet<StudyNote['type']> = new Set(['comment', 'analysis']);
const moment = (value: unknown) => (typeof value === 'string' && !Number.isNaN(Date.parse(value)) ? value : null);
const time = (value: string | null) => (value ? Date.parse(value) : 0);
const bookOf = (value: unknown) => (typeof value === 'string' ? getBookById(value)?.id ?? bookIdFromSlug(bookSlug(value)) : undefined);

export function recentInBible(marks: readonly MarksDocument[], notes: readonly StudyNote[], locale: AppLocale): RecentChapter[] {
  const chapters = new Map<string, RecentChapter>();
  const add = (bible: BibleId, book: string, chapter: number, line: RecentLine, order: string | null) => {
    const day = toLocalDateOnlyKey(line.at);
    const key = [day ?? 'undated', bible, book, chapter].join('|');
    const entry = chapters.get(key) ?? { key, bible, book, chapter, day, at: '', lines: [] };
    entry.lines.push(line);
    if (time(order) > time(entry.at)) entry.at = order as string;
    chapters.set(key, entry);
  };

  for (const document of marks) {
    const { bible } = document, book = bookOf(document.book);
    if (!isBibleId(bible) || !book) continue;
    const moments = readMarkedAt(document.markedAt);
    for (const [place, verseMarks] of Object.entries(decodeBookMarks(document.verses))) {
      const [chapter, verse] = place.split(':').map(Number);
      const at = moments[`v${chapter}_${verse}`] ?? null;
      add(bible, book, chapter, { id: `marks:${place}`, kind: 'marks', at, verse, marks: verseMarks }, at ?? moment(document.updatedAt));
    }
  }

  for (const stored of notes) {
    if (!NOTE_KINDS.has(stored.type)) continue;
    const note = withNoteReferenceBibles(stored, locale);
    // It stands where it is written to: its first place (`utils/scriptureUsage.ts` reads a comment the same way).
    const reference = note.scriptureRefs?.[0];
    const passage = reference && passagesIn(reference, undefined)[0];
    const book = bookOf(reference?.book);
    if (!passage || !book || !isBibleId(reference?.bible)) continue;
    const kind = note.type === 'analysis' ? 'analysis' : isParagraphComment(passage, note.paragraph) ? 'paragraph' : 'comment';
    const at = moment(note.updatedAt) ?? moment(note.createdAt);
    const text = note.title?.trim() || markdownPreviewText(note.content ?? '');
    add(reference.bible, book, passage.chapter, { id: `note:${note.id}`, kind, at, verse: passage.fromVerse ?? 1, text, passage }, at);
  }

  const entries = [...chapters.values()];
  for (const entry of entries) entry.lines.sort((a, b) => a.verse - b.verse || Number(a.kind === 'marks') - Number(b.kind === 'marks'));
  return entries.sort((a, b) => Number(a.day === null) - Number(b.day === null) || time(b.at) - time(a.at) || a.chapter - b.chapter);
}

/** The last `count` things done in a chapter, still in the order of the text. */
export function latestLines(lines: readonly RecentLine[], count: number): RecentLine[] {
  if (lines.length <= count) return [...lines];
  const latest = new Set([...lines].sort((a, b) => time(b.at) - time(a.at)).slice(0, count));
  return lines.filter((line) => latest.has(line));
}
