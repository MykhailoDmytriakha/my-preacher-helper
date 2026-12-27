import { waitFor } from '@testing-library/react';
import { documentEngineHarness, settleEngine } from '@test-utils/documentEngineHarness';

import { serviceOrderSeedId } from '@/utils/serviceOrderSeedIdentity';

import { collectAbandonedOrdinaryEditors } from '../abandonedOrdinaryEditors.client';
import { analysisCreationScope } from '../analysisCreation';
import { createIndexedDbCheckpoints } from '../checkpoint.client';
import { checkpointKey } from '../checkpointStorage.client';
import { createIndexedDbCommitStore } from '../commits.client';
import { actionEditorIdentity, retirableEditorIdentity, retirableManualScopeIdentity } from '../editorIdentity';
import { createOrdinaryEditorLeases } from '../ordinaryEditorLeases.client';
import { activeOrdinaryEditorKey, commitGenerationKey, createCommitCollectionWindow, manualStorageKey } from '../retention.client';
import { planDataCommand } from '../serverRelations';
import { DataSession } from '../session';
import { captureSourceNoteChoices, projectSourceNoteChoices, sourceNoteLinkOpening } from '../sourceNoteLinkCapture';
import { installStorageHarness } from './storageHarness';

import type { CommitRequest } from '../commits';
import type { DocumentData, EditorCommitAction } from '../types';

jest.mock('idb-keyval', () => ({ createStore: jest.fn() }));
const owner = 'owner';
const resource = { collection: 'studyNotes', id: 'note' };
const opening = (id: string) => retirableEditorIdentity(id, resource, 'study-note', 'fresh');
const active = (editorId: string, account = owner) => JSON.stringify(activeOrdinaryEditorKey(account, editorId));
const generation = (editorId: string, account = owner) => JSON.stringify(commitGenerationKey({ owner: account, editorId }));
const original = { resource, value: { userId: owner, content: 'Opening words' }, metadata: null };
const request = (editorId: string, editGeneration = 1): CommitRequest => ({
  id: 'operation-' + editGeneration, owner, editorId, editGeneration, baseline: original,
  value: { ...original.value, content: 'Pending words' }, predecessor: null, revision: 0,
  initialized: true, working: original, intended: { ...original.value, content: 'Pending words' },
  command: null, submitted: null, sequence: 0, state: 'queued', result: null, unfinalized: [],
});

function locksByDocument() {
  const held = new Map<string, object>();
  const manager = { request: jest.fn(async (name: string, options: LockOptions, call: (lock: Lock | null) => unknown) => {
    expect(options.ifAvailable).toBe(true);
    if (held.has(name)) return call(null);
    const writing = {};
    held.set(name, writing);
    try { return await call({ name, mode: 'exclusive' }); }
    finally { if (held.get(name) === writing) held.delete(name); }
  }) };
  const heldName = (id: string) => [...held.keys()].find(name => name.endsWith(':' + id));
  return {
    leases: createOrdinaryEditorLeases(manager as unknown as Pick<LockManager, 'request'>)!,
    isHeld: (id: string) => Boolean(heldName(id)),
    crash: (id: string) => held.delete(heldName(id)!),
  };
}

let storage: ReturnType<typeof installStorageHarness>;
beforeEach(() => { jest.clearAllMocks(); storage = installStorageHarness(); });
const leaseId = (editorId: string) => (storage.rows.get(active(editorId)) as { lease: string }).lease;

it('allows exactly one owner to resume an orphaned tag creation without granting capture to the old lease', async () => {
  const lock = locksByDocument();
  const first = createIndexedDbCommitStore(undefined, lock.leases);
  const second = createIndexedDbCommitStore(undefined, lock.leases);
  const third = createIndexedDbCommitStore(undefined, lock.leases);
  const tag = { collection: 'tags', id: 'recovered-tag' };
  const editorId = actionEditorIdentity('tab', tag, 'opening', 'create');
  const baseline = { resource: tag, value: null, metadata: null };
  const value = { userId: owner, name: 'Private tag name', color: '#123456', required: false, createdAt: '2026-11-27T00:00:00Z' };
  const session = new DataSession(baseline);
  session.edit(value);
  const checkpoints = createIndexedDbCheckpoints();
  await first.activateOrdinaryEditor!(owner, editorId);
  await checkpoints.put({ owner, editorId, checkpoint: session.checkpoint(), prepared: null, unfinalized: [] });
  const source = (await checkpoints.read(owner, editorId))!;
  const initial = leaseId(editorId);
  await expect(second.activateOrdinaryEditor!(owner, editorId, source)).rejects.toThrow();
  expect(leaseId(editorId)).toBe(initial);
  expect(await checkpoints.read(owner, editorId)).toEqual(source);

  expect(lock.crash(initial)).toBe(true);
  const activation = await Promise.allSettled([second.activateOrdinaryEditor!(owner, editorId, source), third.activateOrdinaryEditor!(owner, editorId, source)]);
  expect(activation.filter(result => result.status === 'fulfilled')).toHaveLength(1);
  const winner = activation[0].status === 'fulfilled' ? second : third;
  const current = leaseId(editorId);
  expect(current).not.toBe(initial);
  const captured = { ...request(editorId), baseline, working: baseline, intended: value, value };
  await expect(first.create(captured)).rejects.toMatchObject({ code: 'commit-editor-closed' });
  await first.retireOrdinaryEditor!(owner, editorId);
  expect(leaseId(editorId)).toBe(current);
  await expect(winner.create(captured)).resolves.toMatchObject({ value });
  await winner.retireOrdinaryEditor!(owner, editorId);
  expect(storage.rows.has(active(editorId))).toBe(false);
  await expect(winner.create({ ...captured, id: 'late-tag', editGeneration: 2 })).rejects.toMatchObject({ code: 'commit-editor-closed' });
});

it('retires a crashed tag writer in the first delivery pass that settles its captured request', async () => {
  const lock = locksByDocument();
  const collection = createCommitCollectionWindow(lock.leases,
    owner => collectAbandonedOrdinaryEditors(owner, lock.leases, 'one-shot'));
  const commits = createIndexedDbCommitStore(collection.collect, lock.leases);
  const checkpoints = createIndexedDbCheckpoints(collection.collect);
  const tag = { collection: 'tags', id: 'settled-tag' };
  const editorId = actionEditorIdentity('tab', tag, 'opening', 'create');
  const baseline = { resource: tag, value: null, metadata: null };
  const value = { userId: owner, name: 'Captured tag', color: '#123456', required: false };
  const session = new DataSession(baseline);
  session.edit(value);
  const first = { ...request(editorId), baseline, working: baseline, intended: value, value };
  await commits.activateOrdinaryEditor!(owner, editorId);
  const saved = await commits.create(first);
  session.registerCommit(saved.id, saved.editGeneration, value);
  await checkpoints.put({ owner, editorId, checkpoint: session.checkpoint(), prepared: null, unfinalized: [] });
  const source = (await checkpoints.read(owner, editorId))!;
  expect(lock.crash(leaseId(editorId))).toBe(true);
  await collectAbandonedOrdinaryEditors(owner, lock.leases);
  expect(storage.rows.has(active(editorId))).toBe(true);
  expect(await commits.list(owner)).toEqual([saved]);

  const finish = collection.begin(owner);
  const result = { kind: 'acknowledged' as const, operationId: saved.id, snapshot: { ...baseline, value, metadata: {
    protocol: 1 as const, revision: 1, generation: 'created-tag', deleted: false,
  } } };
  await commits.compareAndSet(saved, { ...saved, state: 'acknowledged', result });
  await commits.releaseProjection!(owner, [saved.id]);
  session.accept(result);
  await checkpoints.settleClosed!(owner, [{ stored: source,
    settled: { ...source, checkpoint: session.checkpoint(), completedCommits: [saved.id] } }]);
  await finish();

  expect(await commits.list(owner)).toEqual([]);
  expect(await checkpoints.read(owner, editorId)).toBeUndefined();
  expect(storage.rows.has(active(editorId))).toBe(false);
  expect(storage.rows.has(generation(editorId))).toBe(false);
  await expect(commits.create({ ...first, id: 'late-replay', editGeneration: 2 })).rejects.toMatchObject({ code: 'commit-editor-closed' });
});

it('removes a refused tag checkpoint and request as part of the explicit Discard', async () => {
  const lock = locksByDocument();
  const tag = { collection: 'tags', id: 'refused-tag' };
  const h = documentEngineHarness({ resource: tag, value: null, metadata: null }, {
    editorLeases: lock.leases,
    apply: command => ({ kind: 'refused', operationId: command.operationId, code: 'tag-name-exists' }),
  });
  const tab = h.createBrowser({ recoveryPresence: { hold: () => () => undefined, held: async () => false } });
  const editorId = actionEditorIdentity('tab', tag, 'opening', 'create');
  tab.engine.setOwner(owner);
  tab.engine.setOnline(true);
  try {
    const editor = await tab.engine.createEditor(tag, editorId);
    const value = { userId: owner, name: 'Name already used', color: '#123456', required: false, createdAt: '2026-11-27T00:00:00Z' };
    await editor.commit(() => value);
    editor.close({ flush: false });
    await tab.engine.retry();
    const refused = (await h.commits.list(owner))[0];
    expect(refused).toMatchObject({ state: 'refused', value });
    expect(await h.checkpoints.read(owner, editorId)).toBeDefined();

    await expect(tab.engine.takeStoredVersion(tag, [refused.id])).resolves.toBe(1);
    expect(await h.checkpoints.read(owner, editorId)).toBeUndefined();
    expect(await h.commits.list(owner)).toEqual([]);
    expect(h.server.value).toBeNull();
  } finally { tab.dispose(); }
});

