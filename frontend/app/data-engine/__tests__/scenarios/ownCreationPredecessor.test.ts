/** @jest-environment node */
import { createHash } from 'node:crypto';

import { DeviceWorld, type WorldDevice } from '@test-utils/deviceWorld';

import { createIndexedDbCommitStore } from '@/data-engine/commits.client';
import { COUNCIL_TOPIC_TEXT, COUNCIL_TOPIC_TEXT_POLICY, councilTopicTextId, replaceCouncilTopicText } from '@/data-engine/councilTopicTextAction';
import { editorIdentity, manualScopeIdentity, recoveryEditorIdentity } from '@/data-engine/editorIdentity';
import { knownRowDetailPredecessor } from '@/data-engine/rowDetailCapture';
import { existingRowField } from '@/data-engine/rowFieldAction';
import { requestOwnerJson } from '@/services/ownerHttpTransport.client';
import { newClientId } from '@/utils/clientId';

import type { CommitRequest } from '../../commits';
import type { ManagedEditor } from '../../engine';
import type { RowFieldStamp } from '../../rowFieldAutosave';
import type { CommandResult, DataCommand, DocumentData, ResourceRef } from '../../types';

jest.mock('@/utils/clientId', () => ({ newClientId: jest.fn(jest.requireActual('@/utils/clientId').newClientId) }));

const owner = 'owner';
const opening = 'Opening';
const first = 'First';
const final = 'Final';
const continued = 'After ACK';
const day = '2026-11-12T12:00:00.000Z';
const common = { userId: owner, createdAt: day, updatedAt: day, title: 'Example' };
const topicId = 'topic';
const questionId = councilTopicTextId(topicId, 'question', 'question');
const blockId = 'block';
const stepId = 'step';
const council: ResourceRef = { collection: 'councils', id: 'council' };
const group: ResourceRef = { collection: 'groups', id: 'group' };
const councilValue = { ...common, status: 'preparing', date: day,
  topics: [{ id: topicId, title: opening, summary: opening, kind: 'decision', questions: [{ id: 'question', question: opening }], options: [] }] };
const groupValue = { ...common, status: 'draft', templates: [{ id: blockId, type: 'topic', title: opening,
  status: 'draft', content: opening, createdAt: day, updatedAt: day }],
  flow: [{ id: stepId, templateId: blockId, order: 1, instanceTitle: opening, instanceNotes: opening }] };

type Surface = {
  resource: ResourceRef;
  initial: DocumentData;
  field: RowFieldStamp['field'];
  rowId: string;
  read: (value: DocumentData | null) => unknown;
  write: (value: DocumentData, words: string) => DocumentData;
};

function rowWords(resource: ResourceRef, initial: DocumentData, root: 'topics' | 'templates' | 'flow',
  leaf: string, field: RowFieldStamp['field'], rowId: string): Surface {
  return {
    resource, initial, field, rowId,
    read: value => (value?.[root] as DocumentData[] | undefined)?.find(row => row.id === rowId)?.[leaf],
    write: (value, words) => ({ ...value, [root]: (value[root] as DocumentData[]).map(row =>
      row.id === rowId ? { ...row, [leaf]: words } : row) }),
  };
}

const councilTitle = rowWords(council, councilValue, 'topics', 'title', 'council-topic-title', topicId);
const blockTitle = rowWords(group, groupValue, 'templates', 'title', 'group-block-title', blockId);
const question: Surface = {
  resource: council, initial: councilValue, field: 'council-topic-text', rowId: questionId,
  read: value => existingRowField(value?.topics, questionId, COUNCIL_TOPIC_TEXT),
  write: (value, words) => ({ ...value, topics: replaceCouncilTopicText(value.topics, questionId, words)! }),
};

type Delivery = { command: DataCommand; result: CommandResult; body: string };
let world: DeviceWorld;

beforeEach(() => { world = new DeviceWorld(); });
afterEach(() => { world.dispose(); jest.restoreAllMocks(); jest.mocked(newClientId).mockImplementation(jest.requireActual('@/utils/clientId').newClientId); });

function watchDeliveries(beforeAnswer?: (command: DataCommand) => Promise<void> | undefined) {
  const http = jest.mocked(requestOwnerJson);
  const transport = http.getMockImplementation()!;
  const deliveries: Delivery[] = [];
  http.mockImplementation(async (url, options) => {
    const response = await transport(url, options);
    if (url.endsWith('/commands')) {
      const command = options.payload as DataCommand;
      await beforeAnswer?.(command);
      deliveries.push({ command, result: response.value as CommandResult, body: JSON.stringify(command) });
    }
    return response;
  });
  return deliveries;
}

