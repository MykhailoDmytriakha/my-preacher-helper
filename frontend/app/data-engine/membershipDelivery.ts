import { reorderSeriesItemsById } from '@/utils/seriesItems';

import { cancellationScope, canCancelSavedIntent, IncompleteAtomicOwnershipError } from './atomicCommits';
import { equalValues } from './fieldValues';
import { sameManualSelection } from './manualScope';
import { memberKey, membershipItems, projectMembershipAction, SERIES_MEMBERSHIP_FIELDS, type MembershipRef } from './membershipIntent';
import { MAX_RELATION_RESOURCES, MAX_SERIES_TRANSFER_MEMBERS } from './protocol';
import { replaySeriesReorder, reviewedSeriesReorder } from './seriesReorder';
import { canReplaceSnapshot, coversCommittedEffect } from './snapshotFreshness';
import { snapshotBelongsToOwner } from './snapshotIdentity';
import { shownDeliveryState } from './unanswered';

import type { CommitRequest } from './commits';
import type { MembershipScopeRecord } from './membershipScope';
import type { SeriesMembershipComparison } from './seriesMembershipHistory';
import type { SeriesReorderComparison } from './seriesReorder';
import type { DocumentData, EngineMetadata, JournalEntry, ResourceSnapshot, SeriesCatalogProof } from './types';

export interface MembershipDelivery {
  phase: 'editing' | 'saving' | 'queued' | 'sending' | 'unknown' | 'blocked' | 'conflict' | 'refused' | 'acknowledged' | 'cancelled' | 'unavailable';
  canDiscard: boolean;
  code: string | null;
  comparisons?: SeriesMembershipComparison[];
  canChooseExact?: boolean;
  reorderComparison?: SeriesReorderComparison;
  canChooseReorder?: boolean;
  canReviewReorder?: boolean;
}

const SERIES_REFUSAL_WORDS = new Map([
  ['invalid-document', 'workspaces.series.membershipFailure.invalidDocument'],
  ['decision-changed', 'workspaces.series.membershipFailure.selectionChanged'],
  ['referenced-document-deleted', 'workspaces.series.membershipFailure.missingItem'],
  ['atomic-predecessor-conflict', 'workspaces.series.membershipFailure.earlierChange'],
]);

export function seriesMembershipRefusalReason(delivery: MembershipDelivery | null): string | undefined {
  return delivery?.phase === 'refused' && delivery.code ? SERIES_REFUSAL_WORDS.get(delivery.code) : undefined;
}

/** Delivery is confirmed only when every durable participant has its own proof. */
export function describeMembershipDelivery(record: MembershipScopeRecord, requests: readonly CommitRequest[], journal: readonly JournalEntry[]): MembershipDelivery {
  if (record.phase === 'submitted' && record.requestIds.some(id => !requests.some(request => request.id === id
    && request.owner === record.owner && request.retentionScope === record.scopeId))) return { phase: 'unavailable', canDiscard: false, code: null };
  const delivery = describeActionDelivery(record.owner, record.requestIds, requests, journal, record.phase);
  const action = record.action;
  if (action?.kind !== 'reorder' || delivery.phase !== 'conflict' || record.requestIds.length !== 1) return delivery;
  const request = requests.find(row => row.id === record.requestIds[0] && row.owner === record.owner && row.retentionScope === record.scopeId);
  const result = request?.result;
  if (request?.state !== 'conflict' || result?.kind !== 'conflict' || !request.value
    || request.baseline.resource.collection !== 'series' || request.baseline.resource.id !== action.seriesId
    || result.snapshot.resource.collection !== 'series' || result.snapshot.resource.id !== action.seriesId
    || result.snapshot.value?.userId !== record.owner || result.snapshot.metadata?.deleted) return delivery;
  const proposed = membershipItems(request.value);
  if (!equalValues(proposed.map(row => row.id), action.itemIds)) return delivery;
  const reorderComparison: SeriesReorderComparison = { seriesId: action.seriesId, generation: result.snapshot.metadata?.generation ?? null,
    revision: result.snapshot.metadata?.revision ?? 0, proposed, stored: membershipItems(result.snapshot.value) };
  const chain = cancellationScope(requests.filter(row => row.owner === record.owner), '', record.requestIds);
  const canChooseReorder = delivery.canDiscard && chain.every(row => record.requestIds.includes(row.id));
  const canReviewReorder = canChooseReorder && Boolean(reviewedSeriesReorder(reorderComparison.stored, proposed, action.reorder)?.trace.length);
  return { ...delivery, reorderComparison, canChooseReorder, canReviewReorder };
}

