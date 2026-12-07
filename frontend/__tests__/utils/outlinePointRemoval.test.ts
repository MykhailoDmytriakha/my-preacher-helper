import { captureOutlinePointRemoval, restoreOutlinePoint } from '@/utils/outlinePointRemoval';
import { patchSermonThought, replaceSermonOutline } from '@/utils/sermonThoughtEdits';
import { scratchPlaceOf } from '@/utils/scratchPlacement';
import { preservesSermonLinks } from '@/data-engine/sermonIntegrity';

import type { DocumentData } from '@/data-engine/types';
import type { Sermon, SermonOutline } from '@/models/models';

// «Отменить» after a point was removed on the structure page (BUG-20261205-outline-undo-returns-point-without-thoughts
// describes the old window's undo, which returned the point as an empty heading).
const grace = { id: 'grace', text: 'Grace', note: 'Tell about the neighbour', subPoints: [
  { id: 'given', text: 'Given', position: 0 }, { id: 'received', text: 'Received', position: 1 }] };
const outline: SermonOutline = {
  introduction: [{ id: 'welcome', text: 'Welcome' }],
  main: [{ id: 'law', text: 'Law' }, grace, { id: 'faith', text: 'Faith' }],
  conclusion: [],
};
const thought = (id: string, outlinePointId: string | null, subPointId: string | null = null, extra: object = {}) =>
  ({ id, text: `Words of ${id}`, tags: [], date: '2026-12-07', ...(outlinePointId && { outlinePointId }), ...(subPointId && { subPointId }), ...extra });
const sermon = {
  id: 'sermon', userId: 'owner', title: 'Sermon', verse: 'Ephesians 2:8', date: '2026-12-07', outline,
  thoughts: [thought('l1', 'law'), thought('g1', 'grace', 'given'), thought('g2', 'grace'), thought('g3', 'grace', 'received', { isLocked: true }), thought('f1', 'faith'), thought('loose', null)],
  structure: { introduction: [], main: ['l1', 'g2', 'g1', 'g3', 'f1', 'loose'], conclusion: [], ambiguous: [] },
  scratch: [
    { id: 's-point', text: 'A sketch on the point', createdAt: '2026-12-01T00:00:00.000Z', section: 'main', outlinePointId: 'grace' },
    { id: 's-sub', text: 'A sketch on a sub-point', createdAt: '2026-12-02T00:00:00.000Z', section: 'main', outlinePointId: 'grace', subPointId: 'given' },
    { id: 's-other', text: 'A sketch on another point', createdAt: '2026-12-03T00:00:00.000Z', section: 'main', outlinePointId: 'faith' },
  ],
} as unknown as Sermon;
const without = (current: Sermon) => replaceSermonOutline(current, { ...current.outline!, main: current.outline!.main.filter(point => point.id !== 'grace') });
const linksOf = (current: Sermon) => current.thoughts.map(item => [item.id, item.outlinePointId ?? null, item.subPointId ?? null]);
const sketchPlaces = (current: Sermon) => (current.scratch ?? []).filter(note => note.id.startsWith('s-')).map(note => [note.id, scratchPlaceOf(note, current.outline)]);