async function createOffline(device: WorldDevice, surface: Surface) {
  await device.openList(surface.resource.collection);
  device.goOffline();
  const editor = await device.open(surface.resource, true);
  await device.save(surface.resource, () => surface.initial);
  return editor;
}

async function saveWords(device: WorldDevice, editor: ManagedEditor, surface: Surface, words: string) {
  await device.run(async () => {
    const shown = editor.getState().checkpoint;
    await editor.edit(surface.write(shown.draft!, words), shown, {
      field: surface.field, rowId: surface.rowId, time: device.clock.capture(owner) ?? null,
    });
    await editor.save();
  });
}

const savedRequests = (device: WorldDevice) => device.run(() => createIndexedDbCommitStore().list(owner));
const savedIds = async (device: WorldDevice) => (await savedRequests(device)).map(request => request.id);

function stopAfter(device: WorldDevice, id: string) {
  return device.runtime.subscribe(event => {
    if (event.kind === 'result' && event.result.operationId === id) device.goOffline();
  });
}

async function deliverThrough(device: WorldDevice, id: string) {
  const stop = stopAfter(device, id);
  try {
    await device.goOnline();
  } finally {
    stop();
  }
}

function answers(deliveries: Delivery[]) {
  return deliveries.map(({ command, result }) => [command.operationId, result.kind]);
}

async function expectQuiet(device: WorldDevice, surface: Surface, words: string) {
  expect(surface.read((await world.snapshot(surface.resource)).value)).toBe(words);
  expect(await world.questions()).toEqual([]);
  expect(device.engine.getPending()).toEqual([]);
}

const offlineEdits = ['Offline one', 'Offline two', 'Offline three', 'Offline four', 'Offline five'];

it.each([
  ['a. council section title', councilTitle],
  ['b. council topic text', question],
  ['c. group block title', blockTitle],
  ['council section summary', rowWords(council, councilValue, 'topics', 'summary', 'council-topic-summary', topicId)],
  ['group block content', rowWords(group, groupValue, 'templates', 'content', 'group-block-content', blockId)],
  ['group flow title', rowWords(group, groupValue, 'flow', 'instanceTitle', 'group-step-title', stepId)],
  ['group flow notes', rowWords(group, groupValue, 'flow', 'instanceNotes', 'group-step-notes', stepId)],
] as const)('%s continues editing while the create queue drains', async (_name, surface) => {
  const deliveries = watchDeliveries();
  const a = await world.device('A');
  const editor = await createOffline(a, surface);
  for (const words of offlineEdits) await saveWords(a, editor, surface, words);
  const [creation] = await savedIds(a);
  await deliverThrough(a, creation);
  await saveWords(a, editor, surface, continued);
  const remaining = (await savedIds(a)).filter(id => id !== creation);
  await a.goOnline();

  expect(answers(deliveries)).toEqual([creation, ...remaining].map(id => [id, 'acknowledged']));
  expect(deliveries).toHaveLength(offlineEdits.length + 2);
  await expectQuiet(a, surface, continued);
});

it.each(['with A1 in flight', 'with delivery paused at creation ACK'] as const)(
  'd. continues typing after a slow online creation answers %s', async timing => {
    let releaseCreation!: () => void;
    let releaseA1!: () => void;
    let reachedCreation!: (id: string) => void;
    let reachedA1!: () => void;
    const holdCreation = new Promise<void>(resolve => { releaseCreation = resolve; });
    const holdA1 = new Promise<void>(resolve => { releaseA1 = resolve; });
    const creationArrived = new Promise<string>(resolve => { reachedCreation = resolve; });
    const a1Arrived = new Promise<void>(resolve => { reachedA1 = resolve; });
    const keepOnline = timing === 'with A1 in flight';
    let heldA1 = false;
    // Hold only the responses so the real editor can save while delivery is in flight.
    const deliveries = watchDeliveries(command => {
      if (command.kind === 'create') {
        reachedCreation(command.operationId);
        return holdCreation;
      }
      if (keepOnline && !heldA1) {
        heldA1 = true;
        reachedA1();
        return holdA1;
      }
    });
    const a = await world.device('A');
    await a.openList(council.collection);
    const editor = await a.open(council, true);
    await a.run(() => editor.commit(() => councilValue));
    const creation = await creationArrived;
    await saveWords(a, editor, question, first);
    await saveWords(a, editor, question, final);
    let remaining: string[];
    try {
      if (keepOnline) {
        releaseCreation();
        await a1Arrived;
      } else {
        const stop = stopAfter(a, creation);
        try {
          releaseCreation();
          await world.settle();
        } finally {
          stop();
        }
      }
      await saveWords(a, editor, question, continued);
      remaining = (await savedIds(a)).filter(id => id !== creation);
    } finally {
      releaseA1();
    }
    await a.goOnline();

    expect(answers(deliveries)).toEqual([creation, ...remaining].map(id => [id, 'acknowledged']));
    expect(deliveries).toHaveLength(4);
    await expectQuiet(a, question, continued);
  },
);

