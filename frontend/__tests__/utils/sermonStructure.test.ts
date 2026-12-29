import { outlineWithTemplate } from '@/utils/outlineTemplates';
import { cleanStructure, outlineOfStructure, pointsHoldNothing, saidBehind, sameStructure, sermonStructureRequest, structureOfOutline, thoughtsForStructure,
  type SermonStructure, type StructureRound } from '@/utils/sermonStructure';

import type { Sermon, SermonOutline } from '@/models/models';

const point = (name: string, ...subPoints: string[]) => ({ name, subPoints });
const light: SermonStructure = { introduction: [point('Народ во тьме')], main: [point('Пришёл', 'Савл на дороге', 'Люди'), point('Вышел', 'Дела')], conclusion: [point('Молитва')] };
const bare = { id: 's', userId: 'u', title: 'T', verse: '', date: '', thoughts: [], outline: { introduction: [], main: [], conclusion: [] } } as unknown as Sermon;

it('stands in the sermon as points and sub-points in the same order, and reads back as the same structure', () => {
  const outline = outlineWithTemplate(null, outlineOfStructure(light), 'replace', new Set());
  expect(outline.main.map(({ text, subPoints }) => [text, subPoints?.map((sub) => sub.text)])).toEqual([['Пришёл', ['Савл на дороге', 'Люди']], ['Вышел', ['Дела']]]);
  expect(outline.introduction[0]).not.toHaveProperty('subPoints');
  const ids = Object.values(outline).flat().flatMap((own) => [own.id, ...(own.subPoints ?? []).map((sub: { id: string }) => sub.id)]);
  expect(new Set(ids).size).toBe(ids.length);
  expect(sameStructure(structureOfOutline(outline), light)).toBe(true);
});

it('keeps names raised and trimmed, drops emptied ones, and lifts the sub-points of a point left without a name', () => {
  expect(cleanStructure({ introduction: [point('  ')], main: [point(' пришёл ', 'савл', '', 'Савл'), point('', 'дела')], conclusion: [] }))
    .toEqual({ introduction: [], main: [point('Пришёл', 'Савл'), point('Дела')], conclusion: [] });
});

it('tells the model only the words of the road he stands on', () => {
  const round = (id: string, parent: string | null, said: string | null): StructureRound => ({ id, parent, said, structure: light, fresh: [] });
  const rounds = [round('a', null, null), round('b', 'a', 'свет идёт'), round('c', 'b', 'назад'), round('d', 'b', 'дела и люди')];
  expect(saidBehind(rounds, 'd')).toEqual(['свет идёт', 'дела и люди']);
  expect(saidBehind(rounds, 'a')).toEqual([]);
});

it('gives the thoughts in the order they came', () => {
  const sermon = { thoughts: [{ id: '2', text: 'later\n line', date: '2026-12-27T06:00' }, { id: '1', text: 'first', date: '2026-12-27T05:00' }, { id: '3', text: ' ', date: '2026-12-27T07:00' }] } as unknown as Sermon;
  expect(thoughtsForStructure(sermon)).toEqual(['first', 'later line']);
});

it('is asked for a change only over a structure', () => {
  const ask = { title: 'T', verse: '', thoughts: ['a'], present: null, earlier: [], edit: null };
  expect(sermonStructureRequest.safeParse(ask).success).toBe(true);
  expect(sermonStructureRequest.safeParse({ ...ask, edit: 'короче' }).success).toBe(false);
  expect(sermonStructureRequest.safeParse({ ...ask, present: light }).success).toBe(false);
  expect(sermonStructureRequest.safeParse({ ...ask, present: light, edit: 'короче' }).success).toBe(true);
  expect(sermonStructureRequest.safeParse({ ...ask, thoughts: [] }).success).toBe(false);
});

describe('points that hold nothing may give way to a new structure', () => {
  const outline: SermonOutline = { introduction: [], main: [{ id: 'p', text: 'P', subPoints: [{ id: 'sub', text: 'S', position: 1 }] }], conclusion: [] };
  const held = (more: object) => ({ ...bare, outline, ...more }) as Sermon;
  it.each([
    ['no points', bare, true],
    ['bare points', held({}), true],
    ['a thought under a point', held({ thoughts: [{ id: 't', text: 'x', tags: [], date: '', outlinePointId: 'p' }] }), false],
    ['a thought without a point', held({ thoughts: [{ id: 't', text: 'x', tags: [], date: '' }] }), true],
    ['a sketch on a sub-point', held({ scratch: [{ id: 'n', text: 'x', createdAt: '', section: 'main', outlinePointId: 'p', subPointId: 'sub' }] }), false],
    ['a written plan', held({ planText: { sub: 'words' } }), false],
    ['a reminder', held({ outline: { ...outline, main: [{ ...outline.main[0], note: 'say it' }] } }), false],
  ])('%s', (_name, sermon, nothing) => { expect(pointsHoldNothing(sermon)).toBe(nothing); });
});
