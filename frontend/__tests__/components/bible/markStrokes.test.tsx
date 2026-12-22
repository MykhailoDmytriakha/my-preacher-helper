import { act, render, screen } from '@testing-library/react';
import { useRef, useState } from 'react';

import { useMarkStrokes, type TakeForHold } from '@/components/bible/marks/useMarkStrokes';
import { wordAtPoint, wordPressedAt } from '@/components/bible/marks/verseWordDom';
import { VerseMenu } from '@/components/bible/verseCopy/VerseMenu';
import { VerseHoldSurface } from '@/components/bible/verseCopy/VerseHoldSurface';
import { useVerseCopy } from '@/components/bible/verseCopy/useVerseCopy';
import { LONG_PRESS_MS } from '@/hooks/useLongPress';
import { recordDiagnostic } from '@/utils/appDiagnostics';
import { countVerseWords, verseOrder, type BookMarks } from '@/utils/bibleMarks';

import type { MarksChange } from '@/components/bible/marks/markStore';

jest.mock('@/utils/appDiagnostics', () => ({ ...jest.requireActual('@/utils/appDiagnostics'), recordDiagnostic: jest.fn() }));
jest.mock('@/components/bible/marks/verseWordDom', () => ({ ...jest.requireActual('@/components/bible/marks/verseWordDom'), wordAtPoint: jest.fn(), wordPressedAt: jest.fn() }));

/*
 * The word under a moving pointer is looked up once a frame. A release that comes before that frame
 * — outside the text, where no word is — still keeps the word the pointer reached (Codex's review of
 * the marks, 2026-10-16).
 */
const order = verseOrder([['one two three']], countVerseWords);

/** Which word stands at a place across the screen, for a press and for a pull alike. */
const wordsStand = (at: typeof wordAtPoint) => {
  jest.mocked(wordAtPoint).mockImplementation(at);
  jest.mocked(wordPressedAt).mockImplementation(at);
};

const painter = () => ({ draw: jest.fn(), release: jest.fn(), drop: jest.fn(), shown: jest.fn((): BookMarks => ({})) });

const pointer = (type: string, x: number, target: Element, pointerType = 'mouse', pointerId = 1) => {
  const event = new MouseEvent(type, { bubbles: true, cancelable: true, clientX: x });
  Object.defineProperties(event, { pointerType: { value: pointerType }, pointerId: { value: pointerId } });
  act(() => { target.dispatchEvent(event); });
};

let take: TakeForHold = () => () => true;
function Harness({ save, paint, armed = true }: { save: (change: MarksChange) => boolean; paint: ReturnType<typeof painter>; armed?: boolean }) {
  const rootRef = useRef<HTMLElement | null>(null);
  take = useMarkStrokes({ rootRef, ready: true, order, save, armed, begin: (pen: boolean) => (armed || pen ? { tool: 'marker', color: 'red' } : null), painter: paint, enabled: true });
  return (
    <article ref={rootRef}>
      <div data-verse="1:1" data-testid="row"><span data-testid="words">one two three</span></div>
      <div data-verse="1:2" data-testid="other-row"><span>four five</span></div>
    </article>
  );
}

