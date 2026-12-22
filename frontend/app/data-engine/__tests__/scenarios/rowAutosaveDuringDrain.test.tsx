import { createHash } from 'node:crypto';
import { DeviceWorld, type WorldDevice } from '@test-utils/deviceWorld';

import { act, renderHook } from '@testing-library/react';

import { actionClock } from '@/data-engine/actionClock.client';
import { createBrowserDataEngine } from '@/data-engine/browser.client';
import { createIndexedDbCommitStore } from '@/data-engine/commits.client';
import { newCouncilTopicQueueId } from '@/data-engine/councilTopicPlacement';
import { councilTopicTextId } from '@/data-engine/councilTopicTextAction';
import { ACTION_SLOT, editorIdentity } from '@/data-engine/editorIdentity';
import { DataEngineProvider } from '@/data-engine/react.client';
import { describeSync } from '@/data-engine/status';
import { useCouncilDataDocument } from '@/hooks/useCouncilDataDocument';
import { useGroupPageEditor } from '@/hooks/useGroupPageEditor';
import { useAuth } from '@/providers/AuthProvider';
import { requestOwnerJson } from '@/services/ownerHttpTransport.client';
import { newClientId } from '@/utils/clientId';

import type { DataSyncStatus } from '../../DataSyncStatus';
import type { ComponentProps, ReactElement } from 'react';

import type { CommandResult, DataCommand, DocumentData, ResourceRef } from '../../types';

jest.mock('@/data-engine/browser.client', () => ({ createBrowserDataEngine: jest.fn() }));
jest.mock('@/providers/AuthProvider', () => ({ useAuth: jest.fn() }));
jest.mock('@/utils/clientId', () => ({ newClientId: jest.fn(jest.requireActual('@/utils/clientId').newClientId) }));
jest.mock('@/data-engine/councilTopicPlacement', () => {
  const placement = jest.requireActual('@/data-engine/councilTopicPlacement');
  return { ...placement, newCouncilTopicQueueId: jest.fn(placement.newCouncilTopicQueueId) };
});

const owner = 'owner';
const resource = { collection: 'councils', id: 'council' };
const day = '2026-11-12T12:00:00.000Z';
const common = { userId: owner, createdAt: day, updatedAt: day, title: 'Council', status: 'preparing', date: day };
const topic = { id: 'topic', title: '', kind: 'decision' as const, summary: '', questions: [], options: [] };
const words = Array.from({ length: 8 }, (_, index) => `wMX90FO8X${index + 1}`);
const titleAt = (count: number) => words.slice(0, count).join(' ');

type Delivery = { command: DataCommand; result: CommandResult; release(): void };
let world: DeviceWorld;

beforeEach(() => {
  world = new DeviceWorld();
  jest.mocked(useAuth).mockReturnValue({ user: { uid: owner } } as never);
});
afterEach(() => { world.dispose(); jest.restoreAllMocks(); });

async function until<T>(read: () => T | undefined | false): Promise<T> {
  for (let index = 0; index < 4000; index++) {
    const result = read();
    if (result) return result;
    await Promise.resolve();
  }
  throw new Error('Did not reach the expected delivery boundary');
}

function holdAnswers(holds = (_command: DataCommand) => true) {
  const http = jest.mocked(requestOwnerJson);
  const transport = http.getMockImplementation()!;
  const deliveries: Delivery[] = [];
  http.mockImplementation(async (url, options) => {
    const response = await transport(url, options);
    if (url.endsWith('/commands') && holds(options.payload as DataCommand)) {
      await new Promise<void>(release => {
        deliveries.push({ command: options.payload as DataCommand, result: response.value as CommandResult, release });
      });
    }
    return response;
  });
  return deliveries;
}

function mount<T>(device: WorldDevice, hook: () => T, tab = device.name) {
  jest.mocked(createBrowserDataEngine).mockReturnValue({
    engine: device.engine, dispose: () => undefined,
    editorId: (ref, slot = 'default') => editorIdentity(tab, ref, slot, world.id('editor')),
  });
  jest.spyOn(actionClock, 'capture').mockImplementation(ownerId => device.clock.capture(ownerId));
  return device.run(() => renderHook(hook, { wrapper: DataEngineProvider }));
}

function pageTimers(device: WorldDevice) {
  const run = (callback: () => void | Promise<void>) => act(() => device.run(async () => {
    await callback();
    await jest.advanceTimersByTimeAsync(0);
  }));
  return { run, advance: (ms: number) => run(() => jest.advanceTimersByTimeAsync(ms)) };
}

function controlledDrain(deliveries: Delivery[]) {
  const received = (sequence: number) => until(() => deliveries[sequence - 1]);
  const answer = async (sequence: number) => {
    (await received(sequence)).release();
    await received(sequence + 1);
  };
  return { received, answer };
}

async function createOffline(device: WorldDevice, ref: ResourceRef, value: DocumentData) {
  await device.openList(ref.collection);
  device.goOffline();
  await device.open(ref, true);
  await device.save(ref, () => value);
  await device.leave(ref, false);
}

const startDrain = (device: WorldDevice) => {
  device.online = true;
  device.engine.setOnline(true);
};
const requests = (device: WorldDevice) => device.run(() => createIndexedDbCommitStore().list(owner));

function useCouncilTitle() {
  const council = useCouncilDataDocument(resource.id);
  return {
    add: () => council.updateCouncil(resource.id, current => ({ ...current, topics: [topic] })),
    type: (text: string) => council.renameTopic(topic.id, text),
    status: council.status,
  };
}

function useCouncilQuestion() {
  const council = useCouncilDataDocument(resource.id);
  return {
    add: () => council.updateCouncil(resource.id, current => ({
      ...current, topics: [{ ...topic, questions: [{ id: 'question', question: '' }] }],
    })),
    type: (text: string) => council.setTopicText(topic.id, 'question', 'question', text),
    status: council.status,
  };
}

