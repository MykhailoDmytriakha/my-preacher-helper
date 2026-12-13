/** @jest-environment node */
import { DeviceWorld, type WorldDevice } from '@test-utils/deviceWorld';

import { createIndexedDbCommitStore } from '@/data-engine/commits.client';
import { COUNCIL_TOPIC_TEXT, councilTopicTextId, replaceCouncilTopicText } from '@/data-engine/councilTopicTextAction';
import { diffFields } from '@/data-engine/protocol';
import { existingRowField } from '@/data-engine/rowFieldAction';
import { processCommand } from '@/data-engine/server';
import { requestOwnerJson } from '@/services/ownerHttpTransport.client';

import type { ActionTime } from '../../actionClock';
import type { ManagedEditor } from '../../engine';
import type { CommandResult, DataCommand, DocumentData, ResourceRef } from '../../types';

const owner = 'owner';
const day = '2026-11-12T12:00:00.000Z';
const opening = 'Opening words';
const first = 'A first offline words';
const final = 'A final offline words';
const different = 'B later words';
const aWords = 'A words';
const cWords = 'C words';
const common = { userId: owner, createdAt: day, updatedAt: day };
const questionId = councilTopicTextId('topic', 'question', 'question');
const blockId = 'block';
const block = { id: blockId, title: opening, type: 'topic', content: '', status: 'draft', createdAt: day, updatedAt: day };

type Surface = {
  resource: ResourceRef;
  initial: DocumentData;
  field: 'council-topic-text' | 'group-block-title';
  rowId: string;
  actionKey: 'councilTopicTextActions' | 'groupBlockTitleActions';
  proofKey: 'councilTopicTextProofs' | 'groupBlockTitleProofs';
  proofField: 'text' | 'title';
  conflictPath: string[];
  read: (value: DocumentData | null) => unknown;
  write: (value: DocumentData, words: string) => DocumentData;
};

const councilText: Surface = {
  resource: { collection: 'councils', id: 'offline-council' },
  initial: { ...common, title: 'Council', status: 'preparing', date: day,
    topics: [{ id: 'topic', title: 'Discussion', questions: [{ id: 'question', question: opening }], options: [] }] },
  field: 'council-topic-text', rowId: questionId, actionKey: 'councilTopicTextActions',
  proofKey: 'councilTopicTextProofs', proofField: 'text', conflictPath: ['topics', 'id:topic', 'questions', 'id:question', 'question'],
  read: value => existingRowField(value?.topics, questionId, COUNCIL_TOPIC_TEXT),
  write: (value, words) => ({ ...value, topics: replaceCouncilTopicText(value.topics, questionId, words)! }),
};

const groupBlockTitle: Surface = {
  resource: { collection: 'groups', id: 'offline-group' },
  initial: { ...common, title: 'Group', status: 'draft', templates: [block], flow: [] },
  field: 'group-block-title', rowId: blockId, actionKey: 'groupBlockTitleActions',
  proofKey: 'groupBlockTitleProofs', proofField: 'title', conflictPath: ['templates', 'id:block', 'title'],
  read: value => (value?.templates as DocumentData[] | undefined)?.find(row => row.id === blockId)?.title,
  write: (value, words) => ({ ...value, templates: (value.templates as DocumentData[]).map(row =>
    row.id === blockId ? { ...row, title: words } : row) }),
};

type Update = Extract<DataCommand, { kind: 'update' }>;
type Proof = { operationId: string; revision: number; time: ActionTime | null };
type Delivery = { command: DataCommand; result: CommandResult; proof?: Proof };

let world: DeviceWorld;
beforeEach(() => { world = new DeviceWorld(); });
afterEach(() => world.dispose());

function storedProof({ resource, proofKey, proofField }: Surface) {
  const metadata = world.server.documents.get(`${resource.collection}/${resource.id}`)?._dataEngine as
    Record<string, Record<string, { proofs: Proof[] }>> | undefined;
  // Each fixture has just one row using this proof field.
  return metadata?.[proofKey]?.[proofField]?.proofs[0];
}

function watchDeliveries(surface: Surface) {
  const { resource } = surface;
  const document = `${resource.collection}/${resource.id}`;
  const http = jest.mocked(requestOwnerJson);
  const transport = http.getMockImplementation()!;
  const deliveries: Delivery[] = [];
  http.mockImplementation(async (url, options) => {
    const response = await transport(url, options);
    if (url.endsWith('/commands')) {
      const command = options.payload as DataCommand;
      if (`${command.resource.collection}/${command.resource.id}` === document) {
        deliveries.push({ command, result: response.value as CommandResult, proof: storedProof(surface) });
      }
    }
    return response;
  });
  return deliveries;
}

async function createOffline(device: WorldDevice, surface: Surface, calibrated: boolean) {
  if (calibrated) await device.openList(surface.resource.collection);
  device.goOffline();
  await device.open(surface.resource, true);
  await device.save(surface.resource, () => surface.initial);
  await device.leave(surface.resource, false);
  return device.open(surface.resource);
}

