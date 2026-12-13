/** @jest-environment node */
import { DeviceWorld } from '@test-utils/deviceWorld';
import { deferred } from '@test-utils/deferred';

import type { DocumentData, ResourceRef } from '@/data-engine/types';

const day = '2026-11-12T12:00:00.000Z';
const base = { userId: 'owner', createdAt: day, updatedAt: day };

let world: DeviceWorld;
afterEach(() => {
  world?.dispose();
  jest.restoreAllMocks();
});

describe('the workspace banner while one document of a delivery pass hangs on the network', () => {
  it('the banner hears about a document that ends in a conflict while another document is still waiting for the network', async () => {
    world = new DeviceWorld();
    const refA: ResourceRef = { collection: 'studyNotes', id: 'n-3e2-a' };
    const refB: ResourceRef = { collection: 'studyNotes', id: 'n-3e2-b' };
    await world.seed(refA, { ...base, title: 'A0', content: 'CA0', tags: [], scriptureRefs: [], isDraft: false });
    await world.seed(refB, { ...base, title: 'B0', content: 'CB0', tags: [], scriptureRefs: [], isDraft: false });

    const laptop = await world.device('laptop');
    const phone = await world.device('phone');

    const oneShotCommit = async (device: typeof laptop, ref: ResourceRef, updater: (cur: DocumentData | null) => DocumentData) => {
      await device.run(async () => {
        const ed = await device.engine.openEditor(ref, `action:${ref.id}:${Math.random()}`);
        try { await ed.commit(updater); } finally { await ed.close({ flush: false }); }
      });
    };

    // Prime laptop cache for A and B first
    await laptop.open(refA); await laptop.leave(refA);
    await laptop.open(refB); await laptop.leave(refB);

    laptop.goOffline();
    await oneShotCommit(laptop, refA, cur => ({ ...cur!, title: 'A-laptop' }));
    await oneShotCommit(laptop, refB, cur => ({ ...cur!, title: 'B-laptop' }));
    await world.settle();

    // Phone conflicts on A ONLY!
    await oneShotCommit(phone, refA, cur => ({ ...cur!, title: 'A-phone' }));
    await world.settle();

    // Make B hang on network while A returns conflict immediately!
    const blockB = deferred<void>();
    const origSend = laptop.transport.send.bind(laptop.transport);
    let bStarted = false;
    jest.spyOn(laptop.transport, 'send').mockImplementation(async command => {
      if (command.resource.id === 'n-3e2-b') {
        bStarted = true;
        await blockB.promise;
      }
      return origSend(command);
    });

    let notifiedWhileBBlocked = 0;
    const stop = laptop.engine.subscribeSavedWork(() => {
      notifiedWhileBBlocked += 1;
    }, { workspaceNotice: true });

    try {
      const online = laptop.goOnline();
      for (let i = 0; i < 400 && !bStarted; i += 1) await Promise.resolve();
      for (let i = 0; i < 50; i += 1) await Promise.resolve();

      expect(bStarted).toBe(true);
      expect(notifiedWhileBBlocked).toBeGreaterThan(0);

      blockB.resolve();
      await online;
      await world.settle();
    } finally {
      blockB.resolve();
      stop();
    }
  });

  /** Two documents: the first is saved while the connection is poor, the second is the one that hangs. */
  async function twoDocuments() {
    world = new DeviceWorld();
    const refA: ResourceRef = { collection: 'studyNotes', id: 'n-a' };
    const refB: ResourceRef = { collection: 'studyNotes', id: 'n-b' };
    await world.seed(refA, { ...base, title: 'A0', content: 'CA0', tags: [], scriptureRefs: [], isDraft: false });
    await world.seed(refB, { ...base, title: 'B0', content: 'CB0', tags: [], scriptureRefs: [], isDraft: false });
    const laptop = await world.device('laptop');
    await laptop.open(refA); await laptop.leave(refA);
    await laptop.open(refB); await laptop.leave(refB);
    const save = async (ref: ResourceRef, title: string) => laptop.run(async () => {
      const editor = await laptop.engine.openEditor(ref, `action:${ref.id}:${Math.random()}`);
      try { await editor.commit(current => ({ ...current!, title })); } finally { await editor.close({ flush: false }); }
    });
    const origSend = laptop.transport.send.bind(laptop.transport);
    const behaviour = { aFails: true, bHangs: false, bStarted: false, release: deferred<void>() };
    jest.spyOn(laptop.transport, 'send').mockImplementation(async command => {
      if (command.resource.id === refA.id && behaviour.aFails) throw new Error('the answer did not come back');
      if (command.resource.id === refB.id && behaviour.bHangs) { behaviour.bStarted = true; await behaviour.release.promise; }
      return origSend(command);
    });
    /** Sends of A that fail one after another, each retried by the engine on its own after its pause. */
    const failA = async (attempts: number) => {
      await save(refA, 'A-laptop');
      for (let attempt = 1; attempt < attempts; attempt += 1) { await world.settle(); await world.advance(11_000); }
      await world.settle();
    };
    /** The connection returns for a pass in which B hangs; A is sent in that pass too. */
    const passWithBHanging = async (listener: () => void) => {
      laptop.goOffline();
      await save(refB, 'B-laptop');
      await world.settle();
      behaviour.bHangs = true;
      const stop = laptop.engine.subscribeSavedWork(listener, { workspaceNotice: true });
      const online = laptop.goOnline();
      for (let i = 0; i < 400 && !behaviour.bStarted; i += 1) await Promise.resolve();
      for (let i = 0; i < 80; i += 1) await Promise.resolve();
      expect(behaviour.bStarted).toBe(true);
      return { stop, finish: async () => { behaviour.release.resolve(); await online; await world.settle(); } };
    };
    return { laptop, failA, passWithBHanging, behaviour };
  }

  it('the banner hears at once that a document has used up its retries while another document is still waiting for the network', async () => {
    const { failA, passWithBHanging } = await twoDocuments();
    await failA(3);                       // three unanswered sends: still «on its way», nothing is said yet
    let heard = 0;
    const pass = await passWithBHanging(() => { heard += 1; });
    try { expect(heard).toBeGreaterThan(0); } finally { await pass.finish(); pass.stop(); }
  });

  it('the banner hears at once that a document it was showing has been accepted, while another document is still waiting for the network', async () => {
    const { failA, passWithBHanging, behaviour } = await twoDocuments();
    await failA(4);                       // four unanswered sends: the banner shows it
    behaviour.aFails = false;             // the next send is answered
    let heard = 0;
    const pass = await passWithBHanging(() => { heard += 1; });
    try { expect(heard).toBeGreaterThan(0); } finally { await pass.finish(); pass.stop(); }
  });

  it('the banner stays silent about a first unanswered send while another document waits: nothing changes for the person yet', async () => {
    const { failA, passWithBHanging } = await twoDocuments();
    await failA(1);
    let heard = 0;
    const pass = await passWithBHanging(() => { heard += 1; });
    try { expect(heard).toBe(0); } finally { await pass.finish(); pass.stop(); }
  });

  it('a pass of forty accepted Saves tells the banner once, not after each Save (the banner reads every recoverable copy each time)', async () => {
    world = new DeviceWorld();
    const refs: ResourceRef[] = Array.from({ length: 40 }, (_, index) => ({ collection: 'studyNotes', id: `n-${index}` }));
    for (const ref of refs) await world.seed(ref, { ...base, title: 'T0', content: 'C0', tags: [], scriptureRefs: [], isDraft: false });
    const laptop = await world.device('laptop');
    for (const ref of refs) { await laptop.open(ref); await laptop.leave(ref); }
    laptop.goOffline();
    for (const ref of refs) {
      await laptop.run(async () => {
        const editor = await laptop.engine.openEditor(ref, `action:${ref.id}:${Math.random()}`);
        try { await editor.commit(current => ({ ...current!, title: 'T-laptop' })); } finally { await editor.close({ flush: false }); }
      });
    }
    await world.settle();
    let heard = 0;
    const stop = laptop.engine.subscribeSavedWork(() => { heard += 1; }, { workspaceNotice: true });
    try {
      await laptop.goOnline();
      await world.settle();
      expect(laptop.engine.getPending().filter(entry => entry.state !== 'acknowledged')).toEqual([]);
      expect(heard).toBe(1);
    } finally { stop(); }
  });
});
