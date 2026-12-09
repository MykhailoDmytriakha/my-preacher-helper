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
    if (!target) { document.querySelector('[data-mover-gap]')?.remove(); return; }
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
  it('uses only cards of the carried kind for its home and measured neighbours', () => {
    a.setAttribute('data-mover-card-kinds', 'point subpoint');
    c.setAttribute('data-mover-card-kinds', 'thought point');
    press(); moveTo(150, 150);
    expect(calls[0][2]).toEqual({ container: 'lane', previous: null, next: 'c' });
    moveTo(150, 40);
    expect(names()).toEqual(['lift']); // The place before «c» is still the opening place.
    moveTo(150, 280);
    release(150, 280);
    expect(calls.at(-1)?.[2]).toEqual({ container: 'lane', previous: 'c', next: null });
  });

  it('applies a right-band attribute only to its named kinds', () => {
    other.setAttribute('data-mover-right-kinds', 'point');
    other.setAttribute('data-mover-left-offset', '56');
    press(); moveTo(150, 150);
    moveTo(410, 150);
    expect(calls.at(-1)?.[2]?.container).toBe('other');
    mover.cancel();

    other.setAttribute('data-mover-right-kinds', 'point thought');
    place(b, rect(0, 100, 300, 90));
    press(); moveTo(150, 150);
    moveTo(455, 150);
    expect(calls.at(-1)?.[2]?.container).toBe('lane');
    moveTo(456, 150);
    expect(calls.at(-1)?.[2]?.container).toBe('other');
  });

  it('does not lift a card held between the press and the lift, when it may be put only at a drawn gap', () => {
    // A review or a recording can begin while the finger rests or before the mouse has travelled.
    mover.destroy();
    mover = new Mover(host, { requiresGap: () => true });
    press();
    b.setAttribute('data-mover-held', '');
    moveTo(150, 150);
    expect(names()).toEqual([]);
    expect(copy()).toBeNull();
  });

  it('does not place a sub-point on a stationary touch hold left of the home band', () => {
    const section = document.createElement('div');
    section.setAttribute('data-mover-container', 'section');
    section.setAttribute('data-mover-accepts', 'thought');
    lane.before(section); section.append(lane); place(section, rect(0, 0, 300, 400));
    lane.setAttribute('data-mover-right-kinds', 'thought');
    lane.setAttribute('data-mover-left-offset', '56');
    press(25, 140, { pointerType: 'touch' });
    jest.advanceTimersByTime(250);
    release(25, 140, { pointerType: 'touch' });
    expect(names()).toEqual(['lift', 'release']);
    expect(calls.at(-1)?.[2]).toBeNull();
  });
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
  it.each([
    [66, 45, 42, 40],
    [34, 30, 12, 8],
    [20, 12, 0, -1],
    [85, 56, 56, 55],
  ])('uses the band frame at lift offset %s for aiming into another band and rechecking on release', (liftX, aimX, insideX, outsideX) => {
    const homeFrame = document.createElement('div');
    homeFrame.setAttribute('data-mover-band-frame', '');
    lane.before(homeFrame); homeFrame.append(lane);
    place(homeFrame, rect(100, 0, 300, 300));
    place(lane, rect(120, 10, 260, 280));
    other.append(foreign);
    place(foreign, rect(450, 0, 240, 300));
    for (const element of [lane, foreign]) {
      element.setAttribute('data-mover-right-kinds', 'thought');
      element.setAttribute('data-mover-left-offset', '56');
    }
    foreign.setAttribute('data-mover-band-frame', '');
    foreign.setAttribute('data-mover-accepts', 'thought');
    const bandHost: MoverHost = {
      ...host,
      onTarget: (carried, target) => {
        host.onTarget(carried, target);
        if (target?.container === 'points') drawGap(foreign, rect(450, 100, 240, 90));
      },
    };
    mover.destroy();
    mover = new Mover(bandHost, { requiresGap: () => true });
    const liftAndAim = () => {
      place(b, rect(120, 100, 260, 90));
      press(100 + liftX, 140);
      moveTo(112 + liftX, 150);
      moveTo(450 + aimX, 140);
      expect(calls.at(-1)?.[2]?.container).toBe('points');
    };
    liftAndAim();
    release(450 + insideX, 140);
    expect(calls.at(-1)).toEqual(['release', expect.objectContaining({ id: 'b' }), {
      container: 'points', previous: null, next: null,
    }]);
    liftAndAim();
    release(450 + outsideX, 140);
    expect(calls.at(-1)).toEqual(['release', expect.objectContaining({ id: 'b' }), {
      container: 'other', previous: null, next: null,
    }]);
  });

  it('lets the narrow place go when the hand leaves its band to the left, though the thing was lifted near its own band\'s edge', () => {
    // Lifted 20 px from its lane's left edge: 24 px further left lies outside the lane, so the boundary stays at the edge.
    lane.setAttribute('data-mover-right-kinds', 'thought');
    lane.setAttribute('data-mover-left-offset', '56');
    foreign.setAttribute('data-mover-accepts', 'thought');
    foreign.setAttribute('data-mover-right-kinds', 'thought');
    foreign.setAttribute('data-mover-left-offset', '56');
    place(foreign, rect(450, 0, 240, 300));
    place(other, rect(800, 0, 300, 300));
    press(20, 140); moveTo(32, 150);
    moveTo(460, 140);
    expect(calls.at(-1)?.[2]).toEqual({ container: 'points', previous: null, next: null });
    // One pixel left of that band, over no container at all.
    moveTo(449, 140);
    expect(calls.at(-1)).toEqual(['target', expect.objectContaining({ id: 'b' }), null]);
    release(449, 140);
    expect(calls.at(-1)).toEqual(['release', expect.objectContaining({ id: 'b' }), null]);
  });

  it('keeps the configured boundary for a point lifted outside a band', () => {
    lane.setAttribute('data-mover-accepts', 'point');
    other.setAttribute('data-mover-accepts', 'point');
    foreign.setAttribute('data-mover-right-kinds', 'point');
    foreign.setAttribute('data-mover-left-offset', '56');
    other.append(foreign);
    place(foreign, rect(400, 0, 300, 300));
    mover.press(pointer('pointerdown', 24, 140), { id: 'b', kind: 'point', element: b });
    moveTo(24, 150);
    moveTo(455, 150);
    expect(calls.at(-1)?.[2]?.container).toBe('other');
    release(456, 150);
    expect(calls.at(-1)).toEqual(['release', expect.objectContaining({ kind: 'point' }), {
      container: 'points', previous: null, next: null,
    }]);
  });

  it('refuses a gap-required release when only another container has a gap', () => {
    mover.destroy();
    mover = new Mover(host, { requiresGap: () => true });
    press(); moveTo(150, 150);
    moveTo(550, 150);
    expect(calls.at(-1)?.[2]?.container).toBe('other');
    drawGap(lane, rect(400, 100, 300, 90));
    release(550, 150);
    expect(calls.at(-1)).toEqual(['release', expect.objectContaining({ id: 'b' }), null]);
  });

  it('returns a gap-required card to its home if the source is held after lift', () => {
    mover.destroy();
    mover = new Mover(host, { requiresGap: kind => kind === 'thought' });
    press(); moveTo(150, 150);
    moveTo(550, 150);
    expect(calls.at(-1)?.[2]?.container).toBe('other');
    b.setAttribute('data-mover-held', '');
    release(550, 150);
    expect(calls.at(-1)).toEqual(['release', expect.objectContaining({ id: 'b' }), null]);
  });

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