it('retires three tag color actions without replacing the canonical tag or leaving replay markers', async () => {
  const lock = locksByDocument();
  const tag = { collection: 'tags', id: 'color-tag' };
  const h = documentEngineHarness({ resource: tag,
    value: { userId: owner, name: 'A tag with history', color: '#123456', required: false, createdAt: '2026-11-27' },
    metadata: { protocol: 1, generation: 'saved-tag', revision: 1, deleted: false },
  }, { editorLeases: lock.leases });
  const tab = h.createBrowser({ recoveryPresence: { hold: () => () => undefined, held: async () => false } });
  tab.engine.setOwner(owner);
  tab.engine.setOnline(true);
  const openings: string[] = [];
  try {
    for (const [index, color] of ['#345678', '#456789', '#56789A'].entries()) {
      const { value: seenValue, metadata: seen } = h.server;
      const editorId = actionEditorIdentity('tab', tag, 'color-' + index, 'tag-color');
      const opening = { signal: new AbortController().signal, actionOpening: 'tag-color' as const };
      openings.push(editorId);
      const editor = await tab.engine.openEditor(tag, editorId, opening);
      await editor.commit(value => ({ ...value!, color }), { kind: 'tag-color',
        color: { seen: { generation: seen!.generation, revision: seen!.revision, color: seenValue!.color as string }, time: null } });
      editor.close({ flush: false });
      await tab.engine.retry();
      await waitFor(() => expect(h.server).toMatchObject({ value: { color, name: 'A tag with history' },
        metadata: { generation: 'saved-tag', revision: index + 2 } }));
    }
    expect(await h.commits.list(owner)).toEqual([]);
    expect(openings.map(id => h.storage.rows.has(generation(id)))).toEqual([false, false, false]);
    expect(openings.some(id => h.storage.rows.has(active(id)) || h.storage.rows.has(JSON.stringify(checkpointKey(owner, id))))).toBe(false);
  } finally { tab.dispose(); }
});

it.each(['tag', 'plan template'])('keeps an offline %s deletion queued and retires its opening after acknowledgement', async kind => {
  const lock = locksByDocument();
  const resource = { collection: kind === 'tag' ? 'tags' : 'planTemplates', id: 'saved-document' };
  const value: DocumentData = kind === 'tag'
    ? { userId: owner, name: 'Remove this tag', color: '#123456', required: false, createdAt: '2026-11-27' }
    : { userId: owner, name: 'Remove this template', structure: { introduction: [], main: [], conclusion: [] },
      createdAt: '2026-11-27T00:00:00.000Z', updatedAt: '2026-11-27T00:00:00.000Z' };
  const h = documentEngineHarness({ resource, value,
    metadata: { protocol: 1, generation: 'saved-generation', revision: 1, deleted: false },
  }, { editorLeases: lock.leases });
  const tab = h.createBrowser({ recoveryPresence: { hold: () => () => undefined, held: async () => false } });
  const editorId = actionEditorIdentity('tab', resource, 'opening', 'delete');
  const opening = { signal: new AbortController().signal, actionOpening: 'delete' as const };
  tab.engine.setOwner(owner);
  tab.engine.setOnline(false);
  try {
    const editor = await tab.engine.openEditor(resource, editorId, opening);
    await editor.remove();
    editor.close({ flush: false });
    const [queued] = await h.commits.list(owner);
    expect(queued).toMatchObject({ editorId, value: null });
    expect(await h.checkpoints.read(owner, editorId)).toBeDefined();
    expect(h.transport.send).not.toHaveBeenCalled();

    tab.engine.setOnline(true);
    await tab.engine.retry();
    await waitFor(() => expect(h.server).toMatchObject({
      value: null, metadata: { generation: 'saved-generation', revision: 2, deleted: true },
    }));
    await waitFor(async () => expect(await h.commits.list(owner)).toEqual([]));
    expect(h.transport.send).toHaveBeenCalledTimes(1);
    expect(h.transport.send).toHaveBeenCalledWith(expect.objectContaining({ operationId: queued.id, kind: 'delete' }));
    expect(await h.checkpoints.read(owner, editorId)).toBeUndefined();
    expect(h.storage.rows.has(active(editorId))).toBe(false);
    expect(h.storage.rows.has(generation(editorId))).toBe(false);
  } finally { tab.dispose(); }
});

it('retires a completed plan template opening without losing its pending creation or duplicating the template', async () => {
  const lock = locksByDocument();
  const resource = { collection: 'planTemplates', id: 'new-outline-template' };
  const h = documentEngineHarness({ resource, value: null, metadata: null }, { editorLeases: lock.leases });
  const tab = h.createBrowser({ recoveryPresence: { hold: () => () => undefined, held: async () => false } });
  const editorId = actionEditorIdentity('tab', resource, 'opening', 'create');
  const value = { userId: owner, name: 'A private outline', structure: { introduction: [], main: [], conclusion: [] },
    createdAt: '2026-11-27T00:00:00.000Z', updatedAt: '2026-11-27T00:00:00.000Z' };
  tab.engine.setOwner(owner);
  tab.engine.setOnline(false);
  try {
    const editor = await tab.engine.createEditor(resource, editorId);
    await editor.commit(() => value);
    editor.close({ flush: false });
    const [queued] = await h.commits.list(owner);
    expect(queued).toMatchObject({ editorId, value });
    expect(await h.checkpoints.read(owner, editorId)).toBeDefined();
    expect(h.transport.send).not.toHaveBeenCalled();

    tab.engine.setOnline(true);
    await tab.engine.retry();
    await waitFor(async () => expect(await h.commits.list(owner)).toEqual([]));
    expect(h.server).toMatchObject({ value, metadata: { revision: 1, deleted: false } });
    expect(h.transport.send).toHaveBeenCalledTimes(1);
    expect(h.transport.send).toHaveBeenCalledWith(expect.objectContaining({ operationId: queued.id, kind: 'create' }));
    expect(await h.checkpoints.read(owner, editorId)).toBeUndefined();
    expect(h.storage.rows.has(active(editorId))).toBe(false);
    expect(h.storage.rows.has(generation(editorId))).toBe(false);
  } finally { tab.dispose(); }
});

it.each([true, false])('keeps a pending template rename and retires its opening (name proof=%s)', async withProof => {
  const lock = locksByDocument();
  const resource = { collection: 'planTemplates', id: 'renamed-outline' };
  const createdAt = '2026-11-26T00:00:00.000Z';
  const original = { userId: owner, name: 'An outline', structure: { introduction: [], main: [], conclusion: [] }, createdAt, updatedAt: createdAt };
  const h = documentEngineHarness({ resource, value: original,
    metadata: { protocol: 1, generation: 'previous-template', revision: 1, deleted: false },
  }, { editorLeases: lock.leases });
  const tab = h.createBrowser({ recoveryPresence: { hold: () => () => undefined, held: async () => false } });
  const editorId = actionEditorIdentity('tab', resource, 'opening', 'update');
  const opening = { signal: new AbortController().signal, actionOpening: 'update' as const };
  const next = { ...original, name: 'A renamed outline', updatedAt: '2026-11-27T00:00:00.000Z' };
  tab.engine.setOwner(owner);
  tab.engine.setOnline(false);
  try {
    const editor = await tab.engine.openEditor(resource, editorId, opening);
    const action = withProof ? { kind: 'plan-template-name' as const,
      name: { seen: { title: original.name, generation: 'previous-template', revision: 1 }, time: null } } : undefined;
    await editor.commit(() => next, action);
    editor.close({ flush: false });
    const [queued] = await h.commits.list(owner);
    expect(queued).toMatchObject({ editorId, value: { name: next.name, structure: original.structure } });
    if (withProof) expect(queued.planTemplateNameAction).toMatchObject({ before: original.name, after: next.name, observedRevision: 1, time: null });
    else expect(queued.planTemplateNameAction).toBeUndefined();
    expect(await h.checkpoints.read(owner, editorId)).toBeDefined();
    expect(h.transport.send).not.toHaveBeenCalled();

    tab.engine.setOnline(true);
    await tab.engine.retry();
    await waitFor(() => expect(h.server).toMatchObject({ value: { name: next.name, structure: original.structure },
      metadata: { generation: 'previous-template', revision: 2, deleted: false } }));
    await waitFor(async () => expect(await h.commits.list(owner)).toEqual([]));
    expect(h.transport.send).toHaveBeenCalledTimes(1);
    expect(h.transport.send).toHaveBeenCalledWith(expect.objectContaining({ operationId: queued.id, kind: 'update' }));
    expect(await h.checkpoints.read(owner, editorId)).toBeUndefined();
    expect(h.storage.rows.has(active(editorId))).toBe(false);
    expect(h.storage.rows.has(generation(editorId))).toBe(false);
  } finally { tab.dispose(); }
});