const group = { collection: 'groups', id: 'group' };
const block = { id: 'block', title: '', type: 'topic' as const, content: '', status: 'draft' as const, createdAt: day, updatedAt: day };
function useBlockTitle() {
  const editor = useGroupPageEditor(group.id);
  return {
    add: () => editor.setTemplates([block]),
    type: (text: string) => editor.renameBlock(block, text),
    status: (editor.feedback as ReactElement<ComponentProps<typeof DataSyncStatus>>).props.status ?? null,
  };
}

const emptyCouncil: DocumentData = { ...common, topics: [] };
const emptyGroup: DocumentData = { userId: owner, createdAt: day, updatedAt: day, title: 'Group', status: 'draft', templates: [], flow: [] };
const surfaces = [
  { name: 'council section title', ref: resource, initial: emptyCouncil,
    hook: useCouncilTitle, action: 'councilTopicTitleActions',
    read: (value: DocumentData | null) => (value?.topics as typeof topic[] | undefined)?.[0]?.title },
  { name: 'council question text', ref: resource, initial: emptyCouncil,
    hook: useCouncilQuestion, action: 'councilTopicTextActions',
    read: (value: DocumentData | null) => (value?.topics as { questions: { question: string }[] }[] | undefined)?.[0]?.questions[0]?.question },
  { name: 'group block title', ref: group, initial: emptyGroup,
    hook: useBlockTitle, action: 'groupBlockTitleActions',
    read: (value: DocumentData | null) => (value?.templates as typeof block[] | undefined)?.[0]?.title },
] as const;
type Surface = (typeof surfaces)[number];

function trace(deliveries: Delivery[], key: Surface['action']) {
  return deliveries.map(({ command, result }) => {
    const topics = key === 'councilTopicTextActions' && command.kind === 'update'
      ? command.changes.find(change => change.path[0] === 'topics') : undefined;
    return {
      kind: command.kind, result: result.kind,
      actions: command.kind === 'update' ? command[key]?.map(action => ({
        before: 'before' in action ? action.before : topics && surfaces[1].read({ topics: topics.before.value ?? null }),
        after: 'after' in action ? action.after : topics && surfaces[1].read({ topics: topics.after.value ?? null }),
        observed: action.observedRevision, unseen: action.unseenRevision,
        predecessor: action.predecessorOperationId && deliveries.findIndex(entry => entry.command.operationId === action.predecessorOperationId) + 1,
        time: action.time === null ? null : 'timed',
      })) ?? null : null,
    };
  });
}

async function expectQuiet(device: WorldDevice, status: ReturnType<typeof useCouncilTitle>['status']) {
  expect(status).toMatchObject({ phase: 'saved', canAcceptRemote: false, canKeepLocal: false });
  expect(await world.questions()).toEqual([]);
  expect(device.engine.getPending()).toEqual([]);
  expect((await requests(device)).filter(request => request.state !== 'acknowledged')).toEqual([]);
  expect(device.errors).toEqual([]);
}

async function reconnect(surface: Surface, offlineEdits: number, startMs: number, creationMs: number, reload = false, recorded?: 'snapshot' | readonly string[]) {
  const textAt = recorded && recorded !== 'snapshot' ? (count: number) => recorded[count - 1] : titleAt;
  const a = await world.device('A');
  await createOffline(a, surface.ref, surface.initial);
  const deliveries = holdAnswers();
  let view = mount(a, surface.hook);
  const { run, advance } = pageTimers(a);
  const { received, answer } = controlledDrain(deliveries);
  const lastQueued = offlineEdits + 2;
  await advance(0);
  await run(() => view.result.current.add());
  await advance(750);
  for (let count = 1; count <= offlineEdits; count++) {
    await run(() => view.result.current.type(textAt(count)));
    await advance(750);
  }
  expect(await requests(a)).toHaveLength(lastQueued);

  if (startMs === 0) {
    await run(async () => {
      startDrain(a);
      await view.result.current.type(textAt(offlineEdits + 1));
      await received(1);
    });
  } else {
    await run(async () => { startDrain(a); await received(1); });
    await advance(Math.min(creationMs, startMs));
    if (creationMs < startMs) {
      await run(() => answer(1));
      await advance(startMs - creationMs);
    }
    await run(() => view.result.current.type(textAt(offlineEdits + 1)));
  }
  const beforeFirstSave = Math.max(150, creationMs - startMs);
  await advance(beforeFirstSave);
  await run(async () => {
    for (let sequence = creationMs < startMs ? 2 : 1; sequence < lastQueued; sequence++) await answer(sequence);
  });
  await advance(750 - beforeFirstSave);
  const firstNewSave = (await requests(a)).find(request => surface.read(request.value) === textAt(offlineEdits + 1));
  expect(firstNewSave).toBeDefined();

  if (reload) {
    // The first new word is already durable, while the last offline ACK is still in flight.
    a.goOffline();
    a.run(() => a.engine.dispose());
    await run(() => view.unmount());
    await run(async () => {
      (await received(lastQueued)).release();
      await a.reload();
    });
    view = mount(a, surface.hook);
    await advance(0);
    await run(async () => { startDrain(a); await received(lastQueued + 1); });
    expect(deliveries[lastQueued].command.operationId).toBe(firstNewSave?.id);
  }

  await advance(150);
  await run(async () => {
    // The result is installed in the controller before React publishes the next shown copy.
    const type = view.result.current.type;
    if (!reload) await answer(lastQueued);
    await type(textAt(offlineEdits + 2));
  });
  await advance(750);
  await run(() => answer(lastQueued + 1));

  const wire = trace(deliveries, surface.action);
  if (recorded === 'snapshot') {
    await run(deliveries.at(-1)!.release);
    const { phase, canAcceptRemote, canKeepLocal } = view.result.current.status!;
    expect({
      wire, sha256: deliveries.map(({ command }) => createHash('sha256').update(JSON.stringify(command)).digest('hex')),
      server: surface.read((await world.snapshot(surface.ref)).value),
      questions: { phase, canAcceptRemote, canKeepLocal },
      queue: (await requests(a)).filter(request => request.state !== 'acknowledged').map(request => request.state),
      pending: a.engine.getPending().map(entry => entry.state),
    }).toMatchSnapshot();
    await run(() => view.unmount());
    return deliveries;
  }
  expect(wire.map(entry => entry.result)).toEqual(Array(lastQueued + 2).fill('acknowledged'));
  expect(wire.slice(2).map(entry => entry.actions?.[0]?.predecessor))
    .toEqual(Array.from({ length: lastQueued }, (_, index) => index + 2));
  if (recorded) {
    await run(deliveries.at(-1)!.release);
    expect(surface.read((await world.snapshot(surface.ref)).value)).toBe(textAt(offlineEdits + 2));
    await expectQuiet(a, view.result.current.status);
    await run(() => view.unmount());
    return deliveries;
  }
  await advance(150);
  await run(() => view.result.current.type(textAt(offlineEdits + 3)));
  await advance(750);
  await run(async () => {
    await answer(lastQueued + 2);
    const last = await received(lastQueued + 3);
    expect(trace(deliveries, surface.action).at(-1)).toMatchObject({ result: 'acknowledged',
      actions: [{ after: textAt(offlineEdits + 3), predecessor: lastQueued + 2 }] });
    last.release();
  });
  expect(surface.read((await world.snapshot(surface.ref)).value)).toBe(textAt(offlineEdits + 3));
  await expectQuiet(a, view.result.current.status);
  await run(() => view.unmount());
  return deliveries;
}

