import { edgeScrollSpeed, resolveMoverPlace, sameMoverPlace, type MoverContainerBox } from '@/mover/place';

const box = (id: string, top: number, height: number, depth: number, cards: Array<[string, number, number]>, left = 0, width = 300): MoverContainerBox =>
  ({ id, depth, rect: { left, top, width, height }, cards: cards.map(([cardId, cardTop, cardHeight]) => ({ id: cardId, rect: { left: left + 10, top: cardTop, width: width - 20, height: cardHeight } })) });

// A point lane (depth 1) with a thought, a sub-point lane (depth 2) holding two thoughts, and another thought below.
const lane = box('lane', 0, 500, 1, [['t1', 10, 80], ['sub', 100, 220], ['t2', 330, 80]]);
const sub = box('sub-lane', 100, 220, 2, [['a', 140, 60], ['b', 210, 60]]);
const other = box('other', 0, 500, 1, [], 400);
const at = (x: number, y: number, current = null as ReturnType<typeof resolveMoverPlace>, gap = null as MoverContainerBox['rect'] | null) =>
  resolveMoverPlace({ pointer: { x, y }, containers: [lane, sub, other], current, gap });

describe('the place under the hand', () => {
  it('takes the deepest container under the hand', () => {
    expect(at(150, 150)?.container).toBe('sub-lane');
    expect(at(150, 50)?.container).toBe('lane');
    expect(at(550, 50)?.container).toBe('other');
  });

  it('reads the nearest card, and its half says before or after', () => {
    expect(at(150, 145)).toEqual({ container: 'sub-lane', previous: null, next: 'a' });
    expect(at(150, 190)).toEqual({ container: 'sub-lane', previous: 'a', next: 'b' });
    expect(at(150, 205)).toEqual({ container: 'sub-lane', previous: 'a', next: 'b' });
    expect(at(150, 265)).toEqual({ container: 'sub-lane', previous: 'b', next: null });
  });

  it('gives the gaps between cards and the room past the last one to the nearest card', () => {
    expect(at(150, 95)).toEqual({ container: 'lane', previous: 't1', next: 'sub' });
    expect(at(150, 470)).toEqual({ container: 'lane', previous: 't2', next: null });
    expect(at(150, 3)).toEqual({ container: 'lane', previous: null, next: 't1' });
  });

  it('names both edges of a container that has no cards', () => {
    expect(at(550, 300)).toEqual({ container: 'other', previous: null, next: null });
  });

  it('keeps the place while the hand rests on its open gap, whatever card is nearest there', () => {
    const current = { container: 'sub-lane', previous: 'a', next: 'b' };
    expect(at(150, 145, current, { left: 110, top: 130, width: 280, height: 90 })).toBe(current);
    expect(at(150, 265, current, { left: 110, top: 130, width: 280, height: 90 })).toEqual({ container: 'sub-lane', previous: 'b', next: null });
  });

  it('keeps the place when the hand is over no container at all', () => {
    const current = { container: 'lane', previous: 't1', next: 'sub' };
    expect(at(350, 900, current)).toBe(current);
    expect(at(350, 900)).toBeNull();
  });

  it('compares places by container and neighbours', () => {
    expect(sameMoverPlace({ container: 'x', previous: null, next: 'a' }, { container: 'x', previous: null, next: 'a' })).toBe(true);
    expect(sameMoverPlace({ container: 'x', previous: null, next: 'a' }, { container: 'x', previous: 'a', next: null })).toBe(false);
    expect(sameMoverPlace(null, null)).toBe(true);
    expect(sameMoverPlace(null, { container: 'x', previous: null, next: null })).toBe(false);
  });
});

