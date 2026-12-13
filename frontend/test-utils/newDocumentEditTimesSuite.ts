import { DeviceWorld, type WorldDevice } from '@test-utils/deviceWorld';
import { displacedWords, fields, formRowFields, initial, listFields, sermonFields, switchFields, typedFields, type Field } from '@test-utils/newDocumentFields';
import { shardOf } from '@test-utils/shard';
import { deliver, sameAsKnown, stories, storyDocument, write, type Step } from '@test-utils/twoDeviceStories';

import { editorIdentity } from '@/data-engine/editorIdentity';

import type { ManagedEditor } from '@/data-engine/engine';

/**
 * ONE PERSON, TWO DEVICES IN TURN: a document is created without the network and edited, then another device edits the
 * same field. The later edit stays and the earlier one goes to history, as in a document the server already knows. So
 * every case runs twice, on a new document and on an existing one, and both must end the same way.
 */
const all = [...fields, ...formRowFields, ...sermonFields, ...switchFields, ...listFields, ...typedFields];

/**
 * The suite is split over `count` files (`newDocumentEditTimes.test.ts`, `newDocumentEditTimes.2.test.ts`, ...): file `index` runs, of
 * every table of cases below, the rows `index, index + count, ...`. Together the files run every case once, under the same names.
 */