async function saveWords(device: WorldDevice, editor: ManagedEditor, surface: Surface, words: string) {
  const shown = editor.getState().checkpoint;
  const time = device.clock.capture(owner) ?? null;
  await device.run(() => editor.edit(surface.write(shown.draft!, words), shown,
    { field: surface.field, rowId: surface.rowId, time }));
  await device.save(surface.resource);
  return time;
}

const queue = (device: WorldDevice) => device.run(() => createIndexedDbCommitStore().list(owner));

async function pauseAfter(device: WorldDevice, operationId: string) {
  const stop = device.runtime.subscribe(event => {
    if (event.kind === 'result' && event.result.operationId === operationId) device.goOffline();
  });
  try {
    await device.goOnline();
  } finally {
    stop();
  }
  expect(device.online).toBe(false);
}

function stamp(surface: Surface, delivery: Delivery) {
  expect(delivery.command.kind).toBe('update');
  return (delivery.command as Update)[surface.actionKey]?.[0];
}

function proofIdentity(proof: Proof) {
  const { operationId, revision, time } = proof;
  return { operationId, revision, time };
}

async function councilEdits(initial = councilText.initial) {
  const { resource, write } = councilText;
  await world.seed(resource, initial);
  const { metadata } = await world.snapshot(resource);
  const update = (operationId: string, changes: Update['changes'], dependsOn: string[] = []): Update => ({
    protocol: 1, kind: 'update', owner, resource, operationId, generation: metadata!.generation, dependsOn, changes,
  });
  const edit = (operationId: string, before: string, after: string, time: ActionTime | null,
    observedRevision = 1, predecessorOperationId?: string): Update => {
    const opened = write(initial, before);
    const topics = { exists: true, value: opened.topics! };
    return {
      ...update(operationId, before === after ? [{ path: ['topics'], before: topics, after: topics }]
        : diffFields(opened, write(initial, after)), predecessorOperationId ? [predecessorOperationId] : []),
      councilTopicTextActions: [{ rowId: questionId, rowCreatedAt: questionId, observedRevision, time,
        ...(predecessorOperationId && { predecessorOperationId }) }],
    };
  };
  const at = world.now - 2_000;
  const interval = (start: number, end: number): ActionTime => ({ earliestMs: at + start, latestMs: at + end });
  return { edit, update, interval, creation: metadata!.operationId! };
}

const evictionRoutes = ['row proof limit', 'document proof budget'] as const;
type EvictionRoute = typeof evictionRoutes[number];

async function evictCouncilTextProof(route: EvictionRoute, update: Awaited<ReturnType<typeof councilEdits>>['update']) {
  const { resource } = councilText;
  const saved = (await world.snapshot(resource)).value!;
  if (route === 'row proof limit') {
    const [topic] = saved.topics as DocumentData[];
    // A single save adds 33 fresh text proofs ahead of the original question.
    const options = Array.from({ length: 33 }, (_, index) => ({ id: `option-${index}`, text: `Option ${index}` }));
    const filled = { ...saved, topics: [{ ...topic, options }] };
    expect(await processCommand(owner, update('add-options', diffFields(saved, filled)))).toMatchObject({ kind: 'acknowledged' });
  } else {
    // Cross the metadata budget, then shrink the document so a new proof can be retained.
    const filled = { ...saved, title: 'x'.repeat(962 * 1024) };
    expect(await processCommand(owner, update('grow-council', diffFields(saved, filled)))).toMatchObject({ kind: 'acknowledged' });
    expect(await processCommand(owner, update('shrink-council', diffFields(filled, saved)))).toMatchObject({ kind: 'acknowledged' });
  }
  return (await world.snapshot(resource)).metadata!.revision;
}

async function expectAskedAfter(commands: Update[], last: Update, savedWords: string) {
  for (const command of commands) expect((await processCommand(owner, command)).kind).toBe('acknowledged');
  const result = await processCommand(owner, last);
  const snapshot = await world.snapshot(councilText.resource);
  const history = world.history(councilText.resource).length;
  expect({ result: result.kind, words: councilText.read(snapshot.value), history }).toEqual({ result: 'conflict', words: savedWords, history: 0 });
  expect(result).toMatchObject({ conflicts: [expect.objectContaining({ path: councilText.conflictPath })] });
}

it.each(evictionRoutes)('F1 asks after an unseen return to First and eviction by the %s', async route => {
  const { edit, update, interval } = await councilEdits(councilText.write(councilText.initial, 'First'));
  const { resource } = councilText;
  const middle = await processCommand(owner, edit('B1', 'First', 'Middle', interval(100, 120)));
  expect(middle).toMatchObject({ kind: 'acknowledged', snapshot: { metadata: { revision: 2 } } });
  expect(councilText.read((await world.snapshot(resource)).value)).toBe('Middle');
  const restored = await processCommand(owner, edit('B2', 'Middle', 'First', interval(150, 170), 2));
  expect(restored).toMatchObject({ kind: 'acknowledged', snapshot: { metadata: { revision: 3 } } });
  await evictCouncilTextProof(route, update);

  const repeat = await processCommand(owner, edit('A1', 'First', 'First', null));
  expect(repeat).toMatchObject({ kind: 'acknowledged' });
  expect(councilText.read((await world.snapshot(resource)).value)).toBe('First');
  await expectAskedAfter([], edit('A2', 'First', 'Final', null, 1, 'A1'), 'First');
});

