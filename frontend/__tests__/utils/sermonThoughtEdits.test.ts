import { movePoint, moveSubPoint, nestPointUnderPoint, outdentSubPoint } from '@/utils/outlineDnd';
import { addSermonThought, patchSermonThought, replaceSermonOutline } from '@/utils/sermonThoughtEdits';
import { preservesSermonLinks } from '@/data-engine/sermonIntegrity';
import type { Sermon, SermonOutline } from '@/models/models';
import type { DocumentData } from '@/data-engine/types';
const a = { id: 'a', text: 'Keep A', date: 'today', tags: ['main', 'custom'], outlinePointId: 'p1', subPointId: 'sub' };
const b = { id: 'b', text: 'Keep B', date: 'today', tags: ['main'], outlinePointId: 'p2' };
const p1 = { id: 'p1', text: 'Point 1', subPoints: [{ id: 'sub', text: 'Sub', position: 0 }] }, p2 = { id: 'p2', text: 'Point 2' };
const outline: SermonOutline = { introduction: [], main: [p1, p2], conclusion: [] };
const original = { id: 'sermon', title: 'Keep title', verse: 'Romans 1', userId: 'owner', date: 'today', thoughts: [a, b], outline,
  structure: { introduction: [], main: ['a', 'b'], conclusion: [], ambiguous: [] } } as Sermon;
const valid = (next: Sermon) => expect(preservesSermonLinks(original as unknown as DocumentData, next as unknown as DocumentData)).toBe(true);

it('follows a moved subpoint and parent section in the same outline replacement', () => {
  const next = replaceSermonOutline(original, { introduction: [{ ...p2, subPoints: p1.subPoints }], main: [], conclusion: [] });
  expect(next.thoughts).toEqual([{ ...a, outlinePointId: 'p2', subPointId: 'sub', tags: ['custom', 'intro'] }, { ...b, tags: ['intro'] }]);
  expect(next.structure).toMatchObject({ introduction: ['a', 'b'], main: [] }); expect(next.thoughtsBySection).toEqual(next.structure); valid(next);
});

it('clears only the removed point or subpoint and keeps every thought text', () => {
  const deletedPoint = replaceSermonOutline(original, { ...outline, main: [p2] });
  expect(deletedPoint.thoughts).toEqual([{ ...a, outlinePointId: null, subPointId: null }, b]); valid(deletedPoint);
  const deletedSub = replaceSermonOutline(original, { ...outline, main: [{ id: 'p1', text: 'Keep point' }, p2] });
  expect(deletedSub.thoughts).toEqual([{ ...a, subPointId: null }, b]); valid(deletedSub);
});

it('keeps unchanged assignments and does not silently rewrite unrelated legacy orphans', () => {
  const orphan = { ...a, id: 'orphan', outlinePointId: 'missing', subPointId: 'missing-sub' };
  const existing = { ...original, thoughts: [a, b, orphan] };
  const next = replaceSermonOutline(existing, { ...outline, main: [{ ...p1, text: 'Renamed' }, p2] });
  expect(next.thoughts).toEqual(existing.thoughts); expect(next.structure).toBe(existing.structure);
  expect(next.title).toBe(existing.title);
  const empty = replaceSermonOutline({ title: 'Old partial document' } as Sermon, outline);
  expect(empty).toEqual({ title: 'Old partial document', outline });
});

it('deduplicates an identical thought identity but refuses a different payload with that ID', () => {
  expect(addSermonThought(original, a)).toBe(original);
  expect(() => addSermonThought(original, { ...a, text: 'Other operation' })).toThrow('already uses this ID');
  expect(original.thoughts).toEqual([a, b]);
});

