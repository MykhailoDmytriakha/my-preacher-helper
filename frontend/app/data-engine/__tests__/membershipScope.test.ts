import { request, seedRequest } from '@test-utils/checkpointFixtures';
import { settleEngine } from '@test-utils/documentEngineHarness';

import { collectCommitRows, commitGenerationKey, commitProjectionKey } from '../retention.client';
import { DataEngine } from '../engine';
import { prepareAtomicSeriesCommand } from '../domainPolicy';
import { CollectionReader } from '../collections';
import { ResourceObserver } from '../observer';
import { createIndexedDbCheckpoints } from '../checkpoint.client';
import { captureMembershipPins } from '../membershipCapture';
import { CommitQueue, type CommitRequest } from '../commits';
import { createIndexedDbCommitStore } from '../commits.client';
import { projectMembershipAction, seriesCommandParticipant } from '../membershipIntent';
import { MembershipScope, validateMembershipScope, type MembershipPin, type MembershipScopePort, type MembershipScopeRecord } from '../membershipScope';
import { createIndexedDbMembershipScopes } from '../membershipScopes.client';
import { GUARDED_CREATION_SCOPE_PREFIX, GUARDED_MEMBERSHIP_SCOPE_PREFIX } from '../membershipStageKey';
import { DataEngineRuntime } from '../runtime';
import { DataSession } from '../session';
import { createEngineStorageTransaction, engineOwnerRange } from '../storage.client';
import { installStorageHarness } from './storageHarness';
import type { RecoveryPresencePort } from '../recoveryPresence';
import type { DocumentData, ResourceSnapshot, SeriesCatalogProof } from '../types';
jest.mock('idb-keyval', () => ({ createStore: jest.fn() }));
const clone = <T,>(value: T): T => JSON.parse(JSON.stringify(value)) as T;
const ref = { type: 'group' as const, refId: 'group' };
const member = { id: 'group-group', ...ref, position: 1 };
const snapshot = (id: string, occupied = false): ResourceSnapshot => ({ resource: { collection: 'series', id }, metadata: { protocol: 1, generation: `gen-${id}`, revision: 1, deleted: false },
  value: { userId: 'owner', title: id, theme: id, bookOrTopic: '', status: 'draft', createdAt: 'now', updatedAt: 'now', items: occupied ? [member] : [], sermonIds: [], seriesKind: occupied ? 'group' : 'sermon' } });
const pins = (): MembershipPin[] => [{ baseline: snapshot('a', true), predecessor: null }, { baseline: snapshot('b'), predecessor: null }];
const move = { kind: 'assign' as const, targetId: 'b', refs: [ref] };
function fixture() {
  const disk = installStorageHarness(), scopes = createIndexedDbMembershipScopes(), commits = createIndexedDbCommitStore();
  let current = true, sequence = 0;
  const send = jest.fn(async () => { throw new Error('offline'); });
  const runtime = new DataEngineRuntime({ transport: { send, read: async (_owner, resource) => snapshot(resource.id) }, journal: { list: async () => [], put: async () => undefined, remove: async () => undefined } });
  runtime.setOwner('owner');
  const queue = new CommitQueue({ store: commits, runtime, operationId: () => `op-${++sequence}`, readConfirmed: async resource => snapshot(resource.id), canDeliver: () => false });
  queue.setOwner('owner');
  const save = jest.fn<ReturnType<MembershipScopePort['save']>, Parameters<MembershipScopePort['save']>>(async captures => {
    if (captures.length > 1) return queue.saveAtomic(captures);
    const item = captures[0]; const result = await queue.save(item.editorId, item.captured, {
      predecessorId: item.predecessorId, retentionScope: item.retentionScope, seriesMembership: item.seriesMembership,
    });
    return result ? [result] : [];
  });
  const persist = jest.fn((record: MembershipScopeRecord, revision: number | null) => scopes.persist(record, revision));
  const port = { isCurrent: () => current, persist, save, readSaveReceipt: scopes.readSaveReceipt };
  return { disk, scopes, commits, queue, send, save, persist, port, changeOwner: () => { current = false; },
    begin: (id = 'scope', captured = pins()) => MembershipScope.begin('owner', id, captured, port) };
}

it('reads only live membership stages from a new indexed store and keeps closed receipts addressable', async () => {
  const disk = installStorageHarness({ 'membership-owner-kind': value => {
    const row = value as Partial<MembershipScopeRecord>;
    return row.owner && row.kind ? [row.owner, row.kind] : undefined;
  } });
  const store = createIndexedDbMembershipScopes();
  const editing: MembershipScopeRecord = { kind: 'membership', version: 1, owner: 'owner', scopeId: 'editing',
    revision: 0, generation: 1, pins: pins(), action: move, phase: 'editing', requestIds: [] };
  await store.persist(editing, null);
  for (let i = 0; i < 1000; i++) {
    const scopeId = 'closed-' + i;
    disk.rows.set(JSON.stringify(['membership-scope', 'owner', scopeId]), {
      scopeId, owner: 'owner', revision: 3, closed: true, outcome: 'acknowledged',
    });
  }
  const values: number[] = [];
  disk.onEnumeration = (keys, count) => { if (!keys) values.push(count); };
  expect(await store.list('owner')).toEqual([editing]);
  expect(values).toEqual([1]);
  expect(await store.completion('owner', 'closed-1')).toBe('acknowledged');

  disk.rows.set(JSON.stringify(['membership-scope', 'another-owner', 'foreign']), {
    ...editing, scopeId: 'foreign',
  });
  expect(await store.list('owner')).toEqual([editing]);
});

describe('membership intent projection', () => {
  it('allows an empty complete opening list without permitting an uncaptured target', async () => {
    const t = fixture(), scope = t.begin('empty-list', []); await scope.settled();
    expect(scope.getState().values).toEqual([]);
    expect(() => scope.update(move)).toThrow('target was not present');
    expect(await scope.save()).toEqual([]); expect(t.save).not.toHaveBeenCalled();
    expect(await t.commits.list('owner')).toEqual([]);
  });
  it('moves mixed selections out of every opening source, preserving unrelated fields and inputs', () => {
    const sermon = { id: 'sermon-sermon', type: 'sermon', refId: 'sermon', position: 1 };
    const values = new Map([['a', snapshot('a', true).value!], ['b', snapshot('b').value!], ['c', { ...snapshot('c').value!, items: [sermon] } as DocumentData]]);
    const before = clone([...values]);
    const projected = projectMembershipAction(values, { ...move, refs: [ref, { type: 'sermon', refId: 'sermon' }] });
    expect(projected.get('a')!.items).toEqual([]); expect(projected.get('c')!.items).toEqual([]);
    expect(projected.get('b')).toMatchObject({ title: 'b', items: [member, { ...sermon, position: 2 }], sermonIds: ['sermon'], seriesKind: 'mixed' });
    expect([...values]).toEqual(before);
  });
  it('handles removal, exact reorder, legacy lists and no-op without rewriting untouched documents', () => {
    const values = new Map([['a', { ...snapshot('a').value!, items: undefined, sermonIds: ['x', 'y'] } as unknown as DocumentData], ['b', snapshot('b').value!]]);
    const sorted = projectMembershipAction(values, { kind: 'reorder', seriesId: 'a', itemIds: ['sermon-y', 'sermon-x'] });
    expect(sorted.get('a')!.sermonIds).toEqual(['y', 'x']);
    expect(sorted.get('b')).toBe(values.get('b'));
    expect(projectMembershipAction(sorted, { kind: 'remove', refs: [{ type: 'sermon', refId: 'y' }] }).get('a')!.sermonIds).toEqual(['x']);
    expect(projectMembershipAction(values, null).get('a')).toBe(values.get('a'));
    expect(projectMembershipAction(values, { kind: 'remove', refs: [ref] }).get('a')).toBe(values.get('a'));
  });
  it('restores staged reorder gestures and freezes their Save time in the existing queue', async () => {
    const t = fixture();
    const ids = ['a', 'b', 'c', 'd'];
    const before = snapshot('series');
    before.value!.items = ids.map((id, index) => ({ id, refId: id, type: 'sermon', position: index + 1 }));
    before.value!.sermonIds = ids;
    const opened = t.begin('reorder-scope', [{ baseline: before, predecessor: null }]);
    await opened.settled();
    await opened.update({ kind: 'reorder', seriesId: 'series', itemIds: ['a', 'c', 'b', 'd'] }, 'b');
    const restored = MembershipScope.restore((await t.scopes.read('owner', 'reorder-scope'))!, t.port);
    await restored.update({ kind: 'reorder', seriesId: 'series', itemIds: ['d', 'a', 'c', 'b'] }, 'd');
    const time = { earliestMs: 1_800_000_000_000, latestMs: 1_800_000_000_005 };
    expect(await restored.save(time)).toHaveLength(1);
    const [saved] = await t.commits.list('owner');
    expect(saved.seriesMembership).toEqual({ added: [], removed: [], observedRevision: 1, time, reorderQueueId: 'reorder-scope',
      reorder: [{ itemId: 'b', index: 2 }, { itemId: 'd', index: 0 }] });
    expect(saved.value?.sermonIds).toEqual(['d', 'a', 'c', 'b']);
    expect(t.send).not.toHaveBeenCalled();
  });

  it('captures a deliberate return to the opening order when the user presses Save', async () => {
    const t = fixture();
    const before = snapshot('series');
    before.value!.sermonIds = ['a', 'b', 'c'];
    const scope = t.begin('saved-return', [{ baseline: before, predecessor: null }]);
    await scope.settled();
    await scope.update({ kind: 'reorder', seriesId: 'series', itemIds: ['sermon-a', 'sermon-c', 'sermon-b'] }, 'sermon-b');
    await scope.update({ kind: 'reorder', seriesId: 'series', itemIds: ['sermon-a', 'sermon-b', 'sermon-c'] }, 'sermon-b');
    expect(await scope.save(null)).toHaveLength(1);
    const [saved] = await t.commits.list('owner');
    expect(saved.seriesMembership).toMatchObject({ time: null, reorder: [{ itemId: 'sermon-b', index: 2 }, { itemId: 'sermon-b', index: 1 }] });
  });

  it('does not relabel a different permutation as a single reorder gesture', async () => {
    const t = fixture();
    const before = snapshot('series');
    before.value!.sermonIds = ['a', 'b', 'c'];
    const scope = t.begin('wrong-reorder', [{ baseline: before, predecessor: null }]);
    await scope.settled();
    expect(() => scope.update({ kind: 'reorder', seriesId: 'series', itemIds: ['sermon-c', 'sermon-a', 'sermon-b'] }, 'sermon-b'))
      .toThrow('The series order shown when moving the item changed');
    expect(scope.getState().record.action).toBeNull();
  });

  it('refuses targets not captured at opening and malformed or ambiguous selections', () => {
    const values = new Map([['a', snapshot('a', true).value!]]);
    for (const action of [move, { ...move, targetId: 'a', position: -1 }, { ...move, targetId: 'a', refs: [ref, ref] },
      { kind: 'remove', refs: [] }, { kind: 'remove', refs: [{ type: 'other', refId: 'x' }] },
      { kind: 'reorder', seriesId: 'a', itemIds: [] }, { kind: 'reorder', seriesId: 'a', itemIds: ['wrong'] },
      { kind: 'reorder', seriesId: 'a', itemIds: ['group-group', 'group-group'] }]) {
      expect(() => projectMembershipAction(values, action as never)).toThrow();
    }
  });
});