const emptyCouncil: DocumentData = { ...councilValue, topics: [] };
const emptyGroup: DocumentData = { ...groupValue, templates: [], flow: [] };

it.each([
  ['council section title', councilTitle, emptyCouncil, { topics: councilValue.topics }, 'councilTopicTitleActions', false],
  ['council question text', question, emptyCouncil, { topics: councilValue.topics }, 'councilTopicTextActions', false],
  ['group block title', blockTitle, emptyGroup, { templates: groupValue.templates }, 'groupBlockTitleActions', false],
  ['group block title after reload', blockTitle, emptyGroup, { templates: groupValue.templates }, 'groupBlockTitleActions', true],
] as const)('keeps the queued addition of a new %s when a prepared save drops offline',
  async (_name, surface, initial, addedRows, actionField, reload) => {
    const deliveries = watchDeliveries();
    const a = await world.device('A');
    await a.openList(surface.resource.collection);
    a.goOffline();
    let editor = await a.open(surface.resource, true);
    await a.save(surface.resource, () => initial);
    await a.save(surface.resource, value => ({ ...value, ...addedRows }));
    const [creation, addition] = await savedIds(a);
    expect((await savedRequests(a)).find(request => request.id === addition)).toMatchObject({
      predecessor: creation, state: 'queued', creationRowOpening: {},
    });
    const send = a.transport.send;
    const drop = jest.spyOn(a.transport, 'send').mockImplementation(async command => {
      if (command.operationId !== addition) return send(command);
      a.goOffline();
      throw Object.assign(new Error('Data engine unavailable'), { code: 'unavailable' });
    });
    await a.goOnline();
    expect(drop).toHaveBeenCalledWith(expect.objectContaining({ operationId: addition }));
    drop.mockRestore();

    // The failed delivery pass sweeps the real request store while the addition is prepared.
    const afterSweep = await savedRequests(a);
    expect(afterSweep.find(request => request.id === addition)).toMatchObject({
      state: 'prepared', initialized: true, creationRowOpening: {},
    });
    if (reload) {
      await a.reload();
      editor = await a.open(surface.resource);
      expect((await savedRequests(a)).find(request => request.id === addition)?.state).toBe('prepared');
    }
    await saveWords(a, editor, surface, continued);
    const edit = (await savedIds(a)).at(-1)!;
    await a.goOnline();
    const command = deliveries.find(delivery => delivery.command.operationId === edit)?.command;
    if (reload) {
      expect(command).toMatchObject({ [actionField]: [{ before: opening, after: continued, predecessorOperationId: addition }] });
      await expectReopenDelivery(a, surface, deliveries, command?.kind === 'update' ? command[actionField] : undefined);
      await expectQuiet(a, surface, continued);
      return;
    }

    expect({
      receipt: afterSweep.find(request => request.id === creation)?.state,
      answers: answers(deliveries),
      action: command?.kind === 'update' ? command[actionField] : undefined,
    }).toEqual({
      receipt: 'acknowledged',
      answers: [creation, addition, edit].map(id => [id, 'acknowledged']),
      action: [expect.objectContaining({ predecessorOperationId: addition })],
    });
    await expectQuiet(a, surface, continued);
    expect(await savedIds(a)).not.toContain(creation);
  },
);

it('e. accepts new typing after the offline creation queue is empty', async () => {
  const deliveries = watchDeliveries();
  const a = await world.device('A');
  const editor = await createOffline(a, question);
  await saveWords(a, editor, question, first);
  await saveWords(a, editor, question, final);
  await a.goOnline();
  await expectQuiet(a, question, final);
  await saveWords(a, editor, question, continued);
  await world.settle();

  expect(deliveries.map(({ result }) => result.kind)).toEqual(Array(4).fill('acknowledged'));
  await expectQuiet(a, question, continued);
});

