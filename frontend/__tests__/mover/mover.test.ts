import { Mover, type MoverCarried, type MoverHost } from '@/mover/mover';

import type { MoverPlace } from '@/mover/place';

/**
 * jsdom lays nothing out, so every element is given its rectangle by hand:
 *
 *   lane  (0,0 300×300):  a (0–90) · b (100–190) · c (200–290)        other (400,0 300×300): empty
 *
 * The host is what React would be: on lift it hides the card and draws the gap, on a new target it moves the gap.
 */
const rect = (left: number, top: number, width: number, height: number) =>
  ({ left, top, width, height, right: left + width, bottom: top + height, x: left, y: top, toJSON: () => ({}) }) as DOMRect;
const place = (el: Element, r: DOMRect) => { el.getBoundingClientRect = () => r; };
const NOWHERE = rect(0, 0, 0, 0);

let lane: HTMLElement, other: HTMLElement, a: HTMLElement, b: HTMLElement, c: HTMLElement, foreign: HTMLElement;
let calls: Array<[string, MoverCarried, MoverPlace | null]>;
let mover: Mover;

const host: MoverHost = {
  onLift: (carried) => { calls.push(['lift', carried, carried.home]); place(b, NOWHERE); drawGap(lane, rect(0, 100, 300, 90)); },
  onTarget: (carried, target) => {
    calls.push(['target', carried, target]);
    drawGap(target.container === 'other' ? other : lane, target.container === 'other' ? rect(400, 0, 300, 90) : rect(0, 100, 300, 90));
  },
  onRelease: (carried, target) => { calls.push(['release', carried, target]); document.querySelector('[data-mover-gap]')?.remove(); },
};
function drawGap(parent: HTMLElement, r: DOMRect) {
  document.querySelector('[data-mover-gap]')?.remove();
  const gap = document.createElement('div'); gap.setAttribute('data-mover-gap', ''); place(gap, r); parent.append(gap);
}

const pointer = (type: string, x: number, y: number, extra: Record<string, unknown> = {}) => {
  const event = new MouseEvent(type, { clientX: x, clientY: y, bubbles: true, cancelable: true, button: 0, buttons: type === 'pointerup' ? 0 : 1 });
  Object.assign(event, { pointerId: 1, pointerType: 'mouse' });
  Object.entries(extra).forEach(([key, value]) => Object.defineProperty(event, key, { value }));
  return event as unknown as PointerEvent;
};
const press = (x = 150, y = 140, extra: Record<string, unknown> = {}, target: Element = b) => {
  const event = pointer('pointerdown', x, y, extra);
  Object.defineProperty(event, 'target', { value: target });
  mover.press(event, { id: 'b', kind: 'thought', element: b });
};
const moveTo = (x: number, y: number, extra: Record<string, unknown> = {}) => window.dispatchEvent(pointer('pointermove', x, y, extra));
const release = (x: number, y: number, extra: Record<string, unknown> = {}) => window.dispatchEvent(pointer('pointerup', x, y, extra));
const names = () => calls.map(([name]) => name);
const copy = () => document.querySelector('[data-mover-copy]');

beforeEach(() => {
  jest.useFakeTimers();
  document.body.innerHTML = `
    <div data-mover-container="lane" data-mover-accepts="thought">
      <div data-mover-item="a" data-testid="card-a">A</div>
      <div data-mover-item="b" data-testid="card-b" id="b">B <button type="button">menu</button></div>
      <div data-mover-item="c">C</div>
    </div>
    <div data-mover-container="other" data-mover-accepts="thought"></div>
    <div data-mover-container="points" data-mover-accepts="point"></div>`;
  [lane, other, foreign] = Array.from(document.querySelectorAll<HTMLElement>('[data-mover-container]'));
  [a, b, c] = Array.from(lane.querySelectorAll<HTMLElement>('[data-mover-item]'));
  place(lane, rect(0, 0, 300, 300)); place(other, rect(400, 0, 300, 300)); place(foreign, rect(800, 0, 300, 300));
  place(a, rect(0, 0, 300, 90)); place(b, rect(0, 100, 300, 90)); place(c, rect(0, 200, 300, 90));
  calls = [];
  mover = new Mover(host);
});
afterEach(() => { mover.destroy(); jest.useRealTimers(); document.body.innerHTML = ''; document.body.className = ''; document.body.style.minHeight = ''; });

