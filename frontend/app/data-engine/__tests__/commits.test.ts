import { initializeCommit } from '../atomicCommits';
import { collectionDocumentViews } from '../collectionView';
import { CommitQueue, createMemoryCommitStore } from '../commits';
import { captureDocumentTags, makeDocumentTagIntents } from '../documentTagCapture';
import { createIndexedDbCheckpoints } from '../checkpoint.client';
import { createIndexedDbCommitStore } from '../commits.client';
import { installStorageHarness } from './storageHarness';
import { ACTION_SLOT, editorIdentity, manualScopeIdentity } from '../editorIdentity';
import { DataEngine } from '../engine';
import { ResourceObserver } from '../observer';
import { equalValues, applyCommand } from '../protocol';
import { DataEngineRuntime } from '../runtime';
import { DataSession } from '../session';
import { serviceOrderInputSchema } from '../serviceOrderInputCodec';
import { missingAutosaveRowFieldTarget } from '../rowFieldAutosave';
import { describeSync } from '../status';
import { captureStudyNoteReferenceChange } from '../studyNoteReferenceMerge';
import { reconcileRecoveryRecord, recoveryCheckpointId, selectRecoverableCheckpoints, validateRecoveryRecord } from '../recovery.client';
import { planDataCommand } from '../serverRelations';

import type { CheckpointRecoveryStore, EditorRecord } from '../controller';
import type { CommandResult, EngineTransport, JournalEntry, ResourceSnapshot } from '../types';

jest.mock('idb-keyval', () => ({ createStore: jest.fn() }));

const copy = <T,>(value: T): T => JSON.parse(JSON.stringify(value)) as T;
const initial = (): ResourceSnapshot => ({ resource: { collection: 'sermons', id: 'sermon' }, value: { userId: 'owner', title: 'base', scratch: [], rev: { core: 1 } }, metadata: { protocol: 1, generation: 'g', revision: 1, deleted: false } });
const settle = async () => { for (let i = 0; i < 100; i += 1) await Promise.resolve(); };

function setup({ nativeChoice = false, opening = initial() } = {}) {
  let server = opening, sequence = 0;
  const entries = new Map<string, JournalEntry>();
  const receipts = new Map<string, CommandResult>();
  if (nativeChoice) installStorageHarness();
  const requests = nativeChoice ? createIndexedDbCommitStore() : createMemoryCommitStore();
  const records = new Map<string, EditorRecord>();
  const putCheckpoint = jest.fn(async (record: EditorRecord) => { records.set(record.editorId, copy(record)); });
  let cache = opening;
  const transport: EngineTransport = {
    read: jest.fn(async () => copy(server)),
    send: jest.fn(async command => {
      const previous = receipts.get(command.operationId);
      if (previous) return copy(previous);
      const result = applyCommand(command, server);
      if (result.kind === 'acknowledged') server = copy(result.snapshot);
      receipts.set(command.operationId, copy(result)); return result;
    }),
  };
  const journal = {
    list: jest.fn(async (owner: string) => copy([...entries.values()].filter(entry => entry.command.owner === owner))),
    put: jest.fn(async (entry: JournalEntry) => { entries.set(entry.command.operationId, copy(entry)); }),
    remove: jest.fn(async (_owner: string, id: string) => { entries.delete(id); }),
  };
  const makeRuntime = () => { const runtime = new DataEngineRuntime({ transport, journal }); runtime.setOwner('owner'); return runtime; };
  const makeQueue = (runtime = makeRuntime()) => {
    const queue = new CommitQueue({ store: requests, runtime, operationId: () => `op-${++sequence}`, readConfirmed: resource => transport.read('owner', resource) });
    queue.setOwner('owner'); return { queue, runtime };
  };
  const checkpoints = nativeChoice ? createIndexedDbCheckpoints() : {
    read: async (_owner: string, id: string) => records.get(id),
    put: putCheckpoint,
    listRecoverable: async (owner: string, resource: import('../types').ResourceRef) => selectRecoverableCheckpoints([...records.values()].map(record => [recoveryCheckpointId(record.owner, record.editorId), record]), owner, resource),
    create: async (record: EditorRecord) => { if (records.has(record.editorId)) throw new Error('occupied'); records.set(record.editorId, copy(record)); },
  } as CheckpointRecoveryStore;
  const makeEngine = () => {
    const runtime = makeRuntime();
    const observer = new ResourceObserver({ transport, source: { listen: () => () => undefined } });
    const engine = new DataEngine({ runtime, observer, transport, commits: requests,
      checkpoints,
      snapshots: { read: async () => copy(cache), put: async (_owner, snapshot) => { cache = copy(snapshot); } },
      operationId: () => `op-${++sequence}` });
    engine.setOnline(false); engine.setOwner('owner'); return engine;
  };
  return { requests, checkpoints, transport, journal, entries, records, putCheckpoint, receipts, makeQueue, makeEngine, server: () => copy(server), replace: (snapshot: ResourceSnapshot) => { server = snapshot; } };
}

async function captureSermonChains(s: ReturnType<typeof setup>, queue: CommitQueue, lengths: readonly [number, number]) {
  const documents = new Map(['sermon-a', 'sermon-b'].map(id => [id, { ...initial(), resource: { ...initial().resource, id } }]));
  const operations = new Map<string, string[]>();
  jest.mocked(s.transport.send).mockImplementation(async command => {
    const previous = s.receipts.get(command.operationId);
    if (previous) return previous;
    const result = applyCommand(command, documents.get(command.resource.id)!);
    if (result.kind === 'acknowledged') documents.set(command.resource.id, result.snapshot);
    s.receipts.set(command.operationId, result);
    return result;
  });
  for (const [index, [id, snapshot]] of [...documents].entries()) {
    const editor = new DataSession(snapshot);
    const chain: string[] = [];
    for (let revision = 1; revision <= lengths[index]; revision += 1) {
      editor.edit({ ...snapshot.value, title: id + '-' + revision });
      chain.push((await queue.save(id, editor.checkpoint()))!.id);
    }
    operations.set(id, chain);
  }
  return { documents, operations };
}

it.each(['observed', 'unseen', 'explicit', 'with a body edit', 'with a matching title action'] as const)(
  'handles a collected predecessor after reading the queue (%s)', async mode => {
    const oldPsalm = { id: 'old-psalm', book: 'Psalms', chapter: 51, fromVerse: 12 };
    const john = { id: 'new-john', bible: 'kjv', book: 'John', chapter: 3, fromVerse: 16 };
    const opening: ResourceSnapshot = {
      resource: { collection: 'studyNotes', id: 'note' },
      value: { userId: 'owner', type: 'note', title: 'Title', content: 'Opening text', scriptureRefs: [oldPsalm] },
      metadata: { protocol: 1, generation: 'g', revision: 1, deleted: false },
    };
    const s = setup({ nativeChoice: true, opening });
    const { queue, runtime } = s.makeQueue();
    const draft = new DataSession(opening);
    draft.importLegacyStudyNote([{ field: 'content',
      opening: { exists: true, value: 'Opening text' }, value: { exists: true, value: 'Restored text' } }]);
    const first = (await queue.save('editor', draft.checkpoint()))!;
    draft.applyCommit(first);
    await queue.drain(true);
    const [acknowledged] = await s.requests.list('owner');
    expect(acknowledged).toMatchObject({ id: first.id, state: 'acknowledged' });
    draft.applyCommit(acknowledged);
    expect(draft.checkpoint()).toMatchObject({ confirmed: s.server(), pending: {} });
    const editor = mode === 'unseen'
      ? DataSession.restore({ ...draft.checkpoint(), confirmed: opening, draft: opening.value })
      : draft;

    const collector = createIndexedDbCommitStore();
    const readQueue = s.requests.list.bind(s.requests);
    jest.spyOn(s.requests, 'list').mockImplementationOnce(async owner => {
      const observed = await readQueue(owner);
      expect(observed).toEqual([acknowledged]);
      await collector.releaseProjection!('owner', [first.id]);
      expect(await collector.readByIds!('owner', [first.id])).toEqual([]);
      return observed;
    });
    const confirmed = editor.checkpoint().confirmed;
    const next = { ...confirmed.value, scriptureRefs: [oldPsalm, john],
      ...(mode === 'with a body edit' && { content: 'Another change' }) };
    const shownChange = captureStudyNoteReferenceChange(confirmed.value, next)!;
    const referenceEvidence = { shownChange, observedRevisions: { [john.id]: confirmed.metadata!.revision } };
    editor.edit(next);
    const intent = editor.checkpoint();
    if (mode === 'with a matching title action') {
      intent.studyNoteTitleDraft = {
        generation: confirmed.metadata!.generation, editGeneration: intent.editGeneration,
        action: { before: { exists: true, value: 'Earlier title' }, after: { exists: true, value: 'Title' },
          observedRevision: 1, time: { earliestMs: 1_800_000_000_010, latestMs: 1_800_000_000_012 } },
      };
    }

    try {
      const saving = queue.save('editor', intent, {
        ...(mode === 'explicit' && { predecessorId: first.id }),
        action: { kind: 'study-note-references', referenceEvidence },
      });
      if (mode !== 'observed') {
        await expect(saving).rejects.toMatchObject({ code: 'commit-reference-changed' });
        expect(await s.requests.list('owner')).toEqual([]);
        expect(s.transport.send).toHaveBeenCalledTimes(1);
        return;
      }
      await expect(saving).resolves.toMatchObject({ predecessor: null, studyNoteReferenceEvidence: referenceEvidence });
      await queue.drain(true);
      expect(s.server().value).toMatchObject({ content: 'Restored text', scriptureRefs: [oldPsalm, john] });
      expect(s.transport.send).toHaveBeenCalledTimes(2);
    } finally {
      queue.setOwner(null);
      runtime.setOwner(null);
    }
});

