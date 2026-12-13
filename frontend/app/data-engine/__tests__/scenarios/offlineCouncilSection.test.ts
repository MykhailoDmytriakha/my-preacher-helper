/** @jest-environment node */
import { DeviceWorld } from '@test-utils/deviceWorld';
import { initial, switchFields, writeEdit } from '@test-utils/newDocumentFields';

import type { DocumentData } from '@/data-engine/types';

const ref = { collection: 'councils', id: 'offline-agenda' };
const field = switchFields.find(item => item.collection === 'councils' && item.path === 'topics.id:topic.kind')!;
let world: DeviceWorld;
afterEach(() => { world.dispose(); jest.restoreAllMocks(); });

// The screen creates an empty council. Adding the first section is another save, before the server has seen either.
async function switchInNewSection(mode: 'later phone' | 'later laptop' | 'no clock' | 'cleared result') {
  world = new DeviceWorld();
  const mac = await world.device('mac');
  await mac.openList(ref.collection);
  mac.goOffline();
  const editor = await mac.open(ref, true);
  await mac.save(ref, () => ({ ...initial.councils, topics: [] }));
  await world.advance(1500);
  await mac.save(ref, () => initial.councils);
  if (mode === 'no clock') jest.spyOn(mac.clock, 'capture').mockReturnValue(undefined);
  await world.advance(1500);
  await writeEdit(mac, editor, field, 1);
  await world.advance(1500);
  if (mode !== 'later laptop') await writeEdit(mac, editor, field, 2);

  const send = mac.transport.send.bind(mac.transport);
  let delivered = 0;
  const limit = jest.spyOn(mac.transport, 'send').mockImplementation(async command => {
    if (delivered >= 2) throw new TypeError('Failed to fetch');
    delivered += 1;
    return send(command);
  });
  await mac.goOnline();
  await world.settle();
  mac.goOffline();
  limit.mockRestore();
  expect((await world.snapshot(ref)).metadata?.revision).toBe(2);
  const phone = await world.device('phone');
  const mobile = await phone.open(ref);
  if (mode === 'cleared result') {
    for (const decision of ['Meet next week', '']) {
      await phone.run(async () => {
        const shown = mobile.getState().checkpoint;
        const topics = (shown.draft!.topics as DocumentData[]).map(topic => {
          const next = { ...topic };
          if (decision) next.decision = decision;
          else delete next.decision;
          return next;
        });
        await mobile.edit({ ...shown.draft, topics }, shown, { field: 'council-topic-outcome', rowId: 'topic', time: null });
        await mobile.save();
      });
      await world.advance(1500);
      await world.settle();
      expect(((await world.snapshot(ref)).value?.topics as DocumentData[])[0].decision ?? '').toBe(decision);
    }
  }
  await world.advance(65_000);
  await writeEdit(phone, mobile, field, 1);
  await world.settle();
  expect(field.read((await world.snapshot(ref)).value!)).toBe('info');
  if (mode === 'later laptop') {
    await world.advance(65_000);
    await writeEdit(mac, editor, field, 2);
  }
  await mac.goOnline();
  await world.settle();
  await mac.refresh(ref);
  return { stored: field.read((await world.snapshot(ref)).value!), shown: field.read(mac.shown(ref).draft!),
    questions: (await world.questions()).map(item => item.kind), pending: mac.engine.getPending().map(item => item.state) };
}

it.each([['later phone', 'info'], ['later laptop', 'decision']] as const)(
  'uses the action time for a section added after offline creation: %s', async (mode, expected) => {
    expect(await switchInNewSection(mode)).toEqual({ stored: expected, shown: expected, questions: [], pending: [] });
  });

it.each(['no clock', 'cleared result'] as const)('still asks about the new section: %s', async mode => {
  expect(await switchInNewSection(mode)).toMatchObject({ stored: 'info', questions: ['conflict'] });
});

it('keeps the original section queue when the page reopens offline before its next switch', async () => {
  world = new DeviceWorld();
  const mac = await world.device('mac');
  await mac.openList(ref.collection);
  mac.goOffline();
  const first = await mac.open(ref, true);
  await mac.save(ref, () => ({ ...initial.councils, topics: [] }));
  await mac.save(ref, () => initial.councils);
  for (const index of [1, 2]) {
    await world.advance(1500);
    await writeEdit(mac, first, field, index);
  }
  await mac.reload();
  const reopened = await mac.open(ref);
  expect(field.read(reopened.getState().checkpoint.draft!)).toBe('decision');
  await writeEdit(mac, reopened, field, 3);
  await mac.goOnline();
  await world.settle();
  expect(await world.questions()).toEqual([]);
  expect(mac.engine.getPending()).toEqual([]);
  expect(field.read((await world.snapshot(ref)).value!)).toBe('info');
});
