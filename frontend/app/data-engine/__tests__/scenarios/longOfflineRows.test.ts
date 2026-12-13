/** @jest-environment node */
import { DeviceWorld, type WorldDevice } from '@test-utils/deviceWorld';

import type { ManagedEditor } from '@/data-engine/engine';
import type { RowFieldStamp } from '@/data-engine/rowFieldAutosave';
import type { DocumentData } from '@/data-engine/types';

/**
 * BUG-20261204-proof-eviction-asks-about-own-words. The server keeps full proof for the 32 rows changed last. A long stretch
 * without the network changes more of them, and the person then goes back to the first one.
 */
const day = '2026-11-12T12:00:00.000Z';
const common = { userId: 'owner', createdAt: day, updatedAt: day };
const ids = Array.from({ length: 36 }, (_, index) => `row-${index}`);
interface List { name: string; collection: string; opening: DocumentData; stamp: RowFieldStamp['field']; rows(value: DocumentData): DocumentData[]; put(value: DocumentData, rows: DocumentData[]): DocumentData; leaf: string }
const lists: List[] = [
  { name: 'thought texts', collection: 'sermons', stamp: 'thought-text', leaf: 'text',
    opening: { ...common, title: 'Sermon', verse: 'John 1:1', date: '2026-11-12', thoughts: ids.map(id => ({ id, text: 'Opening', tags: [], date: day })) },
    rows: value => value.thoughts as DocumentData[], put: (value, rows) => ({ ...value, thoughts: rows }) },
  { name: 'point titles', collection: 'sermons', stamp: 'outline-title', leaf: 'text',
    opening: { ...common, title: 'Sermon', verse: 'John 1:1', date: '2026-11-12', thoughts: [], outline: { introduction: [], main: ids.map(id => ({ id, text: 'Opening' })), conclusion: [] } },
    rows: value => (value.outline as { main: DocumentData[] }).main, put: (value, rows) => ({ ...value, outline: { ...(value.outline as DocumentData), main: rows } }) },
  { name: 'council section titles', collection: 'councils', stamp: 'council-topic-title', leaf: 'title',
    opening: { ...common, title: 'Council', status: 'preparing', date: day, topics: ids.map(id => ({ id, title: 'Opening', kind: 'decision', questions: [], options: [] })) },
    rows: value => value.topics as DocumentData[], put: (value, rows) => ({ ...value, topics: rows }) },
];
const ref = ({ collection }: List) => ({ collection, id: 'long' });
let world: DeviceWorld;
afterEach(() => { world.dispose(); jest.restoreAllMocks(); });

const type = (device: WorldDevice, editor: ManagedEditor, list: List, id: string, words: string, clocked: boolean) => device.run(async () => {
  const shown = editor.getState().checkpoint;
  const rows = list.rows(shown.draft!).map(row => row.id === id ? { ...row, [list.leaf]: words } : row);
  await editor.edit(list.put(shown.draft!, rows), shown, { field: list.stamp, rowId: id, time: clocked ? device.clock.capture('owner') ?? null : null });
  await editor.save();
});
async function longStretch(list: List, clocked: boolean, intervene: boolean) {
  world = new DeviceWorld();
  await world.seed(ref(list), list.opening);
  const mac = await world.device('mac');
  const editor = await mac.open(ref(list));
  mac.goOffline();
  await type(mac, editor, list, ids[0], 'First version', clocked);
  if (intervene) {
    await mac.goOnline();
    mac.goOffline();
    const phone = await world.device('phone');
    const other = await phone.open(ref(list));
    jest.spyOn(phone.clock, 'capture').mockReturnValue(undefined);
    await type(phone, other, list, ids[0], 'Words of the phone', false);
    await type(phone, other, list, ids[0], 'First version', false);
    await world.settle();
  }
  for (const id of ids.slice(1)) await type(mac, editor, list, id, `Words of ${id}`, clocked);
  await type(mac, editor, list, ids[0], 'Second version', clocked);
  await mac.goOnline();
  await world.settle();
  await mac.refresh(ref(list));
  const value = (await world.snapshot(ref(list))).value!;
  return { first: list.rows(value)[0][list.leaf], questions: await world.questions() };
}

// With and without a clock: 36 saves make a slow story, so each list is told once.
it.each(lists.map((list, index) => ({ ...list, clocked: index > 0 })))('$name, clock $clocked: going back to the first of 36 changed rows asks nothing', async ({ clocked, ...list }) => {
  expect(await longStretch(list, clocked, false)).toEqual({ first: 'Second version', questions: [] });
}, 60_000);

it('a thought another device wrote in between is not replaced in silence', async () => {
  const { first, questions } = await longStretch(lists[0], false, true);
  expect(first).toBe('First version');
  expect(questions).toEqual([expect.objectContaining({ device: 'mac', kind: 'conflict' })]);
}, 60_000);
