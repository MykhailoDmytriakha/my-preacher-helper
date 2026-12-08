import { parseThoughtLaneId, thoughtLaneId, thoughtPlaceFromMover } from '@/(pages)/(private)/sermons/[id]/structure/thoughtMover';
import { placeThought, thoughtLaneEntries, type PlacedThought, type ThoughtBoard, type ThoughtLane } from '@/utils/thoughtPlace';

import type { SermonOutline } from '@/models/models';

/**
 * main: p1 (no sub-points) · p2 (sub-points s1 at 1000, s2 at 2000)
 */
const outline: SermonOutline = {
  introduction: [],
  main: [
    { id: 'p1', text: 'First' },
    { id: 'p2', text: 'Second', subPoints: [{ id: 's1', text: 'One', position: 1000 }, { id: 's2', text: 'Two', position: 2000 }] },
  ],
  conclusion: [],
};
const card = (id: string, pointId: string | null = null, subPointId: string | null = null, position?: number): PlacedThought =>
  ({ id, outlinePointId: pointId, subPointId, ...(position !== undefined && { position }) });
const board = (main: PlacedThought[], ambiguous: PlacedThought[] = []): ThoughtBoard<PlacedThought> =>
  ({ introduction: [], main, conclusion: [], ambiguous });
const ownOfP1: ThoughtLane = { section: 'main', pointId: 'p1', subPointId: null };
const ownOfP2: ThoughtLane = { section: 'main', pointId: 'p2', subPointId: null };

describe('the name of a lane on the page', () => {
  it.each<[string, ThoughtLane]>([
    ['a section\'s unassigned thoughts', { section: 'introduction', pointId: null, subPointId: null }],
    ['a point\'s own thoughts', { section: 'main', pointId: 'p1', subPointId: null }],
    ['a sub-point\'s thoughts', { section: 'conclusion', pointId: 'p9', subPointId: 's9' }],
    ['the ambiguous section', { section: 'ambiguous', pointId: null, subPointId: null }],
    ['ids that carry the separator and escapes', { section: 'main', pointId: 'a/b%2F', subPointId: 'c/d' }],
  ])('reads back %s', (_name, lane) => {
    expect(parseThoughtLaneId(thoughtLaneId(lane))).toEqual(lane);
  });

  it('gives every lane its own name', () => {
    const names = [
      thoughtLaneId({ section: 'main', pointId: null, subPointId: null }),
      thoughtLaneId({ section: 'main', pointId: 'p2', subPointId: null }),
      thoughtLaneId({ section: 'main', pointId: 'p2', subPointId: 's1' }),
      thoughtLaneId({ section: 'introduction', pointId: 'p2', subPointId: null }),
    ];
    expect(new Set(names).size).toBe(names.length);
  });

  it.each([
    ['a container of another board', 'points'],
    ['too few parts', 'thoughts/main/p1'],
    ['an unknown section', 'thoughts/preface//'],
    ['a sub-point without its point', 'thoughts/main//s1'],
    ['a point in the ambiguous section', 'thoughts/ambiguous/p1/'],
    ['a broken escape', 'thoughts/main/%E0%A4%A/'],
  ])('names no lane for %s', (_name, id) => {
    expect(parseThoughtLaneId(id)).toBeNull();
  });
});

