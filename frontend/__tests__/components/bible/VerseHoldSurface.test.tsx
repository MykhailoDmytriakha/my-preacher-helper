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

describe('the system\'s selection while a finger\'s or a Pencil\'s menu is open', () => {
  /** What iPadOS does after the hold has opened the menu: it selects where its own long press landed, now outside the text. */
  const systemSelects = (node: Node) => {
    const range = document.createRange();
    range.selectNodeContents(node);
    window.getSelection()!.removeAllRanges();
    window.getSelection()!.addRange(range);
    act(() => { document.dispatchEvent(new Event('selectionchange')); });
  };
  const selected = () => window.getSelection()!.toString();
  const backdrop = () => document.querySelector<HTMLElement>('.fixed.inset-0 > button[aria-hidden="true"]')!;

  it.each(['touch', 'pen'])('takes off what the system selects over the menu or the page after a %s hold opened it', (hand) => {
    render(<Reader />);
    const words = verse();
    pointer(words, 'pointerdown', hand);
    advance(LONG_PRESS_MS + 30);
    const menu = screen.getByRole('menu');
    systemSelects(menu.querySelector('[data-menu-place]')!);
    expect(selected()).toBe('');
    systemSelects(document.body);
    expect(selected()).toBe('');
    pointer(words, 'pointerup', hand);
    expect(screen.getByRole('menu')).toBeInTheDocument();
  });

  it('leaves a selection in a field where the person writes', () => {
    render(<Reader />);
    const note = document.createElement('div');
    note.setAttribute('contenteditable', 'true');
    note.textContent = 'my own note';
    document.body.append(note);
    try {
      pointer(verse(), 'pointerdown');
      advance(LONG_PRESS_MS + 30);
      systemSelects(note);
      expect(selected()).toBe('my own note');
    } finally { note.remove(); }
  });

  it('leaves its own selection to a dialog opened over the menu', () => {
    render(<Reader />);
    pointer(verse(), 'pointerdown');
    advance(LONG_PRESS_MS + 30);
    const dialog = document.createElement('div');
    dialog.setAttribute('aria-modal', 'true');
    dialog.innerHTML = '<h2>A dialog over the menu</h2>';
    document.body.append(dialog);
    try {
      systemSelects(dialog.querySelector('h2')!);
      expect(selected()).toBe('A dialog over the menu');
    } finally { dialog.remove(); }
  });

  it('leaves the page\'s selection to the page under a mouse\'s menu', () => {
    render(<Reader />);
    fireEvent.contextMenu(verse(), { clientX: 40, clientY: 40 });
    expect(screen.getByRole('menu')).toBeInTheDocument();
    systemSelects(screen.getByText('Second verse.'));
    expect(selected()).toBe('Second verse.');
  });

  it('neither dims nor blurs the page under a finger\'s menu, as on a computer', () => {
    render(<Reader />);
    pointer(verse(), 'pointerdown');
    advance(LONG_PRESS_MS + 30);
    expect(screen.getByRole('menu')).toBeInTheDocument();
    expect(backdrop().className).not.toMatch(/backdrop-blur|bg-/);
    expect(screen.getByRole('menu').className).not.toMatch(/\/95\b/);
  });
});

describe('the light of a held verse', () => {
  // The owner's iPad, 18.12: the held light over a chosen verse was paler, and it turned bright at the lift — a blink.
  it('keeps one light on a verse the hold chose, before and after the lift', () => {
    render(<Reader />);
    const words = verse();
    const row = words.closest('[data-verse]') as HTMLElement;
    pointer(words, 'pointerdown', 'pen');
    advance(LONG_PRESS_MS + 30);
    expect(row).toHaveAttribute('data-verse-chosen');
    expect(row).not.toHaveAttribute('data-verse-held');
    pointer(words, 'pointerup', 'pen');
    expect(row).toHaveAttribute('data-verse-chosen');
    expect(row).not.toHaveAttribute('data-verse-held');
  });
});