describe('the page scrolling under the hand', () => {
  // The hand stands at 250, inside the lane; «c» (200–290) is the nearest card, and the hand is in its lower half.
  // Then «c» is drawn at 500–590: read again, the nearest card is «a», and the place is right after it.
  const scrollWhileCarrying = (scrolled: EventTarget) => {
    press(); moveTo(150, 150);
    moveTo(150, 30);
    place(c, rect(0, 500, 300, 90));
    scrolled.dispatchEvent(new Event('scroll'));
    moveTo(150, 250);
    return calls[calls.length - 1][2];
  };
  const stickTo = (element: HTMLElement) => { element.style.position = 'sticky'; };

  it('does not read the places again for a page scroll: places are kept in page coordinates', () => {
    expect(scrollWhileCarrying(document)).toEqual({ container: 'lane', previous: 'c', next: null });
  });

  it('reads the places again for a page scroll when a place stays with the window (a sticky panel)', () => {
    stickTo(lane);
    expect(scrollWhileCarrying(document)).toEqual({ container: 'lane', previous: 'a', next: 'c' });
  });

  it('reads the places again for a page scroll when the place stands inside a sticky panel', () => {
    const panel = document.createElement('div');
    lane.before(panel);
    panel.append(lane);
    stickTo(panel);
    expect(scrollWhileCarrying(document)).toEqual({ container: 'lane', previous: 'a', next: 'c' });
  });

  it('asks again which places stay with the window after the window changes size', () => {
    // At the lift the lane is an ordinary box; on the new width it is a sticky panel.
    press(); moveTo(150, 150);
    moveTo(150, 30);
    stickTo(lane);
    window.dispatchEvent(new Event('resize'));
    place(c, rect(0, 500, 300, 90));
    document.dispatchEvent(new Event('scroll'));
    moveTo(150, 250);
    expect(calls[calls.length - 1][2]).toEqual({ container: 'lane', previous: 'a', next: 'c' });
  });

  it('reads the places again when a box with its own scrollbar scrolls', () => {
    expect(scrollWhileCarrying(lane)).toEqual({ container: 'lane', previous: 'a', next: 'c' });
  });
});

