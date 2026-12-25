import { act, renderHook } from '@testing-library/react';

import { useBookTexts } from '@/components/bible/useBookTexts';
import { readerPlaceName } from '@/components/bible/ReaderCommentDialog';
import { useCommentPlace } from '@/components/CommentPlaceMove';
import { versesHeldIn } from '@/utils/scriptureReferenceNumbering';
import { verseCount } from '@/utils/versification';

import type { BibleId } from '@/utils/bibles';

jest.mock('@/components/bible/useBookTexts', () => ({ useBookTexts: jest.fn(() => new Map()) }));

/** The Psalter of a Bible, each verse saying which Bible and which number it is. */
const psalter = (bible: BibleId) => new Map([['Psalms', {
  id: 'Psalms',
  chapters: Array.from({ length: 150 }, (_, c) => Array.from({ length: verseCount(bible, 'Psalms', c + 1) }, (__, v) => `${bible} ${c + 1}:${v + 1}`)),
}]]);

describe('a comment moved by its place list', () => {
  // Codex review r3: the list counted in the Bible the comment was written in, though its verses were just chosen in the
  // reader's — Synodal Psalm 9:38–10:2 moved to Psalm 11:1 went to one verse.
  it('keeps the verses just chosen in the reader, counted in the reader\'s Bible', () => {
    const standing = { id: 'r', bible: 'kjv' as const, book: 'Psalms', chapter: 10, fromVerse: 1 };
    const { result } = renderHook(() => useCommentPlace({ standing, newPlace: undefined, choosesOwn: false, bible: 'rst', notes: [], ownId: 'c' }));
    act(() => result.current.moveTo({ id: 'r', bible: 'rst', book: 'Psalms', chapter: 9, fromVerse: 38, toVerseChapter: 10, toVerse: 2 }));
    expect(result.current.list!.bible).toBe('rst');
    act(() => result.current.list!.onPick({ book: 'Psalms', chapter: 11, verse: 1 }));
    expect(result.current.here).toEqual(expect.objectContaining({ bible: 'rst', chapter: 11, fromVerse: 1 }));
    expect(versesHeldIn(result.current.here!, 'rst')).toHaveLength(4);
  });

  // Codex review r3: the list counted in the reader's numbers but marked «here» the old Bible's row — 10:1 for 9:22.
  it('marks «here» where it stood, in the numbers the list counts in', () => {
    const standing = { id: 'r', bible: 'kjv' as const, book: 'Psalms', chapter: 10, fromVerse: 1 };
    const { result } = renderHook(() => useCommentPlace({ standing, newPlace: undefined, choosesOwn: false, bible: 'rst', notes: [], ownId: 'c' }));
    expect(result.current.list!.home).toEqual({ book: 'Psalms', chapter: 10, verse: 1 });
    act(() => result.current.moveTo({ id: 'r', bible: 'rst', book: 'Psalms', chapter: 9, fromVerse: 38, toVerseChapter: 10, toVerse: 2 }));
    expect(result.current.list!.home).toEqual({ book: 'Psalms', chapter: 9, verse: 22 });
  });
});

/*
 * A PLACE AND ITS WORDS COME FROM ONE BIBLE (the owner, 2026-11-11: as chosen for the verse window — a place is numbered
 * as the text beside it numbers it). Codex's class sweep, 2026-11-10 (BUG-20261110-comment-move-label-and-words-in-two-bibles):
 * a comment written in the Synodal, moved in a King James reader, was named «Пс 51:10» over the Synodal words of 50:12.
 */
describe('the place a comment moves to, named and quoted', () => {
  beforeEach(() => jest.mocked(useBookTexts).mockImplementation((_books, bible) => psalter(bible)));
  afterEach(() => jest.mocked(useBookTexts).mockImplementation(() => new Map()));

  it('reads the words in the Bible the reader shows, which names it', () => {
    const standing = { id: 'r', bible: 'rst' as const, book: 'Psalms', chapter: 50, fromVerse: 11 };
    const placeOf = (reference: Parameters<typeof readerPlaceName>[0]) => readerPlaceName(reference, 'kjv', 'ru');
    const { result } = renderHook(() => useCommentPlace({ standing, newPlace: undefined, choosesOwn: false, bible: 'kjv', placeOf, notes: [], ownId: 'c' }));
    act(() => result.current.moveTo({ id: 'r', bible: 'rst', book: 'Psalms', chapter: 50, fromVerse: 12 }));
    expect(result.current.shown('')).toBe('Пс 51:10');
    expect(result.current.context).toBe('kjv 51:10');
    // The list still counts in the comment's own Bible, and says so.
    expect(result.current.list).toEqual(expect.objectContaining({ bible: 'rst', writtenIn: 'rst' }));
  });

  it('reads them in the Bible of the interface on a screen with no Bible of its own', () => {
    const standing = { id: 'r', bible: 'rst' as const, book: 'Psalms', chapter: 50, fromVerse: 11 };
    const { result } = renderHook(() => useCommentPlace({ standing, newPlace: undefined, choosesOwn: false, notes: [], ownId: 'c' }));
    act(() => result.current.moveTo({ id: 'r', bible: 'rst', book: 'Psalms', chapter: 50, fromVerse: 12 }));
    expect(result.current.shown('')).toBe('Ps.51:10');
    expect(result.current.context).toBe('kjv 51:10');
  });
});