describe('where a held menu stands', () => {
  // A menu of its real size: jsdom lays nothing out.
  const realRect = Element.prototype.getBoundingClientRect;
  const screenSize = { width: window.innerWidth, height: window.innerHeight };
  beforeEach(() => {
    Element.prototype.getBoundingClientRect = function (this: Element) {
      if (this.getAttribute('role') !== 'menu') return realRect.call(this);
      return { top: 0, left: 0, right: 256, bottom: 400, width: 256, height: 400, x: 0, y: 0, toJSON: () => ({}) } as DOMRect;
    };
  });
  afterEach(() => {
    Element.prototype.getBoundingClientRect = realRect;
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: screenSize.width });
    Object.defineProperty(window, 'innerHeight', { configurable: true, value: screenSize.height });
  });
  const screenOf = (width: number, height: number) => {
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: width });
    Object.defineProperty(window, 'innerHeight', { configurable: true, value: height });
  };
  const hold = (x: number, y: number, hand = 'touch') => {
    const event = new MouseEvent('pointerdown', { bubbles: true, cancelable: true, clientX: x, clientY: y, button: 0 });
    Object.defineProperties(event, { pointerType: { value: hand }, pointerId: { value: 1 } });
    fireEvent(verse(), event);
    advance(LONG_PRESS_MS + 30);
  };
  /** The menu's box as placed, and whether the contact is in it. */
  const placed = (x: number, y: number) => {
    const menu = screen.getByRole('menu');
    const left = parseFloat(menu.style.left);
    const top = parseFloat(menu.style.top);
    const height = menu.style.maxHeight ? parseFloat(menu.style.maxHeight) : 400;
    return { left, top, height, covers: x >= left && x <= left + 256 && y >= top && y <= top + height };
  };

  it.each(['touch', 'pen'])('stands beside the %s that opened it, never under it', (hand) => {
    screenOf(1024, 768);
    render(<Reader />);
    hold(40, 40, hand);
    expect(placed(40, 40)).toEqual({ left: 56, top: 40, height: 400, covers: false });
  });

  it('stands left of a contact near the right edge, whole on the screen', () => {
    screenOf(1024, 768);
    render(<Reader />);
    hold(1000, 300);
    expect(placed(1000, 300)).toEqual({ left: 1000 - 16 - 256, top: 300, height: 400, covers: false });
  });

  it('on a screen too narrow for either side stands under or over the contact, scrolling within that room', () => {
    screenOf(390, 400);
    render(<Reader />);
    hold(195, 48);
    const spot = placed(195, 48);
    expect(spot.covers).toBe(false);
    expect(spot.top).toBe(48 + 16);
    expect(spot.top + spot.height).toBeLessThanOrEqual(400 - 8);
  });

  it.each([
    { from: [844, 390], at: [720, 190], to: [390, 844] },
    { from: [390, 844], at: [195, 740], to: [390, 300] },
  ])('stays on the screen when it turns or shrinks after the hold ($from → $to)', ({ from, at, to }) => {
    screenOf(from[0], from[1]);
    render(<Reader />);
    hold(at[0], at[1]);
    screenOf(to[0], to[1]);
    act(() => { window.dispatchEvent(new Event('resize')); });
    const spot = placed(at[0], at[1]);
    expect(spot.left).toBeGreaterThanOrEqual(8);
    expect(spot.left + 256).toBeLessThanOrEqual(to[0] - 8);
    expect(spot.top).toBeGreaterThanOrEqual(8);
    expect(spot.top + spot.height).toBeLessThanOrEqual(to[1] - 8);
  });

  it('opens at the pointer for a mouse\'s hold, as a computer\'s menus do', () => {
    screenOf(1024, 768);
    render(<Reader />);
    hold(40, 40, 'mouse');
    expect(placed(40, 40)).toMatchObject({ left: 40, top: 40 });
  });
});

