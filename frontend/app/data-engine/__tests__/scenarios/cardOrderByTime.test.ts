/** @jest-environment node */
import { DeviceWorld, sermonRef, sermonValue, type WorldDevice } from '@test-utils/deviceWorld';

import type { ActionTime } from '@/data-engine/actionClock';
import type { ManagedEditor } from '@/data-engine/engine';
import type { DocumentData } from '@/data-engine/types';

/**
 * The cards of one point put into another order on two devices in turn. The node of a card does not change, only its place
 * among its neighbours, and the later move of the same card decides it. Another card moved meanwhile keeps its own move.
 */
const ids = ['a', 'b', 'c', 'd', 'e'];
const board = (main: string[]): DocumentData => ({ introduction: [], main, conclusion: [], ambiguous: [] });
const opening: DocumentData = { ...sermonValue(), structure: board(ids), thoughtsBySection: board(ids), outline: { introduction: [], main: [{ id: 'point', text: 'Point' }], conclusion: [] },
  thoughts: ids.map(id => ({ id, text: id, tags: [], date: '2026-12-07', outlinePointId: 'point' })) };
const order = (document: DocumentData | null) => (document!.structure as { main: string[] }).main.join('');

let world: DeviceWorld;
afterEach(() => world.dispose());
async function pair(clocks: boolean | 'overlap' = true, start = opening) {
  world = new DeviceWorld();
  await world.seed(sermonRef, start);
  const mac = await world.device('mac'), phone = await world.device('phone');
  const onMac = await mac.open(sermonRef), onPhone = await phone.open(sermonRef);
  if (!clocks) for (const device of [mac, phone]) jest.spyOn(device.clock, 'capture').mockReturnValue(undefined);
  if (clocks === 'overlap') {
    const time = { earliestMs: world.now - 5, latestMs: world.now };
    for (const device of [mac, phone]) jest.spyOn(device.clock, 'capture').mockReturnValue(time);
  }
  mac.goOffline();
  const move = async (device: WorldDevice, editor: ManagedEditor, id: string, index: number) => {
    await device.run(async () => {
      const shown = editor.getState().checkpoint, time = device.clock.capture('owner') ?? null;
      await editor.storeStructureEdit!(current => {
        const others = (current!.structure as { main: string[] }).main.filter(item => item !== id);
        const next = board([...others.slice(0, index), id, ...others.slice(index)]);
        return { ...current!, structure: next, thoughtsBySection: next };
      }, shown, { field: 'thought-placement', rowIds: [id], time });
      await editor.save();
    });
    await world.advance(65_000);
  };
  const finish = async () => {
    await mac.goOnline();
    await world.settle();
    for (const device of [phone, mac]) await device.refresh(sermonRef);
    const questions = (await world.questions()).map(({ device, kind }) => `${device}: ${kind}`);
    return { order: order((await world.snapshot(sermonRef)).value), questions };
  };
  const rename = async () => {
    await phone.save(sermonRef, value => ({ ...value, title: 'Title from the phone',
      outline: { introduction: [], main: [{ id: 'point', text: 'Point on the phone' }], conclusion: [] },
      thoughts: (value!.thoughts as DocumentData[]).map(row => row.id === 'a' ? { ...row, text: 'A on the phone' } : row),
    }));
    await world.settle();
  };
  const saveTitle = async () => {
    await phone.saveField(sermonRef, 'title', 'Edited separately');
    await world.settle();
  };
  return { rename, saveTitle, mac: (id: string, index: number) => move(mac, onMac, id, index), phone: (id: string, index: number) => move(phone, onPhone, id, index), finish };
}

it.each([false, true].flatMap(offlineLater => ['none', 'before', 'after'].map(title => ({ offlineLater, title }))))(
  'retains the earlier gap of the same card, offline later: $offlineLater, title save: $title', async ({ offlineLater, title }) => {
    const pairOfMoves = await pair();
    if (!offlineLater) await pairOfMoves.mac('a', 1);
    if (title === 'before') await pairOfMoves.saveTitle();
    await pairOfMoves.phone('a', 3);
    if (title === 'after') await pairOfMoves.saveTitle();
    if (offlineLater) await pairOfMoves.mac('a', 1);
    expect(await pairOfMoves.finish()).toEqual({ order: offlineLater ? 'bacde' : 'bcdae', questions: [] });
    if (title !== 'none') expect((await world.snapshot(sermonRef)).value!.title).toBe('Edited separately');
    const location = { outlinePointId: 'point', subPointId: null };
    const macGap = { previous: 'b', next: 'c' }, phoneGap = { previous: 'd', next: 'e' };
    const history = world.history(sermonRef) as Array<{ path: string; actionTime: ActionTime; winnerActionTime: ActionTime }>;
    expect(history).toMatchObject([{
      path: expect.stringContaining('/_thoughtCardOrderHistory/'),
      generation: (await world.snapshot(sermonRef)).metadata!.generation, rowId: 'a', rowCreatedAt: '2026-12-07',
      section: 'main', location, earlier: offlineLater ? phoneGap : macGap, kept: offlineLater ? macGap : phoneGap,
      actionTime: { latestMs: expect.any(Number) }, winnerActionTime: { earliestMs: expect.any(Number) },
    }]);
    expect(history[0].actionTime.latestMs).toBeLessThan(history[0].winnerActionTime.earliestMs);
  });