describe('lifting', () => {
  it('lifts under a mouse only after it has travelled, and names the place the card stood in', () => {
    press();
    moveTo(152, 142);
    expect(names()).toEqual([]);
    moveTo(150, 150);
    expect(calls[0]).toEqual(['lift', { id: 'b', kind: 'thought', height: 90, home: { container: 'lane', previous: 'a', next: 'c' } }, { container: 'lane', previous: 'a', next: 'c' }]);
    expect(mover.carrying).toBe(true);
    expect(document.body.classList.contains('mover-carrying')).toBe(true);
  });

  it('gives a finger that moves at once to the page: nothing lifts, however long it then rests', () => {
    press(150, 140, { pointerType: 'touch' });
    moveTo(150, 160, { pointerType: 'touch' });
    jest.advanceTimersByTime(1000);
    moveTo(150, 260, { pointerType: 'touch' });
    expect(names()).toEqual([]);
    expect(mover.carrying).toBe(false);
  });

  it('lifts under a finger that rests, without waiting for it to move', () => {
    press(150, 140, { pointerType: 'touch' });
    moveTo(153, 142, { pointerType: 'touch' });
    jest.advanceTimersByTime(249);
    expect(names()).toEqual([]);
    jest.advanceTimersByTime(1);
    expect(names()).toEqual(['lift']);
  });

  it('leaves a press on a control of the card to the control', () => {
    press(150, 140, {}, b.querySelector('button')!);
    moveTo(150, 200);
    expect(names()).toEqual([]);
  });

  it('follows one pointer: another finger neither lifts nor drops', () => {
    press();
    moveTo(150, 200, { pointerId: 2 });
    expect(names()).toEqual([]);
    moveTo(150, 150);
    release(150, 150, { pointerId: 2 });
    expect(names()).toEqual(['lift']);
  });

  it('carries a copy that is not part of the board, and holds the height of the page', () => {
    Object.defineProperty(document.documentElement, 'scrollHeight', { value: 1800, configurable: true });
    press(); moveTo(150, 150);
    expect(copy()).not.toBeNull();
    expect(copy()!.hasAttribute('data-mover-item')).toBe(false);
    expect(copy()!.hasAttribute('data-testid')).toBe(false);
    expect(copy()!.hasAttribute('id')).toBe(false);
    expect(copy()!.getAttribute('aria-hidden')).toBe('true');
    expect(document.body.style.minHeight).toBe('1800px');
    release(150, 150);
    expect(copy()).toBeNull();
    expect(document.body.style.minHeight).toBe('');
  });
});

describe('choosing a place and letting go', () => {
  it('reports no place for a release where the card stood: nothing is to be changed', () => {
    press(); moveTo(150, 150);
    release(150, 148);
    expect(calls[calls.length - 1]).toEqual(['release', expect.objectContaining({ id: 'b' }), null]);
    expect(names()).toEqual(['lift', 'release']);
    expect(document.body.classList.contains('mover-carrying')).toBe(false);
  });

  it('tells the host each new place once, and the last one on release', () => {
    press(); moveTo(150, 150);
    moveTo(550, 150);
    moveTo(560, 160);
    expect(names()).toEqual(['lift', 'target']);
    expect(calls[1][2]).toEqual({ container: 'other', previous: null, next: null });
    release(560, 160);
    expect(calls[2]).toEqual(['release', expect.objectContaining({ id: 'b' }), { container: 'other', previous: null, next: null }]);
  });

  it('reads the place again at the moment of release', () => {
    press(); moveTo(150, 150);
    release(550, 150);
    expect(calls[calls.length - 1][2]).toEqual({ container: 'other', previous: null, next: null });
  });

  it('counts the cards of a lane without the one in the hand', () => {
    press(); moveTo(150, 150);
    moveTo(150, 30);   // upper half of «a»: before it
    expect(calls[1][2]).toEqual({ container: 'lane', previous: null, next: 'a' });
  });

  it('does not enter a container that takes other kinds of things', () => {
    press(); moveTo(150, 150);
    moveTo(950, 150);
    expect(names()).toEqual(['lift']);
  });

  it('swallows the click the browser sends after the release', () => {
    const clicked = jest.fn();
    other.addEventListener('click', clicked);
    press(); moveTo(150, 150); release(550, 150);
    other.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
    expect(clicked).not.toHaveBeenCalled();
    jest.advanceTimersByTime(1);
    other.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
    expect(clicked).toHaveBeenCalledTimes(1);
  });
});

describe('the height of the page', () => {
  afterEach(() => { delete (document.documentElement as unknown as Record<string, unknown>).scrollHeight; });
  const pageHeight = (value: number) => Object.defineProperty(document.documentElement, 'scrollHeight', { value, configurable: true });

  it('holds no height after the board goes away, though the page left shorter than the screen', () => {
    pageHeight(1800);
    press(); moveTo(150, 150);
    // The landing left the page shorter than what is on screen: the height is held until the person scrolls.
    pageHeight(300);
    release(550, 150);
    expect(document.body.style.minHeight).toBe(`${window.innerHeight}px`);
    mover.destroy();
    expect(document.body.style.minHeight).toBe('');
  });

  it('holds no height after the board goes away with a card in the hand', () => {
    pageHeight(1800);
    press(); moveTo(150, 150);
    pageHeight(300);
    mover.destroy();
    expect(document.body.style.minHeight).toBe('');
  });
});