/** One delivery calculation for staged membership and one-shot atomic actions. */
export function describeActionDelivery(owner: string, requestIds: readonly string[], requests: readonly CommitRequest[], journal: readonly JournalEntry[],
  capturePhase: MembershipScopeRecord['phase'] = 'submitted'): MembershipDelivery {
  const status = (phase: MembershipDelivery['phase'], canDiscard = false, code: string | null = null): MembershipDelivery => ({ phase, canDiscard, code });
  if (capturePhase !== 'submitted') return status(capturePhase);
  const owned = requests.filter(request => request.owner === owner);
  const participants = requestIds.map(id => owned.find(request => request.id === id));
  if (participants.some(request => !request)) return status('unavailable');
  const complete = participants as CommitRequest[];
  if (complete.every(request => request.state === 'acknowledged')) return status('acknowledged');
  if (complete.every(request => request.state === 'cancelled')) return status('cancelled');
  let chain: CommitRequest[];
  try {
    chain = cancellationScope(owned, '', requestIds);
  } catch (error) {
    if (error instanceof IncompleteAtomicOwnershipError) return status('unavailable');
    throw error;
  }
  const entries = journal.filter(entry => entry.command.owner === owner);
  const operations = new Set(complete.flatMap(request => [request.atomic?.id, request.command?.operationId].filter(Boolean)));
  const deliveries = entries.filter(entry => operations.has(entry.command.operationId));
  let phase: MembershipDelivery['phase'] = 'queued';
  for (const next of ['sending', 'blocked', 'refused', 'conflict', 'unknown'] as const) {
    if (deliveries.some(entry => shownDeliveryState(entry) === next) || complete.some(request => request.state === next)) phase = next;
  }
  const refused = complete.find(request => request.result?.kind === 'refused')?.result;
  const result = status(phase, canCancelSavedIntent(chain, entries), refused?.kind === 'refused' ? refused.code : null);
  const comparisons = refused?.kind === 'refused' ? refused.seriesMembershipComparisons : undefined;
  const canChooseExact = result.canDiscard && chain.every(request => requestIds.includes(request.id));
  return comparisons?.length ? { ...result, comparisons, canChooseExact } : result;
}

const opening = (pin: MembershipScopeRecord['pins'][number]) => pin.predecessor?.value ?? pin.baseline.value;
const holds = (value: DocumentData | null | undefined, refs: readonly MembershipRef[]) => {
  const members = new Set(value ? membershipItems(value).map(memberKey) : []);
  return refs.filter(ref => members.has(memberKey(ref)));
};

/**
 * The series an assignment changes: its target, and every series pinned at the opening that held
 * one of its members then (the move takes it out of them). Empty for any other kind of action.
 */
export function assignmentSeries(record: MembershipScopeRecord): string[] {
  const action = record.action;
  if (action?.kind !== 'assign') return [];
  const sources = record.pins.filter(pin => pin.baseline.resource.id !== action.targetId && holds(opening(pin), action.refs).length);
  return [action.targetId, ...sources.map(pin => pin.baseline.resource.id)];
}

