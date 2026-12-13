/** @jest-environment node */
import { DeviceWorld, type WorldDevice } from '@test-utils/deviceWorld';
import { displacedWords, fields, formRowFields, initial, listFields, sermonFields, switchFields, typedFields, writeEdit, type Field } from '@test-utils/newDocumentFields';

import { editorIdentity } from '@/data-engine/editorIdentity';

import type { ManagedEditor } from '@/data-engine/engine';
import type { ResourceRef } from '@/data-engine/types';

/**
 * ONE PERSON, TWO DEVICES IN TURN: a document is created without the network and edited, then another device edits the
 * same field. The later edit stays and the earlier one goes to history, as in a document the server already knows. So
 * every case runs twice, on a new document and on an existing one, and both must end the same way.
 */
const all = [...fields, ...formRowFields, ...sermonFields, ...switchFields, ...listFields, ...typedFields];
describe('edits of a new document are ordered by when the person made them', () => {
  let world: DeviceWorld;
  afterEach(() => { world?.dispose(); jest.restoreAllMocks(); });
  const ref = ({ collection }: Field): ResourceRef => ({ collection, id: 'new-document' });

  async function write(device: WorldDevice, field: Field, index: number) {
    await writeEdit(device, device.editors.get(`${field.collection}/new-document`)!, field, index);
    await world.advance(1500);
  }
  /** The network is back for `commands` commands and gone again. `lost`: the last of them arrives, its answer does not. */
  async function deliver(device: WorldDevice, commands: number, lost: boolean) {
    if (!commands) return;
    const send = device.transport.send.bind(device.transport);
    let sent = 0;
    const network = jest.spyOn(device.transport, 'send').mockImplementation(async command => {
      if (sent === commands) throw new TypeError('Failed to fetch');
      sent += 1;
      const answer = await send(command);
      if (lost && sent === commands) throw new TypeError('Failed to fetch');
      return answer;
    });
    await device.goOnline();
    await world.settle();
    device.goOffline();
    network.mockRestore();
  }

  type Step = ['mac edits' | 'phone edits', number] | ['mac delivers' | 'mac delivers, the last answer is lost', number]
    | ['mac loses its clock' | 'mac reloads' | 'mac is online' | 'phone is offline' | 'phone is online'];
  /** `mac delivers n`: the creation, if there was one, and n edits. */
  async function play(field: Field, existing: boolean, steps: readonly Step[]) {
    world = new DeviceWorld();
    if (existing) await world.seed(ref(field), initial[field.collection]);
    const mac = await world.device('mac');
    await mac.openList(field.collection);
    if (existing) await mac.open(ref(field));
    mac.goOffline();
    if (!existing) {
      await mac.open(ref(field), true);
      await mac.save(ref(field), () => initial[field.collection]);
    }
    let phone: WorldDevice | undefined;
    const openPhone = async () => {
      if (!phone) { phone = await world.device('phone'); await phone.open(ref(field)); }
      return phone;
    };
    const online = async (device: WorldDevice) => { await device.goOnline(); await world.settle(); await device.refresh(ref(field)); };
    for (const [step, value = 0] of steps) {
      if (step === 'mac edits') await write(mac, field, value);
      else if (step === 'phone edits') await write(await openPhone(), field, value);
      else if (step === 'mac is online') await online(mac);
      else if (step === 'phone is online') await online(phone!);
      else if (step === 'phone is offline') (await openPhone()).goOffline();
      else if (step === 'mac loses its clock') jest.spyOn(mac.clock, 'capture').mockReturnValue(undefined);
      else if (step === 'mac reloads') { await mac.reload(); await mac.open(ref(field)); }
      else await deliver(mac, existing ? value : value + 1, step !== 'mac delivers');
    }
    await world.settle();
    const document = (await world.snapshot(ref(field))).value!;
    const result = {
      stored: field.read(document),
      questions: await world.questions(),
      shown: field.read(mac.shown(ref(field)).draft!),
      history: displacedWords(world, ref(field)),
      unsent: mac.engine.getPending().map(entry => entry.state),
    };
    world.dispose();
    return { ...result, document };
  }
  async function both(field: Field, steps: readonly Step[]) {
    const { document, ...created } = await play(field, false, steps);
    const { document: _existing, ...existing } = await play(field, true, steps);
    expect(created).toEqual(existing);
    return { ...created, expected: (index: number) => field.read(field.at(index)(document)) };
  }

  const cases: { name: string; steps: Step[]; winner: number }[] = [
    { name: 'the other device edits after all of them', winner: 3,
      steps: [['mac edits', 1], ['mac edits', 2], ['mac delivers', 0], ['phone edits', 3], ['mac is online']] },
    { name: 'the other device edits after all of them, one had arrived', winner: 3,
      steps: [['mac edits', 1], ['mac edits', 2], ['mac edits', 4], ['mac delivers', 1], ['phone edits', 3], ['mac is online']] },
    { name: 'the other device edits between two of them', winner: 2,
      steps: [['mac edits', 1], ['mac delivers', 0], ['phone edits', 3], ['mac edits', 2], ['mac is online']] },
    { name: 'the other device edits between two of them, the answer to the creation was lost', winner: 5,
      steps: [['mac edits', 1], ['mac delivers, the last answer is lost', 0], ['phone edits', 3], ['mac edits', 2], ['mac edits', 5], ['mac is online']] },
    { name: 'the earlier edit of the other device arrives last', winner: 2,
      steps: [['mac edits', 1], ['mac delivers', 0], ['phone is offline'], ['phone edits', 3], ['mac edits', 2], ['mac is online'], ['phone is online']] },
    { name: 'the first device is reloaded before its edits are delivered', winner: 3,
      steps: [['mac edits', 1], ['mac edits', 2], ['mac reloads'], ['mac delivers', 0], ['phone edits', 3], ['mac is online']] },
    { name: 'the first device edits last and is reloaded before delivery', winner: 2,
      steps: [['mac edits', 1], ['mac delivers', 0], ['phone edits', 3], ['mac edits', 2], ['mac reloads'], ['mac is online']] },
    { name: 'the first device returns to its own earlier words after the other device edited', winner: 1,
      steps: [['mac edits', 1], ['mac delivers', 0], ['phone edits', 3], ['mac edits', 2], ['mac edits', 1], ['mac is online']] },
    { name: 'one device alone, reloaded between its edits', winner: 5,
      steps: [['mac edits', 1], ['mac edits', 2], ['mac reloads'], ['mac edits', 5], ['mac is online']] },
  ];
  it.each(all.flatMap(field => cases.map(example => ({ ...example, field, subject: field.name }))))(
    '$subject: $name', async ({ field, steps, winner }) => {
      const { expected, ...result } = await both(field, steps);
      if (!field.ownRule && !field.fewValues) expect(result).toMatchObject({ questions: [], stored: expected(winner), shown: expected(winner), unsent: [] });
    });

  // Choosing the shown value again is a new choice. The same words typed again are not a new edit.
  const choices = ['thought-lock', 'thought-placement', 'group-block-status', 'group-step-duration', 'outline-title'];
  it.each(fields)('$name: the shown value is chosen again after the other device edited', async field => {
    const { expected, ...result } = await both(field, [['mac edits', 1], ['mac delivers', 0], ['phone edits', 2], ['mac edits', 1], ['mac is online']]);
    if (!field.ownRule) expect(result).toMatchObject({ questions: [], stored: expected(choices.includes(field.stamp!) ? 1 : 2), unsent: [] });
  });

  // Without a time there is no order to know: the person is asked, and the other device's words stay until then.
  it.each(all)('$name: the first device has no time, the person is asked', async field => {
    const { expected, ...result } = await both(field, [['mac loses its clock'], ['mac edits', 1], ['mac edits', 2], ['mac delivers', 0],
      ['phone edits', 3], ['mac is online']]);
    if (field.ownRule !== 'merges' && !field.fewValues) expect(result).toMatchObject({ stored: expected(3), questions: [expect.objectContaining({ device: 'mac', kind: 'conflict' })], history: [] });
  });

  it.each(sermonFields.filter(field => field.ownRule !== 'merges').flatMap(field => (['local', 'remote'] as const).map(choice => ({ ...field, choice }))))(
    '$name: the first device has no time and the person chooses "$choice"', async ({ choice, ...field }) => {
      world = new DeviceWorld();
      const mac = await world.device('mac');
      await mac.openList(field.collection);
      jest.spyOn(mac.clock, 'capture').mockReturnValue(undefined);
      mac.goOffline();
      const editor = await mac.open(ref(field), true);
      await mac.save(ref(field), () => initial[field.collection]);
      for (const index of [1, 2]) await write(mac, field, index);
      await deliver(mac, 1, false);
      const phone = await world.device('phone');
      await phone.open(ref(field));
      await write(phone, field, 3);
      await mac.goOnline();
      await world.settle();
      expect(await world.questions()).toEqual([expect.objectContaining({ device: 'mac', kind: 'conflict', fields: [field.path] })]);
      await mac.run(() => choice === 'local' ? editor.keepLocal() : editor.acceptRemote());
      if (mac.shown(ref(field)).status.canSave) await mac.run(() => editor.save());
      await world.settle();
      const document = (await world.snapshot(ref(field))).value!;
      expect(await world.questions()).toEqual([]);
      expect(field.read(document)).toEqual(field.read(field.at(choice === 'local' ? 2 : 3)(document)));
    });

  it.each(switchFields.filter(field => field.collection === 'councils').flatMap(field => [false, true].map(existing => ({ ...field, existing }))))(
    '$name, the document existed: $existing: a section removed while the question is open cannot be changed', async ({ existing, ...field }) => {
      world = new DeviceWorld();
      if (existing) await world.seed(ref(field), initial.councils);
      const mac = await world.device('mac');
      await mac.openList('councils');
      const opened = existing && await mac.open(ref(field));
      mac.goOffline();
      const editor = opened || await mac.open(ref(field), true);
      if (!existing) await mac.save(ref(field), () => initial.councils);
      jest.spyOn(mac.clock, 'capture').mockReturnValue(undefined);
      for (const index of [1, 2]) await write(mac, field, index);
      if (!existing) await deliver(mac, 1, false);
      const phone = await world.device('phone');
      await phone.open(ref(field));
      await write(phone, field, 3);
      await mac.goOnline();
      await world.settle();
      expect(await world.questions()).toEqual([expect.objectContaining({ device: 'mac', kind: 'conflict', fields: [field.path] })]);
      await phone.save(ref(field), document => ({ ...document, topics: [] }));
      await mac.refresh(ref(field));
      await expect(mac.run(() => editor.keepLocal())).rejects.toMatchObject({ code: 'topic-gone' });
    });

  const texts = all.filter(field => ['the text of a thought', 'the title of a group', 'the text of a note'].includes(field.name));
  const type = (device: WorldDevice, editor: ManagedEditor, field: Field, index: number) => {
    const shown = editor.getState().checkpoint, time = device.clock.capture('owner')!;
    return editor.edit(field.at(index)(shown.draft!), shown, field.typed ? { field: field.typed, time } : { field: field.stamp!, rowId: field.rowId, time });
  };
  const history = (field: Field) => displacedWords(world, ref(field)).map(({ value }) => value);
  async function createOffline(device: WorldDevice, field: Field) {
    await device.openList(field.collection);
    device.goOffline();
    const editor = await device.open(ref(field), true);
    await device.save(ref(field), () => initial[field.collection]);
    return editor;
  }
  async function phoneEditsLast(mac: WorldDevice, field: Field) {
    const phone = await world.device('phone');
    await phone.open(ref(field));
    await write(phone, field, 3);
    await mac.goOnline();
    await world.settle();
    expect(await world.questions()).toEqual([]);
    expect(field.read((await world.snapshot(ref(field))).value!)).toBe('Words 3');
  }

  it.each(texts)('$name: typed while the previous Save was still being stored, the words keep their time', async field => {
    world = new DeviceWorld();
    const mac = await world.device('mac');
    const editor = await createOffline(mac, field);
    await mac.run(async () => {
      await type(mac, editor, field, 1);
      const storing = editor.save();
      const later = type(mac, editor, field, 2);
      await Promise.all([storing, later]);
      await editor.save();
    });
    await world.advance(1500);
    await deliver(mac, 1, false);
    expect(mac.shown(ref(field)).status.canSave).toBe(false);
    await phoneEditsLast(mac, field);
    expect(history(field)).toEqual(['Words 1', 'Words 2']);
    expect(mac.engine.getPending()).toEqual([]);
  });

  // The page is closed before the first autosave, so the words and their time live only in the device's own draft.
  it.each(texts.flatMap(field => [true, false].map(created => ({ ...field, created }))))(
    '$name: recovered after a reload, the creation delivered before the Save: $created, the words keep their time', async ({ created, ...field }) => {
      world = new DeviceWorld();
      const mac = await world.device('mac');
      const editor = await createOffline(mac, field);
      await mac.run(() => type(mac, editor, field, 1));
      await world.advance(1500);
      await mac.reload();
      const [copy] = await mac.run(() => mac.engine.listRecoverable(ref(field)));
      expect(field.read(copy.record.checkpoint.draft!)).toBe('Words 1');
      if (created) await deliver(mac, 1, false);
      const recovered = await mac.run(() => mac.engine.recoverEditor(ref(field), editorIdentity('mac', ref(field), 'default', 'recovered'), copy.id));
      await mac.run(() => recovered.save());
      if (!created) await deliver(mac, 1, false);
      await phoneEditsLast(mac, field);
      expect(history(field)).toEqual(['Words 1']);
    });
});
