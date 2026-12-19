/** @jest-environment node */
import { DeviceWorld } from '@test-utils/deviceWorld';

import { editedVersion } from '@/data-engine/editedVersion';
import { captureStudyNoteReferenceChange } from '@/data-engine/studyNoteReferenceMerge';

import type { ActionTime } from '@/data-engine/actionClock';
import type { ManagedEditor } from '@/data-engine/engine';
import type { DocumentData, ResourceRef } from '@/data-engine/types';

/**
 * ONE PERSON, TWO DEVICES. A question is asked about one field of a note or a comment. Beside it another field was changed on both
 * devices, and the server knows the order of those two edits (both carry the time of their edit). «Take saved» speaks for the asked field
 * alone: it must close the question, and the other field goes on with the evidence of its own edit, so the server puts the earlier words
 * in the history and keeps the later ones. It must never be refused for ever (`decision-changed`).
 * Times are in the past of the test server.
 */
const day = '2026-11-12T12:00:00.000Z';
const base = { userId: 'owner', createdAt: day, updatedAt: day };

let world: DeviceWorld;
afterEach(() => { world?.dispose(); jest.restoreAllMocks(); });

const pastTime = (offsetMs: number): ActionTime => ({ earliestMs: world.now - 600_000 + offsetMs, latestMs: world.now - 600_000 + offsetMs + 10 });

async function saveWhileDirty(device: Awaited<ReturnType<DeviceWorld['device']>>, ref: ResourceRef) {
  for (let i = 0; i < 6 && device.shown(ref).status.canSave; i += 1) {
    await device.save(ref);
    await world.settle();
    await world.advance(5000);
  }
}

