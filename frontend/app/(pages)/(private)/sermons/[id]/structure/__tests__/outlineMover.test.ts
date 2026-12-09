import {
  POINT_KIND, isSubPointKind, pointGapFromMover, pointListId, pointListSection, shownSubPointIds, subPointGapFromMover,
  subPointKind, subPointListId, subPointListParent,
} from '@/(pages)/(private)/sermons/[id]/structure/outlineMover';
import { THOUGHT_KIND, thoughtLaneId } from '@/(pages)/(private)/sermons/[id]/structure/thoughtMover';
import { SECTION_KEYS, projectOutlinePoint } from '@/utils/outlineDnd';

import type { SermonOutline } from '@/models/models';

/**
 * introduction: w
 * main:         a · b (sub-points s1 at 1000, s2 at 2000, s3 at 3000 — stored out of that order) · c
 * conclusion:   (none)
 */
const outline: SermonOutline = {
  introduction: [{ id: 'w', text: 'Welcome' }],
  main: [
    { id: 'a', text: 'A' },
    { id: 'b', text: 'B', subPoints: [{ id: 's3', text: 'Three', position: 3000 }, { id: 's1', text: 'One', position: 1000 }, { id: 's2', text: 'Two', position: 2000 }] },
    { id: 'c', text: 'C' },
  ],
  conclusion: [],
};
const points = pointListId('main');
const lane = (section: 'introduction' | 'main' | 'conclusion') => thoughtLaneId({ section, pointId: null, subPointId: null });
const at = (container: string, previous: string | null, next: string | null) => ({ container, previous, next });
/** The section's points in order after the point is put into the gap. */
const after = (pointId: string, gap: ReturnType<typeof pointGapFromMover>, section: keyof SermonOutline = 'main') =>
  projectOutlinePoint(outline, pointId, gap!)![section]!.map(point => point.id);

describe('the names of the lists on the page', () => {
  it.each(SECTION_KEYS)('reads back the list of points of the %s', section => {
    expect(pointListSection(pointListId(section))).toEqual({ section, list: true });
  });

  it('reads the one lane of thoughts of a section as the place its first point goes', () => {
    expect(pointListSection(lane('conclusion'))).toEqual({ section: 'conclusion', list: false });
  });

  it.each(['p1', 'a/b', 'with space', '100%', 'x%2Fy'])('reads back the point whose list of sub-points it is: %s', pointId => {
    expect(subPointListParent(subPointListId(pointId))).toBe(pointId);
  });

  it.each([
    ['a list of points', pointListId('main')],
    ['a lane of thoughts', lane('main')],
    ['an empty point id', 'subpoints/'],
    ['too many parts', 'subpoints/a/b'],
    ['a broken escape', 'subpoints/%E0%A4%A'],
  ])('names no point for %s', (_name, id) => {
    expect(subPointListParent(id)).toBeNull();
  });

  it('gives every list its own name: a section\'s points, a point\'s sub-points, a lane', () => {
    const names = [pointListId('main'), pointListId('conclusion'), subPointListId('main'), subPointListId('a'), lane('main')];
    expect(new Set(names).size).toBe(names.length);
  });
});

describe('the kind of thing a plan node is to the hand', () => {
  it('is one word even for a point id with spaces: a list names the kinds it takes separated by spaces', () => {
    expect(subPointKind('a point id with spaces')).not.toMatch(/\s/);
    expect(subPointKind('tab\tand\nline')).not.toMatch(/\s/);
  });

  it('tells a sub-point apart from a point and a thought, and the sub-points of one point from another\'s', () => {
    expect(isSubPointKind(subPointKind('b'))).toBe(true);
    expect(isSubPointKind(POINT_KIND)).toBe(false);
    expect(isSubPointKind(THOUGHT_KIND)).toBe(false);
    expect(subPointKind('b')).not.toBe(POINT_KIND);
    expect(subPointKind('a')).not.toBe(subPointKind('b'));
  });
});

