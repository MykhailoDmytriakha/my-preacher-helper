/** @jest-environment node */
import { DeviceWorld } from '@test-utils/deviceWorld';


import type { ResourceRef } from '@/data-engine/types';

const day = '2026-11-12T12:00:00.000Z';
const base = { userId: 'owner', createdAt: day, updatedAt: day };

let world: DeviceWorld;
afterEach(() => {
  world?.dispose();
  jest.restoreAllMocks();
});

describe('the workspace notice and many records in one pass', () => {
  it('is read a few times, not once for every record', async () => {
    world = new DeviceWorld();
    const count = 25;
    const refs: ResourceRef[] = Array.from({ length: count }, (_, i) => ({ collection: 'studyNotes', id: `n-7a-${i}` }));
    for (const ref of refs) await world.seed(ref, { ...base, title: `T0-${ref.id}`, content: 'C0', tags: [], scriptureRefs: [], isDraft: false });
    const laptop = await world.device('laptop');
    for (const ref of refs) { await laptop.open(ref); await laptop.leave(ref); }

    const origSend = laptop.transport.send.bind(laptop.transport);
    let failAll = true;
    jest.spyOn(laptop.transport, 'send').mockImplementation(async command => {
      if (failAll) throw new Error('network down');
      return origSend(command);
    });

    // Queue 25 one-shot saves offline, then fail 3 times so all 25 are at attempts: 3 (still silent)
    laptop.goOffline();
    for (const ref of refs) {
      await laptop.run(async () => {
        const ed = await laptop.engine.openEditor(ref, `action:${ref.id}:1`);
        try { await ed.commit(cur => ({ ...cur!, title: `T1-${ref.id}` })); } finally { await ed.close({ flush: false }); }
      });
    }
    await world.settle();
    await laptop.goOnline();
    await world.settle(); // attempt 1
    await world.advance(11_000); await world.settle(); // attempt 2
    await world.advance(11_000); await world.settle(); // attempt 3
    expect(laptop.engine.getPending().every(e => e.state === 'unknown' && e.attempts === 3)).toBe(true);

    // Pass 4: all 25 fail their 4th attempt in ONE pass -> count workspaceNotice callbacks!
    let failNotifications = 0;
    const stopFail = laptop.engine.subscribeSavedWork(() => { failNotifications += 1; }, { workspaceNotice: true });
    await world.advance(11_000);
    await world.settle();
    stopFail();

    expect(laptop.engine.getPending().every(e => e.state === 'unknown' && e.attempts === 4)).toBe(true);

    // Pass 5: network recovers, all 25 succeed in ONE pass -> count workspaceNotice callbacks!
    failAll = false;
    let recoverNotifications = 0;
    const stopRecover = laptop.engine.subscribeSavedWork(() => { recoverNotifications += 1; }, { workspaceNotice: true });
    await world.advance(35_000);
    await world.settle();
    stopRecover();

    expect(laptop.engine.getPending().filter(e => e.state !== 'acknowledged')).toEqual([]);
    // Both passes should be coalesced (at most a couple notifications), NOT a storm of 25+ separate calls!
    expect({
      failStorm: failNotifications > 3 ? failNotifications : 'ok',
      recoverStorm: recoverNotifications > 3 ? recoverNotifications : 'ok',
    }).toEqual({ failStorm: 'ok', recoverStorm: 'ok' });
  }, 60_000);
});
