import { act, fireEvent, render, screen } from '@testing-library/react';
import { useRef } from 'react';
import { toast } from 'sonner';

import { VerseHoldSurface } from '@/components/bible/verseCopy/VerseHoldSurface';
import { VerseMenu } from '@/components/bible/verseCopy/VerseMenu';
import { useVerseCopy } from '@/components/bible/verseCopy/useVerseCopy';
import { LONG_PRESS_MS } from '@/hooks/useLongPress';

jest.mock('sonner', () => ({ toast: Object.assign(jest.fn(), { success: jest.fn(), error: jest.fn() }) }));

const text = { id: 'hebrews', chapters: [['First verse.', 'Second verse.']] };

/** The real hold adapter, copy state and visible controls; the reader supplies the current input owner. */
function Reader({ enabled = true }: { enabled?: boolean }) {
  const articleRef = useRef<HTMLElement | null>(null);
  const copy = useVerseCopy({ textRef: articleRef, text, bible: 'kjv', bookId: 'Hebrews', enabled });
  return (
    <>
      <VerseHoldSurface copy={copy} articleRef={articleRef} className="">
        <p data-verse="1:1"><span data-verse-text="">First verse.</span></p>
        <p data-verse="1:2"><span data-verse-text="">Second verse.</span></p>
      </VerseHoldSurface>
      <VerseMenu copy={copy} />
    </>
  );
}

function pointer(target: Element, type: string, pointerType = 'touch') {
  const event = new MouseEvent(type, { bubbles: true, cancelable: true, clientX: 40, clientY: 40, button: 0 });
  Object.defineProperties(event, { pointerType: { value: pointerType }, pointerId: { value: 1 } });
  fireEvent(target, event);
}
const advance = (ms: number) => act(() => { jest.advanceTimersByTime(ms); });
const verse = () => screen.getByText('First verse.');
const chosen = () => Array.from(document.querySelectorAll('[data-verse-chosen]')).map((row) => row.getAttribute('data-verse'));

beforeEach(() => {
  jest.clearAllMocks();
  jest.useFakeTimers();
  window.getSelection()?.removeAllRanges();
});
afterEach(() => { jest.useRealTimers(); });