describe('a stroke released before its last move was drawn', () => {
  beforeEach(() => {
    jest.spyOn(window, 'requestAnimationFrame').mockReturnValue(1);
    jest.spyOn(window, 'cancelAnimationFrame').mockImplementation(() => undefined);
    // x = 0: the first word; x = 20: the third; x = 100: outside the text.
    wordsStand((_root, x) => (x === 100 ? null : { verse: '1:1', index: x === 20 ? 2 : 0 }));
  });
  afterEach(() => jest.restoreAllMocks());

  it.each(['pointerup', 'pointercancel', 'pointermove', 'unmount'])('guards a still finger without disabling text highlights until %s', end => {
    jest.useFakeTimers();
    const save = jest.fn(() => true);
    const { unmount } = render(<Harness save={save} paint={painter()} />);
    const words = screen.getByTestId('words');
    try {
      pointer('pointerdown', 0, words, 'touch');
      expect(document.querySelector('[data-system-word]')).toBeNull();
      pointer('pointermove', 1, words, 'touch');
      pointer('lostpointercapture', 1, words, 'touch', 2);
      act(() => { jest.advanceTimersByTime(500); });
      expect(document.querySelector('[data-system-word]')).toHaveTextContent('a');
      expect(words.style.userSelect).toBe('');
      if (end === 'unmount') unmount();
      else pointer(end, 20, words, 'touch');
      expect(document.querySelector('[data-system-word]')).toBeNull();
      expect(save).toHaveBeenCalledTimes(end === 'pointerup' ? 1 : 0);
    } finally { jest.useRealTimers(); }
  });

  it('keeps the word the pointer reached, though the release is outside the text, and holds the kept stroke shown', () => {
    const save = jest.fn((_change: MarksChange) => true);
    const paint = painter();
    render(<Harness save={save} paint={paint} />);
    const words = screen.getByTestId('words');
    pointer('pointerdown', 0, words);
    pointer('pointermove', 20, words);
    pointer('pointerup', 100, words);
    expect(save).toHaveBeenCalledTimes(1);
    const change = save.mock.calls[0][0];
    expect(change({})).toEqual({ '1:1': { m: [[0, 2, 'red']] } });
    // The stroke let go stays painted until its save arrives: the same change, held by the painter.
    expect(paint.release).toHaveBeenCalledWith(change);
  });

  it('a stroke that cannot be kept is let go unpainted', () => {
    const paint = painter();
    render(<Harness save={() => false} paint={paint} />);
    const words = screen.getByTestId('words');
    pointer('pointerdown', 0, words);
    pointer('pointerup', 0, words);
    expect(paint.release).toHaveBeenCalledWith(null);
  });

  it('starts from what the page shows: a stroke let go a moment ago, its save not back yet, included', () => {
    const paint = painter();
    paint.shown.mockReturnValue({ '1:1': { m: [[0, 0, 'red']] } });
    render(<Harness save={() => true} paint={paint} />);
    pointer('pointerdown', 0, screen.getByTestId('words'));
    // The first word already red: the red marker over it erases.
    expect(paint.draw).toHaveBeenLastCalledWith({});
  });
});

describe('the crosshair of a mouse with a tool in hand', () => {
  it('stands on the verse the mouse is over, never on the whole text, and goes with the tool', () => {
    const paint = painter();
    const { rerender } = render(<Harness save={() => true} paint={paint} />);
    pointer('pointermove', 0, screen.getByTestId('words'));
    expect(screen.getByTestId('row').style.cursor).toBe('crosshair');
    expect(screen.getByTestId('row').parentElement?.style.cursor).toBe('');
    pointer('pointermove', 0, screen.getByTestId('other-row'));
    expect(screen.getByTestId('row').style.cursor).toBe('');
    expect(screen.getByTestId('other-row').style.cursor).toBe('crosshair');
    rerender(<Harness save={() => true} paint={paint} armed={false} />);
    expect(screen.getByTestId('other-row').style.cursor).toBe('');
  });

  it('a finger or a Pencil wears none', () => {
    render(<Harness save={() => true} paint={painter()} />);
    pointer('pointermove', 0, screen.getByTestId('words'), 'touch');
    expect(screen.getByTestId('row').style.cursor).toBe('');
  });
});