describe('durable pinned membership stage', () => {
  it('opens and restores a large complete catalog while saving only the two changed series', async () => {
    const t = fixture(), captured = [...pins(), ...Array.from({ length: 305 }, (_, index) => ({ baseline: snapshot(`unrelated-${index}`), predecessor: null }))];
    const scope = t.begin('large-catalog', captured); await scope.settled();
    const stored = (await t.scopes.read('owner', 'large-catalog'))!;
    const restored = MembershipScope.restore(stored, t.port);
    expect(restored.getState().values).toHaveLength(307);
    await restored.update(move); expect(await restored.save()).toHaveLength(2);
    const requests = await t.commits.list('owner');
    expect(requests.map(request => request.baseline.resource.id).sort()).toEqual(['a', 'b']);
    expect(restored.getState().record.pins.slice(2)).toEqual(captured.slice(2));
    expect(t.send).not.toHaveBeenCalled();
  });

  it('allows a large optional catalog when creating one member in one series', async () => {
    const t = fixture(), scope = MembershipScope.beginCreation('owner', 'creation:large', { collection: 'sermons', id: 'new-sermon' },
      { userId: 'owner', title: 'New sermon', verse: 'Romans 1', date: 'now', thoughts: [] }, t.port);
    await scope.settled();
    await scope.pinCreationSeries([...pins(), ...Array.from({ length: 305 }, (_, index) => ({ baseline: snapshot(`unrelated-${index}`), predecessor: null }))]);
    await scope.update({ kind: 'assign', targetId: 'b', refs: [{ type: 'sermon', refId: 'new-sermon' }] });
    expect(await scope.save()).toHaveLength(2);
    expect((await t.commits.list('owner')).map(request => request.baseline.resource.collection).sort()).toEqual(['series', 'sermons']);
  });

  it('still refuses an oversized actual relation capture without submitting any participant', async () => {
    const t = fixture(), captured = Array.from({ length: 101 }, (_, index) => ({ baseline: snapshot(`related-${index}`, true), predecessor: null }));
    const scope = t.begin('large-effect', captured); await scope.settled();
    await scope.update({ kind: 'remove', refs: [ref] });
    await expect(scope.save()).rejects.toThrow('Invalid atomic relation capture');
    expect(await t.commits.list('owner')).toEqual([]);expect(t.send).not.toHaveBeenCalled();
  });

  const creationResource = { collection: 'sermons', id: 'new-sermon' };
  const creationValue = { userId: 'owner', title: '', verse: '', date: 'now', thoughts: [] };
  const create = (t: ReturnType<typeof fixture>) => MembershipScope.beginCreation('owner', 'creation:scope', creationResource, creationValue, t.port);
  it('durably stages incomplete creation before any series selection, then restores the same resource without sending', async () => {
    const t = fixture(), scope = create(t); await scope.settled();
    await scope.updateCreation({ ...creationValue, title: 'Unsent title' });
    expect(() => scope.save()).toThrow(); expect(scope.getState().record.phase).toBe('editing');
    const restored = MembershipScope.restore((await t.scopes.read('owner', 'creation:scope'))!, t.port);
    expect(restored.getState().record.creation).toEqual({ resource: creationResource, value: { ...creationValue, title: 'Unsent title' }, seriesOpened: false });
    expect(t.save).not.toHaveBeenCalled(); expect(await t.commits.list('owner')).toEqual([]);
    const transaction = createEngineStorageTransaction();
    const oldStages = await transaction('readonly', (store, read, done) => read(store.getAll(engineOwnerRange('membership-scope', 'owner')), done));
    expect(oldStages).toEqual([]);
    await restored.updateCreation({ ...creationValue, title: 'Complete title', verse: 'Romans 1' });
    expect(await restored.save()).toHaveLength(1);
    expect((await t.commits.list('owner'))[0]).toMatchObject({ baseline: { resource: creationResource, value: null }, value: { title: 'Complete title' } });
  });

  it('retains an unresolved preset across restart and missing targets, refusing silent standalone creation', async () => {
    const t = fixture(), scope = MembershipScope.beginCreation('owner', 'creation:preset', creationResource,
      { ...creationValue, title: 'In series', verse: 'Romans 1' }, t.port, 'b');
    await scope.settled();
    const restored = MembershipScope.restore((await t.scopes.read('owner', 'creation:preset'))!, t.port);
    expect(() => restored.save()).toThrow('Resolve the requested series');
    expect(() => restored.pinCreationSeries([])).toThrow('target was not present');
    expect(restored.getState().record.creation).toMatchObject({ requestedSeriesId: 'b', seriesOpened: false });
    expect(t.save).not.toHaveBeenCalled();
    await restored.pinCreationSeries(pins());
    expect(restored.getState().record.action).toEqual({ kind: 'assign', targetId: 'b', refs: [{ type: 'sermon', refId: creationResource.id }] });
    expect(restored.getState().record.creation?.requestedSeriesId).toBeUndefined();
    expect(await restored.save()).toHaveLength(2);
  });

  it('allows an explicit removal of the preset without any catalog read or delayed reassignment', async () => {
    const t = fixture(), scope = MembershipScope.beginCreation('owner', 'creation:preset', creationResource,
      { ...creationValue, title: 'Standalone', verse: 'Romans 1' }, t.port, 'missing');
    await scope.settled(); await scope.update(null);
    const restored = MembershipScope.restore((await t.scopes.read('owner', 'creation:preset'))!, t.port);
    await restored.pinCreationSeries(pins());
    expect(restored.getState().record.action).toBeNull();
    expect(await restored.save()).toHaveLength(1);
  });

  it('pins the optional selector once and preserves both frozen creation participants across capture failure', async () => {
    const t = fixture(), scope = create(t); await scope.settled();
    await scope.updateCreation({ ...creationValue, title: 'New sermon', verse: 'Romans 1' });
    await scope.pinCreationSeries(pins());
    await scope.update({ kind: 'assign', targetId: 'b', refs: [{ type: 'sermon', refId: creationResource.id }] });
    const original = scope.getState().record;
    await scope.pinCreationSeries([]); expect(scope.getState().record.pins).toEqual(original.pins);
    t.persist.mockImplementation(async (record, revision) => {
      if (record.phase === 'submitted') throw new Error('crash after capture');
      return t.scopes.persist(record, revision);
    });
    await expect(scope.save()).rejects.toThrow('crash after capture');
    const first = await t.commits.list('owner'); expect(first).toHaveLength(2);
    expect(() => scope.updateCreation({ ...creationValue, title: 'Different' })).toThrow('frozen');
    t.persist.mockImplementation((record, revision) => t.scopes.persist(record, revision));
    const restored = MembershipScope.restore((await t.scopes.read('owner', 'creation:scope'))!, t.port);
    expect(await restored.save()).toEqual(first.map(row => row.id));
    expect(await t.commits.list('owner')).toEqual(first); expect(t.send).not.toHaveBeenCalled();
  });

  it('rejects a different owner, resource, selector reset and edits after creation is frozen', async () => {
    const t = fixture(), scope = create(t); await scope.settled();
    expect(() => scope.updateCreation({ ...creationValue, userId: 'other' })).toThrow('Invalid creation');
    expect(() => scope.updateCreation({ ...creationValue, seriesId: 'b' })).toThrow('Edit membership through');
    await scope.pinCreationSeries(pins());
    expect(() => scope.update(move)).toThrow('only its own');
    const record = scope.getState().record;
    await expect(t.scopes.persist({ ...record, creation: { ...record.creation!, resource: { ...creationResource, id: 'replacement' } } }, record.revision)).rejects.toThrow('Frozen');
    await expect(t.scopes.persist({ ...record, pins: [], creation: { ...record.creation!, seriesOpened: false } }, record.revision)).rejects.toThrow('Frozen');
    await scope.cancel(); await t.scopes.compact('owner', record.scopeId);
    expect(await t.scopes.list('owner')).toEqual([]);
  });
  it('pins before typing, stages durably without delivery, and captures the complete move once', async () => {
    const t = fixture(), captured = pins(), scope = t.begin('scope', captured);
    captured[0].baseline.value!.title = 'Later remote';
    await scope.update(move);
    expect(t.save).not.toHaveBeenCalled(); expect(t.send).not.toHaveBeenCalled();
    expect((await t.scopes.read('owner', 'scope'))!.pins[0].baseline.value!.title).toBe('a');
    const saving = scope.save(); expect(scope.save()).toBe(saving);
    expect(() => scope.update(null)).toThrow('frozen'); expect(() => scope.cancel()).toThrow('frozen');
    const ids = await saving;
    expect(ids).toHaveLength(2); expect(await scope.save()).toEqual(ids); expect(t.save).toHaveBeenCalledTimes(1);
    const requests = await t.commits.list('owner');
    expect(requests[0].atomic!.participants).toEqual(ids);
    expect(requests.map(request => request.value!.items)).toEqual([[], [member]]);
    expect(scope.getState()).toMatchObject({ durable: true, record: { phase: 'submitted' } });
    expect(t.send).not.toHaveBeenCalled();
  });
  it('restores an unsent selection without sending and cancels only the stage', async () => {
    const t = fixture(), scope = t.begin(); await scope.update(move); scope.dispose();
    const recovered = MembershipScope.restore((await t.scopes.read('owner', 'scope'))!, t.port);
    expect(recovered.getState().values[1].value.items).toEqual([member]); expect(t.save).not.toHaveBeenCalled();
    await recovered.cancel(); expect((await t.commits.list('owner'))).toEqual([]);
    await t.scopes.compact('owner', 'scope'); expect(await t.scopes.list('owner')).toEqual([]);
    expect(await t.scopes.completion('owner', 'scope')).toBe('cancelled');
    expect(await t.scopes.completion('other', 'scope')).toBeNull();
    expect(() => recovered.save()).toThrow('cancelled');
    await expect(t.begin().settled()).rejects.toThrow('another session');
  });
  it('recovers a crash after request capture before stage completion using the identical operation', async () => {
    const t = fixture(), scope = t.begin(); await scope.update(move);
    t.persist.mockImplementation(async (record, revision) => {
      if (record.phase === 'submitted') throw new Error('disk full after capture');
      return t.scopes.persist(record, revision);
    });
    await expect(scope.save()).rejects.toThrow('disk full after capture');
    const first = await t.commits.list('owner'); expect(first).toHaveLength(2);
    const stored = (await t.scopes.read('owner', 'scope'))!; expect(stored.phase).toBe('saving'); scope.dispose();
    t.persist.mockImplementation((record, revision) => t.scopes.persist(record, revision));
    const restored = MembershipScope.restore(stored, t.port);
    expect(() => restored.update(null)).toThrow('frozen');
    const ids = await restored.save(); expect(ids).toEqual(first.map(request => request.id));
    expect(await t.commits.list('owner')).toHaveLength(2);
  });
  it('repairs failed completion persistence in the same instance without capturing again', async () => {
    const t = fixture(), scope = t.begin(); await scope.update(move);
    t.persist.mockImplementationOnce(async (record, revision) => t.scopes.persist(record, revision))
      .mockRejectedValueOnce(new Error('completion failed'));
    await expect(scope.save()).rejects.toThrow('completion failed');
    expect(scope.getState().durable).toBe(false);
    await scope.save(); expect(t.save).toHaveBeenCalledTimes(1);
    expect((await t.scopes.read('owner', 'scope'))!.phase).toBe('submitted');
  });
  it('never captures on stage storage failure and retries its frozen original selection', async () => {
    const t = fixture(), scope = t.begin(); await scope.update(move); t.disk.writeFailure = true;
    await expect(scope.save()).rejects.toThrow('disk full'); expect(t.save).not.toHaveBeenCalled();
    expect(() => scope.update(null)).toThrow('frozen'); t.disk.writeFailure = false;
    await scope.save(); expect(t.save).toHaveBeenCalledTimes(1);
  });
  it('preserves a queued creation predecessor and supports a one-resource remove', async () => {
    const t = fixture(), session = new DataSession({ resource: { collection: 'series', id: 'b' }, value: null, metadata: null });
    session.edit(snapshot('b').value); const created = (await t.queue.save('creation', session.checkpoint()))!;
    const captured = pins(); captured[1] = { baseline: created.baseline, predecessor: { id: created.id, owner: 'owner', resource: created.baseline.resource, value: created.value!, predecessorId: null } };
    const scope = t.begin('with-create', captured); await scope.update(move); await scope.save();
    expect((await t.commits.list('owner')).find(request => request.atomic && request.baseline.resource.id === 'b')!.predecessor).toBe(created.id);
    const remove = t.begin('remove'); await remove.update({ kind: 'remove', refs: [ref] });
    const ids = await remove.save(); expect(ids).toHaveLength(1);
    expect((await t.commits.list('owner')).find(request => request.id === ids[0])!.atomic).toBeUndefined();
  });
  it('does not capture no-op actions and fences account changes and disposed scopes', async () => {
    const t = fixture(), scope = t.begin(); await scope.settled(); expect(await scope.save()).toEqual([]); expect(t.save).not.toHaveBeenCalled();
    const other = t.begin('other'); await other.settled(); t.changeOwner();
    expect(() => other.getState()).toThrow('owner changed'); expect(() => other.update(move)).toThrow('owner changed');
    scope.dispose(); expect(() => scope.getState()).toThrow('owner changed');
  });
  it('rejects deleted/foreign/duplicate pins and invalid recovered state', async () => {
    const t = fixture();
    const wrong = pins(); wrong[0].baseline.value!.userId = 'other'; expect(() => t.begin('foreign', wrong)).toThrow('another owner');
    const deleted = pins(); deleted[0].baseline.metadata!.deleted = true; expect(() => t.begin('deleted', deleted)).toThrow('live series');
    expect(() => t.begin('duplicate', [pins()[0], pins()[0]])).toThrow('Invalid membership');
    const scope = t.begin(); await scope.settled();
    const record = scope.getState().record;
    expect(() => validateMembershipScope({ ...record, requestIds: ['invented'] })).toThrow('Invalid membership');
    expect(() => validateMembershipScope({ ...record, generation: -1 })).toThrow('Invalid membership');
    expect(() => validateMembershipScope({ ...record, pins: [{ ...record.pins[0], predecessor: { id: 'p', owner: 'other', resource: record.pins[0].baseline.resource, value: record.pins[0].baseline.value!, predecessorId: null } }] })).toThrow('predecessor');
  });
});

