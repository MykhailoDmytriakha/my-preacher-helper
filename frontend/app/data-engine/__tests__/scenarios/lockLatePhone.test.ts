/** @jest-environment node */
import { DeviceWorld, type WorldDevice } from '@test-utils/deviceWorld';
import { droppedProof } from '@test-utils/droppedEvidence';
import { initial } from '@test-utils/newDocumentFields';
import { deliver } from '@test-utils/twoDeviceStories';

import type { DocumentData } from '@/data-engine/types';

const ref = { collection: 'sermons', id: 'sermon' };
const rows = (doc: DocumentData) => doc.thoughts as DocumentData[];
const locks = (doc: DocumentData) => Object.fromEntries(rows(doc).map(row => [row.id, Boolean(row.isLocked)]));

it('orders a late phone command separately on an existing thought and one added by a queued Save', async () => {
  const world = new DeviceWorld();
  try {
    const write = async (device: WorldDevice, rowIds: string[], isLocked: boolean) => {
      const editor = device.editors.get('sermons/sermon')!;
      const shown = editor.getState().checkpoint;
      const time = device.clock.capture('owner');
      expect(time).toBeDefined();
      await device.run(async () => {
        const thoughts = rows(shown.draft!).map(row => rowIds.includes(String(row.id)) ? { ...row, isLocked } : row);
        await editor.edit({ ...shown.draft!, thoughts }, shown, { field: 'thought-lock', rowIds, time: time! });
        await editor.save();
      });
      await world.advance(1500);
      return time;
    };
    const sermon = initial.sermons;
    const card = rows(sermon)[0];
    const old = { ...card, id: 'old', text: 'First', date: '2026-11-01' };
    const opening = { ...sermon.structure as DocumentData, main: ['old'] };
    const full = { ...opening, main: ['old', 'card'] };
    await world.seed(ref, { ...sermon, thoughts: [old], structure: opening, thoughtsBySection: opening });
    const mac = await world.device('mac');
    await mac.open(ref);
    mac.goOffline();
    await mac.save(ref, doc => ({ ...doc, thoughts: [old, card], structure: full, thoughtsBySection: full }));
    await world.advance(1500);
    const both = await write(mac, ['old', 'card'], true);
    await deliver(world, mac, 1, true);
    const birth = (await world.snapshot(ref)).metadata!.revision;
    expect(birth).toBe(2);
    const phone = await world.device('phone');
    await phone.open(ref);
    await phone.saveField(ref, 'title', 'From the phone');
    expect((await world.snapshot(ref)).metadata!.revision).toBe(3);
    phone.goOffline();
    await write(phone, ['old', 'card'], true);
    await write(phone, ['old'], false);
    const last = await write(mac, ['card'], false);
    const transport = jest.spyOn(mac.transport, 'send');
    await mac.goOnline();
    const actions = transport.mock.calls.flatMap(([command]) => command.kind === 'update' ? command.thoughtLockActions ?? [] : []);
    expect(actions).toEqual(expect.arrayContaining([
      expect.objectContaining({ rowId: 'old', rowCreatedAt: old.date, time: both, observedRevision: 1 }),
      expect.objectContaining({ rowId: 'card', rowCreatedAt: card.date, time: both, observedRevision: birth }),
      expect.objectContaining({ rowId: 'card', rowCreatedAt: card.date, time: last, observedRevision: birth }),
    ]));
    expect(locks((await world.snapshot(ref)).value!)).toEqual({ old: true, card: false });
    await phone.goOnline();
    await mac.refresh(ref);
    await world.settle();
    const end = (await world.snapshot(ref)).value!;
    expect(end.title).toBe('From the phone');
    expect(rows(end).map(row => row.text)).toEqual([old.text, card.text]);
    expect(locks(end)).toEqual({ old: false, card: false });
    expect(locks(mac.shown(ref).draft!)).toEqual(locks(end));
    expect(locks(phone.shown(ref).draft!)).toEqual(locks(end));
    expect(droppedProof()).toEqual([]);
    expect(await world.questions()).toEqual([]);
  } finally { world.dispose(); jest.restoreAllMocks(); }
});
