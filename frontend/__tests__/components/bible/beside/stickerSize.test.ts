import { findSpot, pressedUnder, seenUnder, stickerBox, type Box } from '@/components/bible/beside/stickerSize';

const AREA = { width: 1000, height: 800 };
const at = (edge: 'side' | 'top' | 'bottom', side: 'left' | 'right' = 'right', tx = 1, ty = 0.5) => ({ edge, side, tx, ty });

describe('where the sticker stands', () => {
  const things = (...all: Box[]) => (box: Box) => {
    const thing = all.find((one) => one.left < box.left + box.width + 2 && one.left + one.width > box.left - 2
      && one.top < box.top + box.height + 2 && one.top + one.height > box.top - 2);
    return thing ? { left: thing.left, right: thing.left + thing.width, top: thing.top, bottom: thing.top + thing.height } : null;
  };

  it('is its edge, off a scroll bar there and inside the window, one size everywhere', () => {
    expect(stickerBox(at('side'), AREA)).toEqual({ left: 972, top: 336, width: 28, height: 128 });
    expect(stickerBox(at('side'), AREA, 10).left).toBe(962);
    expect(stickerBox(at('side', 'left', 0), AREA).left).toBe(0);
    expect(stickerBox(at('top', 'left', 0), AREA)).toEqual({ left: 4, top: 0, width: 32, height: 58 });
    expect(stickerBox(at('bottom'), AREA)).toEqual({ left: 964, top: 742, width: 32, height: 58 });
    expect(stickerBox(at('side', 'right', 1, 0.1), { width: 1000, height: 300 }).top).toBe(0);
  });

  it('is the place the person gave it, whole however narrow the margin', () => {
    expect(findSpot(at('side'), AREA, things())).toMatchObject({ top: 336, width: 28 });
  });

  it('is the nearest place along the edge with nothing to press, and its own again once that is free', () => {
    const button = { left: 440, top: 0, width: 120, height: 60 };
    const spot = findSpot(at('top', 'right', 0.5), AREA, things(button));
    expect(spot).toMatchObject({ width: 32, height: 58 });
    expect(spot.left + spot.width <= 440 || spot.left >= 560).toBe(true);
    expect(Math.abs(spot.left + spot.width / 2 - 500)).toBeLessThan(90);
    expect(findSpot(at('top', 'right', 0.5), AREA, things())).toEqual(stickerBox(at('top', 'right', 0.5), AREA));
  });

  it('is its own place where there is something to press along the whole edge', () => {
    expect(findSpot(at('bottom'), AREA, things({ left: 0, top: 700, width: 1000, height: 100 }))).toEqual(stickerBox(at('bottom'), AREA));
  });
});

describe('a gap hardly wider than it', () => {
  it('is found', () => {
    const blocks = (box: Box) => (box.top - 2 < 203 ? { left: 900, right: 1000, top: 0, bottom: 203 }
      : box.top + 130 > 337 ? { left: 900, right: 1000, top: 337, bottom: 768 } : null);
    expect(findSpot(at('side', 'right', 1, 0.6), { width: 1000, height: 768 }, blocks)).toMatchObject({ top: 207, height: 128 });
  });
});

describe('a gap that holds it with its air and no more', () => {
  afterEach(() => { delete (document as unknown as Record<string, unknown>).elementsFromPoint; });
  it('is found on the page', () => {
    document.body.innerHTML = '<button></button><button></button>';
    const [above, below] = document.querySelectorAll('button');
    const place = (element: HTMLElement, top: number, bottom: number) => { element.getBoundingClientRect = () => ({ left: 900, right: 1000, top, bottom, width: 100, height: bottom - top }) as DOMRect; };
    place(above, 0, 203);
    place(below, 335, 768);
    document.elementsFromPoint = (_x, y) => (y <= 203 ? [above] : y >= 335 ? [below] : []);
    expect(findSpot(at('side', 'right', 1, 0.6), { width: 1000, height: 768 }, (box) => pressedUnder(box, null))).toMatchObject({ top: 205 });
  });
});

// Over a window the sticker made way for buttons of the page behind its shade, which nobody can press.
describe('what a window of the page covers', () => {
  afterEach(() => { delete (document as unknown as Record<string, unknown>).elementsFromPoint; });
  it('does not count, nor does the sticker itself; what the window has at that place does', () => {
    document.body.innerHTML = '<button id="page"></button><button data-sticker="right"></button><div data-modal-layer="true"><button id="window"></button></div>';
    const one = (selector: string) => document.querySelector(selector) as HTMLElement;
    for (const button of document.querySelectorAll('button')) button.getBoundingClientRect = () => ({ left: 900, right: 1000, top: 100, bottom: 200, width: 100, height: 100 }) as DOMRect;
    const box = { left: 950, top: 120, width: 28, height: 60 };
    document.elementsFromPoint = () => [one('[data-sticker]'), one('[data-modal-layer]'), one('#page')];
    expect(pressedUnder(box, null)).toBeNull();
    document.elementsFromPoint = () => [one('[data-sticker]'), one('#window'), one('[data-modal-layer]'), one('#page')];
    expect(pressedUnder(box, null)?.of).toBe(one('#window'));
  });
});

