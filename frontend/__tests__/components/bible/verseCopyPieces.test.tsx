import { act, render, renderHook, screen } from '@testing-library/react';

import { VerseCopyBar } from '@/components/bible/verseCopy/VerseCopyBar';
import { useVerseCopy, type PassageLimit, type VerseCopy } from '@/components/bible/verseCopy/useVerseCopy';

import type { BookText } from '@/utils/bibleText';

/*
 * THE GRIPS ON EVERY PIECE OF A CHOICE (the owner's canvas «Ручки на краях выбранных стихов», 30.11: «Ручки у каждого куска»,
 * «Ручки меняются местами», «Полоса на Mac — в два ряда»): a grip pulled moves its own piece verse by verse, a piece pulled
 * into its neighbour joins it, past its other end it flips — one rule for a copy's choice and for a paragraph's, a comment's
 * and an analysis's verses.
 */
const book: BookText = { id: 'Ruth', chapters: [['one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight']] };
const v = (verse: number) => ({ chapter: 1, verse });
const piece = (first: number, last: number) => ({ first: v(first), last: v(last) });
const chosen = (verses: readonly { verse: number }[] | null) => (verses ?? []).map((at) => at.verse).sort((a, b) => a - b);

beforeEach(() => localStorage.clear());

const picker = (limitComment?: PassageLimit) => renderHook(() => useVerseCopy({ textRef: { current: document.createElement('article') }, text: book, bible: 'rst', bookId: 'Ruth', enabled: true, limitComment }));
/** A grip taken, pulled through these verses one frame each, and let go. */
function pull(result: { current: VerseCopy }, end: 'first' | 'last', of: ReturnType<typeof piece>, through: number[]) {
  act(() => result.current.pullStarted());
  for (const verse of through) act(() => result.current.moveEnd(end, v(verse), 'pull', of));
  act(() => result.current.pullEnded(null));
}

describe('a grip of a piece of the verses chosen', () => {
  it('stretches one verse chosen into a run, and shrinks it back', () => {
    const { result } = picker();
    act(() => result.current.startPicking(v(3), false));
    pull(result, 'last', piece(3, 3), [4, 5]);
    expect(chosen(result.current.picked)).toEqual([3, 4, 5]);
    pull(result, 'first', piece(3, 5), [4]);
    expect(chosen(result.current.picked)).toEqual([4, 5]);
  });

  it('moves only its own piece; pulled into the next piece the two join, pulled back within the same pull they part', () => {
    const { result } = picker();
    act(() => result.current.startPicking(v(1), false));
    act(() => result.current.toggle(v(4)));
    act(() => result.current.toggle(v(5)));
    act(() => result.current.pullStarted());
    act(() => result.current.moveEnd('last', v(2), 'pull', piece(1, 1)));
    expect(chosen(result.current.picked)).toEqual([1, 2, 4, 5]);
    act(() => result.current.moveEnd('last', v(3), 'pull', piece(1, 1)));
    expect(chosen(result.current.picked)).toEqual([1, 2, 3, 4, 5]);
    act(() => result.current.moveEnd('last', v(2), 'pull', piece(1, 1)));
    expect(chosen(result.current.picked)).toEqual([1, 2, 4, 5]);
    act(() => result.current.pullEnded(null));
  });

  it('flips a piece pulled past its other end instead of leaving one verse', () => {
    const { result } = picker();
    act(() => result.current.startPicking(v(5), false));
    act(() => result.current.toggle(v(6)));
    pull(result, 'last', piece(5, 6), [5, 4, 3]);
    expect(chosen(result.current.picked)).toEqual([3, 4, 5]);
  });

  it('keeps the same rule for a paragraph\'s verses («Абзац»), handing the paragraphs\' rule the end that moved', () => {
    const limit = jest.fn<ReturnType<PassageLimit>, Parameters<PassageLimit>>((verses) => ({ verses }));
    const { result } = picker(limit);
    act(() => result.current.startPassage(v(5), { to: v(6), purpose: 'comment', asParagraph: true }));
    pull(result, 'last', piece(5, 6), [4, 3]);
    expect(chosen(result.current.picked)).toEqual([3, 4, 5]);
    // Past the first verse, the last grip moves the passage's first end: the rule pulls back that end, not the other.
    expect(limit).toHaveBeenLastCalledWith([v(3), v(4), v(5)], 'first', [v(4), v(5)], true);
  });

  // Codex review 30.11: the pull rebuilt the choice from what it found at its start, and a verse tapped meanwhile was dropped.
  it('keeps what else changed the choice while a grip is pulled — a verse tapped by another finger, or taken away', () => {
    const long: BookText = { id: 'Ruth', chapters: [Array.from({ length: 14 }, (_, index) => `verse ${index + 1}`)] };
    const { result } = renderHook(() => useVerseCopy({ textRef: { current: document.createElement('article') }, text: long, bible: 'rst', bookId: 'Ruth', enabled: true }));
    act(() => result.current.startPicking(v(4), false));
    act(() => result.current.toggle(v(10)));
    act(() => result.current.pullStarted());
    act(() => result.current.moveEnd('last', v(5), 'pull', piece(4, 4)));
    act(() => result.current.toggle(v(13)));
    act(() => result.current.moveEnd('last', v(6), 'pull', piece(4, 4)));
    expect(chosen(result.current.picked)).toEqual([4, 5, 6, 10, 13]);
    act(() => result.current.toggle(v(10)));
    act(() => result.current.moveEnd('last', v(7), 'pull', piece(4, 4)));
    expect(chosen(result.current.picked)).toEqual([4, 5, 6, 7, 13]);
    act(() => result.current.pullEnded(null));
  });

  it('keeps a verse removed inside the pulled run, including when the grip crosses it again', () => {
    const { result } = picker();
    act(() => result.current.startPicking(v(4), true));
    act(() => result.current.rangeTo(v(6)));
    act(() => result.current.pullStarted());
    act(() => result.current.moveEnd('last', v(7), 'pull', piece(4, 6)));
    act(() => result.current.toggle(v(5)));
    act(() => result.current.moveEnd('last', v(8), 'pull', piece(4, 6)));
    expect(chosen(result.current.picked)).toEqual([4, 6, 7, 8]);
    act(() => result.current.moveEnd('last', v(3), 'pull', piece(4, 6)));
    expect(chosen(result.current.picked)).toEqual([3, 4]);
    act(() => result.current.moveEnd('last', v(7), 'pull', piece(4, 6)));
    expect(chosen(result.current.picked)).toEqual([4, 6, 7]);
    act(() => result.current.toggle(v(5)));
    act(() => result.current.moveEnd('last', v(3), 'pull', piece(4, 6)));
    expect(chosen(result.current.picked)).toEqual([3, 4, 5]);
  });

  it('remembers an explicit choice between taking a grip and the first frame', () => {
    const { result } = picker();
    act(() => result.current.startPicking(v(4), true));
    act(() => result.current.rangeTo(v(6)));
    act(() => result.current.pullStarted());
    act(() => {
      result.current.toggle(v(5));
      result.current.moveEnd('last', v(7), 'pull', piece(4, 6));
    });
    expect(chosen(result.current.picked)).toEqual([4, 6, 7]);
  });

  it('keeps one continuous passage when a new press supersedes an analysis pull', () => {
    const { result } = picker();
    act(() => result.current.startPassage(v(4), { to: v(6) }));
    act(() => result.current.pullStarted());
    act(() => result.current.moveEnd('last', v(7), 'pull', piece(4, 6)));
    act(() => {
      result.current.toggle(v(8));
      result.current.moveEnd('last', v(5), 'pull', piece(4, 6));
    });
    expect(chosen(result.current.picked)).toEqual([4, 5, 6, 7, 8]);
  });

  it('continues an analysis pull when the new press leaves the passage as it was', () => {
    const { result } = picker();
    act(() => result.current.startPassage(v(4)));
    act(() => result.current.pullStarted());
    act(() => {
      result.current.toggle(v(4));
      result.current.moveEnd('last', v(5), 'pull', piece(4, 4));
    });
    expect(chosen(result.current.picked)).toEqual([4, 5]);
  });

  it('keeps the same rule for an analysis\'s verses («Разобрать»)', () => {
    const { result } = picker();
    act(() => result.current.startPassage(v(2), { to: v(3) }));
    pull(result, 'first', piece(2, 3), [4, 6]);
    expect(chosen(result.current.picked)).toEqual([3, 4, 5, 6]);
    expect(result.current.passage).toEqual({ chapter: 1, fromVerse: 3, toChapter: 1, toVerse: 6 });
  });
});

