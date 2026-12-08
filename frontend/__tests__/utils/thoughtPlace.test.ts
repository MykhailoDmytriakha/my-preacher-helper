import { placeThought, sameThoughtPlace, thoughtLaneEntries, thoughtPlaceOf, type PlacedThought, type ThoughtBoard, type ThoughtPlace } from '@/utils/thoughtPlace';

import type { SermonOutline } from '@/models/models';

/**
 * intro:  p0
 * main:   p1 (no sub-points) · p2 (sub-points s1 at 1000, s2 at 2000) · p3 (no sub-points)
 */
const outline: SermonOutline = {
  introduction: [{ id: 'p0', text: 'Opening' }],
  main: [
    { id: 'p1', text: 'First' },
    { id: 'p2', text: 'Second', subPoints: [{ id: 's1', text: 'One', position: 1000 }, { id: 's2', text: 'Two', position: 2000 }] },
    { id: 'p3', text: 'Third' },
  ],
  conclusion: [],
};

type Card = PlacedThought & { words?: string };
const card = (id: string, pointId: string | null = null, subPointId: string | null = null, position?: number): Card =>
  ({ id, outlinePointId: pointId, subPointId, ...(position !== undefined && { position }) });
const board = (main: Card[], rest: Partial<ThoughtBoard<Card>> = {}): ThoughtBoard<Card> =>
  ({ introduction: [], main, conclusion: [], ambiguous: [], ...rest });
const ids = (list: Array<{ id: string }>) => list.map(item => item.id);
const inSub = (previous: string | null, next: string | null, subPointId = 's1'): ThoughtPlace =>
  ({ section: 'main', pointId: 'p2', subPointId, previous, next });
const ownOfP2 = (previous: string | null, next: string | null): ThoughtPlace =>
  ({ section: 'main', pointId: 'p2', subPointId: null, previous, next });

describe('what stands in a lane', () => {
  it('reads a sub-point in the order of the saved list, whatever the stored numbers say', () => {
    const b = board([card('A', 'p2', 's1', 3000), card('B', 'p2', 's1'), card('C', 'p2', 's1', 1000)]);
    expect(ids(thoughtLaneEntries(b, outline, inSub(null, null)))).toEqual(['A', 'B', 'C']);
  });

  it('reads a point without sub-points in list order', () => {
    const b = board([card('B', 'p1', null, 500), card('A', 'p1')]);
    expect(ids(thoughtLaneEntries(b, outline, { section: 'main', pointId: 'p1', subPointId: null }))).toEqual(['B', 'A']);
  });

  it("puts a point's own numbered thought among the headings by its number, and the ones without a number below, in list order", () => {
    const b = board([card('late', 'p2'), card('mid', 'p2', null, 1500), card('later', 'p2'), card('inside', 'p2', 's1')]);
    expect(thoughtLaneEntries(b, outline, { section: 'main', pointId: 'p2', subPointId: null }).map(entry => `${entry.kind}:${entry.id}`))
      .toEqual(['subPoint:s1', 'thought:mid', 'subPoint:s2', 'thought:late', 'thought:later']);
  });

  it('counts a thought linked to a point or a sub-point that is not there as unassigned, or as the point\'s own', () => {
    const b = board([card('gone', 'no-such-point'), card('free'), card('lostSub', 'p2', 'no-such-sub')]);
    expect(ids(thoughtLaneEntries(b, outline, { section: 'main', pointId: null, subPointId: null }))).toEqual(['gone', 'free']);
    expect(thoughtPlaceOf(b, outline, 'lostSub')).toEqual({ section: 'main', pointId: 'p2', subPointId: null, previous: 's2', next: null });
  });

  it('names the place a thought stands in by its lane and its two neighbours', () => {
    const b = board([card('A', 'p2', 's1'), card('X', 'p2', 's1'), card('B', 'p2', 's1')]);
    expect(thoughtPlaceOf(b, outline, 'X')).toEqual(inSub('A', 'B'));
    expect(thoughtPlaceOf(b, outline, 'A')).toEqual(inSub(null, 'X'));
    expect(thoughtPlaceOf(b, outline, 'nobody')).toBeUndefined();
    expect(sameThoughtPlace(inSub('A', 'B'), inSub('A', 'B'))).toBe(true);
    expect(sameThoughtPlace(inSub('A', 'B'), inSub('A', 'B', 's2'))).toBe(false);
  });
});

