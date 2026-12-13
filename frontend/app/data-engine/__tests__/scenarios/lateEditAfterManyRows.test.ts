/** @jest-environment node */
import { DeviceWorld, type WorldDevice } from '@test-utils/deviceWorld';

import type { ManagedEditor } from '@/data-engine/engine';
import type { RowFieldStamp } from '@/data-engine/rowFieldAutosave';
import type { DocumentData, ResourceRef } from '@/data-engine/types';

/**
 * Two devices with working clocks change the words of one row, and one of them also adds more rows than the server keeps full
 * proofs for. Both times were known, so the edit that arrives late must still be ordered by them: the later words stay in the
 * document, the earlier ones go to the history, and nobody is asked.
 */
const day = '2026-11-12T12:00:00.000Z';
const common = { userId: 'owner', title: 'Example', createdAt: day, updatedAt: day };
const sermon = { ...common, verse: 'John 1:1', date: '2026-11-12' };
const extra = Array.from({ length: 33 }, (_, index) => `extra-${index}`);
type Target = {
  name: string; ref: ResourceRef; opening: DocumentData; stamp: RowFieldStamp['field']; proofs: string; leaf: string;
  row(id: string, words: string): DocumentData;
  rows(value: DocumentData): DocumentData[];
  put(value: DocumentData, rows: DocumentData[]): DocumentData;
};
const listed = (name: string, collection: string, opening: DocumentData, root: string, leaf: string, stamp: RowFieldStamp['field'],
  proofs: string, row: Target['row']): Target => ({ name, ref: { collection, id: 'shared' }, stamp, proofs, leaf, row,
  opening: { ...opening, [root]: [row('first', 'Opening')] },
  rows: value => value[root] as DocumentData[], put: (value, rows) => ({ ...value, [root]: rows }) });
const point = (id: string, text: string) => ({ id, text });
const targets: Target[] = [
  listed('thought text', 'sermons', sermon, 'thoughts', 'text', 'thought-text', 'thoughtTextProofs',
    (id, text) => ({ id, text, tags: [], date: day })),
  listed('council section title', 'councils', { ...common, status: 'preparing', date: day }, 'topics', 'title', 'council-topic-title',
    'councilTopicTitleProofs', (id, title) => ({ id, title, kind: 'decision', questions: [], options: [] })),
  listed('group block title', 'groups', { ...common, status: 'draft', flow: [] }, 'templates', 'title', 'group-block-title',
    'groupBlockTitleProofs', (id, title) => ({ id, title, type: 'topic', status: 'draft', content: '', createdAt: day, updatedAt: day })),
  { name: 'point title', ref: { collection: 'sermons', id: 'shared' }, stamp: 'outline-title', proofs: 'outlineTitleRows', leaf: 'text', row: point,
    opening: { ...sermon, thoughts: [], outline: { introduction: [], main: [point('first', 'Opening')], conclusion: [] } },
    rows: value => (value.outline as { main: DocumentData[] }).main,
    put: (value, rows) => ({ ...value, outline: { ...(value.outline as DocumentData), main: rows } }) },
];

let world: DeviceWorld;
afterEach(() => { world.dispose(); jest.restoreAllMocks(); });

type Eviction = { rowId: string; time?: unknown; digest?: unknown };
/** The stored document itself, for a write outside the engine or metadata of another version. */
const raw = ({ ref }: Target) => world.server.documents.get(`${ref.collection}/${ref.id}`) as DocumentData & { _dataEngine: DocumentData };
const evictions = (target: Target) => Object.values(raw(target)._dataEngine[target.proofs] as Record<string, { evictions: { rows: Eviction[] } }>)
  .flatMap(field => field.evictions.rows);

const type = (device: WorldDevice, editor: ManagedEditor, target: Target, words: string) => device.run(async () => {
  const shown = editor.getState().checkpoint;
  const rows = target.rows(shown.draft!).map(row => row.id === 'first' ? { ...row, [target.leaf]: words } : row);
  await editor.edit(target.put(shown.draft!, rows), shown, { field: target.stamp, rowId: 'first', time: device.clock.capture('owner') ?? null });
  await editor.save();
});

