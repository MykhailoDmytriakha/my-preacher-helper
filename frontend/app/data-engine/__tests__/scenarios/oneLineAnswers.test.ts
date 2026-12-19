/** @jest-environment node */
import { DeviceStorage } from '@test-utils/deviceWorld/storage';
import { DeviceWorld, TabPresence, type WorldDevice } from '@test-utils/deviceWorld';
import { everyField, fields, formRowFields, initial, sermonFields, type Field } from '@test-utils/newDocumentFields';
import { deliver, storyDocument, write } from '@test-utils/twoDeviceStories';

import { createIndexedDbCommitStore } from '@/data-engine/commits.client';

import type { CommitRequest } from '@/data-engine/commits';

/**
 * THE QUEUE OF ONE DOCUMENT IS ONE LINE. A page and its windows save in different branches of the queue, the person made one edit
 * after another. These stories hold at the engine: a question is always answered, it speaks for one Save and its continuation,
 * and a Save nobody showed here is never in the line.
 */
const typed = fields.find(item => item.name === 'the title of a point')!, inWindow = formRowFields.find(item => item.path === typed.path)!;
const header = sermonFields.find(item => item.name === 'the title of a sermon')!, text = fields.find(item => item.name === 'the text of a thought')!;
const ref = storyDocument(typed);
type Edit = [Field, number];
let world: DeviceWorld;
afterEach(() => { world?.dispose(); jest.restoreAllMocks(); });

const queue = (device: WorldDevice): Promise<CommitRequest[]> => device.run(() => createIndexedDbCommitStore().list('owner'));
const waiting = async (device: WorldDevice) => (await queue(device)).filter(({ state }) => !['acknowledged', 'cancelled'].includes(state)).map(({ state }) => state);
const read = (document: unknown) => [typed, header, text].map(field => field.read(document as never));
const onServer = async () => read((await world.snapshot(ref)).value);

/** Offline, without a clock, the laptop makes `edits`; the phone makes `other`; the network returns. */
async function asked(edits: readonly Edit[], other: readonly Edit[], { presence = new TabPresence(), before }: { presence?: TabPresence; before?: (laptop: WorldDevice) => Promise<void> } = {}) {
  world = new DeviceWorld();
  const ref = storyDocument(edits[0][0]);
  await world.seed(ref, edits[0][0].opening ?? initial[ref.collection]);
  const storage = new DeviceStorage();
  const laptop = await world.device('laptop', 0, { storage, recoveryPresence: presence.tab() }), phone = await world.device('phone');
  await laptop.open(ref); await phone.open(ref);
  laptop.goOffline();
  jest.spyOn(laptop.clock, 'capture').mockReturnValue(undefined);
  for (const [field, index] of edits) await write(world, laptop, field, index);
  for (const [field, index] of other) await write(world, phone, field, index);
  await before?.(laptop);
  await laptop.goOnline(); await world.settle();
  return { laptop, phone, storage, presence };
}
const editorOf = (device: WorldDevice, document = ref) => device.editors.get(`${document.collection}/${document.id}`)!;
/** Answer whatever is asked, at most `times` times. */
async function answer(device: WorldDevice, choice: 'keep' | 'take', times = 4, ref = storyDocument(typed)) {
  for (let step = 0; step < times; step += 1) {
    const editor = editorOf(device, ref), { status } = device.shown(ref), shown = editor.getState().checkpoint;
    if (status.canSave) { await device.save(ref); await world.settle(); continue; }
    if (!status.canKeepLocal && !status.canAcceptRemote) return;
    await device.run(() => choice === 'keep' ? editor.keepLocal(undefined, shown) : editor.acceptRemote(undefined, shown));
    await world.settle();
  }
}

const page: Edit = [typed, 1], pageAgain: Edit = [typed, 2], window: Edit = [header, 2], windowSame: Edit = [inWindow, 2], third: Edit = [text, 2];
it.each<[string, Edit[], Edit[], unknown[]]>([
  ['the page, a window', [page, window], [[typed, 3]], ['Point 1', 'Words 2', 'Thought']],
  ['the page, a window, the page', [page, window, pageAgain], [[typed, 3]], ['Point 2', 'Words 2', 'Thought']],
  ['the page, a window on the same words', [page, windowSame], [[typed, 3]], ['Point 2', 'Sermon', 'Thought']],
  ['the page, a window, another field of the page', [page, window, third], [[typed, 3]], ['Point 1', 'Words 2', 'Words 2']],
  ['the page and a window, both contested', [page, window], [[typed, 3], [header, 3]], ['Point 1', 'Words 2', 'Thought']],
])('%s: both answers work, and the other fields arrive', async (_name, edits, other, mine) => {
  for (const choice of ['keep', 'take'] as const) {
    const { laptop } = await asked(edits, other);
    const before = read(laptop.shown(ref).draft);
    expect(before).toEqual(mine);
    await answer(laptop, choice);
    const contested = other.map(([field]) => [typed, header, text].findIndex(item => item.path === field.path));
    const end = mine.map((words, index) => choice === 'keep' || !contested.includes(index) ? words : index ? 'Words 3' : 'Point 3');
    expect(await onServer()).toEqual(end);
    expect(read(laptop.shown(ref).draft)).toEqual(end);
    expect(await waiting(laptop)).toEqual([]);
    expect(await laptop.run(() => laptop.engine.listRecoverable(ref))).toEqual([]);
    world.dispose(); jest.restoreAllMocks();
  }
}, 30_000);

