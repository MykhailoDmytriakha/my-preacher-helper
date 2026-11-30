import { bookIndex, pickedPassage, piecesOf, pulledEnd, pulledPiece, pulledRow, stretchPassage, versesBetween } from '@/components/bible/verseCopy/passagePick';
import { inOneRun } from '@/utils/passagePick';

import type { BookText } from '@/utils/bibleText';

// Two chapters; 1:5 is the first chapter's last verse.
const BOOK: BookText = {
  id: 'Test',
  chapters: [
    ['one', 'two', 'three', 'four', 'five'],
    ['six', 'seven'],
  ],
};
const v = (chapter: number, verse: number) => ({ chapter, verse });

describe('passagePick — a passage for an analysis is one piece of text', () => {
  it('counts verses through the whole book and lists the verses between two, across a chapter', () => {
    expect(bookIndex(BOOK, v(2, 1))).toBe(5);
    expect(versesBetween(BOOK, v(1, 4), v(2, 1))).toEqual([v(1, 4), v(1, 5), v(2, 1)]);
  });

  it('stretches to a verse below or above, and takes off an end verse', () => {
    expect(stretchPassage(BOOK, [v(1, 3)], v(1, 5)).verses).toEqual([v(1, 3), v(1, 4), v(1, 5)]);
    expect(stretchPassage(BOOK, [v(1, 3), v(1, 4)], v(1, 1)).verses).toEqual([v(1, 1), v(1, 2), v(1, 3), v(1, 4)]);
    expect(stretchPassage(BOOK, [v(1, 3), v(1, 4), v(1, 5)], v(1, 5)).verses).toEqual([v(1, 3), v(1, 4)]);
    expect(stretchPassage(BOOK, [v(1, 3), v(1, 4), v(1, 5)], v(1, 3)).verses).toEqual([v(1, 4), v(1, 5)]);
  });

  it('keeps a single verse when it is pressed again, and brings the nearer end to a verse in the middle', () => {
    expect(stretchPassage(BOOK, [v(1, 3)], v(1, 3))).toEqual({ verses: [v(1, 3)], end: null });
    const run = [v(1, 1), v(1, 2), v(1, 3), v(1, 4), v(1, 5)];
    // Nearer the first verse: the first verse moves down to it (the owner, 31.10: «первый стих тоже может меняться»).
    expect(stretchPassage(BOOK, run, v(1, 2))).toEqual({ verses: [v(1, 2), v(1, 3), v(1, 4), v(1, 5)], end: 'first' });
    // Nearer the last, or halfway: the last verse moves up to it.
    expect(stretchPassage(BOOK, run, v(1, 4))).toEqual({ verses: [v(1, 1), v(1, 2), v(1, 3), v(1, 4)], end: 'last' });
    expect(stretchPassage(BOOK, run, v(1, 3))).toEqual({ verses: [v(1, 1), v(1, 2), v(1, 3)], end: 'last' });
  });

  it('stretches across a chapter and names the passage first verse to last', () => {
    const verses = stretchPassage(BOOK, [v(1, 4)], v(2, 2)).verses;
    expect(pickedPassage(BOOK, verses)).toEqual({ chapter: 1, fromVerse: 4, toChapter: 2, toVerse: 2 });
  });

  it('pulls one end of the passage to a verse; past the other end the passage flips (a grip; the owner, 30.11)', () => {
    const run = [v(1, 2), v(1, 3), v(1, 4)];
    expect(pulledEnd(BOOK, run, 'last', v(2, 1))).toEqual([v(1, 2), v(1, 3), v(1, 4), v(1, 5), v(2, 1)]);
    expect(pulledEnd(BOOK, run, 'first', v(1, 1))).toEqual([v(1, 1), v(1, 2), v(1, 3), v(1, 4)]);
    expect(pulledEnd(BOOK, run, 'first', v(1, 3))).toEqual([v(1, 3), v(1, 4)]);
    // «Ручки меняются местами»: the last end pulled above the first runs from the first verse up to it, and the other way.
    expect(pulledEnd(BOOK, run, 'last', v(1, 1))).toEqual([v(1, 1), v(1, 2)]);
    expect(pulledEnd(BOOK, run, 'first', v(2, 2))).toEqual([v(1, 4), v(1, 5), v(2, 1), v(2, 2)]);
    expect(pulledEnd(BOOK, [v(1, 3)], 'last', v(1, 3))).toEqual([v(1, 3)]);
  });

  it('takes a verse for a pulled grip once the pointer is past its middle, down and up alike (the owner, 01.11)', () => {
    // Rows at 0–40, 40–100 (two lines), 100–140: middles 20, 70, 120.
    const middles = [20, 70, 120];
    expect(pulledRow(middles, 45, 'last')).toBe(0);
    expect(pulledRow(middles, 71, 'last')).toBe(1);
    expect(pulledRow(middles, 119, 'last')).toBe(1);
    expect(pulledRow(middles, 500, 'last')).toBe(2);
    expect(pulledRow(middles, 95, 'first')).toBe(2);
    expect(pulledRow(middles, 69, 'first')).toBe(1);
    expect(pulledRow(middles, -10, 'first')).toBe(0);
    expect(pulledRow([], 10, 'first')).toBe(-1);
  });
});

