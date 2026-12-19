import { detectTextLocale, textLanguage, type AppLocale } from '@/utils/appLocale';
import { bibleForLocale, isBibleId, type BibleId } from '@/utils/bibles';
import { chapterCount, originalCoverageOverlaps, placesIn, verseCount, type VersePlace } from '@/utils/versification';

import type { ScriptureRefShape } from '@/utils/scriptureReference';

/**
 * WHICH BIBLE A REFERENCE IS NUMBERED BY.
 *
 * A reference is kept the way it was written, with the Bible it was written in (`bible`), and read
 * in the Bible of whoever reads it: "Пс 50:12" written by the Synodal is "Ps 51:10" in the King
 * James, the same verse ("Create in me a clean heart"). The mapping is `utils/versification`,
 * through the Hebrew and Greek original, so a new Bible needs no table to every other. Nothing
 * here looks at the interface language except to name the Bible a person writes in.
 */

/** The Bible a person writes and reads references in: the one in the interface's language. */
export const referenceBibleFor = (locale: AppLocale): BibleId => bibleForLocale(locale);

/** The Bible AI prompts and machine comparison read references in, with the English book names. */
export const CANONICAL_BIBLE: BibleId = 'kjv';

/**
 * How references were kept before they knew their Bible: a Russian or Ukrainian Psalm chapter
 * moved up by one for Psalms 9–146 and the verses left as typed, so "Пс 50:12" was kept as
 * Psalms 51:12 and "Пс 147" as Psalms 148. This undoes the move; it is the old rule's own inverse,
 * not a numbering of any Bible, and 148 stays 148 because the old rule sent Psalms 147 and 148 there.
 */
const typedPsalmChapter = (stored: number): number => (stored >= 10 && stored <= 147 ? stored - 1 : stored);

/**
 * A reference written before references knew their Bible. It was typed in the interface's
 * language and kept with that one change (`typedPsalmChapter`). Read back in the Bible it was
 * typed in, Russian and Ukrainian get the chapter they typed again; an English one is the King
 * James as it stands. A reference that names its Bible is returned as is.
 */
export function withStoredBible<T extends ScriptureRefShape>(ref: T, typedIn: AppLocale): T {
  if (isBibleId(ref.bible)) return ref;
  const bible = referenceBibleFor(typedIn);
  if (typedIn === 'en' || ref.book !== 'Psalms') return { ...ref, bible };
  return {
    ...ref,
    bible,
    ...(ref.chapter !== undefined ? { chapter: typedPsalmChapter(ref.chapter) } : {}),
    ...(ref.toChapter !== undefined ? { toChapter: typedPsalmChapter(ref.toChapter) } : {}),
    ...(ref.endChapter !== undefined ? { endChapter: typedPsalmChapter(ref.endChapter) } : {}),
    ...(ref.toVerseChapter !== undefined ? { toVerseChapter: typedPsalmChapter(ref.toVerseChapter) } : {}),
  };
}

type NoteText = { title?: string; content?: string; type?: string; scriptureRefs?: readonly ScriptureRefShape[] };

/**
 * The language a note's old references were typed in: the language its author's interface speaks
 * (the owner, 2026-10-17: "a Ukrainian interface — the Ukrainian Bible"). The old picker and quick
 * input moved a Psalm by it, and it names the Bible a person uses — the one their new references
 * are numbered by. In the app a note is read by its author alone, so the screen's language is theirs;
 * the server gets it with the author's request (`APP_LANGUAGE_HEADER`), a public link from when it was
 * made. Where it is not known (a link made before, a request without it), the language of the note's
 * words, and English for a note with none. A note whose old references the AI took from Russian words
 * under an English interface reads one Psalm off: the AI moved them by the words, the picker by the
 * interface.
 */
export function noteLanguage(note: Pick<NoteText, 'title' | 'content'>, author?: AppLocale): AppLocale {
  if (author) return author;
  const text = `${note.title ?? ''} ${note.content ?? ''}`;
  return /\p{L}/u.test(text) ? detectTextLocale(text) : 'en';
}

/**
 * The language a note's own words are written in, for text the AI wrote about them (the cutter's key passage). The letters
 * decide when they say (`textLanguage`). A short Cyrillic note may carry none of the letters that tell Ukrainian from
 * Russian; there its reader's interface is the best witness (the owner, 2026-10-17: "a Ukrainian interface — the Ukrainian
 * Bible"), and only an English interface leaves it Russian as before (BUG-20261205-note-verse-field-edges).
 */
