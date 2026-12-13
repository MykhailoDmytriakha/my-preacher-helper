/** @jest-environment node */
import { DeviceWorld, noteRef, noteValue } from '@test-utils/deviceWorld';

import { editedVersion } from '@/data-engine/editedVersion';
import { captureStudyNoteReferenceChange } from '@/data-engine/studyNoteReferenceMerge';

import type { ManagedEditor } from '@/data-engine/engine';
import type { DocumentData } from '@/data-engine/types';

const john = { bible: 'kjv', book: 'John', chapter: 3, fromVerse: 16 };
const romans = { id: 'romans-ref', bible: 'kjv', book: 'Romans', chapter: 8, fromVerse: 28 };
const refs = (value: DocumentData) => (value.scriptureRefs as Array<{ id: string; book: string }>).map(ref => ref.book);

/**
 * BUG-20261119-merged-reference-lagging-writer-review. One person, two devices in turn. Both devices add the same place
 * (John 3:16) under their own row id; the server keeps one row. The laptop has not seen that yet and removes the row it
 * still shows. With the order of the actions known the latest one wins and nobody is asked.
 */
let world: DeviceWorld;
afterEach(() => world?.dispose());


/** One change of the references, stamped the way the note page stamps it (`study-note-references` action). */
async function change(device: Awaited<ReturnType<DeviceWorld['device']>>, editor: ManagedEditor, rows: DocumentData[], clock = true) {
  await device.run(async () => {
    const shown = editor.getState().checkpoint, { revision } = editedVersion(shown)!;
    const draft = shown.draft!, after = { ...draft, scriptureRefs: rows };
    const ids = [...(draft.scriptureRefs as DocumentData[]), ...rows].map(row => row.id as string);
    const time = clock ? device.clock.capture('owner') : undefined;
    const changed = new Set(ids.filter(id => JSON.stringify((draft.scriptureRefs as DocumentData[]).find(row => row.id === id)) !== JSON.stringify(rows.find(row => row.id === id))));
    await editor.commit(() => after, { kind: 'study-note-references', referenceEvidence: { shownChange: captureStudyNoteReferenceChange(draft, after)!,
      observedRevisions: Object.fromEntries(ids.map(id => [id, revision])), ...(time && { times: Object.fromEntries([...changed].map(id => [id, time])) }) } });
  });
  await world.settle();
}

async function play(order: 'laptop-removes-last' | 'phone-adds-last', clocks = true, pause = 30_000) {
  world = new DeviceWorld();
  await world.seed(noteRef, noteValue());
  const laptop = await world.device('laptop'), phone = await world.device('phone');
  const laptopEditor = await laptop.open(noteRef);
  const phoneEditor = await phone.open(noteRef);
  laptop.goOffline();
  const addOnLaptop = () => change(laptop, laptopEditor, [{ ...john, id: 'laptop-john' }, romans], clocks);
  const removeOnLaptop = () => change(laptop, laptopEditor, [romans], clocks);
  const addOnPhone = () => change(phone, phoneEditor, [{ ...john, id: 'phone-john' }], clocks);
  if (order === 'laptop-removes-last') {
    await addOnLaptop(); await world.advance(2000); await addOnPhone(); await world.advance(2000); await removeOnLaptop();
  } else {
    await addOnLaptop(); await world.advance(2000); await removeOnLaptop(); await world.advance(2000); await addOnPhone();
  }
  // The laptop stays offline a while after its last action, as a person does between a train and a desk.
  await world.advance(pause);
  await laptop.goOnline();
  await world.settle();
  return { laptop };
}

it('removes the merged place without a question when the removal is the latest action', async () => {
  const { laptop } = await play('laptop-removes-last');
  expect(await world.questions()).toEqual([]);
  expect(refs((await world.snapshot(noteRef)).value!)).toEqual(['Romans']);
  expect(laptop.shown(noteRef).status.phase).not.toBe('conflict');
});

it('keeps the place the phone added after the laptop removed its own row, without a question', async () => {
  await play('phone-adds-last');
  expect(await world.questions()).toEqual([]);
  expect(refs((await world.snapshot(noteRef)).value!).sort()).toEqual(['John', 'Romans']);
});

// An action is measured with a margin, so its latest possible moment can lie after the moment it reaches the server: the edit is delivered at once.
it.each(['laptop-removes-last', 'phone-adds-last'] as const)('knows the order when the connection returns right after the action: %s', async order => {
  await play(order, true, 0);
  expect(await world.questions()).toEqual([]);
  expect(refs((await world.snapshot(noteRef)).value!).sort()).toEqual(order === 'laptop-removes-last' ? ['Romans'] : ['John', 'Romans']);
});

it('asks, and loses no place, when the actions carry no times and the order cannot be known', async () => {
  const { laptop } = await play('laptop-removes-last', false);
  expect(await world.questions()).toHaveLength(1);
  expect(refs((await world.snapshot(noteRef)).value!).sort()).toEqual(['John', 'Romans']);
  expect(laptop.shown(noteRef).status.phase).toBe('conflict');
});