describe('membership stage storage', () => {
  it('returns the same capture to both restored tabs that explicitly Save the same editing stage', async () => {
    const t = fixture(), original = t.begin(); await original.update(move);
    const record = (await t.scopes.read('owner', 'scope'))!;
    const first = MembershipScope.restore(record, t.port), second = MembershipScope.restore(record, t.port);
    const firstTime = { earliestMs: 1000, latestMs: 1004 };
    const secondTime = { earliestMs: 2000, latestMs: 2004 };
    const results = await Promise.allSettled([first.save(firstTime), second.save(secondTime)]);
    const ids = (await t.commits.list('owner')).map(request => request.id);
    expect(ids).toHaveLength(2);
    expect(results).toEqual([{ status: 'fulfilled', value: ids }, { status: 'fulfilled', value: ids }]);
    expect((await t.scopes.read('owner', 'scope'))?.seriesMembershipTime).toEqual(firstTime);
    expect(first.getState().record.seriesMembershipTime).toEqual(firstTime);
    expect(second.getState().record.seriesMembershipTime).toEqual(firstTime);
    expect((await t.commits.list('owner')).map(request => request.seriesMembership)).toEqual([
      { time: firstTime, observedRevision: 1, added: [], removed: [ref] },
      { time: firstTime, observedRevision: 1, added: [ref], removed: [] },
    ]);
    expect(first.getState().durable).toBe(true);
    expect(second.getState().durable).toBe(true);
    expect(await t.scopes.read('other', 'scope')).toBeUndefined();
    expect(await t.scopes.list('other')).toEqual([]);
    expect(t.send).not.toHaveBeenCalled();
  });

  it('recognizes the exact editing revision after the winning Save has already compacted', async () => {
    const t = fixture(), original = t.begin(); await original.update(move);
    const record = (await t.scopes.read('owner', 'scope'))!;
    const first = MembershipScope.restore(record, t.port);
    let release!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    const second = MembershipScope.restore(record, { ...t.port, persist: async (next, revision) => {
      await gate;
      return t.port.persist(next, revision);
    } });
    const firstTime = { earliestMs: 1000, latestMs: 1004 };
    const delayed = second.save({ earliestMs: 2000, latestMs: 2004 });
    void delayed.catch(() => undefined);
    let ids: string[];
    try {
      ids = await first.save(firstTime);
      for (const request of await t.commits.list('owner')) {
        await t.commits.compareAndSet(request, { ...request, state: 'acknowledged', result: {
          kind: 'acknowledged', operationId: request.id,
          snapshot: { ...request.baseline, value: request.value },
        } });
      }
      await t.scopes.compact('owner', record.scopeId);
      await t.commits.releaseProjection!('owner', ids);
      expect(await t.scopes.completion('owner', record.scopeId)).toBe('acknowledged');
      expect(await t.commits.list('owner')).toEqual([]);
    } finally { release(); }
    await expect(delayed).resolves.toEqual(ids!);
    expect(second.getState()).toMatchObject({ durable: true, record: { phase: 'submitted', requestIds: ids!, seriesMembershipTime: firstTime } });
    expect(t.save).toHaveBeenCalledTimes(1);
  });

  it('retains a different unsaved title even if another tab compacted an answer at the same generation', async () => {
    const t = fixture(), resource = { collection: 'sermons', id: 'different-creation' };
    const initial = { userId: 'owner', title: 'Original title', verse: 'John 3:16', date: 'now', thoughts: [] };
    const original = MembershipScope.beginCreation('owner', 'creation:diff', resource, initial, t.port);
    await original.settled();
    const record = (await t.scopes.read('owner', 'creation:diff'))!;
    const winner = MembershipScope.restore(record, t.port);
    let release!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    const other = MembershipScope.restore(record, { ...t.port, persist: async (next, revision) => {
      await gate;
      return t.port.persist(next, revision);
    } });
    const unsent = other.updateCreation({ ...initial, title: 'Words from the other tab' });
    void unsent.catch(() => undefined);
    const rejected = other.save();
    void rejected.catch(() => undefined);
    try {
      await winner.updateCreation({ ...initial, title: 'Saved title' });
      await winner.save();
      const [request] = await t.commits.list('owner');
      expect(other.getState().record.generation).toBe(request.editGeneration);
      await t.commits.compareAndSet(request, { ...request, state: 'acknowledged', result: {
        kind: 'acknowledged', operationId: request.id,
        snapshot: { resource, value: request.value, metadata: { protocol: 1, generation: request.id, revision: 1, deleted: false } },
      } });
      await t.scopes.compact('owner', record.scopeId);
      expect(await t.scopes.completion('owner', record.scopeId)).toBe('acknowledged');
    } finally { release(); }
    await expect(unsent).rejects.toMatchObject({ code: 'membership-stage-changed' });
    await expect(rejected).rejects.toMatchObject({ code: 'membership-stage-changed' });
    await expect(other.save()).rejects.toMatchObject({ code: 'membership-stage-changed' });
    expect(other.getState()).toMatchObject({ durable: false, record: { phase: 'saving',
      creation: { value: { title: 'Words from the other tab' } } } });
    expect(t.save).toHaveBeenCalledTimes(1);
  });

  it.each(['sermons', 'groups'] as const)('shares one linked creation capture when both restored %s forms Save', async collection => {
    const t = fixture(), resource = { collection, id: 'exact-member' };
    const initial: DocumentData = collection === 'sermons'
      ? { userId: 'owner', title: 'Exact sermon', verse: 'John 3:16', date: 'now', thoughts: [] }
      : { userId: 'owner', title: 'Exact group', status: 'draft', templates: [], flow: [], createdAt: 'now', updatedAt: 'now' };
    const original = MembershipScope.beginCreation('owner', 'creation:exact', resource, initial, t.port);
    await original.settled();
    await original.pinCreationSeries(pins());
    await original.update({ kind: 'assign', targetId: 'b', refs: [{ type: collection === 'sermons' ? 'sermon' : 'group', refId: resource.id }] });
    const record = (await t.scopes.read('owner', 'creation:exact'))!;
    const first = MembershipScope.restore(record, t.port), second = MembershipScope.restore(record, t.port);
    const [one, two] = await Promise.all([first.save(), second.save()]);
    expect(one).toEqual(two);
    expect(one).toHaveLength(2);
    expect((await t.commits.list('owner')).map(request => request.id)).toEqual(one);
    expect(t.send).not.toHaveBeenCalled();
  });

  it('keeps a genuine first-write failure and permits retry without claiming a receipt', async () => {
    const t = fixture(), scope = t.begin();
    await scope.update(move);
    const error = new Error('disk full');
    t.persist.mockRejectedValueOnce(error);
    await expect(scope.save()).rejects.toBe(error);
    expect(scope.getState()).toMatchObject({ durable: false, record: { phase: 'saving', action: move } });
    expect(t.save).not.toHaveBeenCalled();
    await expect(scope.save()).resolves.toHaveLength(2);
    expect(scope.getState()).toMatchObject({ durable: true, record: { phase: 'submitted' } });
  });

  it('keeps the same durable editing revision when a creation field is already normalized', async () => {
    const t = fixture();
    const resource = { collection: 'sermons', id: 'same-creation' };
    const value = { userId: 'owner', title: 'Exact title', verse: 'John 3:16', date: 'now', thoughts: [] };
    const scope = MembershipScope.beginCreation('owner', 'creation:same', resource, value, t.port);
    await scope.settled();
    const original = scope.getState().record;
    await scope.updateCreation({ ...value });
    expect(scope.getState()).toMatchObject({ durable: true, record: original });
  });

  it.each([
    { milestone: 'submitted', linked: false, guarded: false },
    { milestone: 'compacted', linked: false, guarded: false },
    { milestone: 'before capture', linked: false, guarded: false },
    { milestone: 'submitted', linked: true, guarded: false },
    { milestone: 'before capture', linked: false, guarded: true },
    { milestone: 'before capture', linked: true, guarded: true },
  ])('completes one frozen creation in both tabs when the winner is $milestone (linked group: $linked, guarded: $guarded)', async ({ milestone, linked, guarded }) => {
    const t = fixture();
    const resource = linked ? { collection: 'groups', id: 'new-group' } : { collection: 'sermons', id: 'overlapping-sermon' };
    const initial: DocumentData = linked
      ? { userId: 'owner', title: 'Exact group', status: 'draft', templates: [], flow: [], createdAt: 'now', updatedAt: 'now' }
      : { userId: 'owner', title: 'Exact title', verse: 'John 3:16', date: 'now', thoughts: [] };
    const scopeId = guarded ? `${GUARDED_CREATION_SCOPE_PREFIX}overlap` : 'creation:overlap';
    const first = MembershipScope.beginCreation('owner', scopeId, resource, initial, t.port);
    await first.settled();
    if (linked) {
      await first.pinCreationSeries(pins());
      await first.update({ kind: 'assign', targetId: 'b', refs: [{ type: 'group', refId: resource.id }] });
    }
    const capture = t.save.getMockImplementation()!;
    let signalHeld!: () => void;
    const held = new Promise<void>(resolve => { signalHeld = resolve; });
    let release!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    t.save.mockImplementationOnce(async captures => {
      const saved = milestone === 'before capture' ? null : await capture(captures);
      signalHeld();
      await gate;
      return saved ?? capture(captures);
    });
    const original = first.save();
    void original.catch(() => undefined);
    await held;
    const frozen = (await t.scopes.read('owner', scopeId))!;
    expect(frozen.phase).toBe('saving');
    const second = MembershipScope.restore(frozen, t.port);
    let ids: string[];
    try {
      ids = await second.save();
      expect(ids).toHaveLength(linked ? 2 : 1);
      if (milestone !== 'submitted') {
        const requests = await t.commits.list('owner');
        for (const request of requests) {
          await t.commits.compareAndSet(request, { ...request, state: 'acknowledged', result: {
            kind: 'acknowledged', operationId: request.id, snapshot: {
              resource, value: initial, metadata: { protocol: 1, generation: request.id, revision: 1, deleted: false },
            },
          } });
        }
        await t.scopes.compact('owner', frozen.scopeId);
        await t.commits.releaseProjection!('owner', ids);
        expect(await t.scopes.completion('owner', frozen.scopeId)).toBe('acknowledged');
        expect(await t.commits.list('owner')).toEqual([]);
        for (const request of requests) {
          expect(t.disk.rows.has(JSON.stringify(commitGenerationKey(request)))).toBe(!guarded);
        }
      }
      expect(await t.scopes.readSaveReceipt({ ...frozen, owner: 'other' })).toBeNull();
      expect(await t.scopes.readSaveReceipt({ ...frozen, generation: frozen.generation + 1 })).toBeNull();
      expect(await t.scopes.readSaveReceipt({ ...frozen, phase: 'submitted', requestIds: ['different'] })).toBeNull();
    } finally { release(); }
    await expect(original).resolves.toEqual(ids!);
    expect(first.getState()).toMatchObject({ durable: true, record: { phase: 'submitted', requestIds: ids, creation: { resource, value: initial } } });
    if (milestone === 'submitted') expect((await t.commits.list('owner')).map(request => request.id)).toEqual(ids!);
    expect(t.send).not.toHaveBeenCalled();
    if (guarded) {
      expect(t.disk.rows.has(JSON.stringify(['creation-scope', 'owner', scopeId]))).toBe(false);
      expect(await t.commits.list('owner')).toEqual([]);
    }
  });
  it('checks every linked creation participant before capturing the group', async () => {
    const t = fixture();
    const resource = { collection: 'sermons', id: 'guarded-linked-sermon' };
    const value = { userId: 'owner', title: 'Linked sermon', verse: 'John 3:16', date: 'now', thoughts: [] };
    const scope = MembershipScope.beginCreation('owner', `${GUARDED_CREATION_SCOPE_PREFIX}linked`, resource, value, t.port);
    await scope.settled();
    await scope.pinCreationSeries(pins());
    await scope.update({ kind: 'assign', targetId: 'b', refs: [{ type: 'sermon', refId: resource.id }] });

    const capture = t.save.getMockImplementation()!;
    t.save.mockImplementationOnce(async captures => {
      const [creation, membership] = captures;
      await expect(t.queue.saveAtomic([creation, { ...membership, editorId: 'unrelated-series', retentionScope: undefined }]))
        .rejects.toMatchObject({ code: 'membership-stage-changed' });
      const { confirmed: baseline, draft, editGeneration } = creation.captured;
      const forged: CommitRequest = {
        id: 'incomplete-create', owner: 'owner', editorId: creation.editorId, editGeneration, retentionScope: creation.retentionScope,
        atomic: { id: 'incomplete-create', kind: 'create-member', participants: ['incomplete-create', 'missing-series'] },
        baseline, value: draft, predecessor: null, revision: 0, initialized: false, working: baseline, intended: draft,
        command: null, submitted: null, sequence: 0, state: 'queued', result: null, unfinalized: [],
      };
      await expect(t.commits.create(forged)).rejects.toMatchObject({ code: 'membership-stage-changed' });
      await expect(t.commits.create({ ...forged, atomic: undefined, retentionScope: undefined }))
        .rejects.toMatchObject({ code: 'membership-stage-changed' });
      expect(await t.commits.list('owner')).toEqual([]);
      return capture(captures);
    });

    expect(await scope.save()).toHaveLength(2);
    expect(await t.commits.list('owner')).toHaveLength(2);
  });

  it('retains both acknowledged requests until the linked creation stage records their identities', async () => {
    const t = fixture();
    const scopeId = `${GUARDED_CREATION_SCOPE_PREFIX}early-answer`;
    const resource = { collection: 'sermons', id: 'early-ack-sermon' };
    const value = { userId: 'owner', title: 'Early answer', verse: 'John 3:16', date: 'now', thoughts: [] };
    const scope = MembershipScope.beginCreation('owner', scopeId, resource, value, t.port);
    await scope.settled();
    await scope.pinCreationSeries(pins());
    await scope.update({ kind: 'assign', targetId: 'b', refs: [{ type: 'sermon', refId: resource.id }] });

    const capture = t.save.getMockImplementation()!;
    let captured!: () => void;
    let release!: () => void;
    const persisted = new Promise<void>(resolve => { captured = resolve; });
    const wait = new Promise<void>(resolve => { release = resolve; });
    t.save.mockImplementationOnce(async captures => {
      const requests = await capture(captures);
      captured();
      await wait;
      return requests;
    });

    const saving = scope.save();
    void saving.catch(() => undefined);
    await persisted;
    const requests = await t.commits.list('owner');
    const ids = requests.map(request => request.id);
    try {
      expect((await t.scopes.read('owner', scopeId))?.phase).toBe('saving');
      expect(requests).toHaveLength(2);
      for (const request of requests) {
        const original = request.baseline;
        const result = { kind: 'acknowledged' as const, operationId: request.id, snapshot: {
          resource: original.resource, value: request.value, metadata: { protocol: 1 as const,
            generation: original.metadata?.generation ?? request.id, revision: (original.metadata?.revision ?? 0) + 1, deleted: false },
        } };
        await t.commits.compareAndSet(request, { ...request, state: 'acknowledged', result });
      }
      await t.commits.releaseProjection!('owner', ids);
      await t.scopes.compact('owner', scopeId);
      expect(await t.commits.list('owner')).toHaveLength(2);
      expect(await t.scopes.completion('owner', scopeId)).toBeNull();
    } finally {
      release();
    }

    await expect(saving).resolves.toEqual(expect.arrayContaining(ids));
    await t.scopes.compact('owner', scopeId);
    expect(await t.scopes.completion('owner', scopeId)).toBe('acknowledged');
    expect(await t.commits.list('owner')).toEqual([]);
    for (const request of requests) {
      expect(t.disk.rows.has(JSON.stringify(commitGenerationKey(request)))).toBe(false);
    }
  });

  it('keeps frozen pins/actions and validates predecessor references in the same transaction', async () => {
    const t = fixture(), scope = t.begin(); await scope.update(move);
    const record = (await t.scopes.read('owner', 'scope'))!;
    await expect(t.scopes.persist({ ...record, pins: [pins()[1]] }, record.revision)).rejects.toThrow('Frozen membership');
    const missing = clone(record); missing.pins[0].predecessor = { id: 'missing', owner: 'owner', resource: missing.pins[0].baseline.resource, value: missing.pins[0].baseline.value!, predecessorId: null };
    missing.scopeId = 'missing-ref'; await expect(t.scopes.persist(missing, null)).rejects.toThrow('reference changed');
    expect(await t.scopes.read('owner', 'missing-ref')).toBeUndefined();
    await scope.save(); const submitted = (await t.scopes.read('owner', 'scope'))!;
    await expect(t.scopes.persist({ ...submitted, phase: 'editing' }, submitted.revision)).rejects.toThrow();
    const transaction = createEngineStorageTransaction();
    const references = await transaction('readonly', (store, read, done) => read(store.getAll(engineOwnerRange('reference', 'owner')), done));
    expect(JSON.stringify(references)).toContain(submitted.requestIds[0]);
  });
  it('retains pending/refused captures, then compacts only after every participant settles', async () => {
    const t = fixture(), scope = t.begin(); await scope.update(move); await scope.save();
    await t.scopes.compact('owner', 'scope'); expect(await t.scopes.list('owner')).toHaveLength(1);
    for (const request of await t.commits.list('owner')) await t.commits.compareAndSet(request, { ...request, state: 'cancelled' });
    await t.scopes.compact('owner', 'scope'); expect(await t.scopes.list('owner')).toEqual([]);
    // The queue's independent projection references still protect these payloads.
    expect(await t.commits.list('owner')).toHaveLength(2);
    await expect(t.scopes.persist(scope.getState().record, scope.getState().record.revision)).rejects.toThrow('another session');
    expect(await t.scopes.readSaveReceipt(scope.getState().record)).toBeNull();
  });
  it('reports read failures and holds durability until transaction completion', async () => {
    const t = fixture(); t.disk.holdCommit = true; let settled = false;
    const scope = t.begin(); const writing = scope.settled().then(() => { settled = true; });
    for (let index = 0; index < 20; index++) await Promise.resolve();
    expect(settled).toBe(false); expect(scope.getState().durable).toBe(false);
    t.disk.holdCommit = false; t.disk.finishCommit!(); await writing; expect(scope.getState().durable).toBe(true);
    t.disk.readFailure = true; await expect(t.scopes.list('owner')).rejects.toThrow('read failed');
  });
});

// This seam owns provenance; callers cannot turn a displayed optimistic row into a snapshot.
describe('membership opening capture', () => {
  const state = (snapshots: ResourceSnapshot[]) => ({ snapshots, complete: true, freshness: 'cache' as const, checking: false, version: 1, error: null });
  it('requires a complete list, keeps submitted ancestry separate, and rejects forks/refusals', async () => {
    const t = fixture();
    expect(() => captureMembershipPins('owner', { ...state([]), complete: false }, [])).toThrow('complete');
    expect(captureMembershipPins('owner', state([snapshot('a')]), [])).toEqual([{ baseline: snapshot('a'), predecessor: null }]);
    const session = new DataSession(snapshot('a')); session.edit({ ...snapshot('a').value!, title: 'Queued title' });
    const request = (await t.queue.save('first', session.checkpoint()))!;
    const captured = captureMembershipPins('owner', state([snapshot('a')]), [request]);
    expect(captured[0].predecessor).toMatchObject({ id: request.id, value: { title: 'Queued title' } });
    expect(captured[0].baseline.value!.title).toBe('a');
    expect(() => captureMembershipPins('owner', state([snapshot('a')]), [request, { ...request, id: 'fork', editorId: 'fork' }])).toThrow('Resolve');
    expect(() => captureMembershipPins('owner', state([snapshot('a')]), [{ ...request, state: 'refused' }])).toThrow('Resolve');
    const deleted = { ...snapshot('gone'), value: null, metadata: { ...snapshot('gone').metadata!, deleted: true } };
    expect(captureMembershipPins('owner', state([deleted]), [])).toEqual([]);
    const newer = { ...snapshot('a'), value: { ...snapshot('a').value!, title: 'Accepted' }, metadata: { ...snapshot('a').metadata!, revision: 2 } };
    expect(captureMembershipPins('owner', state([snapshot('a')]), [{ ...request, state: 'acknowledged', result: { kind: 'acknowledged', operationId: request.id, snapshot: newer } }])[0].baseline).toEqual(newer);
  });
});