it('carries the thoughts of a moved point or sub-point in the order they were read, not the order they are stored', () => {
  // Written first, second, third: the section list keeps that order; the stored rows are newest first
  // (`addSermonThought`). None has a stored position, so the list is their place on the screen.
  const plan: SermonOutline = {
    introduction: [{ id: 'opening', text: 'Opening', subPoints: [{ id: 'story', text: 'Story', position: 1000 }] }],
    main: [{ id: 'body', text: 'Body' }], conclusion: [],
  };
  const under = (id: string) => ({ id, text: id, date: 'today', tags: [], outlinePointId: 'opening', subPointId: 'story' });
  const lists = { introduction: ['first', 'second', 'third'], main: ['stays'], conclusion: [], ambiguous: [] };
  const sermon = { ...original, outline: plan, structure: lists, thoughtsBySection: lists,
    thoughts: [under('third'), under('second'), under('first'), { id: 'stays', text: 'stays', date: 'today', tags: [], outlinePointId: 'body' }] } as unknown as Sermon;

  const subPointCarried = replaceSermonOutline(sermon, moveSubPoint(plan, 'story', 'body', 0));
  expect(subPointCarried.structure).toEqual({ ...lists, introduction: [], main: ['stays', 'first', 'second', 'third'] });
  expect(subPointCarried.thoughtsBySection).toEqual(subPointCarried.structure);
  // And back: the same order again.
  expect(replaceSermonOutline(subPointCarried, plan).structure).toEqual(lists);

  const pointCarried = replaceSermonOutline(sermon, movePoint(plan, 'opening', 'main', 1));
  expect(pointCarried.structure).toEqual({ ...lists, introduction: [], main: ['stays', 'first', 'second', 'third'] });
  // The rows themselves keep their stored order: only the lists say where a thought is read.
  expect(pointCarried.thoughts.map(item => item.id)).toEqual(['third', 'second', 'first', 'stays']);
});

it('keeps the carried thoughts of each point together when one change carries two points into one section', () => {
  const plan: SermonOutline = { introduction: [{ id: 'opening', text: 'Opening' }], main: [], conclusion: [{ id: 'closing', text: 'Closing' }] };
  const under = (id: string, outlinePointId: string) => ({ id, text: id, date: 'today', tags: [], outlinePointId });
  const lists = { introduction: ['o1', 'o2'], main: [], conclusion: ['c1', 'c2'], ambiguous: [] };
  const sermon = { ...original, outline: plan, structure: lists, thoughtsBySection: lists,
    thoughts: [under('c2', 'closing'), under('o2', 'opening'), under('c1', 'closing'), under('o1', 'opening')] } as unknown as Sermon;

  // Both points go to the main part, «Closing» first: each point's thoughts stay under it, in the order they were read.
  const next = replaceSermonOutline(sermon, { introduction: [], main: [plan.conclusion[0], plan.introduction[0]], conclusion: [] });
  expect(next.structure).toEqual({ introduction: [], main: ['c1', 'c2', 'o1', 'o2'], conclusion: [], ambiguous: [] });
});

it('reads the order off the screen, not off the list: sub-points group a point\'s thoughts whatever the list says', () => {
  // The list keeps the thoughts as they were dropped: b1 (under «Second»), a1 (under «First»), b2, a2. On the screen
  // «First» stands above «Second», so a person reads a1, a2, b1, b2 — and that is how they stay when the point goes.
  const plan: SermonOutline = { introduction: [], conclusion: [],
    main: [{ id: 'point', text: 'Point', subPoints: [{ id: 'first', text: 'First', position: 1000 }, { id: 'second', text: 'Second', position: 2000 }] }] };
  const under = (id: string, subPointId: string) => ({ id, text: id, date: 'today', tags: [], outlinePointId: 'point', subPointId });
  const lists = { introduction: [], main: ['b1', 'a1', 'b2', 'a2'], conclusion: [], ambiguous: [] };
  const sermon = { ...original, outline: plan, structure: lists, thoughtsBySection: lists,
    thoughts: [under('a2', 'first'), under('b2', 'second'), under('a1', 'first'), under('b1', 'second')] } as unknown as Sermon;

  expect(replaceSermonOutline(sermon, { ...plan, main: [] }).structure!.main).toEqual(['a1', 'a2', 'b1', 'b2']);
  // Carried to another section with its point: the same order.
  expect(replaceSermonOutline(sermon, { introduction: plan.main, main: [], conclusion: [] }).structure!.introduction).toEqual(['a1', 'a2', 'b1', 'b2']);
});

