/** @jest-environment node */
import { DeviceWorld, sermonRef, sermonValue } from '@test-utils/deviceWorld';

import { captureOutlinePointPlacement, retryRetainedSermonPoint } from '@/data-engine/outlinePointPlacement';
import { readSermonPointMoveRecovery } from '@/data-engine/sermonPointMoveRecovery';
import { projectOutlinePoint } from '@/utils/outlineDnd';
import { replaceSermonOutline } from '@/utils/sermonThoughtEdits';

import type { DocumentData, ResourceSnapshot } from '@/data-engine/types';
import type { Sermon, SermonOutline } from '@/models/models';

it.each(['editor', 'notice', 'restart', 'no clock', 'reject recovery'] as const)(
  'recovers just the third move after the second hit a locked point (%s)', async mode => {
    const world = new DeviceWorld();
    try {
      // A fourth point distinguishes the desired gesture from restoring the entire rejected draft.
      const outline: SermonOutline = { introduction: [], conclusion: [],
        main: ['grace', 'faith', 'hope', 'works'].map(id => ({ id, text: id })) };
      const thoughts = [{ id: 'thought', text: 'Grace', tags: [], date: '2026-11-12', outlinePointId: 'grace' }];
      const board = { introduction: [], main: ['thought'], conclusion: [], ambiguous: [] };
      await world.seed(sermonRef, { ...sermonValue(), outline: outline as unknown as DocumentData, thoughts, structure: board, thoughtsBySection: board });
      const mac = await world.device('mac'), editor = await mac.open(sermonRef);
      const phone = await world.device('phone'), mobile = await phone.open(sermonRef);
      const time = () => mode === 'no clock' ? null : mac.clock.capture('owner') ?? null;
      const plan = (value: DocumentData | null) => value?.outline as unknown as SermonOutline;
      const order = (value: DocumentData | null) => plan(value).main.map(row => row.id);
      const move = (id: string, previous: string | null, next: string | null) => mac.run(async () => {
        const shown = editor.getState().checkpoint;
        const before = plan(shown.draft);
        const after = projectOutlinePoint(before, id, { section: 'main', previous, next })!;
        const meta = shown.confirmed.metadata!;
        const gesture = captureOutlinePointPlacement(before, after, id, meta.generation, meta.revision, time())!;
        await editor.commit(value => replaceSermonOutline(value as unknown as Sermon, after) as unknown as DocumentData,
          { kind: 'outline-point-placement', move: gesture });
        return gesture.placement;
      });
      mac.goOffline();
      await phone.run(async () => {
        const shown = mobile.getState().checkpoint;
        await mobile.edit({ ...shown.draft, thoughts: [{ ...thoughts[0], isLocked: true }] }, shown, {
          field: 'thought-lock', rowIds: ['thought'], time: mode === 'no clock' ? null : phone.clock.capture('owner') ?? null,
        });
        await mobile.save();
      });
      await world.settle(); await world.advance(300_000);
      await move('works', null, 'grace');
      await world.advance(1500);
      await move('grace', 'hope', null);
      await world.advance(1500);
      const later = await move('faith', null, 'works');
      expect(order(editor.getState().checkpoint.draft)).toEqual(['faith', 'works', 'hope', 'grace']);
      await mac.goOnline(); await world.settle();
      const rejected = editor.getState().result;
      if (rejected?.kind !== 'refused') throw new Error('The lock did not refuse the middle move');
      expect(rejected.code).toBe('outline-point-locked');
      if (mode === 'notice') await mac.run(() => mac.engine.takeStoredVersion(sermonRef, [rejected.operationId]));
      else await mac.run(() => editor.acceptRemote());
      await world.settle();
      expect(order((await world.snapshot(sermonRef)).value)).toEqual(['works', 'grace', 'faith', 'hope']);
      await mac.leave(sermonRef, false);
      if (mode === 'restart') await mac.reload();
      const [copy] = await mac.engine.listRecoveryChoices(sermonRef);
      expect(copy).toBeDefined();
      const resumed = await mac.run(() => mac.engine.recoverEditor(sermonRef, 'recovered', copy.id));
      const held = resumed.getState().checkpoint;
      expect(order(held.draft)).toEqual(['faith', 'works', 'grace', 'hope']);
      expect(held.outlinePointPlacementRetry?.placement).toMatchObject({
        pointId: 'faith', time: later.time, observedRevision: later.observedRevision,
      });
      expect(held.conflicts).toEqual([]);
      expect(readSermonPointMoveRecovery(held)?.canSave).toBe(true);
      if (mode === 'reject recovery') await mac.run(() => resumed.acceptRemote(undefined, held));
      else await mac.run(() => resumed.keepLocal(undefined, held));
      await world.settle();
      const saved = (await world.snapshot(sermonRef)).value;
      expect(order(saved)).toEqual(mode === 'reject recovery' ? ['works', 'grace', 'faith', 'hope'] : ['faith', 'works', 'grace', 'hope']);
      expect(saved?.thoughts).toMatchObject([{ ...thoughts[0], isLocked: true }]);
      expect(mac.engine.getPending()).toHaveLength(0);
    } finally { world.dispose(); }
  });

it('never restores a retired gesture on a replacement sermon or without its anchor', () => {
  const before: SermonOutline = { introduction: [], conclusion: [], main: [{ id: 'a', text: 'A' }, { id: 'b', text: 'B' }] };
  const after = { ...before, main: [...before.main].reverse() };
  const move = captureOutlinePointPlacement(before, after, 'b', 'first', 1, null)!;
  const saved: ResourceSnapshot = { resource: sermonRef, value: { outline: before as unknown as DocumentData },
    metadata: { protocol: 1, revision: 2, generation: 'first', deleted: false } };
  expect(retryRetainedSermonPoint({ ...saved, metadata: { ...saved.metadata!, generation: 'second' } }, move)).toBeUndefined();
  expect(retryRetainedSermonPoint({ ...saved, value: { outline: { introduction: [], conclusion: [], main: [{ id: 'b', text: 'B' }] } } }, move)).toBeUndefined();
});