describe('a card lifted by its grip', () => {
  // The grip of «b» is a button: a control the card would otherwise leave to itself.
  const pressGrip = (grip: boolean) => {
    const event = pointer('pointerdown', 150, 140);
    Object.defineProperty(event, 'target', { value: b.querySelector('button') });
    mover.press(event, { id: 'b', kind: 'thought', element: b, grip });
  };

  it('lifts from a press on its grip, whatever the grip is made of', () => {
    pressGrip(true);
    moveTo(150, 200);
    expect(names()).toEqual(['lift']);
    expect(calls[0][1]).toEqual(expect.objectContaining({ id: 'b', home: { container: 'lane', previous: 'a', next: 'c' } }));
  });

  it('still leaves a press on that control to the control when the card is not lifted by its grip', () => {
    pressGrip(false);
    moveTo(150, 200);
    expect(names()).toEqual([]);
    expect(mover.carrying).toBe(false);
  });
});

describe('the copy under the hand', () => {
  // «b» is wider than what is seen of it: its body (10–290 × 100–174) is the card, the rest is the spacing below it.
  const dressB = (copyClass: string | null) => {
    b.innerHTML = '<div data-mover-body="" data-testid="body">Seen <button type="button">menu</button></div><span>spacing</span>';
    if (copyClass !== null) b.setAttribute('data-mover-copy-class', copyClass);
    place(b.querySelector('[data-mover-body]')!, rect(10, 100, 280, 74));
  };

  it('is the card\'s body, as large as the body, held where the hand took it', () => {
    dressB(null);
    press(150, 140); moveTo(150, 150);
    expect(copy()!.textContent).toBe('Seen menu');
    expect(copy()!.hasAttribute('data-mover-body')).toBe(false);
    expect((copy() as HTMLElement).style.width).toBe('280px');
    expect((copy() as HTMLElement).style.height).toBe('74px');
    // Taken 140 px right of the body's left edge and 40 px below its top: the copy keeps that under the hand.
    expect((copy() as HTMLElement).style.transform).toBe('translate(10px, 110px)');
    // The gap stands for the whole card, its spacing included: lifting moves nothing.
    expect(calls[0][1].height).toBe(90);
  });

  it('is the whole card when the card names no body', () => {
    press(150, 140); moveTo(150, 150);
    expect((copy() as HTMLElement).style.width).toBe('300px');
    expect((copy() as HTMLElement).style.height).toBe('90px');
  });

  it('wears the classes the card names for it, and takes no focus or press', () => {
    dressB('bg-slate-700  text-white');
    press(150, 140); moveTo(150, 150);
    expect(copy()!.classList.contains('bg-slate-700')).toBe(true);
    expect(copy()!.classList.contains('text-white')).toBe(true);
    expect(copy()!.hasAttribute('inert')).toBe(true);
    expect(copy()!.getAttribute('aria-hidden')).toBe('true');
  });
});