// The server changes only one command at a time, and only the page's real 750 ms timer saves keystrokes.
it('replays the browser sequence with five queued titles and typing at reconnect', async () => {
  const deliveries = await reconnect(surfaces[0], 5, 0, 150);
  expect(deliveries.slice(7).map(({ command }) => {
    const action = command.kind === 'update' ? command.councilTopicTitleActions?.[0] : undefined;
    return [action?.observedRevision, action?.unseenRevision, action?.predecessorOperationId];
  })).toEqual([[2, undefined, deliveries[6].command.operationId], [2, 7, deliveries[7].command.operationId],
    [2, 7, deliveries[8].command.operationId]]);
});

it.each(surfaces.flatMap(surface => [0, 300, 800, 1500].flatMap(start =>
  [1, 2, 5].map(count => ({ surface, name: surface.name, start, count })))))(
  '$name with $count queued saves, typing at +$start ms', ({ surface, start, count }) => reconnect(surface, count, start, 450));

it('pins the browser trace across separate creation and editing openings', async () => {
  let ids = 0;
  await jest.mocked(newClientId).withImplementation(() => 'browser-client-' + ++ids,
    () => reconnect(surfaces[0], 5, 0, 150, false, 'snapshot'));
});

it('drains with the exact title values from the recorded browser trace', () => reconnect(surfaces[0], 5, 0, 150, false, [
  ' wMX90FO8X1',
  ' wMX90FO8X1 wMX90FO8X2',
  'X1 wMX90FO8X2 wMX90FO8X3',
  'X2 wMX90FO8X3 wMX90FO8X4',
  'X3 wMX90FO8X4 wMX90FO8X5',
  'X4 w dMX90FO8X1MX90FO8X5',
  'O8X1 dMX90FO8X2MX90FO8X5',
]));

it('resumes the exact pending title and continues after a page reload during delivery', () => reconnect(surfaces[0], 5, 0, 150, true));

it.each([0, 1, 5])('does not offer a submitted council for recovery while its offline section and %d title saves drain after reload', async edits => {
  const a = await world.device('A');
  await createOffline(a, resource, emptyCouncil);
  const { run, advance } = pageTimers(a);
  const beforeReload = mount(a, useCouncilTitle);
  await advance(0);
  await run(() => beforeReload.result.current.add());
  await advance(750);
  for (let count = 1; count <= edits; count++) {
    await run(() => beforeReload.result.current.type(titleAt(count)));
    await advance(750);
  }
  const queued = await requests(a);
  expect(queued).toHaveLength(edits + 2);
  expect(queued.map(request => request.baseline.metadata)).toEqual(Array(edits + 2).fill(null));

  a.run(() => a.engine.dispose());
  await run(() => beforeReload.unmount());
  await act(() => a.reload());
  const view = mount(a, useCouncilTitle, 'returning');
  await advance(0);
  const choices = () => a.run(() => a.engine.listRecoveryChoices(resource));
  expect(await choices()).toEqual([]);

  const { received, answer } = controlledDrain(holdAnswers());
  await run(async () => { startDrain(a); await received(1); });
  for (let sequence = 1; sequence < queued.length; sequence++) {
    await run(() => answer(sequence));
    expect((await received(sequence + 1)).result.kind).toBe('acknowledged');
    expect(await choices()).toEqual([]);
  }
  await run((await received(queued.length)).release);
  expect(surfaces[0].read((await world.snapshot(resource)).value)).toBe(titleAt(edits));
  await expectQuiet(a, view.result.current.status);
  await run(() => view.unmount());
});

it('restores and saves a section title typed before its queued council creation answers', async () => {
  const a = await world.device('A');
  await createOffline(a, resource, emptyCouncil);
  const editor = await a.open(resource);
  const title = 'Title typed before the first autosave';
  await a.run(async () => {
    await editor.edit({ ...editor.getState().checkpoint.draft, topics: [topic] });
    const shown = editor.getState().checkpoint;
    await editor.edit({ ...shown.draft, topics: [{ ...topic, title }] }, shown,
      { field: 'council-topic-title', rowId: topic.id, time: null });
  });
  expect(await requests(a)).toHaveLength(1);
  await a.reload();
  const copies = await a.run(() => a.engine.listRecoverable(resource));
  const copy = copies.find(({ record }) => surfaces[0].read(record.checkpoint.draft) === title);
  expect(copy).toBeDefined();
  if (!copy) throw new Error('Expected the draft with the typed title');
  expect(surfaces[0].read(copy.record.checkpoint.draft)).toBe(title);
  const resumed = await a.run(() => a.engine.recoverEditor(resource, editorIdentity(a.name, resource, 'council', 'recovered'), copy.id));
  await a.run(() => resumed.save());
  await a.goOnline();
  expect(surfaces[0].read((await world.snapshot(resource)).value)).toBe(title);
  await expectQuiet(a, a.run(() => describeSync(resumed.getState(), resumed.getObservation(), resumed.getDelivery())));
});

