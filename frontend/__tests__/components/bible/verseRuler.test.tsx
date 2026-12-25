import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { useState } from 'react';

import { VerseRuler } from '@/components/bible/VerseRuler';

import type { PickedPassage } from '@/utils/passagePick';

jest.mock('@locales/useTranslation', () => ({ useTranslation: () => ({ t: (key: string, values?: { number?: number; verse?: string }) => (values ? `${key} ${values.number ?? values.verse}` : key), language: 'ru' }) }));

const CELL = 30;
const amos: PickedPassage = { chapter: 2, fromVerse: 6, toChapter: 2, toVerse: 16 };
const name = ({ chapter, fromVerse, toChapter, toVerse }: PickedPassage) => `${chapter}:${fromVerse}–${toChapter}:${toVerse}`;
const changed = jest.fn();
const pulledTo = jest.fn();

function Ruler({ start = amos, book = 'Amos', marked, fit }: { start?: PickedPassage; book?: string; fit?: (passage: PickedPassage, end: 'first' | 'last', before: PickedPassage) => PickedPassage; marked?: (at: { chapter: number; verse: number }) => boolean }) {
  const [passage, setPassage] = useState(start);
  return (
    <>
      <output role="status">{name(passage)}</output>
      <button type="button" onClick={() => setPassage(start)}>back</button>
      <VerseRuler bible="rst" book={book} passage={passage} cell={CELL} marked={marked} fit={fit}
        onPull={(next) => { pulledTo(name(next)); setPassage(next); }} onChange={(next) => { changed(next && name(next)); if (next) setPassage(next); }} />
    </>
  );
}
const stands = () => screen.getByRole('status').textContent;
const grip = (end: 'first' | 'last') => screen.getByRole('slider', { name: `comment.ruler.${end}` });
const pull = (element: HTMLElement, verses: number, end: 'pointerUp' | 'pointerCancel' = 'pointerUp') => {
  fireEvent.pointerDown(element, { pointerId: 1, clientX: 100, button: 0 });
  fireEvent.pointerMove(window, { pointerId: 1, clientX: 100 + verses * CELL });
  fireEvent[end](window, { pointerId: 1, clientX: 100 + verses * CELL });
};

/** jsdom has no PointerEvent: a mouse event that keeps the pointer's id. */
class TestPointerEvent extends MouseEvent {
  pointerId: number;
  constructor(type: string, init: PointerEventInit = {}) { super(type, init); this.pointerId = init.pointerId ?? 0; }
}