/**
 * Whether the server already holds what a refused or conflicting «add to series» wanted: the target
 * is the same live series it was pinned as, has every member, and no series the members were moved
 * out of still has them. Such an action has nothing left to save — the owner did it again on another
 * device — so its leftover may settle instead of asking him to choose between two equal results
 * (BUG-20261202-settled-series-action-still-offered).
 *
 * Judged from the action and the series pinned when it opened, not from the requests' per-series
 * deltas: a target kept with no change of its own must still be alive (Codex review 2026-12-02).
 * «Remove from series» and a reorder need the whole catalog to judge and are never settled here.
 * `server` is the copy to judge by; a series it lacks leaves the action unproven.
 */
export function membershipAssignmentFulfilled(record: MembershipScopeRecord,
  server: (seriesId: string) => ResourceSnapshot | undefined): boolean {
  const action = record.action;
  // A creation also owns a new sermon or group; an authored place in the list is more than membership.
  if (record.phase !== 'submitted' || record.creation || action?.kind !== 'assign' || !action.refs.length
    || action.position !== undefined) return false;
  const pin = record.pins.find(row => row.baseline.resource.id === action.targetId);
  const target = server(action.targetId);
  if (!pin || !target?.value || target.metadata?.deleted) return false;
  // A legacy series got its generation when the engine first wrote it; a pinned one must not have been replaced.
  const pinned = pin.baseline.metadata?.generation;
  if (pinned && target.metadata?.generation !== pinned) return false;
  if (holds(target.value, action.refs).length !== new Set(action.refs.map(memberKey)).size) return false;
  return assignmentSeries(record).slice(1).every(id => {
    const source = server(id);
    return Boolean(source) && (source!.metadata?.deleted || !source!.value || holds(source!.value, action.refs).length === 0);
  });
}

function confirmedReorder(record: MembershipScopeRecord) {
  const action = record.action;
  if (action?.kind !== 'reorder' || record.creation || record.requestIds.length !== 1) return;
  const pin = record.pins.find(pin => pin.baseline.resource.id === action.seriesId);
  if (!pin?.baseline.value || !pin.baseline.metadata?.generation || pin.predecessor
    || pin.predecessorRemovals?.length || pin.predecessorReorderQueueId) return;
  const before = membershipItems(pin.baseline.value);
  const ids = before.map(item => item.id), openingIds = new Set(ids);
  if (ids.length < 2 || openingIds.size !== ids.length || equalValues(ids, action.itemIds)
    || action.itemIds.length !== ids.length || new Set(action.itemIds).size !== ids.length
    || action.itemIds.some(id => !openingIds.has(id))
    || (action.reorder && !equalValues(replaySeriesReorder(ids, action.reorder), action.itemIds))) return;
  return { baseline: pin.baseline, ordered: reorderSeriesItemsById(before, action.itemIds) };
}

export function matchesReorderCapture(record: MembershipScopeRecord, request?: CommitRequest): boolean {
  const action = record.action;
  if (action?.kind !== 'reorder' || action.reorder) return true;
  const opening = confirmedReorder(record)?.baseline;
  if (!opening?.value || !request || request.id !== record.requestIds[0] || request.owner !== record.owner
    || request.retentionScope !== record.scopeId || !equalValues(request.baseline, opening)) return false;
  // Older Saves captured the full order. Its receipt must cover only that projected change.
  const projected = projectMembershipAction(new Map([[opening.resource.id, opening.value]]), action);
  return equalValues(request.value, projected.get(opening.resource.id));
}

export function directMembershipProofTarget(record: MembershipScopeRecord) {
  const action = record.action;
  if (action?.kind === 'assign' && settlesOnTargetAlone(record)) return { collection: 'series', id: action.targetId };
  return confirmedReorder(record)?.baseline.resource;
}