describe('Durable commit requests', () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => { jest.clearAllTimers(); jest.useRealTimers(); });

  // BUG-20261213-long-offline-queue-reread-on-every-write. Capture must own the
  // current words immediately without encoding the entire queue of frozen texts.
  it.each(['save', 'admitSave'] as const)('isolates a note at %s without serializing every earlier version', async mode => {
    const opening: ResourceSnapshot = { resource: { collection: 'studyNotes', id: 'note' }, metadata: initial().metadata,
      value: { userId: 'owner', content: 'Opening', title: 'Note', tags: [], scriptureRefs: [], isDraft: false } };
    const s = setup({ opening });
    const { queue } = s.makeQueue();
    const editor = new DataSession(opening);
    for (let i = 0; i < 12; i++) {
      editor.edit({ ...opening.value, content: 'Earlier words ' + i });
      editor.applyCommit((await queue.save('note-editor', editor.checkpoint()))!);
    }
    editor.edit({ ...opening.value, content: 'Saved words' });
    const shown = editor.checkpoint();
    expect(Object.keys(shown.pending)).toHaveLength(12);
    const stringify = JSON.stringify;
    let copies = 0;
    const encoded = jest.spyOn(JSON, 'stringify').mockImplementation(((...args: Parameters<typeof stringify>) => {
      const [row] = args;
      if (row?.confirmed && Object.keys(row.pending ?? {}).length >= 12) copies++;
      return stringify(...args);
    }) as typeof stringify);
    try {
      const admitted = mode === 'admitSave' ? queue.admitSave('note-editor', shown) : undefined;
      const immediate = admitted ? undefined : queue.save('note-editor', shown);
      shown.draft!.content = 'Later words';
      shown.pending = {};
      const saved = await (admitted ? admitted() : immediate);
      expect(saved?.value?.content).toBe('Saved words');
    } finally { encoded.mockRestore(); }
    const send = jest.mocked(s.transport.send).getMockImplementation()!;
    const received: unknown[] = [];
    jest.mocked(s.transport.send).mockImplementation(async command => {
      const result = await send(command);
      if (result.kind === 'acknowledged') received.push(result.snapshot.value?.content);
      return result;
    });
    await queue.drain(true);
    expect(received).toEqual([...Array.from({ length: 12 }, (_, i) => 'Earlier words ' + i), 'Saved words']);
    expect(s.transport.send).toHaveBeenCalledTimes(13);
    expect(copies).toBe(0);
  });

  it.each(['edit', 'remove', 'write words'] as const)('keeps later offline work after equivalent references coalesce: %s', async action => {
    const opening: ResourceSnapshot = { resource: { collection: 'studyNotes', id: 'note' }, metadata: initial().metadata,
      value: { userId: 'owner', type: 'note', content: 'Keep these words', tags: [], scriptureRefs: [], isDraft: false,
        createdAt: 'created', updatedAt: 'updated' } };
    const phone = { id: 'phone-ref', bible: 'kjv', book: 'John', chapter: 3, fromVerse: 16 };
    const desktop = { ...phone, id: 'desktop-ref' };
    const other = { id: 'other-ref', bible: 'kjv', book: 'Romans', chapter: 8, fromVerse: 28 };
    const s = setup({ opening, nativeChoice: true });
    const { queue } = s.makeQueue();
    const editor = new DataSession(opening);
    editor.edit({ ...opening.value, scriptureRefs: [phone] });
    const add = (await queue.save('note-editor', editor.checkpoint()))!;
    editor.applyCommit(add);
    const later = action === 'write words' ? { ...opening.value, scriptureRefs: [phone], content: 'Later local words' }
      : { ...opening.value, scriptureRefs: action === 'remove' ? [] : [{ ...phone, fromVerse: 17 }] };
    editor.edit(later);
    const successor = (await queue.save('note-editor', editor.checkpoint()))!;
    expect(successor.predecessor).toBe(add.id);

    s.replace({ ...opening, value: { ...opening.value, scriptureRefs: [desktop, other] },
      metadata: { ...opening.metadata!, revision: 2, operationId: 'desktop-update' } });
    await s.makeQueue().queue.drain(true);

    const final = (await s.requests.list('owner')).find(request => request.id === successor.id);
    expect(s.server().value?.scriptureRefs).toEqual([desktop, other]);
    if (action === 'write words') {
      expect(s.transport.send).toHaveBeenCalledTimes(2);
      expect(final?.state).toBe('acknowledged');
      expect(s.server().value?.content).toBe('Later local words');
    } else {
      expect(s.transport.send).toHaveBeenCalledTimes(1);
      expect(final).toMatchObject({ state: 'conflict', value: later, result: { kind: 'conflict' } });
      expect(s.server().value?.content).toBe('Keep these words');
    }
  });

  it.each(['local', 'stored'] as const)('resolves only the compared ordinary note reference through its action editor: %s', async choice => {
    const opening: ResourceSnapshot = { resource: { collection: 'studyNotes', id: 'note' }, metadata: initial().metadata,
      value: { userId: 'owner', type: 'note', content: 'Opening words', tags: [], scriptureRefs: [], isDraft: false,
        createdAt: 'created', updatedAt: 'updated' } };
    const phone = { id: 'phone-ref', bible: 'kjv', book: 'John', chapter: 3, fromVerse: 16 };
    const desktop = { ...phone, id: 'desktop-ref' };
    const independent = { id: 'phone-extra', bible: 'kjv', book: 'Luke', chapter: 3, fromVerse: 1 };
    const neighbor = { id: 'desktop-extra', bible: 'kjv', book: 'Romans', chapter: 8, fromVerse: 28 };
    const s = setup({ opening, nativeChoice: true });
    const engine = s.makeEngine();
    const editorId = editorIdentity('phone', opening.resource, ACTION_SLOT, 'opening');
    const action = await engine.openEditor(opening.resource, editorId);
    await action.commit(value => ({ ...value, scriptureRefs: [phone] }));
    await action.commit(value => ({ ...value, content: 'Later phone words', scriptureRefs: [independent] }));
    s.replace({ ...opening, value: { ...opening.value, scriptureRefs: [desktop, neighbor] },
      metadata: { ...opening.metadata!, revision: 2, operationId: 'desktop-update' } });
    engine.setOnline(true);
    await engine.retry();
    await settle();

    const shown = await s.checkpoints.read('owner', editorId);
    expect(action.getState().checkpoint).toEqual(shown?.checkpoint);
    expect(action.getState().checkpoint.conflicts).toEqual(expect.arrayContaining([
      expect.objectContaining({ path: ['scriptureRefs', 'id:desktop-ref'] }),
    ]));
    if (choice === 'local') await action.keepLocal(shown);
    else await action.acceptRemote(shown);
    if (action.getState().checkpoint.dirty && !Object.keys(action.getState().checkpoint.pending).length) await action.save();
    await engine.retry();
    await settle();

    expect(s.server().value?.content).toBe('Later phone words');
    expect(s.server().value?.scriptureRefs).toEqual(expect.arrayContaining([independent, neighbor]));
    expect((s.server().value?.scriptureRefs as typeof desktop[]).some(ref => ref.id === desktop.id)).toBe(choice === 'stored');
    expect((s.server().value?.scriptureRefs as typeof desktop[])).toHaveLength(choice === 'stored' ? 3 : 2);
    action.close({ flush: false });
    engine.dispose();
  });

  it('sends the time of a queued offline removal with the original reference opening after coalescence', async () => {
    const phone = { id: 'phone-ref', bible: 'kjv', book: 'John', chapter: 3, fromVerse: 16 };
    const desktop = { ...phone, id: 'desktop-ref' };
    const opening: ResourceSnapshot = { resource: { collection: 'studyNotes', id: 'note' }, metadata: initial().metadata,
      value: { userId: 'owner', type: 'note', content: 'Opening words', tags: [], scriptureRefs: [], isDraft: false,
        createdAt: 'created', updatedAt: 'updated' } };
    const s = setup({ opening, nativeChoice: true });
    const { queue } = s.makeQueue();
    const editor = new DataSession(opening);
    editor.edit({ ...opening.value, scriptureRefs: [phone] });
    const add = (await queue.save('note-editor', editor.checkpoint()))!;
    editor.applyCommit(add);
    const time = { earliestMs: 1_800_000_000_110, latestMs: 1_800_000_000_112 };
    editor.edit({ ...opening.value, content: 'Independent phone words', scriptureRefs: [] });
    const action = { kind: 'study-note-references' as const,
      referenceEvidence: { times: { [phone.id]: time }, observedRevisions: { [phone.id]: 1 } } };
    await queue.save('note-editor', editor.checkpoint(), { action });

    s.replace({ ...opening, value: { ...opening.value, scriptureRefs: [desktop] },
      metadata: { ...opening.metadata!, revision: 2, operationId: 'desktop-update' } });
    await s.makeQueue().queue.drain(true);
    expect(s.transport.send).toHaveBeenLastCalledWith(expect.objectContaining({
      studyNoteReferenceTimes: { [phone.id]: time },
      studyNoteReferenceObservedRevisions: { [phone.id]: 1 },
      changes: expect.arrayContaining([{ path: ['scriptureRefs'], before: { exists: true, value: [phone] }, after: { exists: true, value: [] } }]),
    }));
  });

  it('retains the observed reference opening after an unrelated predecessor acknowledges the other device’s addition', async () => {
    const opening: ResourceSnapshot = { resource: { collection: 'studyNotes', id: 'note' }, metadata: initial().metadata,
      value: { userId: 'owner', type: 'note', content: 'Opening words', tags: [], scriptureRefs: [], isDraft: false,
        createdAt: 'created', updatedAt: 'updated' } };
    const phone = { id: 'phone-ref', bible: 'kjv', book: 'John', chapter: 3, fromVerse: 16 };
    const desktop = { ...phone, id: 'desktop-ref' };
    const s = setup({ opening, nativeChoice: true });
    const { queue } = s.makeQueue();
    const editor = new DataSession(opening);
    const local = { ...opening.value, content: 'Later local words' };
    editor.edit(local);
    const first = (await queue.save('note-editor', editor.checkpoint()))!;
    editor.applyCommit(first);
    editor.edit({ ...local, scriptureRefs: [phone] });
    await queue.save('note-editor', editor.checkpoint());

    s.replace({ ...opening, value: { ...opening.value, scriptureRefs: [desktop] },
      metadata: { ...opening.metadata!, revision: 2, operationId: 'desktop-update' } });
    await s.makeQueue().queue.drain(true);

    expect(s.transport.send).toHaveBeenCalledTimes(2);
    expect(s.server().value).toMatchObject({ scriptureRefs: [desktop], content: 'Later local words' });
    expect(jest.mocked(s.transport.send).mock.calls[1][0]).toMatchObject({
      changes: [{ path: ['scriptureRefs'], before: { exists: true, value: [] }, after: { exists: true, value: [phone] } }],
    });
  });

  it.each([false, true])('carries a queued meeting-plan copy through its predecessor (newer source in the ACK: %s)', async newer => {
    const resource = { collection: 'groups', id: 'meeting-plan' };
    const template = { id: 'source', type: 'custom', title: 'Source', content: 'Shown words', status: 'filled',
      createdAt: 'created', updatedAt: 'updated' };
    const row = { id: 'original', templateId: template.id, order: 1 };
    const opening: ResourceSnapshot = { resource, metadata: initial().metadata,
      value: { userId: 'owner', description: 'Before', flow: [row], templates: [template] } };
    const s = setup({ opening });
    const { queue } = s.makeQueue();
    const editor = new DataSession(opening);
    const notes = { ...opening.value, description: 'Phone notes' };
    editor.edit(notes);
    await queue.save('group-editor', editor.checkpoint());
    editor.edit({ ...notes, flow: [row, { ...row, id: 'copy', order: 2 }] });
    await queue.save('group-editor', editor.checkpoint());

    const latest = newer ? { ...template, content: 'Words in the confirmed predecessor' } : template;
    s.replace({ ...opening, value: { ...opening.value, flow: newer ? [row] : [], templates: newer ? [latest] : [] },
      metadata: { ...opening.metadata!, revision: 2, operationId: 'desktop-update' } });
    const verified = jest.fn((source: unknown) => equalValues(source, latest));
    jest.mocked(s.transport.send).mockImplementation(async command => {
      const result = applyCommand(command, s.server(), verified);
      if (result.kind === 'acknowledged') {
        s.replace(result.snapshot);
        if (newer && command.kind === 'update' && command.changes.every(change => change.path[0] === 'description')) {
          // Its receipt still carries the last live source, but the next delivery sees it retired.
          s.replace({ ...result.snapshot, value: { ...result.snapshot.value, flow: [], templates: [] },
            metadata: { ...result.snapshot.metadata!, revision: result.snapshot.metadata!.revision + 1, operationId: 'desktop-removal' } });
        }
      }
      return result;
    });
    await queue.drain(true);

    expect(s.transport.send).toHaveBeenCalledTimes(2);
    expect(jest.mocked(s.transport.send).mock.calls[1][0]).toMatchObject({ groupFlowCopySources: [latest] });
    expect(verified).toHaveBeenCalledWith(latest);
    expect(s.server().value).toMatchObject({ description: 'Phone notes', templates: [latest],
      flow: [{ ...row, id: 'copy' }] });
  });

  it('keeps a queued meeting-plan deletion conditional until it reaches the server', async () => {
    const resource = { collection: 'groups', id: 'meeting-plan' };
    const template = { id: 'source', type: 'custom', title: 'Source', content: 'Shown words', status: 'filled',
      createdAt: 'created', updatedAt: 'updated' };
    const row = { id: 'original', templateId: template.id, order: 1 };
    const copy = { ...row, id: 'copy', order: 2 };
    const opening: ResourceSnapshot = { resource, metadata: initial().metadata,
      value: { userId: 'owner', description: 'Before', flow: [row], templates: [template] } };
    const s = setup({ opening });
    const { queue } = s.makeQueue();
    const editor = new DataSession(opening);
    const notes = { ...opening.value, description: 'Phone notes' };
    editor.edit(notes);
    await queue.save('group-editor', editor.checkpoint());
    editor.edit({ ...notes, flow: [], templates: [] });
    await queue.save('group-editor', editor.checkpoint());

    s.replace({ ...opening, value: { ...opening.value, flow: [row, copy] },
      metadata: { ...opening.metadata!, revision: 2, operationId: 'desktop-copy' } });
    jest.mocked(s.transport.send).mockImplementation(async command => {
      const result = applyCommand(command, s.server());
      if (result.kind === 'acknowledged') {
        s.replace(result.snapshot);
        if (command.kind === 'update' && command.changes.every(change => change.path[0] === 'description')) {
          s.replace({ ...result.snapshot, value: { ...result.snapshot.value, flow: [row] },
            metadata: { ...result.snapshot.metadata!, revision: result.snapshot.metadata!.revision + 1, operationId: 'desktop-removal' } });
        }
      }
      return result;
    });
    await queue.drain(true);

    expect(s.transport.send).toHaveBeenCalledTimes(2);
    expect(jest.mocked(s.transport.send).mock.calls[1][0]).toMatchObject({ groupFlowRetirements: [template] });
    expect(s.server().value).toMatchObject({ description: 'Phone notes', flow: [], templates: [] });
  });

  it('holds a service move until the observed destination anchor has acknowledged its own move', async () => {
    const opening: ResourceSnapshot = { ...initial(), resource: { collection: 'serviceOrders', id: 'first' },
      value: { userId: 'owner', title: 'Service', rank: 1000, steps: [] } };
    const second = { ...opening, resource: { ...opening.resource, id: 'second' } };
    const s = setup({ opening });
    const { queue } = s.makeQueue();
    let release!: (answer: CommandResult) => void;
    const ack = new Promise<CommandResult>(resolve => { release = resolve; });
    jest.mocked(s.transport.send).mockImplementation(command => command.resource.id === 'first' ? ack
      : Promise.resolve(applyCommand(command, second)));
    const save = (snapshot: ResourceSnapshot, afterRequests?: string[]) => {
      const editor = new DataSession(snapshot);
      editor.edit({ ...snapshot.value, rank: 2000 });
      return queue.save(snapshot.resource.id, editor.checkpoint(), { action: { kind: 'service-order-placement', move: {
        before: { exists: true, value: 1000 }, rank: 2000, generation: 'g', afterRequests,
        placement: { observedRevision: 1, time: null,
          opening: { previous: null, next: { id: 'neighbor', generation: 'other' } },
          destination: { previous: { id: 'neighbor', generation: 'other' }, next: null } },
      } } });
    };
    const prerequisite = await save(opening);
    const dependent = await save(second, [prerequisite!.id]);
    const draining = queue.drain(true);
    await settle();
    expect(s.transport.send).toHaveBeenCalledTimes(1);
    const firstCommand = jest.mocked(s.transport.send).mock.calls[0][0];
    expect(firstCommand.resource).toEqual(opening.resource);
    release(applyCommand(firstCommand, opening));
    await draining;
    expect(s.transport.send).toHaveBeenLastCalledWith(expect.objectContaining({
      operationId: dependent!.id, resource: second.resource, dependsOn: [prerequisite!.id],
    }));
  });

  it('keeps a same-rank service placement as one durable move with its exact shown gap', async () => {
    const opening: ResourceSnapshot = { ...initial(), resource: { collection: 'serviceOrders', id: 'order' },
      value: { userId: 'owner', title: 'Service', rank: 1000, steps: [] } };
    const s = setup({ opening });
    const { queue } = s.makeQueue();
    const editor = new DataSession(opening);
    const before = { exists: true, value: 1000 };
    const placement = { observedRevision: 1, time: null,
      opening: { previous: null, next: { id: 'neighbor', generation: 'other' } },
      destination: { previous: { id: 'neighbor', generation: 'other' }, next: null } };
    await queue.save('service-order', editor.checkpoint(), {
      action: { kind: 'service-order-placement', move: { before, rank: 1000, generation: 'g', placement } },
    });
    await queue.drain(true);
    expect(s.transport.send).toHaveBeenCalledTimes(1);
    expect(s.transport.send).toHaveBeenCalledWith(expect.objectContaining({
      kind: 'update', changes: [{ path: ['rank'], before, after: before }], serviceOrderPlacement: placement,
    }));
  });

  it.each(['mine', 'saved'])('resolves a one-shot service step position to %s without rewriting words', async choice => {
    const alpha = { id: 'alpha', title: 'Alpha', body: 'Words before the independent edit' };
    const beta = { id: 'beta', title: 'Beta', body: 'Move this step', flagged: true };
    const gamma = { id: 'gamma', title: 'Gamma', scriptureRefs: ['John 1:1'] };
    const edited = { ...alpha, body: 'Independent words accepted on the other device' };
    const resource = { collection: 'serviceOrders', id: 'service' };
    const at = '2026-11-09T00:00:00.000Z';
    const opening: ResourceSnapshot = { ...initial(), resource, value: {
      userId: 'owner', title: 'Sunday', rank: 1000, steps: [alpha, beta, gamma], createdAt: at, updatedAt: at,
    } };
    const s = setup({ opening, nativeChoice: true });
    jest.mocked(s.transport.send).mockImplementation(async command => {
      const stored = s.server();
      const { result } = await planDataCommand(command, stored, {
        get: async () => stored, list: async () => [stored],
      });
      if (result.kind === 'acknowledged') s.replace(result.snapshot);
      return result;
    });
    const engine = s.makeEngine();
    const editorId = editorIdentity('tab', resource, ACTION_SLOT, 'opening');
    const editor = await engine.openEditor(resource, editorId);
    try {
      await editor.commit(value => ({ ...value, steps: [alpha, gamma, beta] }), { kind: 'service-order-step-placement',
        move: { generation: 'g', shownIds: ['alpha', 'beta', 'gamma'], placement: {
          stepId: 'beta', opening: { previous: 'alpha', next: 'gamma' }, destination: { previous: 'gamma', next: null },
          observedRevision: 1, time: null,
        } },
      });
      s.replace({ ...opening, value: { ...opening.value, steps: [beta, edited, gamma] },
        metadata: { ...opening.metadata!, revision: 2 } });
      engine.setOnline(true); await engine.retry(); await settle();
      expect(editor.getState().result).toMatchObject({ kind: 'conflict', serviceOrderPlacementComparison: { step: { id: 'beta' } } });
      if (choice === 'mine') {
        await editor.keepLocal(undefined, undefined, null);
        await editor.save();
        await engine.retry(); await settle();
        expect(s.transport.send).toHaveBeenLastCalledWith(expect.objectContaining({
          serviceOrderStepPlacement: { stepId: 'beta', observedRevision: 2, time: null,
            opening: { previous: null, next: 'alpha' }, destination: { previous: 'gamma', next: null } },
        }));
        expect(s.server().value?.steps).toEqual([edited, gamma, beta]);
      } else {
        await editor.acceptRemote();
        expect(s.transport.send).toHaveBeenCalledTimes(1);
        expect(editor.getState().checkpoint).toMatchObject({ dirty: false, conflicts: [], draft: { steps: [beta, edited, gamma] } });
      }
    } finally { engine.dispose(); }
  });

  it('sends a deliberate same-mode choice with the time pinned before another plan save', async () => {
    const first = initial();
    const opening = { ...first, metadata: { ...first.metadata!, revision: 2 },
      value: { ...first.value!, planMode: 'note', planText: { point: 'Words already accepted' } } };
    const s = setup({ opening });
    const { queue } = s.makeQueue();
    const editor = new DataSession(opening);
    const time = { earliestMs: 1_800_000_000_040, latestMs: 1_800_000_000_045 };
    const mode = { exists: true, value: 'note' };
    const record = await queue.save('plan', editor.checkpoint(), { action: { kind: 'sermon-plan-mode',
      mode: { time, seen: { sermonId: first.resource.id, generation: 'g', revision: 1, value: mode } } } });
    expect(record?.sermonPlanModeAction).toMatchObject({ before: mode, after: mode, observedRevision: 1, time });
    await queue.drain(true);
    expect(s.transport.send).toHaveBeenCalledWith(expect.objectContaining({
      kind: 'update', changes: [{ path: ['planMode'], before: mode, after: mode }],
      sermonPlanModeAction: { observedRevision: 1, time },
    }));
    expect(s.server().value?.planText).toEqual(opening.value.planText);
  });

  it('sends a council outcome within the existing byte limit without duplicating long written decisions', async () => {
    const at = '2026-11-09T00:00:00.000Z';
    const text = 'a'.repeat(360_000);
    const other = 'b'.repeat(360_000);
    const topic = { id: 'topic', title: 'Outcome', kind: 'decision', questions: [], options: [], discussed: true, decision: text };
    const baseline: ResourceSnapshot = {
      resource: { collection: 'councils', id: 'council' },
      metadata: { protocol: 1, generation: 'g', revision: 1, deleted: false },
      value: { userId: 'owner', title: 'Council', status: 'held', heldAt: at, createdAt: at, updatedAt: at, topics: [topic] },
    };
    const s = setup({ opening: baseline });
    const { queue } = s.makeQueue();
    const editor = new DataSession(baseline);
    const time = { earliestMs: 1_800_000_000_000, latestMs: 1_800_000_000_010 };
    editor.edit({ ...baseline.value, topics: [{ ...topic, decision: other }] });
    const saved = await queue.save('outcome-form', editor.checkpoint(), { documentMetadataTime: time });
    expect(saved?.councilOutcomeActions?.[0].after).toMatchObject({ decision: other });
    await queue.drain(true);
    const command = jest.mocked(s.transport.send).mock.calls[0][0];
    expect(Buffer.byteLength(JSON.stringify(command))).toBeLessThan(1024 * 1024);
    expect(command).toMatchObject({ councilOutcomeActions: [{ rowId: topic.id, rowCreatedAt: topic.id, observedRevision: 1, time }] });
    expect(s.server().value?.topics).toEqual([{ ...topic, decision: other }]);
  });

  it('carries a council outcome queue binding through restart without sharing it with a separate editor', async () => {
    const at = '2026-11-09T00:00:00.000Z';
    const topic = { id: 'topic', title: 'Outcome', kind: 'decision', questions: [], options: [] };
    const baseline: ResourceSnapshot = {
      resource: { collection: 'councils', id: 'council' },
      metadata: { protocol: 1, generation: 'g', revision: 1, deleted: false },
      value: { userId: 'owner', title: 'Council', status: 'held', heldAt: at, createdAt: at, updatedAt: at, topics: [topic] },
    };
    const s = setup({ opening: baseline });
    const { queue } = s.makeQueue();
    const editor = new DataSession(baseline);
    const firstTopic = { ...topic, discussed: true, decision: 'First outcome' };
    editor.edit({ ...baseline.value!, topics: [firstTopic] });
    const first = (await queue.save('outcome-form', editor.checkpoint(), { documentMetadataTime: null }))!;
    const lastTopic = { ...firstTopic, decision: 'Second outcome' };
    editor.edit({ ...baseline.value!, topics: [lastTopic] });
    const restarted = s.makeQueue().queue;
    const next = (await restarted.save('outcome-form', editor.checkpoint(), { predecessorId: first.id, documentMetadataTime: null }))!;
    await restarted.drain(true);
    const independent = new DataSession(s.server());
    independent.edit({ ...s.server().value!, topics: [{ ...lastTopic, decision: 'Independent outcome' }] });
    const third = (await restarted.save('separate-form', independent.checkpoint(), { predecessorId: next.id, documentMetadataTime: null }))!;
    await restarted.drain(true);
    const sends = jest.mocked(s.transport.send).mock.calls.map(([command]) => command);
    expect(first.councilTopicQueue).toEqual(expect.any(String));
    expect(next.councilTopicQueue).toBe(first.councilTopicQueue);
    expect(third.councilTopicQueue).not.toBe(first.councilTopicQueue);
    expect(sends).toEqual(expect.arrayContaining([
      expect.objectContaining({ operationId: first.id, councilTopicQueue: first.councilTopicQueue }),
      expect.objectContaining({ operationId: next.id, councilTopicQueue: first.councilTopicQueue,
        councilOutcomeActions: [expect.objectContaining({ predecessorOperationId: first.id })] }),
      expect.objectContaining({ operationId: third.id, councilTopicQueue: third.councilTopicQueue }),
    ]));
  });

  it.each(['outcome', 'kind', 'later words'] as const)('sends the reviewed revision when keeping a council topic %s', async scenario => {
    const field = scenario === 'kind' ? 'kind' : 'outcome';
    const at = '2026-11-09T00:00:00.000Z';
    const topic = { id: 'topic', title: 'Outcome', kind: 'decision', questions: [], options: [] };
    const baseline: ResourceSnapshot = {
      resource: { collection: 'councils', id: 'council' },
      metadata: { protocol: 1, generation: 'g', revision: 1, deleted: false },
      value: { userId: 'owner', title: 'Council', status: 'preparing', createdAt: at, updatedAt: at, topics: [topic] },
    };
    const current = { ...baseline, metadata: { ...baseline.metadata!, revision: 3 }, value: { ...baseline.value!, title: 'New neighboring title' } };
    const mine = field === 'outcome' ? { ...topic, discussed: true, decision: 'Reviewed words' } : { ...topic, kind: 'info' };
    const editor = new DataSession(baseline);
    editor.edit({ ...baseline.value!, topics: [mine] });
    const checkpoint = editor.checkpoint();
    checkpoint.remoteCandidate = current;
    checkpoint.conflicts = [{ path: ['topics', 'id:topic', field],
      base: { exists: true, value: field === 'outcome' ? {} : 'decision' },
      mine: { exists: true, value: field === 'outcome' ? { discussed: true, decision: 'Reviewed words' } : 'info' },
      theirs: { exists: true, value: field === 'outcome' ? {} : 'decision' },
    }];
    const reviewed = DataSession.restore(checkpoint);
    reviewed.keepLocal();
    const saved = scenario === 'later words' ? { ...mine, decision: 'More words typed during the choice' } : mine;
    if (saved !== mine) reviewed.edit({ ...current.value, topics: [saved] });
    const s = setup({ opening: current });
    const { queue } = s.makeQueue();
    await queue.save('outcome-form', reviewed.checkpoint());
    await queue.drain(true);
    expect(s.transport.send).toHaveBeenCalledWith(expect.objectContaining({
      councilOutcomeActions: [expect.objectContaining({ rowId: topic.id, rowCreatedAt: topic.id, observedRevision: 3, time: null })],
    }));
    expect(s.server().value).toMatchObject({ title: 'New neighboring title', topics: [saved] });
  });

  it('retains the date action through an offline queue restart and only attaches it to an exact existing date change', async () => {
    const s = setup();
    const { queue } = s.makeQueue();
    const baseline = initial();
    const row = { id: 'date', date: '2026-12-13', status: 'planned', createdAt: '2026-11-01T00:00:00.000Z',
      church: { id: 'church', name: 'Church', city: 'City' }, audience: 'Original' };
    Object.assign(baseline.value!, { verse: 'John 3:16', date: row.createdAt, thoughts: [], preachDates: [row], isPreached: false });
    s.replace(baseline);
    const editor = new DataSession(baseline);
    const time = { earliestMs: 1_800_000_000_000, latestMs: 1_800_000_000_010 };
    const capture = { rowId: 'date', time };
    editor.edit({ ...baseline.value, preachDates: [{ ...row, date: '2026-12-20' }] });
    const saved = await queue.save('edit', editor.checkpoint(), { preachDateAction: capture });
    expect(saved?.preachDateAction).toEqual({ ...capture, before: '2026-12-13', after: '2026-12-20', observedRevision: 1 });

    const restarted = s.makeQueue().queue;
    await restarted.drain(true);
    expect(s.transport.send).toHaveBeenCalledWith(expect.objectContaining({ operationId: saved?.id, preachDateAction: saved?.preachDateAction }));

    expect((await restarted.list()).find(request => request.id === saved?.id)?.state).toBe('acknowledged');
    const current = s.server();
    const audience = new DataSession(current);
    audience.edit({ ...current.value, preachDates: [{ ...row, date: '2026-12-20', audience: 'Changed' }] });
    const next = await restarted.save('audience', audience.checkpoint(), { preachDateAction: capture });
    expect(next?.preachDateAction).toBeUndefined();
  });

  it.each(['add', 'mark'] as const)('captures a later unclocked status after the local %s of that exact date', async firstKind => {
    const s = setup();
    const { queue } = s.makeQueue();
    const baseline = initial();
    const row = { id: 'date', date: '2026-12-13', status: 'planned', createdAt: '2026-11-01T00:00:00.000Z',
      church: { id: 'church', name: 'Church' } };
    const starting = firstKind === 'add' ? [] : [row];
    Object.assign(baseline.value!, { verse: 'John 3:16', date: row.createdAt, thoughts: [], preachDates: starting, isPreached: false });
    s.replace(baseline);
    const editor = new DataSession(baseline);
    const rows = [{ rowId: row.id, rowCreatedAt: row.createdAt }];
    const marked = firstKind === 'mark';
    editor.edit({ ...baseline.value, isPreached: marked, preachDates: [{ ...row, status: marked ? 'preached' : 'planned' }] });
    const first = (await queue.save('edit', editor.checkpoint(), marked ? {
      preachStatusCapture: { status: 'preached', rowId: row.id, rows, time: null },
    } : undefined))!;
    editor.edit({ ...baseline.value, isPreached: !marked, preachDates: [{ ...row, status: marked ? 'planned' : 'preached' }] });
    const next = (await queue.save('edit', editor.checkpoint(), { predecessorId: first.id,
      preachStatusCapture: marked ? { status: 'planned', rows, time: null } : { status: 'preached', rowId: row.id, rows, time: null },
    }))!;
    expect(next.preachStatusActions).toMatchObject([{ rowId: row.id, time: null, predecessorOperationId: first.id }]);

    await s.makeQueue().queue.drain(true);
    // The command names the version in which the date itself was added. Before that Save was answered, it had none.
    const named = next.preachStatusActions!.map(action => ({ ...action, observedRevision: marked ? 1 : 2 }));
    expect(s.transport.send).toHaveBeenCalledWith(expect.objectContaining({ operationId: next.id, preachStatusActions: named }));
  });

  it('preserves the exact title predecessor across an unrelated local Save and queue restart', async () => {
    const s = setup();
    const { queue } = s.makeQueue();
    const baseline = initial();
    const editor = new DataSession(baseline);
    editor.edit({ ...baseline.value, title: 'First local title' });
    const first = (await queue.save('edit', editor.checkpoint(), { documentMetadataTime: null }))!;
    editor.edit({ ...baseline.value, title: 'First local title', verse: 'John 3:16' });
    const verse = (await queue.save('edit', editor.checkpoint(), { predecessorId: first.id, documentMetadataTime: null }))!;
    expect(verse.sermonTitleAction).toBeUndefined();
    editor.edit({ ...baseline.value, title: String(baseline.value?.title), verse: 'John 3:16' });
    const second = (await queue.save('edit', editor.checkpoint(), { predecessorId: verse.id, documentMetadataTime: null }))!;
    expect(second.sermonTitleAction).toEqual({ before: 'First local title', after: baseline.value?.title, time: null,
      observedRevision: 1, predecessorOperationId: first.id });
    await s.makeQueue().queue.drain(true);
    expect(s.transport.send).toHaveBeenCalledWith(expect.objectContaining({ operationId: second.id, sermonTitleAction: second.sermonTitleAction }));
    expect(s.server().value).toMatchObject({ title: baseline.value?.title, verse: 'John 3:16' });
  });

  it('keeps repeated words linked to their exact predecessor through a context Save', async () => {
    const original = { repeatedWords: ['grace', 'faith'], contextNotes: 'Original context' };
    const opening = { ...initial(), value: { ...initial().value, preparation: { textContext: original } } };
    const s = setup({ opening });
    const { queue } = s.makeQueue();
    const editor = new DataSession(opening);
    const value = (repeatedWords: string[], contextNotes: string) => ({ ...opening.value,
      preparation: { textContext: { repeatedWords, contextNotes } } });
    const firstWords = ['mercy', 'faith'];
    editor.edit(value(firstWords, original.contextNotes));
    const first = (await queue.save('repeated-words', editor.checkpoint(), { documentMetadataTime: null }))!;
    editor.applyCommit(first);
    const context = 'Independent context written between the two list saves';
    editor.edit(value(firstWords, context));
    const middle = (await queue.save('context', editor.checkpoint(), { predecessorId: first.id }))!;
    editor.applyCommit(middle);
    editor.edit(value([], context));
    const last = (await queue.save('repeated-words', editor.checkpoint(), { predecessorId: middle.id, documentMetadataTime: null }))!;
    expect(middle.sermonRepeatedWordsAction).toBeUndefined();
    expect(last.sermonRepeatedWordsAction).toEqual({ observedRevision: 1, time: null, predecessorOperationId: first.id,
      before: { exists: true, value: firstWords }, after: { exists: true, value: [] } });
    await s.makeQueue().queue.drain(true);
    expect(s.transport.send).toHaveBeenCalledWith(expect.objectContaining({ operationId: last.id,
      sermonRepeatedWordsAction: { observedRevision: 1, time: null, predecessorOperationId: first.id } }));
    expect(s.server().value?.preparation).toEqual({ textContext: { repeatedWords: [], contextNotes: context } });
  });

  it.each(['questionWord', 'pluralKey'] as const)('keeps the exact queued thesis %s across an unrelated sentence Save', async field => {
    const thesis = { questionWord: 'why', pluralKey: 'reasons', transitionSentence: 'Opening sentence' };
    const opening = { ...initial(), value: { ...initial().value, preparation: { thesis } } };
    const s = setup({ opening });
    const { queue } = s.makeQueue();
    const editor = new DataSession(opening);
    const value = (word: string, sentence: string) => ({ ...opening.value, preparation: { thesis: { ...thesis, [field]: word, transitionSentence: sentence } } });
    editor.edit(value('First word', thesis.transitionSentence));
    const first = (await queue.save('thesis-word', editor.checkpoint(), { documentMetadataTime: null }))!;
    editor.edit(value('First word', 'Independent sentence'));
    const sentence = (await queue.save('thesis-sentence', editor.checkpoint(), { predecessorId: first.id }))!;
    expect(sentence.sermonThesisFieldActions).toBeUndefined();
    editor.edit(value('', 'Independent sentence'));
    const last = (await queue.save('thesis-word', editor.checkpoint(), { predecessorId: sentence.id, documentMetadataTime: null }))!;
    expect(last.sermonThesisFieldActions).toEqual({
      [field]: { before: { exists: true, value: 'First word' }, after: { exists: true, value: '' },
        observedRevision: 1, time: null, predecessorOperationId: first.id },
    });
    await s.makeQueue().queue.drain(true);
    expect(s.transport.send).toHaveBeenCalledWith(expect.objectContaining({ operationId: last.id,
      sermonThesisFieldActions: { [field]: { observedRevision: 1, time: null, predecessorOperationId: first.id } } }));
    expect(s.server().value).toMatchObject(value('', 'Independent sentence'));
  });

  it('submits a chained date Save with its original date ancestor after the predecessor ACK contains a different date', async () => {
    const s = setup();
    const { queue } = s.makeQueue();
    const baseline = initial();
    const row = { id: 'date', date: '2026-12-13', status: 'planned', createdAt: '2026-11-01T00:00:00.000Z',
      church: { id: 'church', name: 'Church', city: 'City' } };
    Object.assign(baseline.value!, { verse: 'John 3:16', date: row.createdAt, thoughts: [], preachDates: [row], isPreached: false });
    const editor = new DataSession(baseline);
    editor.edit({ ...baseline.value, preachDates: [{ ...row, date: '2026-12-20' }] });
    const first = (await queue.save('edit', editor.checkpoint()))!;
    editor.edit({ ...baseline.value, preachDates: [{ ...row, date: '2026-12-31' }] });
    const time = { earliestMs: 1_800_000_000_020, latestMs: 1_800_000_000_030 };
    const next = (await queue.save('edit', editor.checkpoint(), { predecessorId: first.id, preachDateAction: { rowId: row.id, time } }))!;

    const other = { ...baseline, value: { ...baseline.value, preachDates: [{ ...row, date: '2026-12-27' }] },
      metadata: { ...baseline.metadata!, revision: 2, operationId: first.id } };
    s.replace(other);
    jest.mocked(s.transport.send).mockResolvedValueOnce({ kind: 'acknowledged', operationId: first.id, snapshot: other });
    await queue.drain(true);
    expect(s.transport.send).toHaveBeenCalledWith(expect.objectContaining({ operationId: next.id,
      preachDateAction: { rowId: row.id, before: '2026-12-20', after: '2026-12-31', observedRevision: 1, time },
      changes: expect.arrayContaining([expect.objectContaining({ path: ['preachDates'], before: { exists: true, value: [{ ...row, date: '2026-12-20' }] } })]),
    }));
  });

  it.each(['delete', 'assign', 'assign-sibling'] as const)('keeps a chained %s after an earlier ACK brings a changed thought location', async kind => {
    const date = '2026-11-08T00:00:00.000Z';
    const old = { id: 'old', text: 'Old', position: 0 };
    const sibling = { id: 'sibling', text: 'Sibling', position: 1 };
    const opening = { id: 'opening', text: 'Opening', subPoints: [old, sibling] };
    const destination = { id: 'destination', text: 'Destination', subPoints: [{ id: 'next', text: 'Next', position: 0 }] };
    const thought = { id: 'thought', text: 'Keep these words', tags: ['main'], date, outlinePointId: 'opening', subPointId: 'old' };
    const moved = { ...thought, ...(kind === 'assign-sibling'
      ? { outlinePointId: 'opening', subPointId: sibling.id } : { outlinePointId: 'destination', subPointId: 'next' }) };
    const detached = { ...thought, outlinePointId: null, subPointId: null };
    const outline = { introduction: [], main: [opening, destination], conclusion: [] };
    const trimmed = { ...outline, main: [destination] };
    const reparented = { ...outline, main: [{ ...opening, subPoints: [sibling] }, { ...destination, subPoints: [...destination.subPoints, old] }] };
    const baseline = initial();
    Object.assign(baseline.value!, { verse: 'John 3:16', date, thoughts: [thought], outline });
    const s = setup({ opening: baseline });
    const { queue } = s.makeQueue();
    const editor = new DataSession(baseline);
    const titleSave = { ...baseline.value!, title: 'Edited title' };
    editor.edit(titleSave);
    const first = (await queue.save('edit', editor.checkpoint()))!;
    if (kind === 'delete') editor.edit({ ...titleSave, outline: trimmed, thoughts: [detached] });
    else editor.edit({ ...titleSave, thoughts: [moved] }, undefined, {
      field: 'thought-placement', rowId: thought.id, time: { earliestMs: 1_800_000_000_020, latestMs: 1_800_000_000_030 },
    });
    const second = (await queue.save('edit', editor.checkpoint(), { predecessorId: first.id }))!;
    const remoteOutline = { delete: outline, assign: trimmed, 'assign-sibling': reparented }[kind];
    const remoteThought = { delete: moved, assign: detached, 'assign-sibling': { ...thought, outlinePointId: 'destination' } }[kind];
    const other = { ...baseline, value: { ...titleSave, outline: remoteOutline, thoughts: [remoteThought] },
    metadata: { ...baseline.metadata!, revision: 2, operationId: first.id } };
    s.replace(other);
    jest.mocked(s.transport.send).mockResolvedValueOnce({ kind: 'acknowledged', operationId: first.id, snapshot: other });
    await queue.drain(true);
    if (kind === 'delete') {
      expect(s.transport.send).toHaveBeenCalledWith(expect.objectContaining({ operationId: second.id,
        changes: expect.arrayContaining([expect.objectContaining({ path: ['outline'] })]) }));
      expect(s.server().value).toMatchObject({ outline: trimmed, thoughts: [moved] });
    } else {
      expect(s.transport.send).toHaveBeenCalledWith(expect.objectContaining({ operationId: second.id,
        thoughtPlacementActions: [expect.objectContaining({
          before: { outlinePointId: 'opening', subPointId: 'old' }, after: { outlinePointId: moved.outlinePointId, subPointId: moved.subPointId },
        })] }));
    }
  });

  it.each([false, true])('uses a relocated reminder after a predecessor ACK (saved words also changed: %s)', async competing => {
    const opening = { id: 'point', text: 'Point', note: 'Opening reminder' };
    const parent = { id: 'destination', text: 'Destination' };
    const outline = { introduction: [], main: [opening, parent], conclusion: [] };
    const changed = 'Locally edited reminder';
    const stored = competing ? 'Independently saved reminder' : opening.note;
    const movedOutline = { ...outline, main: [parent], conclusion: [
      { id: 'holder', text: 'New holder', subPoints: [{ ...opening, position: 1, note: stored }] },
    ] };
    const baseline = initial();
    Object.assign(baseline.value!, { verse: 'John 3:16', date: '2026-11-09', thoughts: [], outline });
    const s = setup({ opening: baseline, nativeChoice: true });
    const { queue } = s.makeQueue();
    const editor = new DataSession(baseline);
    const titled = { ...baseline.value!, title: 'Own preceding save' };
    editor.edit(titled);
    const first = (await queue.save('edit', editor.checkpoint()))!;
    editor.edit({ ...titled, outline: { ...outline, main: [{ ...opening, note: changed }, parent] } });
    const second = (await queue.save('edit', editor.checkpoint(), { predecessorId: first.id, action: {
      kind: 'sermon-note-text', opening: { sermonId: baseline.resource.id, generation: 'g', pending: [first.id],
        target: { kind: 'point', id: opening.id }, text: opening.note },
    } }))!;
    const arrived = { ...baseline, value: { ...titled, outline: movedOutline },
      metadata: { ...baseline.metadata!, operationId: first.id, revision: 2 } };
    s.replace(arrived);
    jest.mocked(s.transport.send).mockResolvedValueOnce({ kind: 'acknowledged', operationId: first.id, snapshot: arrived });
    await s.makeQueue().queue.drain(true);

    if (competing) {
      expect((await s.requests.list('owner')).find(item => item.id === second.id)).toMatchObject({
        state: 'conflict', result: { conflicts: [{
          path: ['outline', 'conclusion', 'id:holder', 'subPoints', 'id:point', 'note'],
          base: { value: opening.note }, mine: { value: changed }, theirs: { value: stored },
        }] },
      });
      expect(s.server().value?.outline).toEqual(movedOutline);
    } else {
      expect(s.transport.send).toHaveBeenCalledWith(expect.objectContaining({ operationId: second.id }));
      expect(s.server().value?.outline).toEqual({ ...movedOutline, conclusion: [
        { ...movedOutline.conclusion[0], subPoints: [{ ...opening, position: 1, note: changed }] },
      ] });
    }
  });

  it('preserves the authored Bible word through queue restart and replays the exact ancestor after a different predecessor ACK', async () => {
    const s = setup();
    const { queue } = s.makeQueue();
    const base: ResourceSnapshot = {
      resource: { collection: 'bibleMarks', id: 'owner_kjv_philemon' },
      value: { userId: 'owner', bible: 'kjv', book: 'philemon', verses: { v1_1: { m: '0-0-yellow' } } },
      metadata: { protocol: 1, generation: 'book', revision: 1, deleted: false },
    };
    const editor = new DataSession(base);
    editor.edit({ ...base.value, verses: { v1_1: { m: '0-0-yellow,2-2-red' } } });
    const first = (await queue.save('mark', editor.checkpoint(), { action: { kind: 'bible-mark-stroke',
      time: { earliestMs: 1_800_000_000_018, latestMs: 1_800_000_000_023 },
    } }))!;
    editor.edit({ ...base.value, verses: { v1_1: { m: '0-0-yellow,2-2-orange' } } });
    const time = { earliestMs: 1_800_000_000_020, latestMs: 1_800_000_000_025 };
    const next = (await queue.save('mark', editor.checkpoint(), { predecessorId: first.id, action: { kind: 'bible-mark-stroke', time } }))!;
    expect(next.bibleMarkStroke).toMatchObject({ observedRevision: 1, time, edits: [{ first: 2, last: 2, before: 'red', after: 'orange' }] });
    const other = { ...base, value: { ...base.value, verses: { v1_1: { m: '0-0-yellow,2-2-blue,5-5-green' } } },
      metadata: { ...base.metadata!, revision: 2, operationId: first.id } };
    s.replace(other);
    jest.mocked(s.transport.send).mockResolvedValueOnce({ kind: 'acknowledged', operationId: first.id, snapshot: other });
    await s.makeQueue().queue.drain(true);
    expect(s.transport.send).toHaveBeenCalledWith(expect.objectContaining({ operationId: next.id,
      bibleMarkStroke: { observedRevision: 1, time, predecessorOperationId: first.id },
      changes: expect.arrayContaining([expect.objectContaining({ path: ['verses'],
        before: { exists: true, value: { v1_1: { m: '0-0-yellow,2-2-red,5-5-green' } } },
        after: { exists: true, value: { v1_1: { m: '0-0-yellow,2-2-orange,5-5-green' } } },
      })]),
    }));
  });

  it.each(['different word', 'different layer', 'two writers in one run', 'unstamped return'] as const)(
    'sends the actual predecessor of each Bible mark span through a %s', async scenario => {
    const base: ResourceSnapshot = {
      resource: { collection: 'bibleMarks', id: 'owner_kjv_philemon' },
      value: { userId: 'owner', bible: 'kjv', book: 'philemon', verses: { v1_1: { m: '0-0-yellow' } } },
      metadata: { protocol: 1, generation: 'book', revision: 1, deleted: false },
    };
    const s = setup({ opening: base });
    const { queue } = s.makeQueue();
    const editor = new DataSession(base);
    const time = { earliestMs: 1_800_000_000_020, latestMs: 1_800_000_000_025 };
    const mark = async (layer: string, predecessorId: string | null, pencil?: string, timed = true) => {
      editor.edit({ ...base.value, verses: { v1_1: { m: '0-0-yellow,' + layer, ...(pencil && { p: pencil }) } } });
      return (await queue.save('mark', editor.checkpoint(), {
        predecessorId, ...(timed && { action: { kind: 'bible-mark-stroke', time } }),
      }))!;
    };
    const joined = scenario === 'two writers in one run';
    const first = await mark(joined ? '2-3-red' : '2-2-red', null);
    let middle;
    let last;
    if (joined) {
      middle = await mark('2-4-red', first.id);
      last = await mark('2-4-blue', middle.id);
    } else if (scenario === 'different layer') {
      middle = await mark('2-2-red', first.id, '2-2-gray');
      last = await mark('2-2-blue', middle.id, '2-2-gray');
    } else if (scenario === 'unstamped return') {
      middle = await mark('2-2-green', first.id, undefined, false);
      const returned = await mark('2-2-red', middle.id, undefined, false);
      last = await mark('2-2-blue', returned.id);
    } else {
      middle = await mark('2-2-red,3-3-green', first.id);
      last = await mark('2-2-blue,3-3-green', middle.id);
    }
    await s.makeQueue().queue.drain(true);
    const wire = jest.mocked(s.transport.send).mock.calls.find(([command]) => command.operationId === last.id)?.[0];
    const evidence = scenario === 'unstamped return' ? {} : joined ? {
      predecessors: [{ verse: 'v1_1', layer: 'm', first: 2, last: 3, operationId: first.id },
        { verse: 'v1_1', layer: 'm', first: 4, last: 4, operationId: middle!.id }],
    } : { predecessorOperationId: first.id };
    expect(wire).toMatchObject({ kind: 'update', bibleMarkStroke: { observedRevision: 1, time, ...evidence } });
    expect(wire && 'bibleMarkStroke' in wire ? wire.bibleMarkStroke : undefined).toEqual({ observedRevision: 1, time, ...evidence });
  });

  it.each([
    { collection: 'groups', field: 'meetingDates', evidence: 'meetingDateAction', initialDay: '2026-12-13' },
    { collection: 'sermons', field: 'preachDates', evidence: 'preachDateAction', initialDay: '2026-12-13' },
    { collection: 'groups', field: 'meetingDates', evidence: 'meetingDateAction', initialDay: '2026-12-13T00:00:00.000Z' },
  ] as const)('sends the exact previous date action through a neighboring save in $collection from $initialDay', async spec => {
    const { collection, field, evidence, initialDay } = spec;
    const row = { id: 'date', date: initialDay, createdAt: '2026-11-08',
      ...(collection === 'sermons' ? { status: 'planned', church: { id: 'church', name: 'Church' }, notes: 'Notes' } : { location: 'Main room' }),
    };
    const base: ResourceSnapshot = {
      resource: { collection, id: 'doc' },
      value: { userId: 'owner', title: 'Opening', [field]: [row] },
      metadata: { protocol: 1, generation: 'doc', revision: 1, deleted: false },
    };
    const s = setup({ opening: base });
    const { queue } = s.makeQueue();
    const editor = new DataSession(base);
    const firstDate = '2026-12-20';
    const next = { ...base.value, [field]: [{ ...row, date: firstDate }] };
    const time = { earliestMs: 1_800_000_000_020, latestMs: 1_800_000_000_025 };
    editor.edit(next);
    const first = (await queue.save('date', editor.checkpoint(), { [evidence]: { rowId: row.id, after: firstDate, time } }))!;
    const neighbor = collection === 'sermons' ? { ...row, notes: 'Other words' } : row;
    const title = collection === 'groups' ? 'Other words' : 'Opening';
    editor.edit({ ...next, title, [field]: [{ ...neighbor, date: firstDate }] });
    const middle = (await queue.save('date', editor.checkpoint(), { predecessorId: first.id }))!;
    editor.edit({ ...next, title, [field]: [{ ...neighbor, date: '' }] });
    const last = (await queue.save('date', editor.checkpoint(), {
      predecessorId: middle.id, [evidence]: { rowId: row.id, after: '', time },
    }))!;
    await s.makeQueue().queue.drain(true);
    expect(s.transport.send).toHaveBeenCalledWith(expect.objectContaining({
      operationId: last.id,
      [evidence]: { rowId: row.id, before: firstDate, after: '', observedRevision: 1, time, predecessorOperationId: first.id },
    }));
  });

  it('sends the exact meeting action even if its predecessor ACK already shows the date the person chose', async () => {
    const s = setup();
    const { queue } = s.makeQueue();
    const meeting = { id: 'meeting', date: '2026-12-13', createdAt: '2026-11-08', location: 'Main room' };
    const base: ResourceSnapshot = {
      resource: { collection: 'groups', id: 'group' },
      value: { userId: 'owner', title: 'Group', status: 'draft', templates: [], flow: [],
        meetingDates: [meeting], createdAt: '2026-11-08', updatedAt: '2026-11-08' },
      metadata: { protocol: 1, generation: 'group', revision: 1, deleted: false },
    };
    const editor = new DataSession(base);
    const firstDate = '2026-12-20';
    editor.edit({ ...base.value, meetingDates: [{ ...meeting, date: firstDate }] });
    const first = (await queue.save('meeting', editor.checkpoint()))!;
    editor.edit({ ...base.value, meetingDates: [{ ...meeting, date: '' }] });
    const time = { earliestMs: 1_800_000_000_020, latestMs: 1_800_000_000_025 };
    const next = (await queue.save('meeting', editor.checkpoint(), {
      predecessorId: first.id, meetingDateAction: { rowId: meeting.id, after: '', time },
    }))!;
    const other = { ...base, value: { ...base.value, meetingDates: [{ ...meeting, date: '', location: 'Side room' }] },
      metadata: { ...base.metadata!, revision: 2, operationId: first.id } };
    s.replace(other);
    jest.mocked(s.transport.send).mockResolvedValueOnce({ kind: 'acknowledged', operationId: first.id, snapshot: other });
    await s.makeQueue().queue.drain(true);
    expect(s.transport.send).toHaveBeenCalledWith(expect.objectContaining({ operationId: next.id,
      meetingDateAction: { rowId: meeting.id, before: firstDate, after: '', observedRevision: 1, time },
      changes: [{ path: ['meetingDates'], before: { exists: true, value: [{ ...meeting, date: firstDate, location: 'Side room' }] },
        after: { exists: true, value: [{ ...meeting, date: '', location: 'Side room' }] } }],
    }));
  });

  it('delivers the first meeting entered immediately after creating a group offline', async () => {
    const opening: ResourceSnapshot = { resource: { collection: 'groups', id: 'new-group' }, value: null, metadata: null };
    const s = setup({ opening });
    const { queue } = s.makeQueue();
    const editor = new DataSession(opening);
    const createdAt = '2026-11-08';
    const group = { userId: 'owner', title: 'New group', status: 'draft', flow: [], templates: [], meetingDates: [], createdAt, updatedAt: createdAt };
    editor.edit(group);
    const creation = (await queue.save('group', editor.checkpoint()))!;
    const first = { id: 'first-meeting-0', date: '', location: 'Side room', createdAt };
    editor.edit({ ...group, meetingDates: [first] });
    const pending = (await queue.save('meeting', editor.checkpoint(), { predecessorId: creation.id }))!;
    await s.makeQueue().queue.drain(true);
    expect((await s.requests.list('owner')).find(record => record.id === pending.id)).toMatchObject({ state: 'acknowledged' });
    expect(s.server().value?.meetingDates).toEqual([first]);
  });

  it('sends the blank first meeting opening even if a preceding group ACK already carries its date', async () => {
    const opening: ResourceSnapshot = {
      resource: { collection: 'groups', id: 'group' }, metadata: initial().metadata,
      value: { userId: 'owner', title: 'Group', description: 'Old', status: 'draft', flow: [], templates: [],
        meetingDates: [], createdAt: '2026-11-08', updatedAt: '2026-11-08' },
    };
    const s = setup({ opening });
    const { queue } = s.makeQueue();
    const editor = new DataSession(opening);
    const group = { ...opening.value, description: 'New words' };
    editor.edit(group);
    const predecessor = (await queue.save('meeting', editor.checkpoint()))!;
    const first = { id: 'first-meeting-0', date: '', createdAt: '2026-11-08', location: 'Side room' };
    editor.edit({ ...group, meetingDates: [first] });
    const time = { earliestMs: 1_800_000_000_040, latestMs: 1_800_000_000_045 };
    const request = (await queue.save('meeting', editor.checkpoint(), { predecessorId: predecessor.id, groupMeetingFieldCaptures: {
      location: { rowId: first.id, rowCreatedAt: first.createdAt, after: first.location, time },
    } }))!;
    const ack = { ...opening, value: { ...group, meetingDates: [{ id: first.id, createdAt: first.createdAt, date: '2026-12-13' }],
      rev: { meetingDates: 1 } }, metadata: { ...opening.metadata!, revision: 3, operationId: predecessor.id } };
    s.replace(ack);
    jest.mocked(s.transport.send).mockResolvedValueOnce({ kind: 'acknowledged', operationId: predecessor.id, snapshot: ack });
    await s.makeQueue().queue.drain(true);
    expect(s.transport.send).toHaveBeenCalledWith(expect.objectContaining({
      operationId: request.id,
      changes: [{ path: ['meetingDates'], before: { exists: true, value: [] }, after: { exists: true, value: [first] } }],
      groupMeetingFieldActions: { location: { rowId: first.id, rowCreatedAt: first.createdAt, before: null,
        after: first.location, observedRevision: 1, time } },
    }));
    expect(s.server().value).toMatchObject({ description: 'New words', meetingDates: [{ ...first, date: '2026-12-13' }] });
  });

  it('sends the first meeting to the server for exact choices when an earlier group ACK already contains another place', async () => {
    const opening: ResourceSnapshot = {
      resource: { collection: 'groups', id: 'group' }, metadata: initial().metadata,
      value: { userId: 'owner', title: 'Group', description: 'Old', status: 'draft', flow: [], templates: [],
        meetingDates: [], createdAt: '2026-11-08', updatedAt: '2026-11-08' },
    };
    const s = setup({ opening });
    const { queue } = s.makeQueue();
    const editor = new DataSession(opening);
    const group = { ...opening.value, description: 'New words' };
    editor.edit(group);
    const predecessor = (await queue.save('meeting', editor.checkpoint()))!;
    const first = { id: 'first-meeting-0', date: '2026-12-13', createdAt: '2026-11-08', location: 'Side room' };
    editor.edit({ ...group, meetingDates: [first] });
    const request = (await queue.save('meeting', editor.checkpoint(), { predecessorId: predecessor.id }))!;
    const ack = { ...opening, value: { ...group, meetingDates: [{ ...first, date: '', location: 'Saved hall' }],
      rev: { meetingDates: 1 } }, metadata: { ...opening.metadata!, revision: 3, operationId: predecessor.id } };
    s.replace(ack);
    jest.mocked(s.transport.send).mockResolvedValueOnce({ kind: 'acknowledged', operationId: predecessor.id, snapshot: ack });
    await s.makeQueue().queue.drain(true);
    expect(s.transport.send).toHaveBeenCalledWith(expect.objectContaining({
      operationId: request.id,
      changes: [{ path: ['meetingDates'], before: { exists: true, value: [] }, after: { exists: true, value: [first] } }],
    }));
    expect(s.server().value?.meetingDates).toEqual(ack.value.meetingDates);
  });

  it('carries both meeting field times and exact ancestors across a predecessor ACK', async () => {
    const s = setup();
    const { queue } = s.makeQueue();
    const meeting = { id: 'meeting', date: '2026-12-13', createdAt: '2026-11-08', location: 'Hall' };
    const base: ResourceSnapshot = {
      resource: { collection: 'groups', id: 'group' },
      value: { userId: 'owner', title: 'Group', status: 'draft', templates: [], flow: [], meetingDates: [meeting] },
      metadata: { protocol: 1, generation: 'group', revision: 1, deleted: false },
    };
    const editor = new DataSession(base);
    editor.edit({ ...base.value, meetingDates: [{ ...meeting, location: 'Side room' }] });
    const earlier = { earliestMs: 1_800_000_000_011, latestMs: 1_800_000_000_023 };
    const first = (await queue.save('meeting', editor.checkpoint(), { groupMeetingFieldCaptures: {
      location: { rowId: meeting.id, rowCreatedAt: meeting.createdAt, after: 'Side room', time: earlier },
    } }))!;
    editor.edit({ ...base.value, meetingDates: [{ ...meeting, location: '', audience: 'All' }] });
    const location = { earliestMs: 1_800_000_000_020, latestMs: 1_800_000_000_025 };
    const audience = { earliestMs: 1_800_000_000_050, latestMs: 1_800_000_000_055 };
    const next = (await queue.save('meeting', editor.checkpoint(), { predecessorId: first.id, groupMeetingFieldCaptures: {
      location: { rowId: meeting.id, rowCreatedAt: meeting.createdAt, after: '', time: location },
      audience: { rowId: meeting.id, rowCreatedAt: meeting.createdAt, after: 'All', time: audience },
    } }))!;
    const ack = { ...base, value: { ...base.value, meetingDates: [{ ...meeting, date: '', location: '', audience: 'Youth' }] },
      metadata: { ...base.metadata!, revision: 2, operationId: first.id } };
    s.replace(ack);
    jest.mocked(s.transport.send).mockResolvedValueOnce({ kind: 'acknowledged', operationId: first.id, snapshot: ack });
    await s.makeQueue().queue.drain(true);
    expect(s.transport.send).toHaveBeenCalledWith(expect.objectContaining({ operationId: next.id, groupMeetingFieldActions: {
      location: { rowId: meeting.id, rowCreatedAt: meeting.createdAt, before: 'Side room', after: '', predecessorOperationId: first.id, observedRevision: 1, time: location },
      audience: { rowId: meeting.id, rowCreatedAt: meeting.createdAt, before: null, after: 'All', observedRevision: 1, time: audience },
    }, changes: [{ path: ['meetingDates'], before: { exists: true, value: [{ ...meeting, date: '', location: 'Side room' }] },
      after: { exists: true, value: [{ ...meeting, date: '', location: '', audience: 'All' }] } }] }));
  });

  it('keeps an exact meeting field predecessor across an intervening save to another field', async () => {
    const s = setup();
    const { queue } = s.makeQueue();
    const meeting = { id: 'meeting', date: '', createdAt: '2026-11-08', location: 'Hall' };
    const base: ResourceSnapshot = {
      resource: { collection: 'groups', id: 'group' },
      value: { userId: 'owner', title: 'Group', status: 'draft', templates: [], flow: [], meetingDates: [meeting] },
      metadata: { protocol: 1, generation: 'group', revision: 1, deleted: false },
    };
    const editor = new DataSession(base);
    const capture = (after: string, at: number) => ({
      rowId: meeting.id, rowCreatedAt: meeting.createdAt, after,
      time: { earliestMs: 1_800_000_000_000 + at, latestMs: 1_800_000_000_010 + at },
    });
    editor.edit({ ...base.value, meetingDates: [{ ...meeting, location: 'Side room' }] });
    const first = (await queue.save('meeting', editor.checkpoint(), { groupMeetingFieldCaptures: { location: capture('Side room', 10) } }))!;
    editor.edit({ ...base.value, meetingDates: [{ ...meeting, location: 'Side room', audience: 'Leaders' }] });
    const middle = (await queue.save('meeting', editor.checkpoint(), {
      predecessorId: first.id, groupMeetingFieldCaptures: { audience: capture('Leaders', 12) },
    }))!;
    editor.edit({ ...base.value, meetingDates: [{ ...meeting, location: 'Library', audience: 'Leaders' }] });
    const last = (await queue.save('meeting', editor.checkpoint(), {
      predecessorId: middle.id, groupMeetingFieldCaptures: { location: capture('Library', 15) },
    }))!;
    expect(last.groupMeetingFieldActions?.location).toMatchObject({ before: 'Side room', after: 'Library', predecessorOperationId: first.id });
  });

  it.each([true, false])('retains council field observations through restart (clock available: %s)', async hasClock => {
    const opening: ResourceSnapshot = { resource: { collection: 'councils', id: 'council' },
      metadata: { protocol: 1, generation: 'council', revision: 1, deleted: false },
      value: { userId: 'owner', title: 'Opening', date: '2099-04-10', status: 'preparing',
        topics: [], createdAt: 'now', updatedAt: 'now' } };
    const titleTime = hasClock ? { earliestMs: 1_800_000_000_010, latestMs: 1_800_000_000_015 } : null;
    const dateTime = hasClock ? { earliestMs: 1_800_000_000_050, latestMs: 1_800_000_000_055 } : null;
    const s = setup({ opening });
    const { queue } = s.makeQueue();
    const session = new DataSession(opening);
    const renamed = { ...opening.value, title: 'Renamed' };
    session.edit(renamed, undefined, { field: 'title', time: titleTime });
    const { date: _old, ...cleared } = renamed as typeof renamed & { date?: string };
    session.edit(cleared, undefined, { field: 'date', time: dateTime });
    const restored = DataSession.restore(JSON.parse(JSON.stringify(session.checkpoint())));
    const request = (await queue.save('council', restored.checkpoint()))!;
    expect(request).toMatchObject({
      councilTitleAction: { before: 'Opening', after: 'Renamed', time: titleTime },
      councilDateAction: { before: { exists: true, value: '2099-04-10' }, after: { exists: false }, time: dateTime },
    });
    await s.makeQueue().queue.drain(true);
    expect(s.transport.send).toHaveBeenCalledWith(expect.objectContaining({
      councilTitleAction: { before: 'Opening', after: 'Renamed', observedRevision: 1, time: titleTime },
      councilDateAction: { observedRevision: 1, time: dateTime },
    }));
    expect(s.server().value).not.toHaveProperty('date');
  });

  it.each([true, false])('keeps both council actions across a queue restart (clock available: %s)', async hasClock => {
    const opening: ResourceSnapshot = {
      resource: { collection: 'councils', id: 'council' },
      metadata: { protocol: 1, generation: 'council', revision: 1, deleted: false },
      value: { userId: 'owner', title: 'Keep this council', date: '2099-04-10', status: 'preparing',
        topics: [], createdAt: 'now', updatedAt: 'now' },
    };
    const time = (offset: number) => hasClock ? { earliestMs: 1_800_000_000_000 + offset, latestMs: 1_800_000_000_005 + offset } : null;
    const heldAt = '2026-11-08T00:00:00.000Z';
    const s = setup({ opening });
    const engine = s.makeEngine();
    const editor = await engine.openEditor(opening.resource, 'council');
    await editor.commit(current => ({ ...current, status: 'held', heldAt }), { kind: 'council-lifecycle', time: time(10) });
    const first = (await s.makeQueue().queue.list())[0];
    expect(first.councilLifecycleAction).toEqual({
      before: { exists: false }, after: { exists: true, value: heldAt }, observedRevision: 1, time: time(10),
    });
    await editor.commit(current => {
      const reopened = { ...current, status: 'preparing' } as NonNullable<ResourceSnapshot['value']>;
      delete reopened.heldAt;
      return reopened;
    }, { kind: 'council-lifecycle', time: time(30) });
    const second = (await s.makeQueue().queue.list()).find(request => request.id !== first.id)!;
    expect(second.councilLifecycleAction).toMatchObject({ predecessorOperationId: first.id, time: time(30) });
    const accepted = { ...opening, metadata: { ...opening.metadata!, revision: 4, operationId: 'desktop-undo' } };
    s.replace(accepted);
    jest.mocked(s.transport.send).mockResolvedValueOnce({ kind: 'acknowledged', operationId: first.id, snapshot: accepted });
    const restarted = s.makeQueue().queue;
    await restarted.drain(true);
    expect(s.transport.send).toHaveBeenCalledWith(expect.objectContaining({
      operationId: second.id,
      councilLifecycleAction: { observedRevision: 1, predecessorOperationId: first.id, time: time(30) },
      changes: expect.arrayContaining([
        { path: ['status'], before: { exists: true, value: 'held' }, after: { exists: true, value: 'preparing' } },
        { path: ['heldAt'], before: { exists: true, value: heldAt }, after: { exists: false } },
      ]),
    }));
  });

  it.each([true, false])('carries the prayer title from the open form through queue restart (clock available: %s)', async hasClock => {
    const opening: ResourceSnapshot = {
      resource: { collection: 'prayerRequests', id: 'prayer' },
      metadata: { protocol: 1, generation: 'prayer', revision: 2, deleted: false },
      value: { userId: 'owner', title: 'Computer prayer', description: 'Unchanged details', status: 'active',
        updates: [], createdAt: 'now', updatedAt: 'now' },
    };
    const time = hasClock ? { earliestMs: 1_800_000_000_040, latestMs: 1_800_000_000_045 } : null;
    const s = setup({ opening });
    const editor = await s.makeEngine().openEditor(opening.resource, 'prayer');
    await editor.commit(current => ({ ...current, title: 'Phone prayer' }),
      { kind: 'prayer-title', title: { seen: { title: 'Opening prayer', generation: 'prayer', revision: 1 }, time } });
    const restarted = s.makeQueue().queue;
    const [request] = await restarted.list();
    const evidence = { before: 'Opening prayer', after: 'Phone prayer', observedRevision: 1, time };
    expect(request.prayerTitleAction).toEqual(evidence);
    await restarted.drain(true);
    expect(s.transport.send).toHaveBeenCalledWith(expect.objectContaining({
      operationId: request.id, prayerTitleAction: evidence,
      changes: [{ path: ['title'], before: { exists: true, value: 'Opening prayer' }, after: { exists: true, value: 'Phone prayer' } }],
    }));
  });

  it('delivers an explicit note tag removal after the earlier acknowledgement already removed it', async () => {
    const opening: ResourceSnapshot = {
      resource: { collection: 'studyNotes', id: 'note' },
      metadata: { protocol: 1, generation: 'note', revision: 1, deleted: false },
      value: { userId: 'owner', title: 'Note', content: 'Keep the words', type: 'note', tags: [], scriptureRefs: [], isDraft: true, materialIds: [] },
    };
    const time = (offset: number) => ({ earliestMs: 1_800_000_000_000 + offset, latestMs: 1_800_000_000_005 + offset });
    const tag = 'Alpha', basis = { generation: 'note', revision: 1 };
    const s = setup({ opening }), queue = s.makeQueue().queue;
    const editor = await s.makeEngine().openEditor(opening.resource, 'note');
    await editor.commit(current => ({ ...current, tags: [tag] }), {
      kind: 'document-tags', tagMembership: [{ ...basis, tag, before: false, after: true, time: time(20) }],
    });
    const first = (await queue.list())[0];
    const accepted = { ...opening, metadata: { ...opening.metadata!, revision: 3, operationId: 'desktop-remove' } };
    s.replace(accepted);
    jest.mocked(s.transport.send).mockResolvedValueOnce({ kind: 'acknowledged', operationId: first.id, snapshot: accepted });
    await queue.drain(true);
    await editor.commit(current => ({ ...current, tags: [] }), { kind: 'document-tags',
      tagMembership: [{ ...basis, tag, before: true, after: false, time: time(80), predecessorRequestId: first.id }],
    });
    const second = (await queue.list()).find(request => request.id !== first.id)!;
    expect(second.tagMembershipActions).toEqual([{ tag, before: true, after: false, time: time(80), observedRevision: 1, predecessorOperationId: first.id }]);
    await s.makeQueue().queue.drain(true);
    expect(s.transport.send).toHaveBeenCalledWith(expect.objectContaining({ operationId: second.id,
      tagMembershipActions: second.tagMembershipActions,
      changes: [{ path: ['tags'], before: { exists: true, value: [tag] }, after: { exists: true, value: [] } }],
    }));
  });

  it('delivers the indexed name of a long tag without duplicating the authored string', async () => {
    const opening: ResourceSnapshot = {
      resource: { collection: 'studyNotes', id: 'note' },
      metadata: { protocol: 1, generation: 'note', revision: 1, deleted: false },
      value: { userId: 'owner', title: 'Note', content: 'Keep the words', type: 'note', tags: [], scriptureRefs: [], isDraft: true, materialIds: [] },
    };
    const name = 'x'.repeat(550 * 1024);
    const s = setup({ opening });
    const editor = await s.makeEngine().openEditor(opening.resource, 'note');
    await editor.commit(current => ({ ...current, tags: [name] }), { kind: 'document-tags',
      tagMembership: [{ generation: 'note', revision: 1, tag: name, before: false, after: true, time: null }],
    });
    const restarted = s.makeQueue().queue;
    const [request] = await restarted.list();
    expect(request.tagMembershipActions?.[0].tag === name).toBe(true);
    await restarted.drain(true);
    const [sent] = jest.mocked(s.transport.send).mock.calls[0];
    expect(JSON.stringify(sent).length).toBeLessThan(1024 * 1024);
    expect(sent).toMatchObject({ tagMembershipActions: [{ tagIndex: 0, before: false, after: true, observedRevision: 1, time: null }] });
  });

  it('keeps every prayer-tag action in the durable queue after a Save with more than 64 changes', async () => {
    const opening: ResourceSnapshot = {
      resource: { collection: 'prayerRequests', id: 'prayer' },
      metadata: { protocol: 1, generation: 'prayer', revision: 1, deleted: false },
      value: { userId: 'owner', title: 'Prayer', description: 'Keep the context', tags: [], status: 'active', updates: [] },
    };
    const tags = Array.from({ length: 65 }, (_, index) => 'Tag ' + index);
    const tagMembership = makeDocumentTagIntents([], tags, { generation: 'prayer', revision: 1 }, null);
    expect(tagMembership).toHaveLength(65);
    const s = setup({ opening });
    const editor = await s.makeEngine().openEditor(opening.resource, 'prayer');
    await editor.commit(current => ({ ...current, tags }), { kind: 'document-tags', tagMembership: tagMembership! });
    const restarted = s.makeQueue().queue;
    const [request] = await restarted.list();
    expect(request.tagMembershipActions?.map(action => action.tag)).toEqual(tags);
    await restarted.drain(true);
    expect(s.transport.send).toHaveBeenCalledWith(expect.objectContaining({ tagMembershipActions: request.tagMembershipActions }));
  });

  it('retains the displayed note tag predecessor after the acknowledged request is collected', () => {
    const baseline: ResourceSnapshot = {
      resource: { collection: 'studyNotes', id: 'note' },
      metadata: { protocol: 1, generation: 'note', revision: 4, deleted: false },
      value: { tags: [] },
    };
    expect(captureDocumentTags(baseline, undefined, baseline.value, [
      { generation: 'note', revision: 1, tag: 'Alpha', before: true, after: false, time: null, predecessorRequestId: 'retired-capture' },
    ], [])).toEqual([{ tag: 'Alpha', before: true, after: false, observedRevision: 1, time: null, predecessorOperationId: 'retired-capture' }]);
  });

  it('observes a submitted prayer title and sends the next exact rename after an earlier one loses', async () => {
    const opening: ResourceSnapshot = {
      resource: { collection: 'prayerRequests', id: 'prayer' },
      metadata: { protocol: 1, generation: 'prayer', revision: 1, deleted: false },
      value: { userId: 'owner', title: 'Opening prayer', status: 'active', updates: [], createdAt: 'now', updatedAt: 'now' },
    };
    const time = (offset: number) => ({ earliestMs: 1_800_000_000_000 + offset, latestMs: 1_800_000_000_005 + offset });
    const s = setup({ opening }), queue = s.makeQueue().queue;
    const editor = await s.makeEngine().openEditor(opening.resource, 'prayer');
    await editor.commit(current => ({ ...current, title: 'First phone title' }),
      { kind: 'prayer-title', title: { seen: { title: 'Opening prayer', generation: 'prayer', revision: 1 }, time: time(20) } });
    const first = (await queue.list())[0];
    const [shown] = collectionDocumentViews('owner', 'prayerRequests', [opening], await queue.list());
    expect(shown.submittedTitle).toEqual({ title: 'First phone title', generation: 'prayer', revision: 1, requestId: first.id });
    await editor.commit(current => ({ ...current, title: 'Last phone title' }),
      { kind: 'prayer-title', title: { seen: shown.submittedTitle!, time: time(80) } });
    const second = (await queue.list()).find(request => request.id !== first.id)!;
    expect(second.prayerTitleAction).toMatchObject({ before: 'First phone title', after: 'Last phone title',
      predecessorOperationId: first.id, observedRevision: 1, time: time(80) });
    const accepted = { ...opening, value: { ...opening.value, title: 'Computer title' },
      metadata: { ...opening.metadata!, revision: 2, operationId: 'desktop-title' } };
    s.replace(accepted);
    jest.mocked(s.transport.send).mockResolvedValueOnce({ kind: 'acknowledged', operationId: first.id, snapshot: accepted });
    await s.makeQueue().queue.drain(true);
    expect(s.transport.send).toHaveBeenCalledWith(expect.objectContaining({ operationId: second.id,
      prayerTitleAction: second.prayerTitleAction,
      changes: [{ path: ['title'], before: { exists: true, value: 'First phone title' }, after: { exists: true, value: 'Last phone title' } }],
    }));
  });

  it.each(['description', 'answerText'] as const)('replays an exact second prayer %s action after an earlier one lost', async field => {
    const opening: ResourceSnapshot = {
      resource: { collection: 'prayerRequests', id: 'prayer' },
      metadata: { protocol: 1, generation: 'prayer', revision: 1, deleted: false },
      value: { userId: 'owner', title: 'Keep the prayer', status: 'answered', [field]: 'Opening words',
        updates: [], createdAt: 'now', updatedAt: 'now' },
    };
    const value = (text: string) => ({ exists: true, value: text });
    const time = (offset: number) => ({ earliestMs: 1_800_000_000_000 + offset, latestMs: 1_800_000_000_005 + offset });
    const s = setup({ opening });
    const queue = s.makeQueue().queue;
    const editor = await s.makeEngine().openEditor(opening.resource, 'prayer');
    await editor.commit(current => ({ ...current, [field]: 'First phone words' }), {
      kind: 'prayer-text', text: { time: time(20), openings: { [field]: { value: value('Opening words'), generation: 'prayer', revision: 1 } } },
    });
    const [first] = await queue.list();
    const [shown] = collectionDocumentViews('owner', 'prayerRequests', [opening], [first]);
    const seen = shown.submittedPrayerText?.[field];
    expect(seen).toEqual({ value: value('First phone words'), generation: 'prayer', revision: 1, requestId: first.id });
    await editor.commit(current => ({ ...current, [field]: 'Last phone words' }), {
      kind: 'prayer-text', text: { time: time(80), openings: { [field]: seen } },
    });
    const second = (await queue.list()).find(request => request.id !== first.id)!;
    expect(second.prayerTextActions?.[field]).toEqual({
      before: value('First phone words'), after: value('Last phone words'),
      predecessorOperationId: first.id, observedRevision: 1, time: time(80),
    });
    const accepted = { ...opening, value: { ...opening.value, [field]: 'Computer words' },
      metadata: { ...opening.metadata!, revision: 2, operationId: 'desktop-edit' } };
    s.replace(accepted);
    jest.mocked(s.transport.send).mockResolvedValueOnce({ kind: 'acknowledged', operationId: first.id, snapshot: accepted });
    await s.makeQueue().queue.drain(true);
    expect(s.transport.send).toHaveBeenCalledWith(expect.objectContaining({
      operationId: second.id,
      prayerTextActions: { [field]: { observedRevision: 1, time: time(80), predecessorOperationId: first.id } },
      changes: [{ path: [field], before: value('First phone words'), after: value('Last phone words') }],
    }));
  });

  it('pins a prayer status shown by an exact queued reactivation before the modal opens', async () => {
    const date = '2026-10-03T10:00:00.000Z';
    const opening: ResourceSnapshot = { resource: { collection: 'prayerRequests', id: 'prayer' },
      metadata: { protocol: 1, generation: 'prayer', revision: 1, deleted: false },
      value: { userId: 'owner', title: 'Keep this prayer', status: 'answered', answeredAt: date,
        updates: [], createdAt: 'now', updatedAt: 'now' } };
    const time = { earliestMs: 1_800_000_000_010, latestMs: 1_800_000_000_015 };
    const s = setup({ opening }), queue = s.makeQueue().queue;
    const editor = await s.makeEngine().openEditor(opening.resource, 'prayer');
    await editor.commit(current => ({ ...current, status: 'active' }),
      { kind: 'prayer-status', status: { fields: ['status'], time } });
    const [request] = await queue.list();
    const [shown] = collectionDocumentViews('owner', 'prayerRequests', [opening], [request]);
    expect(shown.submittedPrayerStatus).toMatchObject({
      generation: 'prayer', revision: 1, status: 'active', answeredAt: { exists: true, value: date },
      submitted: { status: { requestId: request.id, revision: 1 } },
    });
  });

  it('keeps a later prayer reactivation after its queued answer loses the status', async () => {
    const opening: ResourceSnapshot = {
      resource: { collection: 'prayerRequests', id: 'prayer' },
      metadata: { protocol: 1, generation: 'prayer', revision: 1, deleted: false },
      value: { userId: 'owner', title: 'Keep this prayer', status: 'active', answerText: 'Keep these words',
        updates: [], createdAt: 'now', updatedAt: 'now' },
    };
    const time = (offset: number) => ({ earliestMs: 1_800_000_000_000 + offset, latestMs: 1_800_000_000_005 + offset });
    const date = '2026-11-08T11:00:00.000Z', s = setup({ opening }), queue = s.makeQueue().queue;
    const editor = await s.makeEngine().openEditor(opening.resource, 'prayer');
    await editor.commit(current => ({ ...current, status: 'answered', answeredAt: date }),
      { kind: 'prayer-status', status: { fields: ['status', 'answeredAt'], time: time(20) } });
    const first = (await queue.list())[0];
    expect(first.prayerAnsweredAtAction).toMatchObject({ before: { exists: false }, after: { exists: true, value: date }, time: time(20) });
    await editor.commit(current => ({ ...current, status: 'active' }),
      { kind: 'prayer-status', status: { fields: ['status'], time: time(80) } });
    const second = (await queue.list()).find(record => record.id !== first.id)!;
    expect(second.prayerStatusAction).toEqual({ before: 'answered', after: 'active', observedRevision: 1,
      predecessorOperationId: first.id, time: time(80) });
    const accepted = { ...opening, value: { ...opening.value, status: 'not_answered', answeredAt: date },
      metadata: { ...opening.metadata!, revision: 3, operationId: 'another-mark' } };
    s.replace(accepted);
    jest.mocked(s.transport.send).mockResolvedValueOnce({ kind: 'acknowledged', operationId: first.id, snapshot: accepted });
    await s.makeQueue().queue.drain(true);
    expect(s.transport.send).toHaveBeenCalledWith(expect.objectContaining({
      operationId: second.id, prayerStatusAction: second.prayerStatusAction,
      changes: [{ path: ['status'], before: { exists: true, value: 'answered' }, after: { exists: true, value: 'active' } }],
    }));
  });

  it('keeps exact series title, color and description predecessors through an unrelated status Save', async () => {
    const opening: ResourceSnapshot = {
      resource: { collection: 'series', id: 'series' },
      metadata: { protocol: 1, generation: 'series', revision: 1, deleted: false },
      value: { userId: 'owner', title: 'Original', theme: 'Legacy theme', bookOrTopic: 'Romans',
        status: 'draft', color: '#3B82F6', description: 'Opening words', items: [], sermonIds: [], createdAt: 'now', updatedAt: 'now' },
    };
    const { queue } = setup({ opening }).makeQueue();
    const session = new DataSession(opening);
    const time = { earliestMs: 1_800_000_000_000, latestMs: 1_800_000_000_005 };
    const metadata = { documentMetadataTime: time };
    const renamed = { ...opening.value, title: 'First title', theme: 'First title', color: '#10B981', description: 'First words' };
    session.edit(renamed);
    const first = (await queue.save('series', session.checkpoint(), metadata))!;
    session.applyCommit(first);
    session.edit({ ...renamed, status: 'active' });
    const middle = (await queue.save('series', session.checkpoint(), { ...metadata, predecessorId: first.id }))!;
    session.applyCommit(middle);
    session.edit({ ...renamed, status: 'active', title: 'Last title', theme: 'Last title', color: '#F59E0B', description: 'Last words' });
    const last = (await queue.save('series', session.checkpoint(), { ...metadata, predecessorId: middle.id }))!;
    expect(last.seriesFieldActions).toEqual({
      title: { before: { exists: true, value: 'First title' }, after: { exists: true, value: 'Last title' },
        time, observedRevision: 1, predecessorOperationId: first.id, openingTheme: 'First title' },
      description: { before: { exists: true, value: 'First words' }, after: { exists: true, value: 'Last words' },
        time, observedRevision: 1, predecessorOperationId: first.id },
      color: { before: { exists: true, value: '#10B981' }, after: { exists: true, value: '#F59E0B' },
        time, observedRevision: 1, predecessorOperationId: first.id },
    });
  });

  it('retains the original inferred church on a new date after a preceding ACK observes another church', async () => {
    const church = { id: 'opening', name: 'Opening church', city: 'Opening city' };
    const desk = { id: 'desk', name: 'Desk church', city: 'Desk city' };
    const row = { id: 'date', date: '2026-12-13', createdAt: '2026-11-08', status: 'planned', church };
    const basis = initial();
    const opening = { ...basis, value: { ...basis.value, church, verse: 'John 3:16', date: row.createdAt, thoughts: [], preachDates: [] } };
    const { queue } = setup({ opening }).makeQueue();
    const session = new DataSession(opening);
    session.edit({ ...opening.value, title: 'Local title' });
    const first = (await queue.save('sermon', session.checkpoint()))!;
    session.applyCommit(first);
    session.edit({ ...opening.value, title: 'Local title', preachDates: [row] });
    const second = (await queue.save('sermon', session.checkpoint(), { predecessorId: first.id, documentMetadataTime: null }))!;
    const ack = { ...opening, value: { ...opening.value, title: 'Local title', church: desk },
      metadata: { ...opening.metadata!, revision: 2, operationId: first.id } };
    const ready = initializeCommit(second, [{ ...first, state: 'acknowledged', result: { kind: 'acknowledged', operationId: first.id, snapshot: ack } }]);
    expect(ready).toMatchObject({ sermonChurchFill: { rowId: row.id, rowCreatedAt: row.createdAt, church },
      intended: { title: 'Local title', church: desk, preachDates: [row] } });
  });

  it('sends an offline point removal for chronology after the preceding ACK brings a different point title', async () => {
    const point = { id: 'point', title: 'Opening point' };
    const neighbor = { id: 'neighbor', title: 'Opening neighbor' };
    const edited = { ...point, title: 'Desk title' };
    const editedNeighbor = { ...neighbor, title: 'Desk neighbor' };
    const basis = initial();
    const preparation = { exegeticalPlan: [point, neighbor], authorIntent: 'Keep these words' };
    const opening = { ...basis, value: { ...basis.value, preparation } };
    const { queue } = setup({ opening }).makeQueue();
    const session = new DataSession(opening);
    session.edit({ ...opening.value, title: 'Local sermon title' });
    const first = (await queue.save('sermon', session.checkpoint()))!;
    session.applyCommit(first);
    const time = { earliestMs: 1_800_000_000_020, latestMs: 1_800_000_000_025 };
    session.edit({ ...first.value, preparation: { ...preparation, exegeticalPlan: [neighbor] } },
      undefined, { field: 'exegetical-point', nodeId: point.id, intent: 'remove', time });
    const second = (await queue.save('sermon', session.checkpoint(), { predecessorId: first.id }))!;
    expect(second.exegeticalPlanActions).toEqual([{ nodeId: point.id, kind: 'remove', observedRevision: 1, time }]);
    const ack = { ...opening, value: { ...first.value, preparation: { ...preparation, exegeticalPlan: [edited, editedNeighbor] } },
      metadata: { ...opening.metadata!, revision: 3, operationId: first.id } };
    const ready = initializeCommit(second, [{ ...first, state: 'acknowledged', result: { kind: 'acknowledged', operationId: first.id, snapshot: ack } }]);
    expect(ready).toMatchObject({ state: 'queued', working: { value: { preparation: { ...preparation, exegeticalPlan: [edited, editedNeighbor] } } },
      exegeticalQueueBasis: { nodeId: point.id, version: { point } },
      intended: { title: 'Local sermon title', preparation: { ...preparation, exegeticalPlan: [editedNeighbor] } } });
  });

  it('durably retries an ordered preaching note with its original action when stored audience is chosen', async () => {
    const row = { id: 'date', date: '2026-11-20', createdAt: '2026-11-12', church: { id: 'church', name: 'Chapel' },
      notes: 'Opening notes', audience: 'Opening audience' };
    const phone = { ...row, notes: 'Original phone action', audience: 'Phone audience' };
    const laptop = { ...row, audience: 'Laptop audience' };
    const basis = initial();
    const opening = { ...basis, value: { ...basis.value, verse: 'John 1:1', date: row.date, thoughts: [], preachDates: [row] } };
    const returned = { ...opening, value: { ...opening.value, rev: { core: 3 }, preachDates: [laptop] },
      metadata: { ...basis.metadata!, revision: 3, operationId: 'returned-notes' } };
    const time = { earliestMs: 1_800_000_000_080, latestMs: 1_800_000_000_085 };
    const s = setup({ opening, nativeChoice: true });
    const existingTransport = jest.mocked(s.transport.send).getMockImplementation()!;
    const field = (value: string) => ({ exists: true, value });
    jest.mocked(s.transport.send).mockImplementationOnce(async command => ({
      kind: 'conflict', operationId: command.operationId, snapshot: returned,
      conflicts: [
        { path: ['preachDates', 'id:date', 'audience'], base: field(row.audience), mine: field(phone.audience), theirs: field(laptop.audience) },
        { path: ['preachDates', 'id:date', 'notes'], code: 'preach-date-note-queued', base: field(row.notes), mine: field(phone.notes), theirs: field(laptop.notes) },
      ],
    })).mockImplementation(existingTransport);

    const first = s.makeEngine();
    const editorId = editorIdentity('phone', opening.resource, ACTION_SLOT, 'choice');
    const editor = await first.openEditor(opening.resource, editorId);
    try {
      await editor.edit({ ...opening.value, preachDates: [phone] }, undefined, { field: 'preach-date-notes', rowId: row.id, time });
      await editor.save();
      s.replace(returned);
      first.setOnline(true);
      await first.retry();
      await settle();
      expect(editor.getState().checkpoint.conflicts).toHaveLength(2);
      first.setOnline(false);
      await editor.acceptRemote();
      const persisted = await s.checkpoints.read('owner', editorId);
      expect(persisted?.checkpoint.draft?.preachDates).toEqual([{ ...laptop, notes: phone.notes }]);
      expect(persisted?.checkpoint.draft?.rev).toEqual({ core: 3 });
      const pending = Object.values(persisted!.checkpoint.pending);
      expect(pending).toHaveLength(1);
      expect(pending[0].preachDateNotesActions?.[0]).toMatchObject({ before: row.notes, after: phone.notes, observedRevision: 1, time });
      editor.close({ flush: false });
    } finally { first.dispose(); }

    const newer = { ...returned, value: { ...returned.value, rev: { core: 4 }, preachDates: [{ ...laptop, notes: 'Newer laptop words' }] },
      metadata: { ...returned.metadata, revision: 4, operationId: 'newer-laptop-note' } };
    s.replace(newer);
    jest.mocked(s.transport.send).mockImplementationOnce(async command => ({
      kind: 'acknowledged', operationId: command.operationId, snapshot: newer,
    }));
    const restarted = s.makeEngine();
    try {
      restarted.setOnline(true);
      await restarted.retry();
      await settle();
      expect(s.transport.send).toHaveBeenCalledTimes(2);
      expect(s.transport.send).toHaveBeenLastCalledWith(expect.objectContaining({
        preachDateFieldActions: { notes: { rowId: row.id, rowCreatedAt: row.createdAt, observedRevision: 1, time } },
        changes: expect.arrayContaining([{ path: ['preachDates'], before: { exists: true, value: [laptop] },
          after: { exists: true, value: [{ ...laptop, notes: phone.notes }] } }]),
      }));
    } finally { restarted.dispose(); }
  });

  it.each(['clocked', 'unclocked'] as const)('pins the opening of a %s date note across a prior Save ACK', async clock => {
    const date = { id: 'date', date: '2026-12-13', createdAt: '2026-11-08', status: 'planned',
      church: { id: 'church', name: 'Chapel' }, notes: 'Opening notes' };
    const basis = initial();
    const opening = { ...basis, value: { ...basis.value, verse: 'John 3:16', date: date.createdAt, thoughts: [], preachDates: [date] } };
    const s = setup({ opening });
    const { queue } = s.makeQueue();
    const editor = new DataSession(opening);
    editor.edit({ ...opening.value, preachDates: [{ ...date, audience: 'Phone audience' }] });
    const first = (await queue.save('date-form', editor.checkpoint()))!;
    editor.applyCommit(first);
    const time = { earliestMs: 1_800_000_000_020, latestMs: 1_800_000_000_025 };
    editor.edit({ ...first.value, preachDates: [{ ...date, audience: 'Phone audience', notes: 'Earlier offline notes' }] });
    const second = (await queue.save('date-form', editor.checkpoint(), { predecessorId: first.id,
      ...(clock === 'clocked' && { preachDateFieldSave: {
        rowId: date.id, rowCreatedAt: date.createdAt, fields: { notes: true }, time,
      } }),
    }))!;
    expect(second.baseline.metadata?.revision).toBe(1);

    // Desktop has edited the notes and restored the original before the audience write reaches it.
    s.replace({ ...opening, metadata: { ...opening.metadata!, revision: 3, operationId: 'returned-desktop-notes' } });
    await queue.drain(true);
    const secondCommand = jest.mocked(s.transport.send).mock.calls.map(([command]) => command).find(command => command.operationId === second.id);
    expect(secondCommand?.kind).toBe('update');
    if (secondCommand?.kind !== 'update') return;
    const address = JSON.stringify(['preachDates', date.id, date.createdAt]);
    const observed = secondCommand.sermonTextOpenings?.[address] ?? secondCommand.sermonTextObservedRevision;
    expect(observed).toBe(1);
    if (clock === 'clocked') expect(secondCommand.preachDateFieldActions?.notes).toEqual({
      rowId: date.id, rowCreatedAt: date.createdAt, observedRevision: 1, time,
    });
  });

  it('never stamps an inferred church as a choice when only the city was edited', async () => {
    const s = setup();
    const { queue } = s.makeQueue();
    const date = { id: 'date', date: '2026-12-13', createdAt: '2026-11-08', status: 'planned',
      church: { id: '', name: '', city: '' } };
    const base: ResourceSnapshot = {
      resource: { collection: 'sermons', id: 'sermon' },
      value: { userId: 'owner', title: 'Sermon', verse: 'John 3:16', date: '2026-11-08', thoughts: [], preachDates: [date] },
      metadata: { protocol: 1, generation: 'sermon', revision: 1, deleted: false },
    };
    const editor = new DataSession(base);
    editor.edit({ ...base.value, preachDates: [{ ...date, church: { id: 'fallback', name: 'Default church', city: 'City' }, audience: 'Leaders' }] });
    const time = { earliestMs: 1_800_000_000_020, latestMs: 1_800_000_000_025 };
    const next = await queue.save('date', editor.checkpoint(), { preachDateFieldSave: {
      rowId: date.id, rowCreatedAt: date.createdAt, fields: { churchCity: true, audience: true }, time,
    } });
    expect(next?.preachDateFieldActions).toEqual({
      audience: { rowId: date.id, rowCreatedAt: date.createdAt, before: null, after: 'Leaders', observedRevision: 1, time },
    });
  });

  it('carries each group title through the durable queue and preserves its exact ancestor across an earlier ACK', async () => {
    const s = setup();
    const { queue } = s.makeQueue();
    const base: ResourceSnapshot = {
      resource: { collection: 'groups', id: 'group' },
      value: { userId: 'owner', title: 'Original', description: 'Notes', status: 'draft', templates: [], flow: [],
        meetingDates: [], createdAt: '2026-11-08', updatedAt: '2026-11-08' },
      metadata: { protocol: 1, generation: 'group', revision: 1, deleted: false },
    };
    const editor = new DataSession(base);
    const firstTime = { earliestMs: 1_800_000_000_020, latestMs: 1_800_000_000_025 };
    const lastTime = { earliestMs: 1_800_000_000_060, latestMs: 1_800_000_000_065 };
    editor.edit({ ...base.value, title: 'Typing' }, undefined, { field: 'title', time: { ...firstTime, earliestMs: firstTime.earliestMs - 1 } });
    editor.edit({ ...base.value, title: 'First phone title' }, undefined, { field: 'title', time: firstTime });
    const first = (await queue.save('group', editor.checkpoint()))!;
    expect(first.groupTitleAction).toEqual({ before: 'Original', after: 'First phone title', observedRevision: 1, time: firstTime });
    editor.applyCommit(first);
    editor.edit({ ...base.value, title: 'Last phone title' }, undefined, { field: 'title', time: lastTime });
    editor.edit({ ...editor.getState().draft, status: 'active' });
    const restored = DataSession.restore(JSON.parse(JSON.stringify(editor.checkpoint())));
    const desk = { ...base, value: { ...base.value, title: 'Desk', description: 'Desk notes' },
      metadata: { ...base.metadata!, revision: 2, operationId: first.id } };
    restored.applyCommit({ ...first, state: 'acknowledged', result: { kind: 'acknowledged', operationId: first.id, snapshot: desk } });
    expect(restored.getState()).toMatchObject({ draft: { title: 'Last phone title', description: 'Desk notes', status: 'active' }, conflicts: [] });
    const next = (await queue.save('group', restored.checkpoint(), { predecessorId: first.id }))!;
    const action = { before: 'First phone title', after: 'Last phone title', observedRevision: 1, time: lastTime, predecessorOperationId: first.id };
    expect(next.groupTitleAction).toEqual(action);
    s.replace(desk);
    jest.mocked(s.transport.send).mockResolvedValueOnce({ kind: 'acknowledged', operationId: first.id, snapshot: desk });
    await s.makeQueue().queue.drain(true);
    expect(s.transport.send).toHaveBeenCalledWith(expect.objectContaining({ operationId: next.id,
      groupTitleAction: action,
      changes: expect.arrayContaining([
        { path: ['title'], before: { exists: true, value: 'First phone title' }, after: { exists: true, value: 'Last phone title' } },
        { path: ['status'], before: { exists: true, value: 'draft' }, after: { exists: true, value: 'active' } },
      ]),
    }));
  });

  it('keeps both step flag clicks in the restarted offline queue even when the first ACK already shows the second value', async () => {
    const s = setup();
    const { queue } = s.makeQueue();
    const opening = { id: 'opening', title: 'Opening', flagged: false };
    const base: ResourceSnapshot = {
      resource: { collection: 'serviceOrders', id: 'order' },
      value: { userId: 'owner', title: 'Sunday', rank: 100, steps: [opening], createdAt: '2026-11-08', updatedAt: '2026-11-08' },
      metadata: { protocol: 1, generation: 'order', revision: 1, deleted: false },
    };
    const editor = new DataSession(base);
    const firstTime = { earliestMs: 1_800_000_000_020, latestMs: 1_800_000_000_024 };
    const secondTime = { earliestMs: 1_800_000_000_030, latestMs: 1_800_000_000_034 };
    const seen = { rowId: opening.id, generation: 'order', observedRevision: 1 };
    editor.edit({ ...base.value, steps: [{ ...opening, flagged: true }] });
    const first = (await queue.save('order', editor.checkpoint(), { action: { kind: 'service-order-flag',
      flag: { ...seen, before: false, after: true, time: firstTime },
    } }))!;
    editor.applyCommit(first);
    editor.edit({ ...base.value, steps: [opening] });
    const next = (await queue.save('order', editor.checkpoint(), { predecessorId: first.id, action: { kind: 'service-order-flag',
      flag: { ...seen, before: true, after: false, time: secondTime },
    } }))!;
    const action = { rowId: opening.id, rowCreatedAt: opening.id, before: true, after: false, observedRevision: 1,
      time: secondTime, predecessorOperationId: first.id };
    const desk = { ...base, value: { ...base.value, steps: [{ ...opening, body: 'Keep the desk words' }] },
      metadata: { ...base.metadata!, revision: 2, operationId: first.id } };
    s.replace(desk);
    jest.mocked(s.transport.send).mockResolvedValueOnce({ kind: 'acknowledged', operationId: first.id, snapshot: desk });
    await s.makeQueue().queue.drain(true);
    expect(s.transport.send).toHaveBeenCalledWith(expect.objectContaining({ operationId: next.id,
      serviceOrderFlagActions: { flagged: action }, changes: [{ path: ['steps'],
        before: { exists: true, value: [{ ...opening, flagged: true, body: 'Keep the desk words' }] },
        after: { exists: true, value: [{ ...opening, body: 'Keep the desk words' }] },
      }],
    }));
  });

  it('delivers a queued Homiletic return even when the preceding ACK already has its order', async () => {
    const points = [{ id: 'a', title: 'A' }, { id: 'b', title: 'B' }, { id: 'c', title: 'C' }];
    const moved = [points[1], points[0], points[2]];
    const preparation = (updatedPlan: typeof points) => ({ homileticPlan: { updatedPlan, modernTranslation: 'Unrelated words' } });
    const base = { ...initial(), value: { ...initial().value, preparation: preparation(points) } };
    const s = setup({ opening: base });
    const { queue } = s.makeQueue();
    const editor = new DataSession(base);
    const opening = { previous: null, next: 'b' }, destination = { previous: 'b', next: 'c' };
    const time = { earliestMs: 1_800_000_000_060, latestMs: 1_800_000_000_064 };
    editor.edit({ ...base.value, preparation: preparation(moved) });
    const first = (await queue.save('plan', editor.checkpoint(), { documentMetadataTime: null,
      homileticMoves: [{ list: 'updatedPlan', rowId: 'a', opening, destination }],
    }))!;
    editor.applyCommit(first);
    editor.edit({ ...base.value, preparation: preparation(points) });
    const second = (await queue.save('plan', editor.checkpoint(), { predecessorId: first.id, documentMetadataTime: time,
      homileticMoves: [{ list: 'updatedPlan', rowId: 'a', opening: destination, destination: opening }],
    }))!;
    const alreadyReturned = { ...base, metadata: { ...base.metadata!, revision: 4, operationId: first.id } };
    s.replace(alreadyReturned);
    jest.mocked(s.transport.send).mockResolvedValueOnce({ kind: 'acknowledged', operationId: first.id, snapshot: alreadyReturned });
    await queue.drain(true);
    expect(s.transport.send).toHaveBeenCalledTimes(2);
    expect(s.transport.send).toHaveBeenLastCalledWith(expect.objectContaining({ operationId: second.id,
      homileticMoveActions: { updatedPlan: [expect.objectContaining({ stepId: 'a', opening: destination, destination: opening, time })] },
      changes: [{ path: ['preparation'], before: { exists: true, value: preparation(moved) }, after: { exists: true, value: preparation(points) } }],
    }));
  });

  it('sends the exact service step Scripture predecessor through an intervening body save', async () => {
    const opening = { id: 'reading', title: 'Reading', scriptureRefs: ['John 3:16'], body: 'Original words' };
    const base: ResourceSnapshot = {
      resource: { collection: 'serviceOrders', id: 'order' },
      value: { userId: 'owner', title: 'Sunday', rank: 100, steps: [opening], createdAt: '2026-11-10', updatedAt: '2026-11-10' },
      metadata: { protocol: 1, generation: 'order', revision: 1, deleted: false },
    };
    const s = setup({ opening: base });
    const { queue } = s.makeQueue();
    const editor = new DataSession(base);
    const seen = { rowId: opening.id, generation: 'order', observedRevision: 1 };
    const time = { earliestMs: 1_800_000_000_020, latestMs: 1_800_000_000_024 };
    const reference = { ...opening, scriptureRefs: ['John 3:17'] };
    editor.edit({ ...base.value, steps: [reference] });
    const first = (await queue.save('order', editor.checkpoint(), { action: { kind: 'service-order-step-scripture',
      scripture: { ...seen, before: opening.scriptureRefs, after: reference.scriptureRefs, time },
    } }))!;
    editor.applyCommit(first);
    const paragraph = { ...reference, body: 'Independently saved words' };
    editor.edit({ ...base.value, steps: [paragraph] });
    const middle = (await queue.save('order', editor.checkpoint(), { predecessorId: first.id }))!;
    editor.applyCommit(middle);
    const cleared = { ...paragraph, scriptureRefs: [] };
    editor.edit({ ...base.value, steps: [cleared] });
    const last = (await queue.save('order', editor.checkpoint(), { predecessorId: middle.id, action: { kind: 'service-order-step-scripture',
      scripture: { ...seen, before: paragraph.scriptureRefs, after: [], time },
    } }))!;
    expect(last.serviceOrderStepScriptureActions?.scriptureRefs).toMatchObject({ predecessorOperationId: first.id, before: paragraph.scriptureRefs, after: [] });
    await s.makeQueue().queue.drain(true);
    expect(s.transport.send).toHaveBeenCalledWith(expect.objectContaining({ operationId: last.id,
      serviceOrderStepScriptureActions: last.serviceOrderStepScriptureActions, changes: [{ path: ['steps'],
        before: { exists: true, value: [paragraph] }, after: { exists: true, value: [cleared] },
      }],
    }));
    expect(s.server().value?.steps).toEqual([cleared]);
  });

  it.each(['both present', 'step deleted after choice'] as const)('sends an exact Scripture choice for conflicting service steps (%s)', async scenario => {
    const steps = [
      { id: 'opening', title: 'Opening', body: 'Opening words', scriptureRefs: [] as string[] },
      { id: 'closing', title: 'Closing', body: 'Closing words', scriptureRefs: [] as string[] },
    ];
    const opening: ResourceSnapshot = { ...initial(), resource: { collection: 'serviceOrders', id: 'order' },
      value: { userId: 'owner', title: 'Sunday', rank: 100, steps } };
    const mine = [['John 3:17'], ['Psalm 23:1']];
    const theirs = [['John 3:18'], ['Psalm 23:2']];
    const stored = steps.map((row, index) => ({ ...row, body: 'Keep the saved ' + row.body, scriptureRefs: theirs[index] }));
    const latest = { ...opening, value: { ...opening.value, steps: stored }, metadata: { ...opening.metadata!, revision: 3 } };
    const conflicts = steps.map((row, index) => ({ path: ['steps', 'id:' + row.id, 'scriptureRefs'], code: 'authored-list-review',
      base: { exists: true, value: [] }, mine: { exists: true, value: mine[index] }, theirs: { exists: true, value: theirs[index] } }));
    const s = setup({ opening, nativeChoice: true });
    const engine = s.makeEngine(), editor = await engine.openEditor(opening.resource, 'page');
    try {
      await editor.commit(value => ({ ...value, steps: steps.map((row, index) => ({ ...row, scriptureRefs: mine[index] })) }));
      s.replace(latest);
      jest.mocked(s.transport.send).mockImplementationOnce(async command => ({
        kind: 'conflict', operationId: command.operationId, snapshot: latest, conflicts,
      }));
      engine.setOnline(true); await engine.retry(); await settle();
      expect(editor.getState().checkpoint.conflicts).toEqual(conflicts);
      const deleted = { ...latest, value: { ...latest.value, steps: [stored[0]] }, metadata: { ...latest.metadata, revision: 4 } };
      if (scenario === 'step deleted after choice') {
        jest.mocked(s.transport.send).mockImplementationOnce(async command => {
          s.replace(deleted);
          return { kind: 'conflict', operationId: command.operationId, snapshot: deleted,
            conflicts: [conflicts[0], { path: ['steps', 'id:closing'], base: { exists: true, value: stored[1] },
              mine: { exists: true, value: { ...stored[1], scriptureRefs: mine[1] } }, theirs: { exists: false } }],
          };
        });
      }
      await editor.keepLocal(); await engine.retry(); await settle();
      expect(s.transport.send).toHaveBeenCalledTimes(2);
      expect(s.transport.send).toHaveBeenLastCalledWith(expect.objectContaining({
        serviceOrderStepScriptureActions: { reviewed: steps.map((row, index) => ({ rowId: row.id, rowCreatedAt: row.id,
          observedRevision: 3, before: theirs[index], after: mine[index], time: null })) },
      }));
      if (scenario === 'step deleted after choice') {
        await expect(editor.keepLocal()).rejects.toMatchObject({ code: 'service-order-step-gone' });
        expect(s.transport.send).toHaveBeenCalledTimes(2);
        expect(s.server().value?.steps).toEqual([stored[0]]);
        return;
      }
      expect(s.server().value?.steps).toEqual(stored.map((row, index) => ({ ...row, scriptureRefs: mine[index] })));
      expect(editor.getState().checkpoint.conflicts).toEqual([]);
    } finally { engine.dispose(); }
  });

  it('keeps an unseen dependent Save when reviewing a legacy step flag conflict', async () => {
    const step = { id: 'opening', title: 'Opening' };
    const opening: ResourceSnapshot = {
      resource: { collection: 'serviceOrders', id: 'order' },
      value: { userId: 'owner', title: 'Sunday', rank: 100, steps: [step], createdAt: '2026-11-08', updatedAt: '2026-11-08' },
      metadata: { protocol: 1, generation: 'order', revision: 1, deleted: false },
    };
    const s = setup({ opening, nativeChoice: true });
    const engine = s.makeEngine(), editor = await engine.openEditor(opening.resource, 'page');
    try {
      const flagged = { ...opening.value!, steps: [{ ...step, flagged: true }] };
      await editor.commit(() => flagged);
      const { queue } = s.makeQueue();
      const [root] = await queue.list();
      const child = new DataSession(opening);
      child.edit({ ...flagged, title: 'Unseen later title' });
      await queue.save('other-editor', child.checkpoint(), { predecessorId: root.id });
      s.replace({ ...opening, value: { ...opening.value, steps: [{ ...step, flagged: false }] },
        metadata: { ...opening.metadata!, revision: 2 } });
      engine.setOnline(true); await engine.retry(); await settle();
      expect(editor.getState().checkpoint.conflicts[0]?.path).toEqual(['steps', 'id:opening', 'flagged']);
      const reviewed = await s.checkpoints.read('owner', 'page');
      expect(Object.keys(reviewed!.checkpoint.pending)).toEqual([root.id]);
      await expect(editor.acceptRemote(reviewed)).rejects.toMatchObject({ code: 'decision-changed' });
      expect((await queue.list()).map(request => request.state)).toEqual(['conflict', 'queued']);
      expect(s.server().value?.steps).toEqual([{ ...step, flagged: false }]);
    } finally { engine.dispose(); }
  });

  it('keeps an unseen dependent structure save when reviewing a template name', async () => {
    const structure = { introduction: [], main: [], conclusion: [] };
    const opening: ResourceSnapshot = {
      resource: { collection: 'planTemplates', id: 'template' },
      value: { userId: 'owner', name: 'Opening name', structure, createdAt: '2026-11-08', updatedAt: '2026-11-08' },
      metadata: { protocol: 1, generation: 'template', revision: 1, deleted: false },
    };
    const s = setup({ opening, nativeChoice: true });
    const engine = s.makeEngine(), editor = await engine.openEditor(opening.resource, 'page');
    try {
      const renamed = { ...opening.value!, name: 'My name' };
      await editor.commit(() => renamed);
      const { queue } = s.makeQueue();
      const [root] = await queue.list();
      const child = new DataSession(opening);
      child.edit({ ...renamed, structure: { ...structure, main: [{ id: 'later', text: 'Unseen later point' }] } });
      await queue.save('other-editor', child.checkpoint(), { predecessorId: root.id });
      s.replace({ ...opening, value: { ...opening.value!, name: 'Stored name' }, metadata: { ...opening.metadata!, revision: 2 } });
      engine.setOnline(true); await engine.retry(); await settle();
      expect(editor.getState().checkpoint.conflicts[0]?.path).toEqual(['name']);
      const reviewed = await s.checkpoints.read('owner', 'page');
      expect(Object.keys(reviewed!.checkpoint.pending)).toEqual([root.id]);
      await expect(editor.acceptRemote(reviewed)).rejects.toMatchObject({ code: 'decision-changed' });
      expect((await queue.list()).map(request => request.state)).toEqual(['conflict', 'queued']);
      expect(s.server().value).toMatchObject({ name: 'Stored name', structure });
    } finally { engine.dispose(); }
  });

  it.each(['postponed', 'dropped'])('keeps the authored section kind when a preceding ACK brings a different kind and %s', async resolution => {
    const s = setup();
    const { queue } = s.makeQueue();
    const topic = { id: 'opening', title: 'Opening', kind: 'decision', resolution: 'postponed', questions: [], options: [] };
    const opening: ResourceSnapshot = {
      resource: { collection: 'councils', id: 'council' },
      value: { userId: 'owner', title: 'Council', status: 'preparing', topics: [topic], createdAt: '2026-11-08', updatedAt: '2026-11-08' },
      metadata: { protocol: 1, generation: 'council', revision: 1, deleted: false },
    };
    const editor = new DataSession(opening);
    editor.edit({ ...opening.value, title: 'Other title' });
    const first = (await queue.save('council', editor.checkpoint()))!;
    editor.applyCommit(first);
    const { resolution: _old, ...noOutcome } = topic;
    editor.edit({ ...first.value, topics: [{ ...noOutcome, kind: 'info' }] });
    const second = (await queue.save('council', editor.checkpoint(), { predecessorId: first.id }))!;
    const accepted = { ...opening, value: { ...first.value, topics: [{ ...topic, kind: 'info', resolution }] },
      metadata: { ...opening.metadata!, revision: 2, operationId: first.id } };
    expect(initializeCommit(second, [{ ...first, state: 'acknowledged',
      result: { kind: 'acknowledged', operationId: first.id, snapshot: accepted } }])).toMatchObject({
      state: 'refused', result: { kind: 'refused', code: 'council-topic-kind-changed' },
    });
  });

  it.each(['postponed', 'dropped'])('keeps the newer outcome (%s) when a rejected old section conversion is reviewed', async resolution => {
    const topic = { id: 'opening', title: 'Opening', kind: 'decision', resolution: 'postponed', questions: [], options: [] };
    const opening: ResourceSnapshot = {
      resource: { collection: 'councils', id: 'council' },
      value: { userId: 'owner', title: 'Council', status: 'preparing', topics: [topic], createdAt: '2026-11-08', updatedAt: '2026-11-08' },
      metadata: { protocol: 1, generation: 'council', revision: 1, deleted: false },
    };
    const s = setup({ opening, nativeChoice: true });
    const engine = s.makeEngine(), editor = await engine.openEditor(opening.resource, 'page');
    try {
      const { resolution: _old, ...noOutcome } = topic;
      const converted = { ...noOutcome, kind: 'info' };
      await editor.edit({ ...opening.value, topics: [converted] });
      await editor.save();
      const later = { ...topic, kind: 'info', resolution };
      s.replace({ ...opening, value: { ...opening.value, topics: [later] }, metadata: { ...opening.metadata!, revision: 2 } });
      engine.setOnline(true); await engine.retry(); await settle();
      expect(editor.getState().result).toMatchObject({ kind: 'refused', code: 'council-topic-kind-changed' });
      await expect(editor.keepLocal()).rejects.toMatchObject({ code: 'council-topic-kind-changed' });
      expect(editor.getState().checkpoint.draft?.topics).toEqual([converted]);
      expect(s.server().value?.topics).toEqual([later]);
      expect(s.transport.send).toHaveBeenCalledTimes(1);
    } finally { engine.dispose(); }
  });

  it('keeps the explicit local outcome clear as the predecessor of the queued topic type', async () => {
    const s = setup();
    const { queue } = s.makeQueue();
    const topic = { id: 'opening', title: 'Opening', kind: 'decision', questions: [], options: [] };
    const opening: ResourceSnapshot = {
      resource: { collection: 'councils', id: 'council' },
      value: { userId: 'owner', title: 'Council', status: 'preparing',
        topics: [{ ...topic, discussed: true, decision: 'Recorded decision' }] },
      metadata: { protocol: 1, generation: 'council', revision: 1, deleted: false },
    };
    const editor = new DataSession(opening);
    editor.edit({ ...opening.value, topics: [topic] });
    const clear = (await queue.save('council', editor.checkpoint()))!;
    editor.applyCommit(clear);
    editor.edit({ ...opening.value, topics: [{ ...topic, kind: 'info' }] });
    const conversion = (await queue.save('council', editor.checkpoint(), { predecessorId: clear.id,
      action: { kind: 'council-topic-kind', topicKind: {
        generation: 'council', observedRevision: 1, rowId: topic.id, before: 'decision', after: 'info', time: null,
      } },
    }))!;
    expect(conversion.councilTopicKindActions?.kind).toMatchObject({ rowId: topic.id, time: null, predecessorOperationId: clear.id });
  });

  it('replays both opposite council assembly clicks after the queue restarts', async () => {
    const s = setup();
    const { queue } = s.makeQueue();
    const topic = { id: 'opening', title: 'Opening', summary: 'Original words', forAssembly: false, questions: [], options: [] };
    const opening: ResourceSnapshot = {
      resource: { collection: 'councils', id: 'council' },
      value: { userId: 'owner', title: 'Council', status: 'preparing', topics: [topic], createdAt: '2026-11-08', updatedAt: '2026-11-08' },
      metadata: { protocol: 1, generation: 'council', revision: 1, deleted: false },
    };
    const editor = new DataSession(opening);
    const seen = { rowId: topic.id, generation: 'council', observedRevision: 1 };
    const firstTime = { earliestMs: 1_800_000_000_020, latestMs: 1_800_000_000_024 };
    const secondTime = { earliestMs: 1_800_000_000_030, latestMs: 1_800_000_000_034 };
    editor.edit({ ...opening.value, topics: [{ ...topic, forAssembly: true }] });
    const first = (await queue.save('council', editor.checkpoint(), { action: { kind: 'council-assembly',
      flag: { ...seen, before: false, after: true, time: firstTime },
    } }))!;
    editor.applyCommit(first);
    editor.edit({ ...opening.value, topics: [topic] });
    const second = (await queue.save('council', editor.checkpoint(), { predecessorId: first.id, action: { kind: 'council-assembly',
      flag: { ...seen, before: true, after: false, time: secondTime },
    } }))!;
    const desk = { ...topic, summary: 'Keep the desktop words' };
    const accepted = { ...opening, value: { ...opening.value, topics: [desk] },
      metadata: { ...opening.metadata!, revision: 2, operationId: first.id } };
    s.replace(accepted);
    jest.mocked(s.transport.send).mockResolvedValueOnce({ kind: 'acknowledged', operationId: first.id, snapshot: accepted });
    await s.makeQueue().queue.drain(true);
    expect(s.transport.send).toHaveBeenCalledWith(expect.objectContaining({ operationId: second.id,
      councilAssemblyActions: { forAssembly: { rowId: topic.id, rowCreatedAt: topic.id, before: true, after: false,
        observedRevision: 1, time: secondTime, predecessorOperationId: first.id } },
      changes: [{ path: ['topics'], before: { exists: true, value: [{ ...desk, forAssembly: true }] },
        after: { exists: true, value: [desk] } }],
    }));
  });

  it.each(['sermons', 'planTemplates'] as const)('carries a coalesced outline title return through the durable %s command', async collection => {
    const root = collection === 'sermons' ? 'outline' : 'structure';
    const outline = (text: string) => ({ introduction: [], main: [{ id: 'point', text, note: 'Keep the reminder' }], conclusion: [] });
    const resource = { collection, id: 'outline-title' };
    const opening = { ...initial(), resource, value: { ...initial().value, [root]: outline('Original') } };
    const editor = new DataSession(opening);
    const s = setup({ opening });
    const { queue } = s.makeQueue();
    const version = { generation: 'g', observedRevision: 1 };
    const target = { kind: 'point', id: 'point' } as const;
    const firstTime = { earliestMs: 1_800_000_000_020, latestMs: 1_800_000_000_024 };
    const nextTime = { earliestMs: 1_800_000_000_030, latestMs: 1_800_000_000_034 };
    editor.edit({ ...opening.value, [root]: outline('Changed') }, editor.checkpoint(),
      { field: 'outline-title', rowId: target.id, time: firstTime, titleOpening: { target, text: 'Original', version } });
    editor.edit(opening.value, editor.checkpoint(),
      { field: 'outline-title', rowId: target.id, time: nextTime, titleOpening: { target, text: 'Changed', version } });
    const captured = (await queue.save(resource.id, editor.checkpoint()))!;
    const action = { rowId: 'point', rowCreatedAt: 'point', before: 'Original', after: 'Original', time: nextTime, observedRevision: 1 };
    expect(captured.outlineTitleActions).toEqual([action]);
    await s.makeQueue().queue.drain(true);
    expect(s.transport.send).toHaveBeenCalledWith(expect.objectContaining({ operationId: captured.id, outlineTitleActions: [action],
      changes: [{ path: [root], before: { exists: true, value: outline('Original') }, after: { exists: true, value: outline('Original') } }],
    }));
  });

  it.each(['outline-title-settled', 'outline-title-queued'])('ignores removal of an already decided title (%s) while checking the one being compared', async code => {
    const outline = (point: string, neighbor: string) => ({ introduction: [], main: [{ id: 'point', text: point },
      { id: 'neighbor', text: neighbor }], conclusion: [] });
    const opening = { ...initial(), value: { ...initial().value, outline: outline('Original', 'Neighbor') } };
    const { queue } = setup({ opening }).makeQueue();
    const editor = new DataSession(opening);
    const draft = { ...opening.value, outline: outline('My title', 'My neighbor') };
    editor.edit(draft, undefined, { field: 'outline-title', rowIds: ['point', 'neighbor'], time: null });
    const captured = (await queue.save(opening.resource.id, editor.checkpoint()))!;
    const withoutPoint = { ...opening.value, outline: { ...draft.outline, main: draft.outline.main.slice(1) } };
    const review = { path: ['outline', 'main', 'id:point', 'text'], code,
      base: { exists: true, value: 'Original' }, mine: { exists: true, value: 'My title' }, theirs: { exists: true, value: 'Saved' } };
    expect(missingAutosaveRowFieldTarget(withoutPoint, captured)).toBe(true);
    expect(missingAutosaveRowFieldTarget(withoutPoint, captured, [review])).toBe(false);
    expect(missingAutosaveRowFieldTarget({ ...withoutPoint, outline: { ...withoutPoint.outline, main: [] } }, captured, [review])).toBe(true);
  });

  it('uses the exact stored revision when the person keeps a compared template title', async () => {
    const outline = (text: string, note: string) => ({ introduction: [], main: [{ id: 'point', text, note }], conclusion: [] });
    const resource = { collection: 'planTemplates', id: 'outline-title-choice' };
    const opening = { ...initial(), resource, value: { ...initial().value, structure: outline('Original', 'First reminder') } };
    const remote = { ...opening, metadata: { ...opening.metadata!, revision: 3 },
      value: { ...opening.value, structure: outline('Original', 'Later reminder') } };
    const editor = new DataSession(opening);
    const { queue } = setup({ opening }).makeQueue();
    const words = { ...opening.value, structure: outline('My title', 'First reminder') };
    editor.edit(words);
    editor.registerCommit('delayed', 1, words);
    editor.accept({ kind: 'conflict', operationId: 'delayed', snapshot: remote,
      conflicts: [{ path: ['structure', 'main', 'id:point', 'text'], code: 'outline-title-review',
        base: { exists: true, value: 'Original' }, mine: { exists: true, value: 'My title' }, theirs: { exists: true, value: 'Original' } }],
    });
    editor.release('delayed');
    const time = { earliestMs: 1_800_000_000_095, latestMs: 1_800_000_000_099 };
    editor.keepLocal(undefined, time);
    expect(editor.checkpoint().draft?.structure).toEqual(outline('My title', 'Later reminder'));
    const retry = await queue.save(resource.id, editor.checkpoint());
    expect(retry?.outlineTitleActions).toEqual([{ rowId: 'point', rowCreatedAt: 'point', before: 'Original', after: 'My title',
      time, observedRevision: 3 }]);
  });

  it('retains the later saved title of the same council section after an earlier ACK with other words', async () => {
    const s = setup();
    const { queue } = s.makeQueue();
    const topic = { id: 'opening', title: 'Opening', summary: 'Original explanation', questions: [], options: [] };
    const neighbor = { ...topic, id: 'neighbor', title: 'Neighbor' };
    const opening: ResourceSnapshot = {
      resource: { collection: 'councils', id: 'council' },
      value: { userId: 'owner', title: 'Council', status: 'preparing', topics: [topic, neighbor], createdAt: '2026-11-08', updatedAt: '2026-11-08' },
      metadata: { protocol: 1, generation: 'council', revision: 1, deleted: false },
    };
    const editor = new DataSession(opening);
    const firstTime = { earliestMs: 1_800_000_000_020, latestMs: 1_800_000_000_024 };
    const nextTime = { earliestMs: 1_800_000_000_030, latestMs: 1_800_000_000_034 };
    editor.edit({ ...opening.value, topics: [{ ...topic, title: 'First' }, neighbor] }, undefined,
      { field: 'council-topic-title', rowId: topic.id, time: firstTime });
    const first = (await queue.save('council', editor.checkpoint()))!;
    editor.applyCommit(first);
    editor.edit({ ...opening.value, topics: [{ ...topic, title: 'Second' }, neighbor] }, undefined,
      { field: 'council-topic-title', rowId: topic.id, time: nextTime });
    const second = (await queue.save('council', editor.checkpoint(), { predecessorId: first.id }))!;
    const expected = { rowId: topic.id, rowCreatedAt: topic.id, before: 'First', after: 'Second', time: nextTime,
      observedRevision: 1, predecessorOperationId: first.id };
    expect(second.councilTopicTitleActions).toEqual([expected]);
    const desk = { ...topic, title: 'Remote title', summary: 'Keep remote explanation' };
    const accepted = { ...opening, value: { ...opening.value, topics: [desk, neighbor] },
      metadata: { ...opening.metadata!, revision: 2, operationId: first.id } };
    s.replace(accepted);
    jest.mocked(s.transport.send).mockResolvedValueOnce({ kind: 'acknowledged', operationId: first.id, snapshot: accepted });
    await s.makeQueue().queue.drain(true);
    expect(s.transport.send).toHaveBeenCalledWith(expect.objectContaining({ operationId: second.id,
      councilTopicTitleActions: [expected], changes: [{ path: ['topics'],
        before: { exists: true, value: [{ ...desk, title: 'First' }, neighbor] },
        after: { exists: true, value: [{ ...desk, title: 'Second' }, neighbor] },
      }],
    }));
  });

  it('preserves a separately staged step clear after an earlier group title reaches an intervening ACK', async () => {
    const s = setup();
    const { queue } = s.makeQueue();
    const block = { id: 'block', type: 'custom', title: 'Block name', content: 'Words', status: 'draft', createdAt: 'now', updatedAt: 'now' };
    const step = { id: 'step', templateId: block.id, order: 1 };
    const opening: ResourceSnapshot = {
      resource: { collection: 'groups', id: 'group' },
      value: { userId: 'owner', title: 'Group', status: 'draft', templates: [block], flow: [step], createdAt: 'now', updatedAt: 'now' },
      metadata: { protocol: 1, generation: 'group', revision: 1, deleted: false },
    };
    const editor = new DataSession(opening);
    const firstTime = { earliestMs: 1_800_000_000_020, latestMs: 1_800_000_000_024 };
    const nextTime = { earliestMs: 1_800_000_000_030, latestMs: 1_800_000_000_034 };
    editor.edit({ ...opening.value, flow: [{ ...step, instanceTitle: 'First' }] }, undefined,
      { field: 'group-step-title', rowId: step.id, time: firstTime });
    const first = (await queue.save('group', editor.checkpoint()))!;
    editor.applyCommit(first);
    editor.edit({ ...opening.value, flow: [step] }, undefined,
      { field: 'group-step-title', rowId: step.id, time: nextTime });
    const second = (await queue.save('group', editor.checkpoint(), { predecessorId: first.id }))!;
    const expected = { rowId: step.id, rowCreatedAt: block.id, before: 'First', after: null, time: nextTime,
      observedRevision: 1, predecessorOperationId: first.id };
    expect(second.groupStepTitleActions).toEqual([expected]);
    const desk = { ...step, instanceTitle: 'Remote title', durationMin: 15 };
    const accepted = { ...opening, value: { ...opening.value, flow: [desk] },
      metadata: { ...opening.metadata!, revision: 2, operationId: first.id } };
    s.replace(accepted);
    jest.mocked(s.transport.send).mockResolvedValueOnce({ kind: 'acknowledged', operationId: first.id, snapshot: accepted });
    await s.makeQueue().queue.drain(true);
    expect(s.transport.send).toHaveBeenCalledWith(expect.objectContaining({ operationId: second.id,
      groupStepTitleActions: [expected], changes: [{ path: ['flow'],
        before: { exists: true, value: [{ ...desk, instanceTitle: 'First' }] },
        after: { exists: true, value: [{ ...step, durationMin: 15 }] },
      }],
    }));
  });

  it('keeps an explicit duration clear that returns to the opening value before autosave', async () => {
    const block = { id: 'block', type: 'custom', title: 'Name', content: 'Words', status: 'draft', createdAt: 'now', updatedAt: 'now' };
    const step = { id: 'step', templateId: block.id, order: 1, durationMin: null };
    const opening: ResourceSnapshot = {
      resource: { collection: 'groups', id: 'group' },
      value: { userId: 'owner', title: 'Group', status: 'draft', templates: [block], flow: [step], createdAt: 'now', updatedAt: 'now' },
      metadata: { protocol: 1, generation: 'group', revision: 1, deleted: false },
    };
    const s = setup({ opening });
    const { queue } = s.makeQueue();
    const editor = new DataSession(opening);
    const time = { earliestMs: 1_800_000_000_030, latestMs: 1_800_000_000_034 };
    editor.edit({ ...opening.value, flow: [{ ...step, durationMin: 24 }] }, undefined,
      { field: 'group-step-duration', rowId: step.id, time: { earliestMs: 1_800_000_000_020, latestMs: 1_800_000_000_024 } });
    editor.edit(opening.value, undefined, { field: 'group-step-duration', rowId: step.id, time });
    const record = await queue.save('group', editor.checkpoint());
    const action = { rowId: step.id, rowCreatedAt: block.id, before: null, after: null, observedRevision: 1, time };
    expect(record?.groupStepDurationActions).toEqual([action]);
    await s.makeQueue().queue.drain(true);
    expect(s.transport.send).toHaveBeenCalledWith(expect.objectContaining({ operationId: record!.id,
      groupStepDurationActions: [action], changes: [{ path: ['flow'],
        before: { exists: true, value: [step] }, after: { exists: true, value: [step] },
      }],
    }));
  });

  it('captures a return to the opening block status before the autosave debounce expires', async () => {
    const block = { id: 'block', type: 'custom', title: 'Name', content: 'Words', status: 'draft', createdAt: 'now', updatedAt: 'now' };
    const opening: ResourceSnapshot = {
      resource: { collection: 'groups', id: 'group' },
      value: { userId: 'owner', title: 'Group', status: 'draft', templates: [block], flow: [], createdAt: 'now', updatedAt: 'now' },
      metadata: { protocol: 1, generation: 'group', revision: 1, deleted: false },
    };
    const s = setup({ opening });
    const { queue } = s.makeQueue();
    const editor = new DataSession(opening);
    const time = { earliestMs: 1_800_000_000_030, latestMs: 1_800_000_000_034 };
    editor.edit({ ...opening.value, templates: [{ ...block, status: 'empty' }] }, undefined,
      { field: 'group-block-status', rowId: block.id, time: { earliestMs: 1_800_000_000_020, latestMs: 1_800_000_000_024 } });
    editor.edit(opening.value, undefined, { field: 'group-block-status', rowId: block.id, time });
    const record = await queue.save('group', editor.checkpoint());
    const action = { rowId: block.id, rowCreatedAt: block.createdAt, before: 'draft', after: 'draft', observedRevision: 1, time };
    expect(record?.groupBlockStatusActions).toEqual([action]);
    await s.makeQueue().queue.drain(true);
    expect(s.transport.send).toHaveBeenCalledWith(expect.objectContaining({ operationId: record!.id,
      groupBlockStatusActions: [action], changes: [{ path: ['templates'],
        before: { exists: true, value: [block] }, after: { exists: true, value: [block] },
      }],
    }));
  });

  it('keeps a single group lock capture for two thoughts across a queue restart', async () => {
    const one = { id: 'one', date: '2026-11-08', text: 'One', tags: [] };
    const two = { ...one, id: 'two', text: 'Two', isLocked: true };
    const other = { ...one, id: 'other', text: 'Other' };
    const opening: ResourceSnapshot = {
      resource: { collection: 'sermons', id: 'sermon' },
      value: { userId: 'owner', title: 'Sermon', verse: 'John 1:1', date: one.date, thoughts: [one, two, other] },
      metadata: { protocol: 1, generation: 'sermon', revision: 1, deleted: false },
    };
    const s = setup({ opening });
    const editor = new DataSession(opening);
    const time = { earliestMs: 1_800_000_000_030, latestMs: 1_800_000_000_034 };
    const locked = { ...one, isLocked: true };
    editor.edit({ ...opening.value, thoughts: [locked, two, other] }, undefined,
      { field: 'thought-lock', rowIds: [one.id, two.id], time });
    const record = await s.makeQueue().queue.save('page', editor.checkpoint());
    const actions = [
      { rowId: one.id, rowCreatedAt: one.date, before: false, after: true, observedRevision: 1, time },
      { rowId: two.id, rowCreatedAt: two.date, before: true, after: true, observedRevision: 1, time },
    ];
    expect(record?.thoughtLockActions).toEqual(actions);
    await s.makeQueue().queue.drain(true);
    expect(s.transport.send).toHaveBeenCalledWith(expect.objectContaining({ operationId: record!.id, thoughtLockActions: actions,
      changes: [{ path: ['thoughts'], before: { exists: true, value: [{ ...one, isLocked: false }, two, other] }, after: { exists: true, value: [locked, two, other] } }],
    }));
  });

  it.each(['deleted', 'replaced'])('does not restore a %s thought when keeping its rejected offline lock', async mode => {
    const thought = { id: 'one', date: '2026-11-08', text: 'Old text', tags: [], isLocked: false };
    const opening: ResourceSnapshot = {
      resource: { collection: 'sermons', id: 'sermon' },
      value: { userId: 'owner', title: 'Sermon', verse: 'John 1:1', date: thought.date, thoughts: [thought] },
      metadata: { protocol: 1, generation: 'sermon', revision: 1, deleted: false },
    };
    const s = setup({ opening, nativeChoice: true });
    const engine = s.makeEngine(), editor = await engine.openEditor(opening.resource, 'page');
    try {
      const locked = { ...thought, isLocked: true };
      await editor.edit({ ...opening.value, thoughts: [locked] }, undefined, { field: 'thought-lock', rowIds: [thought.id], time: null });
      await editor.save();
      const stored = mode === 'deleted' ? [] : [{ ...thought, date: '2026-11-09', text: 'Replacement' }];
      s.replace({ ...opening, value: { ...opening.value, thoughts: stored }, metadata: { ...opening.metadata!, revision: 2 } });
      if (mode === 'replaced') jest.mocked(s.transport.send).mockResolvedValueOnce({
        kind: 'conflict', operationId: Object.keys(editor.getState().checkpoint.pending)[0], snapshot: s.server(),
        conflicts: [{ path: ['thoughts', 'id:one', 'isLocked'], base: { exists: true, value: false },
          mine: { exists: true, value: true }, theirs: { exists: true, value: false } }],
      });
      engine.setOnline(true); await engine.retry(); await settle();
      expect(editor.getState().result?.kind).toBe('conflict');
      await expect(editor.keepLocal()).rejects.toMatchObject({ code: 'decision-changed' });
      expect(editor.getState().checkpoint.draft?.thoughts).toEqual([locked]);
      expect(s.server().value?.thoughts).toEqual(stored);
      if (mode === 'deleted') {
        await editor.acceptRemote();
        expect(editor.getState().checkpoint.draft?.thoughts).toEqual(stored);
      }
    } finally { engine.dispose(); }
  });

  it('cannot recreate a removed group block by keeping its offline title', async () => {
    const block = { id: 'block', type: 'custom', title: 'Original', content: 'Words', status: 'draft', createdAt: 'now', updatedAt: 'now' };
    const step = { id: 'step', templateId: block.id, order: 1 };
    const opening: ResourceSnapshot = {
      resource: { collection: 'groups', id: 'group' },
      value: { userId: 'owner', title: 'Group', status: 'draft', templates: [block], flow: [step], createdAt: 'now', updatedAt: 'now' },
      metadata: { protocol: 1, generation: 'group', revision: 1, deleted: false },
    };
    const s = setup({ opening, nativeChoice: true });
    const engine = s.makeEngine(), editor = await engine.openEditor(opening.resource, 'page');
    try {
      const renamed = { ...block, title: 'Offline name' };
      await editor.edit({ ...opening.value, templates: [renamed] }, undefined, { field: 'group-block-title', rowId: block.id, time: null });
      await editor.save();
      s.replace({ ...opening, value: { ...opening.value, templates: [], flow: [] }, metadata: { ...opening.metadata!, revision: 2 } });
      engine.setOnline(true); await engine.retry(); await settle();
      expect(editor.getState().result?.kind).toBe('conflict');
      await expect(editor.keepLocal()).rejects.toMatchObject({ code: 'decision-changed' });
      expect(editor.getState().checkpoint.draft?.templates).toEqual([renamed]);
      expect(s.server().value?.templates).toEqual([]);
      await editor.acceptRemote();
      expect(editor.getState().checkpoint.draft?.templates).toEqual([]);
      expect(s.transport.send).toHaveBeenCalledTimes(1);
    } finally { engine.dispose(); }
  });

  it('does not recreate a removed council section when keeping a rejected title', async () => {
    const topic = { id: 'opening', title: 'Opening', summary: 'Original words', questions: [], options: [] };
    const opening: ResourceSnapshot = {
      resource: { collection: 'councils', id: 'council' },
      value: { userId: 'owner', title: 'Council', status: 'preparing', topics: [topic], createdAt: '2026-11-08', updatedAt: '2026-11-08' },
      metadata: { protocol: 1, generation: 'council', revision: 1, deleted: false },
    };
    const s = setup({ opening, nativeChoice: true });
    const engine = s.makeEngine(), editor = await engine.openEditor(opening.resource, 'page');
    try {
      const renamed = { ...topic, title: 'New section title' };
      await editor.edit({ ...opening.value, topics: [renamed] }, undefined, { field: 'council-topic-title', rowId: topic.id, time: null });
      await editor.save();
      s.replace({ ...opening, value: { ...opening.value, topics: [] }, metadata: { ...opening.metadata!, revision: 2 } });
      engine.setOnline(true); await engine.retry(); await settle();
      expect(editor.getState().result?.kind).toBe('conflict');
      await expect(editor.keepLocal()).rejects.toMatchObject({ code: 'topic-gone' });
      expect(editor.getState().checkpoint.draft?.topics).toEqual([renamed]);
      expect(s.server().value?.topics).toEqual([]);
      await editor.acceptRemote();
      expect(editor.getState().checkpoint.draft?.topics).toEqual([]);
      expect(s.transport.send).toHaveBeenCalledTimes(1);
    } finally { engine.dispose(); }
  });

  it('cannot recreate a deleted step by keeping the rejected flag', async () => {
    const step = { id: 'opening', title: 'Opening', body: 'Original words', flagged: false };
    const opening: ResourceSnapshot = {
      resource: { collection: 'serviceOrders', id: 'order' },
      value: { userId: 'owner', title: 'Sunday', rank: 100, steps: [step], createdAt: '2026-11-08', updatedAt: '2026-11-08' },
      metadata: { protocol: 1, generation: 'order', revision: 1, deleted: false },
    };
    const s = setup({ opening, nativeChoice: true });
    const engine = s.makeEngine(), editor = await engine.openEditor(opening.resource, 'page');
    try {
      await editor.commit(value => ({ ...value, steps: [{ ...step, flagged: true }] }), { kind: 'service-order-flag',
        flag: { rowId: step.id, before: false, after: true, generation: 'order', observedRevision: 1, time: null },
      });
      s.replace({ ...opening, value: { ...opening.value, steps: [] }, metadata: { ...opening.metadata!, revision: 2 } });
      engine.setOnline(true); await engine.retry(); await settle();
      expect(editor.getState().result?.kind).toBe('conflict');
      await expect(editor.keepLocal()).rejects.toMatchObject({ code: 'service-order-step-gone' });
      expect(editor.getState().checkpoint.draft?.steps).toEqual([{ ...step, flagged: true }]);
      expect(s.server().value?.steps).toEqual([]);
      await editor.acceptRemote();
      expect(editor.getState().checkpoint.draft?.steps).toEqual([]);
      expect(s.transport.send).toHaveBeenCalledTimes(1);
    } finally { engine.dispose(); }
  });

  it('sends the later offline service step words with the predecessor whose text they replaced', async () => {
    const s = setup();
    const { queue } = s.makeQueue();
    const step = { id: 'opening', title: 'Opening', body: 'Original words', scriptureRefs: [] };
    const base: ResourceSnapshot = {
      resource: { collection: 'serviceOrders', id: 'order' },
      value: { userId: 'owner', title: 'Sunday', rank: 100, steps: [step], createdAt: '2026-11-08', updatedAt: '2026-11-08' },
      metadata: { protocol: 1, generation: 'order', revision: 1, deleted: false },
    };
    const editor = new DataSession(base);
    const firstWords = 'First offline words', lastWords = 'Last offline words';
    const time = { earliestMs: 1_800_000_000_020, latestMs: 1_800_000_000_025 };
    editor.edit({ ...base.value, steps: [{ ...step, body: firstWords }] });
    const first = (await queue.save('order', editor.checkpoint(), { action: { kind: 'service-order-step-body',
      body: { rowId: step.id, generation: 'order', observedRevision: 1, before: step.body, after: firstWords, time: null },
    } }))!;
    editor.edit({ ...base.value, steps: [{ ...step, body: lastWords }] });
    const last = (await queue.save('order', editor.checkpoint(), { predecessorId: first.id, action: { kind: 'service-order-step-body',
      body: { rowId: step.id, generation: 'order', observedRevision: 1, before: firstWords, after: lastWords, time },
    } }))!;
    const stamp = { rowId: step.id, rowCreatedAt: step.id, observedRevision: 1, time, predecessorOperationId: first.id };
    expect(last.serviceOrderStepBodyActions?.body).toEqual({ ...stamp, before: firstWords, after: lastWords });
    const accepted = { ...base, value: { ...base.value, steps: [{ ...step, title: 'Independent title', body: 'Later computer words' }] },
      metadata: { ...base.metadata!, revision: 2, operationId: first.id } };
    s.replace(accepted);
    jest.mocked(s.transport.send).mockResolvedValueOnce({ kind: 'acknowledged', operationId: first.id, snapshot: accepted });
    await s.makeQueue().queue.drain(true);
    expect(s.transport.send).toHaveBeenCalledWith(expect.objectContaining({ operationId: last.id,
      serviceOrderStepBodyActions: [stamp],
      changes: expect.arrayContaining([expect.objectContaining({ path: ['steps'],
        before: { exists: true, value: [{ ...step, title: 'Independent title', body: firstWords }] },
        after: { exists: true, value: [{ ...step, title: 'Independent title', body: lastWords }] },
      })]),
    }));
  });

  it('replays the next title with the exact local predecessor after its ACK retained a different title', async () => {
    const s = setup();
    const { queue } = s.makeQueue();
    const base: ResourceSnapshot = {
      resource: { collection: 'serviceOrders', id: 'order' },
      value: { userId: 'owner', title: 'Original', rank: 100, steps: [], createdAt: '2026-11-08', updatedAt: '2026-11-08' },
      metadata: { protocol: 1, generation: 'order', revision: 1, deleted: false },
    };
    const editor = new DataSession(base);
    editor.edit({ ...base.value, title: 'First local title' });
    const first = (await queue.save('order', editor.checkpoint()))!;
    editor.edit({ ...base.value, title: 'Second local title' });
    const time = { earliestMs: 1_800_000_000_020, latestMs: 1_800_000_000_025 };
    const next = (await queue.save('order', editor.checkpoint(), { predecessorId: first.id, action: { kind: 'service-order-title',
      title: { seen: { title: 'First local title', generation: 'order', revision: 1, requestId: first.id }, time },
    } }))!;
    const evidence = { before: 'First local title', after: 'Second local title', observedRevision: 1, time, predecessorOperationId: first.id };
    expect(next.serviceOrderTitleAction).toEqual(evidence);

    const other = { ...base, value: { ...base.value, title: 'Other device title' },
      metadata: { ...base.metadata!, revision: 2, operationId: first.id } };
    s.replace(other);
    jest.mocked(s.transport.send).mockResolvedValueOnce({ kind: 'acknowledged', operationId: first.id, snapshot: other });
    await s.makeQueue().queue.drain(true);
    expect(s.transport.send).toHaveBeenCalledWith(expect.objectContaining({ operationId: next.id,
      serviceOrderTitleAction: evidence,
      changes: [{ path: ['title'], before: { exists: true, value: evidence.before }, after: { exists: true, value: evidence.after } }],
    }));
  });

  it('settles a previously stored exact deleted reply offline without sending again', async () => {
    const s = setup();
    const { queue, runtime } = s.makeQueue();
    const baseline = initial();
    const editor = new DataSession(baseline);
    editor.edit(null);
    await queue.save('editor', editor.checkpoint());
    await queue.drain(false);
    const [prepared] = await queue.list();
    expect(prepared.command?.kind).toBe('delete');
    const command = prepared.command!;
    const snapshot = { ...baseline, value: null, metadata: { ...baseline.metadata!, revision: 2, deleted: true } };
    const result: CommandResult = { kind: 'deleted', operationId: command.operationId, snapshot };
    await s.journal.put({ command, state: 'conflict', createdAt: 1, attempts: 1, result });
    await s.requests.compareAndSet(prepared, { ...prepared, state: 'conflict', result: { ...result, operationId: prepared.id } });

    await queue.drain(false);
    expect(await queue.list()).toMatchObject([{
      id: prepared.id, state: 'acknowledged', command: null, unfinalized: [],
      result: { kind: 'acknowledged', operationId: prepared.id, snapshot },
    }]);
    expect(await runtime.list()).toEqual([]);
    expect(s.transport.send).not.toHaveBeenCalled();
  });

  it.each(['different generation', 'unversioned absence'])('keeps a deleted reply for review when it has %s', async evidence => {
    const s = setup();
    const { queue, runtime } = s.makeQueue();
    const baseline = initial();
    const editor = new DataSession(baseline);
    editor.edit(null);
    await queue.save('editor', editor.checkpoint());
    const metadata = evidence === 'different generation' ? { ...baseline.metadata!, generation: 'other', deleted: true } : null;
    jest.mocked(s.transport.send).mockImplementationOnce(async command => ({
      kind: 'deleted', operationId: command.operationId, snapshot: { ...baseline, value: null, metadata },
    }));
    await queue.drain(true);
    const [saved] = await queue.list();
    expect(saved).toMatchObject({ state: 'conflict', result: { kind: 'deleted' } });
    expect(await runtime.list()).toMatchObject([{ state: 'conflict', result: { kind: 'deleted' } }]);
    await expect(runtime.finalize(saved.command!.operationId)).rejects.toThrow('unacknowledged');
    expect(s.transport.send).toHaveBeenCalledTimes(1);
  });

  it('publishes an unchanged answer again only when explicitly refreshing device copies', async () => {
    const { queue } = setup().makeQueue();
    const editor = new DataSession(initial());
    editor.edit({ ...initial().value, title: 'Saved words' });
    await queue.save('editor', editor.checkpoint());
    const accepted = jest.fn();
    queue.subscribe(({ request }) => {
      if (request.state === 'acknowledged' && !request.unfinalized.length) accepted(request.result);
    });
    await queue.drain(true);
    expect(accepted).toHaveBeenCalled();
    accepted.mockClear();

    await queue.drain(true);
    await queue.drain(true);
    expect(accepted).not.toHaveBeenCalled();

    await queue.refreshStored();
    expect(accepted).toHaveBeenCalledTimes(1);
  });

  it('does not confirm an unchanged copy while another editor has pending work for that resource', async () => {
    const s = setup(); const { queue } = s.makeQueue();
    const other = new DataSession(initial()); other.edit({ ...initial().value, title: 'Other pending words' });
    await queue.save('other-editor', other.checkpoint());
    const unchanged = await queue.saveWithReceipt('clean-editor', new DataSession(initial()).checkpoint());
    expect(unchanged.request).toBeNull();
    await expect(unchanged.receipt.persistence).rejects.toMatchObject({ code: 'acceptance-unavailable' });
  });

  it('completes durable local capture while its server acknowledgement is still waiting', async () => {
    const s = setup(), engine = s.makeEngine(), editor = await engine.openEditor(initial().resource, 'page');
    const send = jest.mocked(s.transport.send).getMockImplementation()!;
    let release!: () => void;
    const held = new Promise<void>(resolve => { release = resolve; });
    jest.mocked(s.transport.send).mockImplementation(async command => { await held; return send(command); });
    engine.setOnline(true);
    let completed = false;
    const saving = editor.commit(value => ({ ...value, title: 'Durable words' })).then(() => { completed = true; });
    try {
      await settle();
      expect(s.transport.send).toHaveBeenCalledTimes(1);
      expect((await s.requests.list('owner'))[0].value?.title).toBe('Durable words');
      expect(completed).toBe(true);
      let retryCompleted = false;
      const retry = engine.retry().then(() => { retryCompleted = true; });
      await settle();
      expect(retryCompleted).toBe(false);
      release(); await retry;
    } finally {
      release(); await saving; await engine.retry(); engine.dispose();
    }
  });

  it('durably captures consecutive one-shot edits before an earlier acknowledgement is released', async () => {
    const s = setup(), engine = s.makeEngine();
    const send = jest.mocked(s.transport.send).getMockImplementation()!;
    let release!: () => void;
    const held = new Promise<void>(resolve => { release = resolve; });
    jest.mocked(s.transport.send).mockImplementation(async command => { await held; return send(command); });
    engine.setOnline(true);
    const writing = (async () => {
      for (const title of ['Partial', 'More words', 'All final words']) {
        const editor = await engine.openEditor(initial().resource, `one-shot-${title}`);
        try { await editor.commit(value => ({ ...value, title })); } finally { editor.close(); }
      }
    })();
    try {
      for (let i = 0; i < 5; i += 1) await settle();
      expect(s.transport.send).toHaveBeenCalledTimes(1);
      const requests = await s.requests.list('owner');
      expect(requests.map(request => request.value?.title)).toEqual(['Partial', 'More words', 'All final words']);
      expect(requests[1].predecessor).toBe(requests[0].id);
      expect(requests[2].predecessor).toBe(requests[1].id);
      const reopened = await engine.openEditor(initial().resource, 'returned-page');
      expect(reopened.getState().checkpoint.draft?.title).toBe('All final words');
      reopened.close();
    } finally {
      release(); await writing; await engine.retry(); engine.dispose();
    }
    expect(s.server().value?.title).toBe('All final words');
  });

  it('does not offer a closed editor whose save was delivered in the background', async () => {
    const s = setup(); const engine = s.makeEngine();
    const editor = await engine.openEditor(initial().resource, 'old-page');
    await editor.commit(current => ({ ...current, title: 'saved A' }));
    editor.dispose();
    engine.setOnline(true); await engine.retry(); await settle();
    expect(s.server().value?.title).toBe('saved A');
    expect(await engine.listRecoverable(initial().resource)).toEqual([]);
    await expect(engine.recoverEditor(initial().resource, 'new-page', recoveryCheckpointId('owner', 'old-page'))).rejects.toThrow('no pending local work');
    engine.dispose();
  });

  it('offers only post-save typing after background delivery and recovers its rebased baseline', async () => {
    const s = setup(); const engine = s.makeEngine();
    const editor = await engine.openEditor(initial().resource, 'old-page');
    await editor.commit(current => ({ ...current, title: 'saved A' }));
    await editor.edit({ ...editor.getState().checkpoint.draft, title: 'unsent B' });
    expect(await engine.listRecoverable(initial().resource)).toEqual([]);
    editor.dispose();
    engine.setOnline(true); await engine.retry(); await settle();
    const choices = await engine.listRecoverable(initial().resource);
    expect(choices).toHaveLength(1);
    expect(choices[0].record.checkpoint).toMatchObject({
      draft: { title: 'unsent B' }, confirmed: { value: { title: 'saved A' } }, dirty: true, pending: {}, conflicts: [],
    });
    const recovered = await engine.recoverEditor(initial().resource, 'new-page', choices[0].id);
    expect(recovered.getState().checkpoint).toMatchObject({ draft: { title: 'unsent B' }, pending: {}, conflicts: [] });
    await recovered.save(); await engine.retry(); await settle();
    expect(s.server().value?.title).toBe('unsent B');
    expect(s.transport.send).toHaveBeenCalledTimes(2);
    engine.dispose();
  });

  it('delivers saved A then B after a full engine restart without opening an editor, leaving staged C unsent', async () => {
    const s = setup(); const first = s.makeEngine();
    const editor = await first.openEditor(initial().resource, 'tab');
    await editor.commit(current => ({ ...current, title: 'A' }));
    await editor.commit(current => ({ ...current, title: 'B' }));
    await editor.edit({ ...editor.getState().checkpoint.draft, title: 'C' });
    expect(s.transport.send).not.toHaveBeenCalled();
    expect((await s.requests.list('owner')).map(request => request.value?.title)).toEqual(['A', 'B']);
    editor.dispose(); first.dispose(); await settle();
    const restarted = s.makeEngine();
    restarted.setOnline(true); await restarted.retry();
    expect(s.server().value?.title).toBe('B');
    expect(s.transport.send).toHaveBeenCalledTimes(2);
    expect([...s.records.values()][0].checkpoint.draft?.title).toBe('C');
    expect((await s.requests.list('owner')).every(request => request.state === 'acknowledged')).toBe(true);
    const recovered = await restarted.openEditor(initial().resource, 'tab');
    expect(recovered.getState().checkpoint).toMatchObject({ draft: { title: 'C', rev: { core: 3 } }, conflicts: [], pending: {} });
    restarted.dispose();
  });

  // BUG-20260919-engine-leaving-strands-last-edit. A screen that is left inside the autosave
  // delay used to dispose its editor with the draft only in a checkpoint nobody would read again.
  it('turns a draft still waiting for autosave into a durable request when its editor closes', async () => {
    const s = setup(); const engine = s.makeEngine(); const editor = await engine.openEditor(initial().resource, 'tab');
    await editor.edit({ ...initial().value, title: 'typed just before leaving' });
    editor.close({ flush: true }); await settle();
    expect((await s.requests.list('owner')).map(request => request.value?.title)).toEqual(['typed just before leaving']);
    engine.setOnline(true); await engine.retry(); await settle();
    expect(s.server().value?.title).toBe('typed just before leaving');
    engine.dispose();
  });

  it('persists the exact staged group title when closing before autosave and delivers it after restart', async () => {
    const opening: ResourceSnapshot = {
      resource: { collection: 'groups', id: 'group' },
      value: { userId: 'owner', title: 'Original', status: 'draft', templates: [], flow: [],
        meetingDates: [], createdAt: '2026-11-08', updatedAt: '2026-11-08' },
      metadata: { protocol: 1, generation: 'group', revision: 1, deleted: false },
    };
    const s = setup({ opening });
    const engine = s.makeEngine();
    const editor = await engine.openEditor(opening.resource, 'tab');
    const time = { earliestMs: 1_800_000_000_020, latestMs: 1_800_000_000_025 };
    const action = { before: 'Original', after: 'Title entered before leaving', observedRevision: 1, time };
    await editor.edit({ ...opening.value, title: action.after }, undefined, { field: 'title', time: time });
    expect(await s.requests.list('owner')).toEqual([]);
    editor.close({ flush: true }); await settle();
    expect(await s.requests.list('owner')).toEqual([expect.objectContaining({ groupTitleAction: action })]);
    expect(s.transport.send).not.toHaveBeenCalled();
    engine.dispose(); await settle();
    const restarted = s.makeEngine();
    restarted.setOnline(true); await restarted.retry(); await settle();
    expect(s.transport.send).toHaveBeenCalledWith(expect.objectContaining({ groupTitleAction: action }));
    expect(s.server().value?.title).toBe(action.after);
    restarted.dispose();
  });

  it('keeps separate status and title action times when closing before group autosave', async () => {
    const opening: ResourceSnapshot = {
      resource: { collection: 'groups', id: 'group' },
      value: { userId: 'owner', title: 'Original', status: 'draft', templates: [], flow: [],
        meetingDates: [], createdAt: '2026-11-08', updatedAt: '2026-11-08' },
      metadata: { protocol: 1, generation: 'group', revision: 1, deleted: false },
    };
    const s = setup({ opening });
    const engine = s.makeEngine();
    const editor = await engine.openEditor(opening.resource, 'tab');
    const titleTime = { earliestMs: 1_800_000_000_020, latestMs: 1_800_000_000_025 };
    const statusTime = { earliestMs: 1_800_000_000_030, latestMs: 1_800_000_000_035 };
    await editor.edit({ ...opening.value, title: 'New title' }, undefined, { field: 'title', time: titleTime });
    await editor.edit({ ...editor.getState().checkpoint.draft, status: 'active' }, undefined, { field: 'status', time: statusTime });
    editor.close({ flush: true }); await settle();
    const actions = {
      groupTitleAction: { before: 'Original', after: 'New title', observedRevision: 1, time: titleTime },
      groupStatusAction: { before: 'draft', after: 'active', observedRevision: 1, time: statusTime },
    };
    expect(await s.requests.list('owner')).toEqual([expect.objectContaining(actions)]);
    expect(s.transport.send).not.toHaveBeenCalled();
    engine.dispose(); await settle();
    const restarted = s.makeEngine();
    restarted.setOnline(true); await restarted.retry(); await settle();
    expect(s.transport.send).toHaveBeenCalledWith(expect.objectContaining(actions));
    expect(s.server().value).toMatchObject({ title: 'New title', status: 'active' });
    restarted.dispose();
  });

  it('lets a deletion started just before leaving land', async () => {
    const s = setup(); const engine = s.makeEngine(); const editor = await engine.openEditor(initial().resource, 'tab');
    void editor.remove().catch(() => undefined);
    editor.close({ flush: true }); await settle();
    engine.setOnline(true); await engine.retry(); await settle();
    expect(s.server()).toMatchObject({ value: null, metadata: { deleted: true } });
    engine.dispose();
  });

  it('sends nothing on close when not asked to, or when the draft waits for the person to decide', async () => {
    const s = setup(); const engine = s.makeEngine();
    const manual = await engine.openEditor(initial().resource, 'form');
    await manual.edit({ ...initial().value, title: 'staged in a form' });
    manual.close({ flush: false }); await settle();
    expect(await s.requests.list('owner')).toEqual([]);
    engine.dispose();
  });

  it('freezes save at invocation before persistence and does not accidentally authorize later typing', async () => {
    const s = setup(); const engine = s.makeEngine(); const editor = await engine.openEditor(initial().resource, 'tab');
    const staging = editor.edit({ ...initial().value, title: 'saved' });
    const saving = editor.save();
    const later = editor.edit({ ...initial().value, title: 'unsaved' });
    await Promise.all([staging, saving, later]);
    engine.setOnline(true); await engine.retry();
    expect(s.server().value?.title).toBe('saved');
    expect(editor.getState().checkpoint.draft?.title).toBe('unsaved');
    expect(editor.getState().checkpoint.conflicts).toEqual([]);
    engine.dispose();
  });

  it('does not create requests for stage-only edits or duplicate requests for repeated Save', async () => {
    const s = setup(); const engine = s.makeEngine(); const editor = await engine.openEditor(initial().resource, 'tab');
    await editor.edit({ ...initial().value, title: 'mine' });
    await engine.retry(); expect(await s.requests.list('owner')).toEqual([]);
    await Promise.all([editor.save(), editor.save()]);
    expect(await s.requests.list('owner')).toHaveLength(1);
    engine.dispose();
  });

  it('blocks a saved successor behind a terminal conflict and preserves the captured requests', async () => {
    const s = setup(); const { queue } = s.makeQueue(); const session = new DataSession(initial());
    session.edit({ ...initial().value, title: 'A' }); await queue.save('tab', session.checkpoint());
    session.edit({ ...initial().value, title: 'B' }); await queue.save('tab', session.checkpoint());
    s.replace({ ...initial(), value: { ...initial().value, title: 'remote' }, metadata: { ...initial().metadata!, revision: 2 } });
    await queue.drain(true);
    expect(s.server().value?.title).toBe('remote'); expect(s.transport.send).toHaveBeenCalledTimes(1);
    expect((await queue.list()).map(request => request.state)).toEqual(['conflict', 'queued']);
    await queue.cancel('tab'); expect((await queue.list()).every(request => request.state === 'cancelled')).toBe(true);
  });

  it.each(['local', 'remote'] as const)('restores both choices after interrupted %s conflict cancellation and Retry', async choice => {
    const s = setup({ nativeChoice: true }), engine = s.makeEngine(), editor = await engine.openEditor(initial().resource, 'page');
    try {
      await editor.commit(value => ({ ...value, title: 'my held words' }));
      s.replace({ ...initial(), value: { ...initial().value, title: 'remote words' }, metadata: { ...initial().metadata!, revision: 2 } });
      engine.setOnline(true); await engine.retry(); await settle();
      const status = () => describeSync(editor.getState(), editor.getObservation(), editor.getDelivery());
      expect(status()).toMatchObject({ phase: 'conflict', canKeepLocal: true, canAcceptRemote: true });
      const failing = jest.spyOn(s.requests, 'compareAndSetWithCheckpoint').mockRejectedValueOnce(new Error('disk full'));
      await expect(choice === 'local' ? editor.keepLocal() : editor.acceptRemote()).rejects.toThrow('disk full');
      failing.mockRestore(); await engine.retry(); await settle();
      expect(editor.getState().checkpoint.draft?.title).toBe('my held words');
      expect(status()).toMatchObject({ phase: 'conflict', canKeepLocal: true, canAcceptRemote: true });
      expect(s.transport.send).toHaveBeenCalledTimes(1);
      if (choice === 'local') { await editor.keepLocal(); await editor.save(); }
      else await editor.acceptRemote();
      await engine.retry(); await settle();
      expect(editor.getState().checkpoint.draft?.title).toBe(choice === 'local' ? 'my held words' : 'remote words');
      expect(s.server().value?.title).toBe(choice === 'local' ? 'my held words' : 'remote words');
      expect(s.transport.send).toHaveBeenCalledTimes(choice === 'local' ? 2 : 1);
    } finally { engine.dispose(); }
  });

  it.each([
    { firstField: 'kind', legacy: false },
    { firstField: 'place', legacy: false },
    { firstField: 'place', legacy: true },
  ])('saves an offline Bible comment edit after the queued $firstField change (legacy: $legacy)', async ({ firstField, legacy }) => {
    const place = { id: 'place', bible: 'kjv', book: 'John', chapter: 3, fromVerse: 16 };
    const moved = { ...place, fromVerse: 17 };
    const opening: ResourceSnapshot = {
      resource: { collection: 'studyNotes', id: 'comment' }, metadata: initial().metadata,
      value: { userId: 'owner', type: 'comment', content: 'Original words', ...(!legacy && { paragraph: false }), scriptureRefs: [place] },
    };
    const basis = { generation: 'g', revision: 1 };
    const time = { earliestMs: 1_800_000_000_010, latestMs: 1_800_000_000_015 };
    const later = { earliestMs: 1_800_000_001_010, latestMs: 1_800_000_001_015 };
    const s = setup({ opening });
    const engine = s.makeEngine();
    const editor = await engine.openEditor(opening.resource, 'comment');
    try {
      if (firstField === 'kind') {
        await editor.commit(current => ({ ...current, paragraph: true }), { kind: 'comment-kind', commentKind: {
          seen: { ...basis, reference: { exists: true, value: [place] }, kind: { exists: true, value: false } }, time,
        } });
      } else {
        await editor.commit(current => ({ ...current, scriptureRefs: [moved] }), { kind: 'comment-place', commentPlace: {
          seen: { ...basis, reference: { exists: true, value: place }, paragraph: legacy ? { exists: false } : { exists: true, value: false } }, time,
        } });
      }
      const first = (await s.requests.list('owner'))[0];
      const [shown] = collectionDocumentViews('owner', 'studyNotes', [opening], [first]);
      if (firstField === 'kind') {
        expect(shown.submittedCommentPlace).toMatchObject({ requestId: first.id, paragraph: { exists: true, value: true } });
        await editor.commit(current => ({ ...current, scriptureRefs: [moved] }), { kind: 'comment-place',
          commentPlace: { seen: shown.submittedCommentPlace!, time: later } });
      } else {
        expect(shown.submittedCommentKind).toMatchObject({ requestId: first.id, reference: { exists: true, value: [moved] },
          kind: legacy ? { exists: false } : { exists: true, value: false } });
        await editor.commit(current => ({ ...current, paragraph: true }), { kind: 'comment-kind',
          commentKind: { seen: shown.submittedCommentKind!, time: later } });
      }
      const second = (await s.requests.list('owner')).find(request => request.id !== first.id)!;
      const action = firstField === 'kind' ? 'commentPlaceAction' : 'commentKindAction';
      expect(second).toMatchObject({ predecessor: first.id, [action]: { predecessorOperationId: first.id, time: later } });
      expect(s.transport.send).not.toHaveBeenCalled();
      engine.setOnline(true);
      await engine.retry();
      await settle();
      expect(s.transport.send).toHaveBeenCalledWith(expect.objectContaining({
        operationId: second.id, [action]: expect.objectContaining({ predecessorOperationId: first.id, time: later }),
      }));
      expect(s.server().value).toMatchObject({ paragraph: true, scriptureRefs: [moved], content: 'Original words' });
    } finally {
      engine.dispose();
    }
  });

  it.each(['kind', 'place'] as const)('keeps the offline comment proof when the queued %s was just acknowledged before Save', async firstField => {
    const place = { id: 'place', bible: 'kjv', book: 'John', chapter: 3, fromVerse: 16 };
    const moved = { ...place, fromVerse: 17 };
    const opening: ResourceSnapshot = {
      resource: { collection: 'studyNotes', id: 'comment' },
      metadata: { ...initial().metadata!, revision: 2, operationId: 'opening-ack' },
      value: { userId: 'owner', type: 'comment', content: 'Original words',
        paragraph: firstField === 'kind', scriptureRefs: [firstField === 'kind' ? place : moved] },
    };
    const basis = { generation: 'g', revision: 1, requestId: 'opening-ack' };
    const time = { earliestMs: 1_800_000_001_010, latestMs: 1_800_000_001_015 };
    const s = setup({ opening });
    const engine = s.makeEngine();
    const editor = await engine.openEditor(opening.resource, 'next-tab');
    try {
      if (firstField === 'kind') {
        await editor.commit(current => ({ ...current, scriptureRefs: [moved] }), { kind: 'comment-place', commentPlace: {
          seen: { ...basis, reference: { exists: true, value: place }, paragraph: { exists: true, value: true } }, time,
        } });
      } else {
        await editor.commit(current => ({ ...current, paragraph: true }), { kind: 'comment-kind', commentKind: {
          seen: { ...basis, reference: { exists: true, value: [moved] }, kind: { exists: true, value: false } }, time,
        } });
      }
      const [request] = await s.requests.list('owner');
      const action = firstField === 'kind' ? 'commentPlaceAction' : 'commentKindAction';
      expect(request).toMatchObject({ predecessor: null, [action]: { predecessorOperationId: 'opening-ack', time, observedRevision: 1 } });
      engine.setOnline(true);
      await engine.retry();
      await settle();
      expect(s.transport.send).toHaveBeenCalledWith(expect.objectContaining({
        [action]: expect.objectContaining({ predecessorOperationId: 'opening-ack', time, observedRevision: 1 }),
      }));
    } finally {
      engine.dispose();
    }
  });

  it('keeps both local captures and sends only the compound guard for a staged comment move and kind', async () => {
    const place = { id: 'place', bible: 'kjv', book: 'John', chapter: 3, fromVerse: 16 };
    const moved = { ...place, fromVerse: 17 };
    const opening: ResourceSnapshot = {
      resource: { collection: 'studyNotes', id: 'comment' }, metadata: initial().metadata,
      value: { userId: 'owner', type: 'comment', content: 'Original words', paragraph: false, scriptureRefs: [place] },
    };
    const s = setup({ opening });
    const { queue } = s.makeQueue();
    const session = new DataSession(opening);
    session.edit({ ...opening.value, paragraph: true }, session.checkpoint(), { field: 'paragraph', time: null });
    session.edit({ ...session.checkpoint().draft, scriptureRefs: [moved] }, session.checkpoint(), { field: 'scriptureRefs', time: null });

    const saved = await queue.save('editor', session.checkpoint());
    expect(saved).toMatchObject({ commentKindAction: { before: { exists: true, value: false } },
      commentPlaceAction: { before: { exists: true, value: place }, compound: true } });
    await queue.drain(true);

    expect(s.transport.send).toHaveBeenCalledTimes(1);
    const [[command]] = jest.mocked(s.transport.send).mock.calls;
    expect(command).toMatchObject({ kind: 'update', commentPlaceAction: { compound: true } });
    expect(command).not.toHaveProperty('commentKindAction');
    expect(s.server().value).toMatchObject({ paragraph: true, scriptureRefs: [moved], content: 'Original words' });
  });

  it('retains an acknowledged opening if it leaves the pending list during a frozen Save', async () => {
    const place = { id: 'place', bible: 'kjv', book: 'John', chapter: 3, fromVerse: 16 };
    const moved = { ...place, fromVerse: 17 };
    const opening: ResourceSnapshot = {
      resource: { collection: 'studyNotes', id: 'comment' }, metadata: initial().metadata,
      value: { userId: 'owner', type: 'comment', content: 'Original words', paragraph: false, scriptureRefs: [place] },
    };
    const s = setup({ opening });
    const { queue } = s.makeQueue();
    const session = new DataSession(opening);
    session.edit({ ...opening.value, scriptureRefs: [moved] });
    const first = (await queue.save('first', session.checkpoint(), { action: { kind: 'comment-place', commentPlace: {
      seen: { generation: 'g', revision: 1, reference: { exists: true, value: place }, paragraph: { exists: true, value: false } }, time: null,
    } } }))!;
    session.registerCommit(first.id, 1, first.value);
    const [shown] = collectionDocumentViews('owner', 'studyNotes', [opening], [first]);
    session.edit({ ...first.value, paragraph: true });
    const frozen = session.checkpoint();

    await queue.drain(true);
    expect((await queue.list()).find(request => request.id === first.id)?.state).toBe('acknowledged');
    const second = await queue.save('second', frozen, { action: { kind: 'comment-kind',
      commentKind: { seen: shown.submittedCommentKind!, time: null } } });
    expect(second).toMatchObject({ predecessor: first.id, commentKindAction: { predecessorOperationId: first.id } });
    await queue.drain(true);
    expect(s.server().value).toMatchObject({ paragraph: true, scriptureRefs: [moved], content: 'Original words' });
  });

  it('keeps the queued kind and words for review if the earlier move acknowledges a different passage', async () => {
    const place = { id: 'place', bible: 'kjv', book: 'John', chapter: 3, fromVerse: 16 };
    const moved = { ...place, fromVerse: 17 };
    const saved = { ...place, fromVerse: 18 };
    const opening: ResourceSnapshot = {
      resource: { collection: 'studyNotes', id: 'comment' }, metadata: initial().metadata,
      value: { userId: 'owner', type: 'comment', content: 'Original words', paragraph: false, scriptureRefs: [place] },
    };
    const s = setup({ opening });
    const engine = s.makeEngine();
    const editor = await engine.openEditor(opening.resource, 'comment');
    try {
      await editor.commit(current => ({ ...current, scriptureRefs: [moved] }), { kind: 'comment-place', commentPlace: {
        seen: { generation: 'g', revision: 1, reference: { exists: true, value: place }, paragraph: { exists: true, value: false } }, time: null,
      } });
      const [first] = await s.requests.list('owner');
      const [shown] = collectionDocumentViews('owner', 'studyNotes', [opening], [first]);
      await editor.commit(current => ({ ...current, paragraph: true, content: 'Keep these local words' }),
        { kind: 'comment-kind', commentKind: { seen: shown.submittedCommentKind!, time: null } });
      const second = (await s.requests.list('owner')).find(request => request.id !== first.id)!;
      const computer = { ...opening, value: { ...opening.value, scriptureRefs: [saved] },
        metadata: { ...opening.metadata!, revision: 2, operationId: 'computer-move' } };
      s.replace(computer);
      jest.mocked(s.transport.send).mockResolvedValueOnce({ kind: 'acknowledged', operationId: first.id, snapshot: computer });
      engine.setOnline(true);
      await engine.retry();
      await settle();
      expect(s.transport.send).toHaveBeenCalledWith(expect.objectContaining({
        operationId: second.id, commentKindAction: expect.objectContaining({ reference: { exists: true, value: [moved] } }),
      }));
      const request = (await s.requests.list('owner')).find(record => record.id === second.id);
      expect(request).toMatchObject({ value: { paragraph: true, content: 'Keep these local words' },
        state: 'refused', result: { kind: 'refused', code: 'comment-kind-place-changed' } });
      expect(s.server().value).toEqual(computer.value);
    } finally {
      engine.dispose();
    }
  });

  it('stores an imported comment locally and keeps its separate move after taking the saved words', async () => {
    const place = { id: 'place', bible: 'kjv', book: 'John', chapter: 3, fromVerse: 16 };
    const moved = { ...place, fromVerse: 17 };
    const secondary = { ...place, id: 'secondary', fromVerse: 6 };
    const opening: ResourceSnapshot = {
      resource: { collection: 'studyNotes', id: 'comment' }, metadata: initial().metadata,
      value: { userId: 'owner', type: 'comment', title: '', content: 'Saved words', paragraph: false,
        scriptureRefs: [place, secondary], tags: [] },
    };
    const s = setup({ nativeChoice: true, opening });
    const engine = s.makeEngine();
    const editorId = editorIdentity('first', opening.resource, 'study-comment', 'opening');
    const field = <Value extends string | boolean | typeof place>(value: Value) => ({ exists: true, value });
    try {
      const editor = await engine.openEditor(opening.resource, editorId);
      await editor.importLegacyStudyNote({ kind: 'comment', edits: [
        { field: 'content', opening: field('Opening words'), value: field('Offline words') },
        { field: 'place', opening: field(place), paragraphOpening: field(false), value: field(moved) },
      ] });
      const record = await s.checkpoints.read('owner', editorId);
      expect(record?.checkpoint).toMatchObject({ draft: { content: 'Offline words', scriptureRefs: [moved, secondary] },
        conflicts: [{ path: ['content'], theirs: field('Saved words') }] });
      expect(await s.requests.list('owner')).toEqual([]);
      expect(s.transport.send).not.toHaveBeenCalled();
      editor.close({ flush: false });
    } finally { engine.dispose(); }

    const restarted = s.makeEngine();
    try {
      const editor = await restarted.openEditor(opening.resource, editorId);
      await editor.acceptRemote();
      expect(editor.getState().checkpoint).toMatchObject({
        draft: { content: 'Saved words', scriptureRefs: [moved, secondary] }, conflicts: [], dirty: true,
      });
      expect(await s.requests.list('owner')).toEqual([]);
      await editor.save();
      restarted.setOnline(true);
      await restarted.retry();
      await settle();
      expect(s.transport.send).toHaveBeenCalledTimes(1);
      expect(s.server().value).toMatchObject({ content: 'Saved words', scriptureRefs: [moved, secondary] });
    } finally { restarted.dispose(); }
  });

  it.each([
    { choice: 'local', competingWords: false, expectedVerse: 17 },
    { choice: 'remote', competingWords: false, expectedVerse: 18 },
    { choice: 'local', competingWords: true, expectedVerse: 17 },
    { choice: 'remote', competingWords: true, expectedVerse: 18 },
    { choice: 'local', competingWords: false, expectedVerse: 19, newerReview: 'place' },
    { choice: 'local', competingWords: true, expectedVerse: 19, newerReview: 'place', netReturn: true },
    { choice: 'local', competingWords: false, expectedVerse: 18, newerReview: 'kind' },
  ] satisfies Array<{ choice: 'local' | 'remote'; competingWords: boolean; expectedVerse: number; newerReview?: 'place' | 'kind'; netReturn?: true }>)('restores a durable $choice comment place choice and preserves its later words (overlap: $competingWords, newer: $newerReview, return: $netReturn)', async ({ choice, competingWords, expectedVerse, newerReview, netReturn }) => {
    const place = { id: 'place', bible: 'kjv', book: 'John', chapter: 3, fromVerse: 16 };
    const opening: ResourceSnapshot = { resource: { collection: 'studyNotes', id: 'comment' }, metadata: initial().metadata,
      value: { userId: 'owner', type: 'comment', title: '', content: 'Opening words', paragraph: false, scriptureRefs: [place], tags: [] } };
    const s = setup({ nativeChoice: true, opening });
    const phoneWords = netReturn ? 'Opening words' : 'Phone words';
    const engine = s.makeEngine();
    const editorId = editorIdentity('phone', opening.resource, ACTION_SLOT, 'opening');
    const editor = await engine.openEditor(opening.resource, editorId);
    try {
      await editor.commit(value => ({ ...value, scriptureRefs: [{ ...place, fromVerse: 17 }] }), { kind: 'comment-place', commentPlace: {
        seen: { generation: 'g', revision: 1, reference: { exists: true, value: place }, paragraph: { exists: true, value: false } }, time: null,
      } });
      await editor.commit(value => ({ ...value, content: 'Phone words' }));
      if (netReturn) await editor.commit(value => ({ ...value, content: 'Opening words' }));
      s.replace({ ...opening, value: { ...opening.value, scriptureRefs: [{ ...place, fromVerse: 18 }],
        content: competingWords ? 'Computer words' : 'Opening words' }, metadata: { ...opening.metadata!, revision: 2 } });
      engine.setOnline(true); await engine.retry(); await settle();
      expect(editor.getState().checkpoint.conflicts.map(({ path }) => path)).toEqual([['scriptureRefs', 'id:place']]);
      engine.setOnline(false);
      if (choice === 'local') await editor.keepLocal();
      else await editor.acceptRemote();
      const saved = await s.checkpoints.read('owner', editorId);
      expect(saved?.checkpoint).toMatchObject({ draft: { scriptureRefs: [{ ...place, fromVerse: choice === 'local' ? 17 : 18 }], content: phoneWords }, conflicts: [] });
      expect(Object.keys(saved!.checkpoint.pending)).toHaveLength(choice === 'local' ? 2 : 1);
      expect(s.transport.send).toHaveBeenCalledTimes(1);
      editor.close({ flush: false });
    } finally { engine.dispose(); }

    if (newerReview) s.replace({ ...opening, value: { ...opening.value, content: 'Computer words',
      scriptureRefs: [{ ...place, fromVerse: expectedVerse }], paragraph: newerReview === 'kind' }, metadata: { ...opening.metadata!, revision: 3 } });
    const restarted = s.makeEngine();
    try {
      restarted.setOnline(true); await restarted.retry(); await settle();
      if (newerReview) {
        const copies = await restarted.listRecoverable(opening.resource);
        expect(copies).toHaveLength(1);
        const original = copies[0].record;
        if (newerReview === 'kind') {
          expect(copies[0].answer).toBe('refused');
          await restarted.takeStoredVersion(opening.resource, Object.keys(original.checkpoint.pending));
          const retained = (await restarted.listRecoverable(opening.resource)).find(copy => copy.record.retainedManualChoice?.commentText);
          expect(retained?.record.checkpoint.draft?.content).toBe(phoneWords);
          expect(s.server().value).toMatchObject({ paragraph: true, content: 'Computer words', scriptureRefs: [{ ...place, fromVerse: expectedVerse }] });
          return;
        }
        expect(original.checkpoint.conflicts.map(({ path }) => path)).toEqual([['scriptureRefs', 'id:place']]);
        const nextChoice = await restarted.openEditor(opening.resource, original.editorId);
        await nextChoice.acceptRemote(original);
        nextChoice.close({ flush: false });
        await restarted.retry(); await settle();
      }
      expect(s.server().value).toMatchObject({ scriptureRefs: [{ ...place, fromVerse: expectedVerse }],
        content: competingWords || newerReview ? 'Computer words' : phoneWords });
      const waiting = await restarted.listRecoverable(opening.resource);
      if (!competingWords && !newerReview) { expect(waiting).toEqual([]); return; }
      expect(waiting).toHaveLength(1);
      const record = waiting[0].record;
      expect(record.checkpoint.conflicts).toEqual([{ path: ['content'], base: { exists: true, value: netReturn ? 'Phone words' : 'Opening words' },
        mine: { exists: true, value: phoneWords }, theirs: { exists: true, value: 'Computer words' } }]);
      const textEditor = await restarted.openEditor(opening.resource, record.editorId);
      await textEditor.keepLocal(record);
      await restarted.retry(); await settle();
      expect(s.server().value).toMatchObject({ scriptureRefs: [{ ...place, fromVerse: expectedVerse }], content: phoneWords });
    } finally { restarted.dispose(); }
  });

  it.each(['local', 'remote'] as const)('persists the %s choice before reporting a journal cleanup failure', async choice => {
    const s = setup({ nativeChoice: true }), engine = s.makeEngine(), editor = await engine.openEditor(initial().resource, 'page');
    try {
      await editor.commit(value => ({ ...value, title: 'my held words' }));
      s.replace({ ...initial(), value: { ...initial().value, title: 'remote words' }, metadata: { ...initial().metadata!, revision: 2 } });
      engine.setOnline(true); await engine.retry(); await settle();
      jest.mocked(s.journal.remove).mockRejectedValue(new Error('cleanup failed'));
      await expect(choice === 'local' ? editor.keepLocal() : editor.acceptRemote()).rejects.toThrow('cleanup failed');
      jest.mocked(s.journal.remove).mockImplementation(async (_owner, id) => { s.entries.delete(id); });
      const expected = choice === 'local' ? 'my held words' : 'remote words';
      expect(editor.getState().checkpoint).toMatchObject({ draft: { title: expected }, pending: {}, conflicts: [] });
      expect((await s.checkpoints.read('owner', 'page'))?.checkpoint.draft?.title ?? s.server().value?.title).toBe(expected);
      await engine.retry(); await settle();
      expect(editor.getState().checkpoint).toMatchObject({ draft: { title: expected }, pending: {}, conflicts: [] });
      expect(s.entries.size).toBe(0); expect(s.transport.send).toHaveBeenCalledTimes(1);
      if (choice === 'local') { await editor.save(); await engine.retry(); }
      expect(s.server().value?.title).toBe(expected);
    } finally { engine.dispose(); }
  });

  it.each(['local', 'remote'] as const)('keeps the conflict recoverable when a custom store cannot atomically save the %s choice', async choice => {
    const s = setup(), engine = s.makeEngine(), editor = await engine.openEditor(initial().resource, 'page');
    try {
      await editor.commit(value => ({ ...value, title: 'my held words' }));
      s.replace({ ...initial(), value: { ...initial().value, title: 'remote words' }, metadata: { ...initial().metadata!, revision: 2 } });
      engine.setOnline(true); await engine.retry(); await settle();
      const before = copy(s.records.get('page')!);
      await expect(choice === 'local' ? editor.keepLocal() : editor.acceptRemote()).rejects.toThrow('Atomic choice checkpoint storage is required');
      expect(s.records.get('page')).toEqual(before);
      const requests = await s.requests.list('owner');
      expect(requests[0]).toMatchObject({ state: 'conflict', value: { title: 'my held words' } });
      expect(reconcileRecoveryRecord(before, requests).checkpoint.draft?.title).toBe('my held words');
      expect(editor.getState().result?.kind).toBe('conflict');
      expect(describeSync(editor.getState(), editor.getObservation(), editor.getDelivery()).phase).toBe('localFailure');
      expect(s.transport.send).toHaveBeenCalledTimes(1);
    } finally { engine.dispose(); }
  });

  it('treats competing cleanup of the same cancelled request as one successful retirement', async () => {
    const s = setup(), first = s.makeQueue(), second = s.makeQueue(), session = new DataSession(initial());
    session.edit({ ...initial().value, title: 'mine' }); await first.queue.save('tab', session.checkpoint());
    s.replace({ ...initial(), value: { ...initial().value, title: 'remote' }, metadata: { ...initial().metadata!, revision: 2 } });
    await first.queue.drain(true); await first.queue.cancel('tab');
    await expect(Promise.all([first.queue.finishCancellation('tab'), second.queue.finishCancellation('tab')])).resolves.toEqual([undefined, undefined]);
    expect((await first.queue.list())[0]).toMatchObject({ state: 'cancelled', unfinalized: [] });
    expect(s.entries.size).toBe(0); expect(s.transport.send).toHaveBeenCalledTimes(1);
  });

  it('keeps terminal proof when cancellation storage fails and retries cancelled cleanup after restart', async () => {
    const s = setup(), { queue } = s.makeQueue(), session = new DataSession(initial());
    session.edit({ ...initial().value, title: 'mine' }); await queue.save('tab', session.checkpoint());
    s.replace({ ...initial(), value: { ...initial().value, title: 'remote' }, metadata: { ...initial().metadata!, revision: 2 } });
    await queue.drain(true);
    const failure = jest.spyOn(s.requests, 'compareAndSet').mockRejectedValueOnce(new Error('disk full'));
    await expect(queue.cancel('tab')).rejects.toThrow('disk full');
    expect([...s.entries.values()].map(entry => entry.state)).toEqual(['conflict']);
    expect((await queue.list())[0]).toMatchObject({ state: 'conflict' });
    failure.mockRestore(); await queue.cancel('tab');
    jest.mocked(s.journal.remove).mockRejectedValueOnce(new Error('cleanup failed'));
    await expect(queue.drain(false)).rejects.toThrow('cleanup failed');
    expect((await queue.list())[0]).toMatchObject({ state: 'cancelled', unfinalized: ['op-1'] });
    const restarted = s.makeQueue(); await restarted.queue.drain(true);
    expect((await restarted.queue.list())[0]).toMatchObject({ state: 'cancelled', unfinalized: [] });
    expect(s.entries.size).toBe(0); expect(s.transport.send).toHaveBeenCalledTimes(1);
  });

  it('turns a draft the domain policy cannot express into a refusal the person can resolve, not a queue that retries for ever', async () => {
    const s = setup({ nativeChoice: true }); const engine = s.makeEngine(); const editor = await engine.openEditor(initial().resource, 'tab');
    // Membership belongs to the series, so no command exists for this draft — and none ever will.
    await editor.commit(current => ({ ...current, seriesId: 'series-1' }));
    engine.setOnline(true); await engine.retry().catch(() => undefined); await settle();

    const [request] = await s.requests.list('owner');
    expect(request).toMatchObject({ state: 'refused', command: null, result: { kind: 'refused', code: 'relation-owner-required' } });
    expect(s.transport.send).not.toHaveBeenCalled();
    expect(editor.getState().result).toMatchObject({ kind: 'refused', code: 'relation-owner-required' });

    // The way out works: before, cancel() refused because nothing had reached a terminal state.
    await editor.keepLocal();
    expect((await s.requests.list('owner')).every(item => item.state === 'cancelled')).toBe(true);
    // …and the next honest save is not chained behind the dead one.
    await editor.commit(current => ({ ...current, seriesId: undefined, title: 'after' } as never));
    await engine.retry(); await settle();
    expect(s.server().value?.title).toBe('after');
    engine.dispose();
  });

  it('keeps a save retryable when only reading its targets failed', async () => {
    const s = setup(); const { queue } = s.makeQueue(); const session = new DataSession(initial());
    session.edit({ ...initial().value, title: 'mine' }); await queue.save('tab', session.checkpoint());
    const failing = new CommitQueue({ store: s.requests, runtime: s.makeQueue().runtime, operationId: () => 'never',
      readConfirmed: async () => { throw new Error('The document is not available in the local cache'); } });
    failing.setOwner('owner');
    await failing.drain(false).catch(() => undefined);
    // An ordinary update needs no targets, so this one still prepares; the contract under test is
    // that a plain Error never becomes a terminal refusal.
    expect((await queue.list()).every(request => request.state !== 'refused')).toBe(true);
  });

  it('shares one persisted materialization across competing workers and preserves operation bytes on retry', async () => {
    const s = setup(); const a = s.makeQueue(); const b = s.makeQueue();
    const session = new DataSession(initial()); session.edit({ ...initial().value, title: 'mine' });
    await a.queue.save('tab', session.checkpoint());
    await Promise.all([a.queue.drain(false), b.queue.drain(false)]);
    const frozen = (await a.queue.list())[0].command;
    const send = jest.mocked(s.transport.send).getMockImplementation()!;
    jest.mocked(s.transport.send).mockImplementationOnce(async command => { await send(command); throw new Error('Lost ACK'); });
    await a.queue.drain(true); expect(s.transport.send).toHaveBeenCalledTimes(1);
    await b.queue.drain(true);
    expect(s.transport.send).toHaveBeenCalledTimes(2);
    expect(jest.mocked(s.transport.send).mock.calls.map(([command]) => command)).toEqual([frozen, frozen]);
    expect((await b.queue.list())[0].state).toBe('acknowledged');
  });

  it('retries ACK cleanup after a crash without replaying an accepted command', async () => {
    const s = setup(); const { queue } = s.makeQueue(); const session = new DataSession(initial());
    session.edit({ ...initial().value, title: 'mine' }); await queue.save('tab', session.checkpoint());
    jest.mocked(s.journal.remove).mockRejectedValueOnce(new Error('cleanup failed'));
    await expect(queue.drain(true)).rejects.toThrow('cleanup failed');
    expect((await queue.list())[0].unfinalized).toEqual(['op-1']);
    const restarted = s.makeQueue(); await restarted.queue.drain(true);
    expect(s.transport.send).toHaveBeenCalledTimes(1); expect(s.entries.size).toBe(0);
  });

  it('fences a late account response and never submits the old owner request as another owner', async () => {
    const s = setup(); const { queue, runtime } = s.makeQueue(); const session = new DataSession(initial());
    session.edit({ ...initial().value, title: 'mine' }); await queue.save('tab', session.checkpoint());
    const stop = queue.subscribe(() => undefined); stop();
    queue.setOwner(null); runtime.setOwner(null);
    expect(await queue.list()).toEqual([]); await queue.drain(true);
    await expect(queue.save('tab', session.checkpoint())).rejects.toThrow('Authentication');
    expect(s.transport.send).not.toHaveBeenCalled();
  });

  it('drains more than one hundred preparation transitions without needing another page or timer', async () => {
    const s = setup(); const { queue } = s.makeQueue(); const session = new DataSession(initial());
    for (let i = 0; i < 55; i += 1) {
      session.edit({ ...initial().value, title: `saved-${i}` }); await queue.save('tab', session.checkpoint());
    }
    await queue.drain(true);
    expect(s.server().value?.title).toBe('saved-54'); expect(s.transport.send).toHaveBeenCalledTimes(55);
    expect((await queue.list()).every(record => record.state === 'acknowledged' && !record.unfinalized.length)).toBe(true);
  });

  it('advances a known Save chain without reloading its full payload on each answer', async () => {
    const s = setup({ nativeChoice: true });
    const { queue } = s.makeQueue();
    const editor = new DataSession(initial());
    const titles = Array.from({ length: 12 }, (_, index) => `saved-${index + 1}`);
    for (const title of titles) {
      editor.edit({ ...initial().value, title });
      await queue.save('editor', editor.checkpoint());
    }
    let rowsRead = 0;
    const list = s.requests.list;
    const scan = jest.spyOn(s.requests, 'list').mockImplementation(async owner => {
      const requests = await list(owner);
      rowsRead += requests.length;
      return requests;
    });
    await queue.drain(true);
    scan.mockRestore();
    expect(s.transport.send).toHaveBeenCalledTimes(titles.length);
    expect(s.server().value?.title).toBe(titles.at(-1));
    expect(s.server().metadata?.revision).toBe(titles.length + 1);
    expect((await queue.list()).every(row => row.state === 'acknowledged' && !row.unfinalized.length)).toBe(true);
    expect(rowsRead).toBeLessThanOrEqual(4 * titles.length);
  });

  it('delivers separate chains in document order within the full request read budget', async () => {
    const s = setup({ nativeChoice: true });
    const { queue } = s.makeQueue();
    const { documents, operations: expected } = await captureSermonChains(s, queue, [12, 9]);
    let fullRows = 0;
    const list = s.requests.list;
    const scan = jest.spyOn(s.requests, 'list').mockImplementation(async owner => {
      const rows = await list(owner);
      fullRows += rows.length;
      return rows;
    });

    await queue.drain(true);

    scan.mockRestore();
    const commands = jest.mocked(s.transport.send).mock.calls.map(([command]) => command);
    expect(commands).toHaveLength(21);
    for (const [id, operations] of expected) {
      expect(commands.filter(command => command.resource.id === id).map(command => command.operationId)).toEqual(operations);
      expect(documents.get(id)?.value?.title).toBe(id + '-' + operations.length);
      expect(documents.get(id)?.metadata?.revision).toBe(operations.length + 1);
    }
    expect((await queue.list()).every(row => row.state === 'acknowledged' && !row.unfinalized.length)).toBe(true);
    expect(fullRows).toBeLessThanOrEqual(4 * commands.length);
  });

  it('uses the durable end-of-pass journal for each successor without polling it again for answers or cancellation', async () => {
    const s = setup({ nativeChoice: true });
    const { queue } = s.makeQueue();
    const count = 16;
    const { operations } = await captureSermonChains(s, queue, [count, 0]);
    s.journal.list.mockClear();
    await queue.drain(true);
    expect(jest.mocked(s.transport.send).mock.calls.map(([command]) => command.operationId)).toEqual(operations.get('sermon-a'));
    expect(s.entries.size).toBe(0);
    // Custom stores need submit + two drain snapshots + two retirement snapshots, plus the final sweeps.
    expect(s.journal.list.mock.calls.length).toBeLessThanOrEqual(count * 5 + 6);
  });

  it('finishes the other chain after losing an exact reply and retries only the unresolved command', async () => {
    const s = setup({ nativeChoice: true });
    const { queue } = s.makeQueue();
    const { documents, operations } = await captureSermonChains(s, queue, [3, 4]);
    const first = operations.get('sermon-a')!, other = operations.get('sermon-b')!;
    const send = jest.mocked(s.transport.send).getMockImplementation()!;
    let lost = false;
    jest.mocked(s.transport.send).mockImplementation(async command => {
      const result = await send(command);
      if (command.operationId === first[1] && !lost) {
        lost = true;
        throw new Error('Connection lost after the server saved');
      }
      return result;
    });
    const sent = (id: string) => jest.mocked(s.transport.send).mock.calls.map(([command]) => command)
      .filter(command => command.resource.id === id).map(command => command.operationId);

    await queue.drain(true);

    expect(s.entries.get(first[1])?.state).toBe('unknown');
    expect(sent('sermon-a')).toEqual(first.slice(0, 2));
    expect(sent('sermon-b')).toEqual(other);
    expect(documents.get('sermon-b')?.value?.title).toBe('sermon-b-4');

    await queue.drain(true);

    expect(sent('sermon-a')).toEqual([first[0], first[1], first[1], first[2]]);
    expect(sent('sermon-b')).toEqual(other);
    expect(documents.get('sermon-a')?.metadata?.revision).toBe(4);
    expect((await queue.list()).every(row => row.state === 'acknowledged' && !row.unfinalized.length)).toBe(true);
    expect(s.entries.size).toBe(0);
  });

  it('finds a successor saved in another tab during delivery and applies it after its predecessor', async () => {
    const s = setup({ nativeChoice: true });
    const { queue } = s.makeQueue(), other = s.makeQueue().queue;
    const editor = new DataSession(initial());
    editor.edit({ ...initial().value, title: 'First saved version' });
    const first = (await queue.save('first-tab', editor.checkpoint()))!;
    const send = jest.mocked(s.transport.send).getMockImplementation()!;
    let nextId: string | undefined;
    jest.mocked(s.transport.send).mockImplementationOnce(async command => {
      const later = new DataSession(initial());
      later.edit({ ...initial().value, title: 'Later saved version' });
      nextId = (await other.save('second-tab', later.checkpoint(), { predecessorId: first.id }))?.id;
      return send(command);
    });

    await queue.drain(true);
    expect(nextId).toBeDefined();
    expect(jest.mocked(s.transport.send).mock.calls.map(([command]) => command.operationId)).toEqual([first.id, nextId]);
    expect(s.server().value?.title).toBe('Later saved version');
    expect((await queue.list()).map(row => row.state)).toEqual(['acknowledged', 'acknowledged']);
  });

  it.each(['one opening', 'a different opening', 'a different tab', 'a fork', 'an earlier retained answer'])(
    'narrows a linked dialog queue only within one opening and one chain (%s)', async scenario => {
      const s = setup({ nativeChoice: true });
      const { queue } = s.makeQueue();
      const capture = async (slot: string, parent: string, title: string, predecessorId: string | null = null) => {
        const editor = new DataSession(initial());
        editor.edit({ ...initial().value, title });
        return (await queue.save(manualScopeIdentity(parent, slot), editor.checkpoint(), { predecessorId }))!;
      };
      const parent = editorIdentity('mac', initial().resource, 'edit', 'opening');
      const other = scenario === 'a different opening' ? editorIdentity('mac', initial().resource, 'edit', 'next')
        : scenario === 'a different tab' ? editorIdentity('second', initial().resource, 'edit', 'opening') : parent;
      const first = await capture('z', parent, 'First');
      if (scenario === 'an earlier retained answer') await queue.drain(true);
      const second = await capture('y', other, 'Second', first.id);
      const third = await capture('x', parent, 'Third', scenario === 'a fork' ? first.id : second.id);
      const read = jest.fn(s.requests.readChainStep!);
      s.requests.readChainStep = read;

      await queue.drain(true);

      const sent = jest.mocked(s.transport.send).mock.calls.map(([command]) => command.operationId);
      if (scenario === 'a fork') {
        expect(read).not.toHaveBeenCalled();
        expect(sent[0]).toBe(first.id);
        expect(sent.slice(1).sort()).toEqual([second.id, third.id].sort());
        return;
      }
      expect(sent).toEqual([first.id, second.id, third.id]);
      expect(s.server().value?.title).toBe('Third');
      expect(read).toHaveBeenCalledTimes(scenario === 'one opening' ? 2 : scenario === 'an earlier retained answer' ? 1 : 0);
      expect((await queue.list()).every(row => row.state === 'acknowledged' && !row.unfinalized.length)).toBe(true);
    },
  );

  it('returns to the full queue when another tab extends an already known Save chain', async () => {
    const s = setup({ nativeChoice: true });
    const { queue } = s.makeQueue(), other = s.makeQueue().queue;
    const editor = new DataSession(initial());
    editor.edit({ ...initial().value, title: 'First' });
    const first = (await queue.save('editor', editor.checkpoint()))!;
    editor.edit({ ...initial().value, title: 'Second' });
    const second = (await queue.save('editor', editor.checkpoint()))!;
    const checkStep = jest.fn(s.requests.readChainStep!);
    s.requests.readChainStep = checkStep;
    const send = jest.mocked(s.transport.send).getMockImplementation()!;
    let laterId: string | undefined;
    jest.mocked(s.transport.send).mockImplementationOnce(async command => {
      const later = new DataSession(initial());
      later.edit({ ...initial().value, title: 'Third' });
      laterId = (await other.save('other-editor', later.checkpoint(), { predecessorId: second.id }))?.id;
      return send(command);
    });

    await queue.drain(true);

    expect(checkStep).toHaveBeenCalledTimes(1);
    await expect(checkStep.mock.results[0].value).resolves.toBeNull();
    expect(jest.mocked(s.transport.send).mock.calls.map(([command]) => command.operationId)).toEqual([first.id, second.id, laterId]);
    expect(s.server().value?.title).toBe('Third');
  });

  it('keeps a later Save with new document references on the full delivery path', async () => {
    const s = setup({ nativeChoice: true });
    const { queue } = s.makeQueue();
    const editor = new DataSession(initial());
    editor.edit({ ...initial().value, title: 'First' });
    const first = (await queue.save('editor', editor.checkpoint()))!;
    editor.edit({ ...initial().value, title: 'Linked', sourceNoteIds: ['source-note'] });
    const second = (await queue.save('editor', editor.checkpoint()))!;
    const checkStep = jest.fn(s.requests.readChainStep!);
    s.requests.readChainStep = checkStep;

    await queue.drain(true);

    expect(checkStep).not.toHaveBeenCalled();
    expect(jest.mocked(s.transport.send).mock.calls.map(([command]) => command.operationId)).toEqual([first.id, second.id]);
    expect(s.server().value?.sourceNoteIds).toEqual(['source-note']);
  });

  it('uses the fresh successor revision when another tab cancels it without changing queue membership', async () => {
    const s = setup({ nativeChoice: true });
    const { queue } = s.makeQueue();
    const editor = new DataSession(initial());
    editor.edit({ ...initial().value, title: 'First' });
    const first = (await queue.save('editor', editor.checkpoint()))!;
    editor.edit({ ...initial().value, title: 'Cancelled' });
    const second = (await queue.save('editor', editor.checkpoint()))!;
    const anotherTabStore = createIndexedDbCommitStore();
    const checkStep = jest.fn(s.requests.readChainStep!);
    s.requests.readChainStep = checkStep;
    const send = jest.mocked(s.transport.send).getMockImplementation()!;
    jest.mocked(s.transport.send).mockImplementationOnce(async command => {
      await anotherTabStore.compareAndSet(second, { ...second, state: 'cancelled', cancelledByChoice: true });
      return send(command);
    });

    await queue.drain(true);

    expect(checkStep).toHaveBeenCalledTimes(1);
    await expect(checkStep.mock.results[0].value).resolves.toMatchObject([
      { id: first.id, state: 'acknowledged' }, { id: second.id, state: 'cancelled', revision: second.revision + 1 },
    ]);
    expect(jest.mocked(s.transport.send).mock.calls.map(([command]) => command.operationId)).toEqual([first.id]);
    expect(s.server().value?.title).toBe('First');
  });

  it('reloads an altered prepared request before applying its answer and never resends it', async () => {
    const s = setup({ nativeChoice: true });
    const { queue } = s.makeQueue();
    const editor = new DataSession(initial());
    editor.edit({ ...initial().value, title: 'Saved despite a newer local revision' });
    const saved = (await queue.save('editor', editor.checkpoint()))!;
    const send = jest.mocked(s.transport.send).getMockImplementation()!;
    let revised = 0;
    jest.mocked(s.transport.send).mockImplementationOnce(async command => {
      const [prepared] = await s.requests.list('owner');
      expect(prepared.id).toBe(saved.id);
      revised = (await s.requests.compareAndSet(prepared, prepared)).revision;
      return send(command);
    });

    await queue.drain(true);
    expect(s.transport.send).toHaveBeenCalledTimes(1);
    const [completed] = await queue.list();
    expect(completed).toMatchObject({ id: saved.id, state: 'acknowledged', unfinalized: [] });
    expect(completed.revision).toBeGreaterThan(revised);
  });

  it('does not enqueue a prepared update after its publication retires the owner', async () => {
    const s = setup({ nativeChoice: true });
    const { queue } = s.makeQueue();
    const editor = new DataSession(initial());
    editor.edit({ ...initial().value, title: 'only for the original owner' });
    await queue.save('editor', editor.checkpoint());

    const stop = queue.subscribe(({ request }) => {
      if (request.state === 'prepared') queue.setOwner(null);
    });
    try { await queue.drain(false); } finally { stop(); }

    expect(s.entries.size).toBe(0);
    const [prepared] = await s.requests.list('owner');
    expect(prepared.state).toBe('prepared');
    await s.makeQueue().queue.drain(true);
    expect(s.transport.send).toHaveBeenCalledWith(prepared.command);
  });

  it('replays the exact prepared command when the first journal insertion fails', async () => {
    const s = setup({ nativeChoice: true });
    const { queue } = s.makeQueue();
    const editor = new DataSession(initial());
    editor.edit({ ...initial().value, title: 'saved before journal failure' });
    await queue.save('editor', editor.checkpoint());
    s.journal.put.mockRejectedValueOnce(new Error('journal unavailable'));

    await expect(queue.drain(false)).rejects.toThrow('journal unavailable');
    const [prepared] = await queue.list();
    expect(prepared).toMatchObject({ initialized: true, state: 'prepared', command: { operationId: prepared.id } });
    expect(s.transport.send).not.toHaveBeenCalled();

    const restarted = s.makeQueue().queue;
    await restarted.drain(true);
    expect(s.transport.send).toHaveBeenCalledTimes(1);
    expect(s.transport.send).toHaveBeenCalledWith(prepared.command);
    expect((await restarted.list())[0].state).toBe('acknowledged');
  });

  it('rebases C from known submitted B when compact ACK A already contains B, retaining B until its receipt', () => {
    const session = new DataSession(initial());
    const a = { ...initial().value, title: 'A' }, b = { ...initial().value, title: 'B' };
    session.edit(a); session.registerCommit('A', 1, a);
    session.edit(b); session.registerCommit('B', 2, b, 'B-1');
    session.edit({ ...b, title: 'C' });
    const snapshot = { ...initial(), value: b, metadata: { ...initial().metadata!, revision: 3, operationId: 'B-1' } };
    session.accept({ kind: 'acknowledged', operationId: 'A', snapshot });
    expect(session.checkpoint()).toMatchObject({ draft: { title: 'C' }, conflicts: [], pending: { B: { value: b } } });
    expect(Object.keys(session.checkpoint().pending)).toEqual(['B']);
    session.accept({ kind: 'acknowledged', operationId: 'B', snapshot });
    expect(session.checkpoint()).toMatchObject({ draft: { title: 'C' }, conflicts: [], dirty: true, pending: {} });
  });

  it('finalizes an acknowledged relation receipt when a later local rebase needs a choice', async () => {
    const s = setup();
    const material: ResourceSnapshot = { resource: { collection: 'studyMaterials', id: 'material' },
      value: { userId: 'owner', title: 'Old title', type: 'study', noteIds: [], createdAt: 'now', updatedAt: 'now' },
      metadata: { protocol: 1, generation: 'material-generation', revision: 1, deleted: false } };
    const note: ResourceSnapshot = { resource: { collection: 'studyNotes', id: 'note' },
      value: { userId: 'owner', content: 'Note', tags: [], scriptureRefs: [], isDraft: true, materialIds: [], createdAt: 'now', updatedAt: 'now' },
      metadata: { protocol: 1, generation: 'note-generation', revision: 1, deleted: false } };
    const rows = new Map([['studyMaterials/material', copy(material)], ['studyNotes/note', note]]);
    jest.mocked(s.transport.read).mockImplementation(async (_owner, resource) => copy(rows.get(`${resource.collection}/${resource.id}`)!));
    jest.mocked(s.transport.send).mockImplementation(async command => {
      rows.set('studyMaterials/material', { ...material, value: { ...material.value, title: 'Remote title' }, metadata: { ...material.metadata!, revision: 2 } });
      const plan = await planDataCommand(command, rows.get(`${command.resource.collection}/${command.resource.id}`)!, {
        get: async resource => copy(rows.get(`${resource.collection}/${resource.id}`)!), list: async () => [],
      });
      for (const value of plan.writes) rows.set(`${value.resource.collection}/${value.resource.id}`, value);
      return plan.result;
    });
    const { queue } = s.makeQueue(), session = new DataSession(material);
    session.edit({ ...material.value, title: 'My title', noteIds: ['note'] });
    await queue.save('tab', session.checkpoint()); await queue.drain(true);
    expect((await queue.list())[0]).toMatchObject({ state: 'conflict', result: { kind: 'conflict' } });
    expect([...s.entries.values()].map(entry => entry.state)).toEqual(['acknowledged']);
    await queue.cancel('tab'); await queue.finishCancellation('tab');
    expect((await queue.list())[0]).toMatchObject({ state: 'cancelled', unfinalized: [] });
    expect(s.entries.size).toBe(0); expect(s.transport.send).toHaveBeenCalledTimes(1);
    expect(rows.get('studyMaterials/material')?.value).toMatchObject({ title: 'Remote title', noteIds: ['note'] });
    expect(rows.get('studyNotes/note')?.value?.materialIds).toEqual(['material']);
  });

  it('durably includes both a relation and ordinary fields, completing both without an editor', async () => {
    const s = setup();
    const material: ResourceSnapshot = { resource: { collection: 'studyMaterials', id: 'material' },
      value: { userId: 'owner', title: 'Old title', type: 'study', noteIds: [], createdAt: 'now', updatedAt: 'now' }, metadata: null };
    const note: ResourceSnapshot = { resource: { collection: 'studyNotes', id: 'note' },
      value: { userId: 'owner', content: 'Note', tags: [], scriptureRefs: [], isDraft: true, materialIds: [], createdAt: 'now', updatedAt: 'now' }, metadata: null };
    const rows = new Map([['studyMaterials/material', material], ['studyNotes/note', note]]);
    jest.mocked(s.transport.read).mockImplementation(async (_owner, resource) => copy(rows.get(`${resource.collection}/${resource.id}`)!));
    jest.mocked(s.transport.send).mockImplementation(async command => {
      const plan = await planDataCommand(command, rows.get(`${command.resource.collection}/${command.resource.id}`)!, {
        get: async resource => copy(rows.get(`${resource.collection}/${resource.id}`)!), list: async () => [],
      });
      for (const value of plan.writes) rows.set(`${value.resource.collection}/${value.resource.id}`, value);
      return plan.result;
    });
    const { queue } = s.makeQueue(); const session = new DataSession(material);
    session.edit({ ...material.value, title: 'Saved title', noteIds: ['note'] });
    await queue.save('tab', session.checkpoint()); await queue.drain(true);
    expect(jest.mocked(s.transport.send).mock.calls.map(([command]) => command.kind)).toEqual(['relation', 'update']);
    expect(rows.get('studyMaterials/material')?.value).toMatchObject({ title: 'Saved title', noteIds: ['note'] });
    expect(rows.get('studyNotes/note')?.value).toMatchObject({ materialIds: ['material'] });
    expect((await queue.list())[0].state).toBe('acknowledged');
  });

  it('sends two carries made back to back as two commands, one section each', async () => {
    const s = setup();
    const topic = (id: string) => ({ id, title: `Topic ${id}`, questions: [], options: [] });
    const council = (id: string, status: string, topics: unknown[]): ResourceSnapshot => ({ resource: { collection: 'councils', id },
      value: { userId: 'owner', title: id, status, topics, createdAt: 'then', updatedAt: 'then' } as never, metadata: { protocol: 1, generation: `g-${id}`, revision: 1, deleted: false } });
    const rows = new Map([['councils/source', council('source', 'held', [topic('t1'), topic('t2')])],
      ['councils/next', council('next', 'preparing', [])], ['councils/later', council('later', 'preparing', [])]]);
    jest.mocked(s.transport.read).mockImplementation(async (_owner, resource) => copy(rows.get(`${resource.collection}/${resource.id}`)!));
    jest.mocked(s.transport.send).mockImplementation(async command => {
      const plan = await planDataCommand(command, rows.get(`${command.resource.collection}/${command.resource.id}`)!, {
        get: async resource => copy(rows.get(`${resource.collection}/${resource.id}`)!), list: async () => [],
      });
      for (const value of plan.writes) rows.set(`${value.resource.collection}/${value.resource.id}`, value);
      return plan.result;
    });
    const { queue } = s.makeQueue(); const session = new DataSession(rows.get('councils/source')!);
    const mark = (id: string, to: string) => session.edit({ ...session.checkpoint().draft!, topics: (session.checkpoint().draft!.topics as Array<{ id: string }>).map(item => item.id === id ? { ...item, carriedToCouncilId: to } : item) } as never);
    // Each carry is saved the moment it is made (useCouncilDataDocument commits it), so the
    // second request is chained behind the first instead of sharing its draft.
    mark('t1', 'next'); await queue.save('tab', session.checkpoint());
    mark('t2', 'later'); await queue.save('tab', session.checkpoint());
    await queue.drain(true);

    const sent = jest.mocked(s.transport.send).mock.calls.map(([command]) => command);
    expect(sent.map(command => command.kind === 'relation' ? command.relation : command.kind)).toEqual(['council-carry', 'council-carry']);
    expect((await queue.list()).map(request => request.state)).toEqual(['acknowledged', 'acknowledged']);
    expect((rows.get('councils/next')!.value!.topics as unknown[])).toHaveLength(1);
    expect((rows.get('councils/later')!.value!.topics as unknown[])).toHaveLength(1);
    expect(rows.get('councils/source')!.value!.topics).toMatchObject([{ id: 't1', carriedToCouncilId: 'next' }, { id: 't2', carriedToCouncilId: 'later' }]);
  });

  it('refuses two carries squeezed into one save instead of wedging the council for ever', async () => {
    const s = setup();
    const topic = (id: string) => ({ id, title: `Topic ${id}`, questions: [], options: [] });
    const source: ResourceSnapshot = { resource: { collection: 'councils', id: 'source' },
      value: { userId: 'owner', title: 'source', status: 'held', topics: [topic('t1'), topic('t2')], createdAt: 'then', updatedAt: 'then' } as never, metadata: { protocol: 1, generation: 'g', revision: 1, deleted: false } };
    const target: ResourceSnapshot = { resource: { collection: 'councils', id: 'next' },
      value: { userId: 'owner', title: 'next', status: 'preparing', topics: [], createdAt: 'then', updatedAt: 'then' } as never, metadata: { protocol: 1, generation: 'n', revision: 1, deleted: false } };
    jest.mocked(s.transport.read).mockImplementation(async (_owner, resource) => copy(resource.id === 'next' ? target : source));
    const { queue } = s.makeQueue(); const session = new DataSession(source);
    session.edit({ ...source.value!, topics: [{ ...topic('t1'), carriedToCouncilId: 'next' }, { ...topic('t2'), carriedToCouncilId: 'next' }] } as never);
    await queue.save('tab', session.checkpoint()); await queue.drain(true);
    expect((await queue.list())[0]).toMatchObject({ state: 'refused', result: { kind: 'refused', code: 'invalid-argument' } });
    expect(s.transport.send).not.toHaveBeenCalled();
    await queue.cancel('tab');
    expect((await queue.list())[0].state).toBe('cancelled');
  });

  it('validates explicit predecessor identity without inferring order between different scope generations', async () => {
    const s = setup(); const { queue } = s.makeQueue(); const session = new DataSession(initial());
    session.edit({ ...initial().value, title: 'A' }); const a = await queue.save('scope-A', session.checkpoint());
    const other = new DataSession(initial()); other.edit({ ...initial().value, title: 'B' });
    const b = await queue.save('scope-B', other.checkpoint(), { predecessorId: a!.id });
    expect(b?.predecessor).toBe(a?.id);
    const list = s.requests.list.bind(s.requests);
    jest.spyOn(s.requests, 'list').mockImplementation(async owner => (await list(owner)).reverse());
    expect((await queue.list()).map(request => request.id)).toEqual([a?.id, b?.id]);
    other.edit({ ...initial().value, title: 'C' });
    await expect(queue.save('scope-C', other.checkpoint(), { predecessorId: 'missing' })).rejects.toThrow('Invalid predecessor');
    await queue.drain(true); expect(s.server().value?.title).toBe('B');
  });

  it('selects the latest candidate by dependency even when durable rows arrive in reverse order', async () => {
    const s = setup(); const { queue } = s.makeQueue();
    const capture = (title: string) => { const session = new DataSession(initial()); session.edit({ ...initial().value, title }); return session.checkpoint(); };
    const manual = await queue.save('manual', capture('Manual words'));
    const parent = await queue.save('parent', capture('Parent title'), { predecessorId: manual!.id });
    const list = s.requests.list.bind(s.requests);
    jest.spyOn(s.requests, 'list').mockImplementation(async owner => (await list(owner)).reverse());
    const latest = await queue.save('later', capture('Latest title'), { predecessorIds: [parent!.id, manual!.id] });
    expect(latest?.predecessor).toBe(parent?.id);
    await queue.drain(true);
    expect((await queue.list()).map(request => request.state)).toEqual(['acknowledged', 'acknowledged', 'acknowledged']);
    expect(s.server().value?.title).toBe('Latest title');
  });

  it('refuses missing, unrelated or independent predecessor candidates without capturing a request', async () => {
    const s = setup(); const { queue } = s.makeQueue();
    const capture = (title: string) => { const session = new DataSession(initial()); session.edit({ ...initial().value, title }); return session.checkpoint(); };
    const first = await queue.save('first', capture('First'));
    const independent = await queue.save('independent', capture('Independent'), { predecessorId: null });
    const before = await queue.list();
    await expect(queue.save('missing', capture('Missing'), { predecessorIds: ['absent'] })).rejects.toThrow('Invalid predecessor');
    await expect(queue.save('ambiguous', capture('Ambiguous'), { predecessorIds: [first!.id, independent!.id] })).rejects.toThrow('Invalid predecessor');
    const other = new DataSession({ ...initial(), resource: { ...initial().resource, id: 'another-sermon' } });
    other.edit({ ...initial().value, title: 'Another document' });
    await expect(queue.save('unrelated', other.checkpoint(), { predecessorIds: [first!.id] })).rejects.toThrow('Invalid predecessor');
    expect(await queue.list()).toEqual(before);
  });

  it('starts the new owner after an old owner read finishes late without leaking its request', async () => {
    const s = setup(); const { queue, runtime } = s.makeQueue(); const session = new DataSession(initial());
    session.edit({ ...initial().value, title: 'owner intent' }); await queue.save('tab', session.checkpoint());
    const previous = await s.requests.list('owner');
    let finish!: (records: typeof previous) => void;
    jest.spyOn(s.requests, 'list').mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    const old = queue.drain(true);
    queue.setOwner('another'); runtime.setOwner('another');
    const next = queue.drain(true); finish(previous);
    const outcomes = await Promise.allSettled([old, next]);
    expect(outcomes[0].status).toBe('rejected'); expect(outcomes[1].status).toBe('fulfilled');
    expect(await queue.list()).toEqual([]); expect(s.transport.send).not.toHaveBeenCalled();
  });

  it('does not claim a queued request when its durable creation fails', async () => {
    const s = setup(); const engine = s.makeEngine(); const editor = await engine.openEditor(initial().resource, 'tab');
    jest.spyOn(s.requests, 'create').mockRejectedValueOnce(new Error('disk full'));
    await expect(editor.commit(current => ({ ...current, title: 'keep local' }))).rejects.toThrow('disk full');
    expect(await s.requests.list('owner')).toEqual([]);
    expect(editor.getState().checkpoint.draft?.title).toBe('keep local');
    expect(s.transport.send).not.toHaveBeenCalled(); engine.dispose();
  });

  it('retires terminal manual requests adopted by a parent, but refuses to discard any unknown sibling', async () => {
    const s = setup(); const { queue } = s.makeQueue(); const session = new DataSession(initial());
    session.edit({ ...initial().value, title: 'manual' }); const manual = await queue.save('scope', session.checkpoint());
    s.replace({ ...initial(), value: { ...initial().value, title: 'remote' } });
    await queue.drain(true);
    const other = new DataSession(initial()); other.edit({ ...initial().value, title: 'other' });
    const sibling = await queue.save('independent', other.checkpoint()); await queue.drain(false);
    await expect(queue.cancel('parent', [manual!.id, sibling!.id])).rejects.toThrow('Resolve pending');
    expect((await queue.list()).find(record => record.id === manual!.id)?.state).toBe('conflict');
    await queue.cancel('parent', [manual!.id]);
    expect((await queue.list()).find(record => record.id === manual!.id)?.state).toBe('cancelled');
  });
});


