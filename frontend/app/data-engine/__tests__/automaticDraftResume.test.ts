import { request as storedRequest, seedRequest } from '@test-utils/checkpointFixtures';
import { deferred } from '../../../test-utils/deferred';

import { pendingAutosaveReceipts, PendingStartupAutosave } from '../automaticDraftResume';
import { createIndexedDbCheckpoints } from '../checkpoint.client';
import { CommitQueue } from '../commits';
import { createIndexedDbCommitStore } from '../commits.client';
import { editorIdentity, manualScopeIdentity, retirableEditorIdentity, retirableManualScopeIdentity } from '../editorIdentity';
import { GROUP_MEETING_SLOT } from '../groupMeetingAutosave';
import { reconcileManualCaptures, recoverManualScopeRecord } from '../manualScope';
import { createIndexedDbManualScopes } from '../manualScopes.client';
import { DataEngine } from '../engine';
import { ResourceObserver } from '../observer';
import { applyCommand } from '../protocol';
import { forkCheckpoint, recoveryCheckpointId } from '../recovery.client';
import { DataEngineRuntime } from '../runtime';
import { DataSession } from '../session';
import { installStorageHarness } from './storageHarness';

import type { EditorRecord } from '../controller';
import type { ServiceOrderReserveStorage } from '../serviceOrderInputReserve';
import type { CommandResult, DataCommand, DocumentData, JournalEntry, ResourceSnapshot } from '../types';

jest.mock('idb-keyval', () => ({ createStore: jest.fn() }));

const owner = 'owner';
const resource = { collection: 'groups', id: 'preparation' };
const local = 'Words typed in the group description';
const baseline: DocumentData = {
  userId: owner, title: 'Opening title', description: 'Opening words', status: 'draft',
  flow: [], templates: [], createdAt: '2026-11-20', updatedAt: '2026-11-20',
};
const opening: ResourceSnapshot = {
  resource, value: baseline, metadata: { protocol: 1, generation: 'group-created', revision: 1, deleted: false },
};
const copy = <T,>(value: T): T => JSON.parse(JSON.stringify(value)) as T;

function boot(serverCopy: ResourceSnapshot, held: boolean | null = false, serviceOrderReserveStorage?: ServiceOrderReserveStorage) {
  const storage = installStorageHarness();
  const checkpoints = createIndexedDbCheckpoints();
  const commits = createIndexedDbCommitStore(), forms = createIndexedDbManualScopes();
  let server = copy(serverCopy);
  let saved = serverCopy.resource.collection === 'groups' ? copy(opening) : undefined;
  let sequence = 0;
  const journal = new Map<string, JournalEntry>();
  const transport = {
    read: jest.fn(async () => copy(server)),
    send: jest.fn(async (command: DataCommand): Promise<CommandResult> => {
      const result = applyCommand(command, copy(server));
      if (result.kind === 'acknowledged') server = copy(result.snapshot);
      return result;
    }),
  };
  const runtime = new DataEngineRuntime({ transport, journal: {
    list: async uid => copy([...journal.values()].filter(entry => entry.command.owner === uid)),
    put: async entry => { journal.set(entry.command.operationId, copy(entry)); },
    remove: async (_uid, id) => { journal.delete(id); },
  } });
  const engine = new DataEngine({
    transport, runtime, checkpoints, commits, manualScopes: forms, serviceOrderReserveStorage,
    observer: new ResourceObserver({ transport, source: { listen: () => () => undefined } }),
    snapshots: { read: async (_owner, ref) => saved?.resource.id === ref.id && saved.resource.collection === ref.collection ? copy(saved) : undefined, put: async (_owner, snapshot) => { saved = copy(snapshot); } },
    recoveryPresence: { held: async () => held, hold: () => () => undefined },
    operationId: () => 'recovered-' + ++sequence,
  });
  const leaveDraft = async (slot = 'group', title = 'previous-tab', submitted = false, description = local) => {
    const editorId = retirableEditorIdentity(title, resource, slot, String(++sequence));
    const session = new DataSession(opening);
    const record = (): EditorRecord => ({ owner, editorId, checkpoint: session.checkpoint(), prepared: null, unfinalized: [] });
    if (submitted) {
      const queue = new CommitQueue({ store: commits, runtime, operationId: () => 'prepared-' + ++sequence, readConfirmed: transport.read });
      queue.setOwner(owner);
      await commits.activateOrdinaryEditor!(owner, editorId);
      session.edit({ ...baseline, description: 'Earlier submitted words' });
      await queue.save(editorId, session.checkpoint(), { checkpoint: request => {
        session.applyCommit(request);
        return record();
      } });
      await commits.retireOrdinaryEditor!(owner, editorId);
    }
    session.edit({ ...baseline, description });
    await checkpoints.put(record());
    return editorId;
  };
  const start = async (online = true) => {
    if (!online) engine.setOnline(false);
    engine.setOwner(owner);
    await engine.retry();
  };
  const queue = new CommitQueue({ store: commits, runtime, operationId: () => 'prepared-' + ++sequence, readConfirmed: transport.read });
  queue.setOwner(owner);
  return { engine, checkpoints, commits, forms, queue, storage, transport, start, leaveDraft, stored: () => copy(server), cache: (snapshot: ResourceSnapshot) => { saved = copy(snapshot); } };
}

const meeting = { id: 'meeting', date: '2026-11-23', location: 'Main hall', createdAt: '2026-11-20T12:00:00.000Z' };
const meetingOpening: ResourceSnapshot = { ...opening, value: { ...baseline, meetingDates: [meeting] } };
const meetingStage = (location: string): DocumentData => ({ ...meetingOpening.value, meetingDates: [{ ...meeting, location }] });
const parentEditorId = retirableEditorIdentity('closed-tab', resource, 'group-detail', 'prior');
const scopeId = manualScopeIdentity(parentEditorId, GROUP_MEETING_SLOT);

