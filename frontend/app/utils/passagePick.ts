export type VerseAt = { chapter: number; verse: number };
import type { BookText } from '@/utils/bibleText';


/** A passage of one book, as the chosen verses make it. */
export type PickedPassage = { chapter: number; fromVerse: number; toChapter: number; toVerse: number };

/** A verse's place in the whole book: the verses of the chapters before it, then its number. */
export function bookIndex(text: BookText, at: VerseAt): number {
  return text.chapters.slice(0, at.chapter - 1).reduce((sum, chapter) => sum + chapter.length, 0) + at.verse - 1;
}

/** Every verse from `from` to `to`, both included, across chapters. */
/** The verse before this one in the book, over a chapter's end; null before the first. */
export function verseBefore(text: BookText, at: VerseAt): VerseAt | null {
  if (at.verse > 1) return { chapter: at.chapter, verse: at.verse - 1 };
  const previous = text.chapters[at.chapter - 2];
  return previous ? { chapter: at.chapter - 1, verse: previous.length } : null;
}

/** The verse after this one in the book, over a chapter's end; null after the last. */
export function verseAfter(text: BookText, at: VerseAt): VerseAt | null {
  if (at.verse < (text.chapters[at.chapter - 1]?.length ?? 0)) return { chapter: at.chapter, verse: at.verse + 1 };
  return text.chapters[at.chapter] ? { chapter: at.chapter + 1, verse: 1 } : null;
}

export function versesBetween(text: BookText, from: VerseAt, to: VerseAt): VerseAt[] {
  const verses: VerseAt[] = [];
  for (let chapter = from.chapter; chapter <= to.chapter; chapter += 1) {
    const first = chapter === from.chapter ? from.verse : 1;
    const last = chapter === to.chapter ? to.verse : (text.chapters[chapter - 1]?.length ?? 0);
    for (let verse = first; verse <= last; verse += 1) verses.push({ chapter, verse });
  }
  return verses;
}

/** A passage by the places of its first and last verse in the book. */
export type VerseRun = { first: number; last: number };

/** `stretchPassage` by places in the book, for whoever holds a passage as its two ends (the chapter's ruler, `VerseRuler`). */
export function stretchRun({ first, last }: VerseRun, at: number): VerseRun & { end: 'first' | 'last' | null } {
  if (at > last) return { first, last: at, end: 'last' };
  if (at < first) return { first: at, last, end: 'first' };
  if (first === last) return { first, last, end: null };
  if (at === last) return { first, last: last - 1, end: 'last' };
  if (at === first) return { first: first + 1, last, end: 'first' };
  return at - first < last - at ? { first: at, last, end: 'first' } : { first, last: at, end: 'last' };
}

/** `pulledEnd` by places in the book: one end pulled to a verse; past the other end the passage flips. */
export function pulledRun({ first, last }: VerseRun, end: 'first' | 'last', at: number): VerseRun {
  const other = end === 'first' ? last : first;
  return { first: Math.min(at, other), last: Math.max(at, other) };
}

/**
 * A PASSAGE IS ONE PIECE OF TEXT — an analysis's (the owner, canvas «Разбор структуры», 2026-10-29) and a comment's
 * paragraph (31.10): a verse below or above stretches it to that verse; its first or last verse is taken off; a verse in
 * its middle brings the nearer end to it (the last on a tie) — the first verse moves as freely as the last (the owner, 31.10:
 * «первый стих тоже может меняться»), and no gap is ever cut into the text. `end` says which end moved, none when nothing did.
 */
export function stretchPassage(text: BookText, chosen: readonly VerseAt[], at: VerseAt): { verses: VerseAt[]; end: 'first' | 'last' | null } {
  if (!chosen.length) return { verses: [at], end: null };
  const sorted = [...chosen].sort((a, b) => bookIndex(text, a) - bookIndex(text, b));
  const first = sorted[0];
  const last = sorted[sorted.length - 1];
  const target = bookIndex(text, at);
  const start = bookIndex(text, first);
  const finish = bookIndex(text, last);
  const { end } = stretchRun({ first: start, last: finish }, target);
  if (end === null) return { verses: sorted, end };
  if (sorted.length > 1 && target === finish) return { verses: sorted.slice(0, -1), end };
  if (sorted.length > 1 && target === start) return { verses: sorted.slice(1), end };
  return { verses: end === 'first' ? versesBetween(text, at, last) : versesBetween(text, first, at), end };
}

/**
 * A passage with one end pulled to a verse (a grip on the chosen run, phase 9): the first verse to it, or the last; pulled
 * past the other end, the passage flips — it runs from the other end to the verse (the owner's choice on the canvas «Ручки
 * на краях выбранных стихов», 30.11: «Ручки меняются местами»; until then it shrank to that end's verse alone).
 */
