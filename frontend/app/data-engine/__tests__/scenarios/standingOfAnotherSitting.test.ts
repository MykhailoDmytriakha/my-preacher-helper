/** @jest-environment node */
import { deferred } from '@test-utils/deferred';
import { DeviceWorld } from '@test-utils/deviceWorld';
import { initial } from '@test-utils/newDocumentFields';

import { requestOwnerJson } from '@/services/ownerHttpTransport.client';

import { savedFieldDrafts } from '@/data-engine/documentFieldAction';
import { captureStudyNoteReferenceChange } from '@/data-engine/studyNoteReferenceMerge';

import type { ActionTime } from '@/data-engine/actionClock';
import type { CommitRequest } from '@/data-engine/commits';
import type { SessionCheckpoint } from '@/data-engine/session';
import type { DocumentData, ResourceRef } from '@/data-engine/types';

const day = '2026-11-12T12:00:00.000Z';
const base = { userId: 'owner', createdAt: day, updatedAt: day };

let world: DeviceWorld;
afterEach(() => {
  world?.dispose();
  jest.restoreAllMocks();
});

const pastTime = (offsetMs: number, widthMs = 10): ActionTime => ({
  earliestMs: world.now - 600_000 + offsetMs,
  latestMs: world.now - 600_000 + offsetMs + widthMs,
});

async function saveWhileDirty(device: Awaited<ReturnType<DeviceWorld['device']>>, ref: ResourceRef) {
  for (let i = 0; i < 6 && device.shown(ref).status.canSave; i += 1) {
    await device.save(ref);
    await world.settle();
    await world.advance(5000);
  }
}

