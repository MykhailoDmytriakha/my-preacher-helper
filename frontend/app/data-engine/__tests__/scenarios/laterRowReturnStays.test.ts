/** @jest-environment node */
import { DeviceWorld, type WorldDevice } from '@test-utils/deviceWorld';

import type { DocumentData, ResourceRef } from '@/data-engine/types';

// BUG-20261213-group-council-later-return-discarded. Offline the person writes «one», «two» and «one» again in a row of a group or a council; between
// the last two the other device writes its own. The title is asked about. The words written last stay, whichever way the title is answered.
let world: DeviceWorld;
afterEach(() => { world?.dispose(); jest.restoreAllMocks(); });

const day = '2026-11-12T12:00:00.000Z';
const base = { userId: 'owner', createdAt: day, updatedAt: day, title: 'Opening' };
const kinds: Record<'group' | 'council', { ref: ResourceRef; list: string; rowId: string; field: string; opening: DocumentData }> = {
  group: { ref: { collection: 'groups', id: 'group' }, list: 'templates', rowId: 'block', field: 'group-block-title', opening: { ...base, status: 'draft', meetingDates: [],
    templates: [{ id: 'block', type: 'topic', title: 'zero', status: 'draft', content: 'Words', createdAt: day, updatedAt: day }],
    flow: [{ id: 'step', templateId: 'block', order: 1, durationMin: 5 }] } },
  council: { ref: { collection: 'councils', id: 'council' }, list: 'topics', rowId: 'topic', field: 'council-topic-title', opening: { ...base, status: 'preparing', date: '2026-11-12',
    topics: [{ id: 'topic', title: 'zero', kind: 'decision', summary: 'Summary', questions: [], options: [] }] } },
};
const cases = (['group', 'council'] as const).flatMap(kind => (['keep', 'take'] as const).flatMap(choice => [false, true].map(reload => ({ kind, choice, reload }))));

it.each(cases)('the words returned last in a row of a $kind stay («$choice» about the title, reloaded: $reload)', async ({ kind, choice, reload }) => {
  const { ref, list, rowId, field, opening } = kinds[kind];
  world = new DeviceWorld();
  await world.seed(ref, opening);
  const laptop = await world.device('laptop'), phone = await world.device('phone');
  await laptop.open(ref); await phone.open(ref);
  const editorOf = (device: WorldDevice) => device.editors.get(`${ref.collection}/${ref.id}`)!;
  let tick = 0;
  const write = (device: WorldDevice, name: string, title?: string) => device.run(async () => {
    const editor = editorOf(device);
    if (title) {
      const shown = editor.getState().checkpoint;
      await editor.edit({ ...shown.draft!, title }, shown, { field: 'title', time: null } as never);
    }
    const shown = editor.getState().checkpoint, at = world.now - 600_000 + (tick += 10_000);
    const rows = (shown.draft![list] as DocumentData[]).map(row => ({ ...row, title: name }));
    await editor.edit({ ...shown.draft!, [list]: rows }, shown, { field, rowId, time: { earliestMs: at, latestMs: at + 1 } } as never);
    await editor.save();
  });
  laptop.goOffline();
  await write(laptop, 'one', 'Laptop');
  await write(laptop, 'two');
  await write(phone, 'phone', 'Phone');
  await world.settle();
  await write(laptop, 'one');
  await laptop.goOnline();
  await world.settle(); await world.advance(3000);
  if (reload) {
    await laptop.leave(ref, true);
    await laptop.reload();
    await laptop.open(ref);
    await world.settle(); await world.advance(3000);
  }
  expect(laptop.shown(ref).status.phase).toBe('conflict');
  for (let turn = 0; turn < 4; turn += 1) {
    const editor = editorOf(laptop), { status } = laptop.shown(ref), shown = editor.getState().checkpoint;
    if (status.canKeepLocal || status.canAcceptRemote) await laptop.run(() => choice === 'keep' ? editor.keepLocal(undefined, shown) : editor.acceptRemote(undefined, shown));
    else if (status.canSave) await laptop.save(ref);
    await world.settle(); await world.advance(5000);
  }
  const server = (await world.snapshot(ref)).value!;
  expect({ title: server.title, name: (server[list] as DocumentData[])[0].title, questions: await world.questions() })
    .toEqual({ title: choice === 'keep' ? 'Laptop' : 'Phone', name: 'one', questions: [] });
}, 30_000);