it.each([
  { delay: 300, staleRender: false },
  { delay: 500, staleRender: true },
  { delay: 900, staleRender: false },
  { delay: 1500, staleRender: false },
])('names a new section while its add answer is delayed $delay ms (stale render $staleRender)', async ({ delay, staleRender }) => {
  const a = await world.device('A');
  await createOffline(a, resource, emptyCouncil);
  const deliveries = holdAnswers();
  const view = mount(a, () => useCouncilDataDocument(resource.id));
  const { run, advance } = pageTimers(a);
  const { received, answer } = controlledDrain(deliveries);
  await advance(0);
  await run(async () => { startDrain(a); await received(1); });
  await run(() => view.result.current.updateCouncil(resource.id, council => ({ ...council, topics: [topic] })));
  await advance(750);
  await run(() => answer(1));
  expect((await received(2)).result.kind).toBe('acknowledged');
  const title = 'New section title';
  if (staleRender) {
    await run(() => view.result.current.renameTopic(topic.id, title.charAt(0)));
    await advance(delay);
    await run(async () => {
      const rename = view.result.current.renameTopic;
      deliveries[1].release();
      await jest.advanceTimersByTimeAsync(0);
      await rename(topic.id, title);
    });
    await advance(750);
  } else {
    await run(() => view.result.current.renameTopic(topic.id, title));
    await advance(delay);
    await run(() => deliveries[1].release());
    await advance(Math.max(0, 750 - delay));
  }
  const saved = await received(3);
  // A Save stored behind the queued addition names the version that added the section. Stored after the answer, it keeps the one shown while typing.
  const observed = delay < 750 ? 1 : 2;
  expect(trace(deliveries, 'councilTopicTitleActions')).toEqual([
    { kind: 'create', result: 'acknowledged', actions: null },
    { kind: 'update', result: 'acknowledged', actions: null },
    { kind: 'update', result: 'acknowledged', actions: [
      expect.objectContaining({ before: '', after: title, observed, predecessor: 2, unseen: staleRender ? 2 : undefined }),
    ] },
  ]);
  await run(saved.release);
  expect(surfaces[0].read((await world.snapshot(resource)).value)).toBe(title);
  await expectQuiet(a, view.result.current.status);
  await run(() => view.unmount());
});

it('still reports foreign row words carried in the acknowledgement of a local document title', async () => {
  const shownWords = 'Shown section title';
  const foreignWords = 'Section title from device B';
  const typedWords = 'Section title typed on device A';
  await world.seed(resource, { ...common, topics: [{ ...topic, title: shownWords }] });
  const a = await world.device('A');
  const b = await world.device('B');
  const view = mount(a, () => useCouncilDataDocument(resource.id));
  const { run, advance } = pageTimers(a);
  await advance(0);
  expect(view.result.current.confirmed?.metadata?.revision).toBe(1);
  await run(() => view.result.current.updateCouncil(resource.id, council => ({ ...council, title: 'Document title from A' })));

  const editor = await b.open(resource);
  await b.run(async () => {
    const shown = editor.getState().checkpoint;
    await editor.edit({ ...shown.draft, topics: [{ ...topic, title: foreignWords }] }, shown,
      { field: 'council-topic-title', rowId: topic.id, time: null });
  });
  await b.save(resource);
  expect(surfaces[0].read((await world.snapshot(resource)).value)).toBe(foreignWords);

  const deliveries = holdAnswers();
  const { received } = controlledDrain(deliveries);
  await advance(750);
  const localTitle = await received(1);
  expect(localTitle.result).toMatchObject({ kind: 'acknowledged', snapshot: {
    value: { title: 'Document title from A', topics: [{ title: foreignWords }] },
    metadata: { operationId: localTitle.command.operationId, revision: 3 },
  } });
  await run(async () => {
    const rename = view.result.current.renameTopic;
    localTitle.release();
    await jest.advanceTimersByTimeAsync(0);
    await rename(topic.id, typedWords);
  });
  await advance(750);
  await run(async () => {
    const compared = await received(2);
    expect(compared.result.kind).toBe('conflict');
    expect(compared.command).toMatchObject({
      councilTopicTitleActions: [{ before: shownWords, after: typedWords, observedRevision: 1, unseenRevision: 3 }],
    });
    compared.release();
  });
  expect(view.result.current.status).toMatchObject({ phase: 'conflict', canAcceptRemote: true, canKeepLocal: true });
  expect(view.result.current.council?.topics[0].title).toBe(typedWords);
  expect(surfaces[0].read((await world.snapshot(resource)).value)).toBe(foreignWords);
  await run(() => view.unmount());
});

it('recognizes an earlier own row acknowledgement through a subsequent sibling acknowledgement', async () => {
  await world.seed(resource, { ...common, topics: [{ ...topic, title: 'Opening' }] });
  const a = await world.device('A');
  const view = mount(a, () => useCouncilDataDocument(resource.id));
  const { run, advance } = pageTimers(a);
  await advance(0);
  a.goOffline();
  await run(() => view.result.current.renameTopic(topic.id, 'First title from A'));
  await advance(750);
  await run(() => view.result.current.updateCouncil(resource.id, council => ({ ...council, title: 'Document title from A' })));
  await advance(750);
  await run(() => view.result.current.renameTopic(topic.id, 'Second title from A'));
  await advance(750);

  const deliveries = holdAnswers();
  const { received, answer } = controlledDrain(deliveries);
  await run(async () => {
    const rename = view.result.current.renameTopic;
    startDrain(a);
    await answer(1);
    await answer(2);
    await rename(topic.id, 'Third title from A');
  });
  await advance(750);
  await run(async () => {
    await answer(3);
    const saved = await received(4);
    expect(trace(deliveries, 'councilTopicTitleActions').at(-1)).toMatchObject({
      result: 'acknowledged',
      actions: [{ before: 'Second title from A', after: 'Third title from A', predecessor: 3, unseen: 3 }],
    });
    saved.release();
  });
  expect(surfaces[0].read((await world.snapshot(resource)).value)).toBe('Third title from A');
  await expectQuiet(a, view.result.current.status);
  await run(() => view.unmount());
});

