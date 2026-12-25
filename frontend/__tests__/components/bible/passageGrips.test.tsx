import { act, fireEvent, render, screen } from '@testing-library/react';

import { PassageGrips } from '@/components/bible/verseCopy/PassageGrips';

import type { VerseCopy } from '@/components/bible/verseCopy/useVerseCopy';
import type { BookText } from '@/utils/bibleText';

/*
 * THE GRIPS OF THE VERSES CHOSEN (phase 9, the owner 01.11; Codex review r3; the owner's canvas 30.11: a piece each, ends that
 * swap): rows measured by hand — 1:1 at 0–40, 1:2 at 40–100, 1:3 at 100–140, 1:4 at 140–180 — and the frames run by hand,
 * so a pull is watched frame by frame.
 */
const text: BookText = { id: 'Ruth', chapters: [['one', 'two', 'three', 'four']] };
const ROWS: Record<number, [number, number]> = { 1: [0, 40], 2: [40, 100], 3: [100, 140], 4: [140, 180] };
const rect = (top: number, bottom: number) => ({ top, bottom, left: 0, right: 200, width: 200, height: bottom - top, x: 0, y: top, toJSON() {} }) as DOMRect;

let card: HTMLElement;
let frames: Map<number, FrameRequestCallback>;
let lastFrame = 0;
const realPointerEvent = window.PointerEvent;
/** jsdom has no PointerEvent: a mouse event that keeps the pointer's id, so two fingers are two pointers. */
class TestPointerEvent extends MouseEvent {
  pointerId: number;
  constructor(type: string, init: PointerEventInit = {}) {
    super(type, init);
    this.pointerId = init.pointerId ?? 0;
  }
}

function drawRows(verses: number[], shift = () => 0) {
  card.innerHTML = verses.map((verse) => `<div data-verse="1:${verse}">${verse}</div>`).join('');
  card.querySelectorAll<HTMLElement>('[data-verse]').forEach((row) => {
    const [top, bottom] = ROWS[Number(row.dataset.verse!.split(':')[1])];
    row.getBoundingClientRect = () => rect(top - shift(), bottom - shift());
  });
}
const v = (verse: number) => ({ chapter: 1, verse });
/** The verses chosen, 1:from to 1:to. */
const passageOf = (fromVerse: number, toVerse: number) => Array.from({ length: toVerse - fromVerse + 1 }, (_, index) => v(fromVerse + index));
const copyOf = (picked: ReturnType<typeof v>[] | null, moveEnd = jest.fn(), pullEnded = jest.fn()) => ({ picked, purpose: 'comment', moveEnd, pullEnded, pullStarted: jest.fn(), isPulling: () => Boolean(picked?.length) }) as unknown as VerseCopy;
const piece = (first: number, last: number) => ({ first: v(first), last: v(last) });
const grips = (copy: VerseCopy) => <PassageGrips root={{ current: card }} copy={copy} text={text} />;
const grip = (end: 'first' | 'last') => document.querySelector<HTMLElement>(`[data-passage-grip="${end}"]`)!;
const runFrames = () => act(() => { const due = [...frames.values()]; frames.clear(); due.forEach((frame) => frame(0)); });

beforeEach(() => {
  window.PointerEvent = TestPointerEvent as unknown as typeof PointerEvent;
  card = document.createElement('article');
  card.getBoundingClientRect = () => rect(0, 400);
  document.body.append(card);
  drawRows([1, 2, 3]);
  frames = new Map();
  jest.spyOn(window, 'requestAnimationFrame').mockImplementation((frame) => { frames.set(++lastFrame, frame); return lastFrame; });
  jest.spyOn(window, 'cancelAnimationFrame').mockImplementation((id) => { frames.delete(id); });
  window.scrollBy = jest.fn();
  HTMLElement.prototype.setPointerCapture = jest.fn();
  HTMLElement.prototype.releasePointerCapture = jest.fn();
});
afterEach(() => {
  card.remove();
  jest.restoreAllMocks();
  window.PointerEvent = realPointerEvent;
});

