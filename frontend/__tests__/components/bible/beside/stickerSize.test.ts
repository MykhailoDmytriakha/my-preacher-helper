import { findSpot, stickerBox, underneath, type Box } from '@/components/bible/beside/stickerSize';

const AREA = { width: 1000, height: 800 };
const at = (edge: 'side' | 'top' | 'bottom', side: 'left' | 'right' = 'right', tx = 1, ty = 0.5) => ({ edge, side, tx, ty });

describe('where the sticker stands', () => {
  const clear = (...things: Box[]) => (box: Box) => !things.some((thing) => thing.left < box.left + box.width && thing.left + thing.width > box.left
    && thing.top < box.top + box.height && thing.top + thing.height > box.top);

  it('is its edge, off a scroll bar there and inside the window, one size everywhere', () => {
    expect(stickerBox(at('side'), AREA)).toEqual({ left: 972, top: 336, width: 28, height: 128 });
    expect(stickerBox(at('side'), AREA, 10).left).toBe(962);
    expect(stickerBox(at('side', 'left', 0), AREA).left).toBe(0);
    expect(stickerBox(at('top', 'left', 0), AREA)).toEqual({ left: 4, top: 0, width: 32, height: 58 });
    expect(stickerBox(at('bottom'), AREA)).toEqual({ left: 964, top: 742, width: 32, height: 58 });
    expect(stickerBox(at('side', 'right', 1, 0.1), { width: 1000, height: 300 }).top).toBe(0);
  });

  it('is the place the person gave it, whole however narrow the margin', () => {
    expect(findSpot(at('side'), AREA, () => true)).toMatchObject({ top: 336, width: 28 });
  });

  it('is the nearest place along the edge with nothing to press, and its own again once that is free', () => {
    const button = { left: 440, top: 0, width: 120, height: 60 };
    const spot = findSpot(at('top', 'right', 0.5), AREA, clear(button));
    expect(spot).toMatchObject({ width: 32, height: 58 });
    expect(spot.left + spot.width <= 440 || spot.left >= 560).toBe(true);
    expect(Math.abs(spot.left + spot.width / 2 - 500)).toBeLessThan(90);
    expect(findSpot(at('top', 'right', 0.5), AREA, clear())).toEqual(stickerBox(at('top', 'right', 0.5), AREA));
  });

  it('is its own place where there is something to press along the whole edge', () => {
    expect(findSpot(at('bottom'), AREA, () => false)).toEqual(stickerBox(at('bottom'), AREA));
  });
});

describe('what is under it', () => {
  const rect = (left: number, top: number, right: number, bottom: number) => ({ left, top, right, bottom, width: right - left, height: bottom - top }) as DOMRect;
  const box = { left: 900, top: 100, width: 28, height: 128 };
  const under = (html: string, where: DOMRect) => {
    document.body.innerHTML = html;
    const element = document.body.firstElementChild as HTMLElement;
    element.getBoundingClientRect = () => where;
    document.elementsFromPoint = () => [element];
    return element;
  };
  afterEach(() => { delete (document as unknown as Record<string, unknown>).elementsFromPoint; });

  it('is a button or a field under it, not one beside it and not an empty margin', () => {
    under('<button></button>', rect(860, 120, 905, 160));
    expect(underneath(box, null)).toBe('button');
    under('<button></button>', rect(860, 120, 890, 160));
    expect(underneath(box, null)).toBeNull();
    under('<div></div>', rect(0, 0, 1000, 800));
    expect(underneath(box, null)).toBeNull();
  });

  it('is a card or a line too, not the page’s own ground', () => {
    under('<div style="background-color: rgb(1, 2, 3)"></div>', rect(860, 120, 905, 160));
    expect(underneath(box, null)).toBe('content');
    under('<div style="border-bottom: 1px solid rgb(1, 2, 3)"></div>', rect(860, 120, 905, 160));
    expect(underneath(box, null)).toBe('content');
    under('<div style="background-color: rgb(1, 2, 3)"></div>', rect(0, 0, 4000, 800));
    expect(underneath(box, null)).toBeNull();
  });

  it('is never the Bible’s own controls', () => {
    const own = under('<button></button>', rect(860, 120, 905, 160));
    expect(underneath(box, own)).toBeNull();
  });
});