export function singleSeriesProofMatches(record: MembershipScopeRecord, snapshot: ResourceSnapshot): boolean {
  if (record.action?.kind === 'assign') return membershipAssignmentFulfilled(record, () => snapshot);
  const reordered = confirmedReorder(record);
  return Boolean(reordered && snapshot.value && !snapshot.metadata?.deleted && snapshotBelongsToOwner(record.owner, snapshot)
    && canReplaceSnapshot(reordered.baseline, snapshot) && equalValues(membershipItems(snapshot.value), reordered.ordered));
}

/** Moves, removals, and additions opened beside a metadata Save need a catalog proof. */
export function catalogMembershipTarget(record: MembershipScopeRecord) {
  const action = record.action;
  if (!action || action.kind === 'reorder' || !action.refs.length || action.refs.length > MAX_SERIES_TRANSFER_MEMBERS
    || (action.kind === 'remove' && action.refs.length !== 1) || record.creation
    || record.pins.some(pin => pin.predecessorRemovals?.length || pin.predecessorReorderQueueId)) return;
  const destination = action.kind === 'assign' ? record.pins.find(pin => pin.baseline.resource.id === action.targetId)?.baseline : undefined;
  if (action.kind === 'assign' && (action.position !== undefined || !destination?.value || !destination.metadata?.generation)) return;
  const sources: ResourceSnapshot[] = [], moved: string[] = [];
  let hasUnrelatedMetadataSave = false;
  for (const { baseline, predecessor } of record.pins) {
    const members = holds(baseline.value, action.refs);
    // A first metadata-only Save on an unrelated series leaves this opening's membership intact.
    if (predecessor && (members.length || baseline.resource.id === destination?.resource.id
      || !baseline.metadata?.generation || predecessor.predecessorId !== null
      || !SERIES_MEMBERSHIP_FIELDS.every(field => sameManualSelection(baseline.value, predecessor.value, [field])))) return;
    if (predecessor) hasUnrelatedMetadataSave = true;
    if (!members.length) continue;
    if (!baseline.metadata?.generation || baseline.resource.id === destination?.resource.id) return;
    sources.push(baseline);
    moved.push(...members.map(memberKey));
  }
  const participants = sources.length + (destination ? 1 : 0);
  // The opening identifies the changed series. The proof still checks the whole selection, including unassigned members.
  if ((!sources.length && !(destination && hasUnrelatedMetadataSave)) || new Set(moved).size !== moved.length
    || record.requestIds.length !== participants || participants + action.refs.length > MAX_RELATION_RESOURCES) return;
  return { refs: action.refs, sources, destination, members: action.refs.map(ref => ({ collection: ref.type === 'sermon' ? 'sermons' : 'groups', id: ref.refId })) };
}

export function catalogSeries(proof: Pick<SeriesCatalogProof, 'sources' | 'destination'>): readonly ResourceSnapshot[] {
  return proof.destination ? [...proof.sources, proof.destination] : proof.sources;
}

const catalogMemberKeys = (proof: SeriesCatalogProof) => new Set(proof.members.map(member =>
  memberKey({ type: member.collection === 'sermons' ? 'sermon' : 'group', refId: member.id })));

function catalogPlacement(snapshot: ResourceSnapshot, members: ReadonlySet<string>, isDestination: boolean): boolean {
  if (!snapshot.value || snapshot.metadata?.deleted) return false;
  const present = membershipItems(snapshot.value).map(memberKey).filter(key => members.has(key));
  return isDestination ? present.length === members.size && new Set(present).size === members.size : !present.length;
}

export function catalogMembershipMatches(record: MembershipScopeRecord, proof: SeriesCatalogProof, stored: readonly ResourceSnapshot[]): boolean {
  const target = catalogMembershipTarget(record);
  if (!target || !Number.isSafeInteger(proof.catalogVersion) || proof.catalogVersion < 1 || !equalValues(proof.members, target.members)
    || proof.sources.length !== target.sources.length || Boolean(proof.destination) !== Boolean(target.destination)) return false;
  const opening = catalogSeries(target), confirmed = catalogSeries(proof), members = catalogMemberKeys(proof);
  return stored.length === opening.length && opening.every((pin, index) => {
    const known = confirmed[index], saved = stored[index];
    return equalValues(pin.resource, known.resource) && equalValues(pin.resource, saved.resource)
      && canReplaceSnapshot(pin, known) && canReplaceSnapshot(known, saved) && snapshotBelongsToOwner(record.owner, saved)
      && catalogPlacement(saved, members, pin.resource.id === target.destination?.resource.id);
  });
}