it('carries thoughts that no list names in the order the screen showed them: by date', () => {
  const plan: SermonOutline = { introduction: [{ id: 'opening', text: 'Opening' }], main: [], conclusion: [] };
  const on = (id: string, date: string) => ({ id, text: id, date, tags: [], outlinePointId: 'opening' });
  const sermon = { ...original, outline: plan, structure: undefined, thoughtsBySection: undefined,
    thoughts: [on('third', '2026-12-03'), on('second', '2026-12-02'), on('first', '2026-12-01')] } as unknown as Sermon;

  expect(replaceSermonOutline(sermon, { introduction: [], main: plan.introduction, conclusion: [] }).structure!.main).toEqual(['first', 'second', 'third']);
});

it('leaves the thoughts of a removed point in their section in the order they were read', () => {
  const plan: SermonOutline = { introduction: [], main: [{ id: 'kept', text: 'Kept' }, { id: 'leaving', text: 'Leaving' }], conclusion: [] };
  const under = (id: string, outlinePointId: string) => ({ id, text: id, date: 'today', tags: [], outlinePointId });
  const lists = { introduction: [], main: ['k1', 'first', 'second', 'third'], conclusion: [], ambiguous: [] };
  const sermon = { ...original, outline: plan, structure: lists, thoughtsBySection: lists,
    thoughts: [under('third', 'leaving'), under('second', 'leaving'), under('first', 'leaving'), under('k1', 'kept')] } as unknown as Sermon;

  const next = replaceSermonOutline(sermon, { ...plan, main: [plan.main[0]] });
  expect(next.structure!.main).toEqual(['k1', 'first', 'second', 'third']);
  expect(next.thoughts.filter(item => item.outlinePointId).map(item => item.id)).toEqual(['k1']);
});

it('keeps thought identity attached when a point becomes a subpoint', () => {
  const direct = { ...a, id: 'direct', subPointId: null };
  const input = { ...original, thoughts: [a, b, direct] };
  const next = replaceSermonOutline(input, nestPointUnderPoint(outline, 'p1', 'p2'));
  expect(next.thoughts).toEqual([{ ...a, outlinePointId: 'p2' }, b, { ...direct, outlinePointId: 'p2', subPointId: 'p1' }]);
});

it('follows a promoted subpoint into its new section', () => {
  const next = replaceSermonOutline(original, outdentSubPoint(outline, 'sub', 'introduction', 0));
  expect(next.thoughts).toEqual([{ ...a, outlinePointId: 'sub', subPointId: null, tags: ['custom', 'intro'] }, b]);
  expect(next.structure).toMatchObject({ introduction: ['a'], main: ['b'] }); valid(next);
});

describe('an edit keeps a thought where the person put it unless the edit names another section', () => {
  // A board drag stores the column in the structure only (no section tag); `c` sits in the introduction that way.
  const loose = { id: 'c', text: 'Placed by hand', date: 'today', tags: ['custom'] };
  const placed = { ...original, thoughts: [a, b, loose],
    structure: { introduction: ['c'], main: ['a', 'b'], conclusion: [], ambiguous: [] } } as Sermon;

  it('a text edit never moves it', () => {
    const next = patchSermonThought(placed, 'c', { text: 'Placed by hand, reworded' });
    expect(next.structure).toMatchObject({ introduction: ['c'], ambiguous: [] });
    expect(next.thoughts.find(item => item.id === 'c')?.text).toBe('Placed by hand, reworded');
  });

  it('leaving its outline point keeps it in the same column, among the unassigned', () => {
    const tagless = { ...placed, thoughts: [{ ...a, tags: ['custom'] }, b, loose] } as Sermon;
    const next = patchSermonThought(tagless, 'a', { outlinePointId: null });
    expect(next.structure?.main).toContain('a');
    expect(next.structure?.ambiguous).not.toContain('a');
  });

  it('an outline point in another section moves it there', () => {
    const withConclusion = { ...placed, outline: { ...outline, conclusion: [{ id: 'p3', text: 'End' }] } } as Sermon;
    const next = patchSermonThought(withConclusion, 'c', { outlinePointId: 'p3' });
    expect(next.structure).toMatchObject({ introduction: [], conclusion: ['c'] });
  });

  it('a section tag the edit itself sets moves it there', () => {
    const next = patchSermonThought(placed, 'c', { tags: ['custom', 'main'] });
    expect(next.structure?.introduction).not.toContain('c');
    expect(next.structure?.main).toContain('c');
  });
});
