/** @jest-environment node */
import { DeviceWorld, type WorldDevice } from '@test-utils/deviceWorld';

import type { DocumentData, ResourceRef } from '@/data-engine/types';

/**
 * EVERY QUESTION CLOSES WITH BOTH BUTTONS. A note: Save 1 and 2 carry a time, Save 3 returns the content without one, the other device changed title and
 * content with a time between them. «Take saved» on the title closes that question; the leftover content goes on as it was typed, with its own action
 * and no time, and the server asks about that field because the order is really unknown: the later words of the other device are never replaced in silence.
 */
const day = '2026-11-12T12:00:00.000Z';
const base = { userId: 'owner', createdAt: day, updatedAt: day };

type ManagedEditor = Awaited<ReturnType<WorldDevice['open']>>;

describe('«Take saved» beside a return that has no time', () => {
  let world: DeviceWorld;
  afterEach(() => { world?.dispose(); });

  const at = (offsetMs: number) => ({ earliestMs: world.now - 600_000 + offsetMs, latestMs: world.now - 600_000 + offsetMs + 1 });

  async function editAndSave(
    device: WorldDevice,
    editor: ManagedEditor,
    edits: Array<{ apply: (d: DocumentData) => DocumentData; stamp: unknown }>,
    save = true,
  ) {
    await device.run(async () => {
      for (const { apply, stamp } of edits) {
        const cp = editor.getState().checkpoint;
        await editor.edit(apply(JSON.parse(JSON.stringify(cp.draft))), cp, stamp as never);
      }
      if (save) await editor.save();
    });
    await world.settle();
    await world.advance(2000);
  }

  async function finishAnswer(device: WorldDevice, ref: ResourceRef) {
    for (let i = 0; i < 4; i += 1) {
      await world.settle();
      await world.advance(3000);
      if (device.shown(ref).status.canSave) await device.save(ref);
    }
  }

  it.each(['keep', 'take'] as const)('the title question closes and the content of unknown order is asked about, after a reload (%s)', async choice => {
    world = new DeviceWorld();
    const ref: ResourceRef = { collection: 'studyNotes', id: 'n-3a6' };
    await world.seed(ref, { ...base, title: 'T0', content: 'C0', tags: [], scriptureRefs: [], isDraft: false });
    const laptop = await world.device('laptop'), phone = await world.device('phone');
    const editor = await laptop.open(ref), other = await phone.open(ref);

    laptop.goOffline();
    await editAndSave(laptop, editor, [
      { apply: d => ({ ...d, title: 'LT' }), stamp: { field: 'title', time: null } },
      { apply: d => ({ ...d, content: 'C1' }), stamp: { field: 'content', time: at(10_000) } },
    ]);
    await editAndSave(laptop, editor, [
      { apply: d => ({ ...d, content: 'C2' }), stamp: { field: 'content', time: at(20_000) } },
    ]);
    await editAndSave(phone, other, [
      { apply: d => ({ ...d, title: 'PT' }), stamp: { field: 'title', time: null } },
      { apply: d => ({ ...d, content: 'CP' }), stamp: { field: 'content', time: at(30_000) } },
    ]);
    // Save 3 returns to C1 WITHOUT a clock (time: null)!
    await editAndSave(laptop, editor, [
      { apply: d => ({ ...d, content: 'C1' }), stamp: { field: 'content', time: null } },
    ]);

    await laptop.goOnline();
    await world.settle(); await world.advance(3000);
    await laptop.leave(ref, true);
    await laptop.reload();
    const reopened = await laptop.open(ref);
    await world.settle(); await world.advance(3000);

    const shown = reopened.getState().checkpoint;
    await laptop.run(() => choice === 'keep' ? reopened.keepLocal(undefined, shown) : reopened.acceptRemote(undefined, shown));
    await finishAnswer(laptop, ref);

    // The title question is closed; the content, whose order is unknown, is asked about and the later words of the phone are not replaced in silence.
    const questions = await world.questions();
    expect(questions.some(q => q.fields.includes('title'))).toBe(false);
    expect(questions.some(q => q.fields.includes('content'))).toBe(true);
    expect((await world.snapshot(ref)).value?.content).toBe('CP');
  });
});