describe('DataEngine membership ownership', () => {
  function engineFixture(onError?: (error: unknown, about?: unknown) => void,
    { server = new Map<string, ResourceSnapshot>(), recoveryPresence }: { server?: Map<string, ResourceSnapshot>; recoveryPresence?: RecoveryPresencePort } = {}) {
    const t = fixture();
    const cache = new Map(pins().map(pin => [pin.baseline.resource.id, pin.baseline]));
    const cacheListeners = new Set<(resource: ResourceSnapshot['resource']) => void>();
    const publishCache = (value: ResourceSnapshot) => {
      cache.set(value.resource.id, clone(value));
      cacheListeners.forEach(listener => listener(value.resource));
    };
    const readCached = jest.fn(async (_owner: string, resource: { id: string }) => clone(cache.get(resource.id)));
    let readHeld = false;
    const waitingLegacyWrites: Array<() => void> = [];
    const writeFromLegacyTab = (value: ResourceSnapshot) => new Promise<void>(resolve => {
      const write = () => { cache.set(value.resource.id, clone(value)); resolve(); };
      if (readHeld) waitingLegacyWrites.push(write); else write();
    });
    const snapshots = { read: readCached, put: async (_owner: string, value: ResourceSnapshot) => publishCache(value),
      readMany: async (_owner: string, resources: readonly ResourceSnapshot['resource'][]) => resources.map(resource => clone(cache.get(resource.id))),
      withSeriesChoiceFence: async <T,>(_owner: string, seriesId: string | null,
        decide: (rows: ResourceSnapshot[], signal: AbortSignal) => Promise<T>) => {
        readHeld = true;
        try {
          const rows = [...cache.values()].filter(row => seriesId === null || row.resource.id === seriesId);
          return await decide(clone(rows), new AbortController().signal);
        } finally {
          readHeld = false;
          waitingLegacyWrites.splice(0).forEach(write => write());
        }
      },
      subscribe: (_owner: string, listener: (resource: ResourceSnapshot['resource']) => void) => {
        cacheListeners.add(listener);
        return () => { cacheListeners.delete(listener); };
      },
      list: async () => clone([...cache.values()]) };
    const read = jest.fn(async (_owner: string, resource: { id: string }) => clone(server.get(resource.id) ?? snapshot(resource.id)));
    const readSeriesRemovalProof = jest.fn<Promise<{ stored: ResourceSnapshot; destination?: ResourceSnapshot;
      member: ResourceSnapshot['resource']; catalogVersion: number } | null>,
      [string, ResourceSnapshot['resource'], ResourceSnapshot['resource'], ResourceSnapshot['resource']?]>(async () => null);
    const readSeriesCatalogProof = jest.fn<Promise<SeriesCatalogProof | null>,
      [string, readonly ResourceSnapshot['resource'][], readonly ResourceSnapshot['resource'][], ResourceSnapshot['resource']]>(async () => null);
    const transport = { read, send: t.send, readSeriesRemovalProof, readSeriesCatalogProof };
    const observer = new ResourceObserver({ transport, source: { listen: () => () => undefined } });
    const collections = new CollectionReader({ observer, snapshots,
      transport: { list: jest.fn(), changes: jest.fn() } as never,
      cursors: { read: async () => ({ version: 1, initialized: true, revision: 1 }), put: jest.fn() } });
    let id = 0;
    const runtime = new DataEngineRuntime({ transport, journal: { list: async () => [], put: async () => undefined, remove: async () => undefined } });
    const engine = new DataEngine({ runtime, observer, transport, snapshots, collections, checkpoints: createIndexedDbCheckpoints(),
      commits: t.commits, membershipScopes: t.scopes, operationId: () => `engine-${++id}`, onError, recoveryPresence });
    engine.setOnline(false); engine.setOwner('owner');
    return { ...t, engine, cache, snapshots, readCached, publishCache, writeFromLegacyTab, collections, runtime, server, read, readSeriesRemovalProof, readSeriesCatalogProof };
  }
  it.each(['assignment', 'creation'] as const)('reads only series requests when pinning the %s catalog', async mode => {
    const t = engineFixture();
    try {
      const session = new DataSession(snapshot('a'));
      session.edit({ ...snapshot('a').value!, title: 'Series title waiting for Save' });
      const pending = (await t.queue.save('series-editor', session.checkpoint()))!;
      const foreign = request('unrelated-study-request', 'study-editor');
      seedRequest(t.disk, { ...foreign, baseline: { ...foreign.baseline, resource: { collection: 'studyNotes', id: 'a' } } });
      const creation = mode === 'creation'
        ? await t.engine.beginMemberCreation('sermons', { title: 'New sermon', verse: '', date: 'now', thoughts: [] })
        : undefined;
      const entireQueue = jest.spyOn(t.commits, 'list');
      const collectionReads = jest.spyOn(t.commits, 'listForCollection');

      const scope = creation ?? await t.engine.beginMembership();
      if (creation) await t.engine.openCreationSeries(scope.getState().record.scopeId);

      expect(scope.getState().record.pins.find(pin => pin.baseline.resource.id === 'a')?.predecessor)
        .toMatchObject({ id: pending.id, value: { title: 'Series title waiting for Save' } });
      expect(t.send).not.toHaveBeenCalled();
      expect(collectionReads).toHaveBeenCalledWith('owner', 'series');
      expect(entireQueue).not.toHaveBeenCalled();
    } finally {
      t.engine.dispose();
    }
  });

  it('creates and restores local input even when the optional series catalog cannot be read', async () => {
    const t = engineFixture(); const read = jest.spyOn(t.collections, 'read').mockRejectedValue(new Error('catalog offline'));
    const scope = await t.engine.beginMemberCreation('sermons', { title: '', verse: '', date: 'now', thoughts: [] });
    expect(read).not.toHaveBeenCalled();
    await scope.updateCreation({ ...scope.getState().record.creation!.value, title: 'Local title', verse: 'Romans 1' });
    const original = scope.getState().record;
    await expect(t.engine.openCreationSeries(original.scopeId)).rejects.toThrow('catalog offline');
    t.engine.setOwner(null); t.engine.setOwner('owner');
    expect(await t.engine.listMembershipRecovery()).toEqual([original]);
    const recovered = await t.engine.recoverMembership(original.scopeId);
    expect(recovered.getState().record.creation?.resource).toEqual(original.creation?.resource);
    expect(await recovered.save()).toHaveLength(1); expect(read).toHaveBeenCalledTimes(1);
    expect(t.send).not.toHaveBeenCalled(); t.engine.dispose();
  });
  it('publishes a closed stage and gives only one recovery dialog exclusive ownership', async () => {
    const t = engineFixture(), notified = jest.fn();
    const stop = t.engine.subscribeMembership(notified);
    const scope = await t.engine.beginMembership(); await scope.update(move);
    const id = scope.getState().record.scopeId;
    expect(await t.engine.listMembershipRecovery({ closedOnly: true })).toEqual([]);
    await expect(t.engine.recoverMembership(id, { exclusive: true })).rejects.toThrow('already open');
    t.engine.releaseMembership(id);
    await expect(t.engine.recoverMembership(id, { exclusive: true })).rejects.toThrow('already open');
    for (let turn = 0; turn < 100; turn += 1) await Promise.resolve();
    expect(notified).toHaveBeenCalled();
    expect(await t.engine.listMembershipRecovery({ closedOnly: true })).toHaveLength(1);
    const first = t.engine.recoverMembership(id, { exclusive: true });
    await expect(t.engine.recoverMembership(id, { exclusive: true })).rejects.toThrow('already open');
    const recovered = await first; expect(recovered.getState().record.action).toEqual(move);
    expect(await t.engine.listMembershipRecovery({ closedOnly: true })).toEqual([]);
    expect(t.send).not.toHaveBeenCalled(); stop(); t.engine.dispose();
  });

  it('opens and recovers through the engine without exposing a feature-owned queue', async () => {
    const t = engineFixture(), scope = await t.engine.beginMembership();
    t.cache.set('a', { ...snapshot('a', true), value: { ...snapshot('a', true).value!, title: 'Remote title after opening' } });
    await scope.update(move);
    expect(t.send).not.toHaveBeenCalled();
    const recovery = await t.engine.listMembershipRecovery(); expect(recovery).toHaveLength(1);
    const ids = await scope.save(); expect(ids).toHaveLength(2);
    expect((await t.commits.list('owner')).every(request => request.baseline.value!.title !== 'Remote title after opening')).toBe(true);
    expect(await t.engine.recoverMembership(recovery[0].scopeId)).toBe(scope);
    t.engine.setOwner('other'); expect(() => scope.getState()).toThrow('owner changed');
    expect(await t.engine.listMembershipRecovery()).toEqual([]);
    await expect(t.engine.recoverMembership(recovery[0].scopeId)).rejects.toThrow('no longer exists');
    t.engine.dispose();
  });
  it.each(['remove', 'assign', 'reorder', 'legacy'] as const)(
    'one receipt protects a finished series edit from a late Save (%s)', async mode => {
      const t = engineFixture();
      try {
        const second = { ...member, id: 'group-two', refId: 'two', position: 2 };
        if (mode === 'reorder') t.cache.set('a', { ...snapshot('a'), value: { ...snapshot('a').value!, items: [member, second], seriesKind: 'group' } });
        const scope = mode === 'legacy' ? t.begin('old-membership') : await t.engine.beginMembership();
        if (mode === 'reorder') await scope.update({ kind: 'reorder', seriesId: 'a', itemIds: [second.id, member.id] }, second.id);
        else await scope.update(mode === 'remove' ? { kind: 'remove', refs: [ref] } : move);

        const time = mode === 'remove' ? null : { earliestMs: 1_800_000_300_000, latestMs: 1_800_000_360_004, provisionalOffsetMs: 0 };
        const { scopeId } = scope.getState().record;
        const delayed = MembershipScope.restore((await t.scopes.read('owner', scopeId))!, t.port);
        // The first tab froze the exact selection, but could not capture the request yet.
        t.save.mockRejectedValueOnce(new Error('interrupted before capture'));
        await expect(delayed.save(time)).rejects.toThrow('interrupted before capture');
        const frozen = (await t.scopes.read('owner', scopeId))!;
        const ids = await MembershipScope.restore(frozen, t.port).save();
        const requests = await t.commits.list('owner');
        expect(ids).toHaveLength(mode === 'assign' || mode === 'legacy' ? 2 : 1);
        expect(requests.map(row => row.id)).toEqual(ids);
        for (const row of requests) {
          expect(row.seriesMembership?.time).toEqual(time);
          await t.commits.compareAndSet(row, { ...row, state: 'acknowledged', result: {
            kind: 'acknowledged', operationId: row.id, snapshot: { ...row.baseline, value: row.value },
          } });
        }
        await t.scopes.compact('owner', scopeId);
        await t.commits.releaseProjection!('owner', ids);
        expect(await t.scopes.completion('owner', scopeId)).toBe('acknowledged');
        expect(await t.commits.list('owner')).toEqual([]);
        await expect(delayed.save()).resolves.toEqual(ids);
        expect(delayed.getState().record.seriesMembershipTime).toEqual(time);
        expect(await t.commits.list('owner')).toEqual([]);
        for (const row of requests) {
          // A legacy stage still has writers that know only the generation guard.
          expect(t.disk.rows.has(JSON.stringify(commitGenerationKey(row)))).toBe(mode === 'legacy');
          if (mode !== 'legacy') await expect(t.commits.create({ ...row, id: 'late-save', retentionScope: undefined }))
            .rejects.toMatchObject({ code: 'membership-stage-changed' });
        }
      } finally { t.engine.dispose(); }
    });

  it('refuses a partial move or changed words before capturing either series', async () => {
    const t = engineFixture();
    try {
      const scope = await t.engine.beginMembership();
      await scope.update(move);
      const restored = MembershipScope.restore(scope.getState().record, t.port);
      const capture = t.save.getMockImplementation()!;
      t.save.mockImplementationOnce(async captures => {
        const [from, to] = captures;
        const changed = { ...to, captured: { ...to.captured, draft: { ...to.captured.draft!, title: 'Not the frozen title' } } };
        await expect(capture([from])).rejects.toMatchObject({ code: 'membership-stage-changed' });
        await expect(capture([from, changed])).rejects.toMatchObject({ code: 'membership-stage-changed' });
        await expect(capture([to, from])).rejects.toMatchObject({ code: 'membership-stage-changed' });
        expect(await t.commits.list('owner')).toEqual([]);
        return capture(captures);
      });
      await expect(restored.save(null)).resolves.toHaveLength(2);
    } finally { t.engine.dispose(); }
  });

  it('keeps the action time and exact removal in a one-series queue row', async () => {
    const t = engineFixture(), scope = await t.engine.beginMembership();
    const time = { earliestMs: 1000, latestMs: 1004 };
    await scope.update({ kind: 'remove', refs: [ref] });
    const [id] = await scope.save(time);
    const [request] = await t.commits.list('owner');
    expect(request).toMatchObject({
      id, baseline: { resource: { id: 'a' } }, value: { items: [] },
      seriesMembership: { time, observedRevision: 1, added: [], removed: [ref] },
    });
    expect(request.atomic).toBeUndefined();
    expect(t.send).not.toHaveBeenCalled();
    t.engine.dispose();
  });

  it('keeps the observed removal when a Save has no calibrated clock', async () => {
    const t = engineFixture(), scope = await t.engine.beginMembership();
    await scope.update({ kind: 'remove', refs: [ref] });
    await scope.save(null);
    expect((await t.commits.list('owner'))[0].seriesMembership).toMatchObject({
      time: null, observedRevision: 1, added: [], removed: [ref],
    });
    expect(t.send).not.toHaveBeenCalled();
    t.engine.dispose();
  });

  it('includes the pending local Clear when a following Save assigns the member elsewhere without a clock', async () => {
    const t = engineFixture(), clear = await t.engine.beginMembership();
    await clear.update({ kind: 'remove', refs: [ref] });
    const [prior] = await clear.save(null);
    t.engine.releaseMembership(clear.getState().record.scopeId);
    const next = await t.engine.beginMembership();
    await next.update(move);
    const ids = await next.save(null);
    expect(ids).toHaveLength(2);
    expect((await t.commits.list('owner')).find(request => ids.includes(request.id) && request.baseline.resource.id === 'a'))
      .toMatchObject({ predecessor: prior, seriesMembership: { added: [], removed: [] } });
    expect(t.send).not.toHaveBeenCalled();
    t.engine.dispose();
  });

  it('caches the other series from a one-series acknowledgement before releasing the request', async () => {
    const t = engineFixture(), scope = await t.engine.beginMembership();
    await scope.update({ kind: 'remove', refs: [ref] });
    const [id] = await scope.save({ earliestMs: 1000, latestMs: 1004 });
    await t.engine.retry();
    const [request] = await t.commits.list('owner');
    const accepted = { ...snapshot('a'), value: request.value,
      metadata: { ...snapshot('a').metadata!, operationId: id, revision: 2 } };
    const discovered = { ...snapshot('b'), value: { ...snapshot('b').value!, title: 'Current title on the other device' },
      metadata: { ...snapshot('b').metadata!, operationId: id, revision: 2 } };
    await t.commits.compareAndSet(request, { ...request, state: 'acknowledged', command: null,
      result: { kind: 'acknowledged', operationId: id, snapshot: accepted,
        affected: [{ resource: discovered.resource, metadata: discovered.metadata }], relatedSnapshots: [discovered] } });
    await t.engine.retry();
    expect(t.cache.get('b')).toEqual(discovered);
    expect(t.send).not.toHaveBeenCalled();
    t.engine.dispose();
  });

  it('discards a proven failed action through its owner and preserves later participant text', async () => {
    const t = engineFixture(), scope = await t.engine.beginMembership(); await scope.update(move); await scope.save();
    const scopeId = scope.getState().record.scopeId;
    expect(await t.engine.membershipDelivery(scopeId)).toMatchObject({ phase: 'queued', canDiscard: false });
    await expect(t.engine.discardMembership(scopeId)).rejects.toThrow('Resolve pending');
    for (const request of await t.commits.list('owner')) await t.commits.compareAndSet(request, {
      ...request, state: 'refused', command: null, result: { kind: 'refused', operationId: request.id, code: 'target-deleted' },
    });
    const editor = await t.engine.openEditor(snapshot('a').resource, 'participant');
    expect(await t.engine.membershipDelivery(scopeId)).toMatchObject({ phase: 'refused', canDiscard: true, code: 'target-deleted' });
    await editor.edit({ ...editor.getState().checkpoint.draft, title: 'Later title' });
    const compact = jest.spyOn(t.scopes, 'compact').mockRejectedValueOnce(new Error('compaction failed'));
    await expect(t.engine.discardMembership(scopeId)).rejects.toThrow('compaction failed');
    compact.mockRestore();
    await t.engine.discardMembership(scopeId);
    expect(editor.getState()).toMatchObject({ result: null, actionResolutionRequired: false, checkpoint: { pending: {}, draft: { items: [member], title: 'Later title' } } });
    expect(await t.engine.listMembershipRecovery()).toEqual([]);
    expect(await t.engine.membershipDelivery(scopeId)).toMatchObject({ phase: 'cancelled', canDiscard: false });
    t.engine.setOwner('other'); await expect(t.engine.discardMembership(scopeId)).rejects.toThrow('pending Save');
    t.engine.dispose();
  });

  it.each(['conflict', 'refused'] as const)('offers a closed member removal whose earlier series title returned %s', async state => {
    const t = engineFixture();
    try {
      const opening = snapshot('a', true);
      const editor = await t.engine.openEditor(opening.resource, 'series-title-editor');
      await editor.edit({ ...opening.value!, title: 'Edited title while offline' });
      await editor.save();
      const removal = await t.engine.beginMembership();
      await removal.update({ kind: 'remove', refs: [ref] });
      const [id] = await removal.save(null);
      const { scopeId } = removal.getState().record;
      t.engine.releaseMembership(scopeId);
      await t.engine.retry();
      await settleEngine();

      const requests = await t.commits.list('owner');
      const queued = requests.find(row => row.id === id)!;
      const prior = requests.find(row => row.id === queued.predecessor)!;
      expect(prior.value?.title).toBe('Edited title while offline');
      expect(queued).toMatchObject({ state: 'queued', initialized: false });
      expect(await t.engine.listMembershipRecoveryChoices()).toEqual([]);
      expect(await t.engine.membershipDelivery(scopeId)).toMatchObject({ phase: 'queued', canDiscard: false });

      const stored = { ...opening, metadata: { ...opening.metadata!, revision: 2 }, value: { ...opening.value!, title: 'Title saved elsewhere' } };
      t.server.set('a', stored);
      await t.commits.compareAndSet(prior, { ...prior, state, result: state === 'refused'
        ? { kind: 'refused', operationId: prior.id, code: 'decision-changed' }
        : { kind: 'conflict', operationId: prior.id, snapshot: stored, conflicts: [{ path: ['title'],
          base: { exists: true, value: 'a' }, mine: { exists: true, value: 'Edited title while offline' },
          theirs: { exists: true, value: 'Title saved elsewhere' } }] } });
      const recovery: ReturnType<typeof t.engine.listMembershipRecoveryChoices>[] = [];
      const stop = t.engine.subscribeMembership(() => { recovery.push(t.engine.listMembershipRecoveryChoices()); });
      t.engine.setOnline(true);
      await t.engine.retry();
      await settleEngine();

      expect((await Promise.all(recovery)).at(-1)).toMatchObject([{ scopeId, requestIds: [id] }]);
      expect(await t.engine.listMembershipRecoveryChoices()).toMatchObject([{ scopeId, requestIds: [id] }]);
      expect(await t.engine.membershipDelivery(scopeId)).toMatchObject({ phase: 'refused', canDiscard: true, code: 'atomic-predecessor-conflict' });
      expect(t.send).not.toHaveBeenCalled();
      recovery.length = 0;
      await t.engine.discardMembership(scopeId);
      await settleEngine();
      stop();
      expect((await Promise.all(recovery)).at(-1)).toEqual([]);
      expect(await t.engine.listMembershipRecoveryChoices()).toEqual([]);
      expect((await t.commits.list('owner')).find(row => row.id === prior.id)?.state).toBe(state);
    } finally { t.engine.dispose(); }
  });

  it('offers both closed membership actions after the first action is refused', async () => {
    const t = engineFixture();
    try {
      const clear = await t.engine.beginMembership();
      await clear.update({ kind: 'remove', refs: [ref] });
      const [earlier] = await clear.save(null);
      const earlierScope = clear.getState().record.scopeId;
      t.engine.releaseMembership(earlierScope);
      const assign = await t.engine.beginMembership();
      const action = { kind: 'assign' as const, targetId: 'a', refs: [ref] };
      await assign.update(action);
      const [later] = await assign.save(null);
      const laterScope = assign.getState().record.scopeId;
      t.engine.releaseMembership(laterScope);
      await t.engine.retry(); await settleEngine();

      const requests = await t.commits.list('owner');
      const prior = requests.find(row => row.id === earlier)!;
      expect(requests.find(row => row.id === later)).toMatchObject({ predecessor: earlier, initialized: false });
      expect(await t.engine.listMembershipRecoveryChoices()).toEqual([]);
      await t.commits.compareAndSet(prior, { ...prior, state: 'refused',
        result: { kind: 'refused', operationId: prior.id, code: 'decision-changed' } });
      t.engine.setOnline(true);
      await t.engine.retry(); await settleEngine();

      const choices = await t.engine.listMembershipRecoveryChoices();
      expect(choices.map(record => record.scopeId).sort()).toEqual([earlierScope, laterScope].sort());
      const reopened = await t.engine.recoverMembership(laterScope, { exclusive: true });
      expect(reopened.getState().record.action).toEqual(action);
      await t.engine.discardMembership(laterScope);
      expect(await t.engine.listMembershipRecoveryChoices()).toMatchObject([{ scopeId: earlierScope, requestIds: [earlier] }]);
      expect(t.send).not.toHaveBeenCalled();
    } finally { t.engine.dispose(); }
  });

  // BUG-20261202-settled-series-action-still-offered: the owner's iPad kept «Изменения в сериях не
  // сохранились» for an add the server had refused, after he made the same add on his computer.
  describe('a refused series action the server already holds', () => {
    // The owner's case: a sermon in no series, added to one.
    const loose = { type: 'sermon' as const, refId: 'loose' };
    const looseRow = { id: 'sermon-loose', ...loose, position: 1 };
    const add = { kind: 'assign' as const, targetId: 'b', refs: [loose] };
    const copy = (id: string, items: unknown[], revision = 2, deleted = false) => ({ ...snapshot(id), value: deleted ? null : { ...snapshot(id).value!, items },
      metadata: { ...snapshot(id).metadata!, revision, deleted } }) as ResourceSnapshot;
    const settle = async () => { for (let turn = 0; turn < 100; turn += 1) await Promise.resolve(); };
    async function refuse(t: ReturnType<typeof engineFixture>, scopeId: string, only?: string[]) {
      for (const request of await t.commits.list('owner')) if (!only || only.includes(request.id)) await t.commits.compareAndSet(request, {
        ...request, state: 'refused', command: null, result: { kind: 'refused', operationId: request.id, code: 'referenced-document-deleted' },
      });
      t.engine.releaseMembership(scopeId); await settle();
    }
    async function refused(t: ReturnType<typeof engineFixture>, action: Parameters<MembershipScope['update']>[0] = add) {
      const scope = await t.engine.beginMembership(); await scope.update(action); await scope.save();
      const scopeId = scope.getState().record.scopeId;
      await refuse(t, scopeId);
      return scopeId;
    }
    const online = (t: ReturnType<typeof engineFixture>) => { t.engine.setOnline(true); };

    it.each([false, true])('only offers closed series membership after a real refusal; moves from another series = %s', async transfer => {
      const t = engineFixture();
      try {
        const scope = await t.engine.beginMembership();
        await scope.update(transfer ? move : add);
        await scope.save();
        const { scopeId, requestIds } = scope.getState().record;
        t.engine.releaseMembership(scopeId);
        await settle();

        expect(requestIds).toHaveLength(transfer ? 2 : 1);
        expect(await t.engine.listMembershipRecovery()).toMatchObject([{ scopeId, phase: 'submitted', requestIds }]);
        expect(await t.engine.listMembershipRecoveryChoices()).toEqual([]);
        expect(await t.engine.membershipDelivery(scopeId)).toMatchObject({ phase: 'queued' });

        await refuse(t, scopeId, [requestIds[0]]);
        expect(await t.engine.listMembershipRecoveryChoices()).toMatchObject([{ scopeId, requestIds }]);
        expect(await t.engine.membershipDelivery(scopeId)).toMatchObject({ phase: 'refused' });
        expect(t.send).not.toHaveBeenCalled();
      } finally { t.engine.dispose(); }
    });

    it('keeps other recovery choices readable when a saved move has an incomplete atomic scope', async () => {
      const t = engineFixture();
      try {
        const moving = await t.engine.beginMembership();
        await moving.update(move);
        await moving.save();
        const saved = moving.getState().record;
        expect(saved.requestIds).toHaveLength(2);
        t.engine.releaseMembership(saved.scopeId);
        await settle();
        const other = await t.engine.beginMembership();
        await other.update(add);
        await other.save();
        const { scopeId: otherScope, requestIds } = other.getState().record;
        await refuse(t, otherScope, requestIds);
        const actualList = t.scopes.list.bind(t.scopes);
        jest.spyOn(t.scopes, 'list').mockImplementation(async owner => (await actualList(owner)).map(record =>
          record.scopeId === saved.scopeId ? { ...record, requestIds: saved.requestIds.slice(0, 1) } : record));

        expect((await t.engine.listMembershipRecoveryChoices()).map(record => record.scopeId))
          .toEqual(expect.arrayContaining([saved.scopeId, otherScope]));
      } finally { t.engine.dispose(); }
    });

    it('says so from a fresh server read, never settles by itself, and keeps the server version on the press', async () => {
      const t = engineFixture(), scopeId = await refused(t);
      t.server.set('b', copy('b', [looseRow]));
      online(t);
      expect(await t.engine.membershipServerHolds(scopeId)).toBe(true);
      expect(t.read).toHaveBeenCalledWith('owner', { collection: 'series', id: 'b' }, { fresh: true });
      expect(await t.engine.listMembershipRecoveryChoices()).toHaveLength(1);
      expect(await t.engine.membershipDelivery(scopeId)).toMatchObject({ phase: 'refused' });
      expect(await t.engine.keepServerMembership(scopeId)).toBe(true);
      expect(await t.engine.membershipDelivery(scopeId)).toMatchObject({ phase: 'cancelled' });
      expect(await t.engine.listMembershipRecoveryChoices()).toEqual([]);
      expect(t.cache.get('b')?.value?.items).toEqual([looseRow]);
      expect(t.send).not.toHaveBeenCalled(); t.engine.dispose();
    });

    it.each(['addition', 'transfer'] as const)('shows the confirmed series composition before accepting a saved %s', async kind => {
      const t = engineFixture();
      const changes: ResourceSnapshot[][] = [];
      const stop = t.engine.watchCollection('series', state => changes.push(state.snapshots));
      try {
        const transfer = kind === 'transfer';
        const scopeId = await refused(t, transfer ? move : add);
        const target = copy('b', transfer ? [member] : [looseRow]);
        const source = copy('a', []);
        t.server.set('b', target);
        if (transfer) {
          t.server.set('a', source);
          t.readSeriesRemovalProof.mockResolvedValue({ stored: source, destination: target,
            member: { collection: 'groups', id: ref.refId }, catalogVersion: 2 });
        }
        online(t);
        await settle();
        const opening = changes.at(-1)!;
        expect(opening.find(row => row.resource.id === 'b')?.value?.items).toEqual([]);
        const beforeProof = changes.length;

        expect(await t.engine.membershipServerHolds(scopeId)).toBe(true);
        expect(changes.at(-1)?.find(row => row.resource.id === 'b')?.value?.items).toEqual(transfer ? [member] : [looseRow]);
        if (transfer) {
          expect(changes.at(-1)?.find(row => row.resource.id === 'a')?.value?.items).toEqual([]);
          const placements = changes.slice(beforeProof).map(rows => rows
            .filter(row => Array.isArray(row.value?.items) && row.value.items.length)
            .map(row => row.resource.id));
          expect(placements).toContainEqual(['b']);
          expect(placements).not.toContainEqual([]);
          expect(placements).not.toContainEqual(['a', 'b']);
        }
        expect(await t.engine.membershipDelivery(scopeId)).toMatchObject({ phase: 'refused' });
        expect(t.send).not.toHaveBeenCalled();
      } finally { stop(); t.engine.dispose(); }
    });

    it.each(['a newer catalog', 'a changed destination on disk', 'the member visible in another series'] as const)(
      'does not show a saved transfer when %s arrives during the final read', async change => {
        const t = engineFixture(), scopeId = await refused(t, move);
        const changes: ResourceSnapshot[][] = [];
        const stop = t.engine.watchCollection('series', state => changes.push(state.snapshots));
        try {
          const source = copy('a', []), destination = copy('b', [member]);
          t.server.set('a', source); t.server.set('b', destination);
          t.readSeriesRemovalProof.mockResolvedValue({ stored: source, destination,
            member: { collection: 'groups', id: ref.refId }, catalogVersion: 2 });
          online(t);
          await settle();
          const peek = t.collections.peekCached.bind(t.collections);
          jest.spyOn(t.collections, 'peekCached').mockImplementationOnce(async collection => {
            if (change === 'a changed destination on disk') await t.writeFromLegacyTab(copy('b', [], 3));
            const current = await peek(collection);
            if (change === 'a newer catalog') jest.spyOn(t.collections, 'observedVersion').mockReturnValue(3);
            if (change === 'the member visible in another series') t.collections.publishConfirmedRows([copy('c', [member], 3)]);
            return current;
          });

          expect(await t.engine.membershipServerHolds(scopeId)).toBe(false);
          expect(changes.at(-1)?.find(row => row.resource.id === 'b')?.value?.items).toEqual([]);
          expect(await t.engine.membershipDelivery(scopeId)).toMatchObject({ phase: 'refused' });
          expect(t.send).not.toHaveBeenCalled();
        } finally { stop(); t.engine.dispose(); }
      });

    it('keeps an already saved addition after an independent title Save without ignoring a contrary catalog', async () => {
      const t = engineFixture();
      try {
        const other = t.cache.get('a')!;
        const editor = await t.engine.openEditor(other.resource, 'other-series-title');
        const title = 'Independent offline title';
        await editor.edit({ ...other.value!, title });
        await editor.save();
        await editor.close({ flush: false });
        const [earlier] = await t.commits.list('owner');
        const addition = await t.engine.beginMembership();
        await addition.update(add);
        await addition.save();
        const opening = addition.getState().record;
        const { scopeId, pins, requestIds } = opening;
        expect(pins.find(pin => pin.baseline.resource.id === 'a')?.predecessor?.id).toBe(earlier.id);
        expect(requestIds).toHaveLength(1);
        await settle();
        await refuse(t, scopeId, requestIds);

        const destination = copy('b', [looseRow]);
        const members = [{ collection: 'sermons', id: loose.refId }];
        t.server.set('b', destination);
        expect(t.engine.membershipServerCheckKey(opening)).toBeUndefined();
        expect(t.readSeriesCatalogProof).not.toHaveBeenCalled();

        const otherStored = { ...other, value: { ...other.value!, title }, metadata: { ...other.metadata!, revision: 2 } };
        const waiting = (await t.commits.list('owner')).find(row => row.id === earlier.id)!;
        await t.commits.compareAndSet(waiting, {
          ...waiting, state: 'acknowledged', result: { kind: 'acknowledged', operationId: earlier.id, snapshot: otherStored },
        });
        t.publishCache(otherStored);
        await settle();
        online(t);
        t.readSeriesCatalogProof.mockResolvedValueOnce(null);
        expect(await t.engine.membershipServerHolds(scopeId)).toBe(false);

        const exact = { sources: [], destination, members, catalogVersion: 2 };
        t.readSeriesCatalogProof.mockResolvedValueOnce(exact).mockResolvedValueOnce(null).mockResolvedValueOnce(exact);
        expect(await t.engine.membershipServerHolds(scopeId)).toBe(true);
        expect(t.readSeriesCatalogProof).toHaveBeenCalledTimes(2);
        expect(t.readSeriesCatalogProof).toHaveBeenLastCalledWith('owner', [], members, destination.resource);
        expect(await t.engine.keepServerMembership(scopeId)).toBe(false);
        expect(await t.engine.membershipDelivery(scopeId)).toMatchObject({ phase: 'refused' });
        expect(await t.engine.keepServerMembership(scopeId)).toBe(true);
        expect(await t.engine.membershipDelivery(scopeId)).toMatchObject({ phase: 'cancelled' });
        expect(t.cache.get('a')).toEqual(otherStored);
        expect(t.cache.get('b')).toEqual(destination);
        expect(t.send).not.toHaveBeenCalled();
      } finally { t.engine.dispose(); }
    });

    it('can keep a refused removal only after a coherent proof for the whole catalog', async () => {
      const t = engineFixture();
      try {
        const scopeId = await refused(t, { kind: 'remove', refs: [ref] });
        const stored = copy('a', [], 2);
        const removed = { collection: 'groups', id: ref.refId };
        t.server.set('a', stored);
        online(t);

        expect(await t.engine.membershipServerHolds(scopeId)).toBe(false);
        expect(await t.engine.membershipDelivery(scopeId)).toMatchObject({ phase: 'refused' });

        t.readSeriesRemovalProof.mockResolvedValue({ stored, member: removed, catalogVersion: 2 });
        expect(await t.engine.membershipServerHolds(scopeId)).toBe(true);
        expect(t.readSeriesRemovalProof).toHaveBeenLastCalledWith('owner', stored.resource, removed);
        expect(await t.engine.membershipDelivery(scopeId)).toMatchObject({ phase: 'refused' });
        expect(await t.engine.keepServerMembership(scopeId)).toBe(true);
        expect(await t.engine.listMembershipRecoveryChoices()).toEqual([]);
        expect(t.cache.get('a')?.value?.items).toEqual([]);
        expect(t.send).not.toHaveBeenCalled();
      } finally { t.engine.dispose(); }
    });

    it('can keep a refused removal after an earlier title Save in an unrelated series settles', async () => {
      const t = engineFixture();
      try {
        const other = snapshot('b');
        const editor = await t.engine.openEditor(other.resource, 'other-series-title');
        const title = 'Independent offline title';
        await editor.edit({ ...other.value!, title });
        await editor.save();
        await editor.close({ flush: false });
        const [earlier] = await t.commits.list('owner');
        expect(earlier.value?.title).toBe(title);
        const removal = await t.engine.beginMembership();
        await removal.update({ kind: 'remove', refs: [ref] });
        await removal.save();
        const { scopeId, requestIds, pins: opening } = removal.getState().record;
        expect(opening.find(pin => pin.baseline.resource.id === 'b')?.predecessor?.id).toBe(earlier.id);
        expect(requestIds).toHaveLength(1);
        await refuse(t, scopeId, requestIds);

        const otherStored = { ...copy('b', [], 2), value: { ...other.value!, title } };
        const pendingTitle = (await t.commits.list('owner')).find(row => row.id === earlier.id)!;
        await t.commits.compareAndSet(pendingTitle, {
          ...pendingTitle, state: 'acknowledged', result: { kind: 'acknowledged', operationId: earlier.id, snapshot: otherStored },
        });
        t.publishCache(otherStored);
        const stored = copy('a', [], 2);
        const removed = { collection: 'groups', id: ref.refId };
        t.readSeriesRemovalProof.mockResolvedValue({ stored, member: removed, catalogVersion: 2 });
        t.server.set('a', stored);
        online(t);

        expect(await t.engine.membershipServerHolds(scopeId)).toBe(true);
        expect(t.readSeriesRemovalProof).toHaveBeenLastCalledWith('owner', stored.resource, removed);
        await settle();
        const fence = jest.spyOn(t.snapshots, 'withSeriesChoiceFence');
        const retire = jest.spyOn(t.commits, 'compareAndSetWithCheckpoint');
        const kept = await t.engine.keepServerMembership(scopeId);
        expect({ kept, fence: fence.mock.calls.length, retire: retire.mock.calls.length }).toEqual({ kept: true, fence: 1, retire: 1 });
        expect(t.cache.get('b')?.value?.title).toBe(title);
        expect(t.cache.get('a')?.value?.items).toEqual([]);
        expect(t.send).not.toHaveBeenCalled();
      } finally { t.engine.dispose(); }
    });

    it.each(['a newer catalog', 'a member in another device copy', 'another series in an accepted reply',
      'an accepted effect without its copy', 'a series title whose reply may still be in the journal',
      'another sermon deletion whose reply may contain a series'] as const)(
      'keeps the refused removal when it sees %s while making the choice', async newer => {
        const t = engineFixture();
        try {
          const scopeId = await refused(t, { kind: 'remove', refs: [ref] });
          const stored = copy('a', [], 2);
          const removed = { collection: 'groups', id: ref.refId };
          const changed = copy('b', [member], 3);
          t.readSeriesRemovalProof.mockResolvedValue({ stored, member: removed, catalogVersion: 2 });
          t.server.set('a', stored);
          online(t);
          expect(await t.engine.membershipServerHolds(scopeId)).toBe(true);
          const compare = t.commits.compareAndSetWithCheckpoint!.bind(t.commits);
          jest.spyOn(t.commits, 'compareAndSetWithCheckpoint').mockImplementationOnce(async (...args) => {
            if (newer === 'a newer catalog') jest.spyOn(t.collections, 'observedVersion').mockReturnValue(3);
            else if (newer === 'a member in another device copy') t.publishCache(changed);
            else {
              const deletion = newer === 'another sermon deletion whose reply may contain a series';
              const before = deletion ? { ...snapshot('other-sermon'), resource: { collection: 'sermons', id: 'other-sermon' },
                value: { userId: 'owner', title: 'Another sermon' } } : snapshot('b');
              const after = deletion ? null : { ...before.value!, title: 'New series title' };
              const otherTab = createIndexedDbCommitStore();
              const prior = await otherTab.create({ ...request('newer-unrelated-save', 'other-editor'),
                baseline: before, working: before, value: after, intended: after });
              if (deletion || newer === 'a series title whose reply may still be in the journal') {
                await otherTab.compareAndSet(prior, { ...prior, state: 'prepared' });
              } else {
                await otherTab.compareAndSet(prior, { ...prior, state: 'acknowledged', result: {
                  kind: 'acknowledged', operationId: prior.id,
                  snapshot: newer === 'another series in an accepted reply' ? changed : copy('a', [], 3),
                  ...(newer === 'an accepted effect without its copy' && { affected: [{ resource: changed.resource, metadata: changed.metadata! }] }),
                } });
              }
            }
            return compare(...args);
          });
          expect(await t.engine.keepServerMembership(scopeId)).toBe(false);
          expect(await t.engine.membershipDelivery(scopeId)).toMatchObject({ phase: 'refused' });
          expect(t.send).not.toHaveBeenCalled();
        } finally { t.engine.dispose(); }
      });

    it.each([{ format: 'traced', traced: true }, { format: 'legacy', traced: false }])(
      'one exact order can retire a $format reorder and a reused item ID cannot', async ({ traced }) => {
        const t = engineFixture();
        try {
          const second = { id: 'sermon-other', type: 'sermon', refId: 'other', position: 2 };
          const starting = copy('a', [member, second], 1);
          t.cache.set('a', starting);
          t.server.set('a', starting);
          const scope = await t.engine.beginMembership();
          await scope.update({ kind: 'reorder', seriesId: 'a', itemIds: [second.id, member.id] }, traced ? second.id : undefined);
          await scope.save();
          const submitted = scope.getState().record;
          expect(Boolean(submitted.action?.kind === 'reorder' && submitted.action.reorder)).toBe(traced);
          const id = submitted.scopeId;
          await refuse(t, id);
          online(t);

          const ordered = [{ ...second, position: 1 }, { ...member, position: 2 }];
          t.server.set('a', copy('a', [{ ...ordered[0], refId: 'different-sermon' }, ordered[1]], 2));
          expect(await t.engine.membershipServerHolds(id)).toBe(false);
          t.server.set('a', copy('a', ordered, 3));
          expect(await t.engine.membershipServerHolds(id)).toBe(true);
          expect(t.read).toHaveBeenLastCalledWith('owner', starting.resource, { fresh: true });
          expect(t.readSeriesRemovalProof).not.toHaveBeenCalled();
          expect(await t.engine.membershipDelivery(id)).toMatchObject({ phase: 'refused' });

          const compare = t.commits.compareAndSetWithCheckpoint!.bind(t.commits);
          jest.spyOn(t.commits, 'compareAndSetWithCheckpoint').mockImplementationOnce(async (...args) => {
            t.publishCache(copy('a', [member, second], 4));
            return compare(...args);
          });
          expect(await t.engine.keepServerMembership(id)).toBe(false);
          expect(await t.engine.membershipDelivery(id)).toMatchObject({ phase: 'refused' });

          t.server.set('a', copy('a', ordered, 5));
          expect(await t.engine.keepServerMembership(id)).toBe(true);
          expect(await t.engine.listMembershipRecoveryChoices()).toEqual([]);
          expect(t.cache.get('a')?.value?.items).toEqual(ordered);
          expect(t.send).not.toHaveBeenCalled();
        } finally { t.engine.dispose(); }
      },
    );

    it('preserves a legacy reorder that captured another change along with the same saved order', async () => {
      const t = engineFixture();
      try {
        const second = { ...looseRow, position: 2 };
        t.cache.set('a', copy('a', [member, second], 1));
        const scopeId = await refused(t, { kind: 'reorder', seriesId: 'a', itemIds: [second.id, member.id] });
        const [receipt] = await t.commits.list('owner');
        seedRequest(t.disk, { ...receipt, value: { ...receipt.value, title: 'A title the server has not saved' } });
        t.server.set('a', copy('a', [{ ...second, position: 1 }, { ...member, position: 2 }]));
        online(t);
        t.read.mockClear();

        expect(await t.engine.membershipServerHolds(scopeId)).toBe(false);
        expect(await t.engine.keepServerMembership(scopeId)).toBe(false);
        expect(t.read).not.toHaveBeenCalled();
        expect(await t.engine.membershipDelivery(scopeId)).toMatchObject({ phase: 'refused' });
        expect((await t.commits.list('owner'))[0].value?.title).toBe('A title the server has not saved');
      } finally { t.engine.dispose(); }
    });

    it('can keep both sides of a refused move only from a coherent server proof', async () => {
      const t = engineFixture();
      try {
        const scopeId = await refused(t, move);
        const source = copy('a', [], 2), destination = copy('b', [member], 2);
        const chosen = { collection: 'groups', id: ref.refId };
        t.server.set('a', source);
        t.server.set('b', destination);
        online(t);
        expect(await t.engine.membershipServerHolds(scopeId)).toBe(false);
        expect((await t.commits.list('owner')).map(row => row.state)).toEqual(['refused', 'refused']);

        t.readSeriesRemovalProof.mockResolvedValue({ stored: source, destination, member: chosen, catalogVersion: 2 });
        expect(await t.engine.membershipServerHolds(scopeId)).toBe(true);
        expect(t.readSeriesRemovalProof).toHaveBeenLastCalledWith('owner', source.resource, chosen, destination.resource);
        expect((await t.commits.list('owner')).map(row => row.state)).toEqual(['refused', 'refused']);

        expect(await t.engine.keepServerMembership(scopeId)).toBe(true);
        expect(await t.engine.listMembershipRecoveryChoices()).toEqual([]);
        expect(t.cache.get('a')?.value?.items).toEqual([]);
        expect(t.cache.get('b')?.value?.items).toEqual([member]);
        expect(t.send).not.toHaveBeenCalled();
      } finally { t.engine.dispose(); }
    });

    it.each([
      { opening: 'both in the source series', assigned: true, complete: true },
      { opening: 'both in the source series', assigned: true, complete: false },
      { opening: 'one in the source series and one unassigned', assigned: false, complete: true },
      { opening: 'one in the source series and one unassigned', assigned: false, complete: false },
    ])('can keep a refused batch from $opening; whole catalog proof = $complete', async ({ assigned, complete }) => {
      const t = engineFixture();
      try {
        const second = { ...looseRow, position: 2 };
        if (assigned) t.cache.set('a', copy('a', [member, second], 1));
        const scopeId = await refused(t, { ...move, refs: [ref, loose] });
        const source = copy('a', [], 2), destination = copy('b', [member, second], 2);
        const chosen = [{ collection: 'groups', id: ref.refId }, { collection: 'sermons', id: loose.refId }];
        t.server.set('a', source);
        t.server.set('b', destination);
        t.readSeriesCatalogProof.mockResolvedValue({ sources: [source], destination, members: complete ? chosen : chosen.slice(0, 1), catalogVersion: 2 });
        online(t);

        expect(await t.engine.membershipServerHolds(scopeId)).toBe(complete);
        expect(t.readSeriesCatalogProof).toHaveBeenCalledWith('owner', [source.resource], chosen, destination.resource);
        expect(t.readSeriesCatalogProof).toHaveBeenCalledTimes(1);
        expect(t.readSeriesRemovalProof).not.toHaveBeenCalled();
        expect((await t.commits.list('owner')).map(row => row.state)).toEqual(['refused', 'refused']);
        expect(await t.engine.keepServerMembership(scopeId)).toBe(complete);
        if (complete) {
          expect(await t.engine.listMembershipRecoveryChoices()).toEqual([]);
          expect(t.cache.get('a')?.value?.items).toEqual([]);
          expect(t.cache.get('b')?.value?.items).toEqual([member, second]);
        } else expect(await t.engine.membershipDelivery(scopeId)).toMatchObject({ phase: 'refused' });
        expect(t.send).not.toHaveBeenCalled();
      } finally { t.engine.dispose(); }
    });

    it.each(['both saved', 'one source missing', 'one source changes before the choice', 'a later source answer reaches the queue'] as const)(
      'keeps a refused move from two source series only with both confirmed copies: %s', async scenario => {
        const t = engineFixture();
        try {
          t.cache.set('c', copy('c', [looseRow], 1));
          const scopeId = await refused(t, { ...move, refs: [ref, loose] });
          const moved = { ...looseRow, position: 2 };
          const first = copy('a', [], 2), second = copy('c', [], 2), destination = copy('b', [member, moved], 2);
          const members = [{ collection: 'groups', id: ref.refId }, { collection: 'sermons', id: loose.refId }];
          const complete = scenario !== 'one source missing';
          const proof = { sources: complete ? [first, second] : [first], destination, members, catalogVersion: 2 };
          t.readSeriesCatalogProof.mockResolvedValue(proof);
          online(t);
          await settle();
          const readQueue = jest.spyOn(t.commits, 'listForCollection');

          expect(await t.engine.membershipServerHolds(scopeId)).toBe(complete);
          expect(readQueue.mock.calls).toEqual(complete ? [['owner', 'series']] : []);
          expect(t.readSeriesCatalogProof).toHaveBeenCalledTimes(1);
          expect(t.readSeriesCatalogProof).toHaveBeenCalledWith('owner', [first.resource, second.resource], members, destination.resource);
          expect(t.readSeriesRemovalProof).not.toHaveBeenCalled();
          expect((await t.commits.list('owner')).map(row => row.state)).toEqual(['refused', 'refused', 'refused']);
          if (scenario === 'one source changes before the choice') {
            const fence = t.snapshots.withSeriesChoiceFence;
            const changeSource: typeof fence = (owner, seriesId, decide) => {
              t.publishCache(copy('c', [looseRow], 3));
              return fence(owner, seriesId, decide);
            };
            jest.spyOn(t.snapshots, 'withSeriesChoiceFence').mockImplementationOnce(changeSource);
          }
          if (scenario === 'a later source answer reaches the queue') {
            const native = t.commits.compareAndSetWithCheckpoint!.bind(t.commits);
            jest.spyOn(t.commits, 'compareAndSetWithCheckpoint').mockImplementationOnce(async (...args) => {
              const fresh = copy('c', [looseRow], 3), queued = request('later-ack', 'other-editor');
              seedRequest(t.disk, { ...queued, baseline: second, value: fresh.value, state: 'acknowledged',
                result: { kind: 'acknowledged', operationId: queued.id, snapshot: fresh } });
              return native(...args);
            });
          }
          const keep = scenario === 'both saved';
          expect(await t.engine.keepServerMembership(scopeId)).toBe(keep);
          if (keep) {
            expect(await t.engine.listMembershipRecoveryChoices()).toEqual([]);
            expect(t.cache.get('a')?.value?.items).toEqual([]);
            expect(t.cache.get('c')?.value?.items).toEqual([]);
            expect(t.cache.get('b')?.value?.items).toEqual([member, moved]);
          } else {
            expect(await t.engine.membershipDelivery(scopeId)).toMatchObject({ phase: 'refused' });
            const current = (await t.commits.list('owner')).filter(row => row.retentionScope === scopeId);
            expect(current.map(row => row.state)).toEqual(['refused', 'refused', 'refused']);
          }
          expect(t.send).not.toHaveBeenCalled();
        } finally { t.engine.dispose(); }
      });

    it.each(['the destination receipt', 'the destination series'] as const)(
      'keeps both move refusals when %s changes before native cancellation', async changed => {
        const t = engineFixture();
        try {
          const scopeId = await refused(t, move);
          const source = copy('a', [], 2), destination = copy('b', [member], 2);
          t.readSeriesRemovalProof.mockResolvedValue({
            stored: source, destination, member: { collection: 'groups', id: ref.refId }, catalogVersion: 2,
          });
          online(t);
          expect(await t.engine.membershipServerHolds(scopeId)).toBe(true);

          const native = t.commits.compareAndSetWithCheckpoint!.bind(t.commits);
          const entering = jest.spyOn(t.commits, 'compareAndSetWithCheckpoint').mockImplementationOnce(async (...args) => {
            if (changed === 'the destination series') t.publishCache(copy('b', [], 3));
            else {
              const receipt = (await t.commits.list('owner')).find(row => row.baseline.resource.id === 'b')!;
              await t.commits.compareAndSet(receipt, receipt);
            }
            return native(...args);
          });
          expect(await t.engine.keepServerMembership(scopeId)).toBe(false);
          expect(entering).toHaveBeenCalledTimes(1);
          expect((await t.commits.list('owner')).map(row => row.state)).toEqual(['refused', 'refused']);
          expect(await t.engine.membershipDelivery(scopeId)).toMatchObject({ phase: 'refused', canDiscard: true });
          expect(t.send).not.toHaveBeenCalled();
        } finally { t.engine.dispose(); }
      },
    );

    it('answers no when only the cached copy shows it, and the press changes nothing', async () => {
      const t = engineFixture(), scopeId = await refused(t);
      t.cache.set('b', copy('b', [looseRow]));
      t.server.set('b', copy('b', [], 3));
      online(t);
      expect(await t.engine.membershipServerHolds(scopeId)).toBe(false);
      expect(await t.engine.keepServerMembership(scopeId)).toBe(false);
      expect(await t.engine.membershipDelivery(scopeId)).toMatchObject({ phase: 'refused', canDiscard: true });
      t.engine.dispose();
    });
    // Codex round 4: the answer was read at revision 2, but the device already holds revision 3 without the sermon.
    it('answers no when a newer copy the device already holds disagrees with the answer', async () => {
      const t = engineFixture(), scopeId = await refused(t);
      t.cache.set('b', copy('b', [], 3));
      t.server.set('b', copy('b', [looseRow], 2));
      online(t);
      expect(await t.engine.membershipServerHolds(scopeId)).toBe(false);
      expect(await t.engine.keepServerMembership(scopeId)).toBe(false);
      expect(await t.engine.membershipDelivery(scopeId)).toMatchObject({ phase: 'refused' });
      t.engine.dispose();
    });
    // Codex round 5: another tab's accepted write lies in the shared queue, newer than the answer, without the sermon.
    it('answers no when the shared queue holds a newer accepted copy that disagrees', async () => {
      const t = engineFixture(), scopeId = await refused(t);
      t.server.set('b', copy('b', [looseRow], 4));
      const baseline = snapshot('b');
      const otherTab = createIndexedDbCommitStore();
      const created = await otherTab.create({ id: 'other-tab', owner: 'owner', editorId: 'other-editor', editGeneration: 1, revision: 0,
        baseline, value: baseline.value, working: baseline, intended: baseline.value, predecessor: null, initialized: false,
        command: null, submitted: null, sequence: 0, state: 'queued', result: null, unfinalized: [] });
      await otherTab.compareAndSet(created, { ...created, state: 'acknowledged', command: null,
        result: { kind: 'acknowledged', operationId: 'other-tab', snapshot: copy('b', [], 5) } });
      online(t);
      expect(await t.engine.membershipServerHolds(scopeId)).toBe(false);
      expect(await t.engine.keepServerMembership(scopeId)).toBe(false);
      expect(await t.engine.membershipDelivery(scopeId)).toMatchObject({ phase: 'refused' });
      t.engine.dispose();
    });
    it('keeps the final choice ordered against a legacy tab writing a newer cached series', async () => {
      const t = engineFixture(), scopeId = await refused(t);
      const confirmed = copy('b', [looseRow]);
      const later = copy('b', [], 3);
      t.server.set('b', confirmed);
      online(t);
      let olderWrite: Promise<void> | undefined, changedBeforeChoice = false;
      const cancel = t.commits.compareAndSetWithCheckpoint!.bind(t.commits);
      const entering = jest.spyOn(t.commits, 'compareAndSetWithCheckpoint').mockImplementationOnce(async (...args) => {
        // The older build uses native storage and has no Web Lock or notification for this tab.
        olderWrite = t.writeFromLegacyTab(later);
        await Promise.resolve();
        changedBeforeChoice = t.cache.get('b')?.metadata?.revision === 3;
        return cancel(...args);
      });
      try {
        expect(await t.engine.membershipServerHolds(scopeId)).toBe(true);
        expect(await t.engine.keepServerMembership(scopeId)).toBe(true);
        expect(entering).toHaveBeenCalledTimes(1);
        expect(changedBeforeChoice).toBe(false);
        expect(await t.engine.membershipDelivery(scopeId)).toMatchObject({ phase: 'cancelled' });
        await olderWrite;
        expect(t.cache.get('b')).toEqual(later);
        expect(t.send).not.toHaveBeenCalled();
      } finally { t.engine.dispose(); }
    });

    it('keeps the refusal when a newer series copy arrives while the stage is opening', async () => {
      const t = engineFixture(), scopeId = await refused(t);
      t.server.set('b', copy('b', [looseRow]));
      online(t);

      let release!: () => void, reached!: () => void;
      const held = new Promise<void>(resolve => { release = resolve; });
      const opening = new Promise<void>(resolve => { reached = resolve; });
      const recover = t.engine.recoverMembership.bind(t.engine);
      jest.spyOn(t.engine, 'recoverMembership').mockImplementationOnce(async (...parameters) => {
        reached();
        await held;
        return recover(...parameters);
      });
      try {
        const choice = t.engine.keepServerMembership(scopeId);
        await opening;
        const latest = copy('b', [], 3);
        t.server.set('b', latest);
        t.cache.set('b', latest);
        release();

        expect(await choice).toBe(false);
        expect(await t.engine.membershipDelivery(scopeId)).toMatchObject({ phase: 'refused', canDiscard: true });
        expect(t.send).not.toHaveBeenCalled();
      } finally { release(); t.engine.dispose(); }
    });

    it.each(['the exact stage', 'the refused receipt', 'the observed series'] as const)(
      'keeps the refusal when %s changes before its native cancellation', async changed => {
        const t = engineFixture(), scopeId = await refused(t);
        t.server.set('b', copy('b', [looseRow]));
        online(t);
        const source = (await t.scopes.read('owner', scopeId))!;
        const native = t.commits.compareAndSetWithCheckpoint!.bind(t.commits);
        const entered = jest.spyOn(t.commits, 'compareAndSetWithCheckpoint').mockImplementationOnce(async (...args) => {
          if (changed === 'the exact stage') await t.scopes.persist(source, source.revision);
          if (changed === 'the refused receipt') {
            const [request] = await t.commits.list('owner');
            await t.commits.compareAndSet(request, request);
          }
          if (changed === 'the observed series') t.publishCache(copy('b', [], 3));
          return native(...args);
        });
        try {
          expect(await t.engine.keepServerMembership(scopeId)).toBe(false);
          expect(entered).toHaveBeenCalledTimes(1);
          expect(await t.engine.membershipDelivery(scopeId)).toMatchObject({ phase: 'refused', canDiscard: true });
          expect(await t.scopes.read('owner', scopeId)).toMatchObject({ scopeId, requestIds: source.requestIds,
            revision: changed === 'the exact stage' ? source.revision + 1 : source.revision });
          expect(t.send).not.toHaveBeenCalled();
        } finally { t.engine.dispose(); }
      });

    it.each(['a full snapshot', 'only an affected version'] as const)(
      'keeps the refusal if a newer acknowledgement with %s arrives before publication', async evidence => {
      const t = engineFixture(), scopeId = await refused(t);
      t.server.set('b', copy('b', [looseRow]));
      online(t);
      const native = t.commits.compareAndSetWithCheckpoint!.bind(t.commits);
      jest.spyOn(t.commits, 'compareAndSetWithCheckpoint').mockImplementationOnce(async (...args) => {
        const otherTab = createIndexedDbCommitStore();
        const complete = evidence === 'a full snapshot';
        const baseline = snapshot(complete ? 'b' : 'a');
        const prior = await otherTab.create({ id: 'newer-membership', owner: 'owner', editorId: 'other-editor', editGeneration: 1,
          revision: 0, baseline, value: baseline.value, working: baseline, intended: baseline.value, predecessor: null,
          initialized: false, command: null, submitted: null, sequence: 0, state: 'queued', result: null, unfinalized: [] });
        const latest = copy('b', [], 3);
        await otherTab.compareAndSet(prior, { ...prior, state: 'acknowledged',
          result: { kind: 'acknowledged', operationId: prior.id, snapshot: complete ? latest : copy('a', [], 3),
            ...(complete ? {} : { affected: [{ resource: latest.resource, metadata: latest.metadata! }] }) } });
        return native(...args);
      });
      try {
        expect(await t.engine.keepServerMembership(scopeId)).toBe(false);
        expect(await t.engine.membershipDelivery(scopeId)).toMatchObject({ phase: 'refused' });
        expect(t.send).not.toHaveBeenCalled();
      } finally { t.engine.dispose(); }
    });

    it.each(['another assignment of the same member', 'an unrelated title edit'] as const)(
      'distinguishes %s while its reply could still be in the journal', async pending => {
        const t = engineFixture(), scopeId = await refused(t);
        t.server.set('b', copy('b', [looseRow]));
        online(t);
        const native = t.commits.compareAndSetWithCheckpoint!.bind(t.commits);
        const overlaps = pending === 'another assignment of the same member';
        jest.spyOn(t.commits, 'compareAndSetWithCheckpoint').mockImplementationOnce(async (...args) => {
          const otherTab = createIndexedDbCommitStore();
          const baseline = snapshot('a'), value = overlaps ? copy('a', [looseRow], 2).value : { ...baseline.value!, title: 'New title' };
          await otherTab.create({ id: 'waiting-reply', owner: 'owner', editorId: 'other-editor', editGeneration: 1,
            revision: 0, baseline, value, working: baseline, intended: value, predecessor: null,
            initialized: false, command: null, submitted: null, sequence: 0, state: 'queued', result: null, unfinalized: [] });
          return native(...args);
        });
        try {
          expect(await t.engine.keepServerMembership(scopeId)).toBe(!overlaps);
          expect(await t.engine.membershipDelivery(scopeId)).toMatchObject({ phase: overlaps ? 'refused' : 'cancelled' });
          expect(t.send).not.toHaveBeenCalled();
        } finally { t.engine.dispose(); }
      });

    it.each(['independent', 'dependent'] as const)(
      'rearms the same refusal when a hidden %s request was found only by the shared queue read', async relation => {
      const t = engineFixture(), scopeId = await refused(t);
      t.server.set('b', copy('b', [looseRow]));
      online(t);
      const source = (await t.scopes.read('owner', scopeId))!;
      const originalKey = t.engine.membershipServerCheckKey(source);
      expect(originalKey).toBeDefined();
      const otherTab = createIndexedDbCommitStore();
      const dependent = relation === 'dependent';
      const baseline = snapshot(dependent ? 'b' : 'a'), value = dependent ? baseline.value : copy('a', [looseRow], 2).value;
      const waiting = await otherTab.create({ id: 'hidden-request', owner: 'owner', editorId: 'other-editor', editGeneration: 1,
        revision: 0, baseline, value, working: baseline, intended: value, predecessor: dependent ? source.requestIds[0] : null,
        ...(dependent && { seriesMembership: { time: null, observedRevision: 1, added: [], removed: [loose] } }),
        initialized: false, command: null, submitted: null, sequence: 0, state: 'queued', result: null, unfinalized: [] });
      try {
        expect(t.engine.membershipServerCheckKey(source)).toBe(originalKey);
        expect(await t.engine.membershipServerHolds(scopeId)).toBe(false);
        expect(t.read).not.toHaveBeenCalled();
        await otherTab.compareAndSet(waiting, dependent ? { ...waiting, state: 'cancelled' } : { ...waiting, state: 'refused',
          result: { kind: 'refused', code: 'invalid-document', operationId: waiting.id } });
        await t.engine.read(baseline.resource);
        const after = t.engine.membershipServerCheckKey(source);
        expect(after).toBeDefined();
        expect(after).not.toBe(originalKey);
        expect(await t.engine.membershipServerHolds(scopeId)).toBe(true);
      } finally { t.engine.dispose(); }
    });

    it('releases the reopening when the native cache check cannot finish', async () => {
      const t = engineFixture();
      try {
        const scopeId = await refused(t);
        t.server.set('b', copy('b', [looseRow]));
        online(t);
        const guard = jest.spyOn(t.snapshots, 'withSeriesChoiceFence').mockResolvedValueOnce(undefined);
        const retired = jest.spyOn(t.commits, 'compareAndSetWithCheckpoint');

        expect(await t.engine.keepServerMembership(scopeId)).toBe(false);
        expect(guard).toHaveBeenCalledTimes(1);
        expect(retired).not.toHaveBeenCalled();
        expect(await t.engine.listMembershipRecoveryChoices()).toMatchObject([{ scopeId }]);
        expect(t.send).not.toHaveBeenCalled();
      } finally { t.engine.dispose(); }
    });

    it('answers no when the proof does not come in time, and cancels nothing', async () => {
      jest.useFakeTimers({ doNotFake: ['nextTick', 'setImmediate', 'queueMicrotask'] });
      try {
        const t = engineFixture(), scopeId = await refused(t);
        online(t);
        t.read.mockImplementation(() => new Promise(() => undefined));
        const pressed = t.engine.keepServerMembership(scopeId);
        await settle(); jest.advanceTimersByTime(15_000);
        expect(await pressed).toBe(false);
        expect(await t.engine.membershipDelivery(scopeId)).toMatchObject({ phase: 'refused' });
        t.engine.dispose();
      } finally { jest.useRealTimers(); }
    });
    it('answers no when the answer cannot be stored on the device', async () => {
      const t = engineFixture(), scopeId = await refused(t);
      t.cache.set('b', copy('b', [looseRow], 3));
      t.server.set('b', copy('b', [looseRow], 4));
      online(t);
      jest.spyOn(t.cache, 'set').mockImplementationOnce(() => { throw new Error('storage full'); });
      expect(await t.engine.membershipServerHolds(scopeId)).toBe(false);
      t.engine.dispose();
    });
    it('answers no when the series is gone on the server', async () => {
      const t = engineFixture(), scopeId = await refused(t);
      t.server.set('b', copy('b', [], 3, true));
      online(t);
      expect(await t.engine.membershipServerHolds(scopeId)).toBe(false);
      t.engine.dispose();
    });
    it('answers no offline, and for a move between series: one read cannot prove it', async () => {
      const offline = engineFixture(), offlineId = await refused(offline);
      offline.server.set('b', copy('b', [looseRow]));
      expect(await offline.engine.membershipServerHolds(offlineId)).toBe(false);
      expect(offline.read).not.toHaveBeenCalled(); offline.engine.dispose();
      const t = engineFixture(), scopeId = await refused(t, move);
      t.server.set('a', copy('a', [])); t.server.set('b', copy('b', [member]));
      online(t);
      expect(await t.engine.membershipServerHolds(scopeId)).toBe(false);
      expect(t.read).not.toHaveBeenCalled(); t.engine.dispose();
    });
    it('refuses the press while another tab has it open', async () => {
      const elsewhere: RecoveryPresencePort = { hold: () => () => undefined, held: async () => true };
      const t = engineFixture(undefined, { recoveryPresence: elsewhere }), scopeId = await refused(t);
      t.server.set('b', copy('b', [looseRow]));
      online(t);
      await expect(t.engine.keepServerMembership(scopeId)).rejects.toThrow('open in another tab');
      expect(await t.engine.membershipDelivery(scopeId)).toMatchObject({ phase: 'refused' });
      t.engine.dispose();
    });
    it('answers no when a later Save was built on it', async () => {
      const failed = jest.fn(), t = engineFixture(failed);
      const first = await t.engine.beginMembership(); await first.update(add); const firstIds = await first.save();
      const firstId = first.getState().record.scopeId; t.engine.releaseMembership(firstId);
      const later = await t.engine.beginMembership(); await later.update({ kind: 'remove', refs: [loose] }); await later.save();
      const laterId = later.getState().record.scopeId;
      await refuse(t, firstId, [...firstIds]);
      t.engine.releaseMembership(laterId); await settle();
      t.server.set('b', copy('b', [looseRow]));
      online(t);
      expect(await t.engine.membershipServerHolds(firstId)).toBe(false);
      expect(await t.engine.keepServerMembership(firstId)).toBe(false);
      expect((await t.commits.list('owner')).filter(request => request.state === 'cancelled')).toEqual([]);
      expect(t.read).not.toHaveBeenCalled(); expect(failed).not.toHaveBeenCalled();
      t.engine.dispose();
    });
  });

  it.each(['saving', 'submitted'])('retries %s persistence without inventing new Save identities', async phase => {
    const t = engineFixture(), scope = await t.engine.beginMembership(); await scope.update(move);
    const scopeId = scope.getState().record.scopeId, actual = t.scopes.persist;
    const persist = jest.spyOn(t.scopes, 'persist').mockImplementation(async (record, revision) => {
      if (record.phase === phase) throw new Error('disk failure');
      return actual(record, revision);
    });
    await expect(scope.save()).rejects.toThrow('disk failure');
    const before = await t.commits.list('owner'); persist.mockRestore();
    await t.engine.retryMembership(scopeId);
    expect(scope.getState()).toMatchObject({ durable: true, record: { phase: 'submitted' } });
    const after = await t.commits.list('owner'); expect(after).toHaveLength(2);
    if (before.length) expect(after.map(request => request.id)).toEqual(before.map(request => request.id));
    expect(t.send).not.toHaveBeenCalled(); t.engine.dispose();
  });
  it.each(['editing', 'saving', 'cancelled'] as const)('uses the local %s stage to describe delivery before submission', async phase => {
    const t = engineFixture();
    try {
      const scopeId = 'local-stage';
      await t.scopes.persist({ kind: 'membership', version: 1, owner: 'owner', scopeId, revision: 0, generation: 1,
        phase, pins: pins(), action: phase === 'cancelled' ? null : move, requestIds: [] }, null);
      await settleEngine();
      const queue = jest.spyOn(t.commits, 'list');
      const journal = jest.spyOn(t.runtime, 'list');

      expect(await t.engine.membershipDelivery(scopeId)).toEqual({ phase, canDiscard: false, code: null });
      expect(queue).not.toHaveBeenCalled();
      expect(journal).not.toHaveBeenCalled();
    } finally {
      t.engine.dispose();
    }
  });

  it('keeps completed outcome evidence after compaction and never recaptures on retry', async () => {
    const t = engineFixture(), scope = await t.engine.beginMembership(), scopeId = scope.getState().record.scopeId;
    expect(await t.engine.membershipDelivery(scopeId)).toMatchObject({ phase: 'editing' });
    await scope.save(); expect(await t.engine.listMembershipRecovery()).toEqual([]);
    expect(await t.scopes.read('owner', scopeId)).toBeUndefined();
    expect(await t.engine.membershipDelivery(scopeId)).toMatchObject({ phase: 'acknowledged' });
    await t.engine.retryMembership(scopeId); expect(await t.commits.list('owner')).toEqual([]);
    expect(await t.engine.membershipDelivery('missing')).toMatchObject({ phase: 'unavailable' });
    t.engine.setOwner('other'); expect(await t.engine.membershipDelivery(scopeId)).toMatchObject({ phase: 'unavailable' });
    t.engine.dispose();
  });
  it('finishes invoked Save after navigation and preserves unsent selections on ordinary release', async () => {
    const t = engineFixture(), scope = await t.engine.beginMembership(); await scope.update(move);
    const scopeId = scope.getState().record.scopeId;
    const saving = scope.save(); t.engine.releaseMembership(scopeId);
    expect(await saving).toHaveLength(2);
    for (let index = 0; index < 80; index++) await Promise.resolve();
    expect((await t.scopes.read('owner', scopeId))!.phase).toBe('submitted');
    expect(await t.commits.list('owner')).toHaveLength(2);
    const recovered = await t.engine.recoverMembership(scopeId); expect(recovered).not.toBe(scope);
    expect(await recovered.save()).toHaveLength(2);
    t.engine.releaseMembership('missing'); t.engine.dispose();
  });
  /** BUG-20261003-background-failure-without-address: a stage is about series membership, never about everything. */
  it('says what a failed release was about: series membership, or the document a creation stage makes', async () => {
    const onError = jest.fn(), t = engineFixture(onError);
    jest.spyOn(t.scopes, 'compact').mockRejectedValue(new Error('Disk full'));
    const membership = await t.engine.beginMembership();
    t.engine.releaseMembership(membership.getState().record.scopeId);
    const creation = await t.engine.beginMemberCreation('sermons', { title: '', verse: '', date: 'now', thoughts: [] });
    const created = creation.getState().record.creation!.resource;
    t.engine.releaseMembership(creation.getState().record.scopeId);
    for (let index = 0; index < 80; index++) await Promise.resolve();
    expect(onError).toHaveBeenCalledWith(expect.objectContaining({ message: 'Disk full' }), { collection: 'series' });
    expect(onError).toHaveBeenCalledWith(expect.objectContaining({ message: 'Disk full' }), created);
    expect(onError.mock.calls.every(([, about]) => about !== undefined)).toBe(true);
    t.engine.dispose();
  });

  it('releases pristine scopes without retaining payloads and retains unfinished choices', async () => {
    const t = engineFixture(), pristine = await t.engine.beginMembership();
    const firstId = pristine.getState().record.scopeId; t.engine.releaseMembership(firstId);
    for (let index = 0; index < 80; index++) await Promise.resolve();
    expect(await t.scopes.read('owner', firstId)).toBeUndefined();
    const staged = await t.engine.beginMembership(); await staged.update(move);
    const stagedId = staged.getState().record.scopeId; t.engine.releaseMembership(stagedId);
    for (let index = 0; index < 80; index++) await Promise.resolve();
    expect((await t.scopes.read('owner', stagedId))!.action).toEqual(move);
    expect(await t.commits.list('owner')).toEqual([]); t.engine.dispose();
  });
  it('reopens an unsent stage after engine disposal and exposes no completed or cancelled stages', async () => {
    const t = engineFixture(), scope = await t.engine.beginMembership(); await scope.update(move);
    const id = scope.getState().record.scopeId;
    t.engine.setOwner(null); t.engine.setOwner('owner');
    const recovered = await t.engine.recoverMembership(id);
    expect(recovered.getState().record.action).toEqual(move); expect(t.send).not.toHaveBeenCalled();
    await recovered.cancel(); expect(await t.engine.listMembershipRecovery()).toEqual([]);
    await expect(t.engine.recoverMembership('missing')).rejects.toThrow('no longer exists');
    t.engine.dispose();
  });
});