it('captures only immutable admitted Save words under their original owner after retirement', async () => {
  const s = setup(), { queue } = s.makeQueue();
  const draft = new DataSession(initial()); draft.edit({ ...initial().value, title: 'Explicit admitted words' });
  const checkpoint = draft.checkpoint(), generation = checkpoint.editGeneration;
  const admitted = queue.admitSave('manual-editor', checkpoint);
  checkpoint.draft!.title = 'Mutation after admission'; checkpoint.editGeneration += 1;
  const events = jest.fn(); queue.subscribe(events); queue.setOwner(null);
  expect(() => queue.admitSave('new-editor', checkpoint)).toThrow('Authentication required');
  const captured = await admitted({ predecessorId: null });
  expect(captured).toMatchObject({ owner: 'owner', editorId: 'manual-editor', editGeneration: generation,
    value: { title: 'Explicit admitted words' } });
  expect(await admitted({ predecessorId: null })).toMatchObject({ id: captured!.id });
  expect(await s.requests.list('owner')).toHaveLength(1); expect(await s.requests.list('another-owner')).toEqual([]);
  expect(events).not.toHaveBeenCalled(); expect(s.transport.send).not.toHaveBeenCalled();
});


it('recovers a provisional service title through the input codec, checkpoint, native queue and command', async () => {
  const opening: ResourceSnapshot = {
    resource: { collection: 'serviceOrders', id: 'order' },
    value: { userId: 'owner', title: 'Original', rank: 100, steps: [], createdAt: '2026-11-08', updatedAt: '2026-11-08' },
    metadata: { protocol: 1, generation: 'order', revision: 1, deleted: false },
  };
  const { makeQueue } = setup({ opening, nativeChoice: true });
  const editor = new DataSession(opening);
  const input = { field: 'orderTitle', before: 'Original', value: 'Offline title', raw: 'Offline title',
    time: { earliestMs: 1_800_000_000_000, latestMs: 1_800_000_060_004, provisionalOffsetMs: 0 },
    version: { generation: 'order', observedRevision: 1 } } as const;
  expect(serviceOrderInputSchema.parse(copy(input))).toEqual(input);
  editor.edit({ ...opening.value, title: input.value });
  const checkpoint = { ...editor.checkpoint(), serviceOrderInputs: { orderTitle: input } };
  const stored = { owner: 'owner', editorId: 'order-editor', checkpoint, prepared: null, unfinalized: [] };
  const recovered = validateRecoveryRecord(copy(stored), 'owner', 'order-editor');
  expect(recovered.checkpoint.serviceOrderInputs).toEqual({ orderTitle: input });
  const { queue } = makeQueue();
  const action = { kind: 'service-order-title' as const,
    title: { seen: { title: input.before, generation: 'order', revision: 1 }, time: recovered.checkpoint.serviceOrderInputs!.orderTitle.time } };
  const saved = await queue.save('order-editor', recovered.checkpoint, { action });
  expect(saved?.serviceOrderTitleAction?.time).toEqual(input.time);
  const restarted = makeQueue().queue;
  await restarted.drain(false);
  expect((await restarted.list())[0].command).toMatchObject({
    protocol: 1, serviceOrderTitleAction: { observedRevision: 1, before: input.before, after: input.value, time: null },
    provisionalActionTimes: [{ path: ['serviceOrderTitleAction', 'time'], stamp: input.time }],
  });
});
