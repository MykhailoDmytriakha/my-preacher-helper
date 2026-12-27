import { act, fireEvent, render, screen } from '@testing-library/react';
import { useRef } from 'react';
import { toast } from 'sonner';

import { VerseHoldSurface } from '@/components/bible/verseCopy/VerseHoldSurface';
import { VerseMenu } from '@/components/bible/verseCopy/VerseMenu';
import { useVerseCopy } from '@/components/bible/verseCopy/useVerseCopy';
import { LIFT_SELECTION_HOLD_MS, WORD_FOR_THE_SYSTEM } from '@/utils/systemSelection';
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
  return event;
}
/** A finger or a Pencil touches or leaves the screen, as iPadOS's touch events count the contacts. */
function contacts(type: 'touchstart' | 'touchend', count: number) {
  const event = new Event(type, { bubbles: true });
  Object.defineProperty(event, 'touches', { value: { length: count } });
  act(() => { window.dispatchEvent(event); });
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
  it('lets the mouse select while reading but stops native selection while choosing verses', () => {
    render(<Reader />);
    const target = verse();
    const blocked = () => !fireEvent(target, new Event('selectstart', { bubbles: true, cancelable: true }));
    pointer(target, 'pointerdown', 'mouse');
    expect(blocked()).toBe(false);
    advance(LONG_PRESS_MS + 1);
    pointer(target, 'pointerup', 'mouse');
    expect(blocked()).toBe(true);
  });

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

  // BUG-20261217-held-menu-locked-when-lift-lost: the system took the hold over, and the page heard neither its lift nor its cancel.
  it('takes a press in the menu when the hold\'s lift was never heard and the new touch is alone on the glass', () => {
    render(<Reader />);
    contact(verse(), 'pointerdown', 1);
    advance(LONG_PRESS_MS + 30);
    const backdrop = document.querySelector<HTMLElement>('.fixed.inset-0 > button[aria-hidden="true"]')!;
    const tap = (id: number, touches: number) => {
      contact(backdrop, 'pointerdown', id);
      const start = new Event('touchstart', { bubbles: true });
      Object.defineProperty(start, 'touches', { value: { length: touches } });
      fireEvent(backdrop, start);
      contact(backdrop, 'pointerup', id);
      fireEvent.click(backdrop, { detail: 1 });
    };
    tap(2, 2);
    expect(screen.getByRole('menu')).toBeInTheDocument();
    tap(3, 1);
    expect(screen.queryByRole('menu')).not.toBeInTheDocument();
  });

  it('takes a mouse\'s next press in the menu when its button was let go outside the window', () => {
    render(<Reader />);
    pointer(verse(), 'pointerdown', 'mouse');
    advance(LONG_PRESS_MS + 30);
    expect(screen.getByRole('menu')).toBeInTheDocument();
    const backdrop = document.querySelector<HTMLElement>('.fixed.inset-0 > button[aria-hidden="true"]')!;
    pointer(backdrop, 'pointerdown', 'mouse');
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

  // BUG-20261220-lost-lift-locks-verse-holds: iPadOS can end a contact without a word to the page.
  it.each([
    ['takes the hold of a finger alone on the glass when the last finger\'s lift was never heard', 'touch', 1],
    ['takes the hold of a finger alone on the glass when the Pencil\'s lift was never heard', 'pen', 1],
    ['gives no hold to a second finger while the first is down', 'touch', 2],
    ['gives no hold to a finger while the Pencil is down', 'pen', 2],
  ])('%s', (_name, heldBy, onTheGlass) => {
    render(<Reader />);
    pointer(verse(), 'pointerdown', heldBy);
    advance(50);
    const second = screen.getByText('Second verse.');
    const next = new MouseEvent('pointerdown', { bubbles: true, cancelable: true, clientX: 40, clientY: 80, button: 0 });
    Object.defineProperties(next, { pointerType: { value: 'touch' }, pointerId: { value: 2 } });
    fireEvent(second, next);
    const touch = new Event('touchstart', { bubbles: true, cancelable: true });
    Object.defineProperties(touch, { touches: { value: { length: onTheGlass } }, changedTouches: { value: [] } });
    act(() => { second.dispatchEvent(touch); });
    advance(LONG_PRESS_MS + 30);
    expect(chosen()).toEqual([onTheGlass === 1 ? '1:2' : '1:1']);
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
  /** `at`: the selection's own event time — jsdom stamps events by the real clock, not Jest's. */
  const systemSelects = (node: Node, at?: number) => {
    const range = document.createRange();
    range.selectNodeContents(node);
    window.getSelection()!.removeAllRanges();
    window.getSelection()!.addRange(range);
    const changed = new Event('selectionchange');
    if (at !== undefined) Object.defineProperty(changed, 'timeStamp', { value: at });
    act(() => { document.dispatchEvent(changed); });
  };
  const selected = () => window.getSelection()!.toString();
  const backdrop = () => document.querySelector<HTMLElement>('.fixed.inset-0 > button[aria-hidden="true"]')!;

  it.each(['touch', 'pen'])('takes off what the system selects over the menu or the page after a %s hold opened it', (hand) => {
    render(<Reader />);
    const words = verse();
    contacts('touchstart', 1);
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

  // The owner's iPad, 18.12: iPadOS selects again at the finger's lift and shows its edit menu for that selection a moment
  // later; taken off at once, it left the menu standing at the top of the page («матовое стекло наверху… в районе часов»).
  describe('at the finger\'s lift', () => {
    const point = () => document.querySelector('[data-system-selection-point]');
    const onPoint = () => {
      const anchor = window.getSelection()!.anchorNode;
      return Boolean(anchor && point()?.contains(anchor));
    };
    /** Holds the verse and lifts; says when the lift was, by its event's time. */
    const holdAndLift = () => {
      const words = verse();
      contacts('touchstart', 1);
      pointer(words, 'pointerdown');
      advance(LONG_PRESS_MS + 30);
      const lift = pointer(words, 'pointerup');
      contacts('touchend', 0);
      return lift.timeStamp;
    };

    it('keeps the system\'s selection on an invisible point until its menu has come, then lets it go', () => {
      render(<Reader />);
      holdAndLift();
      systemSelects(screen.getByRole('menu').querySelector('[data-menu-place]')!);
      // Nothing of the page stays selected, and nothing is painted: the point is off the screen and hidden from readers.
      expect(onPoint()).toBe(true);
      expect(point()).toHaveAttribute('aria-hidden', 'true');
      expect((point() as HTMLElement).style.left).toBe('-50px');
      advance(LIFT_SELECTION_HOLD_MS - 1);
      expect(onPoint()).toBe(true);
      advance(1);
      expect(selected()).toBe('');
      expect(point()).toBeNull();
      expect(screen.getByRole('menu')).toBeInTheDocument();
    });

    it('lets it go the same way when the system selects the verse\'s own text', () => {
      render(<Reader />);
      holdAndLift();
      systemSelects(screen.getByText('Second verse.'));
      expect(onPoint()).toBe(true);
      advance(LIFT_SELECTION_HOLD_MS);
      expect(selected()).toBe('');
    });

    it('lets it go by the point when another finger still rests on the screen', () => {
      render(<Reader />);
      const words = verse();
      contacts('touchstart', 1);
      pointer(words, 'pointerdown');
      contacts('touchstart', 2);
      advance(LONG_PRESS_MS + 30);
      pointer(words, 'pointerup');
      contacts('touchend', 1);
      systemSelects(screen.getByText('Second verse.'));
      expect(onPoint()).toBe(true);
      advance(LIFT_SELECTION_HOLD_MS);
      expect(selected()).toBe('');
    });

    // Codex review, round 3: a second finger's tap is no lift of the hold the first finger still keeps.
    it('takes the selection under a still-held finger off at once after a second finger\'s tap', () => {
      render(<Reader />);
      const words = verse();
      contacts('touchstart', 1);
      pointer(words, 'pointerdown');
      const second = (type: string) => {
        const event = new MouseEvent(type, { bubbles: true });
        Object.defineProperties(event, { pointerType: { value: 'touch' }, pointerId: { value: 2 }, isPrimary: { value: false } });
        act(() => { window.dispatchEvent(event); });
      };
      contacts('touchstart', 2);
      second('pointerdown');
      second('pointerup');
      contacts('touchend', 1);
      advance(LONG_PRESS_MS + 30);
      systemSelects(screen.getByRole('menu').querySelector('[data-menu-place]')!);
      expect(selected()).toBe('');
      expect(point()).toBeNull();
    });

    it('takes a selection made under a new press off at once, as before', () => {
      render(<Reader />);
      const words = verse();
      holdAndLift();
      contacts('touchstart', 1);
      pointer(words, 'pointerdown');
      systemSelects(screen.getByText('Second verse.'));
      expect(selected()).toBe('');
      expect(point()).toBeNull();
    });

    // A busy page hears the lift's selection late, and WebKit stamps the event late too: no clock can tell it from a later
    // one, the contacts can (Mac under load, 18.12: a 250 ms window by event times left the menu in 3 of 8 holds).
    it('lets the lift\'s selection go by the point however late the page hears it', () => {
      render(<Reader />);
      const liftedAt = holdAndLift();
      advance(1000);
      systemSelects(screen.getByText('Second verse.'), liftedAt + 1000);
      expect(onPoint()).toBe(true);
    });

    it('hears the lift by the touch\'s end alone', () => {
      render(<Reader />);
      contacts('touchstart', 1);
      pointer(verse(), 'pointerdown');
      advance(LONG_PRESS_MS + 30);
      contacts('touchend', 0);
      systemSelects(screen.getByText('Second verse.'));
      expect(onPoint()).toBe(true);
    });

    it('hears the lift by the pointer alone, another finger still on the glass', () => {
      render(<Reader />);
      const words = verse();
      contacts('touchstart', 1);
      pointer(words, 'pointerdown');
      contacts('touchstart', 2);
      advance(LONG_PRESS_MS + 30);
      pointer(words, 'pointerup');
      systemSelects(screen.getByText('Second verse.'));
      expect(onPoint()).toBe(true);
    });

    it('leaves a selection stretched from the point by the person', () => {
      render(<Reader />);
      holdAndLift();
      systemSelects(screen.getByText('Second verse.'));
      expect(onPoint()).toBe(true);
      const words = screen.getByText('Second verse.').firstChild!;
      act(() => {
        window.getSelection()!.extend(words, 6);
        document.dispatchEvent(new Event('selectionchange'));
      });
      advance(LIFT_SELECTION_HOLD_MS);
      expect(selected()).toContain(' verse.');
      expect(point()).not.toBeNull();
      // Let go by the person, the selection no longer reaches the point, and the point goes.
      act(() => {
        window.getSelection()!.removeAllRanges();
        document.dispatchEvent(new Event('selectionchange'));
      });
      expect(point()).toBeNull();
    });

    // A lift is heard twice, at the pointer's lift and at the touch's end; the system may select between the two, and a busy
    // page hears that selection after both.
    it('lets the selection go by the point when it was made between the pointer\'s lift and the touch\'s end', () => {
      render(<Reader />);
      const words = verse();
      contacts('touchstart', 1);
      pointer(words, 'pointerdown');
      advance(LONG_PRESS_MS + 30);
      const lift = pointer(words, 'pointerup');
      const end = new Event('touchend', { bubbles: true });
      Object.defineProperties(end, { touches: { value: { length: 0 } }, timeStamp: { value: lift.timeStamp + 2 } });
      act(() => { window.dispatchEvent(end); });
      systemSelects(screen.getByText('Second verse.'), lift.timeStamp + 1);
      expect(onPoint()).toBe(true);
      advance(LIFT_SELECTION_HOLD_MS);
      expect(selected()).toBe('');
    });

    it('leaves a selection the person makes in that moment', () => {
      render(<Reader />);
      const note = document.createElement('div');
      note.setAttribute('contenteditable', 'true');
      note.textContent = 'my own note';
      document.body.append(note);
      try {
        holdAndLift();
        systemSelects(screen.getByText('Second verse.'));
        expect(onPoint()).toBe(true);
        systemSelects(note);
        advance(LIFT_SELECTION_HOLD_MS);
        expect(selected()).toBe('my own note');
        expect(point()).toBeNull();
      } finally { note.remove(); }
    });
  });

  // Every editable form, not only contenteditable="true" (Codex review, 18.12).
  it.each(['true', '', 'plaintext-only'])('leaves a selection in a field where the person writes (contenteditable="%s")', (editable) => {
    render(<Reader />);
    const note = document.createElement('div');
    note.setAttribute('contenteditable', editable);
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

/*
 * The owner's iPad, 2026-12-20: choosing a verse with a finger blinked. The menu opens under the still-down finger; iPadOS's own
 * long press looks for a word there, found none in the empty backdrop and selected from the last words of the book up to it: the
 * whole page was blue for a frame. jsdom has no such gesture: the frames were counted in the iPad simulator
 * (`.howto/press-and-hold.md`); here — that the system finds a word of its own in the backdrop.
 */
describe('the word the system selects under a finger\'s menu', () => {
  const backdrop = () => document.querySelector<HTMLElement>('.fixed.inset-0 > button[aria-hidden="true"]')!;
  const hold = (kind: string) => {
    const words = verse();
    pointer(words, 'pointerdown', kind);
    advance(LONG_PRESS_MS + 30);
    pointer(words, 'pointerup', kind);
  };

  it.each(['touch', 'pen'])('stands in the backdrop of a menu a %s opened, out of sight and out of reach', (kind) => {
    render(<Reader />);
    hold(kind);
    const word = backdrop().querySelector('[data-system-word]')!;
    // A letter: an empty text or a zero-width sign is no word to the system.
    expect(word.textContent).toMatch(/^\p{L}+$/u);
    expect(word).toHaveClass(...WORD_FOR_THE_SYSTEM.split(' '));
    expect(word.closest('[aria-hidden="true"]')).not.toBeNull();
  });

  it('is taken off like any selection of the system, under the finger and at its lift', () => {
    render(<Reader />);
    contacts('touchstart', 1);
    pointer(verse(), 'pointerdown');
    advance(LONG_PRESS_MS + 30);
    const word = backdrop().querySelector('[data-system-word]')!;
    window.getSelection()!.selectAllChildren(word);
    act(() => { document.dispatchEvent(new Event('selectionchange')); });
    expect(window.getSelection()!.toString()).toBe('');
    expect(screen.getByRole('menu')).toBeInTheDocument();
    contacts('touchend', 0);
    window.getSelection()!.selectAllChildren(word);
    act(() => { document.dispatchEvent(new Event('selectionchange')); });
    expect(document.querySelector('[data-system-selection-point]')).not.toBeNull();
    advance(LIFT_SELECTION_HOLD_MS);
    expect(window.getSelection()!.toString()).toBe('');
  });

  it('is not needed under a mouse, whose selection is the person\'s', () => {
    render(<Reader />);
    fireEvent.contextMenu(verse());
    expect(screen.getByRole('menu')).toBeInTheDocument();
    expect(backdrop().querySelector('[data-system-word]')).toBeNull();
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
