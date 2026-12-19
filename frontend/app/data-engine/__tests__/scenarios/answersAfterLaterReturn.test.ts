/** @jest-environment node */
import { DeviceWorld } from '@test-utils/deviceWorld';

import type { ActionTime } from '@/data-engine/actionClock';
import type { DocumentData, ResourceRef } from '@/data-engine/types';

/**
 * A LATER SAVE THAT RETURNS WORDS TO THE ANSWERED SAVE'S VALUE IS NOT THAT SAVE. A prayer or a plan template: Save 1 changes the title and a text (A),
 * Save 2 changes the text again (B), the other device changes the text with a known time, and Save 3 returns it to A later than that. The answer
 * about the title (or name) must not take Save 3's words for Save 1's, which the server had already put aside: they go on with the time of their own
 * edit and, being the latest, stay.
 */
const day = '2026-11-12T12:00:00.000Z';
const base = { userId: 'owner', createdAt: day, updatedAt: day };

let world: DeviceWorld;
afterEach(() => {
  world?.dispose();
  jest.restoreAllMocks();
});

/** A known time of the past: a time ahead of the server's is not believed. */
const pastTime = (offsetMs: number): ActionTime => ({ earliestMs: world.now - 600_000 + offsetMs, latestMs: world.now - 600_000 + offsetMs + 10 });

/** The version the laptop's last queued prayer text was made on, as the collection view reports it. */
function submittedOpening(view: Awaited<ReturnType<Awaited<ReturnType<DeviceWorld['device']>>['engine']['readCollection']>>, ref: ResourceRef) {
  const found = view.documents?.find(item => item.resource.id === ref.id)?.submittedPrayerText?.description;
  if (!found) throw new Error('The queued prayer text has no opening');
  return found;
}

async function saveWhileDirty(device: Awaited<ReturnType<DeviceWorld['device']>>, ref: ResourceRef) {
  for (let turn = 0; turn < 6 && device.shown(ref).status.canSave; turn += 1) {
    await device.save(ref);
    await world.settle();
    await world.advance(5000);
  }
}

it.each(['keep', 'take'] as const)('the later return of prayer words after a first Save goes on with its own time (%s)', async choice => {
    world = new DeviceWorld();
    const ref: ResourceRef = { collection: 'prayerRequests', id: `pr-1d2a-${choice}` };
    await world.seed(ref, { ...base, title: 'P0', description: 'D0', status: 'active', updates: [] });

    const laptop = await world.device('laptop');
    const phone = await world.device('phone');
    const laptopEditor = await laptop.open(ref);
    const phoneEditor = await phone.open(ref);

    laptop.goOffline();
    const meta1 = laptopEditor.getState().checkpoint.confirmed.metadata!;
    // Save 1: title='T1' (untimed) + description='D1' @ t1=100s
    await laptop.run(() => laptopEditor.commit(cur => ({ ...cur!, title: 'T1', description: 'D1' }), {
      kind: 'prayer-text',
      text: { time: pastTime(100_000), openings: { description: { generation: meta1.generation, revision: meta1.revision, value: { exists: true, value: 'D0' } } } },
    }));
    // Save 2: description='D2' @ t2=200s
    const view1 = await laptop.run(() => laptop.engine.readCollection('prayerRequests'));
    const opening1 = submittedOpening(view1, ref);
    await laptop.run(() => laptopEditor.commit(cur => ({ ...cur!, description: 'D2' }), {
      kind: 'prayer-text',
      text: { time: pastTime(200_000), openings: { description: opening1 } },
    }));
    // Save 3: Laptop returns description to 'D1' @ t4=400s (100s LATER than Phone's upcoming edit!)
    const view2 = await laptop.run(() => laptop.engine.readCollection('prayerRequests'));
    const opening2 = submittedOpening(view2, ref);
    await laptop.run(() => laptopEditor.commit(cur => ({ ...cur!, description: 'D1' }), {
      kind: 'prayer-text',
      text: { time: pastTime(400_000), openings: { description: opening2 } },
    }));
    // Phone edits title ONLY -> rev 2 (so Laptop Save 1 conflicts on title ONLY!)
    await phone.run(() => phoneEditor.commit(cur => ({ ...cur!, title: 'TP' })));
    await world.settle();

    // Laptop reconnects -> conflict on title ONLY
    await laptop.goOnline();
    await world.settle();
    await world.advance(3000);
    expect(laptop.shown(ref).status.phase).toBe('conflict');
    expect(laptopEditor.getState().checkpoint.conflicts.map(c => c.path)).toEqual([['title']]);

    // Laptop goes offline to answer; Phone edits description='DP' @ t3=300s (100s EARLIER than Laptop's Save 3!)
    laptop.goOffline();
    const metaP2 = phoneEditor.getState().checkpoint.confirmed.metadata!;
    await phone.run(() => phoneEditor.commit(cur => ({ ...cur!, description: 'DP' }), {
      kind: 'prayer-text',
      text: { time: pastTime(300_000), openings: { description: { generation: metaP2.generation, revision: metaP2.revision, value: { exists: true, value: 'D0' } } } },
    }));
    await world.settle();

    const shown = laptopEditor.getState().checkpoint;
    await laptop.run(() => choice === 'keep'
      ? laptopEditor.keepLocal(undefined, shown)
      : laptopEditor.acceptRemote(undefined, shown));
    await world.settle();
    await saveWhileDirty(laptop, ref);

    await laptop.goOnline();
    await world.settle();
    await world.advance(5000);
    await saveWhileDirty(laptop, ref);

    const server = (await world.snapshot(ref)).value!;
    const copies = await laptop.run(() => laptop.engine.listRecoverable(ref));
    // P2: Laptop's D1 at t4=400s is 100s LATER than Phone's DP at t3=300s!
    expect({ description: server.description, copies: copies.length }).toEqual({ description: 'D1', copies: 0 });
  });