jest.mock('@locales/useTranslation', () => ({ useTranslation: () => ({ t: (key: string, options?: { count?: number }) => (options?.count ? `${key}:${options.count}` : key), language: 'ru' }) }));

// BUG-20261129-verse-bar-hint-column-collapses: from 1280 px the bar stood on one row and the place was left 15 px — «И.»
// and its line a word wide. The owner chose two rows on the canvas (30.11): the writing has its own row at every width.
describe('the bar of the verses chosen on a wide screen', () => {
  it('keeps the writing on its own row at every width, so the place keeps the first row', () => {
    const { result } = picker();
    act(() => result.current.startPicking(v(5), false));
    render(<VerseCopyBar copy={result.current} wide text={book} onWrite={jest.fn()} onAnalyse={jest.fn()} onToOccasion={jest.fn()} />);
    const bar = screen.getByRole('region');
    const writing = screen.getByRole('button', { name: /bible\.copy\.writeComment/ }).parentElement!;
    expect(writing.className.split(' ')).toContain('w-full');
    // Tab goes as the eye does: the first row — ✕ at its end — then the second (Codex review 30.11).
    const order = screen.getAllByRole('button').map((button) => button.getAttribute('aria-label') ?? button.textContent);
    expect(order.indexOf('bible.copy.clear')).toBeLessThan(order.indexOf('bible.copy.writeComment'));
    expect(order.indexOf('bible.copy.clear')).toBe(order.indexOf('bible.copy.writeComment') - 1);
    // No width of the screen puts the writing back on the place's row, nor lets the place's row stop wrapping.
    const oneRow = [bar, ...bar.querySelectorAll('*')].flatMap((node) => String(node.getAttribute('class') ?? '').split(' ')).filter((name) => /^(xl|2xl|lg):/.test(name));
    expect(oneRow).toEqual([]);
    expect(screen.getByText('Руф 1:5')).toBeTruthy();
  });
});
