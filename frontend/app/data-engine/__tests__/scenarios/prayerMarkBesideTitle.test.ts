/** @jest-environment node */
// BUG-20261214-prayer-status-return-beside-title. Actions from the list are one person's successive steps: the notice asks about the title
// once, and the mark made last keeps its own time, whichever way the title is answered.
import { DeviceWorld } from '@test-utils/deviceWorld';
import { waitingDocuments } from '@/components/EngineConflictBanner';
import { actionEditorIdentity } from '@/data-engine/editorIdentity';
import type { PrayerStatusOpening } from '@/data-engine/prayerStatusAction';
import type { DocumentData, ResourceRef } from '@/data-engine/types';

let world: DeviceWorld;
afterEach(() => { world?.dispose(); jest.restoreAllMocks(); });

const ref: ResourceRef = { collection: 'prayerRequests', id: 'prayer-choice' };
const base = { userId: 'owner', createdAt: '2026-11-12T12:00:00.000Z', updatedAt: '2026-11-12T12:00:00.000Z',
  title: 'Prayer', description: 'Initial', status: 'active', updates: [] };
it.each([['take',400,'answered'],['keep',400,'answered'],['take',250,'not_answered'],['keep',250,'not_answered']] as const)(
  'list actions one after another: «%s» about the title, the prayer marked answered again at %s', async (choice, last, expected) => {
  world = new DeviceWorld({locks:true});
  await world.seed(ref, base);
  const laptop = await world.device('laptop'), phone = await world.device('phone');
  await laptop.openList('prayerRequests');
  await phone.openList('prayerRequests');
  const zero = world.now - 600000;
  let sequence = 0;
  async function act(device: typeof laptop, value: string, at?: number) {
    await device.run(async () => {
      const view = await device.engine.readCollection('prayerRequests');
      const row = view.documents?.find(d => d.resource.id === ref.id);
      const editor = await device.engine.openEditor(ref, actionEditorIdentity('tab', ref, 'action-' + ++sequence, 'update'), { actionOpening: 'update' });
      try {
        const cp = editor.getState().checkpoint;
        const {generation, revision} = cp.confirmed.metadata!;
        const draft = row?.value ?? cp.draft!;
        if (!at) {
          const seen = { title: draft.title as string, generation, revision };
          await editor.commit(prev => ({...prev!, title: value}), { kind: 'prayer-title', title: { seen, time: null } });
          return;
        }
        const time = { earliestMs: zero + at*1000, latestMs: zero + at*1000 + 2 };
        const opening: PrayerStatusOpening = row?.submittedPrayerStatus ?? {generation, revision, status: draft.status as PrayerStatusOpening['status'],
          answeredAt: draft.answeredAt === undefined ? {exists:false} : {exists:true,value:draft.answeredAt as string}};
        const patch: DocumentData = {status: value, ...(value === 'answered' && {answeredAt:new Date(time.earliestMs).toISOString()})};
        await editor.commit(prev=>({...prev!, ...patch}),{kind:'prayer-status',
          status:{time,fields:value==='answered'?['status','answeredAt']:['status'],opening}});
      } finally { await editor.close({flush:false}); }
    });
    await world.settle();
  }
  laptop.goOffline();
  await act(laptop,'Laptop prayer');
  await act(laptop,'answered',100);
  await act(laptop,'not_answered',200);
  await act(phone,'Phone prayer');
  await act(phone,'not_answered',300);
  await act(laptop,'answered',last);
  await laptop.goOnline();
  await world.settle();await world.advance(4000);
  const view = await laptop.run(() => laptop.engine.readWorkspaceRecovery());
  const [entry, ...others] = waitingDocuments(view.records, view.journal, field => field, (_scope, _field, value) => String(value ?? ''), null);
  expect(others).toEqual([]);
  expect({ kind: entry.kind, asked: entry.records.map(({ checkpoint }) => checkpoint.conflicts.map(({ path }) => path.join('.'))) }).toEqual({ kind: 'conflict', asked: [['title']] });
  const shown = entry.records[0];
  let outcome = 'answered';
  await laptop.run(async () => {
    const editor = await laptop.engine.openEditor(ref, shown.editorId, { actionOpening: 'update', shownRecovery: shown } as never);
    try { await (choice === 'keep' ? editor.keepLocal(shown, undefined, null) : editor.acceptRemote(shown)); }
    catch (error) { outcome = String((error as { code?: string }).code) + ' · ' + (error as Error).message; }
    finally { await editor.close({ flush: false }); }
  });
  await world.settle(); await world.advance(4000);
  const server = (await world.snapshot(ref)).value!;
  const left = await laptop.run(() => laptop.engine.readWorkspaceRecovery());
  expect({ outcome, title: server.title, status: server.status, left: left.records.length }).toEqual({ outcome: 'answered', title: choice === 'keep' ? 'Laptop prayer' : 'Phone prayer', status: expected, left: 0 });
});
