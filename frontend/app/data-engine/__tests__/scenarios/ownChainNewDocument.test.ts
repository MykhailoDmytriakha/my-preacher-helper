/** @jest-environment node */
import { DeviceWorld, type WorldDevice } from '@test-utils/deviceWorld';

import type { ManagedEditor } from '@/data-engine/engine';
import type { RowFieldStamp } from '@/data-engine/rowFieldAutosave';
import type { DocumentData, ResourceRef } from '@/data-engine/types';

/**
 * ONE PERSON, ONE DEVICE: a document is created without the network and one field of one row is changed again and again.
 * Every edit follows the one before it, so the server takes the whole queue and asks nothing. This holds for every row
 * field, and a second device that changes the same field meanwhile is still asked about, never replaced in silence.
 */
const day = '2026-11-12T12:00:00.000Z';
const common = { userId: 'owner', createdAt: day, updatedAt: day };
const lists = { introduction: [], main: ['card'], conclusion: [], ambiguous: [] };
const church = { id: 'church', name: 'Church', city: 'City' };
const point = { id: 'point', text: 'Point', subPoints: [{ id: 'child', text: 'Sub-point', position: 1000 }] };
const initial: Record<string, DocumentData> = {
  sermons: { ...common, title: 'Sermon', verse: 'John 1:1', date: '2026-11-12', structure: lists, thoughtsBySection: lists,
    thoughts: [{ id: 'card', text: 'Thought', tags: [], date: '2026-12-07', outlinePointId: 'point' }],
    outline: { introduction: [], main: [point], conclusion: [] },
    preachDates: [{ id: 'day', createdAt: day, date: '2026-12-20', status: 'planned', audience: 'Audience', notes: 'Notes', church }] },
  groups: { ...common, title: 'Group', status: 'draft',
    templates: [{ id: 'block', type: 'topic', title: 'Block', status: 'draft', content: 'Words', createdAt: day, updatedAt: day }],
    flow: [{ id: 'step', templateId: 'block', order: 1, instanceTitle: 'Step', instanceNotes: 'Notes', durationMin: 5 }] },
  councils: { ...common, title: 'Council', status: 'preparing', date: day,
    topics: [{ id: 'topic', title: 'Topic', summary: 'Summary', kind: 'decision', questions: [], options: [] }] },
  planTemplates: { ...common, name: 'Template', structure: { introduction: [], main: [point], conclusion: [] } },
};

type Detail = 'notes' | 'audience' | 'church' | 'churchCity';
interface Field {
  name: string; collection: string; rowId: string; path: string;
  stamp?: RowFieldStamp['field'];
  /** Preaching dates are edited in their own form, which names the field. */
  detail?: Detail;
  at(index: number): (value: DocumentData) => DocumentData;
  read(value: DocumentData): unknown;
}