interface Story {
  /** Whose words were typed last. */
  later: 'mac' | 'phone';
  clocked?: boolean;
  /** What the phone types, one after another, before it adds the other rows. */
  phone?: string[];
  before?(target: Target): void;
}
/** The Mac types one line offline. The phone types its own and adds 33 rows. The Mac's line arrives after all of that. */
async function lateDelivery(target: Target, { later, clocked = true, phone: typed = ['Words of the phone'], before }: Story) {
  world = new DeviceWorld();
  await world.seed(target.ref, target.opening);
  const mac = await world.device('mac'), phone = await world.device('phone');
  const macEditor = await mac.open(target.ref), phoneEditor = await phone.open(target.ref);
  if (!clocked) for (const device of [mac, phone]) jest.spyOn(device.clock, 'capture').mockReturnValue(undefined);
  mac.goOffline();
  const onMac = async () => { await type(mac, macEditor, target, 'Words of the Mac'); await world.advance(65_000); };
  if (later === 'phone') await onMac();
  for (const words of typed) await type(phone, phoneEditor, target, words);
  await world.advance(65_000);
  await phone.save(target.ref, value => target.put(value, [...target.rows(value), ...extra.map(id => target.row(id, 'Added'))]));
  await world.advance(65_000);
  if (later === 'mac') await onMac();
  before?.(target);
  await mac.goOnline();
  await world.settle();
  await mac.refresh(target.ref);
  const rows = target.rows((await world.snapshot(target.ref)).value!);
  const history = world.history(target.ref).flatMap(entry => (entry as unknown as { fields: DocumentData[] }).fields)
    .map(({ rowId, value }) => ({ rowId, value }));
  return { words: rows.find(row => row.id === 'first')![target.leaf], count: rows.length, history,
    questions: (await world.questions()).map(({ device, kind }) => `${device}: ${kind}`) };
}

describe.each(targets)('$name changed on two devices while one of them added 33 rows', target => {
  it('keeps the saved words when the late edit is older', async () => {
    expect(await lateDelivery(target, { later: 'phone' })).toEqual({ words: 'Words of the phone', count: 34, questions: [],
      history: [{ rowId: 'first', value: 'Words of the Mac' }] });
  });

  it('takes the late words when they are newer', async () => {
    expect(await lateDelivery(target, { later: 'mac' })).toEqual({ words: 'Words of the Mac', count: 34, questions: [],
      history: [{ rowId: 'first', value: 'Words of the phone' }] });
  });

  it('orders the late edit against a return to the opening words', async () => {
    expect(await lateDelivery(target, { later: 'phone', phone: ['Words of the phone', 'Opening'] })).toEqual({ words: 'Opening', count: 34, questions: [],
      history: [{ rowId: 'first', value: 'Words of the Mac' }] });
  });

  it('still asks when the devices have no clock', async () => {
    expect(await lateDelivery(target, { later: 'mac', clocked: false })).toEqual({ words: 'Words of the phone', count: 34, history: [],
      questions: ['mac: conflict'] });
  });

  it('still asks when the words changed later without a proof', async () => {
    const outside = (item: Target) => {
      const document = raw(item);
      const rows = item.rows(document).map(row => row.id === 'first' ? { ...row, [item.leaf]: 'Written outside' } : row);
      Object.assign(document, item.put(document, rows));
    };
    expect(await lateDelivery(target, { later: 'mac', before: outside })).toEqual({ words: 'Written outside', count: 34, history: [],
      questions: ['mac: conflict'] });
  });
});

const [thoughtText] = targets;
it('still asks when an earlier version of the server left no time behind', async () => {
  const earlierVersion = (target: Target) => { for (const row of evictions(target)) { delete row.time; delete row.digest; } };
  expect(await lateDelivery(thoughtText, { later: 'mac', before: earlierVersion })).toMatchObject({ words: 'Words of the phone',
    history: [], questions: ['mac: conflict'] });
});

it.each([['time', { earliestMs: 2, latestMs: 1 }], ['digest', 'short']] as const)('still asks when the kept %s is damaged', async (key, value) => {
  const damaged = (target: Target) => { for (const row of evictions(target)) row[key] = value; };
  expect(await lateDelivery(thoughtText, { later: 'mac', before: damaged })).toMatchObject({ words: 'Words of the phone',
    history: [], questions: ['mac: conflict'] });
});