// The owner, 2026-11-02: a Pencil held still on a verse is the verse's hold — the stroke its press began gives way to it.
describe('a Pencil\'s stroke and the verse\'s hold', () => {
  beforeEach(() => {
    jest.spyOn(window, 'requestAnimationFrame').mockReturnValue(1);
    jest.spyOn(window, 'cancelAnimationFrame').mockImplementation(() => undefined);
    wordsStand((_root, x) => (x === 100 ? null : { verse: '1:1', index: x === 20 ? 2 : 0 }));
  });
  afterEach(() => jest.restoreAllMocks());

  it('hides the preview of a reserved hold and drops it on lift without saving', () => {
    const save = jest.fn((_change: MarksChange) => true);
    const paint = painter();
    render(<Harness save={save} paint={paint} armed={false} />);
    const words = screen.getByTestId('words');
    pointer('pointerdown', 0, words, 'pen');
    expect(paint.draw).toHaveBeenCalled();
    act(() => { expect(take(1, () => true)).toEqual(expect.any(Function)); });
    expect(paint.release).toHaveBeenCalledWith(null);
    pointer('pointerup', 0, words, 'pen');
    expect(save).not.toHaveBeenCalled();
  });

  it('has nothing to give up for a pointer that drew nothing', () => {
    render(<Harness save={() => true} paint={painter()} armed={false} />);
    expect(take(7, () => true)).toEqual(expect.any(Function));
  });

  // Codex, 02.11: a finger still painting while the Pencil rests — the hold does not open over it.
  it('refuses a hold while another pointer\'s stroke goes on', () => {
    render(<Harness save={() => true} paint={painter()} />);
    pointer('pointerdown', 0, screen.getByTestId('words'), 'touch');
    expect(take(7, () => true)).toBe(false);
  });
});