export function noteWrittenLanguage(note: Pick<NoteText, 'title' | 'content'>, interfaceLocale?: AppLocale): AppLocale {
  const text = `${note.title ?? ''} ${note.content ?? ''}`;
  const known = textLanguage(text);
  if (known) return known;
  if (/\p{Script=Cyrillic}/u.test(text) && (interfaceLocale === 'uk' || interfaceLocale === 'ru')) return interfaceLocale;
  return noteLanguage(note);
}

/**
 * An analysis written before `toVerseChapter` kept a run past its chapter's end in `toChapter` (`useAnalysisNote`). An
 * analysis is always one run of verses written by its own screen — never a chapter range left beside a verse — so there
 * `toChapter` is the chapter its last verse stands in (BUG-20261031-verse-run-across-chapter-cut).
 */
function olderAnalysisRun<T extends ScriptureRefShape>(ref: T): T {
  const { chapter, toChapter, fromVerse, toVerse, toVerseChapter } = ref;
  const past = chapter !== undefined && toChapter !== undefined && toChapter > chapter && fromVerse !== undefined && toVerse !== undefined;
  return past && ref.endChapter === undefined && toVerseChapter === undefined ? { ...ref, toVerseChapter: toChapter } : ref;
}

/**
 * A note as it is read: every reference names its Bible, and an older analysis's run past its chapter says so
 * (`olderAnalysisRun`). Done once where a note comes out of storage — the screens, the server routes and the public link
 * all read through it — so no screen meets a reference without one. The note is returned unchanged when nothing is old.
 */
export function withNoteReferenceBibles<T extends NoteText>(note: T, author?: AppLocale): T {
  const refs = note.scriptureRefs;
  if (!refs?.length) return note;
  const runs = note.type === 'analysis' ? refs.map(olderAnalysisRun) : refs;
  if (runs.every((ref, index) => ref === refs[index] && isBibleId(ref.bible))) return note;
  let typedIn: AppLocale | undefined;
  return { ...note, scriptureRefs: runs.map((ref) => (isBibleId(ref.bible) ? ref : withStoredBible(ref, (typedIn ??= noteLanguage(note, author))))) };
}

const withoutPlace = <T extends ScriptureRefShape>(ref: T): T => {
  const rest = { ...ref };
  delete rest.chapter;
  delete rest.toChapter;
  delete rest.endChapter;
  delete rest.fromVerse;
  delete rest.toVerse;
  delete rest.toVerseChapter;
  return rest;
};

/**
 * The chapter a run of verses ends in: explicit `endChapter`, the compatible stored `toVerseChapter`, then its own — a comment's paragraph or an
 * analysis over a chapter's seam (Еф 4:31–5:2, case 2026-10-12-block-diagram, phase 9; BUG-20261031-verse-run-across-
 * chapter-cut). Never `toChapter`: older references carry a chapter range left beside their verses ("Ин 3:16–18" kept
 * with a `toChapter` 4), and there, as everywhere, the verse wins.
 */
export function verseEndChapter(ref: ScriptureRefShape): number | undefined {
  return ref.endChapter ?? ref.toVerseChapter ?? ref.chapter;
}

/** Every verse the reference covers in its own Bible, in order. */
function versesOf(bible: BibleId, ref: ScriptureRefShape & { chapter: number }): VersePlace[] {
  const { book, chapter } = ref;
  if (ref.fromVerse !== undefined) {
    const endChapter = verseEndChapter(ref) ?? ref.chapter;
    if (!Number.isSafeInteger(chapter) || !Number.isSafeInteger(endChapter) || chapter < 1
      || endChapter < chapter || endChapter > chapterCount(bible, book)
      || !Number.isSafeInteger(ref.fromVerse) || ref.fromVerse < 1
      || ref.fromVerse > verseCount(bible, book, chapter)) return [];
    if ((ref.endChapter !== undefined || ref.toVerseChapter !== undefined) && (ref.toVerse === undefined || !Number.isSafeInteger(ref.toVerse)
      || ref.toVerse < 1 || ref.toVerse > verseCount(bible, book, endChapter)
      || (endChapter === chapter && ref.toVerse < ref.fromVerse))) return [];
    const held: VersePlace[] = [];
    for (let c = chapter; c <= endChapter; c += 1) {
      const first = c === chapter ? ref.fromVerse : 1;
      const last = c === endChapter ? Math.min(ref.toVerse ?? ref.fromVerse, verseCount(bible, book, c)) : verseCount(bible, book, c);
      for (let verse = first; verse <= last; verse += 1) held.push({ book, chapter: c, verse });
    }
    return held;
  }
  // A range is read up to the book's last chapter: "Откр 22-999999999999" is not a billion chapters to walk.
  const last = Math.min(ref.toChapter ?? chapter, chapterCount(bible, book));
  const chapters = Array.from({ length: Math.max(1, last - chapter + 1) }, (_, i) => chapter + i);
  return chapters.flatMap((c) => Array.from({ length: verseCount(bible, book, c) }, (_, i) => ({ book, chapter: c, verse: i + 1 })));
}