describe('the place under the hand in a grid', () => {
  // Two rows of two cards: a b / c d, 140×90 each, 20 apart; the container reaches 100 below the last row.
  const card = (id: string, left: number, top: number) => ({ id, rect: { left, top, width: 140, height: 90 } });
  const pool = (cards: MoverContainerBox['cards'], grid = true): MoverContainerBox =>
    ({ id: 'pool', depth: 0, grid, rect: { left: 0, top: 0, width: 300, height: 320 }, cards });
  const rows = [card('a', 0, 0), card('b', 160, 0), card('c', 0, 110), card('d', 160, 110)];
  const inGrid = (x: number, y: number, cards = rows, grid = true) =>
    resolveMoverPlace({ pointer: { x, y }, containers: [pool(cards, grid)], current: null, gap: null });

  it('says before or after by the left or right half of the card in the hand\'s row', () => {
    expect(inGrid(20, 20)).toEqual({ container: 'pool', previous: null, next: 'a' });
    expect(inGrid(120, 20)).toEqual({ container: 'pool', previous: 'a', next: 'b' });
    expect(inGrid(280, 140)).toEqual({ container: 'pool', previous: 'd', next: null });
    // Between the rows, nearer the lower one: its card decides.
    expect(inGrid(20, 105)).toEqual({ container: 'pool', previous: 'b', next: 'c' });
  });

  it('puts a thing released below the last row at the end, whatever card is nearest', () => {
    expect(inGrid(20, 290)).toEqual({ container: 'pool', previous: 'd', next: null });
    // Read as a list, the same hand would stand before «c».
    expect(inGrid(20, 290, rows, false)).toEqual({ container: 'pool', previous: 'c', next: 'd' });
  });

  it('reads a grid that fits one card per row as a list: the upper or lower half decides', () => {
    const column = [card('a', 0, 0), card('c', 0, 110)];
    expect(inGrid(120, 20, column)).toEqual({ container: 'pool', previous: null, next: 'a' });
    expect(inGrid(20, 290, column)).toEqual({ container: 'pool', previous: 'c', next: null });
  });
});

describe('a container with a right band', () => {
  const outer = box('outer', 0, 400, 0, [['point', 100, 220]], 20);
  const inner = { ...box('inner', 100, 220, 1, [['subpoint', 115, 60]], 20), leftOffset: 56 };
  const gap = { left: 20, top: 110, width: 300, height: 60 };
  const place = (x: number, current: ReturnType<typeof resolveMoverPlace>, maxBandOffset?: number) =>
    resolveMoverPlace({ pointer: { x: x + 20, y: 130 }, containers: [outer, inner], current, gap, maxBandOffset });
  const wide = { container: 'outer', previous: null, next: 'point' };
  const narrow = { container: 'inner', previous: null, next: 'subpoint' };
  const openNarrow = { container: 'inner', previous: 'subpoint', next: null };

  it('uses the configured boundary without a lift limit and crosses in both directions through an open gap', () => {
    expect(place(55, null)).toEqual(wide);
    expect(place(56, wide)).toEqual(narrow);
    expect(place(56, openNarrow)).toBe(openNarrow);
    expect(place(55, openNarrow)).toEqual(wide);
    expect(resolveMoverPlace({ pointer: { x: 19, y: 500 }, containers: [inner], current: narrow, gap })).toBeNull();
  });

  it.each([[42, 45, 40], [10, 12, 8], [0, 0, -1]])(
    'uses effective offset %s for aiming and keeping the open gap', (limit, inside, outside) => {
      expect(place(inside, wide, limit)).toEqual(narrow);
      expect(place(inside, openNarrow, limit)).toBe(openNarrow);
      expect(place(outside, openNarrow, limit)?.container).not.toBe('inner');
    },
  );
});

describe('rolling at the edge', () => {
  it('stands still in the middle and rolls faster the nearer the hand is to an edge, up to a limit', () => {
    expect(edgeScrollSpeed(400, 0, 800)).toBe(0);
    expect(edgeScrollSpeed(60, 0, 800)).toBe(-4);
    expect(edgeScrollSpeed(-500, 0, 800)).toBe(-16);
    expect(edgeScrollSpeed(760, 0, 800)).toBe(8);
    expect(edgeScrollSpeed(2000, 0, 800)).toBe(16);
  });

  it('starts below a bar that stays at the top', () => {
    expect(edgeScrollSpeed(100, 64, 800)).toBeLessThan(0);
    expect(edgeScrollSpeed(100, 0, 800)).toBe(0);
  });
});