describe('starting again after a meeting edit was saved on the device', () => {
  let device: ReturnType<typeof boot>;
  beforeEach(() => { device = boot(meetingOpening); });
  afterEach(() => device.engine.dispose());

  const time = (ms: number) => ({ earliestMs: 1_800_000_000_000 + ms, latestMs: 1_800_000_000_001 + ms });
  const locationProof = (after: string, ms: number) =>
    ({ location: { rowId: meeting.id, rowCreatedAt: meeting.createdAt, after, time: time(ms) } });
  const leaveMeeting = async (location: string, generation = 1, storedScopeId = scopeId) => {
    await device.forms.create({ owner, scopeId: storedScopeId, parentEditorId, slot: GROUP_MEETING_SLOT, commitReferences: [],
      record: { kind: 'manual', version: 1, owner, resource, scopeId: storedScopeId, selection: [['meetingDates']], baseline: meetingOpening,
        predecessor: null, stage: [{ exists: true, value: meetingStage(location).meetingDates }],
        savedSelection: [{ exists: true, value: [meeting] }], generation, savedGeneration: null, openingGeneration: 0,
        active: true, autosaveGroupMeeting: true, groupMeetingFieldCaptures: locationProof(location, 10) } });
  };

  const queueChange = (identity: string, value: DocumentData, options?: Parameters<CommitQueue['save']>[2]) => {
    const session = new DataSession(meetingOpening);
    session.edit(value);
    return device.queue.save(identity, session.checkpoint(), options);
  };

  const seedUnrelatedNoteRequests = () => {
    for (let index = 0; index < 1000; index++) {
      const other = { collection: 'studyNotes', id: 'unrelated-note-' + index };
      const row = storedRequest(other.id, editorIdentity('test-tab', other, 'draft', 'earlier'));
      const baseline = { ...row.baseline, resource: other };
      seedRequest(device.storage, { ...row, baseline, working: baseline });
    }
  };

  it('also delivers a Save recorded by another queue during empty draft discovery', async () => {
    const scanning = deferred<void>(), resume = deferred<void>();
    const findMeetingDrafts = device.forms.listMeetingDrafts!;
    jest.spyOn(device.forms, 'listMeetingDrafts').mockImplementationOnce(async uid => {
      scanning.resolve();
      await resume.promise;
      return findMeetingDrafts(uid);
    });
    const retry = jest.spyOn(device.engine, 'retry');

    device.engine.setOwner(owner);
    await scanning.promise;
    try {
      const editorId = retirableEditorIdentity('other-tab', resource, 'group-detail', 'other');
      await device.commits.activateOrdinaryEditor!(owner, editorId);
      await queueChange(editorId, { ...meetingOpening.value, description: 'Saved from the other tab' });
    } finally {
      resume.resolve();
    }
    await retry.mock.results[0].value;

    expect(device.transport.send).toHaveBeenCalledTimes(1);
    expect(device.stored().value?.description).toBe('Saved from the other tab');
  });

  it('reads only the groups queue when startup is recovering a fresh meeting', async () => {
    const id = retirableManualScopeIdentity(parentEditorId, GROUP_MEETING_SLOT);
    const location = 'Recovered location';
    await leaveMeeting(location, 1, id);
    let awaitingQueue = false;
    const reads: string[] = [];
    const scan = device.forms.listMeetingDrafts!;
    const full = device.commits.list;
    const scoped = device.commits.listForCollection!;
    const mark = (scope: string) => {
      if (!awaitingQueue) return;
      awaitingQueue = false;
      reads.push(scope);
    };
    jest.spyOn(device.forms, 'listMeetingDrafts').mockImplementation(async uid => {
      const drafts = await scan(uid);
      awaitingQueue = drafts.length > 0;
      return drafts;
    });
    jest.spyOn(device.commits, 'list').mockImplementation(uid => { mark('all'); return full(uid); });
    jest.spyOn(device.commits, 'listForCollection').mockImplementation((uid, collection) => {
      mark(collection);
      return scoped(uid, collection);
    });

    await device.start();
    await device.engine.retry();

    expect(device.transport.send).toHaveBeenCalledTimes(1);
    expect(device.stored().value?.meetingDates).toEqual([{ ...meeting, location }]);
    expect(await device.forms.read(owner, id)).toBeUndefined();
    expect(reads).toEqual(['groups']);
  });

  it.each(['Later hall', meeting.location])('sends %s after an earlier Save survived without its form receipt', async location => {
    await leaveMeeting(location, 2);
    await queueChange(scopeId, meetingStage('First hall'), { groupMeetingFieldCaptures: locationProof('First hall', 0) });

    await device.start();
    await device.engine.retry();

    expect(device.transport.send).toHaveBeenCalledTimes(2);
    const command = device.transport.send.mock.calls[1][0];
    expect(command.kind === 'update' && command.groupMeetingFieldActions?.location?.time).toEqual(time(10));
    expect(device.stored().value?.meetingDates).toEqual([{ ...meeting, location }]);
  });

  it('retires the exact closed form once its surviving Save is acknowledged', async () => {
    await leaveMeeting('First hall');
    await queueChange(scopeId, meetingStage('First hall'), { groupMeetingFieldCaptures: locationProof('First hall', 0) });

    await device.start();
    await device.engine.retry();

    expect(device.stored().value?.meetingDates).toEqual([{ ...meeting, location: 'First hall' }]);
    expect(device.transport.send).toHaveBeenCalledTimes(1);
    expect(await device.forms.list(owner)).toHaveLength(0);
  });

  it('retires a closed meeting form after its acknowledged save', async () => {
    device.cache(meetingOpening);
    await device.start();
    const editor = await device.engine.openEditor(resource, parentEditorId);
    const form = editor.form(GROUP_MEETING_SLOT, [['meetingDates']]);
    await form.begin();

    const id = form.getState()!.record.scopeId;
    await form.update(() => meetingStage('Finished meeting'));
    await form.save();
    await device.engine.retry();
    editor.dispose();
    await device.engine.retry();

    expect(device.stored().value?.meetingDates).toEqual([{ ...meeting, location: 'Finished meeting' }]);
    expect(await device.forms.read(owner, id)).toBeUndefined();
  });

  it('resumes the exact meeting draft after its editor admission is gone and then retires it', async () => {
    const id = retirableManualScopeIdentity(parentEditorId, GROUP_MEETING_SLOT);
    await leaveMeeting('Closed meeting words', 1, id);

    await device.start();
    await device.engine.retry();

    expect(device.transport.send).toHaveBeenCalledTimes(1);
    expect(device.stored().value?.meetingDates).toEqual([{ ...meeting, location: 'Closed meeting words' }]);
    expect(await device.forms.read(owner, id)).toBeUndefined();
    await device.engine.retry();
    expect(device.transport.send).toHaveBeenCalledTimes(1);
  });

  it('retires the meeting form after restart when its saved request outlived the form receipt', async () => {
    const id = retirableManualScopeIdentity(parentEditorId, GROUP_MEETING_SLOT);
    await leaveMeeting('Previously captured meeting', 1, id);
    await device.commits.activateOrdinaryEditor!(owner, parentEditorId);
    await queueChange(id, meetingStage('Previously captured meeting'), { groupMeetingFieldCaptures: locationProof('Previously captured meeting', 10) });
    await device.commits.retireOrdinaryEditor!(owner, parentEditorId);

    await device.start();
    await device.engine.retry();

    expect(device.transport.send).toHaveBeenCalledTimes(1);
    expect(device.stored().value?.meetingDates).toEqual([{ ...meeting, location: 'Previously captured meeting' }]);
    expect(await device.forms.read(owner, id)).toBeUndefined();
  });

  it('cleans an acknowledged meeting receipt if the app stopped before closing the form', async () => {
    const id = retirableManualScopeIdentity(parentEditorId, GROUP_MEETING_SLOT);
    await leaveMeeting('Meeting captured before the interruption', 1, id);
    await device.commits.activateOrdinaryEditor!(owner, parentEditorId);
    const request = await queueChange(id, meetingStage('Meeting captured before the interruption'),
      { groupMeetingFieldCaptures: locationProof('Meeting captured before the interruption', 10) });
    const [source] = await device.forms.list(owner);
    const receipt = reconcileManualCaptures(source.record, [request!]);
    expect(receipt).toMatchObject({ active: true, generation: 1, savedGeneration: 1, predecessor: { id: request!.id } });
    expect(receipt.stage).toEqual(receipt.savedSelection);
    await device.forms.put({ ...source, record: receipt, commitReferences: [request!.id] });
    await device.commits.retireOrdinaryEditor!(owner, parentEditorId);

    await device.start();
    await device.engine.retry();

    expect(device.transport.send).toHaveBeenCalledTimes(1);
    expect(device.stored().value?.meetingDates).toEqual([{ ...meeting, location: 'Meeting captured before the interruption' }]);
    expect(await device.forms.read(owner, id)).toBeUndefined();
  });

  it('retries after a same-group change first appears during the startup target read', async () => {
    await leaveMeeting('Later hall');
    const reading = deferred(), continueRead = deferred();
    device.transport.read.mockImplementationOnce(async () => {
      reading.resolve();
      await continueRead.promise;
      return device.stored();
    });
    const started = device.start();
    await reading.promise;
    try {
      expect(await queueChange('independent-title', { ...meetingOpening.value, title: 'New title' })).not.toBeNull();
    } finally { continueRead.resolve(); }
    await started;
    await device.engine.retry();

    expect(device.stored().value).toMatchObject({ title: 'New title', meetingDates: [{ ...meeting, location: 'Later hall' }] });
    expect(device.transport.send).toHaveBeenCalledTimes(2);
  });

  it('admits the retained meeting without loading the bodies of other documents’ forms', async () => {
    const id = retirableManualScopeIdentity(parentEditorId, GROUP_MEETING_SLOT);
    const location = 'Closed meeting words';
    await leaveMeeting(location, 1, id);
    const source = await device.forms.read(owner, id);
    if (!source?.record) throw new Error('Expected the retained meeting');
    const version = (await device.forms.pinRecovery!(source))!;
    for (let index = 0; index < 1000; index++) {
      const otherGroup = { collection: 'groups', id: 'other-group-' + index };
      const otherParent = editorIdentity('closed-tab', otherGroup, 'group-detail', 'prior');
      const otherId = manualScopeIdentity(otherParent, GROUP_MEETING_SLOT);
      const record = { ...source.record, scopeId: otherId, resource: otherGroup,
        baseline: { ...source.record.baseline, resource: otherGroup } };
      device.storage.rows.set(JSON.stringify(['manual', owner, otherId]), { ...source, parentEditorId: otherParent, scopeId: otherId, record });
    }
    let fullRows = 0;
    device.storage.onFullRead = (kind, mode, count) => { if (kind === 'manual' && mode === 'readwrite') fullRows += count; };

    const request = await queueChange(id, meetingStage(location), {
      resumeMeetingVersion: version, groupMeetingFieldCaptures: locationProof(location, 10),
    });

    expect(request).toMatchObject({ editorId: id, value: { meetingDates: [{ ...meeting, location }] } });
    expect(await device.forms.read(owner, id)).toMatchObject({ record: { active: false, predecessor: { id: request!.id } } });
    expect(fullRows).toBe(0);
  });

  it('does not read Saves from other sections to admit a meeting without a predecessor', async () => {
    const id = retirableManualScopeIdentity(parentEditorId, GROUP_MEETING_SLOT);
    const location = 'Closed meeting words';
    await leaveMeeting(location, 1, id);
    const source = await device.forms.read(owner, id);
    if (!source?.record) throw new Error('Expected the retained meeting');
    const version = (await device.forms.pinRecovery!(source))!;
    seedUnrelatedNoteRequests();
    let fullRows = 0;
    device.storage.onFullRead = (kind, mode, count) => { if (kind === 'request' && mode === 'readwrite') fullRows += count; };

    const saved = await queueChange(id, meetingStage(location), {
      resumeMeetingVersion: version, groupMeetingFieldCaptures: locationProof(location, 10),
    });

    expect(saved).toMatchObject({ editorId: id, value: { meetingDates: [{ ...meeting, location }] } });
    expect((await device.forms.read(owner, id))?.record).toMatchObject({ active: false, predecessor: { id: saved!.id } });
    expect(fullRows).toBe(0);
  });

  it('prepares a fresh recovered meeting Save without reading other collections or duplicating its capture', async () => {
    const id = retirableManualScopeIdentity(parentEditorId, GROUP_MEETING_SLOT);
    const location = 'Closed meeting words';
    await leaveMeeting(location, 1, id);
    const source = await device.forms.read(owner, id);
    if (!source?.record) throw new Error('Expected the retained meeting');
    const version = (await device.forms.pinRecovery!(source))!;
    seedUnrelatedNoteRequests();
    let fullRows = 0;
    device.storage.onFullRead = (kind, mode, count) => { if (kind === 'request' && mode === 'readonly') fullRows += count; };

    const options = { predecessorId: null, resumeMeetingVersion: version, groupMeetingFieldCaptures: locationProof(location, 10) };
    const saved = await queueChange(id, meetingStage(location), options);
    const repeated = await queueChange(id, meetingStage(location), options);

    expect(saved).toMatchObject({ editorId: id, groupMeetingFieldActions: { location: { after: location, time: time(10) } } });
    expect(repeated?.id).toBe(saved?.id);
    expect((await device.forms.read(owner, id))?.record).toMatchObject({ active: false, predecessor: { id: saved!.id } });
    expect(fullRows).toBe(0);
  });

  it.each([false, true])('leaves an earlier recovery fork in charge, opaque key: %s', async opaque => {
    const id = retirableManualScopeIdentity(parentEditorId, GROUP_MEETING_SLOT);
    const location = 'Closed meeting words';
    await leaveMeeting(location, 1, id);
    const source = await device.forms.read(owner, id);
    if (!source?.record) throw new Error('Expected the retained meeting');
    const version = (await device.forms.pinRecovery!(source))!;
    const target = opaque ? 'older-opaque-fork' : manualScopeIdentity(parentEditorId, GROUP_MEETING_SLOT, 'recovered');
    const origin = { id, version };
    const fork = { ...source, scopeId: target, record: recoverManualScopeRecord(source.record, target, origin) };
    await device.forms.create(fork, origin);
    const before = await device.forms.read(owner, target);
    expect(before?.record?.recoveryOrigins).toEqual([origin]);

    await expect(queueChange(id, meetingStage(location), { resumeMeetingVersion: version,
      groupMeetingFieldCaptures: locationProof(location, 10) })).rejects.toMatchObject({ code: 'commit-changed' });
    expect(await device.forms.read(owner, target)).toEqual(before);
    expect(await device.commits.list(owner)).toEqual([]);
  });

  it('cannot fork a recovered meeting draft after the automatic save has claimed its source version', async () => {
    await leaveMeeting('Later hall');
    const [source] = await device.forms.list(owner);
    const version = (await device.forms.pinRecovery!(source))!;
    const recoveredId = manualScopeIdentity(parentEditorId, GROUP_MEETING_SLOT, 'recovered');
    const origin = { id: source.scopeId, version };

    await device.start();
    await expect(device.forms.create({ ...source, scopeId: recoveredId,
      record: recoverManualScopeRecord(source.record, recoveredId, origin) }, origin))
      .rejects.toMatchObject({ code: 'decision-changed' });
    expect(await device.forms.read(owner, recoveredId)).toBeUndefined();
    expect(device.transport.send).toHaveBeenCalledTimes(1);
  });
});