describe('a container laid out as a grid', () => {
  it('reads its cards by rows: the left or right half of a card says before or after', () => {
    const pool = document.createElement('div');
    pool.setAttribute('data-mover-container', 'pool');
    pool.setAttribute('data-mover-accepts', 'thought');
    pool.setAttribute('data-mover-layout', 'grid');
    pool.innerHTML = '<div data-mover-item="x">X</div><div data-mover-item="y">Y</div>';
    document.body.append(pool);
    place(pool, rect(400, 400, 300, 300));
    const [x, y] = Array.from(pool.querySelectorAll('[data-mover-item]'));
    place(x, rect(400, 400, 140, 90)); place(y, rect(560, 400, 140, 90));
    press(); moveTo(150, 150);
    // Upper part of «x», right of its middle: after it — a list would read the upper half as «before».
    moveTo(520, 420);
    expect(calls[calls.length - 1][2]).toEqual({ container: 'pool', previous: 'x', next: 'y' });
  });
});

describe('a box that is a card of its lane and a lane of its own', () => {
  // «c» becomes such a box: a card of the lane (200–290) that takes thoughts itself, with 14 px strips given to the lane.
  const nest = (inset: string | null) => {
    c.setAttribute('data-mover-container', 'box'); c.setAttribute('data-mover-accepts', 'thought');
    if (inset) c.setAttribute('data-mover-inset', inset);
  };

  it('takes the hand into the box in its middle', () => {
    nest('14');
    press(); moveTo(150, 150);
    moveTo(150, 245);
    expect(calls[1][2]).toEqual({ container: 'box', previous: null, next: null });
  });

  it('gives its upper and lower strips to the lane around it: the hand there means beside the box', () => {
    nest('14');
    press(); moveTo(150, 150);
    moveTo(150, 283);
    expect(calls[1][2]).toEqual({ container: 'lane', previous: 'c', next: null });
  });

  it('is all its own without an inset', () => {
    nest(null);
    press(); moveTo(150, 150);
    moveTo(150, 283);
    expect(calls[1][2]).toEqual({ container: 'box', previous: null, next: null });
  });
});

describe('calling it off', () => {
  it.each([
    ['Escape', () => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))],
    ['the system taking the pointer away', () => window.dispatchEvent(pointer('pointercancel', 0, 0))],
    ['cancel()', () => mover.cancel()],
  ])('puts everything back on %s', (_name, cancel) => {
    press(); moveTo(150, 150); moveTo(550, 150);
    cancel();
    expect(calls[calls.length - 1]).toEqual(['release', expect.objectContaining({ id: 'b' }), null]);
    expect(copy()).toBeNull();
    expect(mover.carrying).toBe(false);
    release(550, 150);
    expect(names()).toEqual(['lift', 'target', 'release']);
  });

  it('says nothing when the press never became a carry', () => {
    press();
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    moveTo(150, 250);
    release(150, 250);
    expect(names()).toEqual([]);
  });

  it('calls the carry off when the mouse moves with no button down: it was let go outside the window', () => {
    press(); moveTo(150, 150); moveTo(550, 150);
    moveTo(560, 160, { buttons: 0 });
    expect(calls[calls.length - 1]).toEqual(['release', expect.objectContaining({ id: 'b' }), null]);
    expect(mover.carrying).toBe(false);
    expect(copy()).toBeNull();
  });

  it('forgets a mouse press whose button was let go outside the window: a later move lifts nothing', () => {
    press();
    moveTo(150, 200, { buttons: 0 });
    moveTo(150, 260);
    expect(names()).toEqual([]);
    expect(mover.carrying).toBe(false);
  });

  it('calls the carry off when the window loses the focus', () => {
    press(); moveTo(150, 150); moveTo(550, 150);
    window.dispatchEvent(new Event('blur'));
    expect(calls[calls.length - 1]).toEqual(['release', expect.objectContaining({ id: 'b' }), null]);
    expect(mover.carrying).toBe(false);
    release(550, 150);
    expect(names()).toEqual(['lift', 'target', 'release']);
  });

  it('ends without a word to the host when the board goes away with a card in the hand', () => {
    press(); moveTo(150, 150);
    mover.destroy();
    expect(names()).toEqual(['lift']);
    expect(copy()).toBeNull();
    moveTo(550, 150); release(550, 150);
    expect(names()).toEqual(['lift']);
  });
});
