import { editsBehind, editsOfPoint, type PlanEdit } from '@/utils/planEdits';

const edit = (id: string, rank: number, parent?: string, pointId = 'p'): PlanEdit =>
  ({ id, rank, text: id, sermonId: 's', pointId, cells: {}, createdAt: '2026-12-27T10:00:00.000Z', ...(parent && { parent }) });

describe('the rounds of edits of a point', () => {
  it('stand in the order they were said, whatever order they came in', () => {
    expect(editsOfPoint([edit('c', 3), edit('a', 1), edit('x', 1, undefined, 'other'), edit('b', 2)], 'p').map(({ id }) => id)).toEqual(['a', 'b', 'c']);
  });

  it('tell the model the road to the plan he looks at, not the one he has left', () => {
    const edits = [edit('a', 1), edit('b', 2, 'a'), edit('c', 3, 'b'), edit('d', 4, 'a')];
    expect(editsBehind(edits, 'd').map(({ id }) => id)).toEqual(['a', 'd']);
    expect(editsBehind(edits, 'c').map(({ id }) => id)).toEqual(['a', 'b', 'c']);
    expect(editsBehind(edits, undefined)).toEqual([]);
  });

  it('end where a round is missing or points at itself', () => {
    expect(editsBehind([edit('b', 2, 'gone')], 'b').map(({ id }) => id)).toEqual(['b']);
    expect(editsBehind([edit('b', 2, 'b')], 'b').map(({ id }) => id)).toEqual(['b']);
  });
});