describe('starting again after a group description was saved on the device but not submitted', () => {
  let device: ReturnType<typeof boot> | undefined;
  afterEach(() => device?.engine.dispose());

  it('sends the closed autosaved editor’s words without reopening its page', async () => {
    device = boot(opening);
    const editorId = await device.leaveDraft();

    await device.start();

    expect(device.stored().value?.description).toBe(local);
    expect(device.transport.send).toHaveBeenCalledTimes(1);
    expect(await device.checkpoints.read(owner, editorId)).toBeUndefined();
    await device.engine.retry();
    expect(device.transport.send).toHaveBeenCalledTimes(1);
  });

  it('keeps the draft offline and sends it when startup work can reach the server', async () => {
    device = boot(opening);
    const editorId = await device.leaveDraft();
    await device.start(false);
    expect(device.transport.read).not.toHaveBeenCalled();
    expect((await device.checkpoints.read(owner, editorId))?.checkpoint.draft?.description).toBe(local);

    device.engine.setOnline(true);
    await device.engine.retry();

    expect(device.stored().value?.description).toBe(local);
    expect(device.transport.send).toHaveBeenCalledTimes(1);
  });

  it('keeps an independently renamed group when it sends the unsent description', async () => {
    device = boot({ ...opening, value: { ...baseline, title: 'Renamed on the phone' },
      metadata: { ...opening.metadata!, revision: 2 } });
    await device.leaveDraft();

    await device.start();

    expect(device.stored().value).toMatchObject({ title: 'Renamed on the phone', description: local });
    expect(device.transport.send).toHaveBeenCalledTimes(1);
  });

  it('keeps a competing copy available when the same words changed on another device', async () => {
    const changed = { ...opening, value: { ...baseline, description: 'Words on the other device' },
      metadata: { ...opening.metadata!, revision: 2 } };
    device = boot(changed);
    const editorId = await device.leaveDraft();

    await device.start();

    expect(device.transport.send).not.toHaveBeenCalled();
    expect(device.stored()).toEqual(changed);
    expect((await device.checkpoints.read(owner, editorId))?.checkpoint.draft?.description).toBe(local);
  });

  it.each([true, null])('keeps the source when its tab status is %s', async held => {
    device = boot(opening, held);
    const editorId = await device.leaveDraft();
    await device.start();
    expect(device.transport.send).not.toHaveBeenCalled();
    expect((await device.checkpoints.read(owner, editorId))?.checkpoint.draft?.description).toBe(local);
  });

  it('sends the later draft after the earlier captured Save settles on this startup', async () => {
    device = boot(opening);
    const editorId = await device.leaveDraft('group', 'interrupted-tab', true);

    await device.start();

    expect(device.transport.send).toHaveBeenCalledTimes(2);
    expect(device.stored().value?.description).toBe(local);
    expect(await device.checkpoints.read(owner, editorId)).toBeUndefined();
  });

  it.each([local, baseline.description as string])('sends %s when the earlier Save answers after startup', async later => {
    const current = boot(opening);
    device = current;
    const editorId = await current.leaveDraft('group', 'interrupted-tab', true, later);
    const originalSend = current.transport.send.getMockImplementation()!;
    current.transport.send.mockRejectedValue(new Error('The first delivery had no answer'));

    await current.start();
    const waiting = (await current.checkpoints.read(owner, editorId))!.checkpoint;
    expect(waiting.draft?.description).toBe(later);
    expect(waiting.dirty).toBe(later !== baseline.description);
    expect(Object.keys(waiting.pending)).toHaveLength(1);

    current.transport.send.mockImplementation(originalSend);
    await current.engine.retry();

    expect(current.stored().value?.description).toBe(later);
    expect(await current.checkpoints.read(owner, editorId)).toBeUndefined();
    expect(current.transport.send.mock.calls.flatMap(([command]) =>
      command.kind === 'update' ? command.changes.flatMap(change => change.after.value ?? []) : [])).toContain(later);
  });

  it('recognizes an already-answered receipt even if the stored copy was read just before that answer', async () => {
    const current = boot(opening);
    device = current;
    const editorId = await current.leaveDraft('group', 'interrupted-tab', true);
    const record = (await current.checkpoints.read(owner, editorId))!;
    const [request] = await current.commits.list(owner);
    expect(pendingAutosaveReceipts([{ id: recoveryCheckpointId(owner, editorId), record }],
      [{ ...request, state: 'acknowledged' }])).toMatchObject([{ receipts: [request.id] }]);
  });

  it('does not capture a source if manual recovery took that exact version first', async () => {
    const current = boot(opening);
    device = current;
    const editorId = await current.leaveDraft();
    current.transport.read.mockImplementationOnce(async () => {
      await forkCheckpoint(current.checkpoints, owner, recoveryCheckpointId(owner, editorId), 'manual-recovery', resource);
      return opening;
    });

    await current.start();

    expect(current.transport.send).not.toHaveBeenCalled();
    expect((await current.checkpoints.read(owner, 'manual-recovery'))?.checkpoint.draft?.description).toBe(local);
  });

  it('does not create a recovery fork from the prior source version after startup claimed its save', async () => {
    const current = boot(opening);
    device = current;
    const editorId = await current.leaveDraft();
    const checkpoints = current.checkpoints;
    const originalSend = current.transport.send.getMockImplementation()!;
    let signal!: () => void;
    const sendStarted = new Promise<void>(resolve => { signal = resolve; });
    let release!: () => void;
    const hold = new Promise<void>(resolve => { release = resolve; });
    current.transport.send.mockImplementationOnce(async command => { signal(); await hold; return originalSend(command); });
    let running: Promise<void> | undefined;
    try {
      const fork = forkCheckpoint({
        read: checkpoints.read, pinRecovery: checkpoints.pinRecovery,
        create: async (record, origin) => {
          running = current.start();
          await sendStarted;
          return checkpoints.create(record, origin);
        },
      }, owner, recoveryCheckpointId(owner, editorId), 'stale-recovery', resource);
      await expect(fork).rejects.toMatchObject({ code: 'decision-changed' });
    } finally {
      release();
      await running;
    }
    expect(current.transport.send).toHaveBeenCalledTimes(1);
    expect(await checkpoints.read(owner, 'stale-recovery')).toBeUndefined();
  });

  it('retries one transient startup read without offering an extra decision', async () => {
    device = boot(opening);
    await device.leaveDraft();
    device.transport.read.mockRejectedValueOnce(Object.assign(new Error('Temporary loss'), { code: 'unavailable' }));
    await device.start();
    await device.engine.retry();

    expect(device.transport.send).toHaveBeenCalledTimes(1);
    expect(device.stored().value?.description).toBe(local);
  });

  it('rejects a discarded-copy command once the same source has queued its autosave', async () => {
    const current = boot(opening);
    device = current;
    const editorId = await current.leaveDraft();
    const record = (await current.checkpoints.read(owner, editorId))!;
    const originalSend = current.transport.send.getMockImplementation()!;
    let waiting!: () => void;
    const started = new Promise<void>(resolve => { waiting = resolve; });
    let release!: () => void;
    const held = new Promise<void>(resolve => { release = resolve; });
    current.transport.send.mockImplementationOnce(async command => {
      waiting();
      await held;
      return originalSend(command);
    });
    const start = current.start();
    await started;

    try {
      await expect(current.engine.discardRecovery({ id: recoveryCheckpointId(owner, editorId), record })).rejects.toThrow();
      expect(Object.keys((await current.checkpoints.read(owner, editorId))!.checkpoint.pending)).toHaveLength(1);
    } finally {
      release();
      await start;
    }
    expect(current.stored().value?.description).toBe(local);
  });

  it('does not choose between two unsent copies of the same group', async () => {
    device = boot(opening);
    const first = await device.leaveDraft();
    const second = await device.leaveDraft('group', 'another-tab');

    await device.start();

    expect(device.transport.read).not.toHaveBeenCalled();
    expect(device.transport.send).not.toHaveBeenCalled();
    expect(await device.checkpoints.read(owner, first)).toBeDefined();
    expect(await device.checkpoints.read(owner, second)).toBeDefined();
  });

  it('keeps a newer local draft if the source changed during the fresh read', async () => {
    const current = boot(opening);
    device = current;
    const editorId = await current.leaveDraft();
    current.transport.read.mockImplementationOnce(async () => {
      const record = (await current.checkpoints.read(owner, editorId))!;
      const session = DataSession.restore(record.checkpoint);
      session.edit({ ...baseline, description: 'Words written after startup began' });
      await current.checkpoints.put({ ...record, checkpoint: session.checkpoint() });
      return opening;
    });

    await current.start();

    expect(current.transport.send).not.toHaveBeenCalled();
    expect((await current.checkpoints.read(owner, editorId))?.checkpoint.draft?.description).toBe('Words written after startup began');
  });

  it('keeps the old account’s draft if the account changes during its read', async () => {
    const current = boot(opening);
    device = current;
    const editorId = await current.leaveDraft();
    current.transport.read.mockImplementationOnce(async () => {
      current.engine.setOwner('another-user');
      return opening;
    });

    await expect(current.start()).rejects.toThrow();
    expect(current.transport.send).not.toHaveBeenCalled();
    expect((await current.checkpoints.read(owner, editorId))?.checkpoint.draft?.description).toBe(local);
  });

  it('keeps an explicitly saved screen’s draft for that screen to decide', async () => {
    device = boot(opening);
    const editorId = await device.leaveDraft('group-conduct');
    await device.start();
    expect(device.transport.send).not.toHaveBeenCalled();
    expect((await device.checkpoints.read(owner, editorId))?.checkpoint.draft?.description).toBe(local);
  });
});