describe('the ruler of a passage\'s verses', () => {
  const realPointerEvent = window.PointerEvent;
  beforeAll(() => { window.PointerEvent = TestPointerEvent as unknown as typeof PointerEvent; });
  afterAll(() => { window.PointerEvent = realPointerEvent; });
  beforeEach(() => jest.clearAllMocks());

  it('moves one end by as many verses as it is pulled, over a chapter\'s edge too', () => {
    render(<Ruler />);
    pull(grip('last'), -2);
    expect(stands()).toBe('2:6–2:14');
    pull(grip('first'), 3);
    expect(stands()).toBe('2:9–2:14');
    pull(grip('last'), 4);
    expect(stands()).toBe('2:9–3:2');
    pull(grip('first'), -9);
    expect(stands()).toBe('1:15–3:2');
  });

  it('flips when an end is pulled past the other, as the reader\'s grips do', () => {
    render(<Ruler start={{ chapter: 2, fromVerse: 6, toChapter: 2, toVerse: 8 }} />);
    pull(grip('first'), 5);
    expect(stands()).toBe('2:8–2:11');
  });

  it('moves the whole passage by its middle, keeping its length and stopping at the book\'s ends', () => {
    render(<Ruler />);
    pull(screen.getByTestId('ruler-band'), -2);
    expect(stands()).toBe('2:4–2:14');
    pull(screen.getByTestId('ruler-band'), -300);
    expect(stands()).toBe('1:1–1:11');
  });

  it('answers a pressed verse by the reader\'s rule', () => {
    render(<Ruler />);
    fireEvent.click(screen.getByRole('button', { name: '3:1' }));
    expect(stands()).toBe('2:6–3:1');
    fireEvent.click(screen.getByRole('button', { name: '3:1' }));
    expect(stands()).toBe('2:6–2:16');
    fireEvent.click(screen.getByRole('button', { name: '2:8' }));
    expect(stands()).toBe('2:8–2:16');
  });

  it('moves an end by the arrow keys and stops it at the other', () => {
    render(<Ruler start={{ chapter: 2, fromVerse: 6, toChapter: 2, toVerse: 7 }} />);
    fireEvent.keyDown(grip('first'), { key: 'ArrowRight' });
    fireEvent.keyDown(grip('first'), { key: 'ArrowRight' });
    expect(stands()).toBe('2:7–2:7');
    expect(grip('first')).toHaveAttribute('aria-valuetext', '2:7');
  });

  it('says the passage under the finger, and the change once — when let go of', () => {
    jest.useFakeTimers();
    render(<Ruler />);
    fireEvent.pointerDown(grip('last'), { pointerId: 1, clientX: 100, button: 0 });
    fireEvent.pointerMove(window, { pointerId: 1, clientX: 100 - CELL });
    act(() => { jest.advanceTimersByTime(50); });
    expect(pulledTo).toHaveBeenLastCalledWith('2:6–2:15');
    expect(changed).not.toHaveBeenCalled();
    fireEvent.pointerUp(window, { pointerId: 1, clientX: 100 - 2 * CELL });
    expect(changed.mock.calls).toEqual([['2:6–2:14']]);
    jest.useRealTimers();
  });

  // Codex review, 2026-12-25: a pull too short for a verse wrote the reference anew, in the reader's numbers.
  it('says nothing changed when it is let go of where it was taken', () => {
    render(<Ruler />);
    fireEvent.pointerDown(grip('last'), { pointerId: 1, clientX: 100, button: 0 });
    fireEvent.pointerMove(window, { pointerId: 1, clientX: 108 });
    fireEvent.pointerUp(window, { pointerId: 1, clientX: 108 });
    expect(changed.mock.calls).toEqual([[null]]);
  });

  it('gives up a pull that its own end cuts short', () => {
    const view = render(<Ruler />);
    fireEvent.pointerDown(grip('last'), { pointerId: 1, clientX: 100, button: 0 });
    fireEvent.pointerMove(window, { pointerId: 1, clientX: 100 - 2 * CELL });
    view.unmount();
    expect(changed).toHaveBeenLastCalledWith(null);
  });

  it('takes the next press after a release the page never saw', () => {
    render(<Ruler />);
    fireEvent.pointerDown(grip('last'), { pointerId: 1, clientX: 100, button: 0 });
    pull(grip('last'), -2);
    expect(stands()).toBe('2:6–2:14');
  });

  it('closes the pull whose release was lost, as it was last shown, even when the next press moves nothing', async () => {
    render(<Ruler />);
    fireEvent.pointerDown(grip('last'), { pointerId: 1, clientX: 100, button: 0 });
    fireEvent.pointerMove(window, { pointerId: 1, clientX: 100 - 2 * CELL });
    await waitFor(() => expect(pulledTo).toHaveBeenLastCalledWith('2:6–2:14'));
    fireEvent.pointerDown(grip('last'), { pointerId: 1, clientX: 40, button: 0 });
    fireEvent.pointerUp(window, { pointerId: 1, clientX: 40 });
    expect(changed.mock.calls).toEqual([['2:6–2:14']]);
  });

  it('moves the whole passage by the arrows with Shift', () => {
    render(<Ruler />);
    fireEvent.keyDown(grip('last'), { key: 'ArrowRight', shiftKey: true });
    expect(stands()).toBe('2:7–3:1');
  });

  it('changes nothing on a grip only touched, and ignores a second finger', () => {
    render(<Ruler />);
    fireEvent.pointerDown(grip('last'), { pointerId: 1, clientX: 100, button: 0 });
    fireEvent.pointerMove(window, { pointerId: 2, clientX: 400 });
    fireEvent.pointerUp(window, { pointerId: 2, clientX: 400 });
    fireEvent.pointerUp(window, { pointerId: 1, clientX: 102 });
    expect(changed).not.toHaveBeenCalled();
    expect(stands()).toBe('2:6–2:16');
  });

  describe('beside another paragraph (the rule is the reader\'s, `fit`)', () => {
    /** Another paragraph stands on 3:3–8: an end inside it takes it whole. */
    const fit = jest.fn((passage: PickedPassage, _end: 'first' | 'last') => (passage.toChapter === 3 && passage.toVerse >= 3 && passage.toVerse < 8 ? { ...passage, toVerse: 8 } : passage));

    it('puts a pulled end where the rule lets it stand, and says which end it was', () => {
      render(<Ruler fit={fit} />);
      pull(grip('last'), 4);
      expect(stands()).toBe('2:6–3:8');
      expect(fit.mock.calls.at(-1)![1]).toBe('last');
      pull(grip('first'), 25);
      expect(fit.mock.calls.at(-1)![1]).toBe('last');
    });

    it('lets the whole passage pass over it', () => {
      render(<Ruler fit={fit} />);
      pull(screen.getByTestId('ruler-band'), 4);
      expect(stands()).toBe('2:10–3:4');
      expect(fit).not.toHaveBeenCalled();
    });

    it('takes an arrow past a paragraph taken whole, not stuck at its end', () => {
      render(<Ruler fit={fit} start={{ chapter: 2, fromVerse: 6, toChapter: 3, toVerse: 8 }} />);
      fireEvent.keyDown(grip('last'), { key: 'ArrowLeft' });
      expect(stands()).toBe('2:6–3:2');
    });
  });

  it('draws a stretch of a long book, not all of it, and marks the verses other comments stand on', () => {
    render(<Ruler book="Psalms" start={{ chapter: 118, fromVerse: 10, toChapter: 118, toVerse: 12 }} marked={({ verse }) => verse === 11} />);
    expect(screen.getAllByRole('button').length).toBeLessThan(120);
    expect(screen.getByRole('button', { name: '118:11, comment.placeTaken' })).toBeInTheDocument();
  });
});