it('a Save of another field does not wait for the answer', async () => {
  const { laptop } = await asked([page, window, third], [[typed, 3]]);
  expect(await onServer()).toEqual(['Point 3', 'Words 2', 'Words 2']);
  expect(await waiting(laptop)).toEqual(['conflict']);
});

it('a second edit of the same words waits for the first one and shares its answer', async () => {
  const { laptop } = await asked([page, window, pageAgain], [[typed, 3]]);
  const requests = await queue(laptop), [first] = requests.filter(({ state }) => state === 'conflict');
  expect(requests.filter(({ state }) => state === 'queued').map(({ continues }) => continues)).toEqual([[first.id]]);
});

it('after a reload with the question open the screen says the same, the words typed since included', async () => {
  const { laptop } = await asked([page, window], [[typed, 3]]);
  await laptop.update(ref, document => typed.at(5)(document), { autosave: false });
  await world.settle();
  const look = () => { const { draft, status } = laptop.shown(ref), { conflicts } = editorOf(laptop).getState().checkpoint;
    return { draft: read(draft), keep: status.canKeepLocal, take: status.canAcceptRemote, asks: conflicts.map(({ path }) => path) }; };
  const before = look();
  expect(before).toMatchObject({ draft: ['Point 5', 'Words 2', 'Thought'], keep: true, take: true });
  await laptop.reload(); await laptop.open(ref); await world.settle();
  expect(look()).toEqual(before);
  expect(await laptop.run(() => laptop.engine.listRecoverable(ref))).toHaveLength(0);
  await answer(laptop, 'keep');
  expect(await onServer()).toEqual(['Point 5', 'Words 2', 'Thought']);
});

it('a page still open in another tab keeps its question: the page opened here does not take it', async () => {
  const { laptop, storage, presence } = await asked([page, window], [[typed, 3]]);
  const before = editorOf(laptop).getState().checkpoint;
  const tab = await world.device('second', 0, { storage, recoveryPresence: presence.tab() });
  await tab.open(ref); await world.settle();
  expect(editorOf(laptop).getState().checkpoint).toEqual(before);
  await answer(laptop, 'keep');
  expect(await onServer()).toEqual(['Point 1', 'Words 2', 'Thought']);
  expect(await waiting(laptop)).toEqual([]);
  await tab.refresh(ref);
  expect(read(tab.shown(ref).draft)).toEqual(['Point 1', 'Words 2', 'Thought']);
});

it('a Save of another tab is never in the line: an answer here does not withdraw it', async () => {
  world = new DeviceWorld();
  await world.seed(ref, initial.sermons);
  const storage = new DeviceStorage(), presence = new TabPresence();
  const laptop = await world.device('laptop', 0, { storage, recoveryPresence: presence.tab() }), phone = await world.device('phone');
  const tab = await world.device('second', 0, { storage, recoveryPresence: presence.tab() });
  await laptop.open(ref); await tab.open(ref); await phone.open(ref);
  laptop.goOffline(); tab.goOffline();
  for (const device of [laptop, tab]) jest.spyOn(device.clock, 'capture').mockReturnValue(undefined);
  await write(world, laptop, ...page);
  await write(world, tab, ...third);
  const strangers = (await queue(laptop)).filter(({ editorId }) => editorId.includes('second'));
  expect(strangers).toHaveLength(1);
  expect(strangers[0]).not.toHaveProperty('madeAfter');
  await write(world, laptop, ...window);
  await write(world, phone, typed, 3);
  await laptop.goOnline(); await tab.goOnline(); await world.settle();
  await answer(laptop, 'take');
  expect(await onServer()).toEqual(['Point 3', 'Words 2', 'Words 2']);
  expect(await waiting(laptop)).toEqual([]);
});

it('the notice of the workspace takes the stored words for both Saves of one question', async () => {
  const { laptop } = await asked([page, window, pageAgain], [[typed, 3]]);
  await laptop.leave(ref);
  await laptop.run(() => laptop.engine.takeStoredVersion(ref));
  await world.settle();
  expect(await onServer()).toEqual(['Point 3', 'Words 2', 'Thought']);
  expect(await waiting(laptop)).toEqual([]);
  await laptop.open(ref);
  expect(read(laptop.shown(ref).draft)).toEqual(['Point 3', 'Words 2', 'Thought']);
});