it.each(['scope', GUARDED_MEMBERSHIP_SCOPE_PREFIX + 'early-answer'])('retains captured identity before the stage records request IDs (%s)', async scopeId => {
  const t = fixture(), scope = t.begin(scopeId); await scope.update(move);
  t.persist.mockImplementation(async (record, revision) => {
    if (record.phase === 'submitted') throw new Error('crash before completion');
    return t.scopes.persist(record, revision);
  });
  await expect(scope.save()).rejects.toThrow('crash before completion');
  const first = await t.commits.list('owner');
  for (const request of first) await t.commits.compareAndSet(request, { ...request, state: 'acknowledged' });
  const transaction = createEngineStorageTransaction();
  await transaction<void>('readwrite', (store, read, done) => {
    first.forEach(request => store.delete(commitProjectionKey('owner', request.id)));
    collectCommitRows(store, read, 'owner', () => done(undefined));
  });
  expect(await t.commits.list('owner')).toHaveLength(2);
  t.persist.mockImplementation((record, revision) => t.scopes.persist(record, revision));
  const recovered = MembershipScope.restore((await t.scopes.read('owner', scopeId))!, t.port);
  expect(await recovered.save()).toEqual(first.map(request => request.id));
  await t.scopes.compact('owner', scopeId);
  expect(await t.commits.list('owner')).toEqual([]);
  for (const row of first) expect(t.disk.rows.has(JSON.stringify(commitGenerationKey(row)))).toBe(scopeId === 'scope');
});

