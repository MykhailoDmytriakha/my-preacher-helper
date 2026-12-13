/** @jest-environment node */
import { DeviceWorld, sermonRef, sermonValue, type WorldDevice } from '@test-utils/deviceWorld';
import { everyField, fieldResource, openField, seedField, writeEdit } from '@test-utils/newDocumentFields';

import type { DataCommand, DocumentData } from '@/data-engine/types';

/** The words of a sketch and the older reminders of a point and a sub-point, typed on two devices in turn: the later words stay, the earlier are in the history. */
const notes: [string, string][] = [['the words of a sketch', '_scratchTextHistory'], ['the old reminder of a point', '_outlineNoteHistory'],
  ['the old reminder of a sub-point', '_outlineNoteHistory']];
let world: DeviceWorld;
afterEach(() => { world.dispose(); jest.restoreAllMocks(); });

type Turn = ['mac' | 'phone', number];
async function play(name: string, turns: Turn[], { clocks = true, page = (command: DataCommand) => command } = {}) {
  const field = everyField.find(item => item.name === name)!, ref = fieldResource(field);
  world = new DeviceWorld();
  await seedField(world, field);
  const devices = { mac: await world.device('mac'), phone: await world.device('phone') };
  const editors = { mac: await openField(world, devices.mac, field), phone: await openField(world, devices.phone, field) };
  if (!clocks) for (const device of Object.values(devices)) jest.spyOn(device.clock, 'capture').mockReturnValue(undefined);
  const send = devices.mac.transport.send.bind(devices.mac.transport);
  devices.mac.transport.send = command => send(page(command));
  devices.mac.goOffline();
  for (const [device, index] of turns) {
    await writeEdit(devices[device], editors[device], field, index);
    await world.settle();
    await world.advance(65_000);
  }
  await devices.mac.goOnline();
  await world.settle();
  for (const device of Object.values(devices)) await device.refresh(ref);
  const read = (value: DocumentData | null) => field.read(value!);
  return { stored: read((await world.snapshot(ref)).value), shown: Object.values(devices).map((device: WorldDevice) => read(device.shown(ref).draft)),
    questions: (await world.questions()).map(({ device, kind }) => `${device}: ${kind}`), history: world.history(ref) };
}

describe.each(notes)('%s', (name, collection) => {
  it.each<[string, Turn[], string, string[]]>([
    ['the earlier words arrive late', [['mac', 1], ['phone', 2]], 'Words 2', ['Words 1']],
    ['the later words arrive late', [['phone', 2], ['mac', 1]], 'Words 1', ['Words 2']],
    ['the other device typed between two of them', [['mac', 1], ['phone', 2], ['mac', 3]], 'Words 3', ['Words 1', 'Words 2']],
  ])('%s: the latest stay, nobody is asked', async (_story, turns, words, earlier) => {
    const { history, ...result } = await play(name, turns);
    expect(result).toEqual({ stored: words, shown: [words, words], questions: [] });
    const kept = JSON.stringify(history.filter(entry => String(entry.path).includes(collection)));
    for (const text of earlier) expect(kept).toContain(text);
  });

  it('asks when the moment of the words is not known', async () => {
    expect(await play(name, [['mac', 1], ['phone', 2]], { clocks: false })).toMatchObject({ stored: 'Words 2', questions: ['mac: conflict'] });
  });

  // A page opened before the update names only the version it saw.
  it('asks about the words of an older page', async () => {
    const page = (command: DataCommand) => Object.fromEntries(Object.entries(command).filter(([key]) => key !== 'scratchTextActions' && key !== 'outlineNoteActions')) as DataCommand;
    expect(await play(name, [['mac', 1], ['phone', 2]], { page })).toMatchObject({ stored: 'Words 2', questions: ['mac: conflict'] });
  });
});

// The question is about these words alone: what the person saved after them is his own and goes on by itself.
it.each(notes.flatMap(([name]) => (['keepLocal', 'acceptRemote'] as const).map(answer => ({ name, answer }))))('$name: after "$answer" the Saves made behind it reach the server', async ({ name, answer }) => {
  const field = everyField.find(item => item.name === name)!, ref = fieldResource(field);
  world = new DeviceWorld();
  await seedField(world, field);
  const mac = await world.device('mac'), phone = await world.device('phone');
  const onMac = await openField(world, mac, field), onPhone = await openField(world, phone, field);
  for (const device of [mac, phone]) jest.spyOn(device.clock, 'capture').mockReturnValue(undefined);
  mac.goOffline();
  await writeEdit(mac, onMac, field, 1);
  await mac.save(ref, value => ({ ...value, title: 'Saved behind the question' }));
  await writeEdit(phone, onPhone, field, 2);
  await world.settle();
  await mac.goOnline();
  await world.settle();
  expect((await world.questions()).map(({ kind }) => kind)).toEqual(['conflict']);
  await mac.run(() => onMac[answer]());
  if (mac.shown(ref).status.canSave) await mac.run(() => onMac.save());
  await world.settle();
  const stored = (await world.snapshot(ref)).value!;
  expect({ words: field.read(stored), title: stored.title, questions: await world.questions(), copies: (await mac.run(() => mac.engine.listRecoverable())).length })
    .toEqual({ words: answer === 'keepLocal' ? 'Words 1' : 'Words 2', title: 'Saved behind the question', questions: [], copies: 0 });
});

/** The fragments marked in one thought: each device starts from `opening` and leaves the list it names, in the order of `turns`. */
async function mark(opening: string[] | undefined, turns: ['mac' | 'phone', string[]][]) {
  world = new DeviceWorld();
  await world.seed(sermonRef, { ...sermonValue(), thoughts: [{ id: 'card', text: 'Thought', tags: [], date: '2026-11-12', ...(opening && { keyFragments: opening }) }] });
  const devices = { mac: await world.device('mac'), phone: await world.device('phone') };
  for (const device of Object.values(devices)) await device.open(sermonRef);
  devices.mac.goOffline();
  for (const [name, fragments] of turns) {
    await devices[name].save(sermonRef, current => ({ ...current!, thoughts: (current!.thoughts as DocumentData[]).map(row => ({ ...row, keyFragments: fragments })) }));
    await world.advance(65_000);
  }
  await devices.mac.goOnline();
  await world.settle();
  const stored = (await world.snapshot(sermonRef)).value!.thoughts as DocumentData[];
  return { fragments: stored[0].keyFragments, questions: (await world.questions()).length };
}

it.each<[string, string[] | undefined, ['mac' | 'phone', string[]][], string[]]>([
  ['the first fragment of each device stays', undefined, [['mac', ['a']], ['phone', ['b']]], ['a', 'b']],
  ['a fragment removed later does not come back with an older list', ['a', 'b'], [['mac', ['a', 'b', 'c']], ['phone', ['b']]], ['b', 'c']],
  ['a removal that arrives late still removes', ['a', 'b'], [['phone', ['a', 'b', 'c']], ['mac', ['b']]], ['b', 'c']],
  ['the last fragment removed stays removed', ['a'], [['mac', ['a', 'c']], ['phone', []]], ['c']],
  ['removed on both devices', ['a', 'b'], [['mac', ['a']], ['phone', ['b']]], []],
])('key fragments: %s', async (_name, opening, turns, fragments) => {
  const result = await mark(opening, turns);
  expect({ ...result, fragments: [...result.fragments as string[]].sort() }).toEqual({ fragments, questions: 0 });
});