it('f. queues the first edit before creation ACK, then acknowledges the reselection and next edit quietly', async () => {
  const deliveries = watchDeliveries();
  const a = await world.device('A');
  const editor = await createOffline(a, question);
  await saveWords(a, editor, question, first);
  const [creation, edit] = await savedIds(a);
  await deliverThrough(a, creation);
  await saveWords(a, editor, question, first);
  const reselection = (await savedIds(a)).at(-1)!;
  await deliverThrough(a, edit);
  await saveWords(a, editor, question, final);
  const next = (await savedIds(a)).at(-1)!;
  await a.goOnline();

  expect(answers(deliveries)).toEqual([creation, edit, reselection, next].map(id => [id, 'acknowledged']));
  expect(deliveries[2].command).toMatchObject({ councilTopicTextActions: [{ predecessorOperationId: edit }] });
  await expectQuiet(a, question, final);
});

const competitions = [
  { name: 'g1. B before A1', a3: false, bAfter: 0, bOpening: 0, bWords: first, reload: false },
  { name: 'g2. B before A1', a3: true, bAfter: 0, bOpening: 0, bWords: first, reload: false },
  { name: 'g2. B between A1 and A2', a3: true, bAfter: 1, bOpening: 0, bWords: first, reload: false },
  { name: 'g2. B after A2', a3: true, bAfter: 2, bOpening: 2, bWords: first, reload: false },
  { name: 'g2. B repeats Final after A2 from the A1 view', a3: true, bAfter: 2, bOpening: 1, bWords: final, reload: false },
  { name: 'g2. A reloads after queuing A3, B before A1', a3: true, bAfter: 0, bOpening: 0, bWords: first, reload: true },
  { name: 'g2. A reloads after queuing A3, B repeats Final after A2', a3: true, bAfter: 2, bOpening: 1, bWords: final, reload: true },
];
// B always edits last. A knows when it made its edits: nothing is asked and A's words go to history. Without a time A asks.
it.each(competitions.flatMap(example => [true, false].map(clock => ({ ...example, clock }))))(
  '$name, the clock of A is known: $clock, preserves both devices’ words', async ({ a3, bAfter, bOpening, bWords, reload, clock }) => {
  const deliveries = watchDeliveries();
  const a = await world.device('A');
  let aEditor = await createOffline(a, question);
  if (!clock) jest.spyOn(a.clock, 'capture').mockReturnValue(undefined);
  await saveWords(a, aEditor, question, first);
  await world.advance(1_000);
  await saveWords(a, aEditor, question, final);
  const [creation, a1, a2] = await savedIds(a);
  await deliverThrough(a, creation);
  if (a3) await saveWords(a, aEditor, question, continued);
  const queue = (await savedIds(a)).filter(id => id !== creation);

  if (reload) {
    await a.reload();
    aEditor = await a.open(council);
  }
  const b = await world.device('B');
  const aQueue = [a1, a2];
  let bEditor: ManagedEditor | undefined;
  for (let count = 0; count <= bAfter; count++) {
    if (count > 0) await deliverThrough(a, aQueue[count - 1]);
    if (count === bOpening) bEditor = await b.open(council);
  }
  await world.advance(1_000);
  await saveWords(b, bEditor!, question, bWords);
  await world.settle();
  const bEdit = deliveries.at(-1)!.command.operationId;
  await a.goOnline();

  const arrived = [creation, ...queue.slice(0, bAfter), bEdit].map(id => [id, 'acknowledged']);
  const left = queue.slice(bAfter);
  expect(question.read((await world.snapshot(council)).value)).toBe(bWords);
  if (clock) {
    expect(answers(deliveries)).toEqual([...arrived, ...left.map(id => [id, 'acknowledged'])]);
    const lost = [first, final, continued].slice(bAfter, queue.length).filter(words => words !== bWords);
    expect(world.history(council).flatMap(entry => (entry as unknown as { fields: { value: string }[] }).fields.map(({ value }) => value))).toEqual(lost);
    await expectQuiet(a, question, bWords);
    expect(question.read(a.shown(council).draft)).toBe(bWords);
    expect(b.engine.getPending()).toEqual([]);
    return;
  }
  // Equal words without a time are taken as they are; the next different words of A are the ones to ask about.
  const asked = left.findIndex((_id, index) => [first, final, continued][bAfter + index] !== bWords);
  expect(answers(deliveries)).toEqual([...arrived, ...left.slice(0, asked + 1).map((id, index) => [id, index === asked ? 'conflict' : 'acknowledged'])]);
  expect(question.read(aEditor.getState().checkpoint.draft)).toBe(a3 ? continued : final);
  expect(await world.questions()).toEqual(expect.arrayContaining([{
    device: 'A', document: 'councils/council', kind: 'conflict',
    fields: ['topics.id:topic.questions.id:question.question'],
  }]));

  // The queue is expected to wait for this choice. Taking B’s version explicitly releases it.
  await a.run(() => aEditor.acceptRemote(undefined, aEditor.getState().checkpoint));
  await world.settle();
  await expectQuiet(a, question, bWords);
  expect(b.engine.getPending()).toEqual([]);
});