describe('a new study note after the page was killed before it could submit a creation', () => {
  const noteResource = { collection: 'studyNotes', id: 'reserved-note' };
  const absent: ResourceSnapshot = { resource: noteResource, value: null, metadata: null };
  const draft = {
    userId: owner, title: 'New note', type: 'note', content: 'Words from before the crash', tags: [], scriptureRefs: [],
    isDraft: true, createdAt: '2026-11-20', updatedAt: '2026-11-20',
  };
  const editorId = retirableEditorIdentity('closed-note-tab', noteResource, 'study-note', 'opening');
  let device: ReturnType<typeof boot> | undefined;
  afterEach(() => device?.engine.dispose());

  async function keepCreation(current: ReturnType<typeof boot>) {
    const session = new DataSession(absent);
    session.edit(draft);
    await current.checkpoints.put({ owner, editorId, checkpoint: session.checkpoint(),
      prepared: null, unfinalized: [], autoSaveOnResume: true });
  }

  it('creates the note once at the original reserved address when the person returns', async () => {
    device = boot(absent);
    await keepCreation(device);

    await device.start();

    expect(device.stored().value?.content).toBe(draft.content);
    expect(device.transport.send).toHaveBeenCalledWith(expect.objectContaining({ kind: 'create', resource: noteResource }));
    await device.engine.retry();
    expect(device.transport.send).toHaveBeenCalledTimes(1);
    expect(await device.checkpoints.read(owner, editorId)).toBeUndefined();
  });

  it.each([false, true])('keeps the copy without writing if the reserved address has already existed (deleted: %s)', async deleted => {
    const present: ResourceSnapshot = { ...absent, value: deleted ? null : { ...draft, content: 'Other words' },
      metadata: { protocol: 1, generation: 'other-creation', revision: 1, deleted } };
    device = boot(present);
    await keepCreation(device);

    await device.start();

    expect(device.transport.send).not.toHaveBeenCalled();
    expect(device.stored()).toEqual(present);
    expect((await device.checkpoints.read(owner, editorId))?.checkpoint.draft?.content).toBe(draft.content);
  });
});

