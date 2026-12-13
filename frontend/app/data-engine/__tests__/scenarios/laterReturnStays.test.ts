/** @jest-environment node */
import { DeviceWorld, type WorldDevice } from '@test-utils/deviceWorld';
import { everyField, fieldResource, initial, openField, seedField, writeEdit } from '@test-utils/newDocumentFields';

import { writeField } from '@/data-engine/fieldValues';
import { repeatedWordsPath } from '@/utils/preparationFieldValues';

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

/** The last action about an item decides whether the list has it. `turns` name the items a device leaves, Words 1 to 3, besides what the list had at first. */
const lists = ['the Scripture of a basis', 'the Scripture of a question', 'another wording of a question', 'the key fragments of a thought',
  'the repeated words', 'the Scripture of a service step', 'a tag of a thought', 'a tag of a note', 'a tag of a prayer'];
const queues: [string, ['mac' | 'phone', number[] | 'another field'][], number[], 'both offline'?][] = [
  ['a queue that returns to its own earlier list joins what the other device added between', [['mac', [1]], ['mac', [3]], ['phone', [2]], ['mac', [1]]], [1, 2]],
  ['the same two items added in another order are no question', [['phone', [1]], ['mac', [2]], ['phone', [1, 2]], ['phone', [1, 2, 3]]], [1, 2, 3], 'both offline'],
  ['an item added while other fields were edited on the other device',
    [['mac', [1]], ['phone', 'another field'], ['phone', 'another field'], ['phone', [2]], ['phone', 'another field'], ['mac', [1, 3]]], [1, 2, 3]],
  ['an item removed while other fields were edited on the other device',
    [['mac', [1]], ['phone', 'another field'], ['phone', 'another field'], ['mac', [1, 2]], ['phone', 'another field'], ['mac', [2]]], [2]],
  ['an item added after the other device had added and removed it stays',
    [['mac', [1]], ['phone', [2]], ['phone', []], ['mac', [1, 2]]], [1, 2], 'both offline'],
  ['an item of the other device, added here too and removed in the same queue, leaves the page', [['phone', [1]], ['phone', []], ['mac', [2]], ['mac', [2, 3]], ['phone', [3]], ['phone', []]], [2], 'both offline'],
];
it.each(lists.flatMap(name => queues.map(([story, turns, left, offline]) => [name, story, turns, left, offline] as const)))('%s: %s', async (name, _story, turns, left, offline) => {
  const field = everyField.find(item => item.name === name)!, ref = fieldResource(field);
  world = new DeviceWorld();
  await seedField(world, field);
  const devices = { mac: await world.device('mac'), phone: await world.device('phone') };
  const editors = { mac: await openField(world, devices.mac, field), phone: await openField(world, devices.phone, field) };
  const items = (document: DocumentData | null) => [...field.read(document!) as string[] ?? []];
  const kept = items(field.opening ?? initial[field.collection]), item = (index: number) => name.includes('Scripture') ? `John 1:${index + 1}` : `Words ${index}`;
  devices.mac.goOffline();
  if (offline) devices.phone.goOffline();
  for (const [name, indexes] of turns) {
    if (indexes === 'another field') {
      const words = `Words at ${world.now}`, beside = ref.collection === 'sermons' ? 'verse' : 'title';
      await devices[name].run(() => editors[name].commit(draft => ({ ...draft!, [beside]: words }), { kind: 'document-metadata', time: devices[name].clock.capture('owner') ?? null }));
      await world.advance(65_000);
      continue;
    }
    const listed = { ...field, at: () => (document: DocumentData) => withItems(field.name, document, [...kept, ...indexes.map(item)]) };
    await writeEdit(devices[name], editors[name], listed, 0);
    await world.settle();
    await world.advance(65_000);
  }
  for (const device of [devices.mac, devices.phone]) { await device.goOnline(); await world.settle(); }
  for (const device of Object.values(devices)) await device.refresh(ref);
  expect(await world.questions()).toEqual([]);
  const expected = [...kept, ...left.map(item)].sort();
  for (const document of [(await world.snapshot(ref)).value, ...Object.values(devices).map(device => device.shown(ref).draft)]) expect(items(document).sort()).toEqual(expected);
});

// A document the server wrote before it kept a record of the items says since when the whole line stands as it is. That is enough for a line nobody touched.
it.each(['the repeated words', 'the Scripture of a service step'])('%s: a queue made over a document of an earlier server asks nothing', async name => {
  const field = everyField.find(item => item.name === name)!, ref = fieldResource(field), path = `${ref.collection}/${ref.id}`;
  world = new DeviceWorld();
  await seedField(world, field);
  const mac = await world.device('mac'), phone = await world.device('phone');
  const onMac = await openField(world, mac, field), onPhone = await openField(world, phone, field);
  const items = (document: DocumentData | null) => [...field.read(document!) as string[] ?? []], kept = items(field.opening ?? initial[field.collection]);
  mac.goOffline();
  for (const added of [['John 1:8'], ['John 1:8', 'John 1:9']]) {
    await writeEdit(mac, onMac, { ...field, at: () => document => withItems(name, document, [...kept, ...added]) }, 0);
    await world.advance(65_000);
  }
  for (const words of ['John 3:1', 'John 3:2', 'John 3:3']) {
    await phone.run(() => onPhone.commit(draft => ({ ...draft!, [ref.collection === 'sermons' ? 'verse' : 'title']: words }), { kind: 'document-metadata', time: phone.clock.capture('owner') ?? null }));
    await world.advance(65_000);
  }
  const { _dataEngine: proofs, ...value } = world.server.documents.get(path)!;
  const { authoredLists: _items, authoredListsSince: since, ...earlier } = proofs as DocumentData;
  expect(since).toBeDefined();
  world.server.documents.set(path, { ...value, _dataEngine: earlier });
  await mac.goOnline();
  await world.settle();
  expect({ stored: items((await world.snapshot(ref)).value), questions: await world.questions() }).toEqual({ stored: [...kept, 'John 1:8', 'John 1:9'], questions: [] });
});

function withItems(name: string, document: DocumentData, items: string[]): DocumentData {
  const inRow = (list: string, id: string, leaf: string) => ({ ...document, [list]: (document[list] as DocumentData[]).map(row => row.id === id ? { ...row, [leaf]: items } : row) });
  if (name === 'the Scripture of a basis') return inRow('bases', 'basis', 'scriptureRefs');
  if (name === 'the Scripture of a service step') return inRow('steps', 'step', 'scriptureRefs');
  if (name === 'the key fragments of a thought') return inRow('thoughts', 'card', 'keyFragments');
  if (name === 'a tag of a thought') return inRow('thoughts', 'card', 'tags');
  if (name === 'the repeated words') return writeField(document, [...repeatedWordsPath], { exists: true, value: items });
  return { ...document, [name === 'another wording of a question' ? 'alternates' : name.startsWith('a tag') ? 'tags' : 'scriptureRefs']: items };
}
