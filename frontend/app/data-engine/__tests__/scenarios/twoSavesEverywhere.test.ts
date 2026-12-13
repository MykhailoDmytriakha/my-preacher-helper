/** @jest-environment node */
import { DeviceWorld, type WorldDevice } from '@test-utils/deviceWorld';

import { readCouncilSummaryChoice } from '@/data-engine/councilPrivateFields';
import { readCouncilTopicConflict, readPlanTemplateNameConflict, readServiceOrderTitleConflict, readServiceStepConflict, readTagColorConflict } from '@/data-engine/rowConflictDetails';
import type { ManagedEditor } from '@/data-engine/engine';
import type { RowFieldStamp } from '@/data-engine/rowFieldAutosave';
import type { SessionCheckpoint } from '@/data-engine/session';
import type { DocumentData } from '@/data-engine/types';

const date = '2026-11-12T12:00:00.000Z';
const base = { userId: 'owner', createdAt: date, updatedAt: date };
const topic = (extra: DocumentData) => ({ id: 'topic', title: 'Opening', summary: 'Opening', kind: 'decision', questions: [], options: [], ...extra });

/**
 * The most ordinary case, on the real engine and a real server: offline, words typed and saved (A), typed and saved again (B), another
 * device saves P, the connection returns. The question must show B and P; «Keep mine» saves B, «Take saved» gives P and leaves
 * nothing of the answered field to offer again as unsent.
 */
interface Place {
  name: string; collection: string; initial: DocumentData;
  words(draft: DocumentData, words: string): DocumentData;
  read(value: DocumentData): unknown;
  stamp?: RowFieldStamp extends infer S ? Omit<Extract<S, { rowId: string }>, 'time'> : never;
  shown(checkpoint: SessionCheckpoint): { mine: unknown; stored: unknown } | undefined;
}
const places: Place[] = [
  { name: 'plan template name', collection: 'planTemplates', initial: { ...base, name: 'Opening', structure: { introduction: [], main: [], conclusion: [] } },
    words: (draft, words) => ({ ...draft, name: words }), read: value => value.name,
    shown: checkpoint => readPlanTemplateNameConflict(checkpoint) },
  { name: 'tag colour', collection: 'tags', initial: { userId: 'owner', name: 'Patience', color: '#000001', required: false },
    words: (draft, words) => ({ ...draft, color: words }), read: value => value.color,
    shown: checkpoint => readTagColorConflict(checkpoint) },
  { name: 'service order title', collection: 'serviceOrders', initial: { ...base, title: 'Opening', rank: 1000, steps: [] },
    words: (draft, words) => ({ ...draft, title: words }), read: value => value.title,
    shown: checkpoint => readServiceOrderTitleConflict(checkpoint) },
  { name: 'service step body', collection: 'serviceOrders', initial: { ...base, title: 'Sunday', rank: 1000, steps: [{ id: 'step', title: 'Step', body: 'Opening' }] },
    words: (draft, words) => ({ ...draft, steps: (draft.steps as DocumentData[]).map(step => ({ ...step, body: words })) }), read: value => (value.steps as DocumentData[])[0].body,
    shown: checkpoint => readServiceStepConflict(checkpoint) },
  { name: 'council section title', collection: 'councils', initial: { ...base, title: 'Council', date, status: 'preparing', topics: [topic({})] },
    words: (draft, words) => ({ ...draft, topics: (draft.topics as DocumentData[]).map(item => ({ ...item, title: words })) }), read: value => (value.topics as DocumentData[])[0].title,
    stamp: { field: 'council-topic-title', rowId: 'topic' }, shown: checkpoint => readCouncilTopicConflict(checkpoint) },
  { name: 'council section summary', collection: 'councils', initial: { ...base, title: 'Council', date, status: 'preparing', topics: [topic({})] },
    words: (draft, words) => ({ ...draft, topics: (draft.topics as DocumentData[]).map(item => ({ ...item, summary: words })) }), read: value => (value.topics as DocumentData[])[0].summary,
    stamp: { field: 'council-topic-summary', rowId: 'topic' }, shown: checkpoint => readCouncilSummaryChoice(checkpoint) },
];