const openingWords = 'Opening';
const adoptedWords = 'Adopted words';
const continuedWords = 'Continued words';
const councilTitleRow = (title: string) => ({ topics: [{ ...topic, title }] });
const councilQuestionRow = (question: string) => ({
  topics: [{ ...topic, questions: [{ id: 'question', question }] }],
});
type CouncilEditor = Awaited<ReturnType<WorldDevice['open']>>;

function typeCouncil(device: WorldDevice, editor: CouncilEditor, words: string,
  shown = editor.getState().checkpoint, question = false) {
  return editor.edit({ ...editor.getState().checkpoint.draft, ...(question ? councilQuestionRow(words) : councilTitleRow(words)) },
    shown, { field: question ? 'council-topic-text' : 'council-topic-title',
      rowId: question ? councilTopicTextId(topic.id, 'question', 'question') : topic.id, time: device.clock.capture(owner) ?? null });
}

async function saveCouncil(device: WorldDevice, editor: CouncilEditor, words: string, shown?: ReturnType<CouncilEditor['getState']>['checkpoint']) {
  await device.run(async () => {
    await typeCouncil(device, editor, words, shown);
    await editor.save();
  });
  await world.settle();
}

async function afterCreationAnswer(device: WorldDevice) {
  const deliveries = holdAnswers(command => command.kind === 'create');
  startDrain(device);
  const creation = await until(() => deliveries[0]);
  device.goOffline();
  creation.release();
  await world.settle();
}

async function releasedTrace(device: WorldDevice, editor: CouncilEditor, question = false) {
  const http = jest.mocked(requestOwnerJson);
  const commands = http.mock.calls.flatMap(([url, options]) => url.endsWith('/commands') ? [options.payload as DataCommand] : []);
  const status = device.run(() => describeSync(editor.getState(), editor.getObservation(), editor.getDelivery()));
  return {
    // Hash every serialized body, including order and fields outside the row action.
    sha256: commands.map(command => createHash('sha256').update(JSON.stringify(command)).digest('hex')),
    actions: commands.flatMap(command => command.kind === 'update'
      ? [question ? command.councilTopicTextActions ?? null : command.councilTopicTitleActions ?? null] : []),
    answers: await commandAnswers(),
    server: surfaces[question ? 1 : 0].read((await world.snapshot(resource)).value),
    local: surfaces[question ? 1 : 0].read(editor.getState().checkpoint.draft),
    questions: [status.phase, status.canAcceptRemote, status.canKeepLocal],
    queue: (await requests(device)).filter(request => request.state !== 'acknowledged').map(request => request.state),
    pending: device.engine.getPending().map(entry => entry.state),
  };
}

// The snapshots of these cases are the command bodies, answers and server words that the RELEASED client (40c68a031)
// produces for second-editor and stale-render sequences: a client change must leave them as they are. They were
// generated by running this file against the released client files; refreshing them with `jest -u` would silently
// replace the released behaviour with the current one. See .howto/compare-a-client-change-with-released-code.md.
// One deliberate difference since then: an edit of a document still being created carries the time it was made, where the
// released client sent `time: null`. So in P1b the later words of the second tab win and the earlier ones go to history.
const releasedCases = [
  'P1a-1 own typing on a stale render',
  'P1a-2 own undo on a stale render',
  'P1b adopted creation save not rendered after creation ACK',
  'P1c adopted creation save rendered before creation ACK',
  'c adopted tab save after ACK',
  'c adopted same-page save after ACK',
  'c adopted action after ACK',
  'c adopted action typed before ACK',
  'c adopted tab save while creation is queued',
  'd undo then stale typing after adoption',
  'n4 one-shot action adopted while queued',
  'f equal title over a timed adopted save',
  'f equal question over a timed adopted save',
] as const;

it.each(releasedCases)('matches released client %s', async mode => {
  let ids = 0;
  await jest.mocked(newClientId).withImplementation(() => 'released-client-' + ++ids, async () => {
    const creating = mode.startsWith('P1b') || mode.startsWith('P1c') || mode.includes('while creation is queued');
    const interim = mode.includes('typed before ACK');
    const undo = mode.startsWith('d ');
    const question = mode.includes('equal question');
    const withRow = question ? councilQuestionRow : councilTitleRow;
    if (!creating) await world.seed(resource, { ...common, ...withRow(openingWords) });
    const device = await world.device('A');
    const http = jest.mocked(requestOwnerJson);
    http.mockClear();
    if (creating) await createOffline(device, resource, { ...common, ...withRow(openingWords) });
    const first = await device.open(resource);
    device.goOffline();
    let editor = first;
    let earlier: WorldDevice | undefined;

    if (mode.startsWith('P1a')) {
      const shown = editor.getState().checkpoint;
      await saveCouncil(device, editor, 'First edit', shown);
      await world.advance(150);
      if (mode.startsWith('P1a-2')) {
        await device.run(() => typeCouncil(device, editor, 'Temporary words', shown));
        await world.advance(150);
      }
      await saveCouncil(device, editor, mode.startsWith('P1a-2') ? openingWords : continuedWords, shown);
    } else {
      if (mode.includes('equal')) {
        earlier = await world.device('B');
        const other = await earlier.open(resource);
        earlier.goOffline();
        await earlier.run(async () => {
          await typeCouncil(earlier!, other, 'Earlier words', undefined, question);
          await other.save();
        });
      }
      const action = mode.includes('action') || undo || mode.startsWith('f ');
      if (!action && !creating) await device.save(resource, value => ({ ...value, title: 'Shared pending save' }));
      if (!action) {
        const tab = mode.includes('same-page') ? device.name : 'tab-2';
        editor = await device.run(() => device.engine.openEditor(resource, editorIdentity(tab, resource, 'council', 'second')));
      }
      let shown = editor.getState().checkpoint;
      expect(surfaces[question ? 1 : 0].read(shown.draft)).toBe(openingWords);
      await world.advance(150);
      if (action) {
        await device.run(async () => {
          const oneShot = await device.engine.openEditor(resource, editorIdentity(device.name, resource, ACTION_SLOT, 'one-shot'));
          await typeCouncil(device, oneShot, adoptedWords, undefined, question);
          await oneShot.commit(value => value);
          oneShot.close({ flush: false });
        });
        await world.settle();
      } else {
        await saveCouncil(device, first, adoptedWords);
      }
      expect(surfaces[question ? 1 : 0].read(editor.getState().checkpoint.draft)).toBe(adoptedWords);
      await world.advance(150);
      if (mode.startsWith('P1b')) await afterCreationAnswer(device);
      if (mode.startsWith('P1c')) shown = editor.getState().checkpoint;
      if (mode.includes('after ACK')) await device.goOnline();
      if (undo) {
        await device.run(async () => {
          await typeCouncil(device, editor, 'Temporary words', shown);
          await typeCouncil(device, editor, openingWords);
          await editor.save();
        });
        const stale = editor.getState().checkpoint;
        await device.goOnline();
        await world.advance(150);
        await saveCouncil(device, editor, 'Final local words', stale);
      } else {
        await device.run(async () => {
          await typeCouncil(device, editor, earlier ? adoptedWords : continuedWords, shown, question);
          if (interim) await device.goOnline();
          await editor.save();
        });
      }
      if (earlier) await earlier.goOnline();
    }
    await device.goOnline();
    const result = await releasedTrace(earlier ?? device, earlier ? await earlier.run(() =>
      earlier!.engine.openEditor(resource, editorIdentity('B', resource, 'council', 'result'))) : editor, question);
    expect(result).toMatchSnapshot();
    if (mode.startsWith('P1b')) expect(world.history(resource)).toMatchObject([{ fields: [{ value: adoptedWords }] }]);
  });
});