describe('a removed point put back', () => {
  const removed = captureOutlinePointRemoval(sermon, 'grace')!;

  it('remembers where the point stood and what it held, thoughts in the order of the section list', () => {
    expect(removed.gap).toEqual({ section: 'main', previous: 'law', next: 'faith' });
    expect(removed.point).toBe(grace);
    expect(removed.thoughts).toEqual([{ id: 'g2', subPointId: null, leftIn: 'main' }, { id: 'g1', subPointId: 'given', leftIn: 'main' }, { id: 'g3', subPointId: 'received', leftIn: 'main' }]);
    const loose = { section: 'main', pointId: null, subPointId: null };
    expect(removed.sketches).toEqual([{ id: 's-point', createdAt: '2026-12-01T00:00:00.000Z', subPointId: null, leftAt: loose }, { id: 's-sub', createdAt: '2026-12-02T00:00:00.000Z', subPointId: 'given', leftAt: loose }]);
    // The point's reminder becomes a sketch at removal; which one, with which words and where, is remembered too.
    expect(removed.reminders).toEqual([{ nodeId: 'grace', sketchId: expect.stringContaining('from-outline:point:grace:'), text: 'Tell about the neighbour', leftAt: loose }]);
    expect(captureOutlinePointRemoval(sermon, 'gone')).toBeUndefined();
  });

  it('returns the sermon to what it was: the point in its gap, its thoughts, sub-points, sketches and reminder', () => {
    const deleted = without(sermon);
    // What the removal leaves: no point on the thoughts, the sketches and the reminder loose in the section.
    expect(linksOf(deleted).filter(([id]) => String(id).startsWith('g'))).toEqual([['g1', null, null], ['g2', null, null], ['g3', null, null]]);
    expect(deleted.scratch!.length).toBe(4);

    const back = restoreOutlinePoint(deleted, removed)!;

    expect(back.outline).toEqual(outline);
    expect(linksOf(back)).toEqual(linksOf(sermon));
    expect(back.structure).toEqual(sermon.structure);
    expect(back.thoughtsBySection).toEqual(back.structure);
    expect(sketchPlaces(back)).toEqual(sketchPlaces(sermon));
    expect(back.scratch).toHaveLength(3);
    expect(back.thoughts.find(item => item.id === 'g3')).toMatchObject({ isLocked: true });
    expect(preservesSermonLinks(sermon as unknown as DocumentData, back as unknown as DocumentData)).toBe(true);
  });

  it('leaves alone what the person changed since: a thought given another point, moved to another section or deleted, a sketch filed elsewhere', () => {
    let changed = without(sermon);
    changed = patchSermonThought(changed, 'g1', { outlinePointId: 'faith' });
    changed = { ...changed, thoughts: changed.thoughts.filter(item => item.id !== 'g2'),
      structure: { ...changed.structure!, main: changed.structure!.main.filter(id => id !== 'g2' && id !== 'g3'), conclusion: ['g3'] },
      scratch: changed.scratch!.map(note => note.id === 's-sub' ? { ...note, outlinePointId: 'law' } : note) } as Sermon;

    const back = restoreOutlinePoint(changed, removed)!;

    expect(back.outline!.main.map(point => point.id)).toEqual(['law', 'grace', 'faith']);
    expect(linksOf(back)).toEqual([['l1', 'law', null], ['g1', 'faith', null], ['g3', null, null], ['f1', 'faith', null], ['loose', null, null]]);
    expect(sketchPlaces(back)).toEqual([
      ['s-point', { section: 'main', pointId: 'grace', subPointId: null }],
      ['s-sub', { section: 'main', pointId: 'law', subPointId: null }],
      ['s-other', { section: 'main', pointId: 'faith', subPointId: null }],
    ]);
  });

  it('stands beside the neighbour that is left when the other is gone, and at the end when both are', () => {
    const order = (current: Sermon) => restoreOutlinePoint(current, removed)!.outline!.main.map(point => point.id);
    const deleted = without(sermon);
    const noLaw = replaceSermonOutline(deleted, { ...deleted.outline!, main: deleted.outline!.main.filter(point => point.id !== 'law') });
    const noFaith = replaceSermonOutline(deleted, { ...deleted.outline!, main: deleted.outline!.main.filter(point => point.id !== 'faith') });
    const neither = replaceSermonOutline(deleted, { ...deleted.outline!, main: [{ id: 'new', text: 'New' }] });
    expect(order(noLaw)).toEqual(['grace', 'faith']);
    expect(order(noFaith)).toEqual(['law', 'grace']);
    expect(order(neither)).toEqual(['new', 'grace']);
  });

  it('does nothing when the point is already in the plan, as a point or as a sub-point', () => {
    expect(restoreOutlinePoint(sermon, removed)).toBeUndefined();
    const nested = { ...without(sermon), outline: { ...outline, main: [{ id: 'law', text: 'Law', subPoints: [{ id: 'grace', text: 'Grace', position: 0 }] }] } } as Sermon;
    expect(restoreOutlinePoint(nested, removed)).toBeUndefined();
  });

  it('does not double a sub-point the plan has taken since', () => {
    const deleted = without(sermon);
    const taken = { ...deleted, outline: { ...deleted.outline!, conclusion: [{ id: 'given', text: 'Given, now a point' }] } } as Sermon;
    const back = restoreOutlinePoint(taken, removed)!;
    expect(back.outline!.main[1].subPoints!.map(sub => sub.id)).toEqual(['received']);
    expect(back.thoughts.find(item => item.id === 'g1')).toMatchObject({ outlinePointId: 'grace' });
    expect(back.thoughts.find(item => item.id === 'g1')!.subPointId ?? null).toBeNull();
  });

  it('keeps the reminder off the point once its sketch was moved, reworded or deleted: those words are the person\'s now', () => {
    const deleted = without(sermon);
    const turned = removed.reminders[0].sketchId;
    const reminderOf = (current: Sermon) => restoreOutlinePoint(current, removed)!.outline!.main.find(point => point.id === 'grace')!.note;
    const sketchOf = (current: Sermon) => restoreOutlinePoint(current, removed)!.scratch!.find(note => note.id === turned);

    // Untouched: the reminder goes back and its sketch with it.
    expect(reminderOf(deleted)).toBe('Tell about the neighbour');
    expect(sketchOf(deleted)).toBeUndefined();

    const moved = { ...deleted, scratch: deleted.scratch!.map(note => note.id === turned ? { ...note, section: 'conclusion' } : note) } as Sermon;
    expect(reminderOf(moved)).toBeUndefined();
    expect(sketchOf(moved)).toMatchObject({ section: 'conclusion', text: 'Tell about the neighbour' });

    const reworded = { ...deleted, scratch: deleted.scratch!.map(note => note.id === turned ? { ...note, text: 'Tell about the builder' } : note) } as Sermon;
    expect(reminderOf(reworded)).toBeUndefined();
    expect(sketchOf(reworded)).toMatchObject({ text: 'Tell about the builder' });

    const thrownAway = { ...deleted, scratch: deleted.scratch!.filter(note => note.id !== turned) } as Sermon;
    expect(reminderOf(thrownAway)).toBeUndefined();
    expect(restoreOutlinePoint(thrownAway, removed)!.scratch!.map(note => note.text)).not.toContain('Tell about the neighbour');
  });

  it('puts two points removed side by side back in their order, whichever is undone first', () => {
    const lawGone = captureOutlinePointRemoval(sermon, 'law')!;
    const first = without(sermon);
    const graceGone = removed;
    const both = replaceSermonOutline(replaceSermonOutline(sermon, { ...outline, main: outline.main.filter(point => point.id !== 'law') }),
      { ...outline, main: [outline.main[2]] });
    const order = (current: Sermon) => current.outline!.main.map(point => point.id);
    expect(order(restoreOutlinePoint(restoreOutlinePoint(both, lawGone)!, graceGone)!)).toEqual(['law', 'grace', 'faith']);
    expect(order(restoreOutlinePoint(restoreOutlinePoint(both, graceGone)!, lawGone)!)).toEqual(['law', 'grace', 'faith']);
    expect(order(restoreOutlinePoint(first, graceGone)!)).toEqual(['law', 'grace', 'faith']);
  });

  it('takes back a thought the old lists never named, which the removal therefore left under review', () => {
    const unlisted = { ...sermon, structure: { ...sermon.structure!, main: sermon.structure!.main.filter(id => id !== 'g2') } } as Sermon;
    const taken = captureOutlinePointRemoval(unlisted, 'grace')!;
    expect(taken.thoughts.find(link => link.id === 'g2')).toEqual({ id: 'g2', subPointId: null, leftIn: 'ambiguous' });
    const back = restoreOutlinePoint(without(unlisted), taken)!;
    expect(back.thoughts.find(item => item.id === 'g2')).toMatchObject({ outlinePointId: 'grace' });
    expect(back.structure!.ambiguous ?? []).not.toContain('g2');
  });

  it('does not bring back a sub-point the removed point held twice', () => {
    const doubled = { ...sermon, outline: { ...outline, main: [outline.main[0], { ...grace, subPoints: [...grace.subPoints, { ...grace.subPoints[0] }] }, outline.main[2]] } } as Sermon;
    const taken = captureOutlinePointRemoval(doubled, 'grace')!;
    const back = restoreOutlinePoint(without(doubled), taken)!;
    expect(back.outline!.main[1].subPoints!.map(sub => sub.id)).toEqual(['given', 'received']);
  });
});