/** The verses that hold the given verses in another Bible, each once, in order — none dropped. */
export function versesThere(to: BibleId, from: BibleId, verses: VersePlace[]): VersePlace[] {
  return [...new Map(verses.flatMap((place) => placesIn(to, from, place)).map((place) => [place.chapter * 1_000 + place.verse, place])).entries()]
    .sort(([a], [b]) => a - b)
    .map(([, place]) => place);
}

/**
 * Every verse the reference covers, as the Bible `to` numbers them, in order: "Пс 50:12" of the
 * Synodal is Ps 51:10 in the King James, a whole Psalm keeps all its verses across the renumbering,
 * King James Romans 16:24-27 is Synodal 14:24-26 and 16:24, and — as everywhere — a verse wins over
 * a chapter range left beside it. A reference with no Bible or no chapter covers nothing.
 */
export function versesHeldIn(ref: ScriptureRefShape, to: BibleId): VersePlace[] {
  const from = ref.bible;
  if (!isBibleId(from) || ref.chapter === undefined) return [];
  const verses = versesOf(from, { ...ref, chapter: ref.chapter });
  return from === to ? verses : versesThere(to, from, verses);
}

/** Overlap without rounding both references to the verses of the same third Bible. */
export function scriptureReferencesOverlapInOriginal(a: ScriptureRefShape, b: ScriptureRefShape): boolean {
  if (a.book !== b.book || !isBibleId(a.bible) || !isBibleId(b.bible)) return false;
  if (a.chapter === undefined || b.chapter === undefined) return true;
  return originalCoverageOverlaps(a.bible, versesHeldIn(a, a.bible), b.bible, versesHeldIn(b, b.bible));
}

/** An explicit overlap, across translations too; naming a book whole includes its passages. */
export function scriptureReferencesOverlap(a: ScriptureRefShape, b: ScriptureRefShape): boolean {
  if (a.book !== b.book || !isBibleId(a.bible) || !isBibleId(b.bible)) return false;
  if (a.chapter === undefined || b.chapter === undefined) return true;
  const held = new Set(versesHeldIn(a, CANONICAL_BIBLE).map(place => `${place.chapter}:${place.verse}`));
  return versesHeldIn(b, CANONICAL_BIBLE).some(place => held.has(`${place.chapter}:${place.verse}`));
}

/**
 * A passage is one contiguous interval, with exact first/last verses or whole chapters. A stored
 * `endChapter` span keeps its ending chapter; conversion may return several passages when a gap
 * separates its verses (King James Romans 16 maps to Synodal chapters 14 and 16). This projection
 * is printed and compared, never stored.
 */
export type Passage = { chapter: number; toChapter: number; fromVerse?: number; toVerse?: number };

/** Two passages of one book name the same interval when their endpoints match. */
export function samePassage(a: Passage, b: Passage): boolean {
  return a.chapter === b.chapter && a.fromVerse === b.fromVerse && a.toChapter === b.toChapter && a.toVerse === b.toVerse;
}

/** The passage a reference names as it is written: verses, on into a later chapter where `toVerseChapter` says so (`verseEndChapter`). */
function passageAsWritten(ref: ScriptureRefShape & { chapter: number }): Passage {
  if (ref.fromVerse !== undefined) return { chapter: ref.chapter, toChapter: verseEndChapter(ref) ?? ref.chapter, fromVerse: ref.fromVerse, toVerse: ref.toVerse ?? ref.fromVerse };
  return { chapter: ref.chapter, toChapter: ref.toChapter ?? ref.chapter };
}

/**
 * What the reference covers in the Bible `to`, as passages in order — one, unless a gap parts its
 * verses there: King James Romans 16:24-27 is Synodal 14:24-26 and 16:24. A whole chapter stays whole
 * where it is whole there (Пс 22 → Ps 23, Пс 9 → Ps 9-10) and becomes its verses where it is a part
 * (Пс 114 → Ps 116:1-9). With no Bible to read it in, no Bible of its own, the same Bible, or a place
 * its Bible lacks, it is the passage as written; with no chapter, nothing.
 */
