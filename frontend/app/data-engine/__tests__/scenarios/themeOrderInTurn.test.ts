/** @jest-environment node */
import { DeviceWorld } from '@test-utils/deviceWorld';

import type { DocumentData } from '@/data-engine/types';

/** The themes of the hard questions put into another order on two devices in turn: the later place of a theme stays. */
const day = '2026-11-12T12:00:00.000Z';
const theme = { collection: 'hardQuestionThemes', id: 'theme' };
const opening: DocumentData = { userId: 'owner', title: 'Theme', rank: 1000, groups: [], bases: [], createdAt: day, updatedAt: day };
let world: DeviceWorld;
afterEach(() => { world.dispose(); jest.restoreAllMocks(); });

it.each<[string, ('mac' | 'phone')[], boolean, { rank: number; questions: string[] }]>([
  ['the earlier move arrives late', ['mac', 'phone'], true, { rank: 2500, questions: [] }],
  ['the later move arrives late', ['phone', 'mac'], true, { rank: 1500, questions: [] }],
  ['the devices have no clock', ['mac', 'phone'], false, { rank: 2500, questions: ['mac: conflict'] }],
])('%s', async (_name, turns, clocks, expected) => {
  world = new DeviceWorld();
  await world.seed(theme, opening);
  const mac = await world.device('mac'), phone = await world.device('phone');
  const editors = { mac: await mac.open(theme), phone: await phone.open(theme) };
  if (!clocks) for (const device of [mac, phone]) jest.spyOn(device.clock, 'capture').mockReturnValue(undefined);
  mac.goOffline();
  for (const name of turns) {
    const device = name === 'mac' ? mac : phone, rank = name === 'mac' ? 1500 : 2500;
    await device.run(() => editors[name].commit(current => ({ ...current!, rank }), { kind: 'document-metadata', time: device.clock.capture('owner') ?? null }));
    await world.advance(65_000);
  }
  await mac.goOnline();
  await world.settle();
  await mac.refresh(theme);
  expect({ rank: (await world.snapshot(theme)).value!.rank, questions: (await world.questions()).map(({ device, kind }) => `${device}: ${kind}`) }).toEqual(expected);
});
