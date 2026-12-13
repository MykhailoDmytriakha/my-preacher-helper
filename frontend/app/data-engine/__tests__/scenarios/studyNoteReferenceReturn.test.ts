/** @jest-environment node */
import { DeviceWorld, type WorldDevice } from '@test-utils/deviceWorld';
import { everyField, fieldResource, openField, seedField, writeEdit } from '@test-utils/newDocumentFields';

import type { DataCommand, DocumentData } from '@/data-engine/types';

/**
 * BUG-20261204-equal-value-is-taken-for-the-same-action-outside-row-text, the Scripture of a NOTE. The device has no clock, so no time orders
 * its edit against another device's. The phone changes a reference and returns it to what the Mac saw; the stored value then equals the Mac's
 * opening, but the row has moved on since the Mac saw it: the person is asked, and the Mac's own queue is never asked about itself.
 */
const found = everyField.find(item => item.name === 'a Scripture reference of a note')!;
const field = { ...found, opening: found.at(0)(found.opening!) };
const ref = fieldResource(field);
let world: DeviceWorld;
afterEach(() => { world?.dispose(); jest.restoreAllMocks(); });

async function start() {
  world = new DeviceWorld();
  await seedField(world, field);
  const mac = await world.device('mac'), phone = await world.device('phone');
  const editors = { mac: await openField(world, mac, field), phone: await openField(world, phone, field) };
  for (const device of [mac, phone]) jest.spyOn(device.clock, 'capture').mockReturnValue(undefined);
  return { mac, phone, editors };
}
const edit = async (device: WorldDevice, index: number) => {
  await writeEdit(device, device.editors.get(`${ref.collection}/${ref.id}`)!, field, index);
  await world.settle();
  await world.advance(65_000);
};
const stored = async () => field.read((await world.snapshot(ref)).value!);
const reconnect = async (mac: WorldDevice) => { await mac.goOnline(); await world.settle(); await mac.refresh(ref); await world.settle(); };
/** What the phone does while the Mac is away: a change and its return. */
async function phoneReturns(mac: WorldDevice, phone: WorldDevice) {
  mac.goOffline();
  await edit(phone, 2);
  await edit(mac, 1);
  await edit(mac, 3);
  await edit(phone, 0);
}
const withoutPredecessors = (mac: WorldDevice) => {
  const send = mac.transport.send.bind(mac.transport);
  mac.transport.send = command => { const { studyNoteReferencePredecessors: _own, ...rest } = command as DataCommand & { studyNoteReferencePredecessors?: string[] }; return send(rest as DataCommand); };
};

it('asks about the return of the other device instead of replacing it in silence', async () => {
  const { mac, phone } = await start();
  const opening = await stored();
  await phoneReturns(mac, phone);
  expect(await stored()).toEqual(opening);
  await reconnect(mac);
  expect({ stored: await stored(), questions: (await world.questions()).map(({ device, kind }) => `${device}: ${kind}`) })
    .toEqual({ stored: opening, questions: ['mac: conflict'] });
});

it('judges a request of an older page as before', async () => {
  const { mac, phone } = await start();
  await phoneReturns(mac, phone);
  withoutPredecessors(mac);
  await reconnect(mac);
  expect({ stored: await stored(), questions: await world.questions() }).toEqual({ stored: 4, questions: [] });
});

it('judges a row whose saved proof names no request as before', async () => {
  const { mac, phone } = await start();
  await phoneReturns(mac, phone);
  const path = `${ref.collection}/${ref.id}`, raw = world.server.documents.get(path)!;
  const meta = raw._dataEngine as DocumentData, times = meta.studyNoteReferenceActionTimes as Record<string, DocumentData>;
  const old = Object.fromEntries(Object.entries(times).map(([id, { operationId: _removed, ...proof }]) => [id, proof]));
  world.server.documents.set(path, { ...raw, _dataEngine: { ...meta, studyNoteReferenceActionTimes: old } });
  await reconnect(mac);
  expect({ stored: await stored(), questions: await world.questions() }).toEqual({ stored: 4, questions: [] });
});

describe('the own queue of the Mac is never asked about itself', () => {
  it('nine edits in a row without the network', async () => {
    const { mac } = await start();
    mac.goOffline();
    for (let index = 1; index <= 9; index += 1) await edit(mac, index);
    await reconnect(mac);
    expect({ stored: await stored(), questions: await world.questions() }).toEqual({ stored: 10, questions: [] });
  });

  it.each([1, 2, 3, 4])('words typed while answer %s of the queue is on its way', async answer => {
    const { mac } = await start();
    mac.goOffline();
    for (let index = 1; index <= 4; index += 1) await edit(mac, index);
    const send = mac.transport.send.bind(mac.transport);
    let sent = 0;
    let typed: Promise<void> | undefined;
    jest.spyOn(mac.transport, 'send').mockImplementation(async command => {
      const result = await send(command);
      sent += 1;
      if (sent === answer) { typed = writeEdit(mac, mac.editors.get(`${ref.collection}/${ref.id}`)!, field, 5); for (let turn = 0; turn < 200; turn += 1) await Promise.resolve(); }
      return result;
    });
    await reconnect(mac);
    await typed;
    await world.settle();
    await mac.refresh(ref);
    expect({ stored: await stored(), questions: await world.questions() }).toEqual({ stored: 6, questions: [] });
  });

  it('a Save whose answer was lost', async () => {
    const { mac } = await start();
    mac.goOffline();
    for (let index = 1; index <= 4; index += 1) await edit(mac, index);
    const send = mac.transport.send.bind(mac.transport);
    let lost = false;
    jest.spyOn(mac.transport, 'send').mockImplementation(async command => {
      const result = await send(command);
      if (!lost && sentOnce(command)) { lost = true; throw new TypeError('Failed to fetch'); }
      return result;
    });
    await mac.goOnline();
    await world.settle();
    await world.advance(65_000);
    await mac.goOnline();
    await world.settle();
    await edit(mac, 5);
    await mac.refresh(ref);
    await world.settle();
    expect({ stored: await stored(), questions: await world.questions() }).toEqual({ stored: 6, questions: [] });
  });
});
const sentOnce = (command: DataCommand) => command.kind === 'update';