describe.each(evictionRoutes)('after eviction by the %s', route => {
  // A row that lost its place in the list is still remembered by its last write; a proof dropped whole for the budget is not.
  it.each(['untimed', 'clocked'] as const)('a single device edits a row nobody has touched since its opening (%s)', async clock => {
    const { edit, update, interval } = await councilEdits();
    await evictCouncilTextProof(route, update);
    const reselect = edit('reselect', opening, opening, clock === 'clocked' ? interval(100, 120) : null);
    const queued = edit('queued-edit', opening, final, clock === 'clocked' ? interval(200, 220) : null, 1, 'reselect');
    if (route === 'document proof budget') {
      await expectAskedAfter([], edit('edit-alone', opening, final, clock === 'clocked' ? interval(200, 220) : null), opening);
      await expectAskedAfter([reselect], queued, opening);
      return;
    }
    for (const command of [reselect, queued]) expect(await processCommand(owner, command)).toMatchObject({ kind: 'acknowledged' });
    expect(councilText.read((await world.snapshot(councilText.resource)).value)).toBe(final);
    expect(world.history(councilText.resource)).toEqual([]);
  });

  it('acknowledges a reselection and queued edit from the current revision quietly', async () => {
    const { edit, update } = await councilEdits();
    const observedRevision = await evictCouncilTextProof(route, update);
    const reselected = await processCommand(owner, edit('reselect-current', opening, opening, null, observedRevision));
    expect(reselected).toMatchObject({ kind: 'acknowledged' });
    const continuation = await processCommand(owner, edit('edit-current', opening, final, null, observedRevision, 'reselect-current'));
    expect(continuation).toMatchObject({ kind: 'acknowledged' });
    expect(councilText.read((await world.snapshot(councilText.resource)).value)).toBe(final);
    expect(world.history(councilText.resource)).toEqual([]);
  });

  it('takes a later clocked edit from an older opening only while the time of the other edit is known', async () => {
    const { edit, update, interval } = await councilEdits();
    const otherEdit = await processCommand(owner, edit('other-edit', opening, first, interval(100, 120)));
    expect(otherEdit).toMatchObject({ kind: 'acknowledged' });
    await evictCouncilTextProof(route, update);
    const later = edit('edit-from-old-opening', opening, final, interval(200, 220));
    if (route === 'document proof budget') {
      await expectAskedAfter([], later, first);
      return;
    }
    // A row that lost its place in the list keeps the time of its last write, and the later clock wins as in the control below.
    expect(await processCommand(owner, later)).toMatchObject({ kind: 'acknowledged' });
    expect(councilText.read((await world.snapshot(councilText.resource)).value)).toBe(final);
    expect(world.history(councilText.resource)).toMatchObject([{ fields: [expect.objectContaining({ value: first })] }]);
  });
});

it('gives up the time of an evicted save before its name when the document is very large', async () => {
  const { edit, update, interval } = await councilEdits();
  expect((await processCommand(owner, edit('B', opening, first, interval(100, 120)))).kind).toBe('acknowledged');
  const { resource, proofKey, proofField } = councilText;
  const grown = diffFields({ title: 'Council' }, { title: 'x'.repeat(720 * 1024) });
  const result = await processCommand(owner, update('grow-council', grown));
  expect(result.kind).toBe('acknowledged');
  await evictCouncilTextProof('row proof limit', update);
  const metadata = world.server.documents.get(`${resource.collection}/${resource.id}`)!._dataEngine as
    Record<string, Record<string, { evictions: { rows: object[] } }>>;
  expect(metadata[proofKey][proofField].evictions.rows).toContainEqual({ rowId: expect.any(String), revision: 2, operationId: 'B' });
  await expectAskedAfter([], edit('late', opening, final, interval(200, 220)), first);
});