export function passagesIn(ref: ScriptureRefShape, to: BibleId | undefined): Passage[] {
  if (ref.chapter === undefined) return [];
  const written = passageAsWritten({ ...ref, chapter: ref.chapter });
  const from = ref.bible;
  if (!to || !isBibleId(from) || from === to) return [written];
  const held = versesHeldIn(ref, to);
  if (!held.length) return [written];

  const { book } = ref;
  const follows = (prev: VersePlace, next: VersePlace) => (next.chapter === prev.chapter
    ? next.verse === prev.verse + 1
    : next.chapter === prev.chapter + 1 && next.verse === 1 && prev.verse === verseCount(to, book, prev.chapter));
  const runs: VersePlace[][] = [];
  held.forEach((place, i) => {
    if (i > 0 && follows(held[i - 1], place)) runs.at(-1)!.push(place);
    else runs.push([place]);
  });
  return runs.map((run) => {
    const start = run[0];
    const end = run.at(-1)!;
    const whole = ref.fromVerse === undefined && start.verse === 1 && end.verse === verseCount(to, book, end.chapter);
    return whole
      ? { chapter: start.chapter, toChapter: end.chapter }
      : { chapter: start.chapter, toChapter: end.chapter, fromVerse: start.verse, toVerse: end.verse };
  });
}

/**
 * The verses that hold the reference there, kept to one chapter or to adjacent ones — what the stored
 * shape can say. When a gap parts them, the chapter holding most of them is kept: Romans 16 of the
 * King James is Romans 16 of the Synodal, its last three verses standing there in chapter 14 —
 * "Romans 14-16" would name chapter 15, which the reference never touched.
 */
function versesNameable(held: VersePlace[]): VersePlace[] {
  const chapters = [...new Set(held.map((place) => place.chapter))];
  if (chapters.every((chapter, i) => i === 0 || chapter === chapters[i - 1] + 1)) return held;
  const count = (chapter: number) => held.filter((place) => place.chapter === chapter).length;
  const main = chapters.reduce((best, chapter) => (count(chapter) > count(best) ? chapter : best));
  return held.filter((place) => place.chapter === main);
}

/**
 * The same reference in another Bible, in the stored shape — for a form that edits it (the picker).
 * A verse or a range of verses becomes the verses that hold it there (Пс 50:12 → Ps 51:10); a whole
 * chapter stays a whole chapter where it is one there (Пс 22 → Ps 23) and becomes its verses where it
 * is a part (Пс 114 → Ps 116:1-9). An adjacent partial range keeps exact `endChapter`/`toVerse`
 * endpoints (Пс 9:20-25 → Ps 9:19-10:4). The single stored shape cannot retain disjoint runs; print
 * and compare every run through `passagesIn`. A place the reference's own Bible does
 * not have is left as it was written, and so is a reference with no Bible.
 */
export function referenceIn<T extends ScriptureRefShape>(ref: T, to: BibleId): T {
  const from = ref.bible;
  if (!isBibleId(from) || from === to || ref.chapter === undefined) return ref;

  const { book } = ref;
  const held = versesNameable(versesHeldIn(ref, to));
  const start = held[0];
  const end = held.at(-1);
  if (!start || !end) return ref;

  const there = { ...withoutPlace(ref), bible: to };
  if (start.chapter !== end.chapter) {
    const wholeChapters = ref.fromVerse === undefined && start.verse === 1 && end.verse === verseCount(to, book, end.chapter);
    return wholeChapters
      ? { ...there, chapter: start.chapter, toChapter: end.chapter }
      : { ...there, chapter: start.chapter, fromVerse: start.verse, endChapter: end.chapter, toVerse: end.verse };
  }
  const wholeChapter = ref.fromVerse === undefined && start.verse === 1 && end.verse === verseCount(to, book, end.chapter);
  if (wholeChapter) return { ...there, chapter: start.chapter };
  return { ...there, chapter: start.chapter, fromVerse: start.verse, ...(end.verse !== start.verse ? { toVerse: end.verse } : {}) };
}

/**
 * Whether two references name the same place in the comparison Bible.
 * A whole chapter matches its full verse interval. Comparing in the authored Bible preserves
 * distinct verses that can share one number when projected into another translation.
 */
export function sameScriptureReference(a: ScriptureRefShape, b: ScriptureRefShape, inBible: BibleId = CANONICAL_BIBLE): boolean {
  if (a.book !== b.book) return false;
  const verses = (passage: Passage): Passage => (passage.fromVerse !== undefined ? passage
    : { ...passage, fromVerse: 1, toVerse: verseCount(inBible, a.book, passage.toChapter) });
  const left = passagesIn(a, inBible).map(verses);
  const right = passagesIn(b, inBible).map(verses);
  return left.length === right.length && left.every((passage, i) => samePassage(passage, right[i]));
}


/** A place is compared in the Bible in which the reference was written. */
export function sameAuthoredScriptureReference(left: ScriptureRefShape, right: ScriptureRefShape): boolean {
  return left.bible === right.bible && sameScriptureReference(left, right, left.bible);
}