// The title, the light in the text and the ruler name one place in one numbering (live check, 2026-12-25: «Пс 41:1–6» stood
// over a ruler of Psalm 42).
describe('the ruler of a comment written in another Bible', () => {
  const standing = { id: 'r', bible: 'kjv' as const, book: 'Psalms', chapter: 42, fromVerse: 2, toVerse: 5 };
  const open = (ref: Parameters<typeof useCommentPlace>[0]['standing']) => renderHook(() => useCommentPlace({ standing: ref, newPlace: undefined, choosesOwn: false, bible: 'rst', notes: [], ownId: 'c' })).result;

  it('counts in the Bible the reader shows, and writes a move in it', () => {
    const result = open(standing);
    expect(result.current.ruler).toEqual(expect.objectContaining({ bible: 'rst', writtenIn: undefined, passage: { chapter: 41, fromVerse: 3, toChapter: 41, toVerse: 6 } }));
    act(() => result.current.ruler!.onChange({ chapter: 41, fromVerse: 3, toChapter: 41, toVerse: 7 }));
    expect(result.current.moved).toEqual({ id: 'r', bible: 'rst', book: 'Psalms', chapter: 41, fromVerse: 3, toVerse: 7 });
  });

  it('is no move when it comes back to the same verses, though their numbers are the other Bible\'s', () => {
    const result = open(standing);
    act(() => result.current.ruler!.onChange({ chapter: 41, fromVerse: 3, toChapter: 41, toVerse: 7 }));
    act(() => result.current.ruler!.onChange({ chapter: 41, fromVerse: 3, toChapter: 41, toVerse: 6 }));
    expect(result.current.moved).toBeNull();
  });

  it('keeps its own numbers where it is not one run here, and says whose they are', () => {
    const result = open({ id: 'r', bible: 'kjv', book: 'Romans', chapter: 16, fromVerse: 23, toVerse: 25 });
    expect(result.current.ruler).toEqual(expect.objectContaining({ bible: 'kjv', writtenIn: 'kjv', count: 3 }));
  });

  // Codex review, 2026-12-25: Synodal Psalm 12:1 and 12:1–2 are both King James 13:1, and the change was dropped as none.
  it('keeps a change that another Bible does not tell apart', () => {
    const result = open({ id: 'r', bible: 'rst', book: 'Psalms', chapter: 12, fromVerse: 1 });
    act(() => result.current.ruler!.onChange({ chapter: 12, fromVerse: 1, toChapter: 12, toVerse: 2 }));
    expect(result.current.moved).toEqual({ id: 'r', bible: 'rst', book: 'Psalms', chapter: 12, fromVerse: 1, toVerse: 2 });
  });

  // Codex review, 2026-12-25: King James Romans 16:23–25 is two pieces here and 16:23–24 one: the ruler changed its numbers
  // under the finger, and the pull was lost.
  it('keeps its numbers while the verses are under the finger', () => {
    const result = open({ id: 'r', bible: 'kjv', book: 'Romans', chapter: 16, fromVerse: 23, toVerse: 25 });
    act(() => result.current.ruler!.onPull({ chapter: 16, fromVerse: 23, toChapter: 16, toVerse: 24 }));
    expect(result.current.pulling).toBe(true);
    expect(result.current.ruler!.bible).toBe('kjv');
    const back = open(standing);
    act(() => back.current.ruler!.onPull({ chapter: 41, fromVerse: 3, toChapter: 41, toVerse: 6 }));
    expect(back.current.moved).toBeNull();
    expect(back.current.ruler!.bible).toBe('rst');
  });
});
