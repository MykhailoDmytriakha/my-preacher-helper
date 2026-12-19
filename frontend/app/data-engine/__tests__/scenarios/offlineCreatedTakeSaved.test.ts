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
interface Kind { collection: string; opening: DocumentData; asked: string; askedMine: DocumentData[string]; askedTheirs: DocumentData[string]; later: string; laterMine: DocumentData[string];
  /** The question is about a row of a list, not about a field of the document itself. */
  row?: { put(draft: DocumentData, words: DocumentData[string]): DocumentData; read(document: DocumentData): unknown } }
const council = initial.councils.topics as DocumentData[], group = initial.groups.flow as DocumentData[];
const service = { ...base, title: 'Service', rank: 1000, summary: 'S0', steps: [{ id: 'step', title: 'Step', body: 'Opening' }] };
const rowKinds: Kind[] = [
  { collection: 'serviceOrders', opening: service, asked: 'the words of a step', askedMine: 'S-laptop', askedTheirs: 'S-phone', later: 'summary', laterMine: 'Later words',
    row: { put: (draft, words) => ({ ...draft, steps: (service.steps).map(step => ({ ...step, body: words })) }), read: document => (document.steps as DocumentData[])[0].body } },
  { collection: 'councils', opening: initial.councils, asked: 'the title of a section', askedMine: 'S-laptop', askedTheirs: 'S-phone', later: 'title', laterMine: 'Later words',
    row: { put: (draft, words) => ({ ...draft, topics: council.map(topic => ({ ...topic, title: words })) }), read: document => (document.topics as DocumentData[])[0].title } },
  { collection: 'groups', opening: initial.groups, asked: 'the title of a step', askedMine: 'S-laptop', askedTheirs: 'S-phone', later: 'title', laterMine: 'Later words',
    row: { put: (draft, words) => ({ ...draft, flow: group.map(step => ({ ...step, instanceTitle: words })) }), read: document => (document.flow as DocumentData[])[0].instanceTitle } },
];
const kinds: Kind[] = [
  { collection: 'prayerRequests', opening: { ...base, title: 'Prayer', description: 'D0', tags: ['a'], status: 'active', updates: [] }, asked: 'description', askedMine: 'D-laptop', askedTheirs: 'D-phone', later: 'tags', laterMine: ['a', 'b'] },
  { collection: 'series', opening: initial.series, asked: 'title', askedMine: 'T-laptop', askedTheirs: 'T-phone', later: 'description', laterMine: 'Later words' },
  { collection: 'groups', opening: initial.groups, asked: 'title', askedMine: 'T-laptop', askedTheirs: 'T-phone', later: 'description', laterMine: 'Later words' },
  { collection: 'councils', opening: initial.councils, asked: 'title', askedMine: 'T-laptop', askedTheirs: 'T-phone', later: 'date', laterMine: '2026-12-20T12:00:00.000Z' },
  { collection: 'serviceOrders', opening: { ...base, title: 'Service', summary: 'S0', rank: 1000, steps: [] }, asked: 'title', askedMine: 'T-laptop', askedTheirs: 'T-phone', later: 'summary', laterMine: 'Later words' },
  { collection: 'hardQuestionThemes', opening: initial.hardQuestionThemes, asked: 'title', askedMine: 'T-laptop', askedTheirs: 'T-phone', later: 'intro', laterMine: 'Later words' },
  { collection: 'hardQuestions', opening: initial.hardQuestions, asked: 'title', askedMine: 'T-laptop', askedTheirs: 'T-phone', later: 'short', laterMine: 'Later words' },
  { collection: 'sermons', opening: initial.sermons, asked: 'title', askedMine: 'T-laptop', askedTheirs: 'T-phone', later: 'verse', laterMine: 'John 3:16' },
  { collection: 'studyMaterials', opening: { ...base, title: 'Material', description: 'D0', type: 'study', noteIds: [] }, asked: 'title', askedMine: 'T-laptop', askedTheirs: 'T-phone', later: 'description', laterMine: 'Later words' },
  { collection: 'tags', opening: initial.tags, asked: 'name', askedMine: 'T-laptop', askedTheirs: 'T-phone', later: 'color', laterMine: '#123456' },
  { collection: 'studyNotes', opening: initial.studyNotes, asked: 'title', askedMine: 'T-laptop', askedTheirs: 'T-phone', later: 'content', laterMine: 'Later words' },
];

let world: DeviceWorld;
afterEach(() => { world?.dispose(); jest.restoreAllMocks(); });

async function chain({ answer: choice, withLater, ...kind }: Kind & { answer: 'take' | 'keep'; withLater: boolean }) {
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
  await save(draft => kind.row ? kind.row.put(draft, kind.askedMine) : ({ ...draft, [kind.asked]: kind.askedMine }));
  if (withLater) await save(draft => ({ ...draft, [kind.later]: kind.laterMine }));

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
    await other.edit(kind.row ? kind.row.put(shown.draft!, kind.askedTheirs) : { ...shown.draft!, [kind.asked]: kind.askedTheirs }, shown);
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
  const answer = await laptop.run(() => choice === 'take' ? editor.acceptRemote(undefined, shown) : editor.keepLocal(undefined, shown)).then(() => 'answered', (error: { code?: string }) => error.code);
  await world.settle();
  await world.advance(5000);
  for (let turn = 0; turn < 6 && laptop.shown(ref).status.canSave; turn += 1) { await laptop.save(ref); await world.advance(5000); }

  const server = (await world.snapshot(ref)).value!;
  const copies = await laptop.run(() => laptop.engine.listRecoverable(ref));
  const words = JSON.stringify(kind.laterMine);
  const kept = !withLater || JSON.stringify(server[kind.later]) === words
    || copies.some(({ record }) => JSON.stringify(record.checkpoint.draft?.[kind.later]) === words)
    || JSON.stringify(laptop.shown(ref).draft?.[kind.later]) === words;
  expect({ answer, kept }).toEqual({ answer: 'answered', kept: true });
  // «Take saved» may leave the later words as a copy that waits to be recovered, as it does for a note; «Keep mine» asks nothing more.
  if (choice === 'keep') expect(await world.questions()).toEqual([]);
  expect(kind.row ? kind.row.read(server) : server[kind.asked]).toBe(choice === 'take' ? kind.askedTheirs : kind.askedMine);
}
const cases = [...kinds, ...rowKinds].flatMap(kind => (['take', 'keep'] as const).flatMap(answer => [true, false].map(withLater => ({ ...kind, answer, withLater }))));
/**
 * A question about a row of a council or a group, on a document created without the network, then a Save of another field, then «Take saved»:
 * the words of the later Save are gone (BUG-20261213-offline-created-row-answer-drops-later-save, open). Their rows have a review of their own.
 */
const stillOpen = (row: { collection: string; answer: string; withLater: boolean }) => ['councils', 'groups'].includes(row.collection) && row.answer === 'take' && row.withLater;
const title = '$collection created without the network: «$answer» about the question (a later Save of another field: $withLater)';
it.each(cases.filter(row => !stillOpen(row)))(title, chain);
it.failing.each(cases.filter(row => stillOpen(row) && Boolean(row.row)))(title, chain);
