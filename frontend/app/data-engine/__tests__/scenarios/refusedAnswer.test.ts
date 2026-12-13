/** @jest-environment node */
import { DeviceWorld, type WorldDevice } from '@test-utils/deviceWorld';

import type { ManagedEditor } from '@/data-engine/engine';
import type { DocumentData } from '@/data-engine/types';

const day = '2026-11-12T12:00:00.000Z';
const base = { userId: 'owner', createdAt: day, updatedAt: day };
type Rows = DocumentData[];
const renamed = (list: string, leaf: string, words: string) => (value: DocumentData) =>
  ({ ...value, [list]: (value[list] as Rows).map(row => ({ ...row, [leaf]: words })) });

/** Both rows have nowhere to accept «keep mine» once the other device deleted them. */
const places = [
  { name: 'the title of a council section', ref: { collection: 'councils', id: 'one' }, list: 'topics', leaf: 'title', stamp: 'council-topic-title', code: 'topic-gone',
    value: { ...base, title: 'Council', status: 'preparing', date: day, topics: [{ id: 'row', title: 'Opening', kind: 'decision', summary: '', questions: [], options: [] }] } },
  { name: 'the text of a thought', ref: { collection: 'sermons', id: 'one' }, list: 'thoughts', leaf: 'text', stamp: 'thought-text', code: 'decision-changed',
    value: { ...base, title: 'Sermon', verse: 'John 1:1', date: '2026-11-12', thoughts: [{ id: 'row', text: 'Opening', tags: [], date: day }] } },
] as const;

let world: DeviceWorld;
afterEach(() => { world?.dispose(); jest.restoreAllMocks(); });

/** The laptop changed a row without a connection, the phone deleted it, the comparison is on the screen. */
async function reach({ ref, value, list, leaf, stamp }: typeof places[number]) {
  world = new DeviceWorld();
  await world.seed(ref, value as unknown as DocumentData);
  const laptop = await world.device('laptop'), phone = await world.device('phone');
  const editor = await laptop.open(ref), other = await phone.open(ref);
  laptop.goOffline();
  await laptop.run(async () => {
    const shown = editor.getState().checkpoint;
    await editor.edit(renamed(list, leaf, 'Mine')(shown.draft!), shown, { field: stamp, rowId: 'row', time: null });
    await editor.save();
  });
  await save(phone, other, draft => ({ ...draft, [list]: [] }));
  await laptop.goOnline();
  await world.settle();
  expect(laptop.shown(ref).status.phase).toBe('conflict');
  return { laptop, phone, editor, other };
}
const save = async (device: WorldDevice, target: ManagedEditor, make: (value: DocumentData) => DocumentData) => {
  await device.run(async () => { const shown = target.getState().checkpoint; await target.edit(make(shown.draft!), shown); await target.save(); });
  await world.settle();
};

/**
 * An answer can be refused before it writes anything: there is no row to write into, the saved version has changed, something else must be
 * decided first. The device did nothing wrong, so the page must not say «could not save on this device», and the comparison must stay
 * there with the words to read and copy.
 */
describe.each(places)('a refused answer about $name', place => {
  it('keeps the comparison, does not blame the device, and leaves the other answer open', async () => {
    const { laptop, editor } = await reach(place);
    const shown = editor.getState().checkpoint;
    await expect(laptop.run(() => editor.keepLocal(undefined, shown, null))).rejects.toMatchObject({ code: place.code });
    expect(laptop.shown(place.ref).status.phase).toBe('conflict');
    expect(editor.getState()).toMatchObject({ durable: true, error: null });
    expect(editor.getState().checkpoint).toEqual(shown);
    await laptop.run(() => editor.acceptRemote(undefined, shown));
    await world.settle();
    expect((await world.snapshot(place.ref)).value![place.list]).toEqual([]);
    expect(laptop.shown(place.ref).status.phase).toBe('saved');
  });
});

it.each([
  ['a full disk', new DOMException('The disk is full', 'QuotaExceededError')],
  // The storage's own words about its records. The person's answer was never looked at, so the comparison must not stand there as if it had been refused.
  ['an editor the storage has already closed', Object.assign(new Error('The editor has already closed'), { code: 'commit-editor-closed' })],
  ['a generation the storage has already completed', Object.assign(new Error('Complete'), { code: 'commit-generation-complete' })],
  ['a saved request that changed under the write', Object.assign(new Error('Saved request reference changed'), { code: 'commit-reference-changed' })],
])('a write the device refused is still said to be a failure of the device: %s', async (_name, failure) => {
  const [place] = places, { laptop, editor } = await reach(place);
  const shown = editor.getState().checkpoint;
  const { commits } = (laptop.engine as unknown as { options: { commits: { compareAndSetWithCheckpoint: () => Promise<unknown> } } }).options;
  const write = jest.spyOn(commits, 'compareAndSetWithCheckpoint').mockRejectedValue(failure);
  await expect(laptop.run(() => editor.acceptRemote(undefined, shown))).rejects.toThrow(failure.message);
  expect(write).toHaveBeenCalled();
  expect(laptop.shown(place.ref).status.phase).toBe('localFailure');
});
