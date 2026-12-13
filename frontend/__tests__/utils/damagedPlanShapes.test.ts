import { preservesSermonLinks } from '@/data-engine/sermonIntegrity';
import { outlineSubpointGap, projectOutlineSubpoint } from '@/utils/outlineDnd';
import { scratchAfterOutlineChange } from '@/utils/scratchPlacement';
import { addSermonThought, deleteSermonThought, replaceSermonOutline } from '@/utils/sermonThoughtEdits';
import { normalizeStructure } from '@/utils/thoughtOrdering';

import type { DocumentData } from '@/data-engine/types';
import type { ScratchNote, Sermon, SermonOutline } from '@/models/models';

/** BUG-20261207-plan-commands-on-damaged-plan-shapes: shapes only an old or damaged plan can have; a healthy plan never meets them. */
const thought = (id: string, extra: object = {}) => ({ id, text: id, tags: [], date: '2026-12-01T00:00:00.000Z', ...extra });
const point = (id: string, extra: object = {}) => ({ id, text: 'Point ' + id, subPoints: [], ...extra });
const sub = (id: string, position: number) => ({ id, text: id, position });
const lists = (value: Partial<Record<'introduction' | 'main' | 'conclusion' | 'ambiguous', string[]>>) =>
  ({ introduction: [], main: [], conclusion: [], ambiguous: [], ...value });
const empty: SermonOutline = { introduction: [], main: [], conclusion: [] };

describe('one number for a point and for a sub-point of another point', () => {
  it('keeps the note of the point at the point when the plan is changed', () => {
    const outline: SermonOutline = { introduction: [], conclusion: [], main: [point('x'), point('y', { subPoints: [sub('x', 1000)] })] };
    const note = { id: 'n', text: 'Reminder', createdAt: 'then', section: 'main', outlinePointId: 'x' } as ScratchNote;
    const [kept] = scratchAfterOutlineChange([note], outline, { ...outline, main: [point('x', { text: 'Renamed' }), outline.main[1]] });
    expect(kept).toMatchObject({ section: 'main', outlinePointId: 'x' });
    expect(kept.subPointId ?? null).toBeNull();
  });
  it('keeps the note of the sub-point at the sub-point', () => {
    const outline: SermonOutline = { introduction: [], conclusion: [], main: [point('x'), point('y', { subPoints: [sub('x', 1000)] })] };
    const note = { id: 'n', text: 'Reminder', createdAt: 'then', section: 'main', outlinePointId: 'y', subPointId: 'x' } as ScratchNote;
    const [kept] = scratchAfterOutlineChange([note], outline, outline);
    expect(kept).toMatchObject({ outlinePointId: 'y', subPointId: 'x' });
  });
});

describe('a thought under a point, when the lists disagree with the point', () => {
  const sermon = (extra: object = {}) => ({ id: 's', thoughts: [thought('a', { outlinePointId: 'p', tags: ['Заключение'] })],
    outline: { introduction: [], main: [point('p')], conclusion: [] }, structure: lists({}), ...extra }) as unknown as Sermon;
  it('goes by its tag when no list names it, as before (a thought no list names has no place of its own)', () => {
    const next = replaceSermonOutline(sermon(), empty);
    expect(next.structure).toEqual(lists({ conclusion: ['a'] }));
    expect(next.thoughts[0].outlinePointId ?? null).toBeNull();
  });
  it('stays in the part its point stood in when a list also names it elsewhere', () => {
    const next = replaceSermonOutline(sermon({ thoughts: [thought('a', { outlinePointId: 'p' })], structure: lists({ introduction: ['a'], main: ['a'] }) }), empty);
    expect(next.structure).toEqual(lists({ main: ['a'] }));
  });
});

describe('a list that names a thought which is gone', () => {
  const sermon = { id: 's', thoughts: [thought('a')], structure: lists({ main: ['ghost', 'a'] }) } as unknown as Sermon;
  it.each([['deleting a thought', () => deleteSermonThought(sermon, 'a')], ['adding a thought', () => addSermonThought(sermon, thought('b') as never)]])(
    'is not copied into the second list field, so the server takes %s', (_name, change) => {
      const next = change();
      expect(preservesSermonLinks(sermon as unknown as DocumentData, next as unknown as DocumentData)).toBe(true);
      expect(JSON.stringify(next.thoughtsBySection)).not.toContain('ghost');
    });
});

describe('a list field stored as broken text', () => {
  it('reads as no lists instead of failing the screen', () => {
    expect(normalizeStructure('{broken')).toEqual(lists({}));
  });
});

describe('sub-points stored in another order than their numbers (the board shows the order of the numbers)', () => {
  it('puts a sub-point dropped before «Gift» where the board showed it', () => {
    const outline = { introduction: [], conclusion: [], main: [point('P', { subPoints: [sub('Free', 2000), sub('Gift', 1000)] }), point('Q', { subPoints: [sub('Newcomer', 1000)] })] } as SermonOutline;
    expect(outlineSubpointGap(outline, 'Gift')).toMatchObject({ previous: null, next: 'Free' });
    const moved = projectOutlineSubpoint(outline, 'Newcomer', { parentId: 'P', previous: null, next: 'Gift' })!;
    const shown = moved.main.find(item => item.id === 'P')!.subPoints!.slice().sort((a, b) => a.position - b.position).map(item => item.id);
    expect(shown).toEqual(['Newcomer', 'Gift', 'Free']);
  });
});
