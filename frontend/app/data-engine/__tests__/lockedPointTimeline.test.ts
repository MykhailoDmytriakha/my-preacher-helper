/** @jest-environment node */
import { DeviceWorld, sermonRef, sermonValue } from '@test-utils/deviceWorld';

import { captureOutlineSubpointMove } from '@/data-engine/outlineSubpointMove';
import { placeOutlineSubpoint } from '@/utils/outlineDnd';
import { replaceSermonOutline } from '@/utils/sermonThoughtEdits';

import type { DocumentData } from '@/data-engine/types';
import type { Sermon, SermonOutline } from '@/models/models';

it.each(['move first', 'lock first', 'no lock time'] as const)('keeps the lock when the offline subpoint arrives (%s)', async order => {
  const world = new DeviceWorld();
  try {
    const outline: SermonOutline = {
      introduction: [{ id: 'opening', text: 'Opening', subPoints: [{ id: 'question', text: 'Question', position: 1000 }] }],
      main: [{ id: 'faith', text: 'Faith' }], conclusion: [],
    };
    const thoughts = ['one', 'two'].map(id => ({ id, text: id, tags: [], date: '2026-11-12', outlinePointId: 'opening', subPointId: 'question' }));
    const board = { introduction: ['one', 'two'], main: [], conclusion: [], ambiguous: [] };
    await world.seed(sermonRef, { ...sermonValue(), outline: outline as unknown as DocumentData, thoughts, structure: board, thoughtsBySection: board });
    const mac = await world.device('mac'), editor = await mac.open(sermonRef);
    const phone = await world.device('phone'), mobile = await phone.open(sermonRef);
    mac.goOffline();
    const move = () => mac.run(async () => {
      const after = placeOutlineSubpoint(outline, 'question', { parentId: 'faith', previous: null, next: null })!;
      const stamp = captureOutlineSubpointMove(outline, after, 'question', 1, mac.clock.capture('owner') ?? null)!;
      await editor.commit(value => replaceSermonOutline(value as unknown as Sermon, after) as unknown as DocumentData,
        { kind: 'outline-subpoint-placement', move: stamp });
    });
    if (order !== 'lock first') { await move(); await world.advance(300_000); }
    await phone.run(async () => {
      const shown = mobile.getState().checkpoint;
      const next = { ...shown.draft, thoughts: thoughts.map(row => ({ ...row, isLocked: true })) };
      // The structure screen captures the lock at the tap, before autosave or delivery.
      await mobile.edit(next, shown, { field: 'thought-lock', rowIds: ['one', 'two'],
        time: order === 'no lock time' ? null : phone.clock.capture('owner') ?? null });
      await mobile.save();
    });
    await world.settle();
    if (order === 'lock first') { await world.advance(300_000); await move(); }
    await mac.goOnline(); await world.settle();
    const earlier = order === 'move first';
    const saved = (await world.snapshot(sermonRef)).value!;
    const expected = earlier ? 'faith' : 'opening';
    expect(saved.thoughts).toMatchObject(thoughts.map(row => ({ id: row.id, isLocked: true, outlinePointId: expected, subPointId: 'question' })));
    const plan = saved.outline as unknown as SermonOutline;
    expect((earlier ? plan.main : plan.introduction)[0].subPoints?.map(row => row.id)).toEqual(['question']);
    expect((await world.questions()).map(q => q.kind)).toEqual(earlier ? [] : ['refused']);
  } finally { world.dispose(); }
});
