/** @jest-environment node */
import { DeviceWorld, sermonRef, sermonValue, type WorldDevice } from '@test-utils/deviceWorld';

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
async function pair(clocks = true) {
  world = new DeviceWorld();
  await world.seed(sermonRef, opening);
  const mac = await world.device('mac'), phone = await world.device('phone');
  const onMac = await mac.open(sermonRef), onPhone = await phone.open(sermonRef);
  if (!clocks) for (const device of [mac, phone]) jest.spyOn(device.clock, 'capture').mockReturnValue(undefined);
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
  return { mac: (id: string, index: number) => move(mac, onMac, id, index), phone: (id: string, index: number) => move(phone, onPhone, id, index), finish };
}

it('keeps the later place of the same card, whichever move arrives last', async () => {
  const late = await pair();
  await late.mac('a', 1);
  await late.phone('a', 3);
  expect(await late.finish()).toEqual({ order: 'bcdae', questions: [] });
  world.dispose();
  const early = await pair();
  await early.phone('a', 3);
  await early.mac('a', 1);
  expect(await early.finish()).toEqual({ order: 'bacde', questions: [] });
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
});

// Both moves could be kept without a question. Until the lists are put together card by card, the person decides and nothing is dropped.
it('asks about moves of two different cards and keeps both until then', async () => {
  const { mac, phone, finish } = await pair();
  await mac('a', 1);
  await phone('e', 0);
  expect(await finish()).toEqual({ order: 'eabcd', questions: ['mac: conflict'] });
});
