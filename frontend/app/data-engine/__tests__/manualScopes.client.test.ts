import { createIndexedDbManualScopes } from '../manualScopes.client';
import { createIndexedDbCommitStore } from '../commits.client';
import { editorIdentity, manualScopeIdentity, retirableEditorIdentity } from '../editorIdentity';
import { createCommitCollectionWindow } from '../retention.client';
import { installStorageHarness } from './storageHarness';

import type { StoredManualScope } from '../manualScopes.client';
import type { CommitRequest } from '../commits';

jest.mock('idb-keyval', () => ({ createStore: jest.fn() }));
const resource = { collection: 'sermons', id: 'one' };
const baseline = { resource, value: { userId: 'owner', title: 'A' }, metadata: null };
const envelope = (): StoredManualScope => ({ owner: 'owner', scopeId: 'scope', parentEditorId: 'tab', slot: 'title', commitReferences: [], record: {
  kind: 'manual', version: 1, owner: 'owner', resource, scopeId: 'scope', selection: [['title']], baseline, predecessor: null,
  stage: [{ exists: true, value: 'B' }], savedSelection: [{ exists: true, value: 'A' }], generation: 1, savedGeneration: null, active: true,
} });
const request = (): CommitRequest => ({ id: 'request', owner: 'owner', editorId: 'scope', editGeneration: 1, baseline,
  value: { ...baseline.value, title: 'B' }, predecessor: null, revision: 0, initialized: false, working: baseline,
  intended: { ...baseline.value, title: 'B' }, command: null, submitted: null, sequence: 0, state: 'queued', result: null, unfinalized: [] });