it.each([
  { label: 'n1 A1 was pending at construction', queuedAtOpening: true, competing: false },
  { label: 'n1 a competing writer saved after A1', queuedAtOpening: true, competing: true },
  { label: 'n3 A1 was adopted before the first render', queuedAtOpening: false, competing: false },
])('bridges only the opening chain ($label)', async ({ queuedAtOpening, competing }) => {
  // Replay the queue IDs from 3b7f91ad4 independently of unrelated local draft IDs.
  // Hash the actual wire bodies unchanged, including reuse of a queue across Saves.
  const queueIds = [1, queuedAtOpening ? 10 : 12, 22, ...(competing ? [32] : [])];
  await jest.mocked(newCouncilTopicQueueId).withImplementation(() => {
    const id = queueIds.shift();
    if (id === undefined) throw new Error('Unexpected council queue');
    return 'opening-client-' + id;
  }, async () => {
    const a = await world.device('A');
    await createOffline(a, resource, { ...common, ...councilTitleRow(openingWords) });
    const first = await a.open(resource);
    if (queuedAtOpening) await saveCouncil(a, first, adoptedWords);

    // Delay publication to React after the normal open has already constructed the session.
    let publish!: () => void;
    const firstRender = new Promise<void>(resolve => { publish = resolve; });
    let editor: CouncilEditor | undefined;
    const open = a.engine.openEditor.bind(a.engine);
    jest.spyOn(a.engine, 'openEditor').mockImplementationOnce(async (...args) => {
      editor = await open(...args);
      await firstRender;
      return editor;
    });
    const view = mount(a, () => useCouncilDataDocument(resource.id), 'tab-2');
    const { run, advance } = pageTimers(a);
    await advance(0);
    const second = await until(() => editor);
    expect(surfaces[0].read(second.getState().checkpoint.draft)).toBe(queuedAtOpening ? adoptedWords : openingWords);
    if (!queuedAtOpening) await run(() => saveCouncil(a, first, adoptedWords));
    expect(surfaces[0].read(second.getState().checkpoint.draft)).toBe(adoptedWords);
    expect(view.result.current.checkpoint).toBeUndefined();
    await run(publish);
    const rename = view.result.current.renameTopic;
    expect(view.result.current.council?.topics[0].title).toBe(adoptedWords);
    await run(async () => {
      await afterCreationAnswer(a);
      // This callback still holds the first render, from before the creation was confirmed.
      await rename(topic.id, continuedWords);
    });
    await advance(750);
    const foreign = 'Unseen competing words';
    if (competing) {
      const pause = holdAnswers(command => command.kind === 'update' && command.councilTopicTitleActions?.[0]?.after === adoptedWords);
      await run(async () => {
        startDrain(a);
        const answer = await until(() => pause[0]);
        a.goOffline();
        answer.release();
        await world.settle();
      });
      const b = await world.device('B');
      const other = await b.open(resource);
      await saveCouncil(b, other, foreign);
      expect(surfaces[0].read((await world.snapshot(resource)).value)).toBe(foreign);
    }
    await run(() => a.goOnline());
    const result = await releasedTrace(a, second);
    expect(queueIds).toEqual([]);
    expect(result).toMatchSnapshot();
    if (competing) expect(result).toMatchObject({ answers: Array(4).fill('acknowledged'), server: foreign, queue: [], pending: [] });
    else if (queuedAtOpening) expect(result).toMatchObject({ answers: Array(3).fill('acknowledged'), server: continuedWords, queue: [], pending: [] });
    else expect(result).toMatchObject({ answers: ['acknowledged', 'acknowledged', 'conflict'], server: adoptedWords, queue: ['conflict'] });
    expect(result.actions.at(-1)?.[0]).toMatchObject({ before: adoptedWords, after: continuedWords });
    const prior = jest.mocked(requestOwnerJson).mock.calls.filter(([url]) => url.endsWith('/commands'))[1][1].payload as DataCommand;
    expect(result.actions.at(-1)?.[0].predecessorOperationId).toBe(queuedAtOpening ? prior.operationId : undefined);
    await run(() => view.unmount());
  });
});