export function catalogCopiesAgree(proof: SeriesCatalogProof, rows: readonly ResourceSnapshot[]): boolean {
  const chosen = catalogMemberKeys(proof);
  return !rows.some(snapshot => snapshot.resource.id !== proof.destination?.resource.id && snapshot.value && membershipItems(snapshot.value)
    .some(item => chosen.has(memberKey(item))));
}

function mayChangeChosenMembership(request: CommitRequest, targetId: string, chosen: readonly MembershipRef[]): boolean {
  const { resource, value: opening } = request.baseline;
  if (resource.collection === 'series') {
    if (resource.id === targetId && (!opening || !request.value)) return true;
    const authored = request.seriesMembership;
    if (authored) {
      const changed = new Set([...authored.added, ...authored.removed].map(memberKey));
      return chosen.some(ref => changed.has(memberKey(ref)));
    }
    return !equalValues(holds(opening, chosen), holds(request.value, chosen));
  }
  const type = resource.collection === 'sermons' ? 'sermon' : resource.collection === 'groups' ? 'group' : null;
  return request.value === null && chosen.some(ref => ref.type === type && ref.refId === resource.id);
}

export function waitsForRelatedMembership(record: MembershipScopeRecord, requests: Iterable<CommitRequest>): boolean {
  const action = record.action;
  const catalog = catalogMembershipTarget(record), reordered = confirmedReorder(record);
  const targetId = action?.kind === 'assign' ? action.targetId : catalog?.sources[0].resource.id ?? reordered?.baseline.resource.id;
  const refs = action?.kind === 'assign' ? action.refs : catalog?.refs ?? reordered?.ordered ?? [];
  if (!targetId) return false;
  for (const request of requests) {
    if (request.owner !== record.owner || (request.state !== 'queued' && request.state !== 'prepared')) continue;
    const collection = request.baseline.resource.collection;
    // Both ordinary series Saves and member deletion cascades may hold a
    // newer series copy in the delivery journal before it reaches this store.
    const mayReturnSeries = collection === 'series' || (request.value === null && (collection === 'sermons' || collection === 'groups'));
    if (((catalog || reordered) && mayReturnSeries) || mayChangeChosenMembership(request, targetId, refs)) return true;
  }
  return false;
}

function latestAcknowledgedSeries(owner: string, stored: ResourceSnapshot, requests: readonly CommitRequest[],
  matches: (candidate: ResourceSnapshot) => boolean): ResourceSnapshot | undefined {
  let latest = stored;
  const effects: EngineMetadata[] = [];
  for (const request of requests) {
    if (request.owner !== owner || request.state !== 'acknowledged' || request.result?.kind !== 'acknowledged') continue;
    for (const effect of request.result.affected ?? []) {
      if (equalValues(effect.resource, stored.resource)) effects.push(effect.metadata);
    }
    for (const candidate of [request.result.snapshot, ...(request.result.relatedSnapshots ?? [])]) {
      if (!equalValues(candidate.resource, stored.resource)) continue;
      if (!snapshotBelongsToOwner(owner, candidate) || candidate.metadata?.generation !== stored.metadata?.generation) return;
      if (!canReplaceSnapshot(latest, candidate)) continue;
      if (canReplaceSnapshot(candidate, latest) && matches(candidate) !== matches(latest)) return;
      latest = candidate;
    }
  }
  return effects.every(effect => coversCommittedEffect(latest, stored.resource, effect)) ? latest : undefined;
}

