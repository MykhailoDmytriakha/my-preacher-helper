/** @jest-environment node */
import { DeviceWorld } from '@test-utils/deviceWorld';

import type { DocumentData } from '@/data-engine/types';

const date = '2026-11-12T12:00:00.000Z';
const base = { userId: 'owner', createdAt: date, updatedAt: date };
const point = { id: 'point', text: 'Begin here', subPoints: [] };
const thought = (id: string, text: string, born = date) => ({ id, text, date: born, tags: [], isLocked: false });
const sermon = (...thoughts: DocumentData[]) => ({ ...base, title: 'Sermon', date, verse: 'John 1:1', outline: { introduction: [point], main: [], conclusion: [] }, thoughts });
const order = (...steps: DocumentData[]) => ({ ...base, title: 'Sunday', rank: 1000, steps });
const step = (id: string, body: string) => ({ id, title: 'Step ' + id, body });

/**
 * Real engine, real server, a second device. The laptop edits a row offline (saved, a real pause, saved again, then typed again);
 * the phone deletes that row; the connection returns. The question must name the deleted row and show the LATEST words, «Keep mine»
 * must not be offered as alive, and «Take saved» must leave the latest words as a copy of their own.
 */
interface Place { name: string; collection: string; initial: DocumentData; words: (draft: DocumentData, words: string) => DocumentData;
  deleted: (draft: DocumentData, kind: 'removed' | 'recreated') => DocumentData; stamp?: { field: 'thought-text'; rowId: string }; kinds: ('removed' | 'recreated')[];
  /** «Keep mine» writes the deleted row back here, so nothing is switched off. */
  keepReturns?: true }
const places: Place[] = [
  { name: 'thought text', collection: 'sermons', initial: sermon(thought('one', 'Opening'), thought('two', 'Other')), stamp: { field: 'thought-text', rowId: 'one' }, kinds: ['removed', 'recreated'],
    words: (draft, words) => ({ ...draft, thoughts: (draft.thoughts as DocumentData[]).map(item => item.id === 'one' ? { ...item, text: words } : item) }),
    deleted: (draft, kind) => ({ ...draft, thoughts: (draft.thoughts as DocumentData[]).flatMap(item => item.id !== 'one' ? [item]
      : kind === 'removed' ? [] : [thought('one', 'Created again on the phone', '2026-12-01T00:00:00.000Z')]) }) },
  { name: 'service step body', collection: 'serviceOrders', initial: order(step('step', 'Opening'), step('other', 'Other')), kinds: ['removed'], keepReturns: true,
    words: (draft, words) => ({ ...draft, steps: (draft.steps as DocumentData[]).map(item => item.id === 'step' ? { ...item, body: words } : item) }),
    deleted: draft => ({ ...draft, steps: (draft.steps as DocumentData[]).filter(item => item.id !== 'step') }) },
];

let world: DeviceWorld;
afterEach(() => world?.dispose());

async function reach(place: Place, kind: 'removed' | 'recreated', variant: 'two Saves' | 'last row') {
  const ref = { collection: place.collection, id: 'one' };
  world = new DeviceWorld();
  await world.seed(ref, variant === 'last row' ? (place.collection === 'sermons' ? sermon(thought('one', 'Opening')) : order(step('step', 'Opening'))) : place.initial);
  const mac = await world.device('mac'), phone = await world.device('phone');
  const editor = await mac.open(ref), other = await phone.open(ref);
  const type = async (words: string, save: boolean) => {
    const shown = editor.getState().checkpoint;
    await mac.run(async () => {
      await editor.edit(place.words(shown.draft!, words), shown, place.stamp && { ...place.stamp, time: null });
      if (save) await editor.save();
    });
    await world.settle();
  };
  mac.goOffline();
  await type('Words A', true);
  await type('Words B', true);
  const waiting = Object.keys(editor.getState().checkpoint.pending).length;
  const shown = other.getState().checkpoint;
  await phone.run(async () => { await other.edit(place.deleted(shown.draft!, kind), shown, place.stamp && { ...place.stamp, time: null }); await other.save(); });
  await world.settle();
  await mac.goOnline();
  await world.settle();
  await type('Words C', false);
  return { ref, mac, editor, waiting };
}

describe.each(places)('$name edited here, deleted there', place => {
  describe.each(place.kinds.flatMap(kind => (['two Saves', 'last row'] as const).map(variant => ({ kind, variant }))))('$kind, $variant', ({ kind, variant }) => {
    if (place.keepReturns) {
      it('«Keep mine» stays alive and writes the row back with the latest words', async () => {
        const { ref, mac, editor } = await reach(place, kind, variant);
        const shown = editor.getState().checkpoint;
        expect(mac.shown(ref).status).toMatchObject({ phase: 'conflict', canKeepLocal: true });
        expect(mac.shown(ref).status.editedRowGone).toBeUndefined();
        await mac.run(() => editor.keepLocal(undefined, shown));
        await world.settle();
        if (mac.shown(ref).status.canSave) await mac.save(ref);
        await world.settle();
        expect(JSON.stringify((await world.snapshot(ref)).value)).toContain('Words C');
        expect(await world.questions()).toEqual([]);
      });
    } else it('says the row is gone with the latest words, and offers no «Keep mine» that cannot work', async () => {
      const { ref, mac, waiting } = await reach(place, kind, variant);
      expect(waiting).toBeGreaterThanOrEqual(1);
      const status = mac.shown(ref).status;
      expect(status.phase).toBe('conflict');
      expect(status.editedRowGone).toMatchObject({ words: ['Words C'] });
    });

    it('«Take saved» drops the row from the document and leaves the latest words as a copy of their own', async () => {
      const { ref, mac, editor } = await reach(place, kind, variant);
      const shown = editor.getState().checkpoint;
      await mac.run(() => editor.acceptRemote(undefined, shown));
      await world.settle();
      const copies = await mac.run(() => mac.engine.listRecoverable());
      expect(copies.filter(copy => JSON.stringify(copy.record).includes('Words C')).length).toBeGreaterThanOrEqual(1);
      expect(JSON.stringify((await world.snapshot(ref)).value)).not.toContain('Words');
      expect(mac.shown(ref).status.phase).not.toBe('conflict');
    });
  });
});