describe.each(['first', 'second'] as const)('two equal saves in an unknown order, with the %s of them evicted', evicted => {
  async function equalSaves() {
    const edits = await councilEdits();
    const { edit, update, interval } = edits;
    const evict = () => evictCouncilTextProof('row proof limit', update);
    expect((await processCommand(owner, edit('B', opening, first, interval(100, 120)))).kind).toBe('acknowledged');
    if (evicted === 'first') await evict();
    expect((await processCommand(owner, edit('A', opening, first, interval(110, 250)))).kind).toBe('acknowledged');
    if (evicted === 'second') await evict();
    return edits;
  }

  it.each([
    ['later than both', 300, final, first], ['earlier than both', 50, first, final],
  ] as const)('orders an edit %s without a question', async (_label, at, words, displaced) => {
    const { edit, interval } = await equalSaves();
    expect((await processCommand(owner, edit('C', opening, final, interval(at, at + 20)))).kind).toBe('acknowledged');
    expect(councilText.read((await world.snapshot(councilText.resource)).value)).toBe(words);
    expect(world.history(councilText.resource)).toMatchObject([{ fields: [expect.objectContaining({ value: displaced })] }]);
  });

  it('asks about an edit inside their interval and about an untimed continuation of either', async () => {
    const { edit, interval } = await equalSaves();
    await expectAskedAfter([], edit('C', opening, final, interval(180, 200)), first);
    for (const own of ['A', 'B']) await expectAskedAfter([], edit(`after-${own}`, first, final, null, 1, own), first);
  });
});

it('lets the same later clocked edit win while the proof of the other edit is retained', async () => {
  const { edit, interval } = await councilEdits();
  const otherEdit = await processCommand(owner, edit('other-edit', opening, first, interval(100, 120)));
  expect(otherEdit).toMatchObject({ kind: 'acknowledged' });
  const later = await processCommand(owner, edit('edit-from-old-opening', opening, final, interval(200, 220)));
  expect(later).toMatchObject({ kind: 'acknowledged' });
  expect(councilText.read((await world.snapshot(councilText.resource)).value)).toBe(final);
  expect(world.history(councilText.resource)).toHaveLength(1);
});

async function twoDeviceEdits(clock: 'offline' | 'overlap' | 'unclocked') {
  const { edit, interval, creation } = await councilEdits();
  return {
    A1: edit('A1', opening, first, clock === 'offline' ? null : interval(100, 120), 1, clock === 'offline' ? creation : undefined),
    A2: edit('A2', first, final, clock === 'offline' ? null : interval(200, 220), 1, 'A1'),
    B: edit('B', opening, first, { offline: interval(1_100, 1_120), overlap: interval(110, 250), unclocked: null }[clock]),
  };
}

async function threeDeviceEdits(shape: 'F2' | 'F3' | 'F3 untimed reader', clock: 'unclocked' | 'overlapping') {
  const { edit, interval } = await councilEdits();
  const repeat = clock === 'unclocked' ? null : interval(110, 250);
  const b = edit('B', opening, first, interval(100, 120));
  return shape === 'F2' ? {
    A: edit('A', opening, aWords, interval(200, 220)), B: b, C: edit('C', opening, first, repeat),
  } : {
    A: edit('A', opening, first, repeat), B: b, C: edit('C', first, cWords, shape === 'F3' ? interval(200, 220) : null, 2),
  };
}

it.each([
  ['F1 offline creation', 'offline'],
  ['F1 synced document with overlapping clocks', 'overlap'],
  ['F1 synced document with unclocked B', 'unclocked'],
] as const)('%s asks A2 after B delivers equal words between A1 and A2', async (_label, clock) => {
  const { A1, A2, B } = await twoDeviceEdits(clock);
  await expectAskedAfter([A1, B], A2, first);
});

it.each(['unclocked', 'overlapping'] as const)('F2 asks a third device after an %s repeat', async clock => {
  const { A, B, C } = await threeDeviceEdits('F2', clock);
  await expectAskedAfter([B, C], A, first);
});

it.each(['unclocked', 'overlapping'] as const)('F3 asks the revision-2 reader after an %s repeat', async clock => {
  const { A, B, C } = await threeDeviceEdits('F3', clock);
  await expectAskedAfter([B, A], C, first);
});

describe.each(['offline', 'overlap', 'unclocked'] as const)('two-device delivery orders (%s)', clock => {
  it.each([
    [['A1', 'A2', 'B'], 'B', final],
    [['A1', 'B', 'A2'], 'A2', first],
    [['A2', 'A1', 'B'], 'B', final],
    [['A2', 'B', 'A1'], 'A2', first],
    [['B', 'A1', 'A2'], 'A2', first],
    [['B', 'A2', 'A1'], 'A2', first],
  ] as const)('%j asks %s and keeps %s', async (order, asked, words) => {
    const commands = await twoDeviceEdits(clock);
    const results: CommandResult[] = [];
    for (const id of order) {
      results.push(await processCommand(owner, commands[id]));
      if (id === 'A1' && results.some(result => result.kind === 'blocked')) {
        results.push(await processCommand(owner, commands.A2));
      }
    }
    expect(results.filter(result => result.kind === 'blocked')).toEqual(order.indexOf('A2') < order.indexOf('A1')
      ? [{ kind: 'blocked', operationId: 'A2', dependencies: ['A1'] }] : []);
    expect(results.filter(result => result.kind === 'conflict').map(result => result.operationId)).toEqual([asked]);
    expect(results.filter(result => result.kind === 'acknowledged')).toHaveLength(2);
    expect(councilText.read((await world.snapshot(councilText.resource)).value)).toBe(words);
    expect(world.history(councilText.resource)).toEqual([]);
  });
});

