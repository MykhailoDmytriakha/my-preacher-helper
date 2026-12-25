import { isBibleId, type BibleId } from '@/utils/bibles';
import { verseEndChapter, versesHeldIn } from '@/utils/scriptureReferenceNumbering';
import { chapterCount, verseCount } from '@/utils/versification';

import type { ScriptureReference } from '@/models/models';
import type { PickedPassage } from '@/utils/passagePick';
import type { ScriptureRefShape } from '@/utils/scriptureReference';

/** A verse of one book: chapter and verse in the Bible it is counted in. */
export type VerseSpot = { chapter: number; verse: number };

/** How far the list of chapters reaches each way: five up and five down (the owner, 2026-10-28). */
export const NEIGHBOUR_REACH = 5;

/** A book's verses in one line, by the counts of its Bible: a verse's place in the book and back, with no text needed. */
export type VerseLine = { count: number; indexOf: (at: VerseSpot) => number; at: (index: number) => VerseSpot };

export function verseLine(bible: BibleId, book: string): VerseLine {
  const starts = [0];
  for (let chapter = 1; chapter <= chapterCount(bible, book); chapter += 1) starts.push(starts[chapter - 1] + verseCount(bible, book, chapter));
  const count = starts[starts.length - 1];
  return {
    count,
    indexOf: ({ chapter, verse }) => starts[chapter - 1] + verse - 1,
    at: (index) => {
      const inside = Math.max(0, Math.min(count - 1, index));
      const chapter = starts.findIndex((start) => start > inside);
      return { chapter, verse: inside - starts[chapter - 1] + 1 };
    },
  };
}

/** A passage chosen as a comment's place, in the reader's text or on the ruler: one verse as before, a run with its last verse — past its chapter, with the chapter that verse stands in. */
export function passageReference(passage: PickedPassage, book: string, bible: BibleId, id: string): ScriptureReference {
  const run = passage.toChapter !== passage.chapter
    ? { toVerseChapter: passage.toChapter, toVerse: passage.toVerse }
    : passage.toVerse !== passage.fromVerse ? { toVerse: passage.toVerse } : {};
  return { id, bible, book, chapter: passage.chapter, fromVerse: passage.fromVerse, ...run };
}

/** The chapters around a chapter: `reach` up and down, the chapter itself among them, inside the book. */
export function chaptersAround(bible: BibleId, book: string, chapter: number, reach = NEIGHBOUR_REACH): number[] {
  const first = Math.max(1, chapter - reach);
  const last = Math.min(chapterCount(bible, book), chapter + reach);
  return Array.from({ length: Math.max(0, last - first + 1) }, (_, index) => first + index);
}

type RunPastChapter = ScriptureRefShape & { chapter: number; fromVerse: number; toVerse: number };

/**
 * Where a run past its chapter's end (a comment's paragraph over «Глава 5») ends once moved: it keeps its count of verses,
 * over a seam again if need be — cut only at the book's end.
 */
function movedRun(ref: RunPastChapter, bible: BibleId, book: string, to: { chapter: number; verse: number }): { toVerse?: number; endChapter?: number; toVerseChapter?: number } {
  // Its count of verses as the run is read everywhere (`scriptureReferenceNumbering`), in the Bible it is written in (Codex
  // review r3: counted in the place's Bible, Synodal Psalm 9:38–10:2 was two verses in the King James).
  const source = isBibleId(ref.bible) ? ref.bible : bible;
  const count = versesHeldIn({ ...ref, bible: source }, source).length;
  let end = { chapter: to.chapter, verse: to.verse + count - 1 };
  while (end.verse > verseCount(bible, book, end.chapter) && end.chapter < chapterCount(bible, book)) end = { chapter: end.chapter + 1, verse: end.verse - verseCount(bible, book, end.chapter) };
  const last = Math.min(end.verse, verseCount(bible, book, end.chapter));
  if (end.chapter > to.chapter) return { toVerse: last, ...(ref.endChapter !== undefined ? { endChapter: end.chapter } : { toVerseChapter: end.chapter }) };
  return last > to.verse ? { toVerse: last } : {};
}

/**
 * A reference moved to another place keeps what it covers, and only its place changes: Isaiah 40:29–31 moved to 41:2 is
 * 41:2–4, chapters 40–41 moved to 43 are 43–44 — cut at the chapter's or the book's end. Its book is the place's, its Bible
 * the one the place is counted in; its id stays, so the same reference has moved.
 */
export function movedReference<T extends ScriptureRefShape>(ref: T, bible: BibleId, book: string, to: { chapter: number; verse?: number }): T {
  const { toChapter: _toChapter, fromVerse: _fromVerse, toVerse: _toVerse, toVerseChapter: _toVerseChapter, endChapter: _endChapter, ...rest } = ref;
  if (to.verse !== undefined && ref.chapter !== undefined && ref.fromVerse !== undefined && ref.toVerse !== undefined && (verseEndChapter(ref) ?? ref.chapter) > ref.chapter) {
    return { ...rest, bible, book, chapter: to.chapter, fromVerse: to.verse, ...movedRun(ref as RunPastChapter, bible, book, { chapter: to.chapter, verse: to.verse }) } as T;
  }
  if (to.verse !== undefined) {
    const span = ref.fromVerse !== undefined && ref.toVerse !== undefined ? Math.max(0, ref.toVerse - ref.fromVerse) : 0;
    const end = Math.min(verseCount(bible, book, to.chapter), to.verse + span);
    return { ...rest, bible, book, chapter: to.chapter, fromVerse: to.verse, ...(end > to.verse ? { toVerse: end } : {}) } as T;
  }
  const span = ref.chapter !== undefined && ref.toChapter !== undefined ? Math.max(0, ref.toChapter - ref.chapter) : 0;
  const end = Math.min(chapterCount(bible, book), to.chapter + span);
  return { ...rest, bible, book, chapter: to.chapter, ...(end > to.chapter ? { toChapter: end } : {}) } as T;
}
