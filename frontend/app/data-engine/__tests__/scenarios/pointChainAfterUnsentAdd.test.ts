/** @jest-environment node */
import { DeviceWorld, sermonRef, sermonValue } from '@test-utils/deviceWorld';

import { captureOutlinePointPlacement } from '@/data-engine/outlinePointPlacement';

import type { ManagedEditor } from '@/data-engine/engine';
import type { DocumentData } from '@/data-engine/types';
import type { SermonOutline } from '@/models/models';

/**
 * BUG-20261205-structure-point-reorder-merge-silent. «Разложить мысли»: a point is added without the network and at once moved
 * (twice), while another device moves a point of the old plan. One person, devices in turn: nobody is asked, no point is lost,
 * and each device's own last move stands.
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

it.each([['alone', 'anbcd'], ['move once', 'danbc'], ['move twice', 'dnabc'], ['other device last', 'danbc']] as const)(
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
