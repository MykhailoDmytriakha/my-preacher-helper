/** @jest-environment node */
import { DeviceWorld } from '@test-utils/deviceWorld';

import { planCellOpening } from '@/data-engine/sermonPlanCellSession';

const day = '2026-11-12T12:00:00.000Z';
const sermon = { collection: 'sermons', id: 'sermon' };
let world: DeviceWorld;
afterEach(() => world?.dispose());

/**
 * The plan page saves the text of chosen points by itself and everything else of the same draft by the ordinary autosave. Both belong to
 * one edit of the editor: the second Save was refused as «already complete», and the rest waited on the device for the next keystroke.
 */
it.each(['at once', 'after the first is delivered', 'without a connection'] as const)(
  'the rest of the draft is saved after the text of a point, %s', async when => {
    world = new DeviceWorld();
    await world.seed(sermon, { userId: 'owner', createdAt: day, updatedAt: day, title: 'Sermon', verse: 'John 1:1', date: '2026-11-12', thoughts: [],
      outline: { introduction: [], main: [{ id: 'law', text: 'Law' }], conclusion: [] }, planText: { law: 'Opening words' } });
    const device = await world.device('laptop');
    const editor = await device.open(sermon);
    if (when === 'without a connection') device.goOffline();
    await device.run(async () => {
      const opened = editor.getState().checkpoint;
      await editor.edit({ ...opened.draft!, verse: 'John 2:2' }, opened);
      await editor.editPlanCell(planCellOpening(editor.getState().checkpoint, 'law', 'Opening words')!, 'My words');
      await editor.savePlanCells(['law']);
    });
    if (when === 'after the first is delivered') await world.settle();
    expect(device.shown(sermon).status.canSave).toBe(true);
    await device.run(() => editor.save());
    await world.settle();
    if (when === 'without a connection') { await device.goOnline(); await world.settle(); }
    expect((await world.snapshot(sermon)).value).toMatchObject({ verse: 'John 2:2', planText: { law: 'My words' } });
    expect(device.shown(sermon).status.phase).toBe('saved');
    expect(await world.questions()).toEqual([]);
  });

it('a point saved alone leaves nothing to save', async () => {
  world = new DeviceWorld();
  await world.seed(sermon, { userId: 'owner', createdAt: day, updatedAt: day, title: 'Sermon', verse: 'John 1:1', date: '2026-11-12', thoughts: [],
    outline: { introduction: [], main: [{ id: 'law', text: 'Law' }], conclusion: [] }, planText: { law: 'Opening words' } });
  const device = await world.device('laptop');
  const editor = await device.open(sermon);
  const sent = jest.spyOn(device.transport, 'send');
  await device.run(async () => {
    await editor.editPlanCell(planCellOpening(editor.getState().checkpoint, 'law', 'Opening words')!, 'My words');
    await editor.savePlanCells(['law']);
  });
  expect(device.shown(sermon).status.canSave).toBe(false);
  await world.settle();
  expect(device.shown(sermon).status).toMatchObject({ phase: 'saved', canSave: false });
  expect(sent).toHaveBeenCalledTimes(1);
});