it.each(['keep', 'take'] as const)('an answer about a prayer title keeps the later return of its words (%s)', async choice => {
    world = new DeviceWorld();
    const ref: ResourceRef = { collection: 'prayerRequests', id: `pr-1d2b-${choice}` };
    await world.seed(ref, { ...base, title: 'P0', description: 'D0', status: 'active', updates: [] });

    const laptop = await world.device('laptop');
    const phone = await world.device('phone');
    const laptopEditor = await laptop.open(ref);
    const phoneEditor = await phone.open(ref);

    laptop.goOffline();
    const meta1 = laptopEditor.getState().checkpoint.confirmed.metadata!;
    await laptop.run(() => laptopEditor.commit(cur => ({ ...cur!, title: 'T1', description: 'D1' }), {
      kind: 'prayer-text',
      text: { time: pastTime(100_000), openings: { description: { generation: meta1.generation, revision: meta1.revision, value: { exists: true, value: 'D0' } } } },
    }));
    const view1 = await laptop.run(() => laptop.engine.readCollection('prayerRequests'));
    const opening1 = submittedOpening(view1, ref);
    await laptop.run(() => laptopEditor.commit(cur => ({ ...cur!, description: 'D2' }), {
      kind: 'prayer-text',
      text: { time: pastTime(200_000), openings: { description: opening1 } },
    }));
    const metaP = phoneEditor.getState().checkpoint.confirmed.metadata!;
    await phone.run(() => phoneEditor.commit(cur => ({ ...cur!, title: 'TP', description: 'DP' }), {
      kind: 'prayer-text',
      text: { time: pastTime(300_000), openings: { description: { generation: metaP.generation, revision: metaP.revision, value: { exists: true, value: 'D0' } } } },
    }));
    await world.settle();
    const view2 = await laptop.run(() => laptop.engine.readCollection('prayerRequests'));
    const opening2 = submittedOpening(view2, ref);
    await laptop.run(() => laptopEditor.commit(cur => ({ ...cur!, description: 'D1' }), {
      kind: 'prayer-text',
      text: { time: pastTime(400_000), openings: { description: opening2 } },
    }));

    await laptop.goOnline();
    await world.settle();
    await world.advance(3000);
    expect(laptop.shown(ref).status.phase).toBe('conflict');

    const shown = laptopEditor.getState().checkpoint;
    await laptop.run(() => choice === 'keep'
      ? laptopEditor.keepLocal(undefined, shown)
      : laptopEditor.acceptRemote(undefined, shown));
    await world.settle();
    await world.advance(5000);
    await saveWhileDirty(laptop, ref);

    const server = (await world.snapshot(ref)).value!;
    const copies = await laptop.run(() => laptop.engine.listRecoverable(ref));
    expect({ description: server.description, copies: copies.length }).toEqual({ description: 'D1', copies: 0 });
  });