describe('putting a thought at a place', () => {
  it('changes nothing and stores nothing when the place is where the thought already stands', () => {
    const b = board([card('A', 'p2', 's1'), card('X', 'p2', 's1'), card('B', 'p2', 's1')]);
    expect(placeThought(b, outline, 'X', inSub('A', 'B'))).toBeUndefined();
    const only = board([card('X', 'p1')]);
    expect(placeThought(only, outline, 'X', { section: 'main', pointId: 'p1', subPointId: null, previous: null, next: null })).toBeUndefined();
  });

  it('stands between the two named thoughts of a sub-point, wherever it came from, and stays there when the section changes around it', () => {
    // Nothing has a stored number. X comes from a point FURTHER DOWN the section; O stands first and belongs to another point.
    const b = board([card('O', 'p1'), card('A', 'p2', 's1'), card('B', 'p2', 's1'), card('X', 'p3')]);
    const placed = placeThought(b, outline, 'X', inSub('A', 'B'))!;
    expect(ids(placed.board.main)).toEqual(['O', 'A', 'X', 'B']);
    expect(placed.thought).toEqual({ id: 'X', outlinePointId: 'p2', subPointId: 's1' });
    expect(ids(thoughtLaneEntries(placed.board, outline, inSub(null, null)))).toEqual(['A', 'X', 'B']);
    // An unrelated thought that stood earlier in the section leaves it: the lane reads the same.
    const later = { ...placed.board, main: placed.board.main.filter(item => item.id !== 'O') };
    expect(ids(thoughtLaneEntries(later, outline, inSub(null, null)))).toEqual(['A', 'X', 'B']);
  });

  it.each([
    ['both neighbours numbered', [card('A', 'p2', 's1', 1000), card('B', 'p2', 's1', 2000)], 1500],
    ['only the one above numbered', [card('A', 'p2', 's1', 1000), card('B', 'p2', 's1')], 2000],
    ['only the one below numbered', [card('A', 'p2', 's1'), card('B', 'p2', 's1', 2000)], 1000],
    ['the nearest numbered one below stands further down the lane', [card('A', 'p2', 's1', 1000), card('B', 'p2', 's1'), card('C', 'p2', 's1', 1500)], 1250],
    ['neither numbered', [card('A', 'p2', 's1'), card('B', 'p2', 's1')], undefined],
    ['the stored numbers contradict the list', [card('A', 'p2', 's1', 2000), card('B', 'p2', 's1', 1000)], undefined],
  ] as Array<[string, Card[], number | undefined]>)('keeps the stored numbers growing along the lane: %s', (_name, lane, expected) => {
    const placed = placeThought(board([...lane, card('X', 'p1', null, 777)]), outline, 'X', inSub('A', 'B'))!;
    expect(placed.thought.position).toBe(expected);
    expect('position' in placed.thought).toBe(expected !== undefined);
    expect(ids(thoughtLaneEntries(placed.board, outline, inSub(null, null))).slice(0, 3)).toEqual(['A', 'X', 'B']);
  });

  it("puts a point's own thought between two headings by a number between theirs", () => {
    const b = board([card('inside', 'p2', 's1'), card('X', 'p1')]);
    const placed = placeThought(b, outline, 'X', ownOfP2('s1', 's2'))!;
    expect(placed.thought).toEqual({ id: 'X', outlinePointId: 'p2', subPointId: null, position: 1500 });
    // No thought of the lane to stand beside in the list: it goes after the last thought of its point.
    expect(ids(placed.board.main)).toEqual(['inside', 'X']);
    expect(thoughtPlaceOf(placed.board, outline, 'X')).toEqual(ownOfP2('s1', 's2'));
  });

  it.each([
    ['above the first heading', ownOfP2(null, 's1'), 0],
    ['below the last heading', ownOfP2('s2', null), 3000],
    ['between the last heading and a thought without a number', ownOfP2('s2', 'D'), 3000],
  ] as Array<[string, ThoughtPlace, number]>)("places a point's own thought %s", (_name, place, expected) => {
    const b = board([card('X', 'p1'), ...(place.next === 'D' ? [card('D', 'p2')] : [])]);
    const placed = placeThought(b, outline, 'X', place)!;
    expect(placed.thought.position).toBe(expected);
    expect(thoughtPlaceOf(placed.board, outline, 'X')).toEqual(place);
  });

  it("gives no number to a point's own thought put right after one that has none: a number would lift it above its neighbour", () => {
    const b = board([card('D1', 'p2'), card('D2', 'p2'), card('X', 'p2', null, 1500)]);
    expect(thoughtPlaceOf(b, outline, 'X')).toEqual(ownOfP2('s1', 's2'));
    const placed = placeThought(b, outline, 'X', ownOfP2('D1', 'D2'))!;
    expect(placed.thought).toEqual({ id: 'X', outlinePointId: 'p2', subPointId: null });
    expect(ids(placed.board.main)).toEqual(['D1', 'X', 'D2']);
    expect(thoughtPlaceOf(placed.board, outline, 'X')).toEqual(ownOfP2('D1', 'D2'));
  });

  it('carries a thought to another section: out of the old list, into the new one, the other thoughts untouched', () => {
    const start = board([card('M1', 'p1', null, 10), card('X', 'p1'), card('M2', 'p1')], { introduction: [card('I1', 'p0'), card('I2', 'p0')] });
    const placed = placeThought(start, outline, 'X', { section: 'introduction', pointId: 'p0', subPointId: null, previous: 'I1', next: 'I2' })!;
    expect(ids(placed.board.introduction)).toEqual(['I1', 'X', 'I2']);
    expect(placed.board.main).toEqual([card('M1', 'p1', null, 10), card('M2', 'p1')]);
    expect(placed.board.conclusion).toBe(start.conclusion);
    expect(start.main).toHaveLength(3);
  });

  it('takes a thought out of its point: into the unassigned lane of a section, and into the ambiguous section', () => {
    const start = board([card('free'), card('X', 'p2', 's1', 1500)], { ambiguous: [card('Q')] });
    const unassigned = placeThought(start, outline, 'X', { section: 'main', pointId: null, subPointId: null, previous: 'free', next: null })!;
    expect(unassigned.thought).toEqual({ id: 'X', outlinePointId: null, subPointId: null });
    expect(ids(unassigned.board.main)).toEqual(['free', 'X']);
    const ambiguous = placeThought(start, outline, 'X', { section: 'ambiguous', pointId: null, subPointId: null, previous: null, next: 'Q' })!;
    expect(ids(ambiguous.board.ambiguous)).toEqual(['X', 'Q']);
    expect(ids(ambiguous.board.main)).toEqual(['free']);
  });

  it('goes into an empty lane: after the last thought of the same point, else to the end of the list', () => {
    const start = board([card('T', 'p2', 's1'), card('other', 'p3'), card('X', 'p1')]);
    expect(ids(placeThought(start, outline, 'X', inSub(null, null, 's2'))!.board.main)).toEqual(['T', 'X', 'other']);
    const empty = board([card('other', 'p3'), card('X', 'p1')]);
    expect(ids(placeThought(empty, outline, 'X', inSub(null, null, 's2'))!.board.main)).toEqual(['other', 'X']);
  });

  it('keeps every field of the card it was not asked about', () => {
    const start = board([{ ...card('X', 'p1'), words: 'kept' }, card('A', 'p3')]);
    const placed = placeThought(start, outline, 'X', { section: 'main', pointId: 'p3', subPointId: null, previous: 'A', next: null })!;
    expect(placed.thought.words).toBe('kept');
  });

  it.each([
    ['a named neighbour is no longer in the lane', inSub('A', 'gone')],
    ['the two named neighbours no longer stand together', inSub('A', 'C')],
    ['the point is not in that section', { section: 'introduction', pointId: 'p2', subPointId: null, previous: null, next: null } as ThoughtPlace],
    ['the sub-point is not in that point', inSub(null, null, 'no-such-sub')],
  ])('answers nothing when the place can no longer be found: %s', (_name, place) => {
    const start = board([card('A', 'p2', 's1'), card('B', 'p2', 's1'), card('C', 'p2', 's1'), card('X', 'p1')]);
    expect(placeThought(start, outline, 'X', place)).toBeUndefined();
    expect(placeThought(start, outline, 'nobody', inSub('A', 'B'))).toBeUndefined();
  });
});