describe('what is known of one sitting is not used for another', () => {
  it('the notice of a new account does not wait for the quiet moment of the former one', async () => {
    world = new DeviceWorld();
    const refA: ResourceRef = { collection: 'studyNotes', id: 'n-5e-a' };
    const refB1: ResourceRef = { collection: 'studyNotes', id: 'n-5e-b1' };
    const refB2: ResourceRef = { collection: 'studyNotes', id: 'n-5e-b2' };
    await world.seed(refA, { ...base, title: 'A0', content: 'C', tags: [], scriptureRefs: [], isDraft: false });
    await world.seed(refB1, { ...base, title: 'B1-0', content: 'C', tags: [], scriptureRefs: [], isDraft: false });
    await world.seed(refB2, { ...base, title: 'B2-0', content: 'C', tags: [], scriptureRefs: [], isDraft: false });

    const laptop = await world.device('laptop');
    await laptop.open(refA); await laptop.leave(refA);
    await laptop.open(refB1); await laptop.leave(refB1);
    await laptop.open(refB2); await laptop.leave(refB2);

    const origSend = laptop.transport.send.bind(laptop.transport);
    const failA = true;
    const failB1 = true;
    let failB2 = true;
    let hangB2 = false;
    let b1AttemptsInPass = 0;
    let b2Started = false;
    const releaseB2 = deferred<void>();
    jest.spyOn(laptop.transport, 'send').mockImplementation(async command => {
      if (command.resource.id === refA.id && failA) throw new Error('net down A');
      if (command.resource.id === refB1.id && failB1) { b1AttemptsInPass += 1; throw new Error('net down B1'); }
      if (command.resource.id === refB2.id && hangB2) { b2Started = true; await releaseB2.promise; }
      if (command.resource.id === refB2.id && failB2) throw new Error('net down B2');
      return origSend(command);
    });

    // Step 1: refA fails attempt 1
    laptop.goOffline();
    await laptop.run(async () => {
      const edA = await laptop.engine.openEditor(refA, `action:${refA.id}:1`);
      try { await edA.commit(cur => ({ ...cur!, title: 'A1' })); } finally { await edA.close({ flush: false }); }
    });
    await world.settle();
    await laptop.goOnline();
    await world.settle(); // refA=1

    // Step 2: queue refB1 offline -> goOnline -> refA=2, refB1=1
    laptop.goOffline();
    await laptop.run(async () => {
      const edB1 = await laptop.engine.openEditor(refB1, `action:${refB1.id}:1`);
      try { await edB1.commit(cur => ({ ...cur!, title: 'B1-1' })); } finally { await edB1.close({ flush: false }); }
    });
    await world.settle();
    await laptop.goOnline();
    await world.settle(); // refA=2, refB1=1

    // Step 3: queue refB2 offline (already in journal so later pass triggers NO commit-prep progress!) -> goOnline -> refA=3, refB1=2, refB2=1
    laptop.goOffline();
    await laptop.run(async () => {
      const edB2 = await laptop.engine.openEditor(refB2, `action:${refB2.id}:1`);
      try { await edB2.commit(cur => ({ ...cur!, title: 'B2-1' })); } finally { await edB2.close({ flush: false }); }
    });
    await world.settle();
    await laptop.goOnline();
    await world.settle(); // refA=3, refB1=2, refB2=1
    expect(laptop.engine.getPending().find(e => e.command.resource.id === refA.id)?.attempts).toBe(3);
    expect(laptop.engine.getPending().find(e => e.command.resource.id === refB1.id)?.attempts).toBe(2);
    expect(laptop.engine.getPending().find(e => e.command.resource.id === refB2.id)?.attempts).toBe(1);

    // Subscribe to workspaceNotice
    let notifications = 0;
    const stop = laptop.engine.subscribeSavedWork(() => { notifications += 1; }, { workspaceNotice: true });

    try {
      // Pass 4 via goOffline->goOnline (fires at +0ms so G1's 500ms `quiet` timer is STILL armed after settle!):
      // refA hits attempt 4 (fires standing() & arms 500ms quiet timer with generation G1), refB1 hits attempt 3 (still silent), refB2 hits 2
      laptop.goOffline();
      await laptop.goOnline();
      await world.settle();
      expect(laptop.engine.getPending().find(e => e.command.resource.id === refA.id)?.attempts).toBe(4);
      expect(laptop.engine.getPending().find(e => e.command.resource.id === refB1.id)?.attempts).toBe(3);
      expect(notifications).toBeGreaterThan(0);

      // Switch account (bumps generation G1 -> G3) while STILL at 0ms of G1's 500ms quiet window!
      laptop.goOffline();
      laptop.engine.setOwner(null);
      laptop.engine.setOwner('owner');
      await world.settle();
      // Reset counter right before refB1's 4th failure pass (while G1's 500ms quiet timer is STILL armed!)
      notifications = 0;
      b1AttemptsInPass = 0;
      hangB2 = true;

      // Go online within the 500ms quiet window (strictly before 500ms!):
      // Wait for BOTH refB1's `undelivered` event AND refB2 hanging (at t=100ms < 500ms!)
      let b1Undelivered = false;
      const stopSpy = laptop.runtime.subscribe(ev => {
        if (ev.kind === 'undelivered' && ev.attempts === 4) b1Undelivered = true;
      });
      laptop.online = true;
      laptop.run(() => laptop.engine.setOnline(true));
      jest.advanceTimersByTime(100);
      for (let i = 0; i < 400 && (!b2Started || !b1Undelivered); i += 1) {
        await Promise.resolve();
        if (i % 20 === 0) jest.advanceTimersByTime(0);
      }
      stopSpy();
      const beforeTimer = notifications;
      expect({ b1AttemptsInPass, b1Undelivered, b2Started }).toEqual({ b1AttemptsInPass: 1, b1Undelivered: true, b2Started: true });

      // Now advance well past G1's 500ms quiet timer (2000ms) while refB2 STILL hangs!
      // G1's timer fires at t=500ms, sees `generation (G1) !== this.generation (G3)`, resets `missed = false` and RETURNS WITHOUT NOTIFYING!
      jest.advanceTimersByTime(2_000);
      for (let i = 0; i < 100; i += 1) {
        await Promise.resolve();
        if (i % 20 === 0) jest.advanceTimersByTime(0);
      }

      // refB1 hit attempt 4 (shownNow=true) while refB2 hangs — listener MUST have been notified!
      expect({ b1Undelivered, b2Started, beforeTimer, notifications }).toEqual({
        b1Undelivered: true,
        b2Started: true,
        beforeTimer: expect.any(Number),
        notifications: 1,
      });

      failB2 = false;
      releaseB2.resolve();
      await world.settle();
    } finally {
      stop();
    }
  }, 30_000);

  it('a place of a note changed by an ordinary save is still one of the own edits in a row', async () => {
    world = new DeviceWorld();
    const ref: ResourceRef = { collection: 'studyNotes', id: 'n-5f-own-ancestors' };
    const r0 = { id: 'ref-1', bible: 'kjv', book: 'John', chapter: 3, fromVerse: 16 };
    const r1 = { id: 'ref-1', bible: 'kjv', book: 'John', chapter: 3, fromVerse: 17 };
    const r2 = { id: 'ref-1', bible: 'kjv', book: 'John', chapter: 3, fromVerse: 18 };
    await world.seed(ref, { ...base, type: 'note', title: 'Note', content: 'Body', tags: [], scriptureRefs: [r0], isDraft: false });

    const mac = await world.device('mac');
    const editor = await mac.open(ref);
    // Unclocked device
    jest.spyOn(mac.clock, 'capture').mockReturnValue(undefined);

    mac.goOffline();
    // Save 1: edits scriptureRefs WITHOUT study-note-references action (e.g. AI analysis apply / draft restore / plain autosave edit+save)
    await mac.run(async () => {
      const cp = editor.getState().checkpoint;
      await editor.edit({ ...cp.draft!, scriptureRefs: [r1] }, cp);
      await editor.save();
    });

    // Save 2: edits the same scriptureRef via normal study-note-references action (observedRevision = confirmed rev 1)
    await mac.run(async () => {
      const cp = editor.getState().checkpoint;
      const after = { ...cp.draft!, scriptureRefs: [r2] };
      const shownChange = captureStudyNoteReferenceChange(cp.draft!, after)!;
      await editor.commit(() => after, {
        kind: 'study-note-references',
        referenceEvidence: { shownChange, observedRevisions: { 'ref-1': cp.confirmed.metadata!.revision } },
      });
    });

    await mac.goOnline();
    await world.settle();
    await world.advance(5000);

    // Single device's own offline queue must not self-conflict!
    const server = (await world.snapshot(ref)).value!;
    const questions = await world.questions();
    expect({
      fromVerse: (server.scriptureRefs as DocumentData[])[0]?.fromVerse,
      questions,
    }).toEqual({ fromVerse: 18, questions: [] });
  }, 30_000);

  it('rows edited behind an offline creation do not go over later words of the phone', async () => {
    // Part 1: Direct guard check — savedFieldDrafts must NOT adopt creationFieldOpening from a DIFFERENT generation!
    const fakeAction = {
      before: { exists: true, value: 'D0' },
      after: { exists: true, value: 'D1' },
      observedRevision: 1,
      time: { earliestMs: 1000, latestMs: 1010 },
    };
    const cp = {
      confirmed: {
        resource: { collection: 'groups', id: 'g-gen' },
        metadata: { revision: 2, generation: 'gen-B', operationId: 'op-b', updatedAt: day, deleted: false },
        value: { ...initial.groups, description: 'D-other' },
      },
      draft: { ...initial.groups, description: 'D1' },
      pending: { 'req-1': { generation: 1, value: { ...initial.groups, description: 'D1' } } },
      editGeneration: 1,
      dirty: false,
      conflicts: [],
      remoteCandidate: null,
    } as unknown as SessionCheckpoint;
    const staleReq = {
      id: 'req-1',
      baseline: { resource: { collection: 'groups', id: 'g-gen' }, metadata: null, value: null },
      creationFieldOpening: { generation: 'gen-A-DIFFERENT', actions: { groupDescriptionAction: fakeAction } },
    } as unknown as CommitRequest;
    const restored = savedFieldDrafts(cp, [staleReq]);
    const wrongGenAdopted = Object.keys(restored).length > 0;

    // Part 2: End-to-end — offline-created group Save 2 plain conflict + Save 3 earlier timed BLOCK row edit (creationRowOpening) after reload!
    world = new DeviceWorld();
    const ref: ResourceRef = { collection: 'groups', id: 'g-5g-row-save3' };
    const laptop = await world.device('laptop');
    const phone = await world.device('phone');
    const blockId = 'block';
    const seedGroup = {
      ...initial.groups,
      title: 'T0',
      description: 'D0',
      templates: [{ id: blockId, type: 'topic', title: 'Block 1', status: 'draft', content: 'B0', createdAt: day, updatedAt: day }],
    };

    laptop.goOffline();
    let editor = await laptop.open(ref, true);
    // Save 1: create offline
    await laptop.run(async () => {
      const shown = editor.getState().checkpoint;
      await editor.edit(seedGroup as unknown as DocumentData, shown);
      await editor.save();
    });
    // Save 2: untimed title edit (plain conflict, path.length === 1)
    await laptop.run(async () => {
      const shown = editor.getState().checkpoint;
      await editor.edit({ ...shown.draft!, title: 'T-laptop' }, shown, { field: 'title', time: null });
      await editor.save();
    });
    // Save 3: earlier timed block content edit @ t1=100s (stored in creationRowOpening!)
    await laptop.run(async () => {
      const shown = editor.getState().checkpoint;
      const templates = (shown.draft!.templates as DocumentData[]).map(b => b.id === blockId ? { ...b, content: 'B-laptop-earlier' } : b);
      await editor.edit({ ...shown.draft!, templates }, shown, { field: 'group-block-content', rowId: blockId, time: pastTime(100_000) });
      await editor.save();
    });

    // Save 1 reaches server, ACK lost
    const deliver = jest.mocked(requestOwnerJson).getMockImplementation()!;
    let lost = false;
    jest.mocked(requestOwnerJson).mockImplementation(async (url, options) => {
      const answer = await deliver(url, options);
      if (!lost && url.endsWith('/commands')) { lost = true; throw Object.assign(new Error('lost'), { code: 'unavailable' }); }
      return answer;
    });
    await laptop.goOnline();
    await world.settle();
    laptop.goOffline();
    jest.mocked(requestOwnerJson).mockImplementation(deliver);

    // Phone edits title (untimed) AND block content LATER @ t2=300s!
    const other = await phone.open(ref);
    await phone.run(async () => {
      const shown = other.getState().checkpoint;
      await other.edit({ ...shown.draft!, title: 'T-phone' }, shown, { field: 'title', time: null });
      const shown2 = other.getState().checkpoint;
      const templates = (shown2.draft!.templates as DocumentData[]).map(b => b.id === blockId ? { ...b, content: 'B-phone-later' } : b);
      await other.edit({ ...shown2.draft!, templates }, shown2, { field: 'group-block-content', rowId: blockId, time: pastTime(300_000) });
      await other.save();
    });
    await world.settle();
    await world.advance(30_000);

    await laptop.goOnline();
    await world.settle();
    await world.advance(5000);
    await laptop.leave(ref, true);
    await laptop.reload();
    editor = await laptop.open(ref);
    await world.settle();
    await world.advance(3000);
    expect(laptop.shown(ref).status.phase).toBe('conflict');

    const shown = editor.getState().checkpoint;
    await laptop.run(() => editor.acceptRemote(undefined, shown));
    await world.settle();
    await world.advance(5000);
    await saveWhileDirty(laptop, ref);

    const server = (await world.snapshot(ref)).value!;
    const blockContent = (server.templates as DocumentData[]).find(b => b.id === blockId)?.content;
    // Phone's later 'B-phone-later' @ 300s must not be silently overwritten by Laptop's earlier 'B-laptop-earlier' @ 100s!
    expect({ wrongGenAdopted, title: server.title, blockContent }).toEqual({ wrongGenAdopted: false, title: 'T-phone', blockContent: 'B-phone-later' });
  }, 30_000);
});