export function newDocumentEditTimesSuite(index: number, count: number) {
describe('edits of a new document are ordered by when the person made them', () => {
  const part = <T,>(items: readonly T[]) => shardOf(items, index, count);
  // A table with fewer rows than files leaves some files without a row: `it.each` refuses an empty table.
  const each = <T,>(rows: readonly T[]) => rows.length ? it.each(rows) : ((() => undefined) as unknown as ReturnType<typeof it.each>);
  let world: DeviceWorld;
  afterEach(() => { world?.dispose(); jest.restoreAllMocks(); });

  each(part(all).flatMap(field => stories.map(example => ({ ...example, field, subject: field.name }))))(
    '$subject: $name', async ({ field, steps, winner }) => {
      const { expected, ...result } = await sameAsKnown(field, 'created', steps);
      if (!field.ownRule && !field.fewValues) expect(result).toMatchObject({ questions: [], stored: expected(winner), shown: expected(winner), unsent: [] });
    });

  // Choosing the shown value again is a new choice. The same words typed again are not a new edit.
  const choices = ['thought-lock', 'thought-placement', 'group-block-status', 'group-step-duration', 'outline-title', 'council-topic-text'];
  each(part(fields))('$name: the shown value is chosen again after the other device edited', async field => {
    const { expected, ...result } = await sameAsKnown(field, 'created', [['mac edits', 1], ['mac delivers', 0], ['phone edits', 2], ['mac edits', 1], ['mac is online']]);
    if (!field.ownRule) expect(result).toMatchObject({ questions: [], stored: expected(choices.includes(field.stamp!) ? 1 : 2), unsent: [] });
  });

  // Without a time there is no order to know: the person is asked, and the other device's words stay until then.
  each(part(all))('$name: the first device has no time, the person is asked', async field => {
    const { expected, ...result } = await sameAsKnown(field, 'created', [['mac loses its clock'], ['mac edits', 1], ['mac edits', 2], ['mac delivers', 0],
      ['phone edits', 3], ['mac is online']]);
    if (field.ownRule !== 'merges' && !field.fewValues) expect(result).toMatchObject({ stored: expected(3), questions: [expect.objectContaining({ device: 'mac', kind: 'conflict' })], history: [] });
  });

  // A page opened again without the network continues the same queue under another editor, and has no time of its own.
  each(part(all))('$name: the page is opened again between two edits', async field => {
    const edits: Step[] = [['mac edits', 1], ['mac reloads'], ['mac edits', 2], ['mac delivers', 0]];
    await sameAsKnown(field, 'created', [...edits, ['phone edits', 3], ['mac is online']]);
    const { questions } = await sameAsKnown(field, 'created', [...edits, ['mac is online']]);
    if (!field.ownRule) expect(questions).toEqual([]);
  });

  each(part(sermonFields.filter(field => field.ownRule !== 'merges')).flatMap(field => (['local', 'remote'] as const).map(choice => ({ ...field, choice }))))(
    '$name: the first device has no time and the person chooses "$choice"', async ({ choice, ...field }) => {
      world = new DeviceWorld();
      const mac = await world.device('mac');
      await mac.openList(field.collection);
      jest.spyOn(mac.clock, 'capture').mockReturnValue(undefined);
      mac.goOffline();
      const editor = await mac.open(storyDocument(field), true);
      await mac.save(storyDocument(field), () => initial[field.collection]);
      for (const index of [1, 2]) await write(world, mac, field, index);
      await deliver(world, mac, 1);
      const phone = await world.device('phone');
      await phone.open(storyDocument(field));
      await write(world, phone, field, 3);
      await mac.goOnline();
      await world.settle();
      expect(await world.questions()).toEqual([expect.objectContaining({ device: 'mac', kind: 'conflict', fields: [field.path] })]);
      await mac.run(() => choice === 'local' ? editor.keepLocal() : editor.acceptRemote());
      if (mac.shown(storyDocument(field)).status.canSave) await mac.run(() => editor.save());
      await world.settle();
      const document = (await world.snapshot(storyDocument(field))).value!;
      expect(await world.questions()).toEqual([]);
      expect(field.read(document)).toEqual(field.read(field.at(choice === 'local' ? 2 : 3)(document)));
    });

  each(part(switchFields.filter(field => field.collection === 'councils')).flatMap(field => [false, true].map(existing => ({ ...field, existing }))))(
    '$name, the document existed: $existing: a section removed while the question is open cannot be changed', async ({ existing, ...field }) => {
      world = new DeviceWorld();
      if (existing) await world.seed(storyDocument(field), initial.councils);
      const mac = await world.device('mac');
      await mac.openList('councils');
      const opened = existing && await mac.open(storyDocument(field));
      mac.goOffline();
      const editor = opened || await mac.open(storyDocument(field), true);
      if (!existing) await mac.save(storyDocument(field), () => initial.councils);
      jest.spyOn(mac.clock, 'capture').mockReturnValue(undefined);
      for (const index of [1, 2]) await write(world, mac, field, index);
      if (!existing) await deliver(world, mac, 1);
      const phone = await world.device('phone');
      await phone.open(storyDocument(field));
      await write(world, phone, field, 3);
      await mac.goOnline();
      await world.settle();
      expect(await world.questions()).toEqual([expect.objectContaining({ device: 'mac', kind: 'conflict', fields: [field.path] })]);
      await phone.save(storyDocument(field), document => ({ ...document, topics: [] }));
      await mac.refresh(storyDocument(field));
      await expect(mac.run(() => editor.keepLocal())).rejects.toMatchObject({ code: 'topic-gone' });
    });

  const texts = all.filter(field => ['the text of a thought', 'the title of a group', 'the text of a note'].includes(field.name));
  const type = (device: WorldDevice, editor: ManagedEditor, field: Field, index: number) => {
    const shown = editor.getState().checkpoint, time = device.clock.capture('owner')!;
    return editor.edit(field.at(index)(shown.draft!), shown, field.typed ? { field: field.typed, time } : { field: field.stamp!, rowId: field.rowId, time });
  };
  const history = (field: Field) => displacedWords(world, storyDocument(field)).map(({ value }) => value);
  async function createOffline(device: WorldDevice, field: Field) {
    await device.openList(field.collection);
    device.goOffline();
    const editor = await device.open(storyDocument(field), true);
    await device.save(storyDocument(field), () => initial[field.collection]);
    return editor;
  }
  async function phoneEditsLast(mac: WorldDevice, field: Field) {
    const phone = await world.device('phone');
    await phone.open(storyDocument(field));
    await write(world, phone, field, 3);
    await mac.goOnline();
    await world.settle();
    expect(await world.questions()).toEqual([]);
    expect(field.read((await world.snapshot(storyDocument(field))).value!)).toBe('Words 3');
  }

  each(part(texts))('$name: typed while the previous Save was still being stored, the words keep their time', async field => {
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
    await deliver(world, mac, 1);
    expect(mac.shown(storyDocument(field)).status.canSave).toBe(false);
    await phoneEditsLast(mac, field);
    expect(history(field)).toEqual(['Words 1', 'Words 2']);
    expect(mac.engine.getPending()).toEqual([]);
  });

  // The page is closed before the first autosave, so the words and their time live only in the device's own draft.
  each(part(texts).flatMap(field => [true, false].map(created => ({ ...field, created }))))(
    '$name: recovered after a reload, the creation delivered before the Save: $created, the words keep their time', async ({ created, ...field }) => {
      world = new DeviceWorld();
      const mac = await world.device('mac');
      const editor = await createOffline(mac, field);
      await mac.run(() => type(mac, editor, field, 1));
      await world.advance(1500);
      await mac.reload();
      const [copy] = await mac.run(() => mac.engine.listRecoverable(storyDocument(field)));
      expect(field.read(copy.record.checkpoint.draft!)).toBe('Words 1');
      if (created) await deliver(world, mac, 1);
      const recovered = await mac.run(() => mac.engine.recoverEditor(storyDocument(field), editorIdentity('mac', storyDocument(field), 'default', 'recovered'), copy.id));
      await mac.run(() => recovered.save());
      if (!created) await deliver(world, mac, 1);
      await phoneEditsLast(mac, field);
      expect(history(field)).toEqual(['Words 1']);
    });
});
}
