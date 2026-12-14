/** @jest-environment node */
import { DeviceWorld } from '@test-utils/deviceWorld';
import { initial } from '@test-utils/newDocumentFields';

import { requestOwnerJson } from '@/services/ownerHttpTransport.client';

import type { ActionTime } from '@/data-engine/actionClock';
import type { ResourceRef } from '@/data-engine/types';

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

describe('an answer about one field keeps the later words of another', () => {
  it('«Take saved» about the place of a comment keeps the words of a later Save', async () => {
    world = new DeviceWorld();
    const ref: ResourceRef = { collection: 'studyNotes', id: 'n-2a-comment-place-save2' };
    const p0 = { id: 'p1', bible: 'kjv', book: 'John', chapter: 3, fromVerse: 16 };
    const pLaptop = { id: 'p1', bible: 'kjv', book: 'John', chapter: 3, fromVerse: 17 };
    const pPhone = { id: 'p1', bible: 'kjv', book: 'John', chapter: 3, fromVerse: 18 };
    await world.seed(ref, { ...base, type: 'comment', title: '', content: 'C0', paragraph: false, tags: [], scriptureRefs: [p0], isDraft: false });

    const laptop = await world.device('laptop');
    const phone = await world.device('phone');
    const laptopEditor = await laptop.open(ref);
    const phoneEditor = await phone.open(ref);

    laptop.goOffline();
    // Save 1: edits content @ t1=100s AND scriptureRefs (untimed)
    await laptop.run(async () => {
      const cp = laptopEditor.getState().checkpoint;
      await laptopEditor.edit({ ...cp.draft!, content: 'C1 earlier' }, cp, { field: 'content', time: pastTime(100_000) });
      const cp2 = laptopEditor.getState().checkpoint;
      await laptopEditor.edit({ ...cp2.draft!, scriptureRefs: [pLaptop] }, cp2, { field: 'scriptureRefs', time: null });
      await laptopEditor.save();
    });
    // Save 2: edits content again to 'C2 latest' @ t4=400s (LATER than Phone's t3=300s!)
    await laptop.run(async () => {
      const cp = laptopEditor.getState().checkpoint;
      await laptopEditor.edit({ ...cp.draft!, content: 'C2 latest' }, cp, { field: 'content', time: pastTime(400_000) });
      await laptopEditor.save();
    });

    // Phone edits content @ t3=300s AND scriptureRefs (untimed)
    await phone.run(async () => {
      const cp = phoneEditor.getState().checkpoint;
      await phoneEditor.edit({ ...cp.draft!, content: 'Phone words' }, cp, { field: 'content', time: pastTime(300_000) });
      const cp2 = phoneEditor.getState().checkpoint;
      await phoneEditor.edit({ ...cp2.draft!, scriptureRefs: [pPhone] }, cp2, { field: 'scriptureRefs', time: null });
      await phoneEditor.save();
    });
    await world.settle();

    await laptop.goOnline();
    await world.settle();
    await world.advance(3000);

    const shown = laptopEditor.getState().checkpoint;
    expect(laptop.shown(ref).status.phase).toBe('conflict');
    expect(shown.conflicts.map(c => c.path)).toEqual([['scriptureRefs', 'id:p1']]);

    await laptop.run(() => laptopEditor.acceptRemote(undefined, shown));
    await world.settle();
    await world.advance(5000);
    await saveWhileDirty(laptop, ref);

    const server = (await world.snapshot(ref)).value!;
    const copies = await laptop.run(() => laptop.engine.listRecoverable(ref));
    const draft = laptop.shown(ref).draft;
    const c2Survived = server.content === 'C2 latest'
      || draft?.content === 'C2 latest'
      || copies.some(({ record }) => record.checkpoint.draft?.content === 'C2 latest');
    expect({ c2Survived, serverContent: server.content, draftContent: draft?.content, copies: copies.length })
      .toEqual({ c2Survived: true, serverContent: 'Phone words', draftContent: 'C2 latest', copies: 0 });
    // They wait in the field, and the person is asked about them.
    expect((await world.questions()).length).toBeGreaterThan(0);
  }, 30_000);

  it.each([
    ['take', true],
    ['keep', true],
    ['take', false],
    ['keep', false],
  ] as const)('an answer about the name of a group created offline keeps the later description of the phone (%s, reload %s)', async (choice, reload) => {
    world = new DeviceWorld();
    const ref: ResourceRef = { collection: 'groups', id: `g-2e-offline-plain-${choice}-${reload}` };
    const laptop = await world.device('laptop');
    const phone = await world.device('phone');

    laptop.goOffline();
    let editor = await laptop.open(ref, true);
    // Save 1: create offline
    await laptop.run(async () => {
      const shown = editor.getState().checkpoint;
      await editor.edit(initial.groups, shown);
      await editor.save();
    });
    // Save 2: untimed title edit (will conflict)
    await laptop.run(async () => {
      const shown = editor.getState().checkpoint;
      await editor.edit({ ...shown.draft!, title: 'T-laptop' }, shown, { field: 'title', time: null });
      await editor.save();
    });
    // Save 3: earlier timed description edit @ t1=100s
    await laptop.run(async () => {
      const shown = editor.getState().checkpoint;
      await editor.edit({ ...shown.draft!, description: 'D-laptop-earlier' }, shown, { field: 'description', time: pastTime(100_000) });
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

    // Phone edits title (untimed) AND description LATER @ t2=300s!
    const other = await phone.open(ref);
    await phone.run(async () => {
      const shown = other.getState().checkpoint;
      await other.edit({ ...shown.draft!, title: 'T-phone' }, shown, { field: 'title', time: null });
      const shown2 = other.getState().checkpoint;
      await other.edit({ ...shown2.draft!, description: 'D-phone-later' }, shown2, { field: 'description', time: pastTime(300_000) });
      await other.save();
    });
    await world.settle();
    await world.advance(30_000);

    await laptop.goOnline();
    await world.settle();
    await world.advance(5000);
    if (reload) {
      await laptop.leave(ref, true);
      await laptop.reload();
      editor = await laptop.open(ref);
      await world.settle();
      await world.advance(3000);
    }
    expect(laptop.shown(ref).status.phase).toBe('conflict');

    const shown = editor.getState().checkpoint;
    await laptop.run(() => choice === 'keep' ? editor.keepLocal(undefined, shown) : editor.acceptRemote(undefined, shown));
    await world.settle();
    await world.advance(5000);
    await saveWhileDirty(laptop, ref);

    const server = (await world.snapshot(ref)).value!;
    // Phone's later 'D-phone-later' @ 300s MUST NOT be silently overwritten by Laptop's earlier 'D-laptop-earlier' @ 100s!
    expect(server.title).toBe(choice === 'keep' ? 'T-laptop' : 'T-phone');
    expect(server.description).toBe('D-phone-later');
  }, 30_000);
});