it.each([
  { ref: resource, field: 'council-topic-title', rowId: topic.id, row: (title: string) => ({ topics: [{ ...topic, title }] }) },
  { ref: resource, field: 'council-topic-text', rowId: councilTopicTextId(topic.id, 'question', 'question'),
    row: (question: string) => ({ topics: [{ ...topic, questions: [{ id: 'question', question }] }] }) },
  { ref: group, field: 'group-block-title', rowId: block.id, row: (title: string) => ({ templates: [{ ...block, title }] }) },
] as const)('does not re-save equal $field words while creation drains', async ({ ref, field, rowId, row }) => {
  const a = await world.device('A');
  await createOffline(a, ref, { ...(ref === group ? emptyGroup : emptyCouncil), ...row('Opening') });
  const editor = await a.open(ref);
  const typeAndSave = () => a.run(async () => {
    const shown = editor.getState().checkpoint;
    await editor.edit({ ...shown.draft, ...row('Share the plan') }, shown, { field, rowId, time: a.clock.capture(owner) ?? null });
    await editor.save();
  });
  await typeAndSave();
  await typeAndSave();
  jest.mocked(requestOwnerJson).mockClear();
  await a.goOnline();
  await expect(a.run(() => editor.save())).resolves.toBeUndefined();
  expect(await commandAnswers()).toEqual(['acknowledged', 'acknowledged']);
  expect((await world.snapshot(ref)).value).toMatchObject(row('Share the plan'));
  await expectQuiet(a, a.shown(ref).status);
});

it.each([false, true])('continues past an unrelated council carry (timed: %s)', async timed => {
  const destination = { ...resource, id: 'next' };
  await world.seed(resource, { ...common, topics: [{ ...topic, title: 'Opening' }, { ...topic, id: 'other', title: 'Other' }] });
  await world.seed(destination, emptyCouncil);
  const a = await world.device('A');
  const editor = await a.open(resource);
  await a.open(destination);
  a.goOffline();
  const time = timed ? a.clock.capture(owner) ?? null : null;
  if (timed) expect(time).not.toBeNull();
  const type = async (title: string) => {
    const shown = editor.getState().checkpoint;
    const topics = (shown.draft?.topics as typeof topic[]).map(row => row.id === topic.id ? { ...row, title } : row);
    await editor.edit({ ...shown.draft, topics }, shown, { field: 'council-topic-title', rowId: topic.id, time });
    await editor.save();
  };
  await a.run(async () => {
    await type('First edit');
    await editor.carryCouncilTopicToExisting('other', destination.id);
    await type('Second edit');
  });
  const http = jest.mocked(requestOwnerJson);
  http.mockClear();
  await a.goOnline();
  expect(await commandAnswers()).toEqual(Array(3).fill('acknowledged'));
  expect(surfaces[0].read((await world.snapshot(resource)).value)).toBe('Second edit');
  expect(surfaces[0].read((await world.snapshot(destination)).value)).toBe('Other');
  await expectQuiet(a, a.shown(resource).status);
});

async function expectQueueConflict(device: WorldDevice) {
  expect((await requests(device)).filter(request => request.state === 'conflict')).toHaveLength(1);
  expect(device.engine.getPending().filter(entry => entry.state === 'queued' || entry.state === 'sending')).toEqual([]);
}

async function commandAnswers() {
  const http = jest.mocked(requestOwnerJson);
  return Promise.all(http.mock.calls.flatMap(([url], index) => url.endsWith('/commands')
    ? [Promise.resolve(http.mock.results[index].value).then(reply => (reply.value as CommandResult).kind)] : []));
}

it('preserves the queued block edit and shows the real competing words after reload (1217)', async () => {
  const title = (title: string) => ({ templates: [{ ...block, title }] });
  const a = await world.device('A'), b = await world.device('B');
  await createOffline(a, group, { ...emptyGroup, ...title('Welcome') });
  const first = await a.open(group);
  const deliveries = holdAnswers(command => command.kind === 'create');
  startDrain(a);
  const created = await controlledDrain(deliveries).received(1);
  a.goOffline();
  const other = await b.open(group);
  const save = (device: WorldDevice, editor: typeof first, words: string) => device.run(async () => {
    const shown = editor.getState().checkpoint;
    await editor.edit({ ...shown.draft, ...title(words) }, shown, { field: 'group-block-title', rowId: block.id, time: null });
    await editor.save();
  });
  await save(b, other, 'Read together');
  await save(a, first, 'Closing prayer');
  const dropped = jest.spyOn(console, 'error').mockImplementation(() => undefined);
  a.run(() => a.engine.dispose());
  created.release();
  await a.reload();
  const restored = await a.open(group);
  expect(surfaces[2].read(a.shown(group).draft)).toBe('Closing prayer');
  await save(a, restored, 'Closing prayer');
  await a.goOnline();
  expect(await commandAnswers()).toEqual(['acknowledged', 'acknowledged', 'conflict']);
  expect(await world.questions()).toEqual(expect.arrayContaining([expect.objectContaining({ device: 'A', kind: 'conflict' })]));
  expect(surfaces[2].read((await world.snapshot(group)).value)).toBe('Read together');
  expect(surfaces[2].read(a.shown(group).draft)).toBe('Closing prayer');
  await expectQueueConflict(a);
  expect(dropped.mock.calls.flat().join(' ')).not.toContain('dropped unreadable checkpoint evidence');
});

it('delivers repeated untimed question edits behind their own queue (9822)', async () => {
  const a = await world.device('A');
  const row = (question: string) => ({ topics: [{ ...topic, questions: [{ id: 'question', question }] }] });
  await a.openList(resource.collection);
  a.goOffline();
  const editor = await a.open(resource, true);
  await a.save(resource, () => ({ ...emptyCouncil, ...row('Where next?') }));
  const choices = ['Where next?', 'Ask the team', 'Try again', 'Call on Monday', 'Wait a week', 'Share the plan'];
  const type = (index: number) => a.run(async () => {
    const shown = editor.getState().checkpoint;
    await editor.edit({ ...shown.draft, ...row(choices[index]) }, shown,
      { field: 'council-topic-text', rowId: councilTopicTextId(topic.id, 'question', 'question'), time: null });
    await editor.save();
  });
  for (const index of [1, 2, 1, 3, 0, 4, 5, 2, 0, 1, 3, 4, 1, 5, 0, 2, 3, 1, 4, 0, 5, 1, 2, 0, 3, 4, 5, 1, 0, 2]) await type(index);
  for (const [batch, next] of [[3, 3], [3, 0], [2, 5], [3, 1], [3, 2]]) {
    let remaining = batch;
    const stop = a.runtime.subscribe(event => { if (event.kind === 'result' && --remaining === 0) a.goOffline(); });
    await a.goOnline();
    stop();
    await type(next);
  }
  await a.goOnline();
  expect(await commandAnswers()).toEqual(Array(36).fill('acknowledged'));
  expect(surfaces[1].read((await world.snapshot(resource)).value)).toBe('Try again');
  await expectQuiet(a, a.shown(resource).status);
});