describe('«Take saved» beside a field whose order the server knows', () => {
  it.each(['take', 'keep'] as const)('«%s» about a comment kind closes the question when the content beside it was changed on both devices with known times', async choice => {
    world = new DeviceWorld();
    const ref: ResourceRef = { collection: 'studyNotes', id: 'n-1b1-comment' };
    const place = { id: 'p1', bible: 'kjv', book: 'John', chapter: 3, fromVerse: 16 };
    await world.seed(ref, { ...base, type: 'comment', title: '', content: 'C0', paragraph: false, tags: [], scriptureRefs: [place], isDraft: false });

    const laptop = await world.device('laptop');
    const phone = await world.device('phone');
    const laptopEditor = await laptop.open(ref);
    const phoneEditor = await phone.open(ref);

    laptop.goOffline();
    await laptop.run(async () => {
      const cp = laptopEditor.getState().checkpoint;
      await laptopEditor.edit({ ...cp.draft!, content: 'Laptop earlier comment' }, cp, { field: 'content', time: pastTime(100_000) });
      const cp2 = laptopEditor.getState().checkpoint;
      await laptopEditor.edit({ ...cp2.draft!, paragraph: true }, cp2, { field: 'paragraph', time: null });
      await laptopEditor.save();
    });

    await phone.run(async () => {
      const cp = phoneEditor.getState().checkpoint;
      await phoneEditor.edit({ ...cp.draft!, content: 'Phone later comment' }, cp, { field: 'content', time: pastTime(300_000) });
      await phoneEditor.save();
    });
    await world.settle();
    // Phone toggles paragraph true -> false so it conflicts with Laptop's untimed false -> true
    await phone.run(async () => {
      const cp = phoneEditor.getState().checkpoint;
      await phoneEditor.edit({ ...cp.draft!, paragraph: true }, cp, { field: 'paragraph', time: null });
      await phoneEditor.save();
    });
    await world.settle();
    await phone.run(async () => {
      const cp = phoneEditor.getState().checkpoint;
      await phoneEditor.edit({ ...cp.draft!, paragraph: false }, cp, { field: 'paragraph', time: null });
      await phoneEditor.save();
    });
    await world.settle();

    await laptop.goOnline();
    await world.settle();
    await world.advance(3000);

    const shown = laptopEditor.getState().checkpoint;
    expect(laptop.shown(ref).status.phase).toBe('conflict');
    expect(shown.conflicts.map(c => c.path)).toEqual([['paragraph']]);

    await laptop.run(() => choice === 'take' ? laptopEditor.acceptRemote(undefined, shown) : laptopEditor.keepLocal(undefined, shown));
    await world.settle();
    await world.advance(5000);
    await saveWhileDirty(laptop, ref);

    expect(await world.questions()).toEqual([]);
    expect((await world.snapshot(ref)).value).toMatchObject({ paragraph: choice === 'keep', content: 'Phone later comment' });
  });

  it.each(['take', 'keep'].flatMap(choice => [['the phone', 100_000, 300_000, 18], ['the laptop', 500_000, 300_000, 17]].map(row => [choice, ...row])) as Array<['take' | 'keep', string, number, number, number]>)('«%s» about a note title closes the question when a Scripture place beside it was changed on both devices with known times: the later edit is made on %s', async (choice, _later, laptopAt, phoneAt, kept) => {
    world = new DeviceWorld();
    const ref: ResourceRef = { collection: 'studyNotes', id: 'n-1b2' };
    const r0 = { id: 'r1', bible: 'kjv', book: 'John', chapter: 3, fromVerse: 16 };
    await world.seed(ref, { ...base, title: 'T0', content: 'C0', type: 'note', tags: [], scriptureRefs: [r0], isDraft: false });

    const laptop = await world.device('laptop');
    const phone = await world.device('phone');
    const laptopEditor = await laptop.open(ref);
    const phoneEditor = await phone.open(ref);

    const editTitleThenCommitRef = async (
      device: typeof laptop,
      editor: ManagedEditor,
      title: string,
      fromVerse: number,
      time: ActionTime,
    ) => {
      await device.run(async () => {
        // Real UI flow: user edits title (autosave pending 750ms) and immediately commits a scriptureRef change on the same open editor!
        const cp0 = editor.getState().checkpoint;
        await editor.edit({ ...cp0.draft!, title }, cp0, { field: 'title', time: null });
        const cp = editor.getState().checkpoint;
        const { revision } = editedVersion(cp)!;
        const nextRefs = [{ ...r0, fromVerse }];
        const after = { ...cp.draft!, scriptureRefs: nextRefs };
        await editor.commit(() => after, {
          kind: 'study-note-references',
          referenceEvidence: {
            shownChange: captureStudyNoteReferenceChange(cp.draft!, after)!,
            observedRevisions: { r1: revision },
            times: { r1: time },
          },
        });
      });
    };

    laptop.goOffline();
    await editTitleThenCommitRef(laptop, laptopEditor, 'Laptop title', 17, pastTime(laptopAt));
    await editTitleThenCommitRef(phone, phoneEditor, 'Phone title', 18, pastTime(phoneAt));
    await world.settle();

    await laptop.goOnline();
    await world.settle();
    await world.advance(3000);

    const shown = laptopEditor.getState().checkpoint;
    expect(laptop.shown(ref).status.phase).toBe('conflict');
    expect(shown.conflicts.map(c => c.path)).toEqual([['title']]);

    await laptop.run(() => choice === 'take' ? laptopEditor.acceptRemote(undefined, shown) : laptopEditor.keepLocal(undefined, shown));
    await world.settle();
    await world.advance(5000);
    await saveWhileDirty(laptop, ref);

    expect(await world.questions()).toEqual([]);
    const server = (await world.snapshot(ref)).value!;
    expect(server.title).toBe(choice === 'take' ? 'Phone title' : 'Laptop title');
    expect((server.scriptureRefs as DocumentData[])[0].fromVerse).toBe(kept);
    // The earlier words are not gone: the history of the document keeps them.
    expect(JSON.stringify(world.history(ref))).toContain(`"fromVerse":${kept === 18 ? 17 : 18}`);
  });

  it.each(['take', 'keep'] as const)('«%s» about a comment place closes the question when the content beside it was changed on both devices with known times', async choice => {
    world = new DeviceWorld();
    const ref: ResourceRef = { collection: 'studyNotes', id: 'n-1b3-comment-place' };
    const p0 = { id: 'p1', bible: 'kjv', book: 'John', chapter: 3, fromVerse: 16 };
    const pLaptop = { id: 'p1', bible: 'kjv', book: 'John', chapter: 3, fromVerse: 17 };
    const pPhone = { id: 'p1', bible: 'kjv', book: 'John', chapter: 3, fromVerse: 18 };
    await world.seed(ref, { ...base, type: 'comment', title: '', content: 'C0', paragraph: false, tags: [], scriptureRefs: [p0], isDraft: false });

    const laptop = await world.device('laptop');
    const phone = await world.device('phone');
    const laptopEditor = await laptop.open(ref);
    const phoneEditor = await phone.open(ref);

    laptop.goOffline();
    await laptop.run(async () => {
      const cp = laptopEditor.getState().checkpoint;
      await laptopEditor.edit({ ...cp.draft!, content: 'Laptop earlier comment' }, cp, { field: 'content', time: pastTime(100_000) });
      const cp2 = laptopEditor.getState().checkpoint;
      await laptopEditor.edit({ ...cp2.draft!, scriptureRefs: [pLaptop] }, cp2, { field: 'scriptureRefs', time: null });
      await laptopEditor.save();
    });

    await phone.run(async () => {
      const cp = phoneEditor.getState().checkpoint;
      await phoneEditor.edit({ ...cp.draft!, content: 'Phone later comment' }, cp, { field: 'content', time: pastTime(300_000) });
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

    await laptop.run(() => choice === 'take' ? laptopEditor.acceptRemote(undefined, shown) : laptopEditor.keepLocal(undefined, shown));
    await world.settle();
    await world.advance(5000);
    await saveWhileDirty(laptop, ref);

    expect(await world.questions()).toEqual([]);
    const server = (await world.snapshot(ref)).value!;
    expect(server.content).toBe('Phone later comment');
    expect((server.scriptureRefs as DocumentData[])[0].fromVerse).toBe(choice === 'take' ? 18 : 17);
  });

  it('words typed and not yet sent beside a changed saved version are no question, so the path without queued Saves never holds a list of conflicts', async () => {
    world = new DeviceWorld();
    const ref: ResourceRef = { collection: 'studyNotes', id: 'typed-not-sent' };
    await world.seed(ref, { ...base, title: 'T0', content: 'C0', type: 'note', tags: [], scriptureRefs: [], isDraft: false });
    const laptop = await world.device('laptop'), phone = await world.device('phone');
    const laptopEditor = await laptop.open(ref), phoneEditor = await phone.open(ref);
    await laptop.run(async () => {
      const shown = laptopEditor.getState().checkpoint;
      await laptopEditor.edit({ ...shown.draft!, content: 'Laptop earlier words' }, shown, { field: 'content', time: pastTime(100_000) });
      const next = laptopEditor.getState().checkpoint;
      await laptopEditor.edit({ ...next.draft!, title: 'Laptop title' }, next, { field: 'title', time: null });
    });
    await phone.run(async () => {
      const shown = phoneEditor.getState().checkpoint;
      await phoneEditor.edit({ ...shown.draft!, title: 'Phone title', content: 'Phone later words' }, shown, { field: 'title', time: null });
      await phoneEditor.save();
    });
    await world.settle();
    await laptop.refresh(ref);
    const shown = laptopEditor.getState().checkpoint;
    // The comparison is built from a queued Save the server answered; before that there is a changed saved version, not a question.
    expect(Object.keys(shown.pending)).toEqual([]);
    expect(shown.conflicts).toEqual([]);
    expect(laptop.shown(ref).status.phase).toBe('remoteChanged');
  });
});