it.each(['create', 'update', 'delete'] as const)('retains an offline prayer %s until its acknowledgement and retires the opening', async action => {
  const lock = locksByDocument();
  const resource = { collection: 'prayerRequests', id: 'prayer' };
  const createdAt = '2026-11-29T00:00:00.000Z';
  const prayer = { userId: owner, title: 'Prayer for a neighbor', description: 'The exact original words',
    status: 'active', updates: [], createdAt, updatedAt: createdAt };
  const creation = action === 'create';
  const next = action === 'delete' ? null : action === 'update' ? { ...prayer, title: 'Updated prayer title' } : prayer;
  const h = documentEngineHarness({ resource, value: creation ? null : prayer, metadata: creation ? null
    : { protocol: 1, generation: 'prayer-generation', revision: 1, deleted: false },
  }, { editorLeases: lock.leases });
  const tab = h.createBrowser({ recoveryPresence: { hold: () => () => undefined, held: async () => false } });
  const editorId = actionEditorIdentity('tab', resource, 'prayer-opening', action);
  tab.engine.setOwner(owner);
  tab.engine.setOnline(false);
  try {
    const editor = creation ? await tab.engine.createEditor(resource, editorId)
      : await tab.engine.openEditor(resource, editorId, { signal: new AbortController().signal, actionOpening: action });
    if (action === 'delete') await editor.remove();
    else if (action === 'update') await editor.commit(() => next, { kind: 'prayer-title', title: {
      seen: { title: prayer.title, generation: 'prayer-generation', revision: 1 }, time: null,
    } });
    else await editor.commit(() => next);
    editor.close({ flush: false });

    const [queued] = await h.commits.list(owner);
    expect(queued).toMatchObject({ editorId, value: next });
    if (action === 'update') expect(queued.prayerTitleAction).toMatchObject({
      before: prayer.title, after: next?.title, observedRevision: 1,
    });
    expect(await h.checkpoints.read(owner, editorId)).toBeDefined();
    expect(h.transport.send).not.toHaveBeenCalled();

    tab.engine.setOnline(true);
    await tab.engine.retry();
    await waitFor(async () => expect(await h.commits.list(owner)).toEqual([]));
    expect(h.server).toMatchObject({ value: next, metadata: { revision: creation ? 1 : 2, deleted: action === 'delete' } });
    expect(h.transport.send).toHaveBeenCalledTimes(1);
    expect(h.transport.send).toHaveBeenCalledWith(expect.objectContaining({ operationId: queued.id, kind: action }));
    expect(await h.checkpoints.read(owner, editorId)).toBeUndefined();
    expect(h.storage.rows.has(active(editorId))).toBe(false);
    expect(h.storage.rows.has(generation(editorId))).toBe(false);
  } finally { tab.dispose(); }
});

const occasionActionTimestamp = '2026-11-30T13:00:00.000Z';
const occasionActionUpdate = '2026-11-30T13:01:00.000Z';
const openingTopic = { userId: owner, name: 'An original topic', createdAt: occasionActionTimestamp, updatedAt: occasionActionTimestamp };
const openingPassage = { bible: 'kjv', book: 'John', chapter: 3, fromVerse: 16 };
const openingPlace = { userId: owner, occasionId: 'own-topic', createdAt: occasionActionTimestamp, updatedAt: occasionActionTimestamp };
const standalonePlace = { ...openingPlace, ref: openingPassage };
const ownBibleWord = { userId: owner, bible: 'rst', verse: 'Revelation 3:19', term: 'ревностен', word: 'рвение', createdAt: occasionActionTimestamp, updatedAt: occasionActionTimestamp };
const planEdit = { userId: owner, sermonId: 'sermon', pointId: 'point', text: 'Начни с вопроса.', rank: 1, base: { point: 'было' }, cells: { point: 'стало' }, createdAt: occasionActionTimestamp, updatedAt: occasionActionTimestamp };
const bibleThought = { userId: owner, bible: 'rst', phrase: 'rst||возлюбил бог', part: '{"kind":"word","idea":"любовь","word":"милость","is":"own"}', createdAt: occasionActionTimestamp, updatedAt: occasionActionTimestamp };
const expandedPlace = { ...openingPlace, updatedAt: occasionActionUpdate, refs: [openingPassage,
  { bible: 'kjv', book: 'Romans', chapter: 8, fromVerse: 28 }] };

it.each([
  ['occasionTopics', 'create', null, openingTopic],
  ['occasionTopics', 'update', openingTopic, { ...openingTopic, name: 'A revised topic', updatedAt: occasionActionUpdate }],
  ['occasionPlaces', 'create', null, standalonePlace],
  ['occasionPlaces', 'update', standalonePlace, expandedPlace],
  ['occasionPlaces', 'delete', expandedPlace, null],
  ['bibleOwnWords', 'create', null, ownBibleWord],
  ['bibleOwnWords', 'delete', ownBibleWord, null],
  ['bibleThoughts', 'create', null, bibleThought],
  ['bibleThoughts', 'delete', bibleThought, null],
  ['planEdits', 'create', null, planEdit],
  ['planEdits', 'delete', planEdit, null],
] as const)('retires an %s %s opening after delivering its original pending write', async (collection, action, first, value) => {
  const lock = locksByDocument();
  const resource = { collection, id: 'occasion-document' };
  const creating = action === 'create';
  const h = documentEngineHarness({ resource, value: first, metadata: creating ? null
    : { protocol: 1, generation: 'original-occasion-generation', revision: 1, deleted: false },
  }, { editorLeases: lock.leases });
  const tab = h.createBrowser({ recoveryPresence: { hold: () => () => undefined, held: async () => false } });
  const editorId = actionEditorIdentity('tab', resource, 'occasion-opening', action);
  tab.engine.setOwner(owner);
  tab.engine.setOnline(false);
  try {
    const editor = creating ? await tab.engine.createEditor(resource, editorId)
      : await tab.engine.openEditor(resource, editorId, { signal: new AbortController().signal, actionOpening: action });
    if (action === 'delete') await editor.remove();
    else await editor.commit(() => value);
    editor.close({ flush: false });

    const [queued] = await h.commits.list(owner);
    expect(queued).toMatchObject({ editorId, value });
    expect(await h.checkpoints.read(owner, editorId)).toBeDefined();
    expect(h.transport.send).not.toHaveBeenCalled();

    tab.engine.setOnline(true);
    await tab.engine.retry();
    await waitFor(async () => expect(await h.commits.list(owner)).toEqual([]));
    expect(h.server).toMatchObject({ value, metadata: { revision: creating ? 1 : 2, deleted: action === 'delete' } });
    if (action === 'update') expect(h.server.metadata?.generation).toBe('original-occasion-generation');
    expect(h.transport.send).toHaveBeenCalledTimes(1);
    expect(h.transport.send).toHaveBeenCalledWith(expect.objectContaining({ operationId: queued.id, kind: action }));
    expect(await h.checkpoints.read(owner, editorId)).toBeUndefined();
    expect(h.storage.rows.has(active(editorId))).toBe(false);
    expect(h.storage.rows.has(generation(editorId))).toBe(false);
  } finally { tab.dispose(); }
});

it.each(['custom', 'catalog'] as const)('retires a %s service opening after its original creation is acknowledged', async mode => {
  const lock = locksByDocument();
  const seeded = mode === 'catalog';
  const resource = { collection: 'serviceOrders', id: seeded ? serviceOrderSeedId(owner, 'funeral') : 'own-service' };
  const when = '2026-11-30T13:00:00.000Z';
  const value: DocumentData = {
    userId: owner, title: seeded ? 'Funeral' : 'New service', rank: 1000, createdAt: when, updatedAt: when,
    steps: seeded ? [{ id: 'opening', title: 'Welcome', scriptureRefs: [] }] : [],
    ...(seeded && { catalogKey: 'funeral' }),
  };
  const h = documentEngineHarness({ resource, value: null, metadata: null }, {
    editorLeases: lock.leases,
    apply: async (command, current) => (await planDataCommand(command, current, {
      get: async ref => ({ resource: ref, value: null, metadata: null }),
      list: async () => [],
    })).result,
  });
  const tab = h.createBrowser({ recoveryPresence: { hold: () => () => undefined, held: async () => false } });
  const editorId = actionEditorIdentity('tab', resource, 'service-opening', 'create');
  tab.engine.setOwner(owner);
  tab.engine.setOnline(false);
  try {
    const editor = await tab.engine.createEditor(resource, editorId);
    await editor.commit(() => value);
    editor.close({ flush: false });
    const [queued] = await h.commits.list(owner);
    expect(queued).toMatchObject({ editorId, value });
    expect(await h.checkpoints.read(owner, editorId)).toBeDefined();
    expect(h.transport.send).not.toHaveBeenCalled();

    tab.engine.setOnline(true);
    await tab.engine.retry();
    await waitFor(async () => expect(await h.commits.list(owner)).toEqual([]));
    expect(h.server).toMatchObject({ value, metadata: { revision: 1, deleted: false } });
    expect(h.transport.send).toHaveBeenCalledTimes(1);
    expect(h.transport.send).toHaveBeenCalledWith(expect.objectContaining({ operationId: queued.id,
      ...(seeded ? { kind: 'relation', relation: 'service-order-seed' } : { kind: 'create' }),
    }));
    expect(await h.checkpoints.read(owner, editorId)).toBeUndefined();
    expect(h.storage.rows.has(active(editorId))).toBe(false);
    expect(h.storage.rows.has(generation(editorId))).toBe(false);
  } finally { tab.dispose(); }
});

