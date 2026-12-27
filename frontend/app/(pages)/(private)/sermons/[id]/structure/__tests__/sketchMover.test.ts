import { materializedNoteId, outlineNoteSketchId, placeScratchNotesWithReminders, resolveOutlineSketchMove } from '@/utils/scratchPlacement';

import { carriedSketchId, sketchGapFromMover, sketchItemId, sketchListId } from '../sketchMover';

import type { ScratchNote, SermonOutline } from '@/models/models';

const point = { kind: 'point', id: 'point/one' } as const;
const sub = { kind: 'subpoint', id: 'sub/%' } as const;
const outline: SermonOutline = {
  introduction: [{ id: point.id, text: 'Opening', note: 'First reminder' }],
  main: [{ id: 'middle', text: 'Middle', subPoints: [{ id: sub.id, text: 'Sub-point', position: 1 }] }],
  conclusion: [],
};
const reminder = outlineNoteSketchId(point);
const note = (id: string, outlinePointId: string, subPointId?: string): ScratchNote =>
  ({ id, outlinePointId, subPointId, createdAt: '2026-12-08', text: id });
const notes = [note('home', point.id), note('first', 'middle', sub.id), note('second', 'middle', sub.id)];
const at = (target: typeof point | typeof sub, previous: string | null, next: string | null) => ({
  container: sketchListId(target),
  previous: previous === null ? null : sketchItemId(previous),
  next: next === null ? null : sketchItemId(next),
});

it('names points, sub-points and ordinary sketches without sharing another mover kind’s ids', () => {
  expect(sketchListId(point)).toBe('sketches/point/point%2Fone');
  expect(sketchListId(sub)).toBe('sketches/subpoint/sub%2F%25');
  expect(carriedSketchId(sketchItemId('a/b%'))).toBe('a/b%');
  expect(carriedSketchId('a/b%')).toBeUndefined();
  expect(carriedSketchId('sketch/%')).toBeUndefined();
  expect(carriedSketchId(sketchItemId(reminder))).toBeUndefined();
});

it('uses the live next row first and falls back to the slot after the live previous row', () => {
  const live = [notes[0], notes[1], note('new', 'middle', sub.id), notes[2]];
  const place = { section: 'main', pointId: 'middle', subPointId: sub.id };
  expect(sketchGapFromMover(outline, live, 'home', at(sub, 'first', 'second'))).toEqual({ place, beforeId: 'second' });
  expect(sketchGapFromMover(outline, live, 'home', at(sub, 'first', 'gone'))).toEqual({ place, beforeId: 'new' });
  expect(sketchGapFromMover(outline, live, 'home', at(sub, 'gone', 'second'))).toEqual({ place, beforeId: 'second' });
  expect(sketchGapFromMover(outline, live, 'home', at(sub, 'second', null))).toEqual({ place, beforeId: undefined });
});

it('follows a sub-point to its live parent and allows an empty list to take a sketch', () => {
  const liveOutline: SermonOutline = { ...outline, main: [], conclusion: outline.main };
  const gap = sketchGapFromMover(liveOutline, [notes[0]], 'home', at(sub, null, null));
  expect(gap).toEqual({ place: { section: 'conclusion', pointId: 'middle', subPointId: sub.id }, beforeId: undefined });
});

it('refuses missing containers, stale neighbours, and an empty gap whose live list has gained rows', () => {
  expect(sketchGapFromMover(outline, notes, 'home', at(sub, 'gone', 'home'))).toBeUndefined();
  expect(sketchGapFromMover(outline, notes, 'home', at(sub, null, null))).toBeUndefined();
  for (const container of ['thoughts/main//', 'sketches/point/%', 'sketches/point/missing', 'sketches/point/sub%2F%25', 'sketches/subpoint/sub%2F%25/extra']) {
    expect(sketchGapFromMover(outline, notes, 'home', { container, previous: null, next: null })).toBeUndefined();
  }
  // An id with extra parts names no list even where the list it resembles would take the sketch.
  expect(sketchGapFromMover(outline, [notes[0]], 'home', at(sub, null, null))).toBeDefined();
  expect(sketchGapFromMover(outline, [notes[0]], 'home', { container: `${sketchListId(sub)}/extra`, previous: null, next: null })).toBeUndefined();
});

it('leaves a reminder as the previous or next neighbour and uses the command’s no-op rule', () => {
  const before = sketchGapFromMover(outline, notes, 'home', at(point, null, reminder))!;
  expect(before.beforeId).toBe(reminder);
  expect(resolveOutlineSketchMove(notes, outline, 'home', before)?.gap).toEqual(before);
  const after = sketchGapFromMover(outline, notes, 'home', at(point, reminder, null))!;
  expect(after.beforeId).toBeUndefined();
  expect(resolveOutlineSketchMove(notes, outline, 'home', after)).toBeUndefined();
});

it('projects placing a sketch before a reminder as the writer will save it', () => {
  const gap = sketchGapFromMover(outline, notes, 'home', at(point, null, reminder))!;
  const placed = placeScratchNotesWithReminders(outline, notes, ['home'], gap.place, gap.beforeId);
  expect(placed.outline?.introduction[0].note).toBeUndefined();
  expect(placed.notes.map(entry => entry.id)).toEqual(['home', materializedNoteId(point, 'First reminder'), 'first', 'second']);
  expect(placed.notes[1]).toMatchObject({ text: 'First reminder', outlinePointId: point.id });
});

it('takes a sketch into a part without a point, between the ones already there', () => {
  const loose = (id: string): ScratchNote => ({ id, section: 'main', createdAt: '2026-12-26', text: id });
  const live = [...notes, loose('one'), loose('two')];
  const container = sketchListId({ kind: 'section', id: 'main' });
  expect(container).toBe('sketches/section/main');
  const place = { section: 'main', pointId: null, subPointId: null };
  expect(sketchGapFromMover(outline, live, 'home', { container, previous: sketchItemId('one'), next: sketchItemId('two') })).toEqual({ place, beforeId: 'two' });
  expect(sketchGapFromMover(outline, notes, 'home', { container, previous: null, next: null })).toEqual({ place, beforeId: undefined });
  expect(sketchGapFromMover(outline, live, 'home', { container, previous: null, next: null })).toBeUndefined();
  expect(sketchGapFromMover(outline, live, 'home', { container: 'sketches/section/ambiguous', previous: null, next: null })).toBeUndefined();
});
