/** @jest-environment node */
import { DeviceWorld } from '@test-utils/deviceWorld';
import { initial } from '@test-utils/newDocumentFields';

import { requestOwnerJson } from '@/services/ownerHttpTransport.client';

import type { DocumentData, ResourceRef } from '@/data-engine/types';

/**
 * ONE PERSON, TWO DEVICES. A document of any kind is created without the network, its first answer is lost on the way back, and two
 * more Saves follow: the first of them changes a field the phone also changes (the question), the second changes another field.
 * After the restart the person answers «Take saved» about the question. The saved words of that one field come back; the words of the
 * later Save, of another field, stay: on the server, or on this screen, or as a copy that can be recovered. They never vanish.
 */
const day = '2026-11-12T12:00:00.000Z';
const base = { userId: 'owner', createdAt: day, updatedAt: day };
interface Kind { /** An answer this kind has never taken on a document created without the network, with or without a later Save. */ stillRefused?: true; collection: string; opening: DocumentData; asked: string; askedMine: DocumentData[string]; askedTheirs: DocumentData[string]; later: string; laterMine: DocumentData[string] }
const kinds: Kind[] = [
  { collection: 'prayerRequests', opening: { ...base, title: 'Prayer', description: 'D0', tags: ['a'], status: 'active', updates: [] }, asked: 'description', askedMine: 'D-laptop', askedTheirs: 'D-phone', later: 'tags', laterMine: ['a', 'b'] },
  { collection: 'series', opening: initial.series, asked: 'title', askedMine: 'T-laptop', askedTheirs: 'T-phone', later: 'description', laterMine: 'Later words' },
  { collection: 'groups', opening: initial.groups, asked: 'title', askedMine: 'T-laptop', askedTheirs: 'T-phone', later: 'description', laterMine: 'Later words' },
  { collection: 'councils', opening: initial.councils, asked: 'title', askedMine: 'T-laptop', askedTheirs: 'T-phone', later: 'date', laterMine: '2026-12-20T12:00:00.000Z' },
  { collection: 'serviceOrders', opening: { ...base, title: 'Service', summary: 'S0', rank: 1000, steps: [] }, asked: 'title', askedMine: 'T-laptop', askedTheirs: 'T-phone', later: 'summary', laterMine: 'Later words' },
  { collection: 'hardQuestionThemes', opening: initial.hardQuestionThemes, asked: 'title', askedMine: 'T-laptop', askedTheirs: 'T-phone', later: 'intro', laterMine: 'Later words' },
  { collection: 'hardQuestions', opening: initial.hardQuestions, asked: 'title', askedMine: 'T-laptop', askedTheirs: 'T-phone', later: 'short', laterMine: 'Later words' },
  { stillRefused: true, collection: 'sermons', opening: initial.sermons, asked: 'title', askedMine: 'T-laptop', askedTheirs: 'T-phone', later: 'verse', laterMine: 'John 3:16' },
  { collection: 'studyMaterials', opening: { ...base, title: 'Material', description: 'D0', type: 'study', noteIds: [] }, asked: 'title', askedMine: 'T-laptop', askedTheirs: 'T-phone', later: 'description', laterMine: 'Later words' },
  { collection: 'tags', opening: initial.tags, asked: 'name', askedMine: 'T-laptop', askedTheirs: 'T-phone', later: 'color', laterMine: '#123456' },
  { collection: 'studyNotes', opening: initial.studyNotes, asked: 'title', askedMine: 'T-laptop', askedTheirs: 'T-phone', later: 'content', laterMine: 'Later words' },
];

let world: DeviceWorld;
afterEach(() => { world?.dispose(); jest.restoreAllMocks(); });

it.each(kinds)('$collection created without the network: «Take saved» about the first question keeps the words of a later Save of another field', async kind => {
  world = new DeviceWorld();
  const ref: ResourceRef = { collection: kind.collection, id: 'created-offline' };
  const laptop = await world.device('laptop'), phone = await world.device('phone');
  laptop.goOffline();
  let editor = await laptop.open(ref, true);
  const save = (change: (draft: DocumentData) => DocumentData) => laptop.run(async () => {
    const shown = editor.getState().checkpoint;
    await editor.edit(change(shown.draft ?? kind.opening), shown);
    await editor.save();
  });
  await save(() => kind.opening);
  await save(draft => ({ ...draft, [kind.asked]: kind.askedMine }));
  await save(draft => ({ ...draft, [kind.later]: kind.laterMine }));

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
  expect((await world.snapshot(ref)).value).not.toBeNull();
  laptop.goOffline();
  jest.mocked(requestOwnerJson).mockImplementation(deliver);

  const other = await phone.open(ref);
  await phone.run(async () => {
    const shown = other.getState().checkpoint;
    await other.edit({ ...shown.draft!, [kind.asked]: kind.askedTheirs }, shown);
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
  const answer = await laptop.run(() => editor.acceptRemote(undefined, shown)).then(() => 'answered', (error: { code?: string }) => error.code);
  await world.settle();
  await world.advance(5000);
  for (let turn = 0; turn < 6 && laptop.shown(ref).status.canSave; turn += 1) { await laptop.save(ref); await world.advance(5000); }

  const server = (await world.snapshot(ref)).value!;
  const copies = await laptop.run(() => laptop.engine.listRecoverable(ref));
  const words = JSON.stringify(kind.laterMine);
  const kept = JSON.stringify(server[kind.later]) === words
    || copies.some(({ record }) => JSON.stringify(record.checkpoint.draft?.[kind.later]) === words)
    || JSON.stringify(laptop.shown(ref).draft?.[kind.later]) === words;
  // A sermon's answer is refused (the question stays, nothing is lost) both with and without the later Save: its own comparison reads the
  // empty opening of the creation (`sermonFieldChoice.ts`, `keepUncontestedSermonFields`).
  expect({ answer, kept }).toEqual({ answer: kind.stillRefused ? 'decision-changed' : 'answered', kept: true });
  if (!kind.stillRefused) expect(server[kind.asked]).toBe(kind.askedTheirs);
});