it('retires creation from a note after delivering the original sermon and its scratch words', async () => {
  const lock = locksByDocument();
  const resource = { collection: 'sermons', id: 'sermon-from-note' };
  const noteId = 'existing-study-note';
  const when = '2026-11-30T13:00:00.000Z';
  const note: DocumentData = { userId: owner, title: 'The source', content: 'The original source note stays.',
    type: 'note', isDraft: false, tags: [], scriptureRefs: [], createdAt: when, updatedAt: when };
  const value: DocumentData = { userId: owner, title: 'Created from the note', verse: 'John 1:1', date: when, thoughts: [],
    sourceNoteIds: [noteId], scratch: [{ id: 'exact-scratch', text: 'The generated draft words.', createdAt: when,
      source: { noteId, heading: 'The source' } }], createdAt: when };
  const h = documentEngineHarness({ resource, value: null, metadata: null }, {
    editorLeases: lock.leases,
    apply: async (command, current) => (await planDataCommand(command, current, {
      get: async ref => ref.collection === 'studyNotes' && ref.id === noteId
        ? { resource: ref, value: note, metadata: { protocol: 1, generation: 'source-note', revision: 1, deleted: false } }
        : { resource: ref, value: null, metadata: null },
      list: async () => [],
    })).result,
  });
  const tab = h.createBrowser({ recoveryPresence: { hold: () => () => undefined, held: async () => false } });
  const editorId = actionEditorIdentity('tab', resource, 'source-note-sermon', 'create');
  tab.engine.setOwner(owner);
  tab.engine.setOnline(false);
  try {
    const editor = await tab.engine.createEditor(resource, editorId);
    await editor.commit(() => value);
    editor.close({ flush: false });
    const [queued] = await h.commits.list(owner);
    expect(queued).toMatchObject({ editorId, value });
    expect(await h.checkpoints.read(owner, editorId)).toBeDefined();
    expect(h.transport.send).not.toHaveBeenCalled();

    tab.engine.setOnline(true);
    await tab.engine.retry();
    await waitFor(async () => expect(await h.commits.list(owner)).toEqual([]));
    expect(h.server).toMatchObject({ value, metadata: { revision: 1, deleted: false } });
    expect(h.transport.send).toHaveBeenCalledTimes(1);
    expect(h.transport.send).toHaveBeenCalledWith(expect.objectContaining({ operationId: queued.id, kind: 'create', value }));
    expect(await h.checkpoints.read(owner, editorId)).toBeUndefined();
    expect(h.storage.rows.has(active(editorId))).toBe(false);
    expect(h.storage.rows.has(generation(editorId))).toBe(false);
  } finally { tab.dispose(); }
});

it.each(['linking', 'unlinking'] as const)('retires the editor after %s a sermon source note', async choice => {
  const lock = locksByDocument();
  const resource = { collection: 'sermons', id: 'sermon-with-source-notes' };
  const attached = choice === 'linking';
  const noteId = 'chosen-note';
  const when = '2026-11-30T13:00:00.000Z';
  const original: DocumentData = { userId: owner, title: 'The existing sermon', verse: 'John 1:1', date: when, thoughts: [],
    sourceNoteIds: attached ? ['existing-note'] : ['existing-note', noteId] };
  const requested = attached ? ['existing-note', noteId] : ['existing-note'];
  const value: DocumentData = { ...original, sourceNoteIds: requested };
  const preserved = { userId: owner, content: 'Both source notes stay.', type: 'note', isDraft: false, scriptureRefs: [], tags: [],
    createdAt: when, updatedAt: when };
  const h = documentEngineHarness({ resource, value: original, metadata: { protocol: 1, generation: 'old-sermon', revision: 1, deleted: false },
  }, {
    editorLeases: lock.leases,
    apply: async (command, current) => (await planDataCommand(command, current, {
      get: async ref => ref.collection === 'studyNotes'
        ? { resource: ref, value: preserved, metadata: { protocol: 1, generation: ref.id, revision: 1, deleted: false } }
        : { resource: ref, value: null, metadata: null },
      list: async () => [],
    })).result,
  });
  const tab = h.createBrowser({ recoveryPresence: { hold: () => () => undefined, held: async () => false } });
  const editorId = actionEditorIdentity('tab', resource, 'sermon-source-choice', 'sermon-source-note-links');
  tab.engine.setOwner(owner);
  tab.engine.setOnline(false);
  try {
    const editor = await tab.engine.openEditor(resource, editorId, { signal: new AbortController().signal, actionOpening: 'sermon-source-note-links' });
    const selection = captureSourceNoteChoices(sourceNoteLinkOpening(editor.getState().checkpoint), requested, [noteId], null);
    await editor.commit(current => projectSourceNoteChoices(current!, selection.action.changes), { kind: 'sermon-source-note-links', selection });
    editor.close({ flush: false });
    const [queued] = await h.commits.list(owner);
    expect(queued).toMatchObject({ editorId, value, sourceNoteLink: { opening: { revision: 1, generation: 'old-sermon' } } });
    expect(await h.checkpoints.read(owner, editorId)).toBeDefined();
    expect(h.transport.send).not.toHaveBeenCalled();

    tab.engine.setOnline(true);
    await tab.engine.retry();
    await waitFor(async () => expect(await h.commits.list(owner)).toEqual([]));
    expect(h.server).toMatchObject({ value, metadata: { generation: 'old-sermon', revision: 2, deleted: false } });
    expect(h.transport.send).toHaveBeenCalledTimes(1);
    expect(h.transport.send).toHaveBeenCalledWith(expect.objectContaining({ operationId: queued.id, kind: 'update',
      sourceNoteLinkAction: { observedRevision: 1, time: null, changes: [expect.objectContaining({ noteId, linked: attached })] },
    }));
    expect(await h.checkpoints.read(owner, editorId)).toBeUndefined();
    expect(h.storage.rows.has(active(editorId))).toBe(false);
    expect(h.storage.rows.has(generation(editorId))).toBe(false);
  } finally { tab.dispose(); }
});

it.each(['scratch', 'outline'] as const)('retires Undo of a deleted sermon %s note after its original acknowledgement', async field => {
  const lock = locksByDocument();
  const resource = { collection: 'sermons', id: 'sermon-with-deleted-words' };
  const when = '2026-11-30T13:00:00.000Z';
  const kept = { id: 'untouched', text: 'Independent scratch words stay.', createdAt: when };
  const restored = { id: 'restored', text: 'The words removed and then restored.', createdAt: when };
  const main = { id: 'point-in-plan', text: 'The point title' };
  const outline = { introduction: [], main: [main], conclusion: [] };
  const original: DocumentData = { userId: owner, title: 'The existing sermon', verse: 'John 1:1', date: when, thoughts: [],
    scratch: [kept], outline };
  const value: DocumentData = field === 'scratch' ? { ...original, scratch: [restored, kept] }
    : { ...original, outline: { ...outline, main: [{ ...main, note: restored.text }] } };
  const h = documentEngineHarness({ resource, value: original, metadata: { protocol: 1, generation: 'old-sermon', revision: 2, deleted: false },
  }, { editorLeases: lock.leases });
  const tab = h.createBrowser({ recoveryPresence: { hold: () => () => undefined, held: async () => false } });
  const editorId = actionEditorIdentity('tab', resource, 'scratch-undo', 'update');
  tab.engine.setOwner(owner);
  tab.engine.setOnline(false);
  try {
    const editor = await tab.engine.openEditor(resource, editorId, { signal: new AbortController().signal, actionOpening: 'update' });
    await editor.commit(() => value);
    editor.close({ flush: false });
    const [queued] = await h.commits.list(owner);
    expect(queued).toMatchObject({ editorId, value });
    expect(await h.checkpoints.read(owner, editorId)).toBeDefined();
    expect(h.transport.send).not.toHaveBeenCalled();

    tab.engine.setOnline(true);
    await tab.engine.retry();
    await waitFor(async () => expect(await h.commits.list(owner)).toEqual([]));
    expect(h.server).toMatchObject({ value, metadata: { generation: 'old-sermon', revision: 3, deleted: false } });
    expect(h.transport.send).toHaveBeenCalledTimes(1);
    expect(h.transport.send).toHaveBeenCalledWith(expect.objectContaining({ operationId: queued.id, kind: 'update',
      changes: expect.arrayContaining([expect.objectContaining({ path: [field] })]),
    }));
    expect(await h.checkpoints.read(owner, editorId)).toBeUndefined();
    expect(h.storage.rows.has(active(editorId))).toBe(false);
    expect(h.storage.rows.has(generation(editorId))).toBe(false);
  } finally { tab.dispose(); }
});

