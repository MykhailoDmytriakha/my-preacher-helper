import { assignmentSeries, catalogMembershipTarget, describeMembershipDelivery, membershipActionStandsAlone, membershipAssignmentFulfilled, settlesOnTargetAlone } from '../membershipDelivery';
import { MAX_SERIES_TRANSFER_MEMBERS } from '../protocol';
import { UNANSWERED_SAID_AFTER_ATTEMPTS } from '../unanswered';
import type { CommitRequest } from '../commits';
import type { MembershipScopeRecord } from '../membershipScope';
import type { JournalEntry } from '../types';
const baseline = { resource: { collection: 'series', id: 'a' }, value: { userId: 'owner', title: 'a' }, metadata: null };
const request = (id: string): CommitRequest => ({ id, owner: 'owner', editorId: id, editGeneration: 1, revision: 0,
  retentionScope: 'scope', baseline, value: baseline.value, working: baseline, intended: baseline.value,
  predecessor: null, initialized: false, command: null, submitted: null, sequence: 0, state: 'queued', result: null, unfinalized: [],
  atomic: { id: 'a', participants: ['a', 'b'] } });
const record: MembershipScopeRecord = { owner: 'owner', scopeId: 'scope', kind: 'membership', version: 1, revision: 0,
  pins: [], action: null, generation: 1, phase: 'submitted', requestIds: ['a', 'b'] };
const delivery = (state: JournalEntry['state'], attempts = state === 'unknown' ? UNANSWERED_SAID_AFTER_ATTEMPTS : 1): JournalEntry => ({ state, command: { protocol: 1, owner: 'owner', operationId: 'a',
  resource: baseline.resource, generation: 'g', kind: 'delete', dependsOn: [], baseline: baseline.value }, attempts, createdAt: 1 });

it.each(['editing', 'saving', 'cancelled'] as const)('does not turn stage %s into server confirmation', phase => {
  expect(describeMembershipDelivery({ ...record, phase, requestIds: [] }, [], [])).toEqual({ phase, canDiscard: false, code: null });
});
it('requires all participant evidence and isolates both request and journal ownership', () => {
  const a = request('a'), b = request('b');
  expect(describeMembershipDelivery(record, [a], []).phase).toBe('unavailable');
  expect(describeMembershipDelivery(record, [a, { ...b, owner: 'other' }], []).phase).toBe('unavailable');
  expect(describeMembershipDelivery(record, [a, { ...b, retentionScope: 'another-scope' }], []).phase).toBe('unavailable');
  expect(describeMembershipDelivery(record, [a, b], [{ ...delivery('unknown'), command: { ...delivery('unknown').command, owner: 'other' } }]).phase).toBe('queued');
  expect(describeMembershipDelivery(record, [a, b].map(row => ({ ...row, state: 'acknowledged' })), []).phase).toBe('acknowledged');
  expect(describeMembershipDelivery(record, [a, b].map(row => ({ ...row, state: 'cancelled' })), []).phase).toBe('cancelled');
  expect(describeMembershipDelivery(record, [{ ...a, state: 'acknowledged' }, b], []).phase).toBe('queued');
});
it.each(['queued', 'sending', 'unknown', 'blocked', 'conflict', 'refused'] as const)('describes %s delivery without allowing premature discard', phase => {
  expect(describeMembershipDelivery(record, [request('a'), request('b')], [delivery(phase)])).toMatchObject({ phase, canDiscard: false });
});
// The owner, 2026-10-17: an unanswered delivery is still on its way while the engine sends it again.
it('describes an unanswered delivery as sending until its retries are spent, never discardable', () => {
  expect(describeMembershipDelivery(record, [request('a'), request('b')], [delivery('unknown', 1)])).toMatchObject({ phase: 'sending', canDiscard: false });
  expect(describeMembershipDelivery(record, [request('a'), request('b')], [delivery('unknown', UNANSWERED_SAID_AFTER_ATTEMPTS)])).toMatchObject({ phase: 'unknown', canDiscard: false });
});
it('permits proven failure only when the entire dependent chain has no unknown delivery', () => {
  const failed = ['a', 'b'].map(id => ({ ...request(id), state: 'refused' as const, result: { kind: 'refused' as const, operationId: id, code: 'target-deleted' } }));
  expect(describeMembershipDelivery(record, failed, [])).toMatchObject({ phase: 'refused', canDiscard: true, code: 'target-deleted' });
  const later = { ...request('later'), atomic: undefined, predecessor: 'a', command: { ...delivery('unknown').command, operationId: 'later' } };
  expect(describeMembershipDelivery(record, [...failed, later], [])).toMatchObject({ phase: 'refused', canDiscard: false });
  expect(describeMembershipDelivery(record, [...failed, { ...later, command: null }], [])).toMatchObject({ canDiscard: true });
});

