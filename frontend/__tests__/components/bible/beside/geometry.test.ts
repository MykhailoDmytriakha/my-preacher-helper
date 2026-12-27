import { allowed, bibleWidth, draggedRatio, LAYOUTS, steppedRatio, stickerAt, willClose } from '@/components/bible/beside/geometry';

const WINDOW = 1008; // 1000 px without the divider

describe('the divider', () => {
  it('follows the pointer towards the page on either side', () => {
    expect(draggedRatio(0.4, 100, 'left', WINDOW)).toBeCloseTo(0.5);
    expect(draggedRatio(0.4, -100, 'right', WINDOW)).toBeCloseTo(0.5);
    expect(draggedRatio(0.4, 60, 'right', WINDOW)).toBe(1 / 3);
  });

  it('holds at a ready layout within 1.2 %, and no further', () => {
    for (const layout of LAYOUTS) {
      expect(draggedRatio(layout + 0.011, 0, 'left', WINDOW)).toBe(layout);
      expect(draggedRatio(layout - 0.011, 0, 'left', WINDOW)).toBe(layout);
      expect(draggedRatio(layout + 0.013, 0, 'left', WINDOW)).toBeCloseTo(layout + 0.013);
    }
  });

  it('never passes 80 %, may be pulled to nothing, and settles at 20 % or more', () => {
    expect(draggedRatio(0.5, 900, 'left', WINDOW)).toBe(0.8);
    expect(draggedRatio(0.5, -900, 'left', WINDOW)).toBe(0);
    expect(allowed(0.15)).toBe(0.2);
    expect(allowed(0.95)).toBe(0.8);
  });

  it('closes the Bible let go under 13 %', () => {
    expect(willClose(0.129)).toBe(true);
    expect(willClose(0.13)).toBe(false);
  });

  it('moves by the arrows the way they point, within its limits', () => {
    expect(steppedRatio(0.5, 'ArrowRight', 'left')).toBeCloseTo(0.52);
    expect(steppedRatio(0.5, 'ArrowRight', 'right')).toBeCloseTo(0.48);
    expect(steppedRatio(0.8, 'ArrowRight', 'left')).toBe(0.8);
    expect(steppedRatio(0.2, 'ArrowLeft', 'left')).toBe(0.2);
  });

  it('stands on a whole pixel', () => {
    expect(bibleWidth(1 / 3, 1441)).toBe(478);
  });
});

describe('the sticker', () => {
  it('is a ribbon within 84 px of the top and the bottom, a sticker between them', () => {
    expect(stickerAt(500, 83, 1000, 800).edge).toBe('top');
    expect(stickerAt(500, 84, 1000, 800).edge).toBe('side');
    expect(stickerAt(500, 716, 1000, 800).edge).toBe('side');
    expect(stickerAt(500, 717, 1000, 800).edge).toBe('bottom');
  });

  it('belongs to the half of the window it stands in', () => {
    expect(stickerAt(499, 20, 1000, 800).side).toBe('left');
    expect(stickerAt(500, 20, 1000, 800).side).toBe('right');
  });

  it('goes into the corner near it and keeps off the ends of a side', () => {
    expect(stickerAt(60, 20, 1000, 800).tx).toBe(0);
    expect(stickerAt(950, 20, 1000, 800).tx).toBe(1);
    expect(stickerAt(500, 20, 1000, 800).tx).toBe(0.5);
    expect(stickerAt(990, 790, 1000, 800).ty).toBe(0.9);
  });
});