it('retains the first analysis until adoption and retires its finished creation opening', async () => {
  const lock = locksByDocument();
  const resource = { collection: 'studyNotes', id: 'first-study-analysis' };
  const when = '2026-11-30T13:00:00.000Z';
  const value: DocumentData = {
    userId: owner, title: 'Analysis of John 1:1',
    type: 'analysis', content: 'In the beginning\nwas the Word', analysis: { bible: 'kjv', words: 7, cuts: [3], links: {} },
    isDraft: false, tags: [], createdAt: when, updatedAt: when,
    scriptureRefs: [{ id: 'read-verse', bible: 'kjv', book: 'John', chapter: 1, fromVerse: 1, toVerse: 1 }],
  };
  const scope = analysisCreationScope(resource.id);
  const h = documentEngineHarness({ resource, value: null, metadata: null }, {
    editorLeases: lock.leases,
    apply: async (command, current) => (await planDataCommand(command, current, {
      get: async ref => ({ resource: ref, value: null, metadata: null }),
      list: async () => [],
    })).result,
  });
  const tab = h.createBrowser({ recoveryPresence: { hold: () => () => undefined, held: async () => false } });
  const editorId = actionEditorIdentity('tab', resource, 'analysis-creation', 'create');
  tab.engine.setOwner(owner);
  tab.engine.setOnline(false);
  try {
    const editor = await tab.engine.createEditor(resource, editorId);
    const receipt = await editor.commitWithReceipt(() => value, { captureScope: scope });
    editor.close({ flush: false });
    const [queued] = await h.commits.list(owner);
    expect(queued).toMatchObject({ editorId, retentionScope: scope, value });
    expect(await h.checkpoints.read(owner, editorId)).toBeDefined();
    await expect(tab.engine.findStudyAnalysisCreation(resource.id)).resolves.toEqual({ resource, value });
    expect(h.transport.send).not.toHaveBeenCalled();

    tab.engine.setOnline(true);
    await tab.engine.retry();
    await receipt.persistence;
    expect(h.server).toMatchObject({ value, metadata: { revision: 1, deleted: false } });
    expect(h.transport.send).toHaveBeenCalledTimes(1);
    expect(h.transport.send).toHaveBeenCalledWith(expect.objectContaining({ operationId: queued.id, kind: 'create', value }));
    expect(await h.commits.list(owner)).toMatchObject([{ id: queued.id, state: 'acknowledged', retentionScope: scope }]);
    await expect(tab.engine.releaseStudyAnalysisCreation(resource.id, resource.id)).rejects.toMatchObject({ code: 'analysis-creation-review' });

    const adopted = await tab.engine.openEditor(resource, retirableEditorIdentity('tab', resource, 'analysis', 'adopted'));
    await waitFor(() => expect(adopted.getState().checkpoint.confirmed).toMatchObject({ value }));
    await tab.engine.releaseStudyAnalysisCreation(resource.id, resource.id);
    await waitFor(async () => expect(await h.commits.list(owner)).toEqual([]));
    expect(await h.checkpoints.read(owner, editorId)).toBeUndefined();
    expect(h.storage.rows.has(active(editorId))).toBe(false);
    expect(h.storage.rows.has(generation(editorId))).toBe(false);
  } finally { tab.dispose(); }
});

it('retires a single analysis range update after delivering the original new frame', async () => {
  const lock = locksByDocument();
  const resource = { collection: 'studyNotes', id: 'single-analysis-range' };
  const when = '2026-11-30T13:00:00.000Z';
  const verse = { id: 'range', bible: 'kjv', book: 'John', chapter: 1, fromVerse: 1, toVerse: 1 };
  const analysis = { bible: 'kjv', words: 7, cuts: [3], links: {} };
  const original: DocumentData = { userId: owner, title: 'A title kept on the same analysis', type: 'analysis',
    content: 'In the beginning\nwas the Word', analysis, scriptureRefs: [verse], tags: ['kept'], isDraft: false,
    createdAt: when, updatedAt: when };
  const value: DocumentData = { ...original, content: 'In the beginning\nwas the Word and then the next verse.',
    analysis: { ...analysis, words: 12 }, scriptureRefs: [{ ...verse, toVerse: 2 }] };
  const h = documentEngineHarness({ resource, value: original, metadata: { protocol: 1, generation: 'old-analysis', revision: 1, deleted: false },
  }, {
    editorLeases: lock.leases,
    apply: async (command, current) => (await planDataCommand(command, current, {
      get: async ref => ({ resource: ref, value: null, metadata: null }),
      list: async () => [],
    })).result,
  });
  const tab = h.createBrowser({ recoveryPresence: { hold: () => () => undefined, held: async () => false } });
  const editorId = actionEditorIdentity('tab', resource, 'range-update', 'update');
  tab.engine.setOwner(owner);
  tab.engine.setOnline(false);
  try {
    const editor = await tab.engine.openEditor(resource, editorId, { signal: new AbortController().signal, actionOpening: 'update' });
    const receipt = await editor.commitWithReceipt(() => value);
    editor.close({ flush: false });
    const [queued] = await h.commits.list(owner);
    expect(queued).toMatchObject({ editorId, value });
    expect(await h.checkpoints.read(owner, editorId)).toBeDefined();
    expect(h.transport.send).not.toHaveBeenCalled();

    tab.engine.setOnline(true);
    await tab.engine.retry();
    await receipt.persistence;
    await waitFor(async () => expect(await h.commits.list(owner)).toEqual([]));
    expect(h.server).toMatchObject({ value, metadata: { generation: 'old-analysis', revision: 2, deleted: false } });
    expect(h.transport.send).toHaveBeenCalledTimes(1);
    expect(h.transport.send).toHaveBeenCalledWith(expect.objectContaining({ operationId: queued.id, kind: 'update',
      changes: expect.arrayContaining([expect.objectContaining({ path: ['analysis'] }), expect.objectContaining({ path: ['scriptureRefs'] })]),
    }));
    expect(await h.checkpoints.read(owner, editorId)).toBeUndefined();
    expect(h.storage.rows.has(active(editorId))).toBe(false);
    expect(h.storage.rows.has(generation(editorId))).toBe(false);
  } finally { tab.dispose(); }
});

it.each(['serviceOrders', 'sermons', 'studyNotes'] as const)('retires a confirmed %s removal after delivering its original pending request', async collection => {
  const lock = locksByDocument();
  const resource = { collection, id: 'explicitly-removed-item' };
  const when = '2026-11-30T13:00:00.000Z';
  const value: DocumentData = { userId: owner, title: 'The document explicitly selected for removal', createdAt: when, updatedAt: when,
    ...(collection === 'serviceOrders' ? {
      rank: 1000, steps: [{ id: 'opening', title: 'Welcome', body: 'The original wording', scriptureRefs: ['John 1:1'] }],
    } : collection === 'sermons' ? { date: '2026-12-01', verse: 'John 1:1', thoughts: [] } : {
      type: 'comment', paragraph: false, content: 'These are the words in the deleted comment.', tags: [], isDraft: false,
      scriptureRefs: [{ id: 'john-1-1', bible: 'kjv', book: 'John', chapter: 1, fromVerse: 1, toVerse: 1 }],
    }),
  };
  const generationId = 'existing-document-generation';
  const h = documentEngineHarness({ resource, value, metadata: { protocol: 1, generation: generationId, revision: 9, deleted: false },
  }, { editorLeases: lock.leases });
  const tab = h.createBrowser({ recoveryPresence: { hold: () => () => undefined, held: async () => false } });
  const editorId = actionEditorIdentity('tab', resource, 'confirmed-removal', 'delete');
  tab.engine.setOwner(owner);
  tab.engine.setOnline(false);
  try {
    const editor = await tab.engine.openEditor(resource, editorId, { signal: new AbortController().signal, actionOpening: 'delete' });
    await editor.remove();
    editor.close({ flush: false });
    const [queued] = await h.commits.list(owner);
    expect(queued).toMatchObject({ editorId, value: null });
    expect(await h.checkpoints.read(owner, editorId)).toBeDefined();
    expect(h.server.value).toEqual(value);
    expect(h.transport.send).not.toHaveBeenCalled();

    tab.engine.setOnline(true);
    await tab.engine.retry();
    await waitFor(async () => expect(await h.commits.list(owner)).toEqual([]));
    expect(h.server).toMatchObject({ value: null, metadata: { revision: 10, deleted: true } });
    expect(h.transport.send).toHaveBeenCalledTimes(1);
    expect(h.transport.send).toHaveBeenCalledWith(expect.objectContaining({ operationId: queued.id, kind: 'delete', generation: generationId }));
    expect(await h.checkpoints.read(owner, editorId)).toBeUndefined();
    expect(h.storage.rows.has(active(editorId))).toBe(false);
    expect(h.storage.rows.has(generation(editorId))).toBe(false);
  } finally { tab.dispose(); }
});