it('presents both actual orders from a recoverable reorder without granting a dependent choice', () => {
  const row = (id: string, position: number) => ({ id, refId: id, type: 'sermon' as const, position });
  const proposed = [row('b', 1), row('a', 2)];
  const stored = [row('a', 1), row('b', 2)];
  const scope: MembershipScopeRecord = { ...record, requestIds: ['a'], action: { kind: 'reorder', seriesId: 'a', itemIds: ['b', 'a'] } };
  const snapshot = { ...baseline, value: { ...baseline.value, items: stored },
    metadata: { protocol: 1 as const, generation: 'series-generation', revision: 3, deleted: false } };
  const answered: CommitRequest = { ...request('a'), atomic: undefined, state: 'conflict', value: { ...baseline.value, items: proposed },
    result: { kind: 'conflict', operationId: 'a', snapshot, conflicts: [{ path: ['items'], base: { exists: true, value: stored },
      mine: { exists: true, value: proposed }, theirs: { exists: true, value: stored } }] } };
  const reorderComparison = { seriesId: 'a', generation: 'series-generation', revision: 3, proposed, stored };
  expect(describeMembershipDelivery(scope, [answered], [])).toMatchObject({ reorderComparison, canChooseReorder: true });
  const later = { ...request('later'), atomic: undefined, predecessor: answered.id };
  expect(describeMembershipDelivery(scope, [answered, later], [])).toMatchObject({ reorderComparison, canChooseReorder: false });
  expect(describeMembershipDelivery(scope, [{ ...answered, owner: 'other' }], [])).not.toHaveProperty('reorderComparison');
});