function rowField(name: string, collection: string, root: string, rowId: string, leaf: string, stamp: RowFieldStamp['field'],
  value: (index: number) => DocumentData[string] = index => `Words ${index}`, path = leaf): Field {
  return { name, collection, rowId, stamp, path: `${root}.id:${rowId}.${path}`,
    at: index => document => ({ ...document, [root]: (document[root] as DocumentData[]).map(row => ({ ...row, [leaf]: value(index) })) }),
    read: document => (document[root] as DocumentData[])[0][leaf] ?? false };
}
function pointTitle(name: string, collection: string, root: 'outline' | 'structure', child = false): Field {
  const parent = (document: DocumentData) => (document[root] as { main: (typeof point)[] }).main[0];
  const target = (document: DocumentData) => child ? parent(document).subPoints[0] : parent(document);
  return { name, collection, rowId: child ? 'child' : 'point', stamp: 'outline-title',
    path: `${root}.main.id:point${child ? '.subPoints.id:child' : ''}.text`,
    at: index => document => {
      const changed = { ...target(document), text: `Point ${index}` };
      const main = [child ? { ...parent(document), subPoints: [changed] } : changed];
      return { ...document, [root]: { ...(document[root] as DocumentData), main } };
    },
    read: document => target(document).text };
}
function dateField(name: string, detail: Detail, leaf: string, value?: (index: number) => DocumentData[string], path = leaf): Field {
  return { ...rowField(name, 'sermons', 'preachDates', 'day', leaf, 'preach-date-notes', value, path), stamp: undefined, detail };
}
const city = dateField('the city of a preaching date', 'churchCity', 'church', index => ({ ...church, city: `City ${index}` }), 'church.city');
const otherChurch = dateField('the church of a preaching date', 'church', 'church', index => ({ id: `church-${index}`, name: `Church ${index}`, city: `City ${index}` }));
const fields: Field[] = [
  rowField('the text of a thought', 'sermons', 'thoughts', 'card', 'text', 'thought-text'),
  rowField('the lock of a thought', 'sermons', 'thoughts', 'card', 'isLocked', 'thought-lock', index => index % 2 === 1),
  pointTitle('the title of a point', 'sermons', 'outline'),
  pointTitle('the title of a sub-point', 'sermons', 'outline', true),
  dateField('the notes of a preaching date', 'notes', 'notes'),
  dateField('the audience of a preaching date', 'audience', 'audience'),
  city, otherChurch,
  pointTitle('the title of a template point', 'planTemplates', 'structure'),
  pointTitle('the title of a template sub-point', 'planTemplates', 'structure', true),
  rowField('the title of a block', 'groups', 'templates', 'block', 'title', 'group-block-title'),
  rowField('the content of a block', 'groups', 'templates', 'block', 'content', 'group-block-content'),
  rowField('the status of a block', 'groups', 'templates', 'block', 'status', 'group-block-status', index => index % 2 ? 'filled' : 'draft'),
  rowField('the title of a step', 'groups', 'flow', 'step', 'instanceTitle', 'group-step-title'),
  rowField('the notes of a step', 'groups', 'flow', 'step', 'instanceNotes', 'group-step-notes'),
  rowField('the duration of a step', 'groups', 'flow', 'step', 'durationMin', 'group-step-duration', index => 10 + index),
  rowField('the title of a council section', 'councils', 'topics', 'topic', 'title', 'council-topic-title'),
  rowField('the summary of a council section', 'councils', 'topics', 'topic', 'summary', 'council-topic-summary'),
  rowField('the outcome of a council section', 'councils', 'topics', 'topic', 'decision', 'council-topic-outcome', undefined, 'outcome'),
];

describe('one field of a new document, changed many times without the network', () => {
  let world: DeviceWorld;
  afterEach(() => { world?.dispose(); jest.restoreAllMocks(); });
  const ref = ({ collection }: Field): ResourceRef => ({ collection, id: 'new-document' });
  const saved = async (field: Field) => (await world.snapshot(ref(field))).value!;

  const write = (device: WorldDevice, editor: ManagedEditor, field: Field, index: number) => device.run(async () => {
    const time = device.clock.capture('owner') ?? null;
    if (field.detail) {
      const form = editor.form('preach-date:edit:day', [['preachDates']]);
      await form.begin();
      await form.update(field.at(index), { detail: field.detail, rowId: field.rowId });
      return form.save(undefined, time ? { rowId: field.rowId, time } : undefined);
    }
    const shown = editor.getState().checkpoint;
    await editor.edit(field.at(index)(shown.draft!), shown, { field: field.stamp!, rowId: field.rowId, time });
    return editor.save();
  });
  async function openNew(field: Field, edits: number) {
    world = new DeviceWorld();
    const mac = await world.device('mac');
    await mac.openList(field.collection);
    mac.goOffline();
    const editor = await mac.open(ref(field), true);
    await mac.save(ref(field), () => initial[field.collection]);
    for (let index = 1; index <= edits; index += 1) { await write(mac, editor, field, index); await world.advance(1500); }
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
      if (sent === answer) { typed = write(mac, editor, field, 5); for (let turn = 0; turn < 200; turn += 1) await Promise.resolve(); }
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
    const { mac, editor } = await openNew(field, 5);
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
    await write(phone, await phone.open(ref(field)), other, 8);
    await world.settle();
    const stored = other.read(await saved(field));
    network.mockRestore();
    await mac.goOnline();
    await world.settle();
    await mac.refresh(ref(field));
    return { mac, editor, stored };
  }
  // Nothing above may hide a real dispute, and the question is about the changed field alone.
  it.each(fields.flatMap(field => (['local', 'remote'] as const).map(choice => ({ ...field, choice }))))('$name: a change made on another device is asked about, and the answer "$choice" is what stays', async ({ choice, ...field }) => {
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
  // Point titles keep the older server rule: BUG-20261204-equal-value-is-taken-for-the-same-action-outside-row-text.
  it.each(fields.filter(field => field.stamp !== 'outline-title'))('$name: the queue returns to a value another device has chosen, and its choice is not replaced in silence', async field => {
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
