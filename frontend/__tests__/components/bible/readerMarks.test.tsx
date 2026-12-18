import { act, fireEvent, render, screen } from '@testing-library/react';
import { useRef } from 'react';

import { useReaderMarks } from '@/components/bible/marks/useReaderMarks';
import { VerseMenu } from '@/components/bible/verseCopy/VerseMenu';
import { VerseHoldSurface } from '@/components/bible/verseCopy/VerseHoldSurface';
import { useVerseCopy } from '@/components/bible/verseCopy/useVerseCopy';
import { LONG_PRESS_MS } from '@/hooks/useLongPress';

import type { BookText } from '@/utils/bibleText';

jest.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string, options?: { meaning?: string }) => (options?.meaning ? `${key}:${options.meaning}` : key) }),
}));
jest.mock('@/providers/AuthProvider', () => ({ useAuth: () => ({ user: { uid: 'alice' } }) }));
jest.mock('@/components/bible/marks/verseWordDom', () => ({
  ...jest.requireActual('@/components/bible/marks/verseWordDom'),
  wordAtPoint: () => null,
  wordPressedAt: () => null,
}));
jest.mock('@/components/bible/marks/markStore', () => ({
  ...jest.requireActual('@/components/bible/marks/markStore'),
  useBookMarks: () => ({ marks: {}, save: jest.fn(), ready: true, writable: true, others: [], sync: null }),
}));

/*
 * The text's manner where marks can be made is set once: switched with the tool, it restyled every word
 * of the book on each tap — half a second in the iPad's Psalms (2026-10-16, measured in WebKit).
 */
beforeAll(() => {
  Object.defineProperty(globalThis, 'CSS', { configurable: true, value: { highlights: { set: jest.fn(), delete: jest.fn() } } });
  Object.defineProperty(window, 'Highlight', { configurable: true, value: class {} });
});
afterAll(() => {
  Reflect.deleteProperty(globalThis, 'CSS');
  Reflect.deleteProperty(window, 'Highlight');
});

const text = { chapters: [['In the beginning']] } as unknown as BookText;

function Reader() {
  const textRef = useRef<HTMLElement | null>(null);
  const marks = useReaderMarks({ textRef, text, ready: true, bible: 'kjv', bookId: 'Genesis' });
  return (
    <>
      {marks.tools}
      <article ref={textRef} data-testid="text" className={marks.textClass} data-gesture-ignore={marks.gestureIgnore} />
    </>
  );
}

describe('the text where marks can be made', () => {
  it('keeps its manner when a tool is taken and put away: only the swipe back is kept off it', () => {
    render(<Reader />);
    const manner = screen.getByTestId('text').className;
    expect(manner).toContain('[touch-action:pan-y_pinch-zoom]');
    const marker = screen.getByRole('button', { name: /bible\.marks\.marker/ });
    fireEvent.click(marker);
    expect(screen.getByTestId('text').className).toBe(manner);
    expect(screen.getByTestId('text')).toHaveAttribute('data-gesture-ignore');
    fireEvent.click(marker);
    expect(screen.getByTestId('text').className).toBe(manner);
    expect(screen.getByTestId('text')).not.toHaveAttribute('data-gesture-ignore');
  });

  // Codex's review, 2026-10-16: pinched bigger with no tool in hand, the sideways pull pans to the clipped side.
  it('gives the sideways pull back to the browser while the page is pinched bigger and no tool is in hand', () => {
    const viewport = Object.assign(new EventTarget(), { scale: 2 });
    Object.defineProperty(window, 'visualViewport', { configurable: true, value: viewport });
    try {
      render(<Reader />);
      expect(screen.getByTestId('text').className).not.toContain('touch-action');
      fireEvent.click(screen.getByRole('button', { name: /bible\.marks\.marker/ }));
      expect(screen.getByTestId('text').className).toContain('[touch-action:pan-y_pinch-zoom]');
    } finally {
      Reflect.deleteProperty(window, 'visualViewport');
    }
  });
});

// Since 2026-12-17 the Pencil's hold opens the menu at its time (the owner: «пока ещё даже Pencil касается»), and the menu
// covers the tools. A tool or colour chosen while the Pencil is down, before the hold has run: the hold still opens the
// verse menu and puts the tool down to choose verses, as it did at the lift before (same result on the earlier code);
// the colour chosen stays the colour.
it.each(['tool', 'color'])('opens the verse menu at the hold\'s time after a %s chosen while the Pencil is held, the colour kept', (change) => {
  function ReaderWithHold() {
    const textRef = useRef<HTMLElement | null>(null);
    const marks = useReaderMarks({ textRef, text, ready: true, bible: 'kjv', bookId: 'Genesis' });
    const copy = useVerseCopy({ textRef, text, bible: 'kjv', bookId: 'Genesis', enabled: !marks.toolInHand });
    return (
      <>
        {marks.tools}
        <VerseHoldSurface copy={copy} articleRef={textRef} className="" onPenHold={marks.penHold}>
          <p data-verse="1:1"><span data-verse-text="">In the beginning</span></p>
        </VerseHoldSurface>
        <VerseMenu copy={copy} />
      </>
    );
  }

  jest.useFakeTimers();
  try {
    render(<ReaderWithHold />);
    const words = screen.getByText('In the beginning');
    const pencil = (type: string) => {
      const event = new MouseEvent(type, { bubbles: true, clientX: 40, clientY: 40 });
      Object.defineProperties(event, { pointerType: { value: 'pen' }, pointerId: { value: 1 } });
      fireEvent(words, event);
    };
    const marker = screen.getByRole('button', { name: /bible\.marks\.marker/ });
    if (change === 'color') fireEvent.click(marker);
    pencil('pointerdown');
    act(() => { jest.advanceTimersByTime(200); });
    const choice = change === 'tool' ? marker : screen.getByRole('button', { name: 'bible.marks.meaning.blue' });
    fireEvent.click(choice);
    act(() => { jest.advanceTimersByTime(LONG_PRESS_MS); });
    pencil('pointerup');
    expect(screen.getByRole('menu')).toBeInTheDocument();
    expect(marker).toHaveAttribute('aria-pressed', 'false');
    if (change === 'color') expect(choice).toHaveAttribute('aria-pressed', 'true');
  } finally {
    jest.useRealTimers();
  }
});
