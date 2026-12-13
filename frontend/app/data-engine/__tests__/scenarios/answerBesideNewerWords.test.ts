/** @jest-environment node */
import { DeviceWorld, type WorldDevice } from '@test-utils/deviceWorld';

import type { ManagedEditor } from '@/data-engine/engine';
import type { DocumentData } from '@/data-engine/types';

const day = '2026-11-12T12:00:00.000Z', ref = { collection: 'studyNotes', id: 'note' };
const place = (verse: number) => [{ id: 'place', bible: 'kjv', book: 'John', chapter: 3, fromVerse: verse }];
let world: DeviceWorld;
afterEach(() => world?.dispose());

/**
 * The laptop without a connection: tags; then the title together with a place. The phone, later: the title and the same place. After a reload the question is about
 * the place alone. The answer speaks for nothing else: the phone's later title must not be replaced by the laptop's earlier one, with or without a clock.
 * The copy that the waiting Save was made on is the laptop's own; taken with the phone's title in it, the laptop's title looked like a fresh edit of that title.
 */
it.each([['known times', true], ['no clock', false]] as const)('«Take saved» about a place leaves the later title of the other device, %s', async (_name, clock) => {
  world = new DeviceWorld();
  await world.seed(ref, { userId: 'owner', createdAt: day, updatedAt: day, title: 'Opening', content: 'Words', tags: ['a'], scriptureRefs: place(16), isDraft: false });
  const laptop = await world.device('laptop'), phone = await world.device('phone');
  const editor = await laptop.open(ref), other = await phone.open(ref);
  const change = (device: WorldDevice, target: ManagedEditor, words: DocumentData) => device.run(async () => {
    const shown = target.getState().checkpoint, time = clock ? device.clock.capture('owner') : null;
    await target.edit({ ...shown.draft!, ...words }, shown, 'title' in words ? { field: 'title', time: time ?? null } : undefined);
    await target.save();
  });
  await world.advance(2000);
  laptop.goOffline();
  await change(laptop, editor, { tags: ['a', 'b'] });
  await world.advance(2000);
  await change(laptop, editor, { title: 'Earlier, laptop', scriptureRefs: place(17) as unknown as DocumentData[] });
  await world.advance(10_000);
  await change(phone, other, { title: 'Later, phone', scriptureRefs: place(18) as unknown as DocumentData[] });
  await world.settle();
  await laptop.goOnline();
  await world.settle();
  await laptop.leave(ref, true);
  await laptop.reload();
  const reopened = await laptop.open(ref);
  await world.settle();
  await world.advance(3000);
  const shown = reopened.getState().checkpoint;
  expect(shown.conflicts.map(({ path }) => path)).toEqual([['scriptureRefs', 'id:place']]);
  await laptop.run(() => reopened.acceptRemote(undefined, shown));
  for (let step = 0; step < 3; step += 1) {
    await world.settle();
    await world.advance(5000);
    if (laptop.shown(ref).status.canSave) await laptop.save(ref);
  }
  expect((await world.snapshot(ref)).value).toMatchObject({ title: 'Later, phone', tags: ['a', 'b'] });
});

/** The laptop's earlier text gives way to the phone's later one by the known order, and it is kept in the history: the answer about the title never dropped it. */
it('«Take saved» about a title sends the text beside it with its own time, and the earlier text is in the history', async () => {
  world = new DeviceWorld();
  await world.seed(ref, { userId: 'owner', createdAt: day, updatedAt: day, title: 'Opening', content: 'Words', tags: [], scriptureRefs: [], isDraft: false });
  const laptop = await world.device('laptop'), phone = await world.device('phone');
  const editor = await laptop.open(ref), other = await phone.open(ref);
  const write = (device: WorldDevice, target: ManagedEditor, words: Record<string, string>) => device.run(async () => {
    for (const [field, text] of Object.entries(words)) {
      const shown = target.getState().checkpoint;
      // The order of the titles is unknown, that of the texts is measured.
      await target.edit({ ...shown.draft!, [field]: text }, shown, { field: field as 'title' | 'content', time: field === 'title' ? null : device.clock.capture('owner') ?? null });
    }
    await target.save();
  });
  await world.advance(2000);
  laptop.goOffline();
  await write(laptop, editor, { title: 'Laptop title', content: 'Earlier text, laptop' });
  await world.advance(60_000);
  await write(phone, other, { title: 'Phone title', content: 'Later text, phone' });
  await world.settle();
  await world.advance(60_000);
  await laptop.goOnline();
  await world.settle();
  const shown = editor.getState().checkpoint;
  expect(shown.conflicts.map(({ path }) => path)).toEqual([['title']]);
  await laptop.run(() => editor.acceptRemote(undefined, shown));
  for (let step = 0; step < 3; step += 1) {
    await world.settle();
    await world.advance(5000);
    if (laptop.shown(ref).status.canSave) await laptop.save(ref);
  }
  expect((await world.snapshot(ref)).value).toMatchObject({ title: 'Phone title', content: 'Later text, phone' });
  expect(await world.questions()).toEqual([]);
  expect(JSON.stringify(await world.history(ref))).toContain('Earlier text, laptop');
});

/**
 * The laptop without a network: the title with a text, another text, and after the phone's change the first text again. The page is loaded anew, so the words
 * live only in the waiting Saves. The answer about the title sends the text with the time of the LAST Save that wrote it, not of the first.
 */
it.each(['keep', 'take'] as const)('a text written again later is still the later one after a reload, «%s»', async choice => {
  world = new DeviceWorld();
  await world.seed(ref, { userId: 'owner', createdAt: day, updatedAt: day, title: 'Opening', content: 'Words', tags: [], scriptureRefs: [], isDraft: false });
  const laptop = await world.device('laptop'), phone = await world.device('phone');
  const editor = await laptop.open(ref), other = await phone.open(ref);
  const write = async (device: WorldDevice, target: ManagedEditor, words: Record<string, string>) => {
    await device.run(async () => {
      for (const [field, text] of Object.entries(words)) {
        const shown = target.getState().checkpoint;
        await target.edit({ ...shown.draft!, [field]: text }, shown, { field: field as 'title' | 'content', time: field === 'title' ? null : device.clock.capture('owner') ?? null });
      }
      await target.save();
    });
    await world.settle(); await world.advance(60_000);
  };
  await world.advance(2000);
  laptop.goOffline();
  await write(laptop, editor, { title: 'Laptop title', content: 'One' });
  await write(laptop, editor, { content: 'Two' });
  await write(phone, other, { title: 'Phone title', content: 'Phone' });
  await write(laptop, editor, { content: 'One' });
  await laptop.goOnline();
  await world.settle(); await world.advance(3000);
  await laptop.leave(ref, true);
  await laptop.reload();
  const reopened = await laptop.open(ref);
  await world.settle(); await world.advance(3000);
  const shown = reopened.getState().checkpoint;
  expect(shown.conflicts.map(({ path }) => path)).toEqual([['title']]);
  await laptop.run(() => choice === 'keep' ? reopened.keepLocal(undefined, shown) : reopened.acceptRemote(undefined, shown));
  for (let step = 0; step < 3; step += 1) {
    await world.settle();
    await world.advance(5000);
    if (laptop.shown(ref).status.canSave) await laptop.save(ref);
  }
  expect((await world.snapshot(ref)).value).toMatchObject({ title: choice === 'keep' ? 'Laptop title' : 'Phone title', content: 'One' });
  expect(await world.questions()).toEqual([]);
});