it.each(['rank', 'flag'] as const)('retires a service %s update after delivering its original request', async field => {
  const lock = locksByDocument();
  const resource = { collection: 'serviceOrders', id: 'current-service' };
  const step = { id: 'first-step', title: 'The opening', body: 'The original step stays.', flagged: false };
  const when = '2026-11-30T13:00:00.000Z';
  const original: DocumentData = { userId: owner, title: 'The service', rank: 2000, steps: [step], createdAt: when, updatedAt: when };
  const anchor = { id: 'neighbor', generation: 'neighbor-generation' };
  const value: DocumentData = { ...original, ...(field === 'rank' ? { rank: 500 } : { steps: [{ ...step, flagged: true }] }) };
  const action: EditorCommitAction = field === 'rank' ? { kind: 'service-order-placement', move: {
    generation: 'existing-service', rank: 500, before: { exists: true, value: 2000 }, placement: {
      opening: { previous: anchor, next: null }, destination: { previous: null, next: anchor }, observedRevision: 1, time: null,
    },
  } } : { kind: 'service-order-flag', flag: {
    generation: 'existing-service', rowId: step.id, before: false, after: true, observedRevision: 1, time: null,
  } };
  const h = documentEngineHarness({ resource, value: original, metadata: { protocol: 1, generation: 'existing-service', revision: 1, deleted: false },
  }, { editorLeases: lock.leases });
  const tab = h.createBrowser({ recoveryPresence: { hold: () => () => undefined, held: async () => false } });
  const editorId = actionEditorIdentity('tab', resource, 'service-update-opening', 'update');
  tab.engine.setOwner(owner);
  tab.engine.setOnline(false);
  try {
    const editor = await tab.engine.openEditor(resource, editorId, { signal: new AbortController().signal, actionOpening: 'update' });
    await editor.commit(() => value, action);
    editor.close({ flush: false });
    const [queued] = await h.commits.list(owner);
    expect(queued).toMatchObject({ editorId, value });
    expect(await h.checkpoints.read(owner, editorId)).toBeDefined();
    expect(h.transport.send).not.toHaveBeenCalled();

    tab.engine.setOnline(true);
    await tab.engine.retry();
    await waitFor(async () => expect(await h.commits.list(owner)).toEqual([]));
    expect(h.server).toMatchObject({ value, metadata: { generation: 'existing-service', revision: 2, deleted: false } });
    expect(h.transport.send).toHaveBeenCalledTimes(1);
    expect(h.transport.send).toHaveBeenCalledWith(expect.objectContaining({ operationId: queued.id, kind: 'update',
      ...(action.kind === 'service-order-placement' ? { serviceOrderPlacement: action.move.placement }
        : { serviceOrderFlagActions: { flagged: expect.objectContaining({ rowId: step.id, before: false, after: true }) } }),
    }));
    expect(await h.checkpoints.read(owner, editorId)).toBeUndefined();
    expect(h.storage.rows.has(active(editorId))).toBe(false);
    expect(h.storage.rows.has(generation(editorId))).toBe(false);
  } finally { tab.dispose(); }
});

it('retires the council Undo opening after acknowledging the original status change', async () => {
  const lock = locksByDocument();
  const resource = { collection: 'councils', id: 'finished-meeting' };
  const heldAt = '2026-11-30T13:10:00.000Z';
  const undoneAt = '2026-11-30T13:10:03.000Z';
  const value: DocumentData = { userId: owner, title: 'The original title', date: '2026-11-30',
    topics: [{ id: 'topic', title: 'Continue discussing', summary: 'Original discussion words' }],
    status: 'preparing', createdAt: '2026-11-30T13:00:00.000Z', updatedAt: undoneAt };
  const original: DocumentData = { ...value, status: 'held', heldAt, updatedAt: heldAt };
  const h = documentEngineHarness({ resource, value: original, metadata: { protocol: 1, generation: 'held-council', revision: 2, deleted: false },
  }, { editorLeases: lock.leases });
  const tab = h.createBrowser({ recoveryPresence: { hold: () => () => undefined, held: async () => false } });
  const editorId = actionEditorIdentity('tab', resource, 'council-undo-opening', 'update');
  tab.engine.setOwner(owner);
  tab.engine.setOnline(false);
  try {
    const editor = await tab.engine.openEditor(resource, editorId, { signal: new AbortController().signal, actionOpening: 'update' });
    await editor.commit(() => value, { kind: 'council-lifecycle', time: null });
    editor.close({ flush: false });
    const [queued] = await h.commits.list(owner);
    expect(queued).toMatchObject({ editorId, value });
    expect(await h.checkpoints.read(owner, editorId)).toBeDefined();
    expect(h.server.value).toEqual(original);
    expect(h.transport.send).not.toHaveBeenCalled();

    tab.engine.setOnline(true);
    await tab.engine.retry();
    await waitFor(async () => expect(await h.commits.list(owner)).toEqual([]));
    expect(h.server).toMatchObject({ value, metadata: { generation: 'held-council', revision: 3, deleted: false } });
    expect(h.server.value).not.toHaveProperty('heldAt');
    expect(h.transport.send).toHaveBeenCalledTimes(1);
    expect(h.transport.send).toHaveBeenCalledWith(expect.objectContaining({ operationId: queued.id, kind: 'update',
      councilLifecycleAction: { observedRevision: 2, time: null },
      changes: expect.arrayContaining([expect.objectContaining({ path: ['heldAt'], after: { exists: false } })]),
    }));
    expect(await h.checkpoints.read(owner, editorId)).toBeUndefined();
    expect(h.storage.rows.has(active(editorId))).toBe(false);
    expect(h.storage.rows.has(generation(editorId))).toBe(false);
  } finally { tab.dispose(); }
});

it.each([
  ['hardQuestionThemes', 'create'],
  ['hardQuestions', 'create'],
  ['hardQuestionThemes', 'delete'],
  ['hardQuestions', 'delete'],
] as const)('retires a standalone %s %s opening after delivering its original request', async (collection, action) => {
  const lock = locksByDocument();
  const isTheme = collection === 'hardQuestionThemes';
  const creating = action === 'create';
  const resource = { collection, id: 'standalone-question-work' };
  const when = '2026-11-30T13:00:00.000Z';
  const value: DocumentData = {
    userId: owner, title: isTheme ? 'An owned theme' : 'An ungrouped question', rank: 1000, createdAt: when, updatedAt: when,
    ...(isTheme && { groups: [], bases: [] }),
  };
  const h = documentEngineHarness({ resource, value: creating ? null : value, metadata: creating ? null
    : { protocol: 1, generation: 'existing-question-work', revision: 1, deleted: false },
  }, { editorLeases: lock.leases });
  const tab = h.createBrowser({ recoveryPresence: { hold: () => () => undefined, held: async () => false } });
  const editorId = actionEditorIdentity('tab', resource, 'question-action-opening', action);
  tab.engine.setOwner(owner);
  tab.engine.setOnline(false);
  try {
    const editor = creating ? await tab.engine.createEditor(resource, editorId)
      : await tab.engine.openEditor(resource, editorId, { signal: new AbortController().signal, actionOpening: 'delete' });
    if (creating) await editor.commit(() => value);
    else await editor.remove();
    editor.close({ flush: false });
    const [queued] = await h.commits.list(owner);
    expect(queued).toMatchObject({ editorId, value: creating ? value : null });
    expect(await h.checkpoints.read(owner, editorId)).toBeDefined();
    expect(h.transport.send).not.toHaveBeenCalled();

    tab.engine.setOnline(true);
    await tab.engine.retry();
    await waitFor(async () => expect(await h.commits.list(owner)).toEqual([]));
    expect(h.server).toMatchObject({ value: creating ? value : null, metadata: { revision: creating ? 1 : 2, deleted: !creating } });
    expect(h.transport.send).toHaveBeenCalledTimes(1);
    expect(h.transport.send).toHaveBeenCalledWith(expect.objectContaining({ operationId: queued.id, kind: action,
      ...(!creating && { generation: 'existing-question-work' }),
    }));
    expect(await h.checkpoints.read(owner, editorId)).toBeUndefined();
    expect(h.storage.rows.has(active(editorId))).toBe(false);
    expect(h.storage.rows.has(generation(editorId))).toBe(false);
  } finally { tab.dispose(); }
});

