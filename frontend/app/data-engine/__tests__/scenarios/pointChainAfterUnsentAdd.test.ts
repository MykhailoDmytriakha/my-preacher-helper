/** @jest-environment node */
import { DeviceWorld, sermonRef, sermonValue } from '@test-utils/deviceWorld';

import { captureOutlinePointPlacement } from '@/data-engine/outlinePointPlacement';

import type { ManagedEditor } from '@/data-engine/engine';
import type { DocumentData } from '@/data-engine/types';
import type { SermonOutline } from '@/models/models';

/**
 * BUG-20261205-structure-point-reorder-merge-silent. «Разложить мысли»: a point is added without the network and at once moved
 * (twice), while another device moves a point of the old plan. One person, devices in turn: nobody is asked, no point is lost,
 * and each device's own last move stands. Both were put first in «move twice»: the one put there later has the edge.
 */
const ids = [...'abcd'];
const outlineOf = (order: string[]): SermonOutline => ({ introduction: [], main: order.map(id => ({ id, text: 'Point ' + id })), conclusion: [] });
const orderOf = (document: DocumentData | null) => ((document?.outline as unknown as SermonOutline).main.map(point => point.id)).join('');

let world: DeviceWorld;
afterEach(() => world?.dispose());

/** The way the board writes one move: the plan is replaced and the move is signed with the version it was made on. */
async function move(device: Awaited<ReturnType<DeviceWorld['device']>>, editor: ManagedEditor, id: string, order: string[]) {
  await device.run(async () => {
    const shown = editor.getState().checkpoint, version = shown.confirmed.metadata!;
    const before = shown.draft!.outline as unknown as SermonOutline, after = outlineOf(order);
    const captured = captureOutlinePointPlacement(before, after, id, version.generation, version.revision, device.clock.capture('owner') ?? null)!;
    await editor.commit(current => ({ ...current!, outline: after as unknown as DocumentData }), { kind: 'outline-point-placement', move: captured, storeBeforeShowing: true });
  });
  await world.settle();
}

async function play(story: 'alone' | 'move once' | 'move twice' | 'other device last') {
  world = new DeviceWorld();
  await world.seed(sermonRef, { ...sermonValue(), outline: outlineOf(ids) as unknown as DocumentData, thoughts: [] });
  const mac = await world.device('mac'), phone = await world.device('phone');
  const macEditor = await mac.open(sermonRef), phoneEditor = await phone.open(sermonRef);
  mac.goOffline();
  await mac.run(() => macEditor.commit(current => ({ ...current!, outline: outlineOf([...ids, 'n']) as unknown as DocumentData })));
  await world.settle();
  await world.advance(1000);
  await move(mac, macEditor, 'n', [...'anbcd']);
  if (story === 'alone') await world.advance(1000);
  else if (story !== 'other device last') { await world.advance(1000); await move(phone, phoneEditor, 'd', [...'dabc']); }
  if (story === 'move twice') { await world.advance(1000); await move(mac, macEditor, 'n', [...'nabcd']); }
  if (story === 'other device last') { await world.advance(1000); await move(phone, phoneEditor, 'd', [...'dabc']); }
  await world.advance(30_000);
  await mac.goOnline();
  await world.settle();
  return { questions: await world.questions(), order: orderOf((await world.snapshot(sermonRef)).value) };
}

it.each([['alone', 'anbcd'], ['move once', 'danbc'], ['move twice', 'ndabc'], ['other device last', 'danbc']] as const)(
  'a point added and moved without the network, another point moved elsewhere: %s', async (story, order) => {
    const { questions, order: stored } = await play(story);
    expect(questions).toEqual([]);
    expect([...stored].sort().join('')).toBe('abcdn');
    expect(stored).toBe(order);
  }, 60000);

it('still asks when the number moved was born again by another device: a reused number is not the same point', async () => {
  world = new DeviceWorld();
  await world.seed(sermonRef, { ...sermonValue(), outline: outlineOf(ids) as unknown as DocumentData, thoughts: [] });
  const mac = await world.device('mac'), phone = await world.device('phone');
  const macEditor = await mac.open(sermonRef), phoneEditor = await phone.open(sermonRef);
  mac.goOffline();
  await world.advance(1000);
  await move(mac, macEditor, 'b', [...'acdb']);
  await world.advance(1000);
  const without = (order: string[]) => phone.run(() => phoneEditor.commit(current => ({ ...current!, outline: outlineOf(order) as unknown as DocumentData })));
  await without([...'acd']);
  await world.settle();
  await world.advance(1000);
  await without([...'acdb']);
  await world.settle();
  await world.advance(30_000);
  await mac.goOnline();
  await world.settle();
  expect(await world.questions()).toHaveLength(1);
  expect(orderOf((await world.snapshot(sermonRef)).value)).toBe('acdb');
}, 60000);