describe('the current owner of a held verse', () => {
  it.each([200, LONG_PRESS_MS + 30])('does not open a menu after a tool takes the input at %ims', (delay) => {
    const { rerender } = render(<Reader />);
    const words = verse();
    pointer(words, 'pointerdown');
    advance(delay);
    rerender(<Reader enabled={false} />);
    advance(LONG_PRESS_MS + 30);
    pointer(words, 'pointerup');
    expect(screen.queryByRole('menu')).not.toBeInTheDocument();
    expect(screen.queryByRole('region')).not.toBeInTheDocument();
  });

  it('does not revive a cleared multiple-verse choice when an old hold ends under a tool', () => {
    const { rerender } = render(<Reader />);
    fireEvent.contextMenu(verse());
    fireEvent.click(screen.getByRole('menuitem', { name: 'bible.copy.several' }));
    expect(chosen()).toEqual(['1:1']);
    const second = screen.getByText('Second verse.');
    pointer(second, 'pointerdown');
    advance(LONG_PRESS_MS + 30);
    rerender(<Reader enabled={false} />);
    expect(chosen()).toEqual([]);
    pointer(second, 'pointerup');
    expect(screen.queryByRole('menu')).not.toBeInTheDocument();
    expect(chosen()).toEqual([]);
  });

  // The owner, 2026-11-06: «долгий тап на стихе начинает выбирать» — a hold chooses the verse; since 2026-12-14 («убери это
  // меню… проверь, что для телефона и iPad будет похожее») it opens the menu of the verses chosen, the bar gone. How to add
  // more is said in the menu's head, in the words of the hand that held (visual pass, 2026-11-07): no toast over the text.
  it.each([['touch', 'bible.copy.severalHint'], ['mouse', 'bible.copy.severalHintMouse']])('starts the choice of verses on an ordinary %s hold and opens its menu, with the hint', (kind, hint) => {
    render(<Reader />);
    const words = verse();
    pointer(words, 'pointerdown', kind);
    advance(LONG_PRESS_MS + 30);
    pointer(words, 'pointerup', kind);
    expect(chosen()).toEqual(['1:1']);
    const menu = screen.getByRole('menu', { name: 'bible.copy.chosenMenu' });
    expect(menu.querySelector('[data-copy-hint]')).toHaveTextContent(new RegExp(`^${hint}$`));
    expect(toast).not.toHaveBeenCalled();
    expect(screen.getByRole('menuitem', { name: 'bible.copy.copyQuote' })).toBeInTheDocument();
  });

  it.each(['touch', 'mouse'])('takes no %s hold that starts with a tool already in hand', (kind) => {
    render(<Reader enabled={false} />);
    const words = verse();
    pointer(words, 'pointerdown', kind);
    advance(LONG_PRESS_MS + 30);
    pointer(words, 'pointerup', kind);
    expect(screen.queryByRole('menu')).not.toBeInTheDocument();
  });

  it('keeps right-click available for reading and silent while a tool owns the text', () => {
    const { rerender } = render(<Reader />);
    fireEvent.contextMenu(verse());
    expect(screen.getByRole('menu')).toBeInTheDocument();
    rerender(<Reader enabled={false} />);
    fireEvent.contextMenu(verse());
    expect(screen.queryByRole('menu')).not.toBeInTheDocument();
  });

  // The owner, 2026-12-17: the menu opens the moment the hold's time runs, the finger or Pencil still down — so a hold
  // given up before its time opens nothing, and once it has run the menu is open and nothing after takes it back.
  // The menu opened under the still-down finger: the click Safari sends at the lift lands on it, perhaps seconds later. Until a
  // new press begins in the menu, no pointer's click chooses there (the backdrop that closes it, or an item).
  // Codex review of the hold-time menu, 17.12.
  const contact = (target: Element, type: string, id: number, kind = 'touch') => {
    const event = new MouseEvent(type, { bubbles: true, cancelable: true, clientX: 40, clientY: 40, button: 0 });
    Object.defineProperties(event, { pointerType: { value: kind }, pointerId: { value: id } });
    fireEvent(target, event);
  };

  it('lets no palm unlock the menu while the hold\'s contact is down, nor a click it turned away, nor a context menu', () => {
    render(<Reader />);
    const words = verse();
    contact(words, 'pointerdown', 1, 'pen');
    advance(LONG_PRESS_MS + 30);
    const backdrop = document.querySelector<HTMLElement>('.fixed.inset-0 > button[aria-hidden="true"]')!;
    contact(backdrop, 'pointerdown', 2);
    contact(backdrop, 'pointerup', 2);
    contact(words, 'pointerup', 1, 'pen');
    fireEvent.click(backdrop, { detail: 1 });
    fireEvent.click(backdrop, { detail: 1 });
    fireEvent.contextMenu(backdrop);
    expect(screen.getByRole('menu')).toBeInTheDocument();
    contact(backdrop, 'pointerdown', 3);
    fireEvent.click(backdrop, { detail: 1 });
    expect(screen.queryByRole('menu')).not.toBeInTheDocument();
  });

  it('chooses nothing behind the menu when another finger lifts on a verse while the Pencil\'s hold opened it', () => {
    render(<Reader />);
    const second = screen.getByText('Second verse.');
    contact(verse(), 'pointerdown', 1, 'pen');
    advance(LONG_PRESS_MS - 100);
    contact(second, 'pointerdown', 2);
    advance(130);
    expect(chosen()).toEqual(['1:1']);
    contact(second, 'pointerup', 2);
    fireEvent.click(second, { detail: 1 });
    expect(chosen()).toEqual(['1:1']);
    expect(screen.getByRole('menu')).toBeInTheDocument();
  });

  it('takes the lift\'s click for no choice however late it comes, and a new press in the menu for one', () => {
    render(<Reader />);
    const words = verse();
    pointer(words, 'pointerdown');
    advance(LONG_PRESS_MS + 30);
    expect(screen.getByRole('menu')).toBeInTheDocument();
    advance(2500);
    pointer(words, 'pointerup');
    const backdrop = document.querySelector<HTMLElement>('.fixed.inset-0 > button[aria-hidden="true"]')!;
    fireEvent.click(backdrop, { detail: 1 });
    expect(screen.getByRole('menu')).toBeInTheDocument();
    fireEvent.pointerDown(backdrop);
    fireEvent.click(backdrop, { detail: 1 });
    expect(screen.queryByRole('menu')).not.toBeInTheDocument();
  });

  it.each(['pointercancel', 'pointerout'])('opens nothing when %s gives a hold up before its time, and keeps the menu after it', (cancel) => {
    render(<Reader />);
    const words = verse();
    pointer(words, 'pointerdown');
    advance(LONG_PRESS_MS - 100);
    pointer(words, cancel);
    advance(200);
    pointer(words, 'pointerup');
    expect(screen.queryByRole('menu')).not.toBeInTheDocument();

    pointer(words, 'pointerdown');
    advance(LONG_PRESS_MS + 30);
    expect(screen.getByRole('menu')).toBeInTheDocument();
    pointer(words, cancel);
    pointer(words, 'pointerup');
    expect(screen.getByRole('menu')).toBeInTheDocument();
  });

  it('accepts a new hold after the person puts the tool down', () => {
    const { rerender } = render(<Reader enabled={false} />);
    rerender(<Reader />);
    const words = verse();
    pointer(words, 'pointerdown');
    advance(LONG_PRESS_MS + 30);
    pointer(words, 'pointerup');
    expect(chosen()).toEqual(['1:1']);
    expect(screen.getByRole('menu', { name: 'bible.copy.chosenMenu' })).toBeInTheDocument();
  });
});