describe('durable manual stages', () => {
  let storage: ReturnType<typeof installStorageHarness>;
  beforeEach(() => { jest.clearAllMocks(); storage = installStorageHarness(); });

  it('keeps stage-only recovery owner scoped and detached across adapters', async () => {
    const first = createIndexedDbManualScopes(), second = createIndexedDbManualScopes();
    await first.create(envelope());
    const saved = (await second.list('owner', resource))[0]; saved.record.stage = [];
    expect((await first.read('owner', 'scope'))?.record?.stage).toEqual([{ exists: true, value: 'B' }]);
    expect(await first.read('other', 'scope')).toBeUndefined(); expect(await first.list('other')).toEqual([]);
    expect(await first.list('owner', { ...resource, id: 'other' })).toEqual([]);
    await expect(second.create(envelope())).rejects.toThrow('exists');
    await expect(second.put({ ...envelope(), slot: 'different' })).rejects.toThrow('identity changed');
    await expect(second.put({ ...envelope(), scopeId: 'absent', record: { ...envelope().record, scopeId: 'absent' } })).rejects.toThrow('no longer');
  });

  it('reads only the selected document and opaque legacy stage payloads', async () => {
    const stages = createIndexedDbManualScopes();
    const seed = (subject: typeof resource, parentEditorId: string, suffix?: string) => {
      const value = envelope();
      const scopeId = manualScopeIdentity(parentEditorId, value.slot, suffix);
      storage.rows.set(JSON.stringify(['manual', value.owner, scopeId]), { ...value, scopeId, parentEditorId,
        record: { ...value.record, scopeId, resource: subject, baseline: { ...baseline, resource: subject } } });
      return scopeId;
    };
    for (let index = 0; index < 1000; index++) {
      const unrelated = { collection: 'groups', id: 'group-' + index };
      seed(unrelated, editorIdentity('test-tab', unrelated, 'default', String(index)));
    }
    const matching = seed(resource, editorIdentity('test-tab', resource, 'default', 'current'));
    const legacyParent = JSON.stringify(['old-tab', resource.collection, resource.id, 'default']);
    const legacy = seed(resource, legacyParent, 'old-recovery');
    storage.resetCounts();
    let fullRows = 0;
    storage.onFullRead = (kind, mode, count) => { if (kind === 'manual' && mode === 'readonly') fullRows += count; };

    const choices = await stages.list('owner', resource);
    expect(choices.map(choice => choice.scopeId)).toEqual([matching, legacy]);
    expect(fullRows).toBe(0);
    expect(storage.counts.gets).toBe(2);
  });

  it.each([false, true])('rejects a mismatched physical scope key when a different document is present: %s', async mixed => {
    const stages = createIndexedDbManualScopes();
    if (mixed) {
      const other = { ...resource, id: 'other' };
      const parent = editorIdentity('test-tab', other, 'default', 'other-opening');
      const scopeId = manualScopeIdentity(parent, 'title');
      const value = envelope();
      await stages.create({ ...value, scopeId, parentEditorId: parent,
        record: { ...value.record, scopeId, resource: other, baseline: { ...baseline, resource: other } } });
    }
    const requestedScope = manualScopeIdentity(editorIdentity('test-tab', resource, 'default', 'expected-opening'), 'title');
    storage.rows.set(JSON.stringify(['manual', 'owner', requestedScope]), envelope());
    await expect(stages.list('owner', resource)).rejects.toThrow('Manual storage identity mismatch');
  });

  it('rejects a new stage whose document differs from its addressed key', async () => {
    const stages = createIndexedDbManualScopes();
    const value = envelope();
    const parentEditorId = editorIdentity('test-tab', { ...resource, id: 'another' }, 'default', 'opening');
    const scopeId = manualScopeIdentity(parentEditorId, value.slot);
    await expect(stages.create({ ...value, scopeId, parentEditorId, record: { ...value.record, scopeId } }))
      .rejects.toThrow('Manual storage resource identity mismatch');
  });

  it('cannot create a recovery fork under a different document', async () => {
    const stages = createIndexedDbManualScopes();
    await stages.create(envelope());
    const [source] = await stages.list('owner', resource);
    const other = { ...resource, id: 'another' };
    const parentEditorId = editorIdentity('test-tab', other, 'default', 'opening');
    const scopeId = manualScopeIdentity(parentEditorId, source.slot);
    const origin = { id: source.scopeId, version: source.recoveryVersion! };
    await expect(stages.create({ ...source, scopeId, parentEditorId, record: { ...source.record, scopeId, resource: other,
      baseline: { ...baseline, resource: other }, recoveryOrigins: [origin] } }, origin))
      .rejects.toMatchObject({ code: 'decision-changed' });
    expect(await stages.read('owner', scopeId)).toBeUndefined();
    expect(await stages.read('owner', source.scopeId)).toEqual(source);
  });

  it('finds retained meeting stages without loading addressed forms from other slots', async () => {
    const stages = createIndexedDbManualScopes();
    for (let index = 0; index < 1000; index++) {
      const parentEditorId = editorIdentity('test-tab', resource, 'default', 'unrelated-' + index);
      const value = envelope();
      const scopeId = manualScopeIdentity(parentEditorId, value.slot);
      storage.rows.set(JSON.stringify(['manual', value.owner, scopeId]), { ...value, parentEditorId, scopeId,
        record: { ...value.record, scopeId } });
    }
    const group = { collection: 'groups', id: 'group' };
    const original = { resource: group, value: { userId: 'owner', title: 'Meeting group', meetingDates: [] }, metadata: null };
    const dates = [{ id: 'later-meeting', date: '2026-12-04' }];
    const scopeId = 'opaque-legacy-meeting';
    const legacy: StoredManualScope = {
      owner: 'owner', scopeId, parentEditorId: 'unaddressed-legacy-group', slot: 'group-meeting', commitReferences: [],
      record: { kind: 'manual', version: 1, owner: 'owner', scopeId, resource: group, selection: [['meetingDates']],
        baseline: original, predecessor: null, generation: 1, savedGeneration: null, active: true, autosaveGroupMeeting: true,
        stage: [{ exists: true, value: dates }], savedSelection: [{ exists: true, value: [] }] },
    };
    storage.rows.set(JSON.stringify(['manual', 'owner', scopeId]), legacy);
    storage.resetCounts();
    let fullRows = 0;
    storage.onFullRead = (kind, mode, count) => { if (kind === 'manual' && mode === 'readonly') fullRows += count; };

    expect(await stages.listMeetingDrafts!('owner')).toEqual([legacy]);
    expect(fullRows).toBe(0);
    expect(storage.counts.gets).toBe(1);
  });

  it('rejects a new stage whose slot differs from its structured key', async () => {
    const stages = createIndexedDbManualScopes();
    const value = envelope();
    const parentEditorId = editorIdentity('test-tab', resource, 'default', 'opening');
    const scopeId = manualScopeIdentity(parentEditorId, 'different-slot');
    await expect(stages.create({ ...value, parentEditorId, scopeId, record: { ...value.record, scopeId } }))
      .rejects.toThrow('Manual storage slot identity mismatch');
  });

  it('validates references atomically and never writes a dangling saved predecessor', async () => {
    const stages = createIndexedDbManualScopes(); const value = envelope();
    value.record.predecessor = { id: 'request', owner: 'owner', resource, value: { ...baseline.value, title: 'B' }, predecessorId: null };
    value.record.savedSelection = [{ exists: true, value: 'B' }]; value.record.savedGeneration = 1;
    value.commitReferences = ['request'];
    await expect(stages.create(value)).rejects.toMatchObject({ code: 'commit-reference-changed' });
    expect(await stages.list('owner')).toEqual([]);
    await createIndexedDbCommitStore().create(request()); await stages.create(value);
    expect((await stages.read('owner', 'scope'))?.commitReferences).toEqual(['request']);
    await expect(stages.put({ ...value, commitReferences: [] })).rejects.toThrow('references mismatch');
    await expect(stages.put({ ...value, owner: 'foreign' })).rejects.toThrow('identity mismatch');
  });

  it.each(['acknowledged', 'cancelled'] as const)('compacts only closed clean %s stages to a generation watermark', async terminal => {
    const stages = createIndexedDbManualScopes(), commits = createIndexedDbCommitStore();
    const queued = await commits.create(request());
    const value = envelope(); value.record.predecessor = { id: queued.id, owner: 'owner', resource, value: queued.value!, predecessorId: null };
    value.record.savedSelection = [{ exists: true, value: 'B' }]; value.record.savedGeneration = 1; value.commitReferences = [queued.id];
    await stages.create(value); await stages.compact('owner', 'scope'); expect(await stages.list('owner')).toHaveLength(1);
    value.record.active = false; await stages.put(value); await stages.compact('owner', 'scope'); expect(await stages.list('owner')).toHaveLength(1);
    await commits.compareAndSet(queued, { ...queued, state: terminal, result: terminal === 'acknowledged' ? { kind: 'acknowledged', operationId: queued.id, snapshot: { ...baseline, value: queued.value } } : null });
    await stages.compact('owner', 'scope');
    expect(await stages.list('owner')).toEqual([]);
    expect(await stages.read('owner', 'scope')).toEqual({ owner: 'owner', scopeId: 'scope', parentEditorId: 'tab', slot: 'title', record: null, recoveryVersion: expect.any(String),
      watermark: { generation: 1, selection: [['title']], resource }, commitReferences: [] });
    await stages.compact('owner', 'scope'); await stages.compact('owner', 'missing');
    await stages.put({ ...envelope(), record: { ...envelope().record, generation: 2 } });
    expect((await stages.read('owner', 'scope'))?.record?.generation).toBe(2);
  });

  const parent = retirableEditorIdentity('test-tab', resource, 'default', 'current-opening');
  const modernScope = manualScopeIdentity(parent, 'title', 'retirable-manual-v1:');
  const knownStage = (queued: CommitRequest): StoredManualScope => {
    const value = envelope();
    return { ...value, scopeId: modernScope, parentEditorId: parent, commitReferences: [queued.id],
      record: { ...value.record, scopeId: modernScope, active: false, generation: 2, savedGeneration: 1,
        predecessor: { id: queued.id, owner: 'owner', resource, value: queued.value!, predecessorId: null },
        savedSelection: value.record.stage } };
  };
  const accepted = (queued: CommitRequest): CommitRequest => ({ ...queued, state: 'acknowledged',
    result: { kind: 'acknowledged', operationId: queued.id, snapshot: { ...baseline, value: queued.value } } });
  const generationKey = JSON.stringify(['generation', 'owner', modernScope]);

  it('collects a confirmed Save when an active manual stage releases its reference', async () => {
    const stages = createIndexedDbManualScopes(), commits = createIndexedDbCommitStore();
    const queued = await commits.create(request());
    const previous = envelope();
    previous.record.predecessor = { id: queued.id, owner: previous.owner, resource, value: queued.value!, predecessorId: null };
    previous.record.savedSelection = previous.record.stage;
    previous.record.savedGeneration = 1;
    previous.commitReferences = [queued.id];
    await stages.create(previous);
    await commits.compareAndSet(queued, accepted(queued));
    await commits.releaseProjection!('owner', [queued.id]);
    expect(await commits.readByIds!('owner', [queued.id])).toEqual([expect.objectContaining({ state: 'acknowledged' })]);

    const updated = envelope();
    updated.record.generation = 2;
    await stages.put(updated);
    expect((await stages.read('owner', updated.scopeId))?.record).toEqual(updated.record);
    expect(await commits.readByIds!('owner', [queued.id])).toEqual([]);
  });

  it('collects the old Save when the next form still names it but has already initialized', async () => {
    const { collect } = createCommitCollectionWindow();
    const stages = createIndexedDbManualScopes(collect), commits = createIndexedDbCommitStore(collect);
    const first = await commits.create(request());
    const stage = (saved: CommitRequest): StoredManualScope => {
      const value = envelope();
      value.record.predecessor = { id: saved.id, owner: value.owner, resource, value: saved.value!, predecessorId: saved.predecessor };
      value.record.generation = saved.editGeneration;
      value.record.savedGeneration = saved.editGeneration;
      value.record.savedSelection = value.record.stage;
      value.commitReferences = [saved.id];
      return value;
    };
    await stages.create(stage(first));
    await commits.compareAndSet(first, accepted(first));
    await commits.releaseProjection!('owner', [first.id]);
    const next = await commits.create({ ...request(), id: 'next', editGeneration: 2, predecessor: first.id, initialized: true });
    expect(await commits.readByIds!('owner', [first.id])).toHaveLength(1);
    await stages.put(stage(next));
    expect(await commits.readByIds!('owner', [first.id, next.id])).toEqual([next]);
  });

  it('removes a terminal manual scope and its generation only after its parent closes', async () => {
    const stages = createIndexedDbManualScopes(), commits = createIndexedDbCommitStore();
    await commits.activateOrdinaryEditor!('owner', parent);
    const queued = await commits.create({ ...request(), editorId: modernScope });
    await stages.create(knownStage(queued));
    await commits.compareAndSet(queued, accepted(queued)); await commits.releaseProjection!('owner', [queued.id]);
    await stages.compact('owner', modernScope);
    expect((await stages.read('owner', modernScope))?.record).toBeNull();
    expect(storage.rows.get(generationKey)).toEqual({ through: 1 });
    await commits.retireOrdinaryEditor!('owner', parent);
    expect(await stages.read('owner', modernScope)).toBeUndefined();
    expect(storage.rows.has(generationKey)).toBe(false);
    await expect(commits.create({ ...request(), id: 'late-save', editorId: modernScope })).rejects
      .toMatchObject({ code: 'commit-editor-closed' });
  });

  it('keeps a detached manual Save and removes its markers after acknowledgement', async () => {
    const stages = createIndexedDbManualScopes(), commits = createIndexedDbCommitStore();
    await commits.activateOrdinaryEditor!('owner', parent);
    const queued = await commits.create({ ...request(), editorId: modernScope });
    await stages.create(knownStage(queued));
    await commits.retireOrdinaryEditor!('owner', parent);
    expect((await stages.read('owner', modernScope))?.record?.predecessor?.id).toBe(queued.id);
    expect(await commits.list('owner')).toEqual([queued]);
    await commits.compareAndSet(queued, accepted(queued)); await commits.releaseProjection!('owner', [queued.id]);
    await stages.compact('owner', modernScope);
    expect(await stages.read('owner', modernScope)).toBeUndefined();
    expect(storage.rows.has(generationKey)).toBe(false);
    expect(await commits.list('owner')).toEqual([]);
  });

  it.each([false, true])('discards a modern recovery without keeping a marker after its parent ends, parent alive=%s', async stillOpen => {
    const stages = createIndexedDbManualScopes(), commits = createIndexedDbCommitStore();
    await commits.activateOrdinaryEditor!('owner', parent);
    const value = envelope();
    await stages.create({ ...value, scopeId: modernScope, parentEditorId: parent, record: { ...value.record, scopeId: modernScope } });
    if (!stillOpen) await commits.retireOrdinaryEditor!('owner', parent);
    const recovered = (await stages.list('owner', resource))[0];
    expect(recovered?.record.stage[0]).toMatchObject({ value: 'B' });
    await stages.discardRecovery!(recovered, () => true);
    if (stillOpen) expect(await stages.read('owner', modernScope)).toMatchObject({ record: null, discarded: true });
    else expect(await stages.read('owner', modernScope)).toBeUndefined();
    expect(await stages.list('owner')).toEqual([]);
  });

  it('refuses an unadmitted Save of a retired manual opening even before it has a watermark', async () => {
    const commits = createIndexedDbCommitStore();
    await expect(commits.create({ ...request(), editorId: modernScope })).rejects.toMatchObject({ code: 'commit-editor-closed' });
    expect(await commits.list('owner')).toEqual([]);
  });

  it('preserves unsaved cancellation-independent data and reports transaction failure', async () => {
    const stages = createIndexedDbManualScopes(); const value = envelope(); value.record.active = false;
    await stages.create(value); await stages.compact('owner', 'scope'); expect(await stages.list('owner')).toHaveLength(1);
    storage.writeFailure = true; await expect(stages.put(value)).rejects.toThrow('disk full'); storage.writeFailure = false;
    expect((await stages.list('owner'))[0]).toEqual({ ...value, recoveryVersion: expect.any(String) });
    value.record.stage = value.record.savedSelection; await stages.put(value); await stages.compact('owner', 'scope');
    expect((await stages.read('owner', 'scope'))?.record).toBeNull();
    storage.rows.set(JSON.stringify(['manual', 'owner', 'scope']), { owner: 'owner', scopeId: 'scope', record: null, watermark: { generation: -1 }, commitReferences: [] });
    await expect(stages.read('owner', 'scope')).rejects.toThrow('watermark');
  });
});
