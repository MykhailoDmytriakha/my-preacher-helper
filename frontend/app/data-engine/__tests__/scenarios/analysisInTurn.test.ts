/** @jest-environment node */
import { DeviceWorld, noteRef, noteValue, type WorldDevice } from '@test-utils/deviceWorld';

import type { ManagedEditor } from '@/data-engine/engine';
import type { DocumentData } from '@/data-engine/types';

/** The analysis of a passage is one drawing: of two devices used in turn the later drawing stays whole, the earlier is in the history. */
const drawn = (cuts: number[]): DocumentData => ({ analysis: { bible: 'kjv', words: 27, cuts, links: {} }, content: `Cut at ${cuts.join(', ')}` });
const opening: DocumentData = { ...noteValue(), type: 'analysis', title: 'John 3:16', ...drawn([]),
  scriptureRefs: [{ id: 'john', bible: 'kjv', book: 'John', chapter: 3, fromVerse: 16, toVerse: 16 }] };
type Turn = ['mac' | 'phone', number[]];

let world: DeviceWorld;
afterEach(() => { world.dispose(); jest.restoreAllMocks(); });
async function play(turns: Turn[], clocks = true) {
  world = new DeviceWorld();
  await world.seed(noteRef, opening);
  const devices: Record<string, { device: WorldDevice; editor: ManagedEditor }> = {};
  for (const name of ['mac', 'phone']) {
    const device = await world.device(name);
    devices[name] = { device, editor: await device.open(noteRef) };
    if (!clocks) jest.spyOn(device.clock, 'capture').mockReturnValue(undefined);
  }
  devices.mac.device.goOffline();
  for (const [name, cuts] of turns) {
    const { device, editor } = devices[name];
    await device.run(() => editor.commit(value => ({ ...value!, ...drawn(cuts) }), { kind: 'analysis-frame', time: device.clock.capture('owner') ?? null }));
    await world.advance(65_000);
  }
  await devices.mac.device.goOnline();
  await world.settle();
  for (const { device } of Object.values(devices)) await device.refresh(noteRef);
  const { value } = await world.snapshot(noteRef), kept = JSON.stringify(world.history(noteRef));
  return { content: value!.content, cuts: (value!.analysis as DocumentData).cuts, title: value!.title,
    questions: (await world.questions()).map(({ device, kind }) => `${device}: ${kind}`), history: ['Cut at 5', 'Cut at 8', 'Cut at 12'].filter(words => kept.includes(JSON.stringify(words))) };
}

it.each<[string, Turn[], number, string[]]>([
  ['the earlier drawing arrives late', [['mac', [5]], ['phone', [8]]], 8, ['Cut at 5']],
  ['the later drawing arrives late', [['phone', [8]], ['mac', [5]]], 5, ['Cut at 8']],
  ['two earlier drawings arrive late', [['mac', [5]], ['mac', [12]], ['phone', [8]]], 8, ['Cut at 5', 'Cut at 12']],
  ['the other device drew between two of them', [['mac', [5]], ['phone', [8]], ['mac', [12]]], 12, ['Cut at 5', 'Cut at 8']],
])('%s: the latest stays, nobody is asked', async (_name, turns, cut, history) => {
  expect(await play(turns)).toEqual({ content: `Cut at ${cut}`, cuts: [cut], title: 'John 3:16', questions: [], history });
});

it.each<[string, Turn[]]>([
  ['one drawing', [['mac', [5]], ['phone', [8]]]],
  ['two drawings', [['mac', [5]], ['phone', [8]], ['mac', [12]]]],
])('asks when %s came from a device without a clock', async (_name, turns) => {
  expect(await play(turns, false)).toEqual({ content: 'Cut at 8', cuts: [8], title: 'John 3:16', questions: ['mac: conflict'], history: [] });
});