describe.each(['unclocked', 'overlapping'] as const)('three-device delivery orders (%s repeat)', clock => {
  it.each([
    ['F2', ['A', 'B', 'C'], ['C'], aWords, 1],
    ['F2', ['A', 'C', 'B'], ['C'], aWords, 1],
    ['F2', ['B', 'A', 'C'], ['C'], aWords, 1],
    ['F2', ['B', 'C', 'A'], ['A'], first, 0],
    ['F2', ['C', 'A', 'B'], ['A'], first, 0],
    ['F2', ['C', 'B', 'A'], ['A'], first, 0],
    // With A first, the revision-2 reader sees A's words. With C first, this is a wire-only attempt.
    ['F3', ['A', 'B', 'C'], ['C'], first, 0],
    ['F3', ['A', 'C', 'B'], [], cWords, 1],
    ['F3', ['B', 'A', 'C'], ['C'], first, 0],
    ['F3', ['B', 'C', 'A'], ['A'], cWords, 0],
    ['F3', ['C', 'A', 'B'], ['C'], first, 0],
    ['F3', ['C', 'B', 'A'], ['C'], first, 0],
    ['F3 untimed reader', ['A', 'B', 'C'], ['C'], first, 0],
    ['F3 untimed reader', ['A', 'C', 'B'], ['B'], cWords, 0],
    ['F3 untimed reader', ['B', 'A', 'C'], ['C'], first, 0],
    ['F3 untimed reader', ['B', 'C', 'A'], ['A'], cWords, 0],
    ['F3 untimed reader', ['C', 'A', 'B'], ['C'], first, 0],
    ['F3 untimed reader', ['C', 'B', 'A'], ['C'], first, 0],
  ] as const)('%s %j asks %j and keeps %s with %i history entries', async (shape, order, asked, words, history) => {
    const commands = await threeDeviceEdits(shape, clock);
    const results: CommandResult[] = [];
    for (const id of order) results.push(await processCommand(owner, commands[id]));
    expect(results.filter(result => result.kind === 'conflict').map(result => result.operationId)).toEqual(asked);
    expect(results.filter(result => result.kind === 'acknowledged')).toHaveLength(order.length - asked.length);
    expect(councilText.read((await world.snapshot(councilText.resource)).value)).toBe(words);
    const entries = world.history(councilText.resource);
    expect(entries).toHaveLength(history);
    if (history) expect(entries).toMatchObject([{ fields: [expect.objectContaining({ value: first })] }]);
  });
});

async function competingRun(surface: Surface, calibrated: boolean, bWords: string) {
  const a = await world.device('A');
  const editor = await createOffline(a, surface, calibrated);
  const firstTime = await saveWords(a, editor, surface, first);
  await world.advance(100);
  const finalTime = await saveWords(a, editor, surface, final);
  const saved = await queue(a);
  expect(saved).toHaveLength(3);
  const [creation, aFirst, aFinal] = saved;
  expect(aFirst.predecessor).toBe(creation.id);
  expect(aFinal.predecessor).toBe(aFirst.id);

  const deliveries = watchDeliveries(surface);
  await pauseAfter(a, creation.id);
  expect(deliveries.map(({ command, result }) => [command.operationId, result.kind])).toEqual([[creation.id, 'acknowledged']]);
  await world.advance(1_000);
  const b = await world.device('B');
  await b.openList(surface.resource.collection);
  const bEditor = await b.open(surface.resource);
  const bTime = await saveWords(b, bEditor, surface, bWords);
  expect(bTime).not.toBeNull();
  if (calibrated) {
    expect(firstTime?.latestMs).toBeLessThan(finalTime!.earliestMs);
    expect(finalTime?.latestMs).toBeLessThan(bTime!.earliestMs);
  } else {
    expect([firstTime, finalTime]).toEqual([null, null]);
  }
  const [, bDelivery] = deliveries;
  expect(bDelivery.result.kind).toBe('acknowledged');
  expect(bDelivery.proof).toMatchObject({ operationId: bDelivery.command.operationId, revision: 2, time: bTime });
  expect(surface.read((await world.snapshot(surface.resource)).value)).toBe(bWords);

  await a.goOnline();
  expect([...a.errors, ...b.errors]).toEqual([]);
  const [, , firstDelivery] = deliveries;
  expect(firstDelivery.command.operationId).toBe(aFirst.id);
  expect(stamp(surface, firstDelivery)).toMatchObject({ observedRevision: 1, time: firstTime, predecessorOperationId: creation.id });
  return { editor, deliveries, bDelivery, firstDelivery, aFinal, finalTime };
}

