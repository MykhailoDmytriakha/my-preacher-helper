import { verseWords } from '@/utils/bibleText';
import { formatPassageNumbers } from '@/utils/scriptureReference';
import { chapterCount, verseCount } from '@/utils/versification';

import type { BibleId } from '@/utils/bibles';
import type { Passage } from '@/utils/scriptureReferenceNumbering';

/*
 * A VERSE TAKEN OUT OF THE BIBLE — the text a copy or a send carries, made from the verses themselves and never
 * from what the page shows around them (numbers, link chips, badges). The owner, 2026-10-27: a verse is copied
 * to make a sermon of it, to send it to someone as a wish, or to take a few verses while preparing. The place goes
 * first, then the words — the way a verse is cited in a sermon:
 *
 *   Ис 47:4: "Искупитель наш — Господь Саваоф имя Ему, Святый Израилев."
 *   Isa 47:4 (KJV): "As for our redeemer, the LORD of hosts is his name, the Holy One of Israel."
 *
 *   Рим 8:28–30:
 *   28 Притом знаем…
 *   29 Ибо кого Он предузнал…
 *
 * The quotation marks are the straight double ones in every language; quotation marks inside a verse stay as the
 * Bible has them. The Bible is named (its short mark, in parentheses after the place) only when it is not the Bible
 * of the interface's language — the same rule as every reference mark in the app. A quote looks whole: where the
 * words start in the middle of a sentence (a small letter, or a piece cut from a verse) it opens with «…», and where
 * they stop at a comma or are cut it ends with «…». The words of Scripture are never changed otherwise.
 */

export type CopyFormat = 'quote' | 'numbered';

/** One verse as it goes into a copy; a piece of a verse says on which side it was cut. */
export type VerseForCopy = { chapter: number; verse: number; words: string; cutStart?: boolean; cutEnd?: boolean };

/**
 * The book as the Bible's own language shortens it, and the Bible's short mark — present only where the Bible is not
 * the interface's own, so that a reader of that Bible would otherwise take the place for one in theirs.
 */
export type CopyNames = { book: string; mark?: string };

/** Verses go as a quote, one or several: the numbers are asked for in the bar (the owner, 2026-10-27). */
export const DEFAULT_COPY_FORMAT: CopyFormat = 'quote';

const ELLIPSIS = '…';

const inOrder = <T extends { chapter: number; verse: number }>(verses: readonly T[]): T[] => {
  const seen = new Map<string, T>();
  for (const verse of verses) seen.set(`${verse.chapter}:${verse.verse}`, verse);
  return [...seen.values()].sort((a, b) => a.chapter - b.chapter || a.verse - b.verse);
};

/** How many verses a chapter has, where the caller knows: a chapter's last verse is then followed by the next chapter's first. */
export type ChapterLength = (chapter: number) => number | undefined;

/** Verses that follow each other make one run; without `chapterLength` a run stays within its chapter. */
export function verseRuns<T extends { chapter: number; verse: number }>(verses: readonly T[], chapterLength?: ChapterLength): T[][] {
  const runs: T[][] = [];
  for (const verse of inOrder(verses)) {
    const run = runs[runs.length - 1];
    const last = run?.[run.length - 1];
    const follows = last && (last.chapter === verse.chapter
      ? last.verse + 1 === verse.verse
      : last.chapter + 1 === verse.chapter && verse.verse === 1 && chapterLength?.(last.chapter) === last.verse);
    if (follows) run.push(verse);
    else runs.push([verse]);
  }
  return runs;
}

/** «Рим 8:28», «Рим 8:28–30, 32», «Рим 8:38–39; 9:1–2». */
export function copiedPlace(book: string, verses: readonly { chapter: number; verse: number }[]): string {
  const chapters: string[] = [];
  let chapter: number | null = null;
  let parts: string[] = [];
  const close = () => { if (chapter !== null) chapters.push(`${chapter}:${parts.join(', ')}`); };
  for (const run of verseRuns(verses)) {
    const first = run[0];
    if (first.chapter !== chapter) {
      close();
      chapter = first.chapter;
      parts = [];
    }
    const last = run[run.length - 1];
    parts.push(last.verse === first.verse ? String(first.verse) : `${first.verse}–${last.verse}`);
  }
  close();
  return `${book} ${chapters.join('; ')}`;
}