// BUG-20261202-settled-series-action-still-offered
describe('membershipAssignmentFulfilled', () => {
  const x = { type: 'sermon' as const, refId: 'x' };
  const row = (refId: string, position: number) => ({ id: `sermon-${refId}`, type: 'sermon' as const, refId, position });
  const copy = (id: string, items: ReturnType<typeof row>[], meta: { generation?: string | null; deleted?: boolean } = {}) => ({
    resource: { collection: 'series', id }, value: meta.deleted ? null : { userId: 'owner', title: id, items },
    metadata: meta.generation === null ? null : { protocol: 1 as const, generation: meta.generation ?? `gen-${id}`, revision: 2, deleted: Boolean(meta.deleted) } });
  const pin = (id: string, items: ReturnType<typeof row>[], generation?: string | null) => ({ baseline: copy(id, items, { generation }), predecessor: null });
  // «Add x to T» opened with x in S; U never held it.
  const add: MembershipScopeRecord = { ...record, requestIds: ['a'], action: { kind: 'assign', targetId: 'T', refs: [x] },
    pins: [pin('T', [row('y', 1)]), pin('S', [row('x', 1)]), pin('U', [])] };
  const server = (copies: ReturnType<typeof copy>[]) => (id: string) => copies.find(entry => entry.resource.id === id);

  it('checks a same-source transfer only within the relation participant limit', () => {
    const transfer = (size: number): MembershipScopeRecord => {
      const rows = Array.from({ length: size }, (_, index) => row(`member-${index}`, index + 1));
      return { ...record, pins: [pin('T', []), pin('S', rows)], action: {
        kind: 'assign', targetId: 'T', refs: rows.map(({ type, refId }) => ({ type, refId })),
      } };
    };
    expect(catalogMembershipTarget(transfer(MAX_SERIES_TRANSFER_MEMBERS))?.members).toHaveLength(MAX_SERIES_TRANSFER_MEMBERS);
    expect(catalogMembershipTarget(transfer(MAX_SERIES_TRANSFER_MEMBERS + 1))).toBeUndefined();
  });

  it('ignores only a first metadata-only predecessor outside the captured removal', () => {
    const source = pin('S', [row('x', 1)]);
    const unrelated = pin('U', [row('y', 1)]);
    const removed: MembershipScopeRecord = { ...record, requestIds: ['a'], action: { kind: 'remove', refs: [x] }, pins: [source, unrelated] };
    const title = { id: 'title', owner: 'owner', resource: unrelated.baseline.resource, predecessorId: null,
      value: { ...unrelated.baseline.value!, title: 'New title' } };
    expect(catalogMembershipTarget({ ...removed, pins: [source, { ...unrelated, predecessor: title }] })?.members)
      .toEqual([{ collection: 'sermons', id: 'x' }]);
    expect(catalogMembershipTarget({ ...removed, pins: [source, { ...unrelated,
      predecessor: { ...title, value: { ...title.value, items: [] } },
    }] })).toBeUndefined();
    expect(catalogMembershipTarget({ ...removed, pins: [source, { ...unrelated,
      predecessor: { ...title, predecessorId: 'earlier' },
    }] })).toBeUndefined();
    expect(catalogMembershipTarget({ ...removed, pins: [{ ...source, predecessor: {
      ...title, resource: source.baseline.resource, value: { ...source.baseline.value!, title: 'New source title' },
    } }, unrelated] })).toBeUndefined();
  });

  it('names the target and the series the members leave', () => {
    expect(assignmentSeries(add)).toEqual(['T', 'S']);
    expect(assignmentSeries({ ...add, action: { kind: 'remove', refs: [x] } })).toEqual([]);
  });
  it('holds when the live target has every member and no source still has one', () => {
    expect(membershipAssignmentFulfilled(add, server([copy('T', [row('y', 1), row('x', 2)]), copy('S', [])]))).toBe(true);
    expect(membershipAssignmentFulfilled(add, server([copy('T', [row('x', 1)]), copy('S', [], { deleted: true })]))).toBe(true);
    expect(membershipAssignmentFulfilled(add, server([copy('T', [row('y', 1)]), copy('S', [])]))).toBe(false);
    expect(membershipAssignmentFulfilled(add, server([copy('T', [row('x', 1)]), copy('S', [row('x', 1)])]))).toBe(false);
    expect(membershipAssignmentFulfilled(add, server([copy('T', [row('x', 1)])]))).toBe(false);
  });
  it('needs the same live target it was pinned as', () => {
    expect(membershipAssignmentFulfilled(add, server([copy('T', [], { deleted: true }), copy('S', [])]))).toBe(false);
    expect(membershipAssignmentFulfilled(add, server([copy('T', [row('x', 1)], { generation: 'recreated' }), copy('S', [])]))).toBe(false);
    // A legacy series the engine adopted later: pinned without a generation, read with one.
    const legacy = { ...add, pins: [pin('T', [row('y', 1)], null), pin('S', [row('x', 1)])] };
    expect(membershipAssignmentFulfilled(legacy, server([copy('T', [row('x', 1)], { generation: 'adopted' }), copy('S', [])]))).toBe(true);
  });
  it('reads the opening through a pinned predecessor', () => {
    const chained = { ...add, pins: [pin('T', []), { ...pin('S', []), predecessor: { value: { userId: 'owner', items: [row('x', 1)] } } as never }] };
    expect(assignmentSeries(chained)).toEqual(['T', 'S']);
    expect(membershipAssignmentFulfilled(chained, server([copy('T', [row('x', 1)]), copy('S', [row('x', 1)])]))).toBe(false);
  });
  it('never settles an authored place or a creation: they are more than membership', () => {
    const all = server([copy('T', [row('x', 1)]), copy('S', [])]);
    expect(membershipAssignmentFulfilled({ ...add, action: { kind: 'assign', targetId: 'T', refs: [x], position: 0 } }, all)).toBe(false);
    expect(membershipAssignmentFulfilled({ ...add, creation: { resource: { collection: 'sermons', id: 'x' }, value: {}, seriesOpened: true } }, all)).toBe(false);
  });
  it('lets only an add of members that were in no series be proved by its target alone', () => {
    expect(settlesOnTargetAlone(add)).toBe(false);
    const fresh = { ...add, pins: [pin('T', [row('y', 1)]), pin('U', [])] };
    expect(settlesOnTargetAlone(fresh)).toBe(true);
    expect(settlesOnTargetAlone({ ...fresh, action: { kind: 'assign', targetId: 'T', refs: [x], position: 0 } })).toBe(false);
    expect(settlesOnTargetAlone({ ...fresh, action: { kind: 'remove', refs: [x] } })).toBe(false);
    // A queued predecessor's projection can hide series that still hold the member, and adds requests.
    expect(settlesOnTargetAlone({ ...fresh, pins: [{ ...pin('T', []), predecessor: { value: { userId: 'owner', items: [] } } as never }, pin('U', [])] })).toBe(false);
    expect(settlesOnTargetAlone({ ...fresh, pins: [{ ...pin('T', []), predecessorRemovals: [x] }, pin('U', [])] })).toBe(false);
    expect(settlesOnTargetAlone({ ...fresh, requestIds: ['a', 'b'] })).toBe(false);
  });
  it('never settles a removal, a reorder, or an unsent stage', () => {
    const all = server([copy('T', [row('x', 1)]), copy('S', []), copy('U', [])]);
    expect(membershipAssignmentFulfilled({ ...add, action: { kind: 'remove', refs: [x] } }, all)).toBe(false);
    expect(membershipAssignmentFulfilled({ ...add, action: { kind: 'reorder', seriesId: 'T', itemIds: ['sermon-x'] } }, all)).toBe(false);
    expect(membershipAssignmentFulfilled({ ...add, phase: 'editing', requestIds: [] }, all)).toBe(false);
  });
  it('stands alone only while no later Save was built on it', () => {
    const own = { ...request('a'), atomic: undefined, state: 'refused' as const };
    expect(membershipActionStandsAlone(add, [own])).toBe(true);
    const later = { ...request('later'), atomic: undefined, predecessor: 'a' };
    expect(membershipActionStandsAlone(add, [own, later])).toBe(false);
    expect(membershipActionStandsAlone(add, [own, { ...later, owner: 'other' }])).toBe(true);
  });
});
