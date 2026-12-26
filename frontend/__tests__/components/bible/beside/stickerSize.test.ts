import { coversPage, findSpot, stickerBox, type Box } from '@/components/bible/beside/stickerSize';

const AREA = { width: 1000, height: 800 };
const at = (edge: 'side' | 'top' | 'bottom', side: 'left' | 'right' = 'right', tx = 1, ty = 0.5) => ({ edge, side, tx, ty });

describe('where the sticker stands', () => {
  const clear = (...things: Box[]) => (box: Box) => !things.some((thing) => thing.left < box.left + box.width && thing.left + thing.width > box.left
    && thing.top < box.top + box.height && thing.top + thing.height > box.top);

  it('is its edge, off a scroll bar there and inside the window', () => {
    expect(stickerBox(at('side'), 'whole', AREA)).toEqual({ left: 972, top: 336, width: 28, height: 128 });
    expect(stickerBox(at('side'), 'slim', AREA, 10).left).toBe(970);
    expect(stickerBox(at('side', 'left', 0), 'slim', AREA).left).toBe(0);
    expect(stickerBox(at('top', 'left', 0), 'whole', AREA)).toMatchObject({ left: 4, top: 0 });
    expect(stickerBox(at('bottom'), 'whole', AREA)).toMatchObject({ left: 964, top: 742 });
    expect(stickerBox(at('side', 'right', 1, 0.1), 'whole', { width: 1000, height: 300 }).top).toBe(0);
  });

  it('is the place the person gave it, narrower where the margin is', () => {
    expect(findSpot(at('side'), AREA, () => true)).toMatchObject({ size: 'whole', top: 336 });
    expect(findSpot(at('side'), AREA, clear({ left: 0, top: 0, width: 976, height: 800 }))).toMatchObject({ size: 'slim', left: 980 });
  });

  it('is the nearest free place along the edge when its own is taken', () => {
    const spot = findSpot(at('top', 'right', 0.5), AREA, clear({ left: 440, top: 0, width: 120, height: 60 }));
    expect(spot.size).not.toBe('edge');
    expect(spot.left + spot.width <= 440 || spot.left >= 560).toBe(true);
    expect(Math.abs(spot.left + spot.width / 2 - 500)).toBeLessThan(90);
  });

  it('is the page’s margin once the page scrolls under a ribbon', () => {
    const text = clear({ left: 24, top: 700, width: 952, height: 20 });
    const spot = findSpot(at('bottom', 'left', 0.4), AREA, (box) => text({ ...box, top: 700 }), { settled: true });
    expect(spot).toMatchObject({ left: 0, size: 'slim' });
  });

  it('is a thin line where the whole edge is taken', () => {
    expect(findSpot(at('bottom'), AREA, () => false)).toMatchObject({ size: 'edge', height: 5 });
  });
});

describe('what it would cover', () => {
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
    expect(coversPage(box, null)).toBe(true);
    under('<button></button>', rect(860, 120, 890, 160));
    expect(coversPage(box, null)).toBe(false);
    under('<div></div>', rect(0, 0, 1000, 800));
    expect(coversPage(box, null)).toBe(false);
  });

  it('is a card or a line too, not the page’s own ground', () => {
    under('<div style="background-color: rgb(1, 2, 3)"></div>', rect(860, 120, 905, 160));
    expect(coversPage(box, null)).toBe(true);
    under('<div style="border-bottom: 1px solid rgb(1, 2, 3)"></div>', rect(860, 120, 905, 160));
    expect(coversPage(box, null)).toBe(true);
    under('<div style="background-color: rgb(1, 2, 3)"></div>', rect(0, 0, 4000, 800));
    expect(coversPage(box, null)).toBe(false);
  });

  it('is never the Bible’s own controls', () => {
    const own = under('<button></button>', rect(860, 120, 905, 160));
    expect(coversPage(box, own)).toBe(false);
  });
});
