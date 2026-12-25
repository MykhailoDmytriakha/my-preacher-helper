import { act, renderHook } from '@testing-library/react';

import { movedPart, arrivalTarget, sightShift, touchedVerse, useChosenVerseInSight } from '@/components/bible/readerSight';

// Visual pass 2026-11-07, live on a 390 px phone: a verse held at 694–788 px went under the bar of the verses chosen (its top
// at 652 px), and a paragraph written on the verse at the top got its heading under the header.
describe('how far the text moves so a thing is seen', () => {
  const room = { top: 64, bottom: 652 };

  it('leaves a thing already in the room where it is', () => {
    expect(sightShift({ top: 300, bottom: 360 }, room)).toBe(0);
  });

  it('brings a verse under the bar up above it, with air', () => {
    expect(sightShift({ top: 694, bottom: 788 }, room)).toBe(788 - 652 + 12);
  });

  it('brings a heading under the header down below it, with air', () => {
    expect(sightShift({ top: 43, bottom: 69 }, room)).toBe(43 - 64 - 12);
  });

  it('shows the start of a thing taller than the room, never pushing its top out', () => {
    expect(sightShift({ top: 400, bottom: 1400 }, room)).toBe(400 - 64 - 12);
  });

  it('moves nothing for a thing at the very top that runs past the bottom', () => {
    expect(sightShift({ top: 70, bottom: 900 }, room)).toBe(0);
  });
});

describe('the verse just pressed or held', () => {
  const at = (chapter: number, verse: number) => ({ chapter, verse });

  it('is the one that started the choice', () => {
    expect(touchedVerse(null, [at(3, 24)])).toEqual(at(3, 24));
  });

  it('is the one a press added', () => {
    expect(touchedVerse([at(3, 18)], [at(3, 18), at(3, 20)])).toEqual(at(3, 20));
  });

  it('is the far end of a hold below the choice', () => {
    expect(touchedVerse([at(3, 18)], [at(3, 18), at(3, 19), at(3, 20), at(3, 21)])).toEqual(at(3, 21));
  });

  it('is the far end of a hold above the choice, across a chapter', () => {
    expect(touchedVerse([at(3, 2)], [at(3, 2), at(2, 22), at(2, 23), at(3, 1)])).toEqual(at(2, 22));
  });

  it('is none when a verse was let go or the choice ended', () => {
    expect(touchedVerse([at(3, 18), at(3, 20)], [at(3, 18)])).toBeNull();
    expect(touchedVerse([at(3, 18)], null)).toBeNull();
  });
});

// Codex review of the visual pass, 2026-11-07: a finger resting on the text while the Pencil held a verse — the Pencil
// lifted, the text slid 202 px under the finger. The text moves once no pointer is down, and 120 ms after the last lift.
describe('the verse just chosen, kept above the bar', () => {
  const box = (top: number, bottom: number) => ({ top, bottom, left: 0, right: 0, width: 0, height: bottom - top, x: 0, y: top, toJSON: () => ({}) }) as DOMRect;
  const pointer = (type: string, pointerId: number) => {
    const event = new Event(type, { bubbles: true });
    Object.defineProperty(event, 'pointerId', { value: pointerId });
    window.dispatchEvent(event);
  };

  beforeEach(() => jest.useFakeTimers());
  afterEach(() => { jest.useRealTimers(); document.body.innerHTML = ''; });

  it('moves the text only after every pointer is lifted, and only as far as the bar needs', () => {
    const article = document.createElement('article');
    const row = document.createElement('div');
    row.setAttribute('data-verse', '3:24');
    row.getBoundingClientRect = () => box(694, 788);
    article.append(row);
    const bar = document.createElement('div');
    bar.setAttribute('data-verse-bar', '');
    bar.getBoundingClientRect = () => box(652, 832);
    document.body.append(article, bar);
    const scrollTo = jest.fn();
    const surface = { target: window, top: () => 1000, scrollTo, height: () => 844, contentHeight: () => 5000, edge: () => 0, bottom: () => 844, anchoring: () => undefined, stopGlide: () => undefined };
    const props = { textRef: { current: article }, surfaceRef: { current: surface }, readingInsetRef: { current: 64 } };

    const { rerender } = renderHook(({ picked }) => useChosenVerseInSight({ picked, ...props }), { initialProps: { picked: null as { chapter: number; verse: number }[] | null } });
    pointer('pointerdown', 1); // the finger resting on the text
    pointer('pointerdown', 2); // the Pencil holding the verse
    rerender({ picked: [{ chapter: 3, verse: 24 }] });
    pointer('pointerup', 2);
    act(() => { jest.advanceTimersByTime(500); });
    expect(scrollTo).not.toHaveBeenCalled();
    pointer('pointerup', 1);
    act(() => { jest.advanceTimersByTime(100); });
    expect(scrollTo).not.toHaveBeenCalled();
    act(() => { jest.advanceTimersByTime(30); });
    expect(scrollTo).toHaveBeenCalledWith(1000 + (788 - 652 + 12));
  });
});

// BUG-20261107-jump-hides-paragraph-heading, measured on the stand (Col 3:18 starts two paragraphs): a jump put the verse on the
// reading line and its headings above it — at 10 and 44 px under a header ending at 57 px on a phone.
describe('where a jump to a verse lands', () => {
  const at = (element: HTMLElement, top: number) => {
    element.getBoundingClientRect = () => ({ top, bottom: top + 30, left: 0, right: 0, width: 0, height: 30, x: 0, y: top, toJSON: () => ({}) });
    return element;
  };
  const verseRow = (key: string, top: number) => {
    const row = at(document.createElement('div'), top);
    row.dataset.verse = key;
    return row;
  };
  const heading = (top: number) => {
    const head = at(document.createElement('div'), top);
    head.setAttribute('data-paragraph-head', `head-${top}`);
    return head;
  };
  const page = (...elements: HTMLElement[]) => {
    document.body.replaceChildren(...elements);
    return elements;
  };

  it('is the verse itself when no paragraph starts at it', () => {
    const [, row] = page(verseRow('3:17', 100), verseRow('3:18', 200));
    expect(arrivalTarget(row, 700)).toBe(row);
  });

  it('is the topmost heading of the paragraphs the verse starts', () => {
    const [, outer, , row] = page(verseRow('3:17', 60), heading(130), heading(164), verseRow('3:18', 200));
    expect(arrivalTarget(row, 700)).toBe(outer);
  });

  it('is not a heading of the verse before', () => {
    const [, , row] = page(heading(60), verseRow('3:17', 100), verseRow('3:18', 200));
    expect(arrivalTarget(row, 700)).toBe(row);
  });

  it('is the verse when its headings would push it past the upper half of the room', () => {
    const [, row] = page(heading(-200), verseRow('3:18', 200));
    expect(arrivalTarget(row, 700)).toBe(row);
  });
});

describe('movedPart', () => {
  const run = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => ({ chapter: 2, verse: from + i }));
  const at = (verse: number) => ({ chapter: 2, verse });

  it('is the end that moved, also when the passage grew shorter', () => {
    expect(movedPart(run(6, 16), run(6, 14))).toEqual({ from: at(14), to: at(14) });
    expect(movedPart(run(6, 16), run(3, 16))).toEqual({ from: at(3), to: at(3) });
  });

  it('is the whole passage when it moved whole, and nothing when it only came or stayed', () => {
    expect(movedPart(run(6, 8), run(9, 11))).toEqual({ from: at(9), to: at(11) });
    expect(movedPart(null, run(6, 8))).toBeNull();
    expect(movedPart(run(6, 8), run(6, 8))).toBeNull();
  });
});