it.each((['before A1', 'between A1 and A2'] as const).flatMap(timing => [true, false].map(clock => ({ timing, clock }))))(
  'B saves equal words $timing, the clock of A is known: $clock', async ({ timing, clock }) => {
    const deliveries = watchDeliveries();
    const a = await world.device('A');
    const aEditor = await createOffline(a, question);
    if (!clock) jest.spyOn(a.clock, 'capture').mockReturnValue(undefined);
    await saveWords(a, aEditor, question, first);
    const [creation, a1] = await savedIds(a);
    await deliverThrough(a, creation);
    await saveWords(a, aEditor, question, continued);
    const a2 = (await savedIds(a)).at(-1)!;
    const b = await world.device('B');
    const bEditor = await b.open(council);
    if (timing === 'between A1 and A2') await deliverThrough(a, a1);
    await world.advance(1_000);
    await saveWords(b, bEditor, question, first);
    await world.settle();
    const bEdit = deliveries.at(-1)!.command.operationId;
    await a.goOnline();

    // B chose these words last. With known times A2 goes to history; without them A2 is asked about.
    const order = timing === 'before A1' ? [creation, bEdit, a1] : [creation, a1, bEdit];
    expect(answers(deliveries)).toEqual([...order.map(id => [id, 'acknowledged']), [a2, clock ? 'acknowledged' : 'conflict']]);
    expect(deliveries.find(({ command }) => command.operationId === a1)?.command).toMatchObject({
      councilTopicTextActions: [{ rowId: questionId, observedRevision: 1, time: clock ? { earliestMs: expect.any(Number) } : null }],
    });
    expect(deliveries.at(-1)?.command).toMatchObject({
      councilTopicTextActions: [{ rowId: questionId, observedRevision: 1, predecessorOperationId: a1 }],
    });
    expect(question.read((await world.snapshot(council)).value)).toBe(first);
    if (clock) {
      expect(world.history(council)).toMatchObject([{ fields: [{ value: continued }] }]);
      await expectQuiet(a, question, first);
      return;
    }
    expect(question.read(aEditor.getState().checkpoint.draft)).toBe(continued);
    expect(await world.questions()).toEqual([{
      device: 'A', document: 'councils/council', kind: 'conflict',
      fields: ['topics.id:topic.questions.id:question.question'],
    }]);
    await a.run(() => aEditor.acceptRemote(undefined, aEditor.getState().checkpoint));
    await world.settle();
    await expectQuiet(a, question, first);
  },
);

async function expectReopenDelivery(a: WorldDevice, surface: Surface, deliveries: Delivery[], actions: unknown) {
  expect({
    actions,
    answers: answers(deliveries),
    sha256: deliveries.map(({ body }) => createHash('sha256').update(body).digest('hex')),
    server: surface.read((await world.snapshot(surface.resource)).value),
    local: surface.read(a.shown(surface.resource).draft),
    questions: await world.questions(),
    queue: (await savedRequests(a)).filter(request => request.state !== 'acknowledged').map(request => request.state),
    pending: a.engine.getPending().map(entry => entry.state),
  }).toMatchSnapshot();
}

it.each(['before creation ACK', 'after A1 ACK', 'after retiring the editor'] as const)(
  'continues the durable queue when opening a fresh editor %s', async when => {
  let ids = 0;
  jest.mocked(newClientId).mockImplementation(() => 'reload-client-' + ++ids);
  const deliveries = watchDeliveries();
  const a = await world.device('A');
  let editor = await createOffline(a, question);
  await saveWords(a, editor, question, first);
  await saveWords(a, editor, question, final);
  const [creation, a1, a2] = await savedIds(a);
  if (when !== 'before creation ACK') {
    await deliverThrough(a, creation);
    await deliverThrough(a, a1);
  }
  if (when === 'after retiring the editor') await a.leave(council, false);
  else await a.reload();
  editor = await a.open(council);
  if (when === 'before creation ACK') await deliverThrough(a, creation);
  let reopenedIds = 0;
  await jest.mocked(newClientId).withImplementation(() => `reopened-client-${++reopenedIds}`,
    () => saveWords(a, editor, question, continued));
  const latest = (await savedRequests(a)).at(-1)!;
  expect(latest).toMatchObject({ councilTopicTextActions: [{ before: final, after: continued, predecessorOperationId: a2 }] });
  await a.goOnline();

  expect(deliveries.map(({ command }) => command.operationId)).toEqual([creation, a1, a2, latest.id]);
  const command = deliveries.at(-1)?.command;
  expect(command).toMatchObject({ councilTopicTextActions: [{ predecessorOperationId: a2 }] });
  await expectReopenDelivery(a, question, deliveries, command?.kind === 'update' ? command.councilTopicTextActions : undefined);
  await expectQuiet(a, question, continued);
});