const named = (name: string) => everyField.find(field => field.name === name)!;
/**
 * Saved, saved beside it, typed while the question is open. The phone has changed the first field and the last one, and nobody can
 * know whose words of the last one are later. They stay on the screen with a question of their own, or wait beside it as a copy.
 */
it.each([
  ['a note', 'the title of a note', 'a tag of a note', 'the text of a note', 'on the screen'],
  ['a sermon', 'the title of a point', 'the text of a thought', 'the title of a sub-point', 'on the screen'],
  ['a group', 'the title of a block', 'the description of a group', 'the content of a block', 'in a copy'],
  ['a council', 'the title of a council section', 'the title of a council', 'the words of a council question', 'in a copy'],
])('%s: words typed in another field while the question is open outlive either answer', async (_name, first, second, third, kept) => {
  const compared = named(first), beside = named(second), open = named(third), ref = storyDocument(compared);
  for (const choice of ['keep', 'take'] as const) {
    const { laptop } = await asked([[compared, 1], [beside, 2]], [[compared, 3], [open, 3]]);
    const editor = editorOf(laptop, ref), shown = editor.getState().checkpoint, words = open.read(open.at(5)(shown.draft!));
    await laptop.run(() => editor.edit(open.at(5)(shown.draft!), shown, { field: open.typed ?? open.stamp, rowId: open.rowId, time: null } as never));
    await world.settle();
    await answer(laptop, choice, 1, ref);
    const copies = await laptop.run(() => laptop.engine.listRecoverable(ref));
    expect([laptop.shown(ref).draft!, ...copies.map(({ record }) => record.checkpoint.draft!)].map(open.read))
      .toEqual(kept === 'on the screen' ? [words] : [open.read(open.at(3)(shown.draft!)), words]);
    await answer(laptop, 'keep', 4, ref);
    const server = (await world.snapshot(ref)).value!;
    expect([compared.read(server), beside.read(server), open.read(server)]).toEqual([compared.read(compared.at(choice === 'keep' ? 1 : 3)(server)),
      beside.read(beside.at(2)(server)), open.read(open.at(kept === 'on the screen' ? 5 : 3)(server))]);
    world.dispose(); jest.restoreAllMocks();
  }
}, 30_000);

describe('what the device or the server may have lost', () => {
  const edits = [page, window, pageAgain], other: Edit[] = [[typed, 3]];
  const ended = (choice: 'keep' | 'take') => [choice === 'keep' ? 'Point 2' : 'Point 3', 'Words 2', 'Thought'];

  it.each(['keep', 'take'] as const)('the answer to a delivered Save never came back: %s', async choice => {
    const { laptop } = await asked(edits, other, { before: device => deliver(world, device, 1, true) });
    await answer(laptop, choice);
    expect(await onServer()).toEqual(ended(choice));
    expect(await waiting(laptop)).toEqual([]);
  });

  it.each(['keep', 'take'] as const)('the document was written by a server that kept no records of its fields: %s', async choice => {
    let records = 0;
    const bare = async () => {
      const path = `${ref.collection}/${ref.id}`, { _dataEngine: engine, ...value } = world.server.documents.get(path) as Record<string, unknown> & { _dataEngine: Record<string, unknown> };
      const { protocol, generation, revision, deleted, operationId, ...proofs } = engine;
      records = Object.keys(proofs).length;
      world.server.documents.set(path, { ...value, _dataEngine: { protocol, generation, revision, deleted, operationId } } as never);
    };
    const { laptop } = await asked(edits, other, { before: bare });
    expect(records).toBeGreaterThan(0);
    await answer(laptop, choice);
    expect(await onServer()).toEqual(ended(choice));
    expect(await waiting(laptop)).toEqual([]);
  });

  it.each(['keep', 'take'] as const)('the browser was killed with the question open: %s', async choice => {
    const { laptop, storage } = await asked(edits, other);
    const before = read(laptop.shown(ref).draft);
    // Nothing of the killed page runs again. What it had written is all that is left.
    const left = new DeviceStorage();
    for (const [name, rows] of storage.databases) left.databases.set(name, new Map(JSON.parse(JSON.stringify([...rows]))));
    laptop.goOffline(); laptop.run(() => laptop.engine.dispose());
    const restarted = await world.device('laptop', 0, { storage: left, recoveryPresence: new TabPresence().tab() });
    await restarted.open(ref); await world.settle();
    expect(read(restarted.shown(ref).draft)).toEqual(before);
    await answer(restarted, choice);
    expect(await onServer()).toEqual(ended(choice));
    expect(await waiting(restarted)).toEqual([]);
  });
});
