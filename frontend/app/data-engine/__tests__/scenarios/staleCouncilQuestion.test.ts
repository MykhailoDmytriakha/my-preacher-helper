/** @jest-environment node */
import { DeviceWorld } from '@test-utils/deviceWorld';

import { councilTopicTextId } from '@/data-engine/councilTopicTextAction';

const ref = { collection: 'councils', id: 'agenda' };
const day = '2026-12-12T12:00:00.000Z';
const topic = { id: 'topic', title: 'Agenda', kind: 'decision', questions: [{ id: 'question', question: 'Where next?' }], options: [] };
const initial = { userId: 'owner', title: 'Winter meeting', status: 'preparing', date: day, createdAt: day, updatedAt: day, topics: [topic] };
const rowId = councilTopicTextId(topic.id, 'question', 'question');
let world: DeviceWorld;
afterEach(() => { world.dispose(); jest.restoreAllMocks(); });

// A long list of answers may occupy all the recent text slots. It did not change the question.
it.each([true, false])('preserves all 34 options and accepts a question from revision one, clock %s', async clocked => {
  world = new DeviceWorld();
  await world.seed(ref, initial);
  const mac = await world.device('mac'), phone = await world.device('phone');
  const editor = await mac.open(ref);
  await phone.open(ref);
  if (!clocked) for (const device of [mac, phone]) jest.spyOn(device.clock, 'capture').mockReturnValue(undefined);
  mac.goOffline();
  const options = Array.from({ length: 34 }, (_, i) => ({ id: 'option-' + (i + 1), text: 'Option ' + (i + 1) }));
  await phone.save(ref, value => ({ ...value, topics: [{ ...topic, options }] }));
  await world.settle();
  expect((await world.snapshot(ref)).value?.topics).toEqual([{ ...topic, options }]);
  const shown = editor.getState().checkpoint;
  expect(shown.confirmed.metadata?.revision).toBe(1);
  const questions = [{ id: 'question', question: 'When should we leave?' }];
  await mac.run(async () => {
    await editor.edit({ ...shown.draft, topics: [{ ...topic, questions }] }, shown,
      { field: 'council-topic-text', rowId, time: mac.clock.capture('owner') ?? null });
    await editor.save();
  });
  await mac.goOnline();
  await world.settle();
  await mac.refresh(ref);
  expect(await world.questions()).toEqual([]);
  expect((await world.snapshot(ref)).value?.topics).toEqual([{ ...topic, questions, options }]);
});
