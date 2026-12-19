/** @jest-environment node */
import { DeviceWorld } from '@test-utils/deviceWorld';
import { fields, initial } from '@test-utils/newDocumentFields';

import { requestOwnerJson } from '@/services/ownerHttpTransport.client';
import { readCouncilOutcome } from '@/utils/councilTopicOutcome';

import type { DocumentData, ResourceRef } from '@/data-engine/types';

// BUG-20261214-offline-group-row-answer-drops-later-save. A decision about one row cannot
// discard a later Save of a different field, even when the creation receipt was lost.
const rows = fields.filter(field => field.collection === 'groups' || field.collection === 'councils');
const outcome = rows.find(row => row.stamp === 'council-topic-outcome')!;
rows.push({
  ...outcome, path: 'topics.id:topic.outcome (decision or postponement)',
  at: index => index === 1 ? outcome.at(1) : document => ({
    ...document, topics: (document.topics as DocumentData[]).map(topic => ({ ...topic, resolution: 'postponed' })),
  }),
  read: document => readCouncilOutcome((document.topics as DocumentData[])[0]),
});
const cases = rows.flatMap(row => {
  // There is no question when the phone repeated the original two-state block status.
  const opening = initial[row.collection];
  const answers = row.read(row.at(2)(opening)) === row.read(opening) ? ['unopposed'] : ['take', 'keep'];
  return answers.map(answer => ({ path: row.path, row, answer }));
});

let world: DeviceWorld;
afterEach(() => { world?.dispose(); jest.restoreAllMocks(); });

it.each(cases)('$path after offline creation: $answer keeps the later independent Save', async ({ row, answer }) => {
  const opening = initial[row.collection];
  const later = row.collection === 'groups' ? 'description' : 'title';
  const words = 'Written on the laptop after editing the row';
  world = new DeviceWorld();
  const ref: ResourceRef = { collection: row.collection, id: 'created-offline' };
  const laptop = await world.device('laptop'), phone = await world.device('phone');
  laptop.goOffline();
  let editor = await laptop.open(ref, true);
  const save = (change: (draft: DocumentData) => DocumentData) => laptop.run(async () => {
    const shown = editor.getState().checkpoint;
    await editor.edit(change(shown.draft ?? opening), shown);
    await editor.save();
  });
  await save(() => opening);
  await save(row.at(1));
  await save(draft => ({ ...draft, [later]: words }));

  // The server takes the creation, and its answer never reaches the laptop.
  const deliver = jest.mocked(requestOwnerJson).getMockImplementation()!;
  let lost = false;
  jest.mocked(requestOwnerJson).mockImplementation(async (url, options) => {
    const answer = await deliver(url, options);
    if (!lost && url.endsWith('/commands')) { lost = true; throw Object.assign(new Error('The answer was lost'), { code: 'unavailable' }); }
    return answer;
  });
  await laptop.goOnline();
  await world.settle();
  expect(lost).toBe(true);
  expect((await world.snapshot(ref)).value).not.toBeNull();
  laptop.goOffline();
  jest.mocked(requestOwnerJson).mockImplementation(deliver);

  const other = await phone.open(ref);
  await phone.run(async () => {
    const shown = other.getState().checkpoint;
    await other.edit(row.at(2)(shown.draft!), shown);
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
  if (answer !== 'unopposed') {
    expect(laptop.shown(ref).status.phase).toBe('conflict');
    const shown = editor.getState().checkpoint;
    await laptop.run(() => answer === 'take' ? editor.acceptRemote(undefined, shown) : editor.keepLocal(undefined, shown));
    await world.settle();
    await world.advance(5000);
    if (laptop.shown(ref).status.canSave) await laptop.save(ref);
    await world.settle();
  }
  expect(await world.questions()).toEqual([]);
  const server = (await world.snapshot(ref)).value!;
  expect(row.read(server)).toEqual(row.read(row.at(answer === 'take' ? 2 : 1)(opening)));
  expect(server[later]).toBe(words);
});