let world: DeviceWorld;
afterEach(() => world?.dispose());
type Variant = 'both saved' | 'A saved, B being typed' | 'C typed while the question is open';

async function reach(place: Place, variant: Variant) {
  const ref = { collection: place.collection, id: 'one' };
  world = new DeviceWorld();
  await world.seed(ref, place.initial);
  const mac = await world.device('mac'), phone = await world.device('phone');
  const editor = await mac.open(ref), other = await phone.open(ref);
  const type = async (device: WorldDevice, view: ManagedEditor, words: string, save: boolean) => {
    const shown = view.getState().checkpoint;
    await device.run(async () => {
      await view.edit(place.words(shown.draft!, words), shown, place.stamp ? { ...place.stamp, time: null } : undefined);
      if (save) await view.save();
    });
    await world.settle();
  };
  mac.goOffline();
  await type(mac, editor, 'A', true);
  await type(mac, editor, 'B', variant !== 'A saved, B being typed');
  const waiting = Object.keys(editor.getState().checkpoint.pending).length;
  await type(phone, other, 'P', true);
  await mac.goOnline();
  await world.settle();
  if (variant === 'C typed while the question is open') await type(mac, editor, 'C', false);
  return { ref, mac, editor, waiting, mine: variant === 'C typed while the question is open' ? 'C' : 'B' };
}
const stored = async (place: Place, ref: { collection: string; id: string }) => place.read((await world.snapshot(ref)).value!);

describe.each(places)('$name', place => {
  describe.each(['both saved', 'A saved, B being typed', 'C typed while the question is open'] as Variant[])('%s', variant => {
    it('really holds two Saves offline, shows the latest own words and P, and «Keep mine» saves exactly what was shown', async () => {
      const { ref, mac, editor, waiting, mine } = await reach(place, variant);
      expect(waiting).toBe(variant === 'A saved, B being typed' ? 1 : 2);
      const compared = place.shown(editor.getState().checkpoint);
      expect(compared).toMatchObject({ mine, stored: 'P' });
      const checkpoint = editor.getState().checkpoint;
      await mac.run(() => editor.keepLocal(undefined, checkpoint));
      if (mac.shown(ref).status.canSave) await mac.save(ref);
      await world.settle();
      expect(await stored(place, ref)).toBe(mine);
      expect(await world.questions()).toEqual([]);
    });

    it('«Take saved» gives P and offers nothing of the answered field again as unsent', async () => {
      const { ref, mac, editor } = await reach(place, variant);
      const checkpoint = editor.getState().checkpoint;
      await mac.run(() => editor.acceptRemote(undefined, checkpoint));
      if (mac.shown(ref).status.canSave) await mac.save(ref);
      await world.settle();
      expect(await stored(place, ref)).toBe('P');
      expect(place.read(editor.getState().checkpoint.draft!)).toBe('P');
      expect(await world.questions()).toEqual([]);
      expect(await mac.run(() => mac.engine.listRecoverable())).toEqual([]);
    });
  });
});

it('taking the saved council summary keeps words typed in another field while choosing', async () => {
  const summary = places.find(place => place.name === 'council section summary')!;
  const { ref, mac, editor } = await reach(summary, 'C typed while the question is open');
  const shown = editor.getState().checkpoint;
  await mac.run(() => editor.edit({ ...shown.draft!, title: 'Also mine' }, shown, { field: 'title', time: null }));
  await world.settle();
  const checkpoint = editor.getState().checkpoint;
  expect(summary.shown(checkpoint)).toMatchObject({ mine: 'C', stored: 'P' });
  await mac.run(() => editor.acceptRemote(undefined, checkpoint));
  if (mac.shown(ref).status.canSave) await mac.save(ref);
  await world.settle();
  expect(await stored(summary, ref)).toBe('P');
  expect((await world.snapshot(ref)).value?.title).toBe('Also mine');
  expect(await world.questions()).toEqual([]);
  await mac.reload();
  await mac.open(ref);
  expect(summary.read(mac.shown(ref).draft!)).toBe('P');
  expect(mac.shown(ref).draft?.title).toBe('Also mine');
  expect(await mac.run(() => mac.engine.listRecoverable())).toEqual([]);
});