it.each([
  ['T1 council topic text with calibrated A', councilText, true],
  ['T1 council topic text with unclocked A', councilText, false],
  ['T2 group block title', groupBlockTitle, true],
] as const)('%s keeps B’s words after A delivers equal words', async (_label, surface, calibrated) => {
  const { editor, deliveries, bDelivery, firstDelivery, aFinal, finalTime } = await competingRun(surface, calibrated, first);
  const lastDelivery = deliveries[3];
  expect(deliveries).toHaveLength(4);
  expect(firstDelivery.result.kind).toBe('acknowledged');
  expect(lastDelivery.command.operationId).toBe(aFinal.id);
  expect(stamp(surface, lastDelivery)).toMatchObject({ observedRevision: 1, time: finalTime, predecessorOperationId: firstDelivery.command.operationId });

  const snapshot = await world.snapshot(surface.resource);
  const held = world.history(surface.resource).some(entry => 'fields' in entry && Array.isArray(entry.fields) && entry.fields.some(field =>
    field.rowId === surface.rowId && field.field === surface.proofField && field.value === final));
  const asked = (await world.questions()).some(question => question.device === 'A' && question.kind === 'conflict'
    && question.fields.includes(surface.conflictPath.join('.')));
  // A knows its times: B chose these words last, so the proof stays B's and A's earlier words go to history unasked.
  expect({ words: surface.read(snapshot.value), held, asked, proof: proofIdentity(firstDelivery.proof!) }).toEqual({
    words: first, held: calibrated, asked: !calibrated,
    proof: calibrated ? proofIdentity(bDelivery.proof!) : { operationId: firstDelivery.command.operationId, revision: 3, time: null },
  });
  if (!calibrated) expect(firstDelivery.proof).not.toHaveProperty('causal');
  expect(lastDelivery.proof).toEqual(firstDelivery.proof);
  if (asked) expect(surface.read(editor.getState().checkpoint.draft)).toBe(final);
});

it.each([['timed', true], ['unclocked', false]] as const)('T3a acknowledges the same device’s %s resave quietly', async (_label, timed) => {
  const { resource, initial } = councilText;
  await world.seed(resource, initial);
  const a = await world.device('A');
  const editor = await a.open(resource);
  const deliveries = watchDeliveries(councilText);
  await saveWords(a, editor, councilText, first);
  await world.advance(1_000);
  if (!timed) jest.spyOn(a.clock, 'capture').mockReturnValue(undefined);
  const time = await saveWords(a, editor, councilText, first);

  expect(deliveries.map(({ result }) => result.kind)).toEqual(['acknowledged', 'acknowledged']);
  const resave = deliveries[1];
  expect(stamp(councilText, resave)).toMatchObject({ time, observedRevision: 2 });
  expect(resave.proof).toMatchObject({ operationId: resave.command.operationId, revision: 3, time });
  expect(await world.questions()).toEqual([]);
  expect(world.history(resource)).toEqual([]);
});

it('lets an untimed equal-words confirmation follow its verified predecessor', async () => {
  const { resource, initial } = councilText;
  await world.seed(resource, initial);
  const a = await world.device('A');
  const editor = await a.open(resource);
  await saveWords(a, editor, councilText, first);
  const saved = await world.snapshot(resource);
  const previous = storedProof(councilText)!;
  expect(previous).toMatchObject({ revision: 2, time: expect.any(Object) });

  const topics = { exists: true, value: saved.value!.topics };
  const confirmation: Update = { protocol: 1, owner, resource, kind: 'update',
    operationId: 'confirm-after-own-edit', generation: saved.metadata!.generation, dependsOn: [previous.operationId],
    changes: [{ path: ['topics'], before: topics, after: topics }],
    councilTopicTextActions: [{ rowId: questionId, rowCreatedAt: questionId, observedRevision: 1,
      time: null, predecessorOperationId: previous.operationId }],
  };
  const result = await processCommand(owner, confirmation);
  expect(result.kind).toBe('acknowledged');
  expect(storedProof(councilText)).toMatchObject({ operationId: result.operationId, revision: 3, time: null, causal: true });

  const continuation = await processCommand(owner, { ...confirmation, operationId: 'edit-after-confirmation', dependsOn: [result.operationId],
    changes: diffFields(saved.value!, councilText.write(saved.value!, final)),
    councilTopicTextActions: [{ rowId: questionId, rowCreatedAt: questionId, observedRevision: 1,
      time: null, predecessorOperationId: result.operationId }],
  });
  expect(continuation.kind).toBe('acknowledged');
  expect(councilText.read((await world.snapshot(resource)).value)).toBe(final);
  expect(world.history(resource)).toEqual([]);
});

it.each([
  ['T3b ordered clocks give the later save the proof quietly', 1_000],
  ['overlapping clocks acknowledge equal words without order quietly', 0],
] as const)('%s', async (_label, delay) => {
  const { resource, initial } = councilText;
  await world.seed(resource, initial);
  const a = await world.device('A');
  const b = await world.device('B');
  const aEditor = await a.open(resource);
  const bEditor = await b.open(resource);
  const deliveries = watchDeliveries(councilText);
  const aTime = await saveWords(a, aEditor, councilText, first);
  await world.advance(delay);
  const bTime = await saveWords(b, bEditor, councilText, first);

  if (delay) expect(aTime?.latestMs).toBeLessThan(bTime!.earliestMs);
  else expect(aTime).toEqual(bTime);
  expect(deliveries.map(({ result }) => result.kind)).toEqual(['acknowledged', 'acknowledged']);
  const [, secondSave] = deliveries;
  expect(stamp(councilText, secondSave)).toMatchObject({ time: bTime, observedRevision: 1 });
  expect(secondSave.proof).toMatchObject(delay
    ? { operationId: secondSave.command.operationId, revision: 3, time: bTime }
    : { operationId: secondSave.command.operationId, revision: 3, time: null });
  if (!delay) expect(secondSave.proof).not.toHaveProperty('causal');
  expect(await world.questions()).toEqual([]);
  expect(world.history(resource)).toEqual([]);
});

