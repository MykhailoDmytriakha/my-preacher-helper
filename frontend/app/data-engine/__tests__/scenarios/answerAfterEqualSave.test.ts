/** @jest-environment node */
import { DeviceWorld, type WorldDevice } from '@test-utils/deviceWorld';

import { readSermonConflict } from '@/data-engine/rowConflictDetails';
import { planCellOpening } from '@/data-engine/sermonPlanCellSession';

import type { ManagedEditor } from '@/data-engine/engine';

const day = '2026-11-12T12:00:00.000Z';
const ref = { collection: 'hardQuestionThemes', id: 'theme' };
let world: DeviceWorld;
afterEach(() => world?.dispose());

/** The app was started without a connection, so the order of the two devices is unknown and the person is asked. */
async function saveTitle(device: WorldDevice, editor: ManagedEditor, title: string) {
  return device.run(async () => {
    const form = editor.form('theme', [['title']]);
    await form.begin();
    await form.update(value => ({ ...value, title }));
    await form.save(undefined, { documentMetadata: { time: null } });
    return form;
  });
}

it.each([['local', 'My later title'], ['remote', 'The same title']] as const)(
  'a form question closes with «%s» when the first own Save said the same as the other device', async (choice, expected) => {
    world = new DeviceWorld();
    await world.seed(ref, { userId: 'owner', createdAt: day, updatedAt: day, title: 'Theme', intro: 'Opening words', rank: 1000, bases: [] });
    const laptop = await world.device('laptop'), phone = await world.device('phone');
    const editor = await laptop.open(ref), other = await phone.open(ref);
    laptop.goOffline();
    await saveTitle(laptop, editor, 'The same title');
    await world.advance(1500);
    const form = await saveTitle(laptop, editor, 'My later title');
    await saveTitle(phone, other, 'The same title');
    await world.settle();
    await laptop.goOnline();
    await world.settle();
    expect(form.getState()?.comparison).toBeTruthy();
    await laptop.run(() => form.resolve(choice, { metadataTime: null }));
    await world.settle();
    expect((await world.snapshot(ref)).value!.title).toBe(expected);
    expect(await world.questions()).toEqual([]);
  });

describe.each(['keep', 'take'] as const)('the text of a plan point, «%s»', choice => {
  // Another field saved after the words: the answer is then about an earlier Save than the last one.
  it.each([false, true])('closes the question when the first own Save said the same as the other device (the verse saved last: %s)', async verseToo => {
    const sermon = { collection: 'sermons', id: 'sermon' };
    const text = (value: unknown) => (value as { planText: { law: string } }).planText.law;
    world = new DeviceWorld();
    await world.seed(sermon, { userId: 'owner', createdAt: day, updatedAt: day, title: 'Sermon', verse: 'John 1:1', date: '2026-11-12', thoughts: [],
      outline: { introduction: [], main: [{ id: 'law', text: 'Law' }], conclusion: [] }, planText: { law: 'Opening words' } });
    const laptop = await world.device('laptop'), phone = await world.device('phone');
    const editor = await laptop.open(sermon), other = await phone.open(sermon);
    const write = (device: WorldDevice, target: ManagedEditor, words: string) => device.run(async () => {
      const shown = target.getState().checkpoint;
      await target.editPlanCell(planCellOpening(shown, 'law', text(shown.draft))!, words);
      await target.savePlanCells(['law']);
    });
    laptop.goOffline();
    await write(laptop, editor, 'The same words');
    await write(laptop, editor, 'My later words');
    if (verseToo) await laptop.run(async () => {
      const shown = editor.getState().checkpoint;
      await editor.edit({ ...shown.draft!, verse: 'John 2:2' }, shown);
      await editor.save();
    });
    await write(phone, other, 'The same words');
    await world.settle();
    await laptop.goOnline();
    await world.settle();
    const shown = editor.getState().checkpoint;
    expect(readSermonConflict(shown)).toMatchObject({ kind: 'plan-cell', mine: 'My later words', stored: 'The same words' });
    await laptop.run(() => choice === 'keep' ? editor.keepLocal(undefined, shown, null) : editor.acceptRemote(undefined, shown));
    // The page saves the kept words through the point, and everything else of the draft through its ordinary autosave.
    if (choice === 'keep') await laptop.run(async () => { await editor.savePlanCells(['law']); await editor.save(); });
    await world.settle();
    const saved = (await world.snapshot(sermon)).value!;
    expect(text(saved)).toBe(choice === 'keep' ? 'My later words' : 'The same words');
    expect(saved.verse).toBe(verseToo ? 'John 2:2' : 'John 1:1');
    expect(await world.questions()).toEqual([]);
  });
});