function acknowledgedOtherSeriesMatches(record: MembershipScopeRecord, stored: readonly ResourceSnapshot[], requests: readonly CommitRequest[]): boolean {
  const target = catalogMembershipTarget(record);
  if (!target) return false;
  const participants = new Set(stored.map(snapshot => snapshot.resource.id));
  const otherSeries = ({ collection, id }: ResourceSnapshot['resource']) => collection === 'series' && !participants.has(id);
  const refs = target.refs, chosenSeries = target.destination?.resource.id ?? target.sources[0].resource.id;
  for (const request of requests) {
    if (request.owner !== record.owner || request.state !== 'acknowledged' || request.result?.kind !== 'acknowledged') continue;
    const snapshots = [request.result.snapshot, ...(request.result.relatedSnapshots ?? [])];
    if ((!stored.some(row => equalValues(request.baseline.resource, row.resource)) && mayChangeChosenMembership(request, chosenSeries, refs))
      || snapshots.some(snapshot => otherSeries(snapshot.resource)
        && (!snapshotBelongsToOwner(record.owner, snapshot) || holds(snapshot.value, refs).length))
      || request.result.affected?.some(effect => otherSeries(effect.resource)
        && !snapshots.some(snapshot => coversCommittedEffect(snapshot, effect.resource, effect.metadata)))) return false;
  }
  return true;
}

/** A related reply may be durable before the request projection or the shared cache sees it. */
export function membershipProofStillHolds(record: MembershipScopeRecord, stored: readonly ResourceSnapshot[], requests: readonly CommitRequest[],
  proof?: SeriesCatalogProof): boolean {
  if (waitsForRelatedMembership(record, requests)) return false;
  if (!proof) {
    const [snapshot] = stored;
    if (stored.length !== 1 || !equalValues(snapshot.resource, directMembershipProofTarget(record)) || !snapshotBelongsToOwner(record.owner, snapshot)
      || !matchesReorderCapture(record, requests.find(request => request.id === record.requestIds[0]))) return false;
    const matches = (candidate: ResourceSnapshot) => singleSeriesProofMatches(record, candidate);
    const latest = latestAcknowledgedSeries(record.owner, snapshot, requests, matches);
    return Boolean(latest && matches(latest));
  }
  if (!catalogMembershipMatches(record, proof, stored) || !acknowledgedOtherSeriesMatches(record, stored, requests)) return false;
  const members = catalogMemberKeys(proof);
  const latest = stored.map(snapshot => latestAcknowledgedSeries(record.owner, snapshot, requests,
    candidate => catalogPlacement(candidate, members, snapshot.resource.id === proof.destination?.resource.id)));
  return latest.every((row): row is ResourceSnapshot => Boolean(row)) && catalogMembershipMatches(record, proof, latest);
}

/**
 * An «add to series» whose members were in no series when it opened: it changes its target alone,
 * so one read of that series proves it — no reads of several series to stitch together (Codex
 * review 2026-12-02, round 2). The owner's case: a sermon with no series added to «Похороны».
 */
export function settlesOnTargetAlone(record: MembershipScopeRecord): boolean {
  const action = record.action;
  // One request, opened on confirmed copies only: a queued predecessor's projection can hide series
  // that still hold the member, and its removal witnesses add requests (Codex review 2026-12-02, round 4).
  return action?.kind === 'assign' && !record.creation && action.position === undefined && record.requestIds.length === 1
    && record.pins.every(pin => !pin.predecessor && !pin.predecessorRemovals?.length && !pin.predecessorReorderQueueId)
    && assignmentSeries(record).length === 1;
}

/** Cancelling this action stops only its own requests: no later Save was built on it. */
export function membershipActionStandsAlone(record: MembershipScopeRecord, requests: readonly CommitRequest[]): boolean {
  const owned = requests.filter(request => request.owner === record.owner);
  return cancellationScope(owned, '', record.requestIds).every(request => record.requestIds.includes(request.id));
}