it('keeps a recovered private draft separate from words in its pending chain', async () => {
  const deliveries = watchDeliveries();
  const a = await world.device('A');
  const original = await createOffline(a, councilTitle);
  await saveWords(a, original, councilTitle, first);
  const [creation, a1] = await savedIds(a);
  const recoveredWords = 'Private recovery words';
  await a.run(() => {
    const shown = original.getState().checkpoint;
    return original.edit(councilTitle.write(shown.draft!, recoveredWords), shown);
  });
  await a.leave(council, false);
  const [source] = await a.run(() => a.engine.listRecoverable(council));
  expect(source.record.checkpoint).toMatchObject({ pending: { [creation]: {}, [a1]: {} } });
  const fork = await a.run(() => a.engine.recoverEditor(council, editorIdentity(a.name, council, 'council', 'fork'), source.id));
  expect(councilTitle.read(fork.getState().checkpoint.draft)).toBe(recoveredWords);

  await a.run(() => {
    const shown = fork.getState().checkpoint;
    return fork.edit(councilTitle.write(shown.draft!, continued), shown);
  });
  await deliverThrough(a, creation);
  await a.run(() => fork.save());
  await a.goOnline();
  const command = deliveries.at(-1)?.command;
  expect(command?.kind === 'update' && command.councilTopicTitleActions).toBeUndefined();
  await expectQuiet(a, councilTitle, continued);
});

type CreationChain = [CommitRequest, CommitRequest, CommitRequest];
const failedStates = ['refused', 'conflict', 'cancelled'] as const;