describe('a Pencil on the words', () => {
  /** A touch's start as iPadOS sends it: a Pencil's is a `stylus`, a finger's `direct`. */
  const touchStart = (target: Element, touchType: 'stylus' | 'direct') => {
    const event = new Event('touchstart', { bubbles: true, cancelable: true });
    Object.defineProperty(event, 'changedTouches', { value: [{ touchType }] });
    target.dispatchEvent(event);
    return event;
  };
  /** A Pencil's tap on the words as iPadOS sends it once its touch is the page's: no click after the lift. */
  const penTap = (target: Element) => {
    touchStart(target, 'stylus');
    pointer(target, 'pointerdown', 'pen');
    pointer(target, 'pointerup', 'pen');
  };

  // The owner's iPad, 18.12: around every Pencil hold iPadOS selected the words, and their taking-off blinked.
  it('takes a Pencil\'s touch on the words from the system at its start, and leaves a finger\'s and a control\'s alone', () => {
    render(<Reader />);
    expect(touchStart(verse(), 'stylus').defaultPrevented).toBe(true);
    expect(touchStart(verse(), 'direct').defaultPrevented).toBe(false);
    const chip = document.createElement('button');
    chip.textContent = '⇄ 2';
    verse().closest('[data-verse]')!.append(chip);
    expect(touchStart(chip, 'stylus').defaultPrevented).toBe(false);
  });

  it('chooses a verse with a Pencil\'s tap while choosing several, though no click follows it', () => {
    render(<Reader />);
    fireEvent.contextMenu(verse());
    fireEvent.click(screen.getByRole('menuitem', { name: 'bible.copy.several' }));
    expect(chosen()).toEqual(['1:1']);
    penTap(screen.getByText('Second verse.'));
    expect(chosen()).toEqual(['1:1', '1:2']);
    penTap(screen.getByText('Second verse.'));
    expect(chosen()).toEqual(['1:1']);
  });

  it('takes a click that comes all the same after a judged Pencil tap for that tap, not a second press', () => {
    render(<Reader />);
    fireEvent.contextMenu(verse());
    fireEvent.click(screen.getByRole('menuitem', { name: 'bible.copy.several' }));
    const second = screen.getByText('Second verse.');
    penTap(second);
    fireEvent.click(second, { detail: 1 });
    expect(chosen()).toEqual(['1:1', '1:2']);
  });

  it('chooses nothing more at the lift of a Pencil\'s hold', () => {
    render(<Reader />);
    const words = verse();
    touchStart(words, 'stylus');
    pointer(words, 'pointerdown', 'pen');
    advance(LONG_PRESS_MS + 30);
    expect(chosen()).toEqual(['1:1']);
    pointer(words, 'pointerup', 'pen');
    expect(chosen()).toEqual(['1:1']);
    expect(screen.getByRole('menu')).toBeInTheDocument();
  });
});

describe('a Pencil on the words: its edges', () => {
  const touchStart = (target: Element, touchType: 'stylus' | 'direct') => {
    const event = new Event('touchstart', { bubbles: true, cancelable: true });
    Object.defineProperty(event, 'changedTouches', { value: [{ touchType }] });
    target.dispatchEvent(event);
    return event;
  };
  const at = (target: Element, type: string, hand: string, id: number, x = 40, y = 40) => {
    const event = new MouseEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: y, button: 0 });
    Object.defineProperties(event, { pointerType: { value: hand }, pointerId: { value: id } });
    fireEvent(target, event);
  };
  const choosing = () => {
    render(<Reader />);
    fireEvent.contextMenu(verse());
    fireEvent.click(screen.getByRole('menuitem', { name: 'bible.copy.several' }));
    expect(chosen()).toEqual(['1:1']);
  };

  it('leaves a comment under a verse its own click: a Pencil\'s touch there stays the system\'s', () => {
    render(<Reader />);
    const comment = document.createElement('div');
    comment.setAttribute('data-comment', 'c1');
    comment.textContent = 'a comment';
    verse().closest('[data-verse]')!.append(comment);
    expect(touchStart(comment, 'stylus').defaultPrevented).toBe(false);
  });

  it('lets a finger\'s tap right after a Pencil\'s tap choose its verse', () => {
    choosing();
    const second = screen.getByText('Second verse.');
    touchStart(second, 'stylus');
    at(second, 'pointerdown', 'pen', 3);
    at(second, 'pointerup', 'pen', 3);
    expect(chosen()).toEqual(['1:1', '1:2']);
    at(verse(), 'pointerdown', 'touch', 4);
    at(verse(), 'pointerup', 'touch', 4);
    fireEvent.click(verse(), { detail: 1 });
    expect(chosen()).toEqual(['1:2']);
  });

  it('takes a Pencil\'s press moved before its lift for no tap', () => {
    choosing();
    const second = screen.getByText('Second verse.');
    touchStart(second, 'stylus');
    at(second, 'pointerdown', 'pen', 3, 40, 40);
    at(second, 'pointerup', 'pen', 3, 75, 40);
    expect(chosen()).toEqual(['1:1']);
  });

  it('takes no tap from a Pencil whose touch the system cancelled, nor from its next touch elsewhere', () => {
    choosing();
    const second = screen.getByText('Second verse.');
    touchStart(second, 'stylus');
    at(second, 'pointerdown', 'pen', 3);
    at(second, 'pointercancel', 'pen', 3);
    at(second, 'pointerdown', 'pen', 5);
    at(second, 'pointerup', 'pen', 5);
    expect(chosen()).toEqual(['1:1']);
  });
});