it.each(['before', 'after'] as const)('names the rendered predecessor when typing %s its ACK on an existing council', async timing => {
  await world.seed(resource, { ...common, topics: [{ ...topic, title: 'Opening' }] });
  await world.advance(60_000);
  const a = await world.device('A');
  const editor = await a.open(resource);
  const withTitle = (value: DocumentData | null, title: string) => ({ ...value, topics: [{ ...topic, title }] });
  const type = async (title: string, shown = editor.getState().checkpoint) => {
    await editor.edit(withTitle(editor.getState().checkpoint.draft, title), shown,
      { field: 'council-topic-title', rowId: topic.id, time: a.clock.capture(owner) ?? null });
  };
  a.goOffline();
  await a.run(async () => {
    await type('First title');
    await editor.save();
  });
  const shown = a.run(() => editor.getState().checkpoint);
  const [predecessorOperationId] = Object.keys(shown.pending);
  expect(surfaces[0].read(shown.draft)).toBe('First title');
  await world.advance(150);
  if (timing === 'after') await a.goOnline();
  await a.run(() => type('Second title', shown));
  if (timing === 'before') await a.goOnline();
  expect((await requests(a)).some(request => request.id === predecessorOperationId)).toBe(false);

  const http = jest.mocked(requestOwnerJson);
  http.mockClear();
  let ids = 0;
  await jest.mocked(newClientId).withImplementation(() => `stable-client-${++ids}`, () => a.save(resource));
  const command = http.mock.calls.find(([url]) => url.endsWith('/commands'))?.[1].payload as DataCommand;
  expect(command).toMatchObject({ kind: 'update', councilTopicTitleActions: [{
    rowId: topic.id, rowCreatedAt: topic.id, before: 'First title', after: 'Second title', observedRevision: 1, predecessorOperationId,
  }] });
  if (command.kind !== 'update') throw new Error('Expected an update');
  expect(command.councilTopicTitleActions?.[0]).not.toHaveProperty('unseenRevision');
  if (timing === 'after') expect(JSON.stringify(command)).toBe(JSON.stringify({
    protocol: 1, owner, operationId: 'A-7', resource, generation: 'seed-1', dependsOn: [], kind: 'update',
    changes: [{ path: ['topics'], before: { exists: true, value: [{ ...topic, title: 'First title' }] },
      after: { exists: true, value: [{ ...topic, title: 'Second title' }] } }],
    councilTopicTitleActions: [{ rowId: 'topic', rowCreatedAt: 'topic', before: 'First title', after: 'Second title',
      time: { earliestMs: 1794484860148, latestMs: 1794484860152 }, observedRevision: 1, predecessorOperationId: 'A-4' }],
    councilTopicQueue: 'stable-client-1',
  }));
  const status = a.shown(resource).status;
  await expectQuiet(a, status);
  expect(surfaces[0].read((await world.snapshot(resource)).value)).toBe('Second title');
});

it.each([
  { timed: false, rendered: false, undo: false },
  { timed: false, rendered: false, undo: true },
  { timed: true, rendered: false, undo: false },
  { timed: false, rendered: true, undo: false },
])('types over a queued title continued in another tab (clock: $timed, rendered: $rendered, undo: $undo)', async ({ timed, rendered, undo }) => {
  await world.seed(resource, { ...common, ...councilTitleRow(openingWords) });
  const a = await world.device('A');
  const view = mount(a, () => useCouncilDataDocument(resource.id));
  const { run, advance } = pageTimers(a);
  await advance(0);
  if (!timed) jest.spyOn(a.clock, 'capture').mockReturnValue(undefined);
  await run(() => a.goOffline());
  await run(() => view.result.current.renameTopic(topic.id, 'First title'));
  await advance(750);
  // This handler holds the title rendered before another tab continued the pending save.
  const rename = view.result.current.renameTopic;
  expect(view.result.current.council?.topics[0].title).toBe('First title');
  const tab = await a.run(() => a.engine.openEditor(resource, editorIdentity('tab-2', resource, 'council', 'second')));
  expect(surfaces[0].read(tab.getState().checkpoint.draft)).toBe('First title');
  await run(async () => {
    await saveCouncil(a, tab, adoptedWords);
    await jest.advanceTimersByTimeAsync(150);
    if (!rendered) await rename(topic.id, continuedWords);
  });
  if (rendered) {
    expect(view.result.current.council?.topics[0].title).toBe(adoptedWords);
    await run(() => view.result.current.renameTopic(topic.id, continuedWords));
  }
  if (undo) await run(() => view.result.current.renameTopic(topic.id, 'First title'));
  await advance(750);
  await run(() => a.goOnline());
  expect(view.result.current.council?.topics[0].title).toBe(undo ? 'First title' : continuedWords);
  const saved = surfaces[0].read((await world.snapshot(resource)).value);
  if (!timed && !rendered) {
    expect(saved).toBe(adoptedWords);
    expect(view.result.current.status).toMatchObject({ phase: 'conflict', canAcceptRemote: true, canKeepLocal: true });
  } else {
    expect(saved).toBe(continuedWords);
    await expectQuiet(a, view.result.current.status);
    if (!rendered) expect(world.history(resource)).toMatchObject([{ fields: [{ value: adoptedWords, winnerValue: continuedWords }] }]);
  }
  await run(() => { tab.close({ flush: false }); view.unmount(); });
});