describe('the landing', () => {
  const shown = (el: Element) => { el.getClientRects = () => [rect(0, 0, 300, 90)] as unknown as DOMRectList; };
  let animated: Array<{ element: Element; keyframes: Keyframe[] }>;
  const originalAnimate = Element.prototype.animate;
  beforeEach(() => {
    animated = [];
    Element.prototype.animate = function animate(this: Element, keyframes: Keyframe[] | PropertyIndexedKeyframes | null) {
      animated.push({ element: this, keyframes: keyframes as Keyframe[] });
      return { cancel: () => undefined, onfinish: null, oncancel: null } as unknown as Animation;
    };
  });
  afterEach(() => { Element.prototype.animate = originalAnimate; });
  /** What faded in under the landing copy: the card the copy landed on. */
  const landedOn = () => animated.filter(({ keyframes }) => keyframes[0]?.opacity === 0.25).map(({ element }) => element);
  /** The host draws the card in the container it was put into, as React would on release. */
  const drawOnRelease = (card: Element) => {
    mover.destroy();
    mover = new Mover({ ...host, onRelease: (carried, target) => { host.onRelease(carried, target); other.append(card); } });
  };

  it('lands on the card in the container it was put into, though the page shows the same id earlier elsewhere', () => {
    // A heading among thoughts carries the same id, before the board, and it is on the screen.
    const elsewhere = document.createElement('div');
    elsewhere.setAttribute('data-mover-item', 'b');
    document.body.prepend(elsewhere);
    shown(elsewhere);
    const landed = document.createElement('div');
    landed.setAttribute('data-mover-item', 'b');
    shown(landed);
    drawOnRelease(landed);

    press(); moveTo(150, 150);
    release(550, 150);

    // The very element, not one that looks the same: the two cards are equal in everything but where they stand.
    expect(landedOn()).toHaveLength(1);
    expect(landedOn()[0]).toBe(landed);
  });

  it('lands on the card\'s body when the card names one', () => {
    b.innerHTML = '<div data-mover-body="">Seen</div>';
    shown(b);
    drawOnRelease(b);

    press(); moveTo(150, 150);
    release(550, 150);

    expect(landedOn()).toHaveLength(1);
    expect(landedOn()[0]).toBe(b.querySelector('[data-mover-body]'));
  });

  it('skips a same-id card of another kind even in the landing container', () => {
    other.innerHTML = '<div data-mover-item="b" data-mover-card-kinds="point"></div>';
    shown(other.firstElementChild!);
    const landed = document.createElement('div');
    landed.setAttribute('data-mover-item', 'b');
    shown(landed);
    drawOnRelease(landed);
    press(); moveTo(150, 150);
    release(550, 150);
    expect(landedOn()).toEqual([landed]);
  });

  it('lands on the card drawn outside the container it was put into, past a same-id card of another kind earlier on the page', () => {
    // A sub-point let go into an empty section is drawn as a point in the section's list, not in the lane it was put
    // into: the landing looks over the whole page, where a box of the same id that is no card for this kind may stand first.
    const elsewhere = document.createElement('div');
    elsewhere.setAttribute('data-mover-item', 'b');
    elsewhere.setAttribute('data-mover-card-kinds', 'point');
    document.body.prepend(elsewhere);
    shown(elsewhere);
    const landed = document.createElement('div');
    landed.setAttribute('data-mover-item', 'b');
    shown(landed);
    mover.destroy();
    mover = new Mover({ ...host, onRelease: (carried, target) => { host.onRelease(carried, target); foreign.append(landed); } });
    press(); moveTo(150, 150);
    release(550, 150);
    expect(landedOn()).toHaveLength(1);
    expect(landedOn()[0]).toBe(landed);
  });
});

describe('Escape', () => {
  const pageHears = jest.fn();
  beforeEach(() => { pageHears.mockClear(); document.addEventListener('keydown', pageHears); });
  afterEach(() => document.removeEventListener('keydown', pageHears));
  const escapeInTheEditor = () => document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));

  it('calls a carry off before the page hears it: the editor that has the focus keeps its text', () => {
    press(); moveTo(150, 150);
    escapeInTheEditor();
    expect(pageHears).not.toHaveBeenCalled();
    expect(mover.carrying).toBe(false);
    expect(names()).toEqual(['lift', 'release']);
  });

  it('is the page\'s when nothing is in the hand', () => {
    escapeInTheEditor();
    expect(pageHears).toHaveBeenCalledTimes(1);
  });

  it('is the page\'s when a press has not lifted anything yet', () => {
    press();
    escapeInTheEditor();
    expect(pageHears).toHaveBeenCalledTimes(1);
    expect(names()).toEqual([]);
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