export function pulledEnd(text: BookText, chosen: readonly VerseAt[], end: 'first' | 'last', at: VerseAt): VerseAt[] {
  if (!chosen.length) return [at];
  const sorted = [...chosen].sort((a, b) => bookIndex(text, a) - bookIndex(text, b));
  const other = end === 'first' ? sorted[sorted.length - 1] : sorted[0];
  return bookIndex(text, at) < bookIndex(text, other) ? versesBetween(text, at, other) : versesBetween(text, other, at);
}

/**
 * THE PIECES OF A CHOICE: the verses chosen as runs of the text, in the book's order — each run one piece, a chapter's end
 * cutting none. Each piece has grips of its own (the owner, 30.11: «Ручки у каждого куска»).
 */
export function piecesOf(text: BookText, chosen: readonly VerseAt[]): VerseAt[][] {
  const pieces: VerseAt[][] = [];
  let last = Number.NEGATIVE_INFINITY;
  for (const at of uniqueInOrder(text, chosen)) {
    const place = bookIndex(text, at);
    if (place === last + 1 && pieces.length) pieces[pieces.length - 1].push(at); else pieces.push([at]);
    last = place;
  }
  return pieces;
}

/** One piece of a choice, by its first and last verse. */
export type ChosenPiece = { first: VerseAt; last: VerseAt };

/**
 * A PIECE OF A CHOICE WITH ONE END PULLED (a grip, the owner 30.11): the piece runs by `pulledEnd` — past its other end it
 * flips — and the other pieces stay as `chosen` holds them, so a piece pulled into its neighbour joins it, and pulled back
 * lets it go whole. `chosen` is the choice as the pull found it. `moved` — the end of the piece that moved now: the grip's
 * own, or the other one once the piece flipped. Explicit edits during the pull take precedence over its moving range.
 */
export function pulledPiece(
  text: BookText, chosen: readonly VerseAt[], piece: ChosenPiece, end: 'first' | 'last', at: VerseAt,
  edits?: ReadonlyMap<number, VerseAt | null>,
): { verses: VerseAt[]; moved: 'first' | 'last' } {
  const from = bookIndex(text, piece.first);
  const to = bookIndex(text, piece.last);
  const others = chosen.filter((verse) => { const place = bookIndex(text, verse); return place < from || place > to; });
  const anchor = end === 'first' ? piece.last : piece.first;
  const target = bookIndex(text, at);
  const anchorAt = bookIndex(text, anchor);
  const moved = target < anchorAt ? 'first' : target > anchorAt ? 'last' : end;
  const projected = [...others, ...pulledEnd(text, versesBetween(text, piece.first, piece.last), end, at)];
  const verses = edits?.size ? projected.filter((verse) => !edits.has(bookIndex(text, verse))) : projected;
  for (const verse of edits?.values() ?? []) {
    if (verse) verses.push(verse);
  }
  return { verses: uniqueInOrder(text, verses), moved };
}

/** The verses in the book's order, each once. */
function uniqueInOrder(text: BookText, verses: readonly VerseAt[]): VerseAt[] {
  const seen = new Map<number, VerseAt>();
  for (const at of verses) seen.set(bookIndex(text, at), at);
  return [...seen.entries()].sort((a, b) => a[0] - b[0]).map(([, at]) => at);
}

/**
 * Which row a pulled grip stands at, given the rows' middles top to bottom and the pointer's height: an end goes to a verse
 * once the pointer is past its middle (the owner, 01.11: «когда перетянул больше половины стиха то должно переключаться») —
 * the last verse to the lowest row whose middle is above the pointer, the first to the highest whose middle is below it.
 */
export function pulledRow(middles: readonly number[], y: number, end: 'first' | 'last'): number {
  if (!middles.length) return -1;
  if (end === 'last') {
    let row = 0;
    middles.forEach((middle, index) => { if (middle <= y) row = index; });
    return row;
  }
  const row = middles.findIndex((middle) => middle >= y);
  return row === -1 ? middles.length - 1 : row;
}

/** The chosen verses as one passage, first verse to last. */
export function pickedPassage(text: BookText, chosen: readonly VerseAt[]): PickedPassage | null {
  if (!chosen.length) return null;
  const sorted = [...chosen].sort((a, b) => bookIndex(text, a) - bookIndex(text, b));
  const first = sorted[0];
  const last = sorted[sorted.length - 1];
  return { chapter: first.chapter, fromVerse: first.verse, toChapter: last.chapter, toVerse: last.verse };
}

/**
 * Whether the chosen verses stand in a row — one running piece of the text, across a chapter's end too: a comment, a
 * paragraph and an analysis are written only on such a piece (the owner, 2026-11-06: «если стихи выбраны последовательно,
 * то кнопки «комментарий»»); a copy takes any verses. A verse chosen twice counts once.
 */
export function inOneRun(text: BookText, chosen: readonly VerseAt[]): boolean {
  const places = [...new Set(chosen.map((at) => bookIndex(text, at)))].sort((a, b) => a - b);
  return places.length > 0 && places[places.length - 1] - places[0] === places.length - 1;
}