describe('the reader deciding between a Pencil hold and a saved stroke', () => {
  const existing: BookMarks = { '1:1': { m: [[0, 0, 'red']] } };
  const text = { id: 'hebrews', chapters: [['one two three']] };
  const advance = (ms: number) => act(() => { jest.advanceTimersByTime(ms); });

  function Reader({ save, paint, startArmed = false }: {
    save: (change: MarksChange) => boolean; paint: ReturnType<typeof painter>; startArmed?: boolean;
  }) {
    const rootRef = useRef<HTMLElement | null>(null);
    const [armed, setArmed] = useState(startArmed);
    const copy = useVerseCopy({ textRef: rootRef, text, bible: 'kjv', bookId: 'Hebrews', enabled: !armed });
    const takeForHold = useMarkStrokes({
      rootRef, ready: true, order, save, armed,
      begin: (pen) => armed || pen ? { tool: 'marker', color: 'red' } : null, painter: paint, enabled: true,
    });
    return (
      <>
        <button aria-pressed={armed}>Marker</button>
        <VerseHoldSurface copy={copy} articleRef={rootRef} className="" onPenHold={(pointerId, stillHeldAt) => {
          const ownsStroke = takeForHold(pointerId, stillHeldAt);
          if (!ownsStroke) return false;
          return () => {
            if (!ownsStroke()) return false;
            setArmed(false);
            return true;
          };
        }}>
          <p data-verse="1:1"><span data-verse-text="">one two three</span></p>
        </VerseHoldSurface>
        <VerseMenu copy={copy} />
      </>
    );
  }

  beforeEach(() => {
    jest.useFakeTimers();
    wordsStand((_root, x) => ({ verse: '1:1', index: x === 0 ? 0 : 1 }));
  });
  afterEach(() => jest.useRealTimers());

  it.each([0, 2])('selects the verse without saving after a small crossing and release at %ipx', (lift) => {
    const save = jest.fn((_change: MarksChange) => true);
    const paint = painter();
    paint.shown.mockReturnValue(existing);
    render(<Reader save={save} paint={paint} startArmed />);
    const verse = screen.getByText('one two three');

    pointer('pointerdown', 0, verse, 'pen');
    pointer('pointermove', 2, verse, 'pen');
    advance(32);
    if (lift === 0) pointer('pointermove', 0, verse, 'pen');
    advance(LONG_PRESS_MS);
    pointer('pointerup', lift, verse, 'pen');

    expect(screen.getByRole('menu')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Marker' })).toHaveAttribute('aria-pressed', 'false');
    expect(save).not.toHaveBeenCalled();
    expect(paint.release).toHaveBeenLastCalledWith(null);
  });

  it.each([
    [2, 32, 2, { '1:1': { m: [[0, 1, 'red']] } }],
    [20, LONG_PRESS_MS + 30, 0, { '1:1': { m: [[0, 0, 'red']] } }],
  ])('keeps a stroke moved %ipx and released after %ims', (reach, duration, lift, expected) => {
    const save = jest.fn((_change: MarksChange) => true);
    render(<Reader save={save} paint={painter()} />);
    const verse = screen.getByText('one two three');

    pointer('pointerdown', 0, verse, 'pen');
    pointer('pointermove', reach, verse, 'pen');
    advance(16);
    if (lift === 0) pointer('pointermove', 0, verse, 'pen');
    advance(duration - 16);
    pointer('pointerup', lift, verse, 'pen');

    expect(screen.queryByRole('menu')).not.toBeInTheDocument();
    expect(save).toHaveBeenCalledTimes(1);
    expect(save.mock.calls[0][0]({})).toEqual(expected);
  });

  // BUG-20261215-pencil-hold-dropped-at-lift: the owner's Pencil drifted 10.1–14.4 px as it lifted after a counted hold.
  it.each([true, false])('takes a counted hold that drifts 14 px as the Pencil lifts for the hold, saving no stroke (move event: %s)', (sendMove) => {
    const save = jest.fn((_change: MarksChange) => true);
    render(<Reader save={save} paint={painter()} startArmed />);
    const verse = screen.getByText('one two three');

    pointer('pointerdown', 0, verse, 'pen');
    advance(LONG_PRESS_MS + 30);
    if (sendMove) {
      pointer('pointermove', 14, verse, 'pen');
      advance(32);
    }
    pointer('pointerup', 14, verse, 'pen');

    expect(save).not.toHaveBeenCalled();
  });

  // The owner, 2026-12-17: «должно сразу показать контекстное меню, пока ещё даже Pencil касается… тогда сдвиг не имеет
  // смысла никакого» — once the hold's time has run the menu is open, and the stroke stays dropped however far the Pencil goes.
  // Codex review, 17.12: a hold that already opened its menu, then lost to the system, is reported as held, not cancelled.
  it('reports a Pencil hold that opened its menu as held when the system then takes the contact', () => {
    const save = jest.fn((_change: MarksChange) => true);
    render(<Reader save={save} paint={painter()} startArmed />);
    const verse = screen.getByText('one two three');

    pointer('pointerdown', 0, verse, 'pen');
    advance(LONG_PRESS_MS + 30);
    expect(screen.getByRole('menu')).toBeInTheDocument();
    jest.mocked(recordDiagnostic).mockClear();
    pointer('pointercancel', 0, verse, 'pen');

    const marks = jest.mocked(recordDiagnostic).mock.calls.filter(([name]) => name === 'mark').map(([, data]) => (data as { result?: string }).result);
    expect(marks).toEqual(['held']);
    expect(save).not.toHaveBeenCalled();
  });

  it.each([true, false])('keeps the menu a Pencil\'s hold opened however far it moves after, saving no stroke (move event: %s)', (sendMove) => {
    const save = jest.fn((_change: MarksChange) => true);
    render(<Reader save={save} paint={painter()} startArmed />);
    const verse = screen.getByText('one two three');

    pointer('pointerdown', 0, verse, 'pen');
    pointer('pointermove', 2, verse, 'pen');
    advance(LONG_PRESS_MS + 30);
    expect(screen.getByRole('menu')).toBeInTheDocument();
    if (sendMove) {
      pointer('pointermove', 200, verse, 'pen');
      advance(32);
    }
    pointer('pointerup', 200, verse, 'pen');

    expect(screen.getByRole('menu')).toBeInTheDocument();
    expect(save).not.toHaveBeenCalled();
  });

  /*
   * Safari on the iPad, recorded in the simulator (iOS 26.1, 2026-12-15): the stroke captures the pen for the whole text, and
   * with the pen's next move Safari says it went out of the word it was on — without saying where to. React reads that as
   * the pen leaving the text, and the hold was let go without a word: the Pencil painted the verse instead of opening its
   * menu (BUG-20261102-pencil-hold-refused-by-jitter). Chrome names the element it went to.
   */
  it.each([true, false])('keeps the Pencil\'s hold through the captured pen\'s pointerout that names no element (tool in hand: %s)', (startArmed) => {
    const captured = new Map<number, Element>();
    const proto = HTMLElement.prototype as unknown as Record<string, unknown>;
    const before = { set: proto.setPointerCapture, has: proto.hasPointerCapture };
    proto.setPointerCapture = function capture(this: Element, id: number) { captured.set(id, this); };
    proto.hasPointerCapture = function has(this: Element, id: number) { return captured.get(id) === this; };
    try {
      const save = jest.fn((_change: MarksChange) => true);
      render(<Reader save={save} paint={painter()} startArmed={startArmed} />);
      const verse = screen.getByText('one two three');
      const article = verse.closest('article')!;

      pointer('pointerdown', 0, verse, 'pen');
      expect(captured.get(1)).toBe(article);
      pointer('pointerout', 1, verse, 'pen');
      pointer('pointerover', 1, article, 'pen');
      pointer('pointermove', 1, article, 'pen');
      advance(LONG_PRESS_MS + 30);
      pointer('pointerup', 1, article, 'pen');
      captured.clear();
      pointer('pointerout', 1, article, 'pen');

      expect(screen.getByRole('menu', { name: 'bible.copy.chosenMenu' })).toBeInTheDocument();
      expect(save).not.toHaveBeenCalled();
    } finally {
      proto.setPointerCapture = before.set;
      proto.hasPointerCapture = before.has;
    }
  });

  /*
   * The owner's iPad, 2026-12-15: a Pencil's tap on the empty place beside a verse's last line marked the line's last word. The
   * browser's caret snaps to the nearest letter at any distance, as here: thirteen letters, 10 px each, on one line 24 px high.
   */
  describe('on the empty place beside the verse\'s words (BUG-20261215-stroke-starts-on-empty-place)', () => {
    const WORDS_END = 130;
    const EMPTY = 300;
    const doc = document as unknown as { caretRangeFromPoint?: (x: number) => Range };
    const ranges = Range.prototype as unknown as { getClientRects?: () => DOMRect[] };
    const rectsBefore = ranges.getClientRects;

    beforeEach(() => {
      const actual = jest.requireActual<typeof import('@/components/bible/marks/verseWordDom')>('@/components/bible/marks/verseWordDom');
      jest.mocked(wordAtPoint).mockImplementation(actual.wordAtPoint);
      jest.mocked(wordPressedAt).mockImplementation(actual.wordPressedAt);
      doc.caretRangeFromPoint = (x) => {
        const letters = screen.getByText('one two three').firstChild!;
        const range = document.createRange();
        range.setStart(letters, Math.min(Math.round(x / 10), 'one two three'.length));
        return range;
      };
      ranges.getClientRects = function rects(this: Range) {
        return [{ left: this.startOffset * 10, right: this.endOffset * 10, top: 0, bottom: 24, height: 24 } as DOMRect];
      };
    });
    afterEach(() => {
      delete doc.caretRangeFromPoint;
      ranges.getClientRects = rectsBefore;
    });

    it.each(['pen', 'touch', 'mouse'])('a tap of a %s paints nothing', (input) => {
      const save = jest.fn((_change: MarksChange) => true);
      const paint = painter();
      render(<Reader save={save} paint={paint} startArmed />);
      const verse = screen.getByText('one two three');

      pointer('pointerdown', EMPTY, verse, input);
      advance(60);
      pointer('pointerup', EMPTY, verse, input);

      expect(paint.draw).not.toHaveBeenCalled();
      expect(save).not.toHaveBeenCalled();
      expect(screen.queryByRole('menu')).not.toBeInTheDocument();
    });

    it.each([true, false])('a Pencil\'s hold opens the verse\'s menu and paints nothing (tool in hand: %s)', (startArmed) => {
      const save = jest.fn((_change: MarksChange) => true);
      const paint = painter();
      render(<Reader save={save} paint={paint} startArmed={startArmed} />);
      const verse = screen.getByText('one two three');

      pointer('pointerdown', EMPTY, verse, 'pen');
      advance(LONG_PRESS_MS + 30);
      pointer('pointerup', EMPTY, verse, 'pen');

      expect(screen.getByRole('menu', { name: 'bible.copy.chosenMenu' })).toBeInTheDocument();
      expect(paint.draw).not.toHaveBeenCalled();
      expect(save).not.toHaveBeenCalled();
    });

    // Choosing several, a press anywhere on a verse is the choice's, a Pencil's beside the words as a finger's.
    it('while verses are chosen, a Pencil\'s tap there takes the verse off, and paints nothing', () => {
      const save = jest.fn((_change: MarksChange) => true);
      render(<Reader save={save} paint={painter()} />);
      const verse = screen.getByText('one two three');
      const row = verse.closest('[data-verse]')!;
      const tap = () => {
        pointer('pointerdown', EMPTY, verse, 'pen');
        advance(60);
        pointer('pointerup', EMPTY, verse, 'pen');
        act(() => { verse.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail: 1, clientX: EMPTY })); });
      };
      tap();
      expect(row).not.toHaveAttribute('data-verse-chosen');

      pointer('pointerdown', EMPTY, verse, 'pen');
      advance(LONG_PRESS_MS + 30);
      pointer('pointerup', EMPTY, verse, 'pen');
      act(() => { document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); });
      advance(1000);
      expect(screen.queryByRole('menu')).not.toBeInTheDocument();
      expect(row).toHaveAttribute('data-verse-chosen');
      tap();
      expect(row).not.toHaveAttribute('data-verse-chosen');
      expect(save).not.toHaveBeenCalled();
    });

    it('a stroke begun on a word still reaches the line\'s last word when the hand runs past its end', () => {
      const save = jest.fn((_change: MarksChange) => true);
      render(<Reader save={save} paint={painter()} />);
      const verse = screen.getByText('one two three');

      pointer('pointerdown', 45, verse, 'pen');
      pointer('pointermove', EMPTY, verse, 'pen');
      advance(32);
      pointer('pointerup', EMPTY, verse, 'pen');

      expect(save).toHaveBeenCalledTimes(1);
      expect(save.mock.calls[0][0]({})).toEqual({ '1:1': { m: [[1, 2, 'red']] } });
    });

    it('a tap a little past the last letter is still the word\'s: a hand is not that exact', () => {
      const save = jest.fn((_change: MarksChange) => true);
      render(<Reader save={save} paint={painter()} />);
      const verse = screen.getByText('one two three');

      pointer('pointerdown', WORDS_END + 8, verse, 'pen');
      advance(60);
      pointer('pointerup', WORDS_END + 8, verse, 'pen');

      expect(save.mock.calls[0][0]({})).toEqual({ '1:1': { m: [[2, 2, 'red']] } });
    });
  });

  it('does not select a verse over a finger stroke that started before the Pencil\'s hold ran its time', () => {
    wordsStand((_root, x) => x === 0 ? null : { verse: '1:1', index: 1 });
    const save = jest.fn((_change: MarksChange) => true);
    render(<Reader save={save} paint={painter()} startArmed />);
    const verse = screen.getByText('one two three');

    pointer('pointerdown', 0, verse, 'pen');
    advance(LONG_PRESS_MS - 100);
    pointer('pointerdown', 2, verse, 'touch', 2);
    advance(130);
    pointer('pointerup', 0, verse, 'pen');
    pointer('pointerup', 2, verse, 'touch', 2);

    expect(screen.queryByRole('menu')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Marker' })).toHaveAttribute('aria-pressed', 'true');
    expect(save).toHaveBeenCalledTimes(1);
    expect(save.mock.calls[0][0]({})).toEqual({ '1:1': { m: [[1, 1, 'red']] } });
  });
});