describe('the grips of a chosen passage', () => {
  it('takes the next verse once the pointer is past its middle, the grip under the pointer meanwhile', () => {
    const copy = copyOf(passageOf(1, 1));
    render(grips(copy));
    expect(grip('last').style.top).toBe('46px');
    fireEvent.pointerDown(grip('last'), { pointerId: 1, clientY: 46 });
    fireEvent.pointerMove(grip('last'), { pointerId: 1, clientY: 60 });
    runFrames();
    expect(copy.moveEnd).not.toHaveBeenCalled();
    expect(grip('last').style.top).toBe('60px');
    fireEvent.pointerMove(grip('last'), { pointerId: 1, clientY: 75 });
    runFrames();
    expect(copy.moveEnd).toHaveBeenLastCalledWith('last', { chapter: 1, verse: 2 }, 'pull', piece(1, 1));
    expect(grip('last').style.top).toBe('75px');
  });

  it('takes the verse where it was let go, before the frame came; a press with no move moves nothing', () => {
    const copy = copyOf(passageOf(1, 1));
    render(grips(copy));
    fireEvent.pointerDown(grip('last'), { pointerId: 1, clientY: 46 });
    fireEvent.pointerUp(grip('last'), { pointerId: 1, clientY: 46 });
    expect(copy.moveEnd).not.toHaveBeenCalled();
    fireEvent.pointerDown(grip('last'), { pointerId: 1, clientY: 46 });
    fireEvent.pointerMove(grip('last'), { pointerId: 1, clientY: 75 });
    const lift = new PointerEvent('pointerup', { bubbles: true, pointerId: 1, clientY: 75 });
    fireEvent(grip('last'), lift);
    expect(copy.moveEnd).toHaveBeenLastCalledWith('last', { chapter: 1, verse: 2 }, 'pull', piece(1, 1));
    expect(frames.size).toBe(0);
    // The click the browser may send after the lift is the pull's: the picker hears that the pull ended (owner, 01.11, iPad).
    expect(copy.pullEnded).toHaveBeenCalledTimes(2);
    expect(copy.pullEnded).toHaveBeenLastCalledWith(lift.timeStamp, { at: { chapter: 1, verse: 2 }, x: expect.any(Number), y: 75 });
    expect(copy.pullStarted).toHaveBeenCalledTimes(2);
    // A pull the browser broke off sends no click after it.
    fireEvent.pointerDown(grip('last'), { pointerId: 4, clientY: 46 });
    fireEvent.pointerCancel(grip('last'), { pointerId: 4, clientY: 46 });
    expect(copy.pullEnded).toHaveBeenLastCalledWith(null, expect.objectContaining({ at: expect.any(Object) }));
  });

  // The owner's iPad, 2026-12-24: the system took the touch 150 ms into the pull, and its event, with no place in it, sent
  // the end to the top of the screen.
  it('keeps the end where the finger was when the browser breaks the pull off', () => {
    const copy = copyOf(passageOf(1, 1));
    render(grips(copy));
    fireEvent.pointerDown(grip('last'), { pointerId: 1, clientY: 46 });
    fireEvent.pointerMove(grip('last'), { pointerId: 1, clientY: 115 });
    fireEvent.pointerCancel(grip('last'), { pointerId: 1, clientX: 0, clientY: 0 });
    expect(copy.moveEnd).toHaveBeenCalledTimes(1);
    expect(copy.moveEnd).toHaveBeenLastCalledWith('last', { chapter: 1, verse: 2 }, 'pull', piece(1, 1));
    expect(copy.pullEnded).toHaveBeenLastCalledWith(null, expect.objectContaining({ at: { chapter: 1, verse: 2 } }));
  });

  it('takes a finger\'s touch from the system at its start, and goes on by it when the browser gives the pointer up', () => {
    const copy = copyOf(passageOf(1, 1));
    render(grips(copy));
    const touch = (type: string, clientY: number) => {
      const event = new Event(type, { bubbles: true, cancelable: true });
      Object.defineProperty(event, 'changedTouches', { value: [{ identifier: 7, clientX: 20, clientY }] });
      fireEvent(grip('last'), event);
      return event;
    };
    fireEvent.pointerDown(grip('last'), { pointerId: 1, clientY: 46 });
    expect(touch('touchstart', 46).defaultPrevented).toBe(true);
    fireEvent.pointerCancel(grip('last'), { pointerId: 1, clientY: 0 });
    expect(copy.pullEnded).not.toHaveBeenCalled();
    touch('touchmove', 75);
    runFrames();
    expect(copy.moveEnd).toHaveBeenLastCalledWith('last', { chapter: 1, verse: 2 }, 'pull', piece(1, 1));
    touch('touchend', 75);
    expect(copy.pullEnded).toHaveBeenCalledTimes(1);
    expect(copy.pullEnded).toHaveBeenLastCalledWith(expect.any(Number), { at: { chapter: 1, verse: 2 }, x: 20, y: 75 });
  });

  it('ends the pull when the touch was cancelled before the pointer: nothing is left to go on by', () => {
    const copy = copyOf(passageOf(1, 1));
    render(grips(copy));
    const touch = (type: string) => {
      const event = new Event(type, { bubbles: true, cancelable: true });
      Object.defineProperty(event, 'changedTouches', { value: [{ identifier: 7, clientX: 20, clientY: 46 }] });
      Object.defineProperty(event, 'touches', { value: [] });
      fireEvent(grip('last'), event);
    };
    fireEvent.pointerDown(grip('last'), { pointerId: 1, clientY: 46 });
    touch('touchstart');
    touch('touchcancel');
    expect(copy.pullEnded).not.toHaveBeenCalled();
    fireEvent.pointerCancel(grip('last'), { pointerId: 1, clientY: 0 });
    expect(copy.pullEnded).toHaveBeenCalledTimes(1);
    expect(copy.pullEnded).toHaveBeenLastCalledWith(null, expect.anything());
    expect(frames.size).toBe(0);
  });

  it('ends a pull when the choice is let go: the next choice moves only under a new press', () => {
    const copy = copyOf(passageOf(1, 1));
    const view = render(grips(copy));
    fireEvent.pointerDown(grip('last'), { pointerId: 1, clientY: 46 });
    fireEvent.pointerMove(grip('last'), { pointerId: 1, clientY: 30 });
    runFrames();
    view.rerender(grips(copyOf(null)));
    view.rerender(grips(copy));
    expect(grip('last').style.top).toBe('46px');
    fireEvent.pointerMove(grip('last'), { pointerId: 1, clientY: 75 });
    runFrames();
    expect(copy.moveEnd).not.toHaveBeenCalled();
  });

  it('leaves no frame behind when the grips go mid-pull', () => {
    const view = render(grips(copyOf(passageOf(1, 1))));
    fireEvent.pointerDown(grip('last'), { pointerId: 1, clientY: 46 });
    fireEvent.pointerMove(grip('last'), { pointerId: 1, clientY: 75 });
    expect(frames.size).toBe(1);
    view.unmount();
    expect(frames.size).toBe(0);
  });

  it('pulls one grip at a time: a second finger on the other grip does not take the first one\'s end', () => {
    const copy = copyOf(passageOf(1, 3));
    render(grips(copy));
    fireEvent.pointerDown(grip('first'), { pointerId: 1, clientY: -6 });
    fireEvent.pointerDown(grip('last'), { pointerId: 2, clientY: 146 });
    fireEvent.pointerMove(grip('last'), { pointerId: 2, clientY: 30 });
    runFrames();
    fireEvent.pointerMove(grip('first'), { pointerId: 1, clientY: 75 });
    runFrames();
    expect(copy.moveEnd).toHaveBeenCalledTimes(1);
    expect(copy.moveEnd).toHaveBeenCalledWith('first', { chapter: 1, verse: 3 }, 'pull', piece(1, 3));
  });

  it('keeps scrolling the text under a finger held at the edge, the grip staying under it', () => {
    const pane = document.createElement('div');
    pane.className = 'overflow-y-auto';
    pane.getBoundingClientRect = () => rect(0, 200);
    document.body.append(pane);
    pane.append(card);
    card.getBoundingClientRect = () => rect(-pane.scrollTop, 400 - pane.scrollTop);
    drawRows([1, 2, 3], () => pane.scrollTop);
    render(grips(copyOf(passageOf(1, 1))));
    fireEvent.pointerDown(grip('last'), { pointerId: 1, clientY: 46 });
    fireEvent.pointerMove(grip('last'), { pointerId: 1, clientY: 199 });
    runFrames();
    expect(pane.scrollTop).toBe(14);
    expect(Number.parseFloat(grip('last').style.top) + card.getBoundingClientRect().top).toBe(199);
    runFrames();
    expect(pane.scrollTop).toBe(28);
    pane.remove();
  });

  // Live check 30.11, phone: the bar of the verses chosen covers the text's lower quarter; a grip held over it scrolled nothing.
  it('scrolls the text under a grip held at the top of the bar of the verses chosen, the bar standing over the pane', () => {
    const pane = document.createElement('div');
    pane.className = 'overflow-y-auto';
    pane.getBoundingClientRect = () => rect(0, 200);
    document.body.append(pane);
    pane.append(card);
    const bar = document.createElement('div');
    bar.setAttribute('data-verse-bar', '');
    bar.getBoundingClientRect = () => rect(150, 200);
    document.body.append(bar);
    render(grips(copyOf(passageOf(1, 1))));
    fireEvent.pointerDown(grip('last'), { pointerId: 1, clientY: 46 });
    fireEvent.pointerMove(grip('last'), { pointerId: 1, clientY: 120 });
    runFrames();
    expect(pane.scrollTop).toBe(14);
    bar.remove();
    pane.remove();
  });

  it('stops scrolling at the text\'s end, the finger still held there', () => {
    const pane = document.createElement('div');
    pane.className = 'overflow-y-auto';
    pane.getBoundingClientRect = () => rect(0, 200);
    let top = 0;
    Object.defineProperty(pane, 'scrollTop', { get: () => top, set: (value: number) => { top = Math.min(14, Math.max(0, value)); } });
    document.body.append(pane);
    pane.append(card);
    render(grips(copyOf(passageOf(1, 1))));
    fireEvent.pointerDown(grip('last'), { pointerId: 1, clientY: 46 });
    fireEvent.pointerMove(grip('last'), { pointerId: 1, clientY: 199 });
    runFrames();
    expect(top).toBe(14);
    runFrames();
    expect(frames.size).toBe(0);
    pane.remove();
  });

  it('ends a pull let go away from its grip, after its verse is no longer drawn', () => {
    const copy = copyOf(passageOf(1, 1));
    const view = render(<PassageGrips root={{ current: card }} copy={copy} text={text} drawn={1} />);
    const pressed = grip('last');
    fireEvent.pointerDown(pressed, { pointerId: 1, clientY: 46 });
    drawRows([2, 3]);
    view.rerender(<PassageGrips root={{ current: card }} copy={copy} text={text} drawn={2} />);
    expect(grip('last')).toBe(pressed);
    fireEvent.pointerUp(document.body, { pointerId: 1, clientY: 46 });
    expect(document.querySelector('[data-passage-grip="last"]')).toBeNull();
    fireEvent.pointerMove(document.body, { pointerId: 1, clientY: 75 });
    runFrames();
    expect(copy.moveEnd).not.toHaveBeenCalled();
  });

  it('takes its listeners off the window when a pull ends, and when the grips go mid-pull', () => {
    const add = jest.spyOn(window, 'addEventListener');
    const remove = jest.spyOn(window, 'removeEventListener');
    const pullTypes = (spy: jest.SpyInstance) => spy.mock.calls.map(([type]) => type).filter((type) => String(type).startsWith('pointer')).sort();
    const view = render(grips(copyOf(passageOf(1, 1))));
    fireEvent.pointerDown(grip('last'), { pointerId: 1, clientY: 46 });
    expect(pullTypes(add)).toEqual(['pointercancel', 'pointermove', 'pointerup']);
    fireEvent.pointerUp(grip('last'), { pointerId: 1, clientY: 46 });
    expect(pullTypes(remove)).toEqual(['pointercancel', 'pointermove', 'pointerup']);
    fireEvent.pointerDown(grip('last'), { pointerId: 2, clientY: 46 });
    view.unmount();
    expect(pullTypes(remove)).toEqual(['pointercancel', 'pointercancel', 'pointermove', 'pointermove', 'pointerup', 'pointerup']);
  });

  it('works each frame with the passage as it is now, not as the pull found it', () => {
    const pane = document.createElement('div');
    pane.className = 'overflow-y-auto';
    pane.getBoundingClientRect = () => rect(0, 200);
    document.body.append(pane);
    pane.append(card);
    card.getBoundingClientRect = () => rect(-pane.scrollTop, 400 - pane.scrollTop);
    drawRows([1, 2, 3], () => pane.scrollTop);
    const moveEnd = jest.fn();
    const view = render(grips(copyOf(passageOf(1, 1), moveEnd)));
    fireEvent.pointerDown(grip('last'), { pointerId: 1, clientY: 46 });
    fireEvent.pointerMove(grip('last'), { pointerId: 1, clientY: 199 });
    runFrames();
    expect(moveEnd).toHaveBeenLastCalledWith('last', { chapter: 1, verse: 3 }, 'pull', piece(1, 1));
    view.rerender(grips(copyOf(passageOf(1, 3), moveEnd)));
    runFrames();
    expect(moveEnd).toHaveBeenCalledTimes(1);
    pane.remove();
  });

  it('takes the focus when pressed, and the arrows move an end to a verse on screen only', () => {
    const copy = copyOf(passageOf(1, 2));
    render(grips(copy));
    fireEvent.pointerDown(grip('last'), { pointerId: 1, clientY: 106 });
    fireEvent.pointerUp(grip('last'), { pointerId: 1, clientY: 106 });
    expect(document.activeElement).toBe(grip('last'));
    fireEvent.keyDown(grip('last'), { key: 'ArrowDown' });
    expect(copy.moveEnd).toHaveBeenLastCalledWith('last', { chapter: 1, verse: 3 }, 'arrow', piece(1, 2));
    const atThree = copyOf(passageOf(1, 3));
    render(grips(atThree), { container: document.body.appendChild(document.createElement('div')) });
    const last = document.querySelectorAll<HTMLElement>('[data-passage-grip="last"]')[1];
    fireEvent.keyDown(last, { key: 'ArrowDown' });
    expect(atThree.moveEnd).not.toHaveBeenCalled();
  });

  // The owner's canvas, 30.11: «Ручки у каждого куска» — one verse or a run, every piece of the choice can be pulled.
  it('stands a pair of grips on every piece of the choice, one verse included', () => {
    drawRows([1, 2, 3, 4]);
    render(grips(copyOf([v(1), v(3), v(4)])));
    const drawn = [...document.querySelectorAll<HTMLElement>('[data-passage-grip]')].map((one) => `${one.dataset.passageGrip}@${one.dataset.gripKey}`);
    expect(drawn).toEqual(['first@first:1:1', 'last@last:1:1', 'first@first:1:3', 'last@last:1:4']);
    expect(document.querySelector<HTMLElement>('[data-grip-key="first:1:3"]')!.style.top).toBe('94px');
    expect(document.querySelector<HTMLElement>('[data-grip-key="last:1:4"]')!.style.top).toBe('186px');
  });

  it('pulls a piece by its own grip, naming the piece as it was when the grip was taken', () => {
    drawRows([1, 2, 3, 4]);
    const copy = copyOf([v(1), v(3), v(4)]);
    render(grips(copy));
    const last = document.querySelector<HTMLElement>('[data-grip-key="last:1:1"]')!;
    fireEvent.pointerDown(last, { pointerId: 1, clientY: 46 });
    fireEvent.pointerMove(last, { pointerId: 1, clientY: 75 });
    runFrames();
    expect(copy.moveEnd).toHaveBeenLastCalledWith('last', v(2), 'pull', piece(1, 1));
  });

  // «Ручки меняются местами» (30.11): past the other end the piece flips, and the verse is taken past its middle that way too.
  it('pulled above its piece\'s other end, a bottom grip moves the first end — a verse taken once the pointer is past its middle', () => {
    drawRows([1, 2, 3, 4]);
    const copy = copyOf([v(2)]);
    const view = render(grips(copy));
    const pressed = grip('last');
    fireEvent.pointerDown(pressed, { pointerId: 1, clientY: 106 });
    // Above 1:2's middle (70), short of 1:1's (20): nothing is taken yet.
    fireEvent.pointerMove(pressed, { pointerId: 1, clientY: 30 });
    runFrames();
    expect(copy.moveEnd).not.toHaveBeenCalled();
    fireEvent.pointerMove(pressed, { pointerId: 1, clientY: 15 });
    runFrames();
    expect(copy.moveEnd).toHaveBeenLastCalledWith('last', v(1), 'pull', piece(2, 2));
    view.rerender(grips({ ...copy, picked: [v(1), v(2)] } as VerseCopy));
    // The grip under the pointer is the piece's top one now, and still the element that was pressed.
    const pulled = document.querySelector<HTMLElement>('[data-grip-key="first:1:1"]')!;
    expect(pulled).toBe(pressed);
    expect(pulled.dataset.passageGrip).toBe('first');
    expect(pulled.style.top).toBe('15px');
    expect(document.activeElement).toBe(pressed);
    // The piece's other grip stays on its verse all along (Codex review 30.11: it vanished until the release).
    const standing = document.querySelector<HTMLElement>('[data-grip-key="last:1:2"]')!;
    expect(standing).not.toBe(pressed);
    expect(standing.style.top).toBe('106px');
  });

  it('keeps the captured button when the pressed endpoint is removed before the first frame', () => {
    drawRows([1, 2, 3, 4]);
    const copy = copyOf(passageOf(1, 3));
    const view = render(grips(copy));
    const pressed = grip('last');
    fireEvent.pointerDown(pressed, { pointerId: 1, clientY: 146 });
    view.rerender(grips({ ...copy, picked: passageOf(1, 2) } as VerseCopy));
    expect(grip('last')).toBe(pressed);
    expect(pressed.dataset.gripKey).toBe('last:1:2');
    expect(document.activeElement).toBe(pressed);
    fireEvent.pointerMove(pressed, { pointerId: 1, clientY: 165 });
    runFrames();
    expect(copy.moveEnd).toHaveBeenLastCalledWith('last', v(4), 'pull', piece(1, 3));
  });

  it('ends a pull without a visible phantom when another press removes its only verse', () => {
    drawRows([1, 2, 3, 4]);
    const copy = copyOf([v(1), v(3), v(4)]);
    const view = render(grips(copy));
    const pressed = document.querySelector<HTMLElement>('[data-grip-key="last:1:1"]')!;
    fireEvent.pointerDown(pressed, { pointerId: 1, clientY: 46 });
    fireEvent.pointerMove(pressed, { pointerId: 1, clientY: 50 });
    runFrames();
    view.rerender(grips({ ...copy, picked: passageOf(3, 4) } as VerseCopy));
    expect([...document.querySelectorAll<HTMLElement>('[data-passage-grip]')].map((button) => button.dataset.gripKey)).toEqual(['first:1:3', 'last:1:4']);
    fireEvent.pointerMove(window, { pointerId: 1, clientY: 125 });
    runFrames();
    expect(copy.moveEnd).not.toHaveBeenCalled();
  });

  it('draws one pair for a joined run while keeping the same button under the pointer', () => {
    drawRows([1, 2, 3, 4]);
    const copy = copyOf([v(1), v(3), v(4)]);
    const view = render(grips(copy));
    const pressed = document.querySelector<HTMLElement>('[data-grip-key="last:1:1"]')!;
    fireEvent.pointerDown(pressed, { pointerId: 1, clientY: 46 });
    fireEvent.pointerMove(pressed, { pointerId: 1, clientY: 125 });
    runFrames();
    view.rerender(grips({ ...copy, picked: passageOf(1, 4) } as VerseCopy));
    const buttons = [...document.querySelectorAll<HTMLElement>('[data-passage-grip]')];
    expect(buttons.map((button) => button.dataset.gripKey)).toEqual(['last:1:4', 'first:1:1']);
    expect(buttons[0]).toBe(pressed);
    expect(buttons[0].style.top).toBe('125px');
    expect(document.activeElement).toBe(pressed);
    fireEvent.pointerUp(pressed, { pointerId: 1, clientY: 125 });
    expect(document.activeElement).toBe(document.querySelector('[data-grip-key="last:1:4"]'));
  });

  it('leaves focus where the reader put it when an undrawn end later appears', () => {
    const copy = copyOf([v(1), v(3), v(4)]);
    const view = render(<>{grips(copy)}<button type="button">Reader control</button></>);
    const pressed = document.querySelector<HTMLElement>('[data-grip-key="last:1:1"]')!;
    fireEvent.pointerDown(pressed, { pointerId: 1, clientY: 46 });
    fireEvent.pointerMove(pressed, { pointerId: 1, clientY: 125 });
    runFrames();
    const merged = { ...copy, picked: passageOf(1, 4) } as VerseCopy;
    view.rerender(<>{grips(merged)}<button type="button">Reader control</button></>);
    fireEvent.pointerUp(pressed, { pointerId: 1, clientY: 125 });
    expect(document.querySelector('[data-grip-key="last:1:4"]')).toBeNull();
    const readerControl = screen.getByRole('button', { name: 'Reader control' });
    readerControl.focus();
    drawRows([1, 2, 3, 4]);
    view.rerender(<>{grips(merged)}<button type="button">Reader control</button></>);
    expect(document.querySelector('[data-grip-key="last:1:4"]')).not.toBeNull();
    expect(document.activeElement).toBe(readerControl);
  });

  // Codex review 30.11: the paragraphs' rule stopped the end short of the pointer, and the focus fell to the page.
  it('puts the focus on the end that stands after the release, wherever the rule of the choice stopped it', () => {
    drawRows([1, 2, 3, 4]);
    const moveEnd = jest.fn();
    const view = render(grips(copyOf([v(1)], moveEnd)));
    const pressed = grip('last');
    fireEvent.pointerDown(pressed, { pointerId: 1, clientY: 46 });
    fireEvent.pointerMove(pressed, { pointerId: 1, clientY: 150 });
    runFrames();
    expect(moveEnd).toHaveBeenLastCalledWith('last', v(3), 'pull', piece(1, 1));
    view.rerender(grips(copyOf([v(1), v(2)], moveEnd)));
    fireEvent.pointerUp(pressed, { pointerId: 1, clientY: 150 });
    expect(document.activeElement).toBe(document.querySelector('[data-grip-key="last:1:2"]'));
  });

  // Codex review 30.11: on a phone the page scrolls under a sticky header; the text must move on under a grip held at its edge.
  // The owner's iPad, 2026-12-24: a verse chosen at the top of the text, its bottom grip pulled down — the text ran up instead.
  it('leaves the text still when a grip taken beside the edge is pulled away from it', () => {
    render(grips(copyOf(passageOf(1, 1))));
    fireEvent.pointerDown(grip('last'), { pointerId: 1, clientY: 20 });
    for (const clientY of [21, 30, 44]) {
      fireEvent.pointerMove(grip('last'), { pointerId: 1, clientY });
      runFrames();
    }
    expect(window.scrollBy).not.toHaveBeenCalled();
    // Out of the edge and back to it, or further towards it from the start: the text scrolls on as before.
    fireEvent.pointerMove(grip('last'), { pointerId: 1, clientY: 90 });
    runFrames();
    fireEvent.pointerMove(grip('last'), { pointerId: 1, clientY: 30 });
    runFrames();
    expect(window.scrollBy).toHaveBeenLastCalledWith(0, -14);
  });

  it('scrolls from the first move when the grip was taken outside the edge, however short the way into it', () => {
    render(grips(copyOf(passageOf(1, 1))));
    fireEvent.pointerDown(grip('last'), { pointerId: 1, clientY: 50 });
    fireEvent.pointerMove(grip('last'), { pointerId: 1, clientY: 46 });
    runFrames();
    expect(window.scrollBy).toHaveBeenCalledWith(0, -14);
  });

  it('leaves the text still when a grip taken beside the lower edge is pulled up, and scrolls when it is pulled further down', () => {
    const near = window.innerHeight - 30;
    render(grips(copyOf(passageOf(1, 1))));
    fireEvent.pointerDown(grip('last'), { pointerId: 1, clientY: near });
    fireEvent.pointerMove(grip('last'), { pointerId: 1, clientY: near - 5 });
    runFrames();
    expect(window.scrollBy).not.toHaveBeenCalled();
    fireEvent.pointerMove(grip('last'), { pointerId: 1, clientY: near + 10 });
    runFrames();
    expect(window.scrollBy).toHaveBeenCalledWith(0, 14);
  });

  it('scrolls the text up under a grip held just under the reader\'s measured top', () => {
    card.style.setProperty('--reading-top', '60px');
    render(grips(copyOf(passageOf(1, 1))));
    fireEvent.pointerDown(grip('last'), { pointerId: 1, clientY: 200 });
    fireEvent.pointerMove(grip('last'), { pointerId: 1, clientY: 90 });
    runFrames();
    expect(window.scrollBy).toHaveBeenCalledWith(0, -14);
  });

  it('moves the focus to the end an arrow moved past the other one', () => {
    drawRows([1, 2, 3, 4]);
    const moveEnd = jest.fn();
    const view = render(grips(copyOf([v(2)], moveEnd)));
    const last = grip('last');
    last.focus();
    act(() => {
      fireEvent.keyDown(last, { key: 'ArrowUp' });
      view.rerender(grips(copyOf([v(1), v(2)], moveEnd)));
    });
    expect(moveEnd).toHaveBeenLastCalledWith('last', v(1), 'arrow', piece(2, 2));
    expect(document.activeElement).toBe(document.querySelector('[data-grip-key="first:1:1"]'));
  });
});
