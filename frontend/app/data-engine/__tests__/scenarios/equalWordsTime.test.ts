/** @jest-environment node */
import { DeviceWorld, type WorldDevice } from '@test-utils/deviceWorld';

import type { ManagedEditor } from '@/data-engine/engine';
import type { RowFieldStamp } from '@/data-engine/rowFieldAutosave';
import type { DocumentData, ResourceRef } from '@/data-engine/types';

/** BUG-20261204-equal-words-rule-asks-about-own-later-edit: the same words on two devices in one moment, then one of them goes on. */
const day = '2026-11-12T12:00:00.000Z';
const common = { userId: 'owner', createdAt: day, updatedAt: day };
interface Field { name: string; ref: ResourceRef; opening: DocumentData; stamp: RowFieldStamp['field']; rowId: string; root: string; leaf: string }
const council = { ...common, title: 'Council', status: 'preparing', date: day, topics: [{ id: 'topic', title: 'Opening', summary: 'Opening', kind: 'decision', questions: [], options: [] }] };
const group = { ...common, title: 'Group', status: 'draft', templates: [{ id: 'block', type: 'topic', title: 'Opening', status: 'draft', content: 'Opening', createdAt: day, updatedAt: day }],
  flow: [{ id: 'step', templateId: 'block', order: 1, instanceTitle: 'Opening', instanceNotes: 'Opening' }] };
const sermon = { ...common, title: 'Sermon', verse: 'John 1:1', date: '2026-11-12', thoughts: [{ id: 'card', text: 'Opening', tags: [], date: day }] };
const row = (name: string, collection: string, opening: DocumentData, root: string, rowId: string, leaf: string, stamp: RowFieldStamp['field']): Field =>
  ({ name, ref: { collection, id: 'shared' }, opening, stamp, rowId, root, leaf });
const fields = [
  row('section title', 'councils', council, 'topics', 'topic', 'title', 'council-topic-title'),
  row('section summary', 'councils', council, 'topics', 'topic', 'summary', 'council-topic-summary'),
  row('block title', 'groups', group, 'templates', 'block', 'title', 'group-block-title'),
  row('step notes', 'groups', group, 'flow', 'step', 'instanceNotes', 'group-step-notes'),
  row('thought text', 'sermons', sermon, 'thoughts', 'card', 'text', 'thought-text'),
];
let world: DeviceWorld;
afterEach(() => world.dispose());
const read = ({ root, leaf }: Field, value: DocumentData | null) => (value![root] as DocumentData[])[0][leaf];
const type = (device: WorldDevice, editor: ManagedEditor, field: Field, words: string) => device.run(async () => {
  const shown = editor.getState().checkpoint;
  const rows = (shown.draft![field.root] as DocumentData[]).map(item => ({ ...item, [field.leaf]: words }));
  await editor.edit({ ...shown.draft!, [field.root]: rows }, shown, { field: field.stamp, rowId: field.rowId, time: device.clock.capture('owner') ?? null });
  await editor.save();
});

it.each(fields)('$name: the later edit of the second device is taken without a question', async field => {
  world = new DeviceWorld();
  await world.seed(field.ref, field.opening);
  const mac = await world.device('mac'), phone = await world.device('phone');
  const macEditor = await mac.open(field.ref), phoneEditor = await phone.open(field.ref);
  mac.goOffline();
  phone.goOffline();
  await type(mac, macEditor, field, 'Ask the team');
  await type(phone, phoneEditor, field, 'Ask the team');
  await mac.goOnline();
  await world.settle();
  await world.advance(65_000);
  await type(phone, phoneEditor, field, 'Call on Monday');
  await phone.goOnline();
  await world.settle();
  for (const device of [phone, mac]) await device.refresh(field.ref);
  await world.settle();
  expect(await world.questions()).toEqual([]);
  expect(read(field, (await world.snapshot(field.ref)).value)).toBe('Call on Monday');
});

/** One device whose clock was never checked against the server: going back to earlier words is still a new edit. */
it.each(fields)('$name: one device without a clock returns to earlier words and goes on, and is asked nothing', async field => {
  world = new DeviceWorld();
  await world.seed(field.ref, field.opening);
  const mac = await world.device('mac');
  const editor = await mac.open(field.ref);
  jest.spyOn(mac.clock, 'capture').mockReturnValue(undefined);
  mac.goOffline();
  for (const words of ['Monday', 'Tuesday', 'Monday', 'Tuesday', 'Wednesday']) { await type(mac, editor, field, words); await world.advance(1500); }
  await mac.goOnline();
  await world.settle();
  await mac.refresh(field.ref);
  expect(await world.questions()).toEqual([]);
  expect(read(field, (await world.snapshot(field.ref)).value)).toBe('Wednesday');
});
