/** @jest-environment node */
import { DeviceWorld, type WorldDevice } from '@test-utils/deviceWorld';
import { everyField, fieldResource, openField, seedField, writeEdit } from '@test-utils/newDocumentFields';

import type { DataCommand, DocumentData } from '@/data-engine/types';

/**
 * THE LATEST EDIT CAN PUT BACK WHAT WAS THERE BEFORE. The phone changes a field and returns it; two earlier edits of the Mac arrive after that.
 * The stored value equals what the Mac started from, so without the time and the version of its edits they would look like the only change,
 * and the return would give way without a word.
 */
const names = ['the passages of an own place', 'the name of an own topic', 'the order of the groups of a theme', 'the order of the bases of a theme', 'the order of the themes', 'the order of the thoughts of a point'];
let world: DeviceWorld;
afterEach(() => { world.dispose(); jest.restoreAllMocks(); });

async function play(name: string, { clocks = true, page = (command: DataCommand) => command, olderServer = false } = {}) {
  const field = everyField.find(item => item.name === name)!, ref = fieldResource(field);
  world = new DeviceWorld();
  await seedField(world, field);
  const mac = await world.device('mac'), phone = await world.device('phone');
  const editors = new Map([[mac, await openField(world, mac, field)], [phone, await openField(world, phone, field)]]);
  if (!clocks) for (const device of [mac, phone]) jest.spyOn(device.clock, 'capture').mockReturnValue(undefined);
  const send = mac.transport.send.bind(mac.transport);
  mac.transport.send = command => send(page(command));
  const edit = async (device: WorldDevice, index: number) => {
    await writeEdit(device, editors.get(device)!, field, index);
    await world.settle();
    await world.advance(65_000);
  };
  const read = (value: DocumentData | null) => JSON.stringify(field.read(value!));
  const stored = async () => read((await world.snapshot(ref)).value);
  const opening = await stored();
  mac.goOffline();
  await edit(phone, 2);
  await edit(mac, 1);
  await edit(mac, 3);
  await edit(phone, 0);
  expect(await stored()).toBe(opening);
  if (olderServer) {
    const path = `${ref.collection}/${ref.id}`, raw = world.server.documents.get(path)!, { _dataEngine: proofs, ...value } = raw;
    const { generation, revision, operationId, deleted, protocol } = proofs as DocumentData;
    world.server.documents.set(path, { ...value, _dataEngine: { generation, revision, operationId, deleted, protocol } });
  }
  await mac.goOnline();
  await world.settle();
  await mac.refresh(ref);
  const questions = async () => (await world.questions()).map(({ device, kind }) => `${device}: ${kind}`);
  return { opening, stored, questions, shown: () => read(mac.shown(ref).draft), mine: read(field.at(3)(field.opening!)),
    answer: async (side: 'keepLocal' | 'acceptRemote') => {
      const editor = editors.get(mac)!;
      await mac.run(() => editor[side]());
      if (mac.shown(ref).status.canSave) await mac.run(() => editor.save());
      await world.settle();
    } };
}

it.each(names)('%s: the value returned to stays, and nobody is asked', async name => {
  const { opening, stored, questions, shown } = await play(name);
  expect({ stored: await stored(), shown: shown(), questions: await questions() }).toEqual({ stored: opening, shown: opening, questions: [] });
  if (name !== 'the order of the thoughts of a point') expect(world.history()).not.toEqual([]);
});

it.each(names)('%s: without clocks the person is asked once, and the answer is the end of it', async name => {
  const { opening, stored, questions, mine, answer } = await play(name, { clocks: false });
  expect({ stored: await stored(), questions: await questions() }).toEqual({ stored: opening, questions: ['mac: conflict'] });
  await answer('keepLocal');
  expect({ stored: await stored(), questions: await questions() }).toEqual({ stored: mine, questions: [] });
});

// A page opened before the update names neither the time of its edits nor the version they were made on.
const stamps = ['occasionPassagesAction', 'occasionTopicNameAction', 'hardQuestionThemeMoves', 'hardQuestionThemeOrderSeen', 'hardQuestionFieldActions'] as const;
const olderPage = (command: DataCommand): DataCommand => Object.fromEntries(Object.entries(command).filter(([key]) => !stamps.some(stamp => stamp === key))) as DataCommand;
it.each(names.slice(0, 5))('%s: an older page is asked about, not believed', async name => {
  const { opening, stored, questions } = await play(name, { page: olderPage });
  expect({ stored: await stored(), questions: await questions() }).toEqual({ stored: opening, questions: ['mac: conflict'] });
});

// The phone's two changes were accepted before the update: the server knows only that the document has moved on since the Mac saw it.
it.each(names.slice(0, 5))('%s: what an earlier server accepted is compared, not overwritten', async name => {
  const { opening, stored, questions } = await play(name, { olderServer: true });
  expect({ stored: await stored(), questions: await questions() }).toEqual({ stored: opening, questions: ['mac: conflict'] });
});

it('a chain made one passage and a passage made a chain are one choice', async () => {
  const place = { collection: 'occasionPlaces', id: 'document' }, passage = (chapter: number) => ({ bible: 'kjv', book: 'John', chapter });
  const opened: DocumentData = { userId: 'owner', occasionId: 'topic', refs: [passage(1), passage(2)], createdAt: '2026-11-12T12:00:00.000Z', updatedAt: '2026-11-12T12:00:00.000Z' };
  world = new DeviceWorld();
  await world.seed(place, opened);
  const mac = await world.device('mac'), phone = await world.device('phone');
  for (const device of [mac, phone]) await device.openList('occasionPlaces');
  const onMac = await mac.open(place), onPhone = await phone.open(place);
  mac.goOffline();
  const single = ({ refs: _refs, ...rest }: DocumentData): DocumentData => ({ ...rest, ref: passage(1) });
  await mac.run(() => onMac.commit(current => single(current!), { kind: 'document-metadata', time: mac.clock.capture('owner') ?? null }));
  await world.advance(65_000);
  await phone.run(() => onPhone.commit(current => ({ ...current!, refs: [passage(1), passage(5)] }), { kind: 'document-metadata', time: phone.clock.capture('owner') ?? null }));
  await world.advance(65_000);
  await mac.goOnline();
  await world.settle();
  const { value } = await world.snapshot(place);
  expect({ ref: value!.ref, refs: value!.refs, questions: await world.questions() }).toEqual({ ref: undefined, refs: [passage(1), passage(5)], questions: [] });
});