const order = { collection: 'serviceOrders', id: 'order' };
const firstStep = { id: 'welcome', title: 'Welcome', body: 'Original field', scriptureRefs: ['John 1:1'] };
const orderOpening: ResourceSnapshot = {
  resource: order, metadata: { protocol: 1, generation: 'order-created', revision: 5, deleted: false },
  value: { userId: owner, title: 'Evening service', rank: 1, steps: [firstStep], createdAt: '2026-11-20', updatedAt: '2026-11-20' },
};
const input = { field: 'body', stepId: firstStep.id, before: firstStep.body, value: 'Entire final word',
  version: { generation: 'order-created', observedRevision: 5 }, time: { earliestMs: 1795431000000, latestMs: 1795431000001 } } as const;

describe('F2 service input interrupted before its pause', () => {
  let device: ReturnType<typeof boot>;
  afterEach(() => device.engine.dispose());

  async function leaveSession(saved: ResourceSnapshot) {
    device = boot(saved);
    const editorId = retirableEditorIdentity('closed-tab', order, 'service-order-input', 'previous');
    const session = new DataSession(orderOpening);
    session.edit({ ...orderOpening.value, steps: [{ ...firstStep, body: input.value }] }, undefined, { field: 'service-order-input', input });
    await device.checkpoints.create({ owner, editorId, checkpoint: session.checkpoint(), autoSaveOnResume: false, prepared: null, unfinalized: [] });
    const persisted = await device.checkpoints.read(owner, editorId);
    expect(Object.values(persisted?.checkpoint.serviceOrderInputs ?? {})).toEqual([input]);
    expect(device.transport.send).toHaveBeenCalledTimes(0);
    return editorId;
  }

  it.each([false, true])('drains exact body once before service route is visited; unrelated revision changed = %s', async renamed => {
    const current = renamed ? { ...orderOpening, metadata: { ...orderOpening.metadata!, revision: 6 },
      value: { ...orderOpening.value, title: 'Renamed on another device' } } : orderOpening;
    const id = await leaveSession(current);
    await device.start();
    await device.engine.retry();
    expect(device.transport.send).toHaveBeenCalledTimes(1);
    expect(device.stored().value).toMatchObject({ ...current.value, steps: [{ ...firstStep, body: input.value }] });
    expect(device.transport.send.mock.calls[0][0]).toMatchObject({
      serviceOrderStepBodyActions: [{ rowId: firstStep.id, time: input.time, observedRevision: input.version.observedRevision }],
    });
    expect(await device.checkpoints.read(owner, id)).toBeUndefined();
  });

  it.each([false, true])('keeps the exact unfinished Scripture separator without sending; unrelated change = %s', async renamed => {
    const stored = renamed ? { ...orderOpening, metadata: { ...orderOpening.metadata!, revision: 6 },
      value: { ...orderOpening.value, title: 'Renamed on another device' } } : orderOpening;
    device = boot(stored);
    const editorId = retirableEditorIdentity('closed-tab', order, 'service-order-input', 'unfinished-reference');
    const reference = { field: 'scriptureRefs' as const, stepId: firstStep.id, before: firstStep.scriptureRefs,
      value: firstStep.scriptureRefs, raw: 'John 1:1, ', version: input.version, time: input.time };
    const session = new DataSession(orderOpening);
    session.edit(orderOpening.value, undefined, { field: 'service-order-input', input: reference });
    await device.checkpoints.create({ owner, editorId, checkpoint: session.checkpoint(),
      autoSaveOnResume: false, prepared: null, unfinalized: [] });
    await device.start();
    await device.engine.retry();

    expect(device.transport.send).not.toHaveBeenCalled();
    expect(device.stored()).toEqual(stored);
    const [source] = await device.engine.listRecoveryChoices(order);
    expect(source?.record.editorId).toBe(editorId);
    expect(Object.values(source?.record.checkpoint.serviceOrderInputs ?? {})).toEqual([reference]);
    expect(source?.record.checkpoint.draft?.steps).toEqual([firstStep]);
  });

  it('sends an independent service edit and keeps an unfinished reference local', async () => {
    device = boot(orderOpening);
    const editorId = retirableEditorIdentity('closed-tab', order, 'service-order-input', 'combined-draft');
    const reference = { field: 'scriptureRefs' as const, stepId: firstStep.id, before: firstStep.scriptureRefs,
      value: firstStep.scriptureRefs, raw: 'John 1:1, ', version: input.version, time: input.time };
    const session = new DataSession(orderOpening);
    session.edit(orderOpening.value, undefined, { field: 'service-order-input', input: reference });
    session.edit({ ...orderOpening.value, steps: [{ ...firstStep, body: input.value }] },
      undefined, { field: 'service-order-input', input });
    await device.checkpoints.create({ owner, editorId, checkpoint: session.checkpoint(),
      autoSaveOnResume: false, prepared: null, unfinalized: [] });
    await device.start();
    await device.engine.retry();

    expect(device.stored().value?.steps).toEqual([{ ...firstStep, body: input.value }]);
    expect(device.transport.send).toHaveBeenCalledTimes(1);
    expect(device.transport.send.mock.calls[0][0]).toMatchObject({
      serviceOrderStepBodyActions: [{ rowId: firstStep.id, time: input.time }],
    });
    const [source] = await device.engine.listRecoveryChoices(order);
    expect(Object.values(source?.record.checkpoint.serviceOrderInputs ?? {})).toEqual([reference]);
  });

  it('recovers only the raw separator when the saved Scripture list has changed', async () => {
    const latest = { ...orderOpening, metadata: { ...orderOpening.metadata!, revision: 6 },
      value: { ...orderOpening.value, steps: [{ ...firstStep, scriptureRefs: ['John 3:16'] }] } };
    device = boot(latest);
    const editorId = retirableEditorIdentity('closed-tab', order, 'service-order-input', 'old-list');
    const reference = { field: 'scriptureRefs' as const, stepId: firstStep.id, before: firstStep.scriptureRefs,
      value: firstStep.scriptureRefs, raw: 'John 1:1, ', version: input.version, time: input.time };
    const session = new DataSession(orderOpening);
    session.edit(orderOpening.value, undefined, { field: 'service-order-input', input: reference });
    await device.checkpoints.create({ owner, editorId, checkpoint: session.checkpoint(),
      autoSaveOnResume: false, prepared: null, unfinalized: [] });
    await device.start();
    const [source] = await device.engine.listRecoveryChoices(order);
    const reopened = await device.engine.recoverEditor(order,
      retirableEditorIdentity('new-tab', order, 'service-order-input', 'recovered-list'), source.id);

    expect(reopened.getState().checkpoint.draft).toEqual(latest.value);
    expect(Object.values(reopened.getState().checkpoint.serviceOrderInputs ?? {})).toEqual([reference]);
    expect(device.stored()).toEqual(latest);
    expect(device.transport.send).not.toHaveBeenCalled();
  });

  it('does not project an interrupted local separator reserve onto a newer Scripture list', async () => {
    const latest = { ...orderOpening, metadata: { ...orderOpening.metadata!, revision: 6 },
      value: { ...orderOpening.value, steps: [{ ...firstStep, scriptureRefs: ['John 3:16'] }] } };
    const reference = { field: 'scriptureRefs' as const, stepId: firstStep.id, before: firstStep.scriptureRefs,
      value: firstStep.scriptureRefs, raw: 'John 1:1, ', version: input.version, time: input.time };
    const reserve = {
      editorId: retirableEditorIdentity('interrupted-tab', order, 'service-order-input', 'reserve'),
      token: 'one-reserve',
      payload: { input: reference, generation: input.version.generation, editGeneration: 1 },
      retire: jest.fn(() => true),
    };
    device = boot(latest, false, {
      write: jest.fn(), clearRefusal: jest.fn(),
      list: () => reserve.retire.mock.calls.length ? [] : [reserve],
      listServices: () => [{ id: order.id }],
    });
    device.cache(latest);

    await device.start();
    const [source] = await device.engine.listRecoveryChoices(order);

    expect(source?.record.checkpoint.draft).toEqual(latest.value);
    expect(source?.record.checkpoint.dirty).toBe(false);
    expect(Object.values(source?.record.checkpoint.serviceOrderInputs ?? {})).toEqual([reference]);
    expect(reserve.retire).toHaveBeenCalledTimes(1);
    expect(device.transport.send).not.toHaveBeenCalled();
  });

  it('keeps the next separator after an independent complete Scripture entry is acknowledged', async () => {
    device = boot(orderOpening);
    await device.start();
    const editor = await device.engine.openEditor(order,
      retirableEditorIdentity('tab', order, 'service-order-input', 'next-reference'));
    const newList = ['John 1:1', 'Rom 8:28'];
    const reference = { field: 'scriptureRefs' as const, stepId: firstStep.id, before: firstStep.scriptureRefs,
      value: newList, raw: 'John 1:1, Rom 8:28,  ', version: input.version, time: input.time };
    await editor.stageServiceOrderInput({ ...orderOpening.value, steps: [{ ...firstStep, scriptureRefs: newList }] },
      undefined, reference);
    await editor.flushServiceOrderInputs();
    await device.engine.retry();

    expect(device.stored().value?.steps).toEqual([{ ...firstStep, scriptureRefs: newList }]);
    expect(device.transport.send).toHaveBeenCalledTimes(1);
    expect(Object.values(editor.getState().checkpoint.serviceOrderInputs ?? {})).toEqual([
      expect.objectContaining({ before: newList, value: newList, raw: reference.raw }),
    ]);

    const afterFirst = device.stored();
    await editor.close();
    const [copy] = await device.engine.listRecoveryChoices(order);
    const continued = await device.engine.recoverEditor(order,
      retirableEditorIdentity('new-tab', order, 'service-order-input', 'next-ref-again'), copy.id);
    const lastList = [...newList, 'Ps 23:1'];
    const nextInput = { ...reference, before: newList, value: lastList, raw: lastList.join(', '), time: null,
      version: { generation: afterFirst.metadata!.generation, observedRevision: afterFirst.metadata!.revision } };
    await continued.stageServiceOrderInput({ ...afterFirst.value, steps: [{ ...firstStep, scriptureRefs: lastList }] },
      undefined, nextInput);
    await continued.flushServiceOrderInputs();
    await device.engine.retry();

    expect(device.transport.send).toHaveBeenCalledTimes(2);
    expect(device.transport.send.mock.calls[1][0]).toMatchObject({
      serviceOrderStepScriptureActions: { scriptureRefs: { rowId: firstStep.id, observedRevision: afterFirst.metadata!.revision } },
    });
    expect(device.stored().value?.steps).toEqual([{ ...firstStep, scriptureRefs: lastList }]);
  });

  it('retains the typed continuation when a receipt includes a different saved list', async () => {
    device = boot(orderOpening);
    await device.start();
    const editor = await device.engine.openEditor(order,
      retirableEditorIdentity('tab', order, 'service-order-input', 'receipt-includes-saved-list'));
    const submitted = ['John 1:1', 'Rom 8:28'];
    const savedList = [...submitted, 'Ps 23:1'];
    const reference = { field: 'scriptureRefs' as const, stepId: firstStep.id, before: firstStep.scriptureRefs,
      value: submitted, raw: 'John 1:1, Rom 8:28, ', version: input.version, time: input.time };
    const deliver = device.transport.send.getMockImplementation()!;
    device.transport.send.mockImplementationOnce(async command => {
      const result = await deliver(command);
      if (result.kind !== 'acknowledged') return result;
      const snapshot = { ...result.snapshot, value: { ...result.snapshot.value, steps: [{ ...firstStep, scriptureRefs: savedList }] } };
      device.transport.read.mockResolvedValue(snapshot);
      return { ...result, snapshot };
    });
    await editor.stageServiceOrderInput({ ...orderOpening.value, steps: [{ ...firstStep, scriptureRefs: submitted }] },
      undefined, reference);
    await editor.flushServiceOrderInputs();
    await device.engine.retry();

    expect(editor.getState().checkpoint.confirmed.value?.steps).toEqual([{ ...firstStep, scriptureRefs: savedList }]);
    expect(editor.getState().checkpoint.draft?.steps).toEqual([{ ...firstStep, scriptureRefs: savedList }]);
    expect(Object.values(editor.getState().checkpoint.serviceOrderInputs ?? {})).toEqual([
      expect.objectContaining({ before: submitted, raw: reference.raw }),
    ]);
    expect(device.transport.send).toHaveBeenCalledTimes(1);
  });

  it('resumes a service name using its saved revision and action time', async () => {
    device = boot(orderOpening);
    const editorId = retirableEditorIdentity('closed-tab', order, 'service-order-input', 'previous');
    const title = { field: 'orderTitle', before: 'Evening service', value: 'Sunday evening service', version: input.version, time: input.time } as const;
    const session = new DataSession(orderOpening);
    session.edit({ ...orderOpening.value, title: title.value }, undefined, { field: 'service-order-input', input: title });
    await device.checkpoints.create({ owner, editorId, checkpoint: session.checkpoint(), autoSaveOnResume: false, prepared: null, unfinalized: [] });
    await device.start();
    await device.engine.retry();
    expect(device.stored().value?.title).toBe(title.value);
    expect(device.stored().value?.steps).toEqual([firstStep]);
    expect(device.transport.send).toHaveBeenCalledTimes(1);
    expect(device.transport.send.mock.calls[0][0]).toMatchObject({
      serviceOrderTitleAction: { before: title.before, after: title.value, observedRevision: input.version.observedRevision, time: title.time },
    });
  });

  it('does not send changed basis and leaves the exact edit available in recovery', async () => {
    const changed = { ...orderOpening, metadata: { ...orderOpening.metadata!, revision: 6 },
      value: { ...orderOpening.value, steps: [{ ...firstStep, body: 'Rewritten on another device' }] } };
    const id = await leaveSession(changed);
    await device.start();
    await device.engine.retry();
    expect(device.transport.send).toHaveBeenCalledTimes(0);
    expect(device.stored()).toEqual(changed);
    const [choice] = await device.engine.listRecoveryChoices(order);
    expect(choice.record.editorId).toEqual(id);
    expect(Object.values(choice.record.checkpoint.serviceOrderInputs ?? {})).toEqual([input]);
  });
});