it.each(['rank', 'groups'] as const)('retires the theme %s update after delivering its original request', async field => {
  const lock = locksByDocument();
  const resource = { collection: 'hardQuestionThemes', id: 'editable-theme' };
  const when = '2026-11-30T13:00:00.000Z';
  const original: DocumentData = { userId: owner, title: 'The theme', intro: 'Earlier words', rank: 2000,
    groups: [], bases: [], createdAt: when, updatedAt: when };
  const value: DocumentData = { ...original, ...(field === 'rank' ? { rank: 500 } : { groups: [{ id: 'new-group', title: 'An authored group' }] }) };
  const h = documentEngineHarness({ resource, value: original, metadata: { protocol: 1, generation: 'old-theme', revision: 1, deleted: false },
  }, { editorLeases: lock.leases });
  const tab = h.createBrowser({ recoveryPresence: { hold: () => () => undefined, held: async () => false } });
  const editorId = actionEditorIdentity('tab', resource, 'theme-update-opening', 'update');
  tab.engine.setOwner(owner);
  tab.engine.setOnline(false);
  try {
    const editor = await tab.engine.openEditor(resource, editorId, { signal: new AbortController().signal, actionOpening: 'update' });
    await editor.commit(() => value);
    editor.close({ flush: false });
    const [queued] = await h.commits.list(owner);
    expect(queued).toMatchObject({ editorId, value });
    expect(await h.checkpoints.read(owner, editorId)).toBeDefined();
    expect(h.transport.send).not.toHaveBeenCalled();

    tab.engine.setOnline(true);
    await tab.engine.retry();
    await waitFor(async () => expect(await h.commits.list(owner)).toEqual([]));
    expect(h.server).toMatchObject({ value, metadata: { generation: 'old-theme', revision: 2, deleted: false } });
    expect(h.transport.send).toHaveBeenCalledTimes(1);
    expect(h.transport.send).toHaveBeenCalledWith(expect.objectContaining({ operationId: queued.id, kind: 'update',
      changes: expect.arrayContaining([expect.objectContaining({ path: [field] })]),
    }));
    expect(await h.checkpoints.read(owner, editorId)).toBeUndefined();
    expect(h.storage.rows.has(active(editorId))).toBe(false);
    expect(h.storage.rows.has(generation(editorId))).toBe(false);
  } finally { tab.dispose(); }
});

it.each(['themeId', 'rank'] as const)('retires an ordinary question %s update after delivering its original request', async field => {
  const lock = locksByDocument();
  const resource = { collection: 'hardQuestions', id: 'movable-question' };
  const when = '2026-11-30T13:00:00.000Z';
  const original: DocumentData = { userId: owner, title: 'The existing question', short: 'The short answer',
    detail: 'The full answer stays exactly as written.', rank: 2000, createdAt: when, updatedAt: when };
  const value: DocumentData = { ...original, ...(field === 'themeId' ? { themeId: 'chosen-theme' } : { rank: 500 }) };
  const h = documentEngineHarness({ resource, value: original, metadata: { protocol: 1, generation: 'old-question', revision: 1, deleted: false },
  }, { editorLeases: lock.leases });
  const tab = h.createBrowser({ recoveryPresence: { hold: () => () => undefined, held: async () => false } });
  const editorId = actionEditorIdentity('tab', resource, 'question-update-opening', 'update');
  tab.engine.setOwner(owner);
  tab.engine.setOnline(false);
  try {
    const editor = await tab.engine.openEditor(resource, editorId, { signal: new AbortController().signal, actionOpening: 'update' });
    await editor.commit(() => value, { kind: 'document-metadata', time: null, ...(field === 'themeId' && {
      hardQuestionPlacementOpening: { place: { themeId: null, groupId: null, rank: 2000 }, observedRevision: 1 },
    }) });
    editor.close({ flush: false });
    const [queued] = await h.commits.list(owner);
    expect(queued).toMatchObject({ editorId, value });
    expect(await h.checkpoints.read(owner, editorId)).toBeDefined();
    expect(h.transport.send).not.toHaveBeenCalled();

    tab.engine.setOnline(true);
    await tab.engine.retry();
    await waitFor(async () => expect(await h.commits.list(owner)).toEqual([]));
    expect(h.server).toMatchObject({ value, metadata: { generation: 'old-question', revision: 2, deleted: false } });
    expect(h.transport.send).toHaveBeenCalledTimes(1);
    expect(h.transport.send).toHaveBeenCalledWith(expect.objectContaining({
      operationId: queued.id, kind: 'update',
      changes: expect.arrayContaining([expect.objectContaining({ path: [field] })]),
      ...(field === 'themeId' && { hardQuestionPlacement: {
        before: { themeId: null, groupId: null, rank: 2000 },
        after: { themeId: 'chosen-theme', groupId: null, rank: 2000 },
        observedRevision: 1, time: null,
      } }),
    }));
    expect(await h.checkpoints.read(owner, editorId)).toBeUndefined();
    expect(h.storage.rows.has(active(editorId))).toBe(false);
    expect(h.storage.rows.has(generation(editorId))).toBe(false);
  } finally { tab.dispose(); }
});

it.each(['meaning', 'choice', 'not'] as const)(
  'retains an offline occasion search %s fact until delivery and retires its editor opening',
  async source => {
    const lock = locksByDocument();
    const resource = { collection: 'occasionWords', id: 'learned-' + source };
    const when = '2026-11-30T13:00:00.000Z';
    const value = { userId: owner, words: [], topics: ['peace'], source, asked: 'search-line-id',
      askedAt: when, createdAt: when, updatedAt: when };
    const h = documentEngineHarness({ resource, value: null, metadata: null }, { editorLeases: lock.leases });
    const tab = h.createBrowser({ recoveryPresence: { hold: () => () => undefined, held: async () => false } });
    const editorId = actionEditorIdentity('tab', resource, 'occasion-word-opening', 'create');
    tab.engine.setOwner(owner);
    tab.engine.setOnline(false);
    try {
      const editor = await tab.engine.createEditor(resource, editorId);
      await editor.commit(() => value);
      editor.close({ flush: false });

      const [queued] = await h.commits.list(owner);
      expect(queued).toMatchObject({ editorId, value });
      expect(await h.checkpoints.read(owner, editorId)).toBeDefined();
      expect(h.transport.send).not.toHaveBeenCalled();

      tab.engine.setOnline(true);
      await tab.engine.retry();
      await waitFor(async () => expect(await h.commits.list(owner)).toEqual([]));
      expect(h.server).toMatchObject({ value, metadata: { revision: 1, deleted: false } });
      expect(h.transport.send).toHaveBeenCalledTimes(1);
      expect(h.transport.send).toHaveBeenCalledWith(expect.objectContaining({ operationId: queued.id, kind: 'create' }));
      expect(await h.checkpoints.read(owner, editorId)).toBeUndefined();
      expect(h.storage.rows.has(active(editorId))).toBe(false);
      expect(h.storage.rows.has(generation(editorId))).toBe(false);
    } finally { tab.dispose(); }
  },
);

it('delivers a leased prayer deletion after the earlier leased write on another opening', async () => {
  const lock = locksByDocument();
  const resource = { collection: 'prayerRequests', id: 'existing-prayer' };
  const timestamp = '2026-11-29T00:00:00.000Z';
  const prayer = { userId: owner, title: 'Keep the earlier prayer until Delete delivers',
    status: 'active', updates: [], createdAt: timestamp, updatedAt: timestamp };
  const h = documentEngineHarness({ resource, value: prayer,
    metadata: { protocol: 1, generation: 'original-prayer', revision: 1, deleted: false },
  }, { editorLeases: lock.leases });
  const first = h.createBrowser({ recoveryPresence: { hold: () => () => undefined, held: async () => false } });
  first.engine.setOwner(owner);
  first.engine.setOnline(false);
  const updateId = actionEditorIdentity('first-tab', resource, 'prayer-update', 'update');
  const deleteId = actionEditorIdentity('first-tab', resource, 'prayer-delete', 'delete');
  try {
    const update = await first.engine.openEditor(resource, updateId, { actionOpening: 'update', signal: new AbortController().signal });
    await update.commit(current => ({ ...current!, description: 'Captured before Delete' }));
    update.close({ flush: false });
    const deletion = await first.engine.openEditor(resource, deleteId, { actionOpening: 'delete', signal: new AbortController().signal });
    await deletion.remove();
    deletion.close({ flush: false });
    const queued = await h.commits.list(owner);
    expect(queued.find(request => request.editorId === deleteId)?.predecessor)
      .toBe(queued.find(request => request.editorId === updateId)?.id);
    expect(h.transport.send).not.toHaveBeenCalled();
  } finally { first.dispose(); }

  const reopened = h.createBrowser({ recoveryPresence: { hold: () => () => undefined, held: async () => false } });
  reopened.engine.setOnline(false);
  reopened.engine.setOwner(owner);
  try {
    reopened.engine.setOnline(true);
    await reopened.engine.retry();
    await waitFor(async () => expect(await h.commits.list(owner)).toEqual([]));
    const sent = jest.mocked(h.transport.send).mock.calls.map(([command]) => command);
    expect(sent.map(command => command.kind)).toEqual(['update', 'delete']);
    expect(sent[0]).toMatchObject({ changes: [{ path: ['description'], after: { exists: true, value: 'Captured before Delete' } }] });
    expect(sent[1]).toMatchObject({ generation: 'original-prayer' });
    expect(h.server).toMatchObject({ value: null, metadata: { revision: 3, deleted: true } });
    for (const editorId of [updateId, deleteId]) {
      expect(h.storage.rows.has(active(editorId))).toBe(false);
      expect(h.storage.rows.has(generation(editorId))).toBe(false);
    }
  } finally { reopened.dispose(); }
});