it('keeps the later clock proof when the earlier equal words arrive second', async () => {
  const { edit, interval } = await councilEdits();
  const later = edit('later', opening, first, interval(200, 220));
  const earlier = edit('earlier', opening, first, interval(100, 120));
  expect((await processCommand(owner, later)).kind).toBe('acknowledged');
  const proof = storedProof(councilText);
  expect(proof).toMatchObject({ operationId: later.operationId, revision: 2, time: interval(200, 220) });
  expect((await processCommand(owner, earlier)).kind).toBe('acknowledged');
  expect(storedProof(councilText)).toEqual(proof);
  expect(world.history(councilText.resource)).toEqual([]);
});

it('accepts a new edit after the device sees its own unordered repeat acknowledged', async () => {
  const { resource, initial, read } = councilText;
  await world.seed(resource, initial);
  const a = await world.device('A');
  const b = await world.device('B');
  const aEditor = await a.open(resource);
  const bEditor = await b.open(resource);
  const deliveries = watchDeliveries(councilText);
  await saveWords(a, aEditor, councilText, first);
  jest.spyOn(b.clock, 'capture').mockReturnValue(undefined);
  await saveWords(b, bEditor, councilText, first);
  const repeat = deliveries[1];
  expect(stamp(councilText, repeat)).toMatchObject({ observedRevision: 1, time: null });
  expect(repeat.proof).toMatchObject({ revision: 3, time: null });
  expect(repeat.proof).not.toHaveProperty('causal');
  expect(bEditor.getState().checkpoint.confirmed.metadata?.revision).toBe(3);

  await saveWords(b, bEditor, councilText, final);
  expect(stamp(councilText, deliveries[2])).toMatchObject({ observedRevision: 3, time: null });
  expect(deliveries.map(({ result }) => result.kind)).toEqual(['acknowledged', 'acknowledged', 'acknowledged']);

  const proof = storedProof(councilText);
  expect((await processCommand(owner, repeat.command)).kind).toBe('acknowledged');
  expect(storedProof(councilText)).toEqual(proof);
  expect(read((await world.snapshot(resource)).value)).toBe(final);
  expect(await world.questions()).toEqual([]);
  expect(world.history(resource)).toEqual([]);
});

it('T3c drains all twelve queued edits to an offline-created council topic text', async () => {
  const { resource } = councilText;
  const a = await world.device('A');
  const editor = await createOffline(a, councilText, true);
  const words = Array.from({ length: 12 }, (_, index) => `Offline text ${index + 1}`);
  const times: (ActionTime | null)[] = [];
  for (const text of words) {
    await world.advance(100);
    times.push(await saveWords(a, editor, councilText, text));
  }
  const saved = await queue(a);
  expect(saved).toHaveLength(13);
  expect(times).not.toContain(null);
  const deliveries = watchDeliveries(councilText);
  await a.goOnline();

  expect(deliveries.map(({ command, result }) => [command.operationId, result.kind])).toEqual(saved.map(request => [request.id, 'acknowledged']));
  deliveries.slice(1).forEach((delivery, index) => {
    expect(stamp(councilText, delivery)).toMatchObject({ observedRevision: 1, time: times[index], predecessorOperationId: saved[index].id });
    expect(delivery.proof).toMatchObject({ operationId: saved[index + 1].id, revision: index + 2 });
  });
  expect(deliveries.slice(1).map(({ result }) => result.kind === 'acknowledged' && councilText.read(result.snapshot.value))).toEqual(words);
  expect(councilText.read((await world.snapshot(resource)).value)).toBe(words.at(-1));
  expect(await world.questions()).toEqual([]);
  expect(world.history(resource)).toEqual([]);
});

it('T4 keeps B’s later words that differ from A’s queued edits, and A’s words go to history', async () => {
  const { deliveries, bDelivery, firstDelivery } = await competingRun(councilText, true, different);
  expect(deliveries.map(({ result }) => result.kind)).toEqual(Array(4).fill('acknowledged'));
  expect(proofIdentity(firstDelivery.proof!)).toEqual(proofIdentity(bDelivery.proof!));
  expect(councilText.read((await world.snapshot(councilText.resource)).value)).toBe(different);
  expect(world.history(councilText.resource)).toMatchObject([{ fields: [{ value: first }] }, { fields: [{ value: final }] }]);
  expect(await world.questions()).toEqual([]);
});