/** The words of a run made to look whole where they start or stop in the middle of a sentence. */
function whole(words: string, cutStart: boolean, cutEnd: boolean): string {
  let text = words.replace(/\s+/g, ' ').trim();
  const opensMidSentence = cutStart || /^\p{Ll}/u.test(text);
  const stopsMidSentence = cutEnd || /[\p{L}\p{N},;:—–-]$/u.test(text);
  if (stopsMidSentence) text = `${text.replace(/[\s,;:—–-]+$/u, '')}${ELLIPSIS}`;
  return `${opensMidSentence ? ELLIPSIS : ''}${text}`;
}

/** «Рим 8:28–30», and «Isa 47:4 (KJV)» where the Bible must be named. */
export function copiedPlaceLine(verses: readonly Pick<VerseForCopy, 'chapter' | 'verse'>[], names: CopyNames): string {
  const place = copiedPlace(names.book, verses);
  return markedPlace(place, names);
}

function markedPlace(place: string, names: CopyNames): string {
  return names.mark ? `${place} (${names.mark})` : place;
}

/** One contiguous passage, including whole chapters, for fields that will read the citation back. */
export function copiedPassageLine(passage: CopiedPassage, names: CopyNames, bible: BibleId, book: string): string {
  // In a one-chapter book, a bare number names a verse. Write the bounds of a whole chapter explicitly.
  const singleChapter = passage.chapter === 1 && passage.toChapter === 1 && passage.fromVerse === undefined
    && chapterCount(bible, book) === 1;
  const reference = singleChapter ? { ...passage, fromVerse: 1, toVerse: verseCount(bible, book, 1) } : passage;
  const numbers = formatPassageNumbers(reference).replace(/(\d)-(?=\d)/g, '$1–');
  return markedPlace(`${names.book} ${numbers}`, names);
}

export function verseCopyText(verses: readonly VerseForCopy[], format: CopyFormat, names: CopyNames, chapterLength?: ChapterLength, passageLine?: string): string {
  const runs = verseRuns(verses, chapterLength);
  if (runs.length === 0) return '';
  const place = passageLine ?? copiedPlaceLine(verses, names);
  if (format === 'quote') {
    const body = runs
      .map((run) => whole(run.map((verse) => verse.words).join(' '), Boolean(run[0].cutStart), Boolean(run[run.length - 1].cutEnd)))
      // A gap between runs is said once: by the «…» the run before closes with, or by the one the next opens with.
      .map((text, index, all) => {
        if (index === 0) return text;
        const [closes, opens] = [all[index - 1].endsWith(ELLIPSIS), text.startsWith(ELLIPSIS)];
        return closes && opens ? text.slice(ELLIPSIS.length) : closes || opens ? text : `${ELLIPSIS} ${text}`;
      })
      .join(' ');
    return `${place}: "${body}"`;
  }
  const severalChapters = new Set(verses.map((verse) => verse.chapter)).size > 1;
  const lines = [`${place}:`];
  runs.forEach((run, index) => {
    if (index > 0) lines.push(ELLIPSIS);
    for (const verse of run) {
      const number = severalChapters ? `${verse.chapter}:${verse.verse}` : String(verse.verse);
      const words = verse.words.replace(/\s+/g, ' ').trim();
      lines.push(`${number} ${verse.cutStart ? ELLIPSIS : ''}${words}${verse.cutEnd ? ELLIPSIS : ''}`);
    }
  });
  return lines.join('\n');
}

/** A passage of a book: from a verse of one chapter to a verse of the same or a later one; a whole chapter has no verses. */
export type CopiedPassage = Passage;

/**
 * A passage as the reader's «Копировать» gives it — the place, then all its words, a chapter's end crossed —
 * made from the book's text (`chapters`: each chapter's verses as the Bible file has them). One rule for a link's
 * whole passage and for a new sermon's verse taken from an analysis (2026-10-31): «как будто я скопировал и вставил».
 */
export function passageCopyText(chapters: readonly (readonly string[])[], passage: CopiedPassage, names: CopyNames, passageLine?: string): string {
  const verses: VerseForCopy[] = [];
  for (let chapter = passage.chapter; chapter <= passage.toChapter; chapter += 1) {
    const all = chapters[chapter - 1] ?? [];
    const from = chapter === passage.chapter ? passage.fromVerse ?? 1 : 1;
    const to = chapter === passage.toChapter ? passage.toVerse ?? all.length : all.length;
    for (let verse = from; verse <= to && verse <= all.length; verse += 1) verses.push({ chapter, verse, words: verseWords(all[verse - 1]) });
  }
  return verseCopyText(verses, DEFAULT_COPY_FORMAT, names, (chapter) => chapters[chapter - 1]?.length, passageLine);
}
