/** @jest-environment node */
import { DeviceWorld } from '@test-utils/deviceWorld';

import { keptRowCopy } from '../../editedRowGone';
import { describeManualSync, describeSync } from '../../status';

import type { ManualPath } from '../../manualScope';
import type { DocumentData } from '../../types';

const date = '2026-11-12T12:00:00.000Z';
const base = { userId: 'owner', createdAt: date, updatedAt: date };
const basis = (id: string, title: string) => ({ id, title, text: `Text of ${title}`, scriptureRefs: ['John 1:1'] });
const theme = (...bases: DocumentData[]) => ({ ...base, title: 'Theme', rank: 1000, groups: [], bases });
const point = { id: 'point', text: 'Begin here', subPoints: [] };
const talk = (...preachDates: DocumentData[]) => ({ ...base, title: 'Sermon', date, verse: 'John 1:1', outline: { introduction: [point], main: [], conclusion: [] }, thoughts: [], preachDates });
const preachDay = (notes: string) => ({ id: 'first', date: '2026-12-20', status: 'planned', church: { id: 'c1', name: 'Grace', city: '' }, notes, createdAt: date });

/**
 * A window answers with the fields it selects. When the other device deleted the row that window was editing, its «use saved version»
 * keeps the window's words as a copy of their own, exactly as the status promised; a window that does not select the row keeps nothing
 * for it and promises nothing.
 */
interface Place { name: string; collection: string; initial: DocumentData; selection: ManualPath[]; words: (draft: DocumentData, words: string) => DocumentData;
  deleted: (draft: DocumentData) => DocumentData; list: string }
const places: Place[] = [
  { name: 'basis of a theme', collection: 'hardQuestionThemes', list: 'bases', initial: theme(basis('b1', 'First'), basis('b2', 'Second')),
    selection: ['title', 'label', 'text', 'scriptureRefs'].map(field => ['bases', { id: 'b1' }, field]),
    words: (draft, words) => ({ ...draft, bases: (draft.bases as DocumentData[]).map(item => item.id === 'b1' ? { ...item, title: words } : item) }),
    deleted: draft => ({ ...draft, bases: (draft.bases as DocumentData[]).filter(item => item.id !== 'b1') }) },
  { name: 'preaching date', collection: 'sermons', list: 'preachDates', initial: talk(preachDay('Opening')), selection: [['preachDates'], ['isPreached']],
    words: (draft, words) => ({ ...draft, preachDates: (draft.preachDates as DocumentData[]).map(item => ({ ...item, notes: words })) }),
    deleted: draft => ({ ...draft, preachDates: [] }) },
];

let world: DeviceWorld;
afterEach(() => world?.dispose());

async function reach(place: Place, selection: ManualPath[]) {
  const ref = { collection: place.collection, id: 'one' };
  world = new DeviceWorld();
  await world.seed(ref, place.initial);
  const mac = await world.device('mac'), phone = await world.device('phone');
  const editor = await mac.open(ref), other = await phone.open(ref);
  const form = editor.form('window', selection);
  await mac.run(() => form.begin());
  mac.goOffline();
  await mac.run(async () => {
    await form.update(current => place.words(current, 'Words B'));
    await form.save(undefined, { documentMetadata: { time: null } });
  });
  await world.settle();
  const seen = other.getState().checkpoint;
  await phone.run(async () => { await other.edit(place.deleted(seen.draft!), seen); await other.save(); });
  await world.settle();
  await mac.goOnline();
  await world.settle();
  return { ref, mac, form };
}

describe.each(places)('window of a $name', place => {
  it('promises a copy and keeps its words when its «use saved version» drops the row it edited', async () => {
    const { ref, mac, form } = await reach(place, place.selection);
    const editor = mac.editors.get(JSON.stringify(ref)) ?? (await mac.open(ref));
    expect(describeManualSync(form.getState(), editor.getState(), describeSync(editor.getState(), editor.getObservation(), editor.getDelivery()), null, editor.getPresence()))
      .toMatchObject({ phase: 'conflict', keepsCopyOnTake: true });
    await mac.run(() => form.resolve('remote'));
    await world.settle();
    const copies = await mac.run(() => mac.engine.listRecoverable());
    const kept = copies.flatMap(({ record }) => keptRowCopy(record) ?? []);
    expect(kept).toHaveLength(1);
    expect(kept[0].list).toBe(place.list);
    expect(kept[0].words).toContain('Words B');
  });
});

describe('the question of a window that does not select the deleted row', () => {
  it('does not inherit the promise of the document: its «use saved version» keeps nothing for that row', async () => {
    const place = places[0];
    const ref = { collection: place.collection, id: 'one' };
    world = new DeviceWorld();
    await world.seed(ref, place.initial);
    const mac = await world.device('mac'), phone = await world.device('phone');
    const editor = await mac.open(ref), other = await phone.open(ref);
    const form = editor.form('title-window', [['title']]);
    await mac.run(() => form.begin());
    mac.goOffline();
    const shown = editor.getState().checkpoint;
    await mac.run(async () => { await editor.edit(place.words(shown.draft!, 'Words B'), shown); await editor.save(); });
    await world.settle();
    const seen = other.getState().checkpoint;
    await phone.run(async () => { await other.edit(place.deleted(seen.draft!), seen); await other.save(); });
    await world.settle();
    await mac.goOnline();
    await world.settle();
    const document = describeSync(editor.getState(), editor.getObservation(), editor.getDelivery());
    expect(document).toMatchObject({ phase: 'conflict', keepsCopyOnTake: true });
    const window = describeManualSync(form.getState(), editor.getState(), document, null, editor.getPresence());
    expect(window?.keepsCopyOnTake).toBeUndefined();
  });
});