it('T4 still asks when B’s later words differ from the first queued edit of an unclocked A', async () => {
  const { editor, deliveries, bDelivery, firstDelivery } = await competingRun(councilText, false, different);
  expect(deliveries).toHaveLength(3);
  expect(firstDelivery.result).toMatchObject({ kind: 'conflict', conflicts: [expect.objectContaining({ path: councilText.conflictPath,
    mine: { exists: true, value: first }, theirs: { exists: true, value: different },
  })] });
  expect(proofIdentity(firstDelivery.proof!)).toEqual(proofIdentity(bDelivery.proof!));
  expect(councilText.read((await world.snapshot(councilText.resource)).value)).toBe(different);
  expect(councilText.read(editor.getState().checkpoint.draft)).toBe(final);
  expect(await world.questions()).toEqual(expect.arrayContaining([expect.objectContaining({ device: 'A', kind: 'conflict',
    fields: [councilText.conflictPath.join('.')],
  })]));
});

it.each([['legacy', false], ['stale stamped', true]] as const)('acknowledges a %s repeat and still detects an ambiguous legacy opening', async (_label, stamped) => {
  const { resource, initial, write, read, conflictPath } = groupBlockTitle;
  await world.seed(resource, initial);
  const openingSnapshot = await world.snapshot(resource);
  const same = write(initial, first);
  const update = (operationId: string, before: DocumentData, after: DocumentData, actions?: Update['groupBlockTitleActions']) =>
    processCommand(owner, { protocol: 1, kind: 'update', owner, resource, operationId, generation: openingSnapshot.metadata!.generation,
      dependsOn: [], changes: diffFields(before, after), ...(actions && { groupBlockTitleActions: actions }) });

  const at = world.now;
  const action = { rowId: blockId, rowCreatedAt: day, before: opening, after: first, observedRevision: 1 };
  expect((await update('first-title', initial, same, [{ ...action, time: { earliestMs: at, latestMs: at } }])).kind).toBe('acknowledged');
  const delayed = write(same, different);
  expect((await update('repeat-title', initial, same, stamped ? [{ ...action, time: null }] : undefined)).kind).toBe('acknowledged');
  expect(await world.questions()).toEqual([]);
  expect(world.history(resource)).toEqual([]);

  expect(await update('late-legacy-edit', same, delayed)).toMatchObject({ kind: 'conflict', conflicts: [expect.objectContaining({
    path: conflictPath, mine: { exists: true, value: different }, theirs: { exists: true, value: first },
  })] });
  expect(read((await world.snapshot(resource)).value)).toBe(first);
});

it.each([true, false].flatMap(clocked => [true, false].map(sawFirst => ({ clocked, sawFirst }))))
('evicted predecessor cannot outrank a later equal edit (clock $clocked, saw first $sawFirst)', async ({ clocked, sawFirst }) => {
  const { resource, initial } = councilText;
  await world.seed(resource, initial);
  const mac = await world.device('Mac');
  const phone = await world.device('Phone');
  const editor = await mac.open(resource);
  let other = sawFirst ? undefined : await phone.open(resource);
  const deliveries = watchDeliveries(councilText);
  if (!clocked) {
    jest.spyOn(mac.clock, 'capture').mockReturnValue(undefined);
    jest.spyOn(phone.clock, 'capture').mockReturnValue(undefined);
  }
  mac.goOffline();
  if (!sawFirst) phone.goOffline();
  await saveWords(mac, editor, councilText, first);
  await world.advance(1_500);
  const options = Array.from({ length: 33 }, (_, index) => ({ id: 'item-' + index, text: 'Option ' + index }));
  await mac.save(resource, value => ({ ...value, topics: (value.topics as DocumentData[]).map(topic => ({ ...topic, options })) }));
  await world.advance(1_500);
  const older = await saveWords(mac, editor, councilText, final);
  const saved = await queue(mac);
  expect(saved).toHaveLength(3);
  if (sawFirst) {
    await pauseAfter(mac, saved[0].id);
    other = await phone.open(resource);
    phone.goOffline();
  }
  await pauseAfter(mac, saved[1].id);
  await world.advance(1_500);
  const newer = await saveWords(phone, other!, councilText, first);
  if (clocked) expect(older!.latestMs).toBeLessThan(newer!.earliestMs);
  await phone.goOnline();
  await world.settle();
  await mac.goOnline();
  await world.settle();
  const questions = await world.questions();
  const words = councilText.read((await world.snapshot(resource)).value);
  expect(deliveries).toHaveLength(4);
  expect(stamp(councilText, deliveries[3])).toMatchObject({ predecessorOperationId: saved[0].id });
  expect(words).toBe(first);
  expect(questions.some(item => item.device === 'Mac' && item.kind === 'conflict')
    || world.history(resource).some(entry => 'fields' in entry && Array.isArray(entry.fields)
      && entry.fields.some(item => item.rowId === questionId && item.value === final))).toBe(true);
});