// The owner, 2026-11-06: «если стихи выбраны последовательно, то кнопки «комментарий»».
describe('verses chosen in a row', () => {
  it('is one running piece in any order and across a chapter\'s end; a gap or nothing chosen is not', () => {
    expect(inOneRun(BOOK, [v(1, 3), v(1, 2), v(1, 4)])).toBe(true);
    expect(inOneRun(BOOK, [v(1, 5), v(2, 1)])).toBe(true);
    expect(inOneRun(BOOK, [v(1, 2)])).toBe(true);
    expect(inOneRun(BOOK, [v(1, 2), v(1, 2), v(1, 3)])).toBe(true);
    expect(inOneRun(BOOK, [v(1, 2), v(1, 4)])).toBe(false);
    expect(inOneRun(BOOK, [])).toBe(false);
  });
});

// The owner's canvas «Ручки на краях выбранных стихов», 30.11: «Ручки у каждого куска», «Ручки меняются местами».
describe('the pieces of a choice and a piece pulled by its grip', () => {
  const piece = (first: [number, number], last: [number, number]) => ({ first: v(...first), last: v(...last) });

  it('cuts the verses chosen into runs in the book\'s order, a chapter\'s end cutting none', () => {
    expect(piecesOf(BOOK, [v(2, 1), v(1, 2), v(1, 5), v(1, 3)])).toEqual([[v(1, 2), v(1, 3)], [v(1, 5), v(2, 1)]]);
    expect(piecesOf(BOOK, [v(1, 4)])).toEqual([[v(1, 4)]]);
    expect(piecesOf(BOOK, [])).toEqual([]);
  });

  it('stretches and shrinks one piece, the others standing', () => {
    const chosen = [v(1, 1), v(1, 3), v(1, 4)];
    expect(pulledPiece(BOOK, chosen, piece([1, 3], [1, 4]), 'last', v(2, 1))).toEqual({ verses: [v(1, 1), v(1, 3), v(1, 4), v(1, 5), v(2, 1)], moved: 'last' });
    expect(pulledPiece(BOOK, chosen, piece([1, 3], [1, 4]), 'first', v(1, 4))).toEqual({ verses: [v(1, 1), v(1, 4)], moved: 'first' });
  });

  it('joins a piece pulled into its neighbour, and lets it go whole when pulled back within the same pull', () => {
    const atStart = [v(1, 1), v(1, 3), v(1, 4)];
    expect(pulledPiece(BOOK, atStart, piece([1, 1], [1, 1]), 'last', v(1, 2)).verses).toEqual([v(1, 1), v(1, 2), v(1, 3), v(1, 4)]);
    expect(pulledPiece(BOOK, atStart, piece([1, 1], [1, 1]), 'last', v(1, 4)).verses).toEqual([v(1, 1), v(1, 2), v(1, 3), v(1, 4)]);
    // Pulled back: the choice as the pull found it decides, so the neighbour is whole again.
    expect(pulledPiece(BOOK, atStart, piece([1, 1], [1, 1]), 'last', v(1, 1)).verses).toEqual(atStart);
  });

  it('flips a piece pulled past its other end and says which end moved', () => {
    const chosen = [v(1, 3), v(1, 4), v(2, 2)];
    expect(pulledPiece(BOOK, chosen, piece([1, 3], [1, 4]), 'last', v(1, 1))).toEqual({ verses: [v(1, 1), v(1, 2), v(1, 3), v(2, 2)], moved: 'first' });
    expect(pulledPiece(BOOK, chosen, piece([1, 3], [1, 4]), 'first', v(2, 1))).toEqual({ verses: [v(1, 4), v(1, 5), v(2, 1), v(2, 2)], moved: 'last' });
  });
});