it.each(['keep', 'take'] as const)('an answer about a template name keeps the later return of a point title (%s)', async choice => {
    world = new DeviceWorld();
    const ref: ResourceRef = { collection: 'planTemplates', id: `pt-1d3-${choice}` };
    const structure = (text: string) => ({ introduction: [], main: [{ id: 'p1', text }], conclusion: [] });
    await world.seed(ref, { ...base, name: 'N0', structure: structure('P0') });

    const laptop = await world.device('laptop');
    const phone = await world.device('phone');
    const laptopEditor = await laptop.open(ref);
    const phoneEditor = await phone.open(ref);

    laptop.goOffline();
    await laptop.run(async () => {
      const cp = laptopEditor.getState().checkpoint;
      await laptopEditor.edit({ ...cp.draft!, structure: structure('P1') }, cp, { field: 'outline-title', rowId: 'p1', time: pastTime(100_000) });
      const cp2 = laptopEditor.getState().checkpoint;
      await laptopEditor.edit({ ...cp2.draft!, name: 'N1' }, cp2);
      await laptopEditor.save();
    });
    await laptop.run(async () => {
      const cp = laptopEditor.getState().checkpoint;
      await laptopEditor.edit({ ...cp.draft!, structure: structure('P2') }, cp, { field: 'outline-title', rowId: 'p1', time: pastTime(200_000) });
      await laptopEditor.save();
    });
    await phone.run(async () => {
      const cp = phoneEditor.getState().checkpoint;
      await phoneEditor.edit({ ...cp.draft!, structure: structure('PP') }, cp, { field: 'outline-title', rowId: 'p1', time: pastTime(300_000) });
      const cp2 = phoneEditor.getState().checkpoint;
      await phoneEditor.edit({ ...cp2.draft!, name: 'NP' }, cp2);
      await phoneEditor.save();
    });
    await world.settle();
    await laptop.run(async () => {
      const cp = laptopEditor.getState().checkpoint;
      await laptopEditor.edit({ ...cp.draft!, structure: structure('P1') }, cp, { field: 'outline-title', rowId: 'p1', time: pastTime(400_000) });
      await laptopEditor.save();
    });

    await laptop.goOnline();
    await world.settle();
    await world.advance(3000);
    expect(laptop.shown(ref).status.phase).toBe('conflict');

    const shown = laptopEditor.getState().checkpoint;
    await laptop.run(() => choice === 'keep'
      ? laptopEditor.keepLocal(undefined, shown)
      : laptopEditor.acceptRemote(undefined, shown));
    await world.settle();
    await world.advance(5000);
    await saveWhileDirty(laptop, ref);

    const server = (await world.snapshot(ref)).value!;
    const p1Text = ((server.structure as DocumentData).main as DocumentData[])[0].text;
    const copies = await laptop.run(() => laptop.engine.listRecoverable(ref));
    expect({ p1Text, copies: copies.length }).toEqual({ p1Text: 'P1', copies: 0 });
  });

// The same after a reload, with the action the prayer screen really saves a description by: the second Save keeps its time, so a later text of the
// other device wins over it without a question.
it.each(['keep', 'take'] as const)('the second Save of prayer words keeps its time after a reload (%s)', async choice => {
  world = new DeviceWorld();
  const ref: ResourceRef = { collection: 'prayerRequests', id: `pr-reload-${choice}` };
  await world.seed(ref, { ...base, title: 'P0', description: 'D0', status: 'active', updates: [] });
  const laptop = await world.device('laptop'), phone = await world.device('phone');
  const editor = await laptop.open(ref), other = await phone.open(ref);

  laptop.goOffline();
  const opened = editor.getState().checkpoint.confirmed.metadata!;
  await laptop.run(() => editor.commit(cur => ({ ...cur!, title: 'T1', description: 'D1' }), {
    kind: 'prayer-text',
    text: { time: pastTime(100_000), openings: { description: { generation: opened.generation, revision: opened.revision, value: { exists: true, value: 'D0' } } } },
  }));
  const first = submittedOpening(await laptop.run(() => laptop.engine.readCollection('prayerRequests')), ref);
  await laptop.run(() => editor.commit(cur => ({ ...cur!, description: 'D2' }), { kind: 'prayer-text', text: { time: pastTime(200_000), openings: { description: first } } }));
  // The other device changes the title only, so that the first Save is asked about on the title alone.
  await phone.run(() => other.commit(cur => ({ ...cur!, title: 'TP' })));
  await world.settle();
  await laptop.goOnline();
  await world.settle();
  await world.advance(3000);
  await laptop.leave(ref, true);
  await laptop.reload();
  const reopened = await laptop.open(ref);
  await world.settle();
  await world.advance(3000);
  expect(reopened.getState().checkpoint.conflicts.map(item => item.path)).toEqual([['title']]);

  // The answer is made offline; the other device then writes the description later than the second Save.
  laptop.goOffline();
  const shown = reopened.getState().checkpoint;
  await laptop.run(() => choice === 'keep' ? reopened.keepLocal(undefined, shown) : reopened.acceptRemote(undefined, shown));
  await world.settle();
  await saveWhileDirty(laptop, ref);
  const seen = other.getState().checkpoint.confirmed.metadata!;
  await phone.run(() => other.commit(cur => ({ ...cur!, description: 'DP' }), {
    kind: 'prayer-text',
    text: { time: pastTime(300_000), openings: { description: { generation: seen.generation, revision: seen.revision, value: { exists: true, value: 'D0' } } } },
  }));
  await world.settle();
  await laptop.goOnline();
  await world.settle();
  await world.advance(5000);
  await saveWhileDirty(laptop, ref);

  expect({ description: (await world.snapshot(ref)).value!.description, questions: await world.questions() }).toEqual({ description: 'DP', questions: [] });
});