describe('generation bridge admission', () => {
  let chain: CreationChain;

  beforeEach(async () => {
    const a = await world.device('A');
    const editor = await createOffline(a, question);
    await saveWords(a, editor, question, first);
    await saveWords(a, editor, question, final);
    const [creation] = await savedIds(a);
    await deliverThrough(a, creation);
    const [root, a1, a2] = await savedRequests(a);
    chain = [root, a1, a2];
  });

  async function namePredecessor(records: CreationChain, editorId = records[2].editorId, openingRequests: readonly string[] = [], before = final) {
    return knownRowDetailPredecessor(records[2], new Map(records.map(request => [request.id, request])),
      await world.snapshot(council), COUNCIL_TOPIC_TEXT_POLICY, request => {
        const action = request.creationRowOpening?.councilTopicTextActions?.[0];
        return typeof action?.after === 'string' ? { ...action, after: action.after } : undefined;
      },
      'text', questionId, questionId, before, undefined, undefined,
      request => request.editorId === editorId || openingRequests.includes(request.id));
  }

  it('names the edit in an intact chain', async () => {
    expect(await namePredecessor(chain)).toBe(chain[2].id);
  });

  it('stops at a creation with no predecessor', async () => {
    const [root] = chain;
    const requests = new Map([[root.id, root]]);
    const lookup = jest.spyOn(requests, 'get');
    expect(knownRowDetailPredecessor(root, requests, await world.snapshot(council), COUNCIL_TOPIC_TEXT_POLICY,
      () => undefined, 'text', questionId, questionId, opening, undefined, undefined, request => request.editorId === root.editorId)).toBeUndefined();
    expect(lookup).not.toHaveBeenCalled();
  });

  // These deliberately invalid persisted links are rejected before a new command can carry them.
  // Start with the real capture and ACK, then vary just the admission evidence.
  it.each(failedStates)('rejects a %s creation', async state => {
    const [root, a1, a2] = chain;
    const result: CommandResult | null = state === 'refused' ? { kind: state, operationId: root.id, code: 'already-exists' }
      : state === 'conflict' ? { kind: state, operationId: root.id, snapshot: await world.snapshot(council), conflicts: [] } : null;
    expect(await namePredecessor([{ ...root, state, result }, a1, a2])).toBeUndefined();
  });

  it.each(failedStates)('rejects a chain through a %s intermediate request', async state => {
    const [root, a1, a2] = chain;
    expect(await namePredecessor([root, { ...a1, state }, a2])).toBeUndefined();
  });

  it.each([
    ['an atomic request', (row: CommitRequest) => ({ ...row, atomic: { id: row.id, participants: [row.id, 'peer'] } })],
    ['a request belonging to the other account', (row: CommitRequest) => ({ ...row, owner: 'other-owner' })],
    ['a request for another document', (row: CommitRequest) => ({
      ...row, baseline: { ...row.baseline, resource: { ...council, id: 'another' } },
    })],
    ['a missing link', (row: CommitRequest) => ({ ...row, predecessor: 'missing' })],
    ['a cycle', (row: CommitRequest) => ({ ...row, predecessor: row.id })],
  ] as const)('rejects a chain through %s', async (_name, change) => {
    const [root, a1, a2] = chain;
    expect(await namePredecessor([root, change(a1), a2])).toBeUndefined();
  });

  it.each([0, 1, 2] as const)('rejects a different editor on link %i', async index => {
    const records: CreationChain = [...chain];
    records[index] = { ...records[index], editorId: editorIdentity('A', council, 'action', 'another-opening') };
    expect(await namePredecessor(records, chain[2].editorId)).toBeUndefined();
  });

  it('does not bridge past a live-adopted link when the current editor submits a successor', async () => {
    const [root, a1, a2] = chain;
    const records: CreationChain = [root, { ...a1, editorId: 'adopted' }, a2];
    expect(await namePredecessor(records, a2.editorId, [root.id])).toBeUndefined();
    expect(await namePredecessor(records, a2.editorId, [root.id, a1.id])).toBe(a2.id);
  });

  it('requires exact before words even when every link belongs to the opening', async () => {
    const openingRequests = chain.map(request => request.id);
    expect(await namePredecessor(chain, 'reopened', openingRequests, first)).toBeUndefined();
    expect(await namePredecessor(chain, 'reopened', openingRequests, final)).toBe(chain[2].id);
  });

  it('does not inherit evidence from another editor identity without the opening requests', async () => {
    const newOpening = editorIdentity('A', council, 'default', 'reopened');
    expect(await namePredecessor(chain, newOpening)).toBeUndefined();
    const [root, a1, a2] = chain;
    expect(await namePredecessor([root, a1, { ...a2, editorId: newOpening }], newOpening)).toBeUndefined();
    expect(await namePredecessor(chain, manualScopeIdentity(a2.editorId, 'council'))).toBeUndefined();
    expect(await namePredecessor(chain, recoveryEditorIdentity(a2.editorId, 'fork'))).toBeUndefined();
  });

  it('rejects a chain stored under another account even when all its links agree', async () => {
    const [root, a1, a2] = chain.map(request => ({ ...request, owner: 'other-owner' }));
    expect(await namePredecessor([root, a1, a2])).toBeUndefined();
  });

  it('rejects a create receipt for a different generation', async () => {
    const [root, a1, a2] = chain;
    if (root.result?.kind !== 'acknowledged') throw new Error('Expected a create receipt');
    const snapshot = await world.snapshot(council);
    const result = { ...root.result, snapshot: { ...snapshot, metadata: { ...snapshot.metadata!, generation: 'different' } } };
    expect(await namePredecessor([{ ...root, result }, a1, a2])).toBeUndefined();
  });

  it('does not attach an old chain to a re-created document at the same address', async () => {
    const b = await world.device('B');
    await b.open(council);
    await b.remove(council);
    expect((await world.snapshot(council)).value).toBeNull();
    // The regular delete keeps a tombstone. Exercise same-id reuse after its physical removal.
    world.server.documents.delete('councils/council');
    await world.seed(council, question.write(councilValue, final));
    expect(await namePredecessor(chain)).toBeUndefined();
  });
});