it('keeps an already-satisfied target in the atomic move so its deletion can refuse source removal', async () => {
  const t = fixture(), captured = pins(); captured[1].baseline = snapshot('b', true);
  const scope = t.begin('duplicate-existing', captured); await scope.update(move); await scope.save();
  const requests = await t.commits.list('owner'); expect(requests).toHaveLength(2);
  expect(requests[1].value).toEqual(requests[1].baseline.value);
  expect(requests[0].atomic!.participants).toEqual(requests.map(request => request.id));
});

it.each([false, true])('retains a selected legacy series in a timed duplicate repair (empty items: %s)', async empty => {
  const t = fixture();
  const sermonRef = { type: 'sermon' as const, refId: 'legacy-sermon' };
  const row = { id: 'sermon-legacy-sermon', ...sermonRef, position: 1 };
  const source = snapshot('a'), target = snapshot('b');
  source.value = { ...source.value!, items: [row], sermonIds: [sermonRef.refId] };
  target.value = { ...target.value!, sermonIds: [sermonRef.refId] };
  if (!empty) delete target.value.items;
  const scope = t.begin('legacy-duplicate', [source, target].map(baseline => ({ baseline, predecessor: null })));
  await scope.update({ kind: 'assign', targetId: target.resource.id, refs: [sermonRef] });
  expect(await scope.save(null)).toHaveLength(2);
  const requests = await t.commits.list('owner');
  expect(requests.find(request => request.baseline.resource.id === target.resource.id)?.value).toEqual(target.value);
  const command = prepareAtomicSeriesCommand('owner', 'repair-legacy-duplicate', requests.map(seriesCommandParticipant));
  if (command.kind !== 'relation' || command.relation !== 'series-membership') throw new Error('Expected a series membership command');
  expect(command.edits).toEqual(expect.arrayContaining([
    expect.objectContaining({ resource: source.resource, beforeItems: [row], afterItems: [],
      membership: expect.objectContaining({ added: [], removed: [sermonRef] }) }),
    expect.objectContaining({ resource: target.resource, beforeItems: [row], afterItems: [row],
      membership: expect.objectContaining({ added: [], removed: [] }) }),
  ]));
});