/**
 * Where the new point lands when the other device took a neighbour away from the gap it was given. The person put it next to two points
 * or at an edge: it stays with the neighbour that did not move, and at the edge it was put to. Walked over 672 stories on 2026-12-18.
 */
describe('the new point and a neighbour that left', () => {
  const placed = (order: string[], id: string, index: number) => { const rest = order.filter(item => item !== id); return [...rest.slice(0, index), id, ...rest.slice(index)]; };
  async function chain(own: number[], other: [string, number] | [string, number][], clocks = true, otherFirst = false, mine = 'n') {
    world = new DeviceWorld();
    await world.seed(sermonRef, { ...sermonValue(), outline: outlineOf(ids) as unknown as DocumentData, thoughts: [] });
    const mac = await world.device('mac'), phone = await world.device('phone');
    const macEditor = await mac.open(sermonRef), phoneEditor = await phone.open(sermonRef);
    if (!clocks) for (const device of [mac, phone]) jest.spyOn(device.clock, 'capture').mockReturnValue(undefined);
    mac.goOffline();
    let shown = mine === 'n' ? [...ids, 'n'] : ids;
    if (mine === 'n') await mac.run(() => macEditor.commit(current => ({ ...current!, outline: outlineOf(shown) as unknown as DocumentData })));
    await world.advance(65_000);
    const onPhone = async () => {
      let plan = ids;
      for (const [id, index] of (Array.isArray(other[0]) ? other : [other]) as [string, number][]) {
        plan = placed(plan, id, index);
        await move(phone, phoneEditor, id, plan);
        await world.advance(65_000);
      }
    };
    if (otherFirst) await onPhone();
    for (const index of own) {
      shown = placed(shown, mine, index);
      await move(mac, macEditor, mine, shown);
      await world.advance(65_000);
    }
    if (!otherFirst) await onPhone();
    await mac.goOnline();
    await world.settle();
    for (const device of [phone, mac]) { await device.refresh(sermonRef); await world.settle(); }
    return { stored: orderOf((await world.snapshot(sermonRef)).value), mac: orderOf(mac.shown(sermonRef).draft), phone: orderOf(phone.shown(sermonRef).draft),
      questions: (await world.questions()).length };
  }

  it.each([
    ['first, and the first point went down', [0], ['a', 2], 'nbcad'],
    ['first, and later another point came to the top: the later one has the edge', [0], ['d', 0], 'dnabc'],
    ['between two that changed places', [1], ['a', 1], 'nbacd'],
    ['between two, the second went to the top', [1], ['b', 0], 'bancd'],
    ['moved twice, the last time between two that parted', [0, 3], ['c', 0], 'cabnd'],
    ['moved twice, the last time to the end', [1, 4], ['d', 0], 'dabcn'],
  ] as [string, number[], [string, number], string][])('%s', async (_, own, other, order) => {
    expect(await chain(own, other)).toEqual({ stored: order, mac: order, phone: order, questions: 0 });
  }, 60000);

  it.each([
    ['a new point stays after the neighbour that stood still', 'n', [2], [['a', 3], ['c', 0]], false, 'cbnda'],
    ['a new point put first last of all is first', 'n', [0], [['d', 0], ['c', 0]], true, 'ncdab'],
    ['a new point put first earlier makes room for the later ones', 'n', [0], [['d', 0], ['c', 0]], false, 'cdnab'],
    ['a point that stood at the edge by itself takes no share of it', 'b', [0], [['a', 1], ['c', 0]], false, 'cbad'],
    ['an old point stays with the neighbour that stood still', 'b', [2], [['a', 1], ['c', 3]], true, 'abdc'],
  ] as [string, string, number[], [string, number][], boolean, string][])('several points rearranged elsewhere: %s', async (_, mine, own, others, otherFirst, order) => {
    expect(await chain(own, others, true, otherFirst, mine)).toEqual({ stored: order, mac: order, phone: order, questions: 0 });
  }, 60000);

  it('several points rearranged elsewhere: asks once when both neighbours left', async () => {
    const result = await chain([1], [['b', 2], ['a', 3]]);
    expect(result).toMatchObject({ questions: 1 });
    expect([...result.stored].sort().join('')).toBe('abcdn');
  }, 60000);

  it('keeps every point and shows the same plan on both devices without a trusted clock', async () => {
    const result = await chain([1], ['a', 1], false);
    expect([...result.stored].sort().join('')).toBe('abcdn');
    if (!result.questions) expect(result).toMatchObject({ mac: result.stored, phone: result.stored });
  }, 60000);
});