describe('a press that reaches all over a card', () => {
  afterEach(() => { delete (document as unknown as Record<string, unknown>).elementsFromPoint; });
  it('leaves no narrow gap behind a stride', () => {
    document.body.innerHTML = '<a href="#"></a><button></button>';
    const card = document.querySelector('a') as HTMLElement;
    const button = document.querySelector('button') as HTMLElement;
    const place = (element: HTMLElement, top: number, bottom: number) => { element.getBoundingClientRect = () => ({ left: 900, right: 1000, top, bottom, width: 100, height: bottom - top }) as DOMRect; };
    place(card, 100, 120);
    place(button, 436, 768);
    // The card answers down to 300: between it and the button the sticker has four pixels to spare.
    document.elementsFromPoint = (_x, y) => (y <= 300 ? [card] : y >= 436 ? [button] : []);
    const spot = findSpot(at('side', 'right', 1, 0.4), { width: 1000, height: 768 }, (box) => pressedUnder(box, null));
    expect(spot.top).toBeGreaterThan(301);
    expect(spot.top + 128).toBeLessThan(436);
  });
  it('is passed in strides, not by a pixel', () => {
    document.body.innerHTML = '<a href="#"></a>';
    const card = document.querySelector('a') as HTMLElement;
    card.getBoundingClientRect = () => ({ left: 900, right: 960, top: 300, bottom: 320, width: 60, height: 20 }) as DOMRect;
    document.elementsFromPoint = (_x, y) => (y >= 100 && y <= 1600 ? [card] : []);
    const looks = jest.fn((box: Box) => pressedUnder(box, null));
    const spot = findSpot(at('side', 'right', 1, 0.5), { width: 1000, height: 2000 }, looks);
    expect(spot.top).toBeGreaterThan(1600);
    expect(looks.mock.calls.length).toBeLessThan(250);
  });
});

describe('what is under it', () => {
  const rect = (left: number, top: number, right: number, bottom: number) => ({ left, top, right, bottom, width: right - left, height: bottom - top }) as DOMRect;
  const box = { left: 900, top: 100, width: 28, height: 128 };
  const under = (html: string, where: DOMRect) => {
    document.body.innerHTML = html;
    const element = document.body.firstElementChild as HTMLElement;
    element.getBoundingClientRect = () => where;
    document.elementsFromPoint = (x, y) => (x >= where.left && x <= where.right && y >= where.top && y <= where.bottom ? [element] : []);
    return element;
  };
  afterEach(() => { delete (document as unknown as Record<string, unknown>).elementsFromPoint; });

  it('is a button or a field under it, not one beside it and not an empty margin', () => {
    under('<button></button>', rect(860, 120, 905, 160));
    expect(pressedUnder(box, null)).toMatchObject({ left: 860, right: 905, top: 120, bottom: 160 });
    under('<button></button>', rect(860, 120, 890, 160));
    expect(pressedUnder(box, null)).toBeNull();
    under('<div></div>', rect(0, 0, 1000, 800));
    expect(pressedUnder(box, null)).toBeNull();
    expect(seenUnder(box, null)).toBe(false);
  });

  it('is a button whose press reaches past its own edge', () => {
    const chip = under('<button></button>', rect(860, 60, 960, 90));
    document.elementsFromPoint = (_x, y) => (y <= 99 ? [chip] : []);
    expect(pressedUnder(box, null)).toMatchObject({ top: 60, bottom: 98.5 });
  });

  it('is a card or a line too, not the page’s own ground', () => {
    under('<div style="background-color: rgb(1, 2, 3)"></div>', rect(860, 120, 905, 160));
    expect(seenUnder(box, null)).toBe(true);
    under('<div style="border-bottom: 1px solid rgb(1, 2, 3)"></div>', rect(860, 120, 905, 160));
    expect(seenUnder(box, null)).toBe(true);
    under('<div style="background-color: rgb(1, 2, 3)"></div>', rect(0, 0, 4000, 800));
    expect(seenUnder(box, null)).toBe(false);
  });

  it('is never the Bible’s own controls', () => {
    const own = under('<button></button>', rect(860, 120, 905, 160));
    expect(pressedUnder(box, own)).toBeNull();
  });
});