it('reclaims only a clean writer whose actual lease is released', async () => {
  const lock = locksByDocument();
  const commits = createIndexedDbCommitStore(undefined, lock.leases);
  const ids = ['dead', 'live', 'legacy', 'other'].map(opening);
  const [dead, live, legacy, other] = ids;
  await commits.activateOrdinaryEditor!(owner, dead);
  await commits.activateOrdinaryEditor!(owner, live);
  storage.rows.set(active(legacy), true);
  storage.rows.set(active(other, 'elsewhere'), { lease: 'other-owner' });
  for (const id of [dead, live, legacy]) storage.rows.set(generation(id), { through: 1 });
  storage.rows.set(generation(other, 'elsewhere'), { through: 1 });
  expect(lock.isHeld(leaseId(dead))).toBe(true);
  expect(lock.crash(leaseId(dead))).toBe(true);

  await collectAbandonedOrdinaryEditors(owner, lock.leases);

  expect(storage.rows.has(active(dead))).toBe(false);
  expect(storage.rows.has(generation(dead))).toBe(false);
  expect(lock.isHeld(leaseId(live))).toBe(true);
  expect(storage.rows.has(generation(live))).toBe(true);
  expect(storage.rows.get(active(legacy))).toBe(true);
  expect(storage.rows.has(generation(legacy))).toBe(true);
  expect(storage.rows.has(active(other, 'elsewhere'))).toBe(true);
  expect(storage.rows.has(generation(other, 'elsewhere'))).toBe(true);
  await expect(commits.create(request(dead))).rejects.toMatchObject({ code: 'commit-editor-closed' });
  await expect(commits.create(request(live, 2))).resolves.toMatchObject({ editorId: live });
  await commits.retireOrdinaryEditor!(owner, live);
});

it('leaves a recoverable raw checkpoint, a queued request and their original replay guards', async () => {
  const lock = locksByDocument();
  const commits = createIndexedDbCommitStore(undefined, lock.leases);
  const withCheckpoint = opening('draft');
  const withRequest = opening('queue');
  await commits.activateOrdinaryEditor!(owner, withCheckpoint);
  await commits.activateOrdinaryEditor!(owner, withRequest);
  for (const id of [withCheckpoint, withRequest]) storage.rows.set(generation(id), { through: 1 });
  const checkpoint = JSON.stringify(checkpointKey(owner, withCheckpoint));
  const draft = { durable: 'words that must remain reachable' };
  storage.rows.set(checkpoint, draft);
  const pending = await commits.create(request(withRequest, 2));
  lock.crash(leaseId(withCheckpoint));
  lock.crash(leaseId(withRequest));

  await collectAbandonedOrdinaryEditors(owner, lock.leases);

  for (const id of [withCheckpoint, withRequest]) {
    expect(storage.rows.has(active(id))).toBe(true);
    expect(storage.rows.get(generation(id))).toEqual({ through: 1 });
  }
  expect(storage.rows.get(checkpoint)).toEqual(draft);
  expect(await commits.list(owner)).toMatchObject([pending]);
});

it('retains a live lease through a failed closing transaction and releases it after retry', async () => {
  const lock = locksByDocument();
  const commits = createIndexedDbCommitStore(undefined, lock.leases);
  const id = opening('retry-closing');
  await commits.activateOrdinaryEditor!(owner, id);
  const lease = leaseId(id);
  storage.rows.set(generation(id), { through: 1 });
  storage.writeFailureFor = (key, value) => JSON.stringify(key) === active(id) && value === undefined;

  await expect(commits.retireOrdinaryEditor!(owner, id)).rejects.toThrow();
  expect(lock.isHeld(lease)).toBe(true);
  await collectAbandonedOrdinaryEditors(owner, lock.leases);
  expect(storage.rows.get(generation(id))).toEqual({ through: 1 });

  storage.writeFailureFor = undefined;
  await commits.retireOrdinaryEditor!(owner, id);
  expect(lock.isHeld(lease)).toBe(false);
  expect(storage.rows.has(active(id))).toBe(false);
  expect(storage.rows.has(generation(id))).toBe(false);
});

it('keeps the writing lease until a live tab can retry its failed closing save', async () => {
  const lock = locksByDocument();
  const h = documentEngineHarness({
    ...original, metadata: { protocol: 1, generation: 'note-generation', revision: 1, deleted: false },
  }, { editorLeases: lock.leases });
  storage = h.storage;
  const tab = h.createBrowser();
  const id = opening('tab-with-close-retry');
  tab.engine.setOwner(owner);
  tab.engine.setOnline(true);
  try {
    const editor = await tab.engine.openEditor(resource, id);
    await editor.commit(value => ({ ...value!, content: 'Earlier confirmed words' }));
    await tab.engine.retry(resource);
    await waitFor(() => expect(h.server.value?.content).toBe('Earlier confirmed words'));
    await waitFor(() => expect(storage.rows.has(generation(id))).toBe(true));
    const lease = leaseId(id);
    tab.engine.setOnline(false);
    const latest = 'Words entered just before the tab left its editor';
    storage.writeFailureFor = key => Array.isArray(key) && key[2] === id && ['checkpoint', 'request'].includes(key[0]);
    await expect(editor.edit({ ...h.server.value!, content: latest })).rejects.toThrow();
    editor.close({ flush: true });
    await settleEngine(); await settleEngine();
    expect(await h.commits.list(owner)).toEqual([]);
    expect(h.server.value?.content).toBe('Earlier confirmed words');
    expect(lock.isHeld(lease)).toBe(true);
    const collector = jest.fn(lock.leases.runIfFree);
    await collectAbandonedOrdinaryEditors(owner, { runIfFree: collector });
    expect(collector).toHaveBeenCalledWith(lease, expect.any(Function));
    expect(storage.rows.has(active(id))).toBe(true);

    storage.writeFailureFor = undefined;
    tab.engine.setOnline(true);
    await tab.engine.retry(resource);
    await waitFor(() => expect(h.server.value?.content).toBe(latest));
    await waitFor(() => expect(storage.rows.has(active(id))).toBe(false));
    expect(lock.isHeld(lease)).toBe(false);
  } finally { storage.writeFailureFor = undefined; tab.dispose(); }
});

it('holds parent admission for a manual Save invoked while a native stage is finishing', async () => {
  const lock = locksByDocument();
  const h = documentEngineHarness({
    ...original, metadata: { protocol: 1, generation: 'note-generation', revision: 1, deleted: false },
  }, { editorLeases: lock.leases });
  storage = h.storage;
  const tab = h.createBrowser();
  tab.engine.setOwner(owner); tab.engine.setOnline(false);
  const id = opening('manual-save-and-leave');
  const scope = retirableManualScopeIdentity(id, 'content');
  const key = JSON.stringify(manualStorageKey(owner, scope));
  let held = false;
  try {
    const editor = await tab.engine.openEditor(resource, id);
    const form = editor.form('content', [['content']]);
    await form.begin();
    expect(form.getState()?.record.scopeId).toBe(scope);
    storage.holdCompletionAfterCommit = (rows, mode) => {
      const stage = rows.get(key) as { record?: { stage?: { value?: string }[] } } | undefined;
      if (held || mode !== 'readwrite' || stage?.record?.stage?.[0]?.value !== 'Words during close') return false;
      held = true;
      return true;
    };
    const editing = form.update(value => ({ ...value, content: 'Words during close' })).catch(error => error);
    const saving = form.save().catch(error => error);
    await waitFor(() => expect(held).toBe(true));
    editor.close({ flush: false });
    await settleEngine();
    expect(storage.rows.has(active(id))).toBe(true);
    expect(lock.isHeld(leaseId(id))).toBe(true);
    storage.finishCompletion();
    await Promise.all([editing, saving]);
    await waitFor(() => expect(storage.rows.has(active(id))).toBe(false));
    expect(await h.commits.list(owner)).toEqual([expect.objectContaining({
      editorId: scope, value: { ...original.value, content: 'Words during close' },
    })]);
    tab.engine.setOnline(true);
    await tab.engine.retry(resource);
    await waitFor(() => expect(h.server.value?.content).toBe('Words during close'));
    await waitFor(() => expect(storage.rows.has(key)).toBe(false));
    expect(storage.rows.has(generation(scope))).toBe(false);
  } finally {
    storage.holdCompletionAfterCommit = undefined;
    storage.finishCompletion();
    tab.dispose();
  }
});

it('preserves a row changed after discovery and falls back when browser locking fails', async () => {
  const unavailable = { request: jest.fn(async () => { throw new Error('browser cannot acquire'); }) };
  const leases = createOrdinaryEditorLeases(unavailable as unknown as Pick<LockManager, 'request'>)!;
  const commits = createIndexedDbCommitStore(undefined, leases);
  const id = opening('unknown');
  await commits.activateOrdinaryEditor!(owner, id);
  expect(storage.rows.get(active(id))).toBe(true);
  storage.rows.set(active(id), { lease: 'first' });
  storage.rows.set(generation(id), { through: 1 });
  await collectAbandonedOrdinaryEditors(owner, leases);
  expect(storage.rows.get(active(id))).toEqual({ lease: 'first' });
  await collectAbandonedOrdinaryEditors(owner, { runIfFree: async (_lease, work) => {
    storage.rows.set(active(id), { lease: 'different' });
    await work();
  } });
  expect(storage.rows.get(active(id))).toEqual({ lease: 'different' });
  expect(storage.rows.get(generation(id))).toEqual({ through: 1 });
});
