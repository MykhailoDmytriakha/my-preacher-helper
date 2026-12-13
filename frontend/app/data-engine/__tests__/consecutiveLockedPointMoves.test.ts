/** @jest-environment node */
import { DeviceWorld, sermonRef, sermonValue } from '@test-utils/deviceWorld';

import { editorIdentity, recoveryEditorIdentity } from '@/data-engine/editorIdentity';
import { captureOutlinePointPlacement } from '@/data-engine/outlinePointPlacement';
import { readSermonPointMoveRecovery } from '@/data-engine/sermonPointMoveRecovery';
import { projectOutlinePoint } from '@/utils/outlineDnd';
import { replaceSermonOutline } from '@/utils/sermonThoughtEdits';

import type { DocumentData } from '@/data-engine/types';
import type { Sermon, SermonOutline } from '@/models/models';

const identity = (id: string) => editorIdentity('mac', sermonRef, 'sermon', id);
const plan = (value: DocumentData | null) => value?.outline as unknown as SermonOutline;
const order = (value: DocumentData | null) => plan(value).main.map(row => row.id);

it.each(['start', 'end', 'reload', 'notice', 'notice after reopening', 'copy open elsewhere', 'presence unknown',
  'discard', 'all locked', 'partly locked', 'interior', 'later words', 'second predates lock', 'lock time unknown', 'third first'] as const)(
  'separates later moves and preserves their original clocks after the first hit a lock (%s)', async mode => {
    const world = new DeviceWorld();
    try {
      const original = ['grace', 'faith', 'hope', ...(mode === 'interior' ? ['peace'] : []), 'works'];
      const outline = { introduction: [], conclusion: [], main: original.map(id => ({ id, text: id })) };
      const members = ['grace', 'works', 'faith', ...(mode === 'partly locked' ? ['faith'] : [])];
      const thoughts = members.map((id, i) => ({ id: 'thought-' + i, outlinePointId: id, text: id, tags: [], date: '2026-11-12' }));
      const board = { introduction: [], main: thoughts.map(t => t.id), conclusion: [], ambiguous: [] };
      await world.seed(sermonRef, { ...sermonValue(), outline, thoughts, structure: board, thoughtsBySection: board });
      const useReopenedNotice = ['notice after reopening', 'copy open elsewhere', 'presence unknown'].includes(mode);
      let held: boolean | null = false;
      const mac = await world.device('mac', 0, useReopenedNotice ? {
        recoveryPresence: { hold: () => () => undefined, held: async () => held },
      } : {});
      let editor = await mac.open(sermonRef);
      const phone = await world.device('phone'), mobile = await phone.open(sermonRef);
      mac.goOffline();
      const locked = thoughts.map((row, i) => i < 2 || (i === 2 && ['all locked', 'partly locked'].includes(mode))
        ? { ...row, isLocked: true } : row);
      const lockLater = mode === 'second predates lock';
      const lock = (includeGrace: boolean) => phone.run(async () => {
        const shown = mobile.getState().checkpoint;
        const rows = includeGrace ? locked : [thoughts[0], ...locked.slice(1)];
        const open = shown.draft?.thoughts as DocumentData[];
        const rowIds = rows.filter((t, i) => 'isLocked' in t && !open[i].isLocked).map(t => t.id);
        await mobile.edit({ ...shown.draft, thoughts: rows }, shown, {
          field: 'thought-lock', rowIds, time: mode === 'lock time unknown' ? null : phone.clock.capture('owner') ?? null,
        });
        await mobile.save();
      });
      await lock(!lockLater);
      await world.advance(1000);
      const move = (id: string, previous: string | null, next: string | null) => mac.run(async () => {
        const shown = editor.getState().checkpoint, start = plan(shown.draft);
        const after = projectOutlinePoint(start, id, { section: 'main', previous, next })!;
        const { generation, revision } = shown.confirmed.metadata!;
        const captured = captureOutlinePointPlacement(start, after, id, generation, revision, mode === 'start' ? null : mac.clock.capture('owner') ?? null)!;
        await editor.commit(value => replaceSermonOutline(value as unknown as Sermon, after) as unknown as DocumentData,
          { kind: 'outline-point-placement', move: captured });
        return captured.placement;
      });
      await move('works', null, 'grace');
      await world.advance(500);
      const second = await move('grace', mode === 'interior' ? 'peace' : 'hope', null);
      await world.advance(500);
      const last = mode === 'interior' ? await move('faith', 'hope', 'peace')
        : mode === 'end' ? await move('faith', 'grace', null) : await move('faith', null, 'works');
      expect(order(editor.getState().checkpoint.draft)).toEqual(mode === 'interior' ? ['works', 'hope', 'faith', 'peace', 'grace'] : mode === 'end'
        ? ['works', 'hope', 'grace', 'faith'] : ['faith', 'works', 'hope', 'grace']);
      if (lockLater) {
        await world.advance(1000);
        await lock(true);
        await world.settle();
      }
      expect((await world.snapshot(sermonRef)).value?.thoughts).toEqual(locked);
      const scratch = [{ id: 'later', text: 'Words after the refused moves', createdAt: '2026-11-12T10:00:00.000Z' }];
      if (mode === 'later words') await mac.run(() => editor.commit(value => ({ ...value!, scratch })));
      if (mode === 'reload') {
        await mac.leave(sermonRef, false);
        await mac.reload();
        mac.goOffline();
        editor = await mac.open(sermonRef);
      }
      await mac.goOnline();
      await world.settle();
      const answer = editor.getState().result;
      if (answer?.kind !== 'refused') throw Error('First move should hit the lock');
      expect(answer.code).toBe('outline-point-locked');
      if (mode === 'notice') await mac.run(() => mac.engine.takeStoredVersion(sermonRef, [answer.operationId]));
      else await mac.run(() => editor.acceptRemote());
      await world.settle();
      expect(order((await world.snapshot(sermonRef)).value)).toEqual(original);
      await mac.leave(sermonRef, false);
      if (mode === 'reload') await mac.reload();
      const copies = await mac.engine.listRecoveryChoices(sermonRef);
      const find = (rows: typeof copies, id: string) => rows.find(copy => copy.record.retainedManualChoice?.outlinePointPlacement?.placement.pointId === id);
      expect(copies).toHaveLength(mode === 'later words' ? 3 : 2);
      const first = ['faith', 'grace', 'hope', 'works'];
      if (mode === 'third first') {
        const faith = find(copies, 'faith')!;
        const direct = await mac.run(() => mac.engine.recoverEditor(sermonRef, identity('direct'), faith.id));
        const shown = direct.getState().checkpoint;
        expect(order(shown.draft)).toEqual(first);
        await mac.run(() => direct.keepLocal(undefined, shown));
        await world.settle();
        expect(order((await world.snapshot(sermonRef)).value)).toEqual(first);
      }
      const grace = find(copies, 'grace');
      expect(grace).toBeDefined();
      const priorId = useReopenedNotice ? recoveryEditorIdentity(identity('middle'), 'copy') : identity('middle');
      const prior = await mac.run(() => mac.engine.recoverEditor(sermonRef, priorId, grace!.id));
      const linked = prior.getState().checkpoint;
      expect(linked.outlinePointPlacementRetry?.placement).toMatchObject({ pointId: 'grace', time: second.time, observedRevision: second.observedRevision });
      expect(order(linked.draft)).toEqual([...original.slice(1, -1), 'grace', 'works']);
      if (mode === 'discard') await mac.run(() => prior.acceptRemote(undefined, linked));
      else {
        await mac.run(() => prior.keepLocal(undefined, linked));
        await world.settle();
        if (lockLater) expect(prior.getState().result?.kind).toBe('acknowledged');
        else {
          expect(prior.getState().result).toMatchObject({ kind: 'refused', code: 'outline-point-locked' });
          if (useReopenedNotice) {
            const refusal = prior.getState().result!;
            held = mode === 'presence unknown' ? null : mode === 'copy open elsewhere';
            await mac.reload();
            expect(await mac.run(() => mac.engine.takeStoredVersion(sermonRef, [refusal.operationId]))).toBe(1);
            await world.settle();
            held = false;
            const remaining = await mac.engine.listRecoveryChoices(sermonRef);
            expect(mac.engine.getPending()).toHaveLength(0);
            expect(find(remaining, 'faith')).toBeDefined();
            if (mode !== 'notice after reopening') {
              expect(find(remaining, 'grace')).toBeDefined();
              return;
            }
            expect(find(remaining, 'grace')).toBeUndefined();
          } else await mac.run(() => prior.acceptRemote(undefined, prior.getState().checkpoint));
        }
      }
      await world.settle();
      const restored = lockLater ? ['faith', 'hope', 'grace', 'works'] : mode === 'third first' ? first : original;
      expect(order((await world.snapshot(sermonRef)).value)).toEqual(restored);
      const available = await mac.engine.listRecoveryChoices(sermonRef);
      const applied = mode === 'interior' ? ['grace', 'hope', 'faith', 'peace', 'works']
        : mode === 'end' ? ['grace', 'hope', 'works', 'faith'] : lockLater ? restored : first;
      if (mode !== 'third first') {
        const position = find(available, 'faith');
        expect(position).toBeDefined();
        const resumed = await mac.run(() => mac.engine.recoverEditor(sermonRef, identity('recovered'), position!.id));
        const held = resumed.getState().checkpoint;
        expect(order(held.draft)).toEqual(applied);
        expect(readSermonPointMoveRecovery(held)?.canSave).toBe(true);
        expect(held.outlinePointPlacementRetry?.placement).toMatchObject({ pointId: 'faith', time: last.time, observedRevision: last.observedRevision });
        if (mode === 'discard') await mac.run(() => resumed.acceptRemote(undefined, held));
        else {
          await mac.run(() => resumed.keepLocal(undefined, held));
          await world.settle();
          if (mode === 'all locked') {
            expect(resumed.getState().result).toMatchObject({ kind: 'refused', code: 'outline-point-locked' });
            await mac.run(() => resumed.acceptRemote(undefined, resumed.getState().checkpoint));
          }
        }
        await world.settle();
      }
      if (mode === 'later words') {
        const [extra] = await mac.engine.listRecoveryChoices(sermonRef);
        const words = await mac.run(() => mac.engine.recoverEditor(sermonRef, identity('words'), extra.id));
        const shown = words.getState().checkpoint;
        expect(shown.draft?.scratch).toEqual(scratch);
        expect(order(shown.draft)).toEqual(applied);
        await mac.run(() => words.save());
        await world.settle();
        expect((await world.snapshot(sermonRef)).value?.scratch).toEqual(scratch);
      }
      const saved = (await world.snapshot(sermonRef)).value;
      expect(order(saved)).toEqual(mode === 'discard' || mode === 'all locked' ? original : applied);
      expect(saved?.thoughts).toEqual(locked);
      expect(await world.questions()).toEqual([]);
      expect(await mac.engine.listRecoveryChoices(sermonRef)).toHaveLength(0);
      expect(mac.engine.getPending()).toHaveLength(0);
    } finally { world.dispose(); }
  });