describe('the gap a point was let go at', () => {
  it('moves a point up one place in its section', () => {
    const gap = pointGapFromMover(outline, at(points, 'a', 'b'), 'c');
    expect(gap).toEqual({ section: 'main', previous: 'a', next: 'b' });
    expect(after('c', gap)).toEqual(['a', 'c', 'b']);
  });

  it('moves a point down one place in its section', () => {
    const gap = pointGapFromMover(outline, at(points, 'b', 'c'), 'a');
    expect(gap).toEqual({ section: 'main', previous: 'b', next: 'c' });
    expect(after('a', gap)).toEqual(['b', 'a', 'c']);
  });

  it('puts a point first in its section', () => {
    const gap = pointGapFromMover(outline, at(points, null, 'a'), 'c');
    expect(gap).toEqual({ section: 'main', previous: null, next: 'a' });
    expect(after('c', gap)).toEqual(['c', 'a', 'b']);
  });

  it('puts a point last in its section', () => {
    const gap = pointGapFromMover(outline, at(points, 'c', null), 'a');
    expect(gap).toEqual({ section: 'main', previous: 'c', next: null });
    expect(after('a', gap)).toEqual(['b', 'c', 'a']);
  });

  it('puts a point of another section between two points', () => {
    const gap = pointGapFromMover(outline, at(points, 'a', 'b'), 'w');
    expect(gap).toEqual({ section: 'main', previous: 'a', next: 'b' });
    expect(after('w', gap)).toEqual(['a', 'w', 'b', 'c']);
    expect(after('w', gap, 'introduction')).toEqual([]);
  });

  it('puts a point of another section at the start of the section', () => {
    expect(pointGapFromMover(outline, at(points, null, 'a'), 'w')).toEqual({ section: 'main', previous: null, next: 'a' });
  });

  it('puts a point of another section at the end of the section', () => {
    expect(pointGapFromMover(outline, at(points, 'c', null), 'w')).toEqual({ section: 'main', previous: 'c', next: null });
  });

  it('makes a point the first of a section without points, whatever thoughts the hand stood between', () => {
    expect(pointGapFromMover(outline, at(lane('conclusion'), 'thought-1', 'thought-2'), 'a')).toEqual({ section: 'conclusion', previous: null, next: null });
    expect(pointGapFromMover(outline, at(lane('conclusion'), null, null), 'a')).toEqual({ section: 'conclusion', previous: null, next: null });
  });

  it('puts the point after the last one when the section the hand saw empty got points meanwhile', () => {
    const grown: SermonOutline = { ...outline, conclusion: [{ id: 'x', text: 'X' }, { id: 'y', text: 'Y' }] };
    expect(pointGapFromMover(grown, at(lane('conclusion'), 'thought-1', null), 'a')).toEqual({ section: 'conclusion', previous: 'y', next: null });
  });

  it('reads the gap against the plan as it is now, and never next to the point itself', () => {
    // The point named before the gap left the plan meanwhile: the gap stands before the named next one.
    expect(pointGapFromMover(outline, at(points, 'gone', 'c'), 'b')).toEqual({ section: 'main', previous: 'a', next: 'c' });
    // The named next one left: right after the named previous one.
    expect(pointGapFromMover(outline, at(points, 'a', 'gone'), 'w')).toEqual({ section: 'main', previous: 'a', next: 'b' });
  });

  it('is no gap when neither named neighbour is among the section\'s points any more', () => {
    expect(pointGapFromMover(outline, at(points, 'gone', 'left'), 'w')).toBeUndefined();
    expect(pointGapFromMover(outline, at(points, 'gone', null), 'w')).toBeUndefined();
  });

  it.each([
    ['a point\'s own lane of thoughts', thoughtLaneId({ section: 'main', pointId: 'a', subPointId: null })],
    ['a sub-point\'s lane of thoughts', thoughtLaneId({ section: 'main', pointId: 'b', subPointId: 's1' })],
    ['the lane of the ambiguous thoughts', thoughtLaneId({ section: 'ambiguous', pointId: null, subPointId: null })],
    ['a point\'s list of sub-points', subPointListId('b')],
    ['a list of an unknown section', 'points/preface'],
    ['a container of another board', 'elsewhere'],
  ])('is no gap in a container that takes no points: %s', (_name, container) => {
    expect(pointListSection(container)).toBeNull();
    expect(pointGapFromMover(outline, at(container, null, null), 'w')).toBeUndefined();
  });
});