it.each([
  { name: 'no competing row save, current body', competing: false, oldWire: false,
    digest: '722d5b5c82604e5b63b42fa6e5ef594809a49b6bcc741f31ce306311d60fdd44' },
  { name: 'no competing row save, previous body', competing: false, oldWire: true,
    digest: 'a60ebaf32c4c9f1a0d67d649ebcccb15d39f3ffce6eb9a9980bd78aee3a420c7' },
  { name: 'competing row save, current body', competing: true, oldWire: false,
    digest: '219af1033d44b59e45eeec456eab86127f059c6574fd2edfd1becf0e5b8690ff' },
  { name: 'competing row save, previous body', competing: true, oldWire: true,
    digest: 'c2c69a26fd577a3e70fe6a4b2b6f7974bfd9e7281ba9b7c93cff08ccc1ed0710' },
])('pins the row update after an acknowledged online creation ($name)', async ({ competing, oldWire, digest }) => {
  let id = 0;
  jest.mocked(newClientId).mockImplementation(() => 'stable-client-' + ++id);
  const deliveries = watchDeliveries();
  const a = await world.device('A');
  await a.openList(council.collection);
  const editor = await a.open(council, true);
  // Keep the real online receipt through the engine's ordinary capture reference.
  const receipt = await a.run(() => editor.commitWithReceipt(() => councilValue, { captureScope: 'draft-capture:v1:online-council' }));
  await receipt.persistence;
  await world.settle();
  const creation = receipt.requestId;
  expect(await savedRequests(a)).toMatchObject([{ id: creation, state: 'acknowledged' }]);
  expect(editor.getState().checkpoint.confirmed.metadata).toMatchObject({ generation: creation, revision: 1 });

  a.goOffline();
  await a.save(council, value => ({ ...value, title: 'Renamed council' }));
  const [metadataSave] = (await savedRequests(a)).filter(request => request.id !== creation);
  expect(metadataSave).toMatchObject({ predecessor: creation, baseline: { metadata: { revision: 1 } } });
  const send = a.transport.send;
  const sent = jest.spyOn(a.transport, 'send').mockImplementation(command => {
    if (!oldWire || command.kind !== 'update' || !command.councilTopicTextActions?.length) return send(command);
    // Replay the previous body against the same server behavior by omitting the optional field.
    const previous = { ...command.councilTopicTextActions[0] };
    delete previous.predecessorOperationId;
    return send({ ...command, councilTopicTextActions: [previous] });
  });
  const remoteWords = 'Other device';
  if (competing) {
    const b = await world.device('B');
    const bEditor = await b.open(council);
    await saveWords(b, bEditor, question, remoteWords);
    await world.settle();
    expect(deliveries.at(-1)?.result.kind).toBe('acknowledged');
  }
  await saveWords(a, editor, question, first);
  const edit = (await savedIds(a)).at(-1)!;
  await a.goOnline();

  expect(sent).toHaveBeenCalledWith(expect.objectContaining({ operationId: edit,
    councilTopicTextActions: [{ rowId: questionId, rowCreatedAt: questionId,
      observedRevision: 1, time: expect.any(Object), predecessorOperationId: creation }],
  }));
  const delivery = deliveries.find(({ command }) => command.operationId === edit)!;
  expect(deliveries.find(({ command }) => command.operationId === metadataSave.id)?.result.kind).toBe('acknowledged');
  expect(delivery.result.kind).toBe(competing ? 'conflict' : 'acknowledged');
  const snapshot = await world.snapshot(council);
  expect(snapshot.value?.title).toBe('Renamed council');
  expect(question.read(snapshot.value)).toBe(competing ? remoteWords : first);
  if (competing) {
    expect(question.read(editor.getState().checkpoint.draft)).toBe(first);
    expect(await world.questions()).toEqual([{
      device: 'A', document: 'councils/council', kind: 'conflict',
      fields: ['topics.id:topic.questions.id:question.question'],
    }]);
  } else await expectQuiet(a, question, first);
  expect(createHash('sha256').update(delivery.body).digest('hex')).toBe(digest);
});

it('keeps the exact serialized command bodies for an already-confirmed council', async () => {
  let id = 0;
  jest.mocked(newClientId).mockImplementation(() => 'stable-client-' + ++id);
  const original = { ...councilValue, topics: councilValue.topics.map(({ summary: _summary, ...topic }) => topic) };
  await world.seed(council, original);
  const deliveries = watchDeliveries();
  const a = await world.device('A');
  const editor = await a.open(council);
  await saveWords(a, editor, councilTitle, 'Renamed section');
  await world.settle();
  await world.advance(1_000);
  await saveWords(a, editor, question, first);
  await world.settle();
  await world.advance(1_000);
  a.goOffline();
  await saveWords(a, editor, question, first);
  await world.advance(1_000);
  await saveWords(a, editor, question, final);
  await a.goOnline();

  expect(deliveries.map(({ result }) => result.kind)).toEqual(Array(4).fill('acknowledged'));
  const bodies = Buffer.from(deliveries.map(({ body }) => body).join('\n'), 'utf8');
  expect([bodies.length, createHash('sha256').update(bodies).digest('hex')]).toMatchInlineSnapshot(`
[
  3036,
  "b7b20d9fde0e7a82e65fd42561f59c40a6439baec64887b757ddebfdc0b2f1bf",
]
`);
  await expectQuiet(a, question, final);
});