describe('the place the hand let go at', () => {
  it('is the lane its container names, between the two cards the hand stood between', () => {
    const b = board([card('A', 'p2', 's1'), card('B', 'p2', 's1'), card('X', 'p1')]);
    const sub = { section: 'main' as const, pointId: 'p2', subPointId: 's1' };
    expect(thoughtPlaceFromMover(b, outline, { container: thoughtLaneId(sub), previous: 'A', next: 'B' }, 'X'))
      .toEqual({ ...sub, previous: 'A', next: 'B' });
  });

  it('is read against the lane as it is at the release: a thought that arrived after the named card stands after it', () => {
    // The hand chose «after A, at the end»; a recording then appended N after A. The gap stands between A and N.
    const b = board([card('A', 'p1'), card('N', 'p1'), card('X')]);
    const place = thoughtPlaceFromMover(b, outline, { container: thoughtLaneId(ownOfP1), previous: 'A', next: null }, 'X')!;
    expect(place).toEqual({ ...ownOfP1, previous: 'A', next: 'N' });
    const placed = placeThought(b, outline, 'X', place)!;
    expect(placed.board.main.map(item => item.id)).toEqual(['A', 'X', 'N']);
    expect(placed.thought).toEqual({ id: 'X', outlinePointId: 'p1', subPointId: null });
  });

  it('lands right after the named card when the lane holds an entry the page does not draw after it', () => {
    // «gone» is linked to a point that is not in the section: the lane counts it as unassigned, the column shows it nowhere.
    const unassigned: ThoughtLane = { section: 'main', pointId: null, subPointId: null };
    const b = board([card('A'), card('hidden', 'no-such-point'), card('X', 'p1')]);
    expect(thoughtLaneEntries(b, outline, unassigned, 'X').map(entry => entry.id)).toEqual(['A', 'hidden']);
    const place = thoughtPlaceFromMover(b, outline, { container: thoughtLaneId(unassigned), previous: 'A', next: null }, 'X')!;
    expect(place).toEqual({ ...unassigned, previous: 'A', next: 'hidden' });
    expect(placeThought(b, outline, 'X', place)!.board.main.map(item => item.id)).toEqual(['A', 'X', 'hidden']);
  });

  it('anchors on the named next card when it is still there, whatever now stands before it', () => {
    const b = board([card('A', 'p1'), card('N', 'p1'), card('B', 'p1'), card('X')]);
    expect(thoughtPlaceFromMover(b, outline, { container: thoughtLaneId(ownOfP1), previous: 'A', next: 'B' }, 'X'))
      .toEqual({ ...ownOfP1, previous: 'N', next: 'B' });
  });

  it('is no place when neither named card is in the lane any more', () => {
    const b = board([card('A', 'p1'), card('X')]);
    expect(thoughtPlaceFromMover(b, outline, { container: thoughtLaneId(ownOfP1), previous: 'gone', next: 'left' }, 'X')).toBeUndefined();
    expect(thoughtPlaceFromMover(b, outline, { container: thoughtLaneId(ownOfP1), previous: 'gone', next: null }, 'X')).toBeUndefined();
  });

  it('is no place of a thought in a container that is not a lane', () => {
    expect(thoughtPlaceFromMover(board([card('X')]), outline, { container: 'points', previous: null, next: null }, 'X')).toBeUndefined();
  });

  it('is the end of the lane in a container that shows none of its cards: a collapsed point', () => {
    // p2's own lane reads: s1 · s2 · D1 · X — X is the one in the hand.
    const b = board([card('D1', 'p2'), card('X', 'p2'), card('Y', 'p1')]);
    const shell = { container: thoughtLaneId(ownOfP2), previous: null, next: null };
    expect(thoughtPlaceFromMover(b, outline, shell, 'Y')).toEqual({ ...ownOfP2, previous: 'X', next: null });
    // The carried thought is not its own neighbour: without it the last entry is D1.
    expect(thoughtPlaceFromMover(b, outline, shell, 'X')).toEqual({ ...ownOfP2, previous: 'D1', next: null });
    // Only headings: the last heading.
    expect(thoughtPlaceFromMover(board([card('Y', 'p1')]), outline, shell, 'Y')).toEqual({ ...ownOfP2, previous: 's2', next: null });
  });

  it('puts a thought dropped on a collapsed point after the point\'s last thought, and stores it there', () => {
    const b = board([card('T1', 'p1'), card('T2', 'p1'), card('X')]);
    const place = thoughtPlaceFromMover(b, outline, { container: thoughtLaneId(ownOfP1), previous: null, next: null }, 'X')!;
    const placed = placeThought(b, outline, 'X', place)!;
    expect(placed.board.main.map(item => item.id)).toEqual(['T1', 'T2', 'X']);
    expect(placed.thought).toEqual({ id: 'X', outlinePointId: 'p1', subPointId: null });
    expect(thoughtLaneEntries(placed.board, outline, ownOfP1).map(entry => entry.id)).toEqual(['T1', 'T2', 'X']);
  });

  it('is the lane\'s edge in an empty lane', () => {
    const lane = { section: 'ambiguous' as const, pointId: null, subPointId: null };
    expect(thoughtPlaceFromMover(board([card('X')]), outline, { container: thoughtLaneId(lane), previous: null, next: null }, 'X'))
      .toEqual({ ...lane, previous: null, next: null });
  });
});