it('does not reconstruct a gap across a different opening order', async () => {
  const { mac, phone, finish } = await pair();
  await mac('a', 1);
  await phone('e', 0);
  await phone('a', 3);
  expect(await finish()).toEqual({ order: 'ebcad', questions: [] });
  expect(world.history(sermonRef)).toEqual([]);
});

it('does not retain identical destinations as competing moves', async () => {
  const { mac, phone, finish } = await pair();
  await mac('a', 1);
  await phone('a', 1);
  expect(await finish()).toEqual({ order: 'bacde', questions: [] });
  expect(world.history(sermonRef)).toEqual([]);
});

it('orders every queued move of the card, not only the first', async () => {
  const { mac, phone, finish } = await pair();
  await mac('a', 1);
  await phone('a', 3);
  await mac('a', 2);
  expect(await finish()).toEqual({ order: 'bcade', questions: [] });
});

it('asks when the moves of the same card have no time', async () => {
  const { mac, phone, finish } = await pair(false);
  await mac('a', 1);
  await phone('a', 3);
  await mac('a', 2);
  expect(await finish()).toEqual({ order: 'bcdae', questions: ['mac: conflict'] });
  expect(world.history(sermonRef)).toEqual([]);
});

it.each([false, true])('keeps both independent moves with later words (reverse delivery %s)', async reverse => {
  const { mac, phone, finish, rename } = await pair();
  if (reverse) {
    await mac('a', 1);
    await phone('e', 0);
  } else {
    await phone('a', 1);
    await mac('e', 0);
  }
  await rename();
  expect(await finish()).toEqual({ order: 'ebacd', questions: [] });
  expect(world.history(sermonRef)).toEqual([]);
  const saved = (await world.snapshot(sermonRef)).value!;
  expect(saved.thoughtsBySection).toEqual(board([...'ebacd']));
  expect(saved.title).toBe('Title from the phone');
  expect((saved.outline as { main: DocumentData[] }).main[0].text).toBe('Point on the phone');
  expect((saved.thoughts as DocumentData[]).find(row => row.id === 'a')!.text).toBe('A on the phone');
});

it.each([false, true])('keeps both separate positions in one point (reverse delivery %s)', async reverse => {
  const { mac, phone, finish } = await pair();
  if (reverse) {
    await mac('a', 1);
    await phone('e', 3);
  } else {
    await phone('a', 1);
    await mac('e', 3);
  }
  expect(await finish()).toEqual({ order: 'baced', questions: [] });
  expect((await world.snapshot(sermonRef)).value!.thoughtsBySection).toEqual(board([...'baced']));
});

it.each([false, 'overlap'] as const)('asks about different cards without reliable time (%s)', async clocks => {
  const { mac, phone, finish } = await pair(clocks);
  await mac('a', 1);
  await phone('e', 0);
  expect(await finish()).toEqual({ order: 'eabcd', questions: ['mac: conflict'] });
});

it('asks when each gesture breaks the other chosen gap', async () => {
  const { mac, phone, finish } = await pair();
  await mac('a', 2);
  await phone('d', 1);
  expect(await finish()).toEqual({ order: 'adbce', questions: ['mac: conflict'] });
});

it.each([false, true])('does not invent a gap when the board receipt is missing, same card: %s', async same => {
  const { mac, phone, finish } = await pair();
  await mac('a', 1);
  if (same) await phone('a', 3);
  else await phone('e', 0);
  const path = 'sermons/' + sermonRef.id;
  const raw = world.server.documents.get(path)! as DocumentData;
  const metadata = { ...raw._dataEngine as DocumentData };
  delete metadata.lastCardMove;
  world.server.documents.set(path, { ...raw, _dataEngine: metadata });
  expect(await finish()).toEqual(same ? { order: 'bcdae', questions: [] } : { order: 'eabcd', questions: ['mac: conflict'] });
  expect(world.history(sermonRef)).toEqual([]);
});

it('does not decide between two different cards placed in the same gap', async () => {
  const { mac, phone, finish } = await pair();
  await mac('a', 1);
  await phone('e', 2);
  expect(await finish()).toEqual({ order: 'abecd', questions: ['mac: conflict'] });
});

it.each([false, true])('keeps both moves inside their own point or subpoint, nested: %s', async nested => {
  const all = board([...'xabcdey']);
  const doc = { ...opening, structure: all, thoughtsBySection: all,
    outline: { introduction: [], conclusion: [], main: [
      { id: 'other', text: 'Other', subPoints: [] },
      { id: 'point', text: 'Point', subPoints: [{ id: 'sub', text: 'Nested', position: 1000 }] },
      { id: 'last', text: 'Last', subPoints: [] },
    ] },
    thoughts: [...'xabcdey'].map(id => ({
      id, text: id, date: '2026-12-07', tags: ['main'], outlinePointId: id === 'x' ? 'other' : id === 'y' ? 'last' : 'point',
      subPointId: nested && ids.includes(id) ? 'sub' : null,
    })) };
  const { mac, phone, finish } = await pair(true, doc);
  await mac('a', 2);
  await phone('e', 1);
  expect(await finish()).toEqual({ order: 'xebacdy', questions: [] });
  expect((await world.snapshot(sermonRef)).value!.thoughts).toEqual(doc.thoughts);
});

it.each([false, true])('keeps both moves when E went first and A moved later, reverse delivery %s', async reverse => {
  const { mac, phone, finish } = await pair();
  if (reverse) {
    await mac('e', 0);
    await phone('a', 1);
  } else {
    await phone('e', 0);
    await mac('a', 1);
  }
  expect(await finish()).toEqual({ order: 'ebacd', questions: [] });
});
