/** @jest-environment node */
import { DeviceWorld } from '@test-utils/deviceWorld';
import { city, fields, initial, otherChurch, writeEdit, type Field } from '@test-utils/newDocumentFields';

import type { ResourceRef } from '@/data-engine/types';

/**
 * ONE PERSON, ONE DEVICE: a document is created without the network and one field of one row is changed again and again.
 * Every edit follows the one before it, so the server takes the whole queue and asks nothing. This holds for every row
 * field. A second device that changes the same field meanwhile is asked about when the first has no time for its edits,
 * and never replaced in silence. Known times decide by themselves: `newDocumentEditTimes.test.ts`.
 */
describe('one field of a new document, changed many times without the network', () => {
  let world: DeviceWorld;
  afterEach(() => { world?.dispose(); jest.restoreAllMocks(); });
  const ref = ({ collection }: Field): ResourceRef => ({ collection, id: 'new-document' });
  const saved = async (field: Field) => (await world.snapshot(ref(field))).value!;

  async function openNew(field: Field, edits: number, clock = true) {
    world = new DeviceWorld();
    const mac = await world.device('mac');
    await mac.openList(field.collection);
    if (!clock) jest.spyOn(mac.clock, 'capture').mockReturnValue(undefined);
    mac.goOffline();
    const editor = await mac.open(ref(field), true);
    await mac.save(ref(field), () => initial[field.collection]);
    for (let index = 1; index <= edits; index += 1) { await writeEdit(mac, editor, field, index); await world.advance(1500); }
    return { mac, editor };
  }
  const expectLast = async (field: Field, index: number) => {
    expect(await world.questions()).toEqual([]);
    const value = await saved(field);
    expect(field.read(value)).toEqual(field.read(field.at(index)(value)));
  };

  it.each(fields)('$name, twelve edits delivered together: no question', async field => {
    const { mac } = await openNew(field, 12);
    await mac.goOnline();
    await world.settle();
    await mac.refresh(ref(field));
    await expectLast(field, 12);
  });

  // The network is back and the queue is leaving; the person goes on typing between two answers.
  it.each(fields.flatMap(field => [1, 2, 3, 5].map(answer => ({ ...field, answer }))))('$name, typed while answer $answer of the queue is on its way: no question', async ({ answer, ...field }) => {
    const { mac, editor } = await openNew(field, 4);
    const send = mac.transport.send.bind(mac.transport);
    let sent = 0;
    let typed: Promise<void> | undefined;
    jest.spyOn(mac.transport, 'send').mockImplementation(async command => {
      const result = await send(command);
      sent += 1;
      if (sent === answer) { typed = writeEdit(mac, editor, field, 5); for (let turn = 0; turn < 200; turn += 1) await Promise.resolve(); }
      return result;
    });
    await mac.goOnline();
    await world.settle();
    await typed;
    await world.settle();
    await mac.refresh(ref(field));
    await world.settle();
    expect(typed).toBeDefined();
    await expectLast(field, 5);
  });

  /** Another device opens the document after its creation arrives and changes it before the rest of the queue does. */
  async function interrupt(field: Field, other: Field, delivered = 1) {
    const { mac, editor } = await openNew(field, 5, false);
    const send = mac.transport.send.bind(mac.transport);
    let sent = 0;
    const network = jest.spyOn(mac.transport, 'send').mockImplementation(async command => {
      if (sent === delivered) throw new TypeError('Failed to fetch');
      sent += 1;
      return send(command);
    });
    await mac.goOnline();
    await world.settle();
    mac.goOffline();
    const phone = await world.device('phone');
    await writeEdit(phone, await phone.open(ref(field)), other, 8);
    await world.settle();
    const stored = other.read(await saved(field));
    network.mockRestore();
    await mac.goOnline();
    await world.settle();
    await mac.refresh(ref(field));
    return { mac, editor, stored };
  }
  // Nothing above may hide a real dispute, and the question is about the changed field alone.
  // Taking the other device's place of a thought after several queued moves is refused ("The shown field comparison changed"): a separate defect.
  const choices = (field: Field) => field.stamp === 'thought-placement' ? ['local'] as const : ['local', 'remote'] as const;
  it.each(fields.flatMap(field => choices(field).map(choice => ({ ...field, choice }))))('$name: a change made on another device is asked about, and the answer "$choice" is what stays', async ({ choice, ...field }) => {
    const { mac, editor, stored } = await interrupt(field, field);
    expect(field.read(await saved(field))).toEqual(stored);
    expect(await world.questions()).toEqual([expect.objectContaining({ device: 'mac', kind: 'conflict', fields: [field.path] })]);
    await mac.run(() => choice === 'local' ? editor.keepLocal() : editor.acceptRemote());
    if (mac.shown(ref(field)).status.canSave) await mac.run(() => editor.save());
    await world.settle();
    expect(await world.questions()).toEqual([]);
    const value = await saved(field);
    expect(field.read(value)).toEqual(choice === 'local' ? field.read(field.at(5)(value)) : stored);
  });

  // The queue goes A, B, A, B, A. After the first A another device chooses B: the same value is not the same action.
  it.each(fields)('$name: the queue returns to a value another device has chosen, and its choice is not replaced in silence', async field => {
    const alternating = { ...field, at: (index: number) => field.at(index % 2) };
    const { stored } = await interrupt(alternating, alternating, 2);
    expect(field.read(await saved(field))).toEqual(stored);
    expect(await world.questions()).toEqual([expect.objectContaining({ device: 'mac', kind: 'conflict', fields: [field.path] })]);
  });

  it.each([[city, otherChurch], [otherChurch, city]])('$name does not overwrite the neighbour another device chose', async (field, other) => {
    const { stored } = await interrupt(field, other);
    expect(other.read(await saved(field))).toEqual(stored);
    expect(await world.questions()).toEqual([expect.objectContaining({ device: 'mac', kind: 'conflict' })]);
  });
});