const secondInput = { field: 'title', stepId: firstStep.id, before: firstStep.title, value: 'Later independent title',
  version: input.version, time: { earliestMs: 1795431000020, latestMs: 1795431000021 } } as const;

describe('startup ownership of service field drafts', () => {
  let device: ReturnType<typeof boot>;
  beforeEach(() => { device = boot(orderOpening); });
  afterEach(() => device.engine.dispose());

  async function leaveDraft(suffix: string, fields = 'body', bodyValue: string = input.value) {
    const id = retirableEditorIdentity('closed-' + suffix, order, 'service-order-input', suffix);
    const session = new DataSession(orderOpening);
    if (fields.includes('body')) {
      session.edit({ ...orderOpening.value, steps: [{ ...firstStep, body: bodyValue }] },
        undefined, { field: 'service-order-input', input: { ...input, value: bodyValue } });
    }
    if (fields.includes('title')) {
      const step = fields.includes('body') ? { ...firstStep, body: input.value } : firstStep;
      session.edit({ ...orderOpening.value, steps: [{ ...step, title: secondInput.value }] },
        undefined, { field: 'service-order-input', input: secondInput });
    }
    await device.checkpoints.create({ owner, editorId: id, checkpoint: session.checkpoint(), autoSaveOnResume: false, prepared: null, unfinalized: [] });
    return id;
  }

  function holdFreshRead() {
    const reading = deferred(), continueRead = deferred();
    device.transport.read.mockImplementationOnce(async () => {
      reading.resolve();
      await continueRead.promise;
      return device.stored();
    });
    return { reading, continueRead };
  }

  it('reads only the service queue when all startup drafts belong to service orders', async () => {
    await leaveDraft('closed-order');
    for (let index = 0; index < 1000; index++) {
      const row = storedRequest(`unrelated-note-${index}`, `unrelated-writer-${index}`);
      seedRequest(device.storage, { ...row, state: 'refused', result: { kind: 'refused', operationId: row.id, code: 'invalid-document' } });
    }
    let awaitingQueue = false;
    const reads: [scope: string, rows: number][] = [];
    const scan = device.forms.listMeetingDrafts!;
    const full = device.commits.list;
    const scoped = device.commits.listForCollection!;
    const record = async (scope: string, reading: ReturnType<typeof full>) => {
      const inspecting = awaitingQueue;
      awaitingQueue = false;
      const rows = await reading;
      if (inspecting) reads.push([scope, rows.length]);
      return rows;
    };
    jest.spyOn(device.forms, 'listMeetingDrafts').mockImplementationOnce(async uid => {
      const drafts = await scan(uid);
      awaitingQueue = true;
      return drafts;
    });
    jest.spyOn(device.commits, 'list').mockImplementation(uid => record('all', full(uid)));
    jest.spyOn(device.commits, 'listForCollection').mockImplementation((uid, collection) => record(collection, scoped(uid, collection)));

    await device.start();
    await device.engine.retry();

    expect(device.transport.send).toHaveBeenCalledTimes(1);
    expect(device.stored().value?.steps).toEqual([{ ...firstStep, body: input.value }]);
    expect(reads).toEqual([['serviceOrders', 0]]);
  });

  it('prepares a closed service field without reading Saves from other sections', async () => {
    const editorId = await leaveDraft('prepared');
    const source = await device.checkpoints.read(owner, editorId);
    if (!source) throw new Error('Expected the retained service draft');
    const version = (await device.checkpoints.pinRecovery!(source))!;
    for (let index = 0; index < 1000; index++) {
      const row = storedRequest(`earlier-note-${index}`, `earlier-editor-${index}`);
      seedRequest(device.storage, row);
    }
    await device.commits.list(owner);
    let fullRows = 0;
    device.storage.onFullRead = (kind, mode, count) => { if (kind === 'request' && mode === 'readonly') fullRows += count; };

    const intent = DataSession.restore(source.checkpoint).pinFieldSave();
    const saved = await device.queue.save(editorId, intent, {
      resumeVersion: version, serviceOrderInput: input, predecessorId: null,
      checkpoint: request => {
        const session = DataSession.restore(intent);
        session.applyCommit(request);
        return { ...source, checkpoint: session.checkpoint() };
      },
    });

    expect(saved).toMatchObject({ editorId, predecessor: null, value: { steps: [{ ...firstStep, body: input.value }] } });
    expect((await device.checkpoints.read(owner, editorId))?.checkpoint.pending).toHaveProperty([saved!.id]);
    expect(fullRows).toBe(0);
  });

  it.each([false, true])('rereads only the receipt that won the startup capture race when indexed; legacy fallback = %s', async legacy => {
    await leaveDraft('first');
    for (let index = 0; index < 1000; index++) {
      const row = storedRequest(`unrelated-${index}`, `unrelated-editor-${index}`);
      seedRequest(device.storage, { ...row, state: 'refused', result: {
        kind: 'refused', operationId: row.id, code: 'invalid-document',
      } });
    }
    const capture = device.commits.createWithCheckpoint!;
    const readExact = device.commits.readByIds!;
    const readQueue = device.commits.list;
    let waitingForRace = false;
    let winningId: string | undefined;
    let captureFullReads: number | null = null;
    const blockedCaptureReads: number[] = [];
    const reads: [scope: 'indexed' | 'queue', count: number][] = [];
    device.storage.onFullRead = (kind, mode, count) => {
      if (captureFullReads !== null && kind === 'request' && mode === 'readwrite') captureFullReads += count;
    };
    jest.spyOn(device.commits, 'createWithCheckpoint').mockImplementation(async (...args) => {
      captureFullReads = 0;
      try { return await capture(...args); }
      catch (error) {
        if (error instanceof PendingStartupAutosave) {
          waitingForRace = true;
          blockedCaptureReads.push(captureFullReads);
        }
        throw error;
      } finally { captureFullReads = null; }
    });
    jest.spyOn(device.commits, 'readByIds').mockImplementation(async (uid, ids) => {
      if (!waitingForRace) return readExact(uid, ids);
      expect(ids).toEqual([winningId]);
      const rows = legacy ? [] : await readExact(uid, ids);
      reads.push(['indexed', rows.length]);
      if (!legacy) waitingForRace = false;
      return rows;
    });
    jest.spyOn(device.commits, 'list').mockImplementation(async uid => {
      const countRead = waitingForRace;
      waitingForRace = false;
      const rows = await readQueue(uid);
      if (countRead) reads.push(['queue', rows.length]);
      return rows;
    });
    const { reading, continueRead } = holdFreshRead();
    const started = device.start();
    await reading.promise;
    try {
      const session = new DataSession(orderOpening);
      session.edit({ ...orderOpening.value, title: 'Renamed during startup' });
      winningId = (await device.queue.save('independent-title', session.checkpoint()))?.id;
      expect(winningId).toBeDefined();
    } finally { continueRead.resolve(); }
    await started;
    await device.engine.retry();
    await device.engine.retry();
    expect(device.stored().value).toMatchObject({ title: 'Renamed during startup', steps: [{ ...firstStep, body: input.value }] });
    expect(device.transport.send).toHaveBeenCalledTimes(2);
    expect(reads).toEqual(legacy ? [['indexed', 0], ['queue', 1001]] : [['indexed', 1]]);
    expect(blockedCaptureReads).toEqual([0]);
  });

  it('does not pick a copy if a competing closed source is persisted during the target read', async () => {
    const first = await leaveDraft('first');
    const { reading, continueRead } = holdFreshRead();
    const started = device.start();
    await reading.promise;
    let second;
    try { second = await leaveDraft('second', 'body', 'Competing text for the same field'); }
    finally { continueRead.resolve(); }
    await started;
    await device.engine.retry();
    expect(device.transport.send).toHaveBeenCalledTimes(0);
    expect(device.stored()).toEqual(orderOpening);
    expect((await device.checkpoints.listRecoverable(owner, order)).map(({ record }) => record.editorId).sort())
      .toEqual([first, second].sort());
  });

  it('saves both eligible fields independently from a single exact source', async () => {
    const id = await leaveDraft('both', 'body title');
    await device.start();
    await device.engine.retry();
    await device.engine.retry();
    expect(device.transport.send).toHaveBeenCalledTimes(2);
    expect(device.stored().value?.steps).toEqual([{ ...firstStep, body: input.value, title: secondInput.value }]);
    expect(await device.checkpoints.read(owner, id)).toBeUndefined();
  });
});