describe('the gap a sub-point was let go at', () => {
  const list = subPointListId('b');

  it('reads a point\'s sub-points in the order its list shows them: by their position, not as they are stored', () => {
    expect(shownSubPointIds(outline, 'b')).toEqual(['s1', 's2', 's3']);
    expect(shownSubPointIds(outline, 'gone')).toBeUndefined();
  });

  it('moves a sub-point among the sub-points of its point', () => {
    expect(subPointGapFromMover(outline, at(list, 's2', 's3'), 's1')).toEqual({ parentId: 'b', previous: 's2', next: 's3' });
  });

  it('puts a sub-point first under its point', () => {
    expect(subPointGapFromMover(outline, at(list, null, 's1'), 's3')).toEqual({ parentId: 'b', previous: null, next: 's1' });
  });

  it('puts a sub-point last under its point', () => {
    expect(subPointGapFromMover(outline, at(list, 's3', null), 's1')).toEqual({ parentId: 'b', previous: 's3', next: null });
  });

  it('reads the gap by the order shown, not by the order stored', () => {
    // Shown without s2: s1 · s3. «After s1» is before s3; in the stored order (s3 · s1) it would be the end.
    expect(subPointGapFromMover(outline, at(list, 's1', null), 's2')).toEqual({ parentId: 'b', previous: 's1', next: 's3' });
  });

  it('names the gap in the order the list shows, also when the stored list is in another order', () => {
    // Stored s3 · s1 · s2, shown s1 · s2 · s3; the writer refuses such a list (placeOutlineSubpoint): BUG-20261207-plan-commands-on-damaged-plan-shapes.
    expect(subPointGapFromMover(outline, at(list, 's2', 's3'), 's1')).toEqual({ parentId: 'b', previous: 's2', next: 's3' });
    expect(subPointGapFromMover(outline, at(list, null, 's1'), 's3')).toEqual({ parentId: 'b', previous: null, next: 's1' });
  });

  it('is no gap in the list of another point: a sub-point carried by hand stays under its own point', () => {
    expect(subPointGapFromMover(outline, at(subPointListId('a'), null, null), 's1')).toBeUndefined();
    expect(subPointGapFromMover(outline, at(subPointListId('c'), null, null), 's1')).toBeUndefined();
  });

  it('is no gap when the point of the list is gone', () => {
    expect(subPointGapFromMover(outline, at(subPointListId('gone'), null, null), 's1')).toBeUndefined();
    const withoutB: SermonOutline = { ...outline, main: [outline.main[0], outline.main[2]] };
    expect(subPointGapFromMover(withoutB, at(list, 's2', 's3'), 's1')).toBeUndefined();
  });

  it('is no gap when neither named neighbour stands under the point any more', () => {
    expect(subPointGapFromMover(outline, at(list, 'gone', 'left'), 's1')).toBeUndefined();
  });

  it.each([
    ['a list of points', pointListId('main')],
    ['a lane of thoughts', thoughtLaneId({ section: 'main', pointId: 'b', subPointId: 's1' })],
    ['a container of another board', 'elsewhere'],
  ])('is no gap in a container that is not a list of sub-points: %s', (_name, container) => {
    expect(subPointGapFromMover(outline, at(container, null, null), 's1')).toBeUndefined();
  });
});
