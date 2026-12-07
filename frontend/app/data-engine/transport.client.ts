'use client';

import { z } from 'zod';

import { requestOwnerJson } from '@/services/ownerHttpTransport.client';
import { newClientId } from '@/utils/clientId';
import { clockWitnessStartsAt, MAX_CLOCK_ROUND_TRIP_MS } from '@/utils/clockRoundTrip';
import { knockNow } from '@/utils/connectivityKnock';
import { resolveOwnerUid } from '@/utils/queryKeys';

import { ACTION_CLOCK_HEADER, CLOCK_WITNESS_HEADER, DEVICE_CLOCK_HEADER, isClockTime, provisionalCaptureWallMs, readsDocumentActionClock, usesActionClock } from './actionClock';
import { actionClock } from './actionClock.client';
import { hardQuestionCommandCapability } from './hardQuestionEvidence';
import { copyJsonValue } from './jsonValue';
import { isOccasionTopicDeletion, occasionTopicDeletionProofMatches } from './occasionTopicDeletion';
import { equalValues, getResourcePolicy, isValidIdentifier, MAX_RELATION_RESOURCES } from './protocol';
import { coversCommittedEffect } from './snapshotFreshness';
import { validStudyNoteReferenceAliases } from './studyNoteReferenceMerge';

import type { CollectionChanges, CollectionPage, CollectionTransport, CommandResult, DataCommand, EngineTransport, Json, ResourceSnapshot, StudyNoteReferenceAlias } from './types';

/** Any JSON value, copied; see `copyJsonValue` for why this is not a recursive union. */
export const json = z.unknown().transform((value, context) => {
  // An infinite number is reported and the parse goes on, as the number check did; anything else that is no
  // JSON value refuses at once whatever holds it, as the failed union did.
  const copied = copyJsonValue(value, (path, infiniteNumber) => context.addIssue(infiniteNumber
    ? { code: z.ZodIssueCode.not_finite, message: 'Number must be finite', path }
    : { code: z.ZodIssueCode.custom, message: 'Not a JSON value', path, fatal: true }));
  return copied === undefined ? z.NEVER : copied;
}) as unknown as z.ZodType<Json>;
const resourceSchema = z.object({ collection: z.string(), id: z.string() });
const metadataSchema = z.object({ protocol: z.literal(1), generation: z.string().min(1), revision: z.number().int().safe().positive(), deleted: z.boolean(), operationId: z.string().refine(isValidIdentifier).optional(),
  shareRevocation: z.string().refine(isValidIdentifier).optional(),
  studyNoteReferenceAliases: z.custom<StudyNoteReferenceAlias[]>(value => validStudyNoteReferenceAliases(value, isValidIdentifier)).optional() });
const field = z.object({ exists: z.boolean(), value: json.optional() });
export const snapshotSchema: z.ZodType<ResourceSnapshot> = z.object({
  resource: resourceSchema,
  value: z.record(json).nullable(),
  metadata: metadataSchema.nullable(),
}).refine((snapshot) => !snapshot.metadata || (snapshot.metadata.deleted === (snapshot.value === null)), 'Inconsistent deletion metadata');
const seriesSelection = z.object({ id: z.string().refine(isValidIdentifier), generation: z.string().refine(isValidIdentifier).nullable(), label: z.string() });
const seriesComparison = z.object({
  ref: z.object({ type: z.enum(['sermon', 'group']), refId: z.string().refine(isValidIdentifier) }),
  label: z.string(), proposed: seriesSelection.nullable(), stored: seriesSelection.nullable(),
});
const serviceOrderAnchor = z.object({
  id: z.string().refine(isValidIdentifier), generation: z.string().refine(isValidIdentifier).nullable(), title: z.string().optional(),
});
const serviceOrderGap = z.object({ previous: serviceOrderAnchor.nullable(), next: serviceOrderAnchor.nullable() });
export const serviceOrderPlacementComparison = z.object({
  step: z.object({ id: z.string().refine(isValidIdentifier), title: z.string().optional() }).optional(),
  mine: serviceOrderGap, saved: serviceOrderGap.nullable(), available: z.boolean(),
});
const resultSchema: z.ZodType<CommandResult> = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('acknowledged'), operationId: z.string(), snapshot: snapshotSchema, committed: metadataSchema.optional(),
    affected: z.array(z.object({ resource: resourceSchema, metadata: metadataSchema })).optional(),
    relatedSnapshots: z.array(snapshotSchema).optional() }),
  z.object({ kind: z.literal('conflict'), operationId: z.string(), snapshot: snapshotSchema, conflicts: z.array(z.object({ path: z.array(z.string()), code: z.string().optional(), base: field, mine: field, theirs: field, outlineSubpointIds: z.array(z.string().refine(isValidIdentifier)).max(32).optional(),
    orderedOutlineSubpoints: z.array(z.object({ id: z.string().refine(isValidIdentifier), side: z.enum(['local', 'remote']) })).max(32).optional(), studyNoteReferenceOpening: field.optional(),
    hardQuestionListVersions: z.object({ local: field, remote: field, undecided: z.array(z.string()) }).optional() })),
    serviceOrderPlacementComparison: serviceOrderPlacementComparison.optional() }),
  z.object({ kind: z.literal('deleted'), operationId: z.string(), snapshot: snapshotSchema }),
  z.object({ kind: z.literal('refused'), operationId: z.string(), code: z.string(),
    seriesMembershipComparisons: z.array(seriesComparison).min(1).max(MAX_RELATION_RESOURCES).optional() }),
  z.object({ kind: z.literal('blocked'), operationId: z.string(), dependencies: z.array(z.string()) }),
]).refine(result => result.kind !== 'acknowledged' || !result.committed || Boolean(
  coversCommittedEffect(result.snapshot, result.snapshot.resource, result.committed)
  && result.committed.operationId === result.operationId
), 'Inconsistent committed effect');
const messages = { failed: 'Data engine request failed', timedOut: 'Data engine request timed out', unavailable: 'Data engine unavailable' };
const version = z.number().int().safe().nonnegative();
const pageSchema: z.ZodType<CollectionPage> = z.object({
  snapshots: z.array(snapshotSchema).max(100), nextCursor: z.string().refine(isValidIdentifier).nullable(), version, legacyOpen: z.boolean().optional(),
});
const changesSchema: z.ZodType<CollectionChanges> = z.object({
  snapshots: z.array(snapshotSchema).max(100), cursor: version, version, hasMore: z.boolean(), resetRequired: z.boolean().optional(), legacyOpen: z.boolean().optional(),
});

function assertOwner(owner: string): void {
  if (!owner || resolveOwnerUid() !== owner) throw Object.assign(new Error('Account changed'), { code: 'unauthenticated' });
}

function parse<T>(schema: z.ZodType<T>, value: unknown): T {
  const result = schema.safeParse(value);
  if (!result.success) throw Object.assign(new Error('Invalid data engine response'), { code: 'data-loss' });
  return result.data;
}

function collectionQuery(collection: string, options: { limit?: number; cursor?: string } = {}): string {
  if (!getResourcePolicy(collection).allowed || collection === '_dataEngineHeads' || (options.limit !== undefined
    && (!Number.isInteger(options.limit) || options.limit < 1 || options.limit > 100))
    || (options.cursor !== undefined && !isValidIdentifier(options.cursor))) {
    throw Object.assign(new Error('Invalid collection request'), { code: 'invalid-argument' });
  }
  const parameters = new URLSearchParams();
  if (options.limit !== undefined) parameters.set('limit', String(options.limit));
  if (options.cursor !== undefined) parameters.set('cursor', options.cursor);
  return parameters.toString();
}

function validateCollectionSnapshots(owner: string, collection: string, snapshots: ResourceSnapshot[]): void {
  const policy = getResourcePolicy(collection);
  const ids = new Set<string>();
  for (const snapshot of snapshots) {
    if (snapshot.resource.collection !== collection || !isValidIdentifier(snapshot.resource.id)
      || ids.has(snapshot.resource.id) || (policy.ownerField === 'id' && snapshot.resource.id !== owner)
      || (policy.ownerField !== 'id' && snapshot.value !== null && snapshot.value[policy.ownerField] !== owner)) {
      throw Object.assign(new Error('Mismatched collection response'), { code: 'data-loss' });
    }
    ids.add(snapshot.resource.id);
  }
}

type AcknowledgedResult = Extract<CommandResult, { kind: 'acknowledged' }>;

function validateRelatedSnapshots(command: DataCommand, result: AcknowledgedResult): void {
  const related = result.relatedSnapshots, affected = result.affected ?? [];
  const validProof = isOccasionTopicDeletion(command)
    ? occasionTopicDeletionProofMatches(command, result)
    : affected.length < MAX_RELATION_RESOURCES && (related?.length ?? 0) < MAX_RELATION_RESOURCES;
  const mismatch = () => Object.assign(new Error('Mismatched related acknowledgement'), { code: 'data-loss' });
  if (!validProof) throw mismatch();
  if (!related) return; // Compact replies can carry proofs without the related snapshots.
  const identityOf = ({ collection, id }: ResourceSnapshot['resource']) => JSON.stringify([collection, id]);
  const copies = new Map(related.map(snapshot => [identityOf(snapshot.resource), snapshot]));
  const proofs = new Set(affected.map(effect => identityOf(effect.resource)));
  if (copies.size !== related.length || proofs.size !== affected.length || related.length !== affected.length) throw mismatch();
  for (const effect of affected) {
    const snapshot = copies.get(identityOf(effect.resource));
    if (effect.metadata.operationId !== result.operationId || !snapshot || !coversCommittedEffect(snapshot, effect.resource, effect.metadata)
      || identityOf(effect.resource) === identityOf(result.snapshot.resource)) throw mismatch();
    try { validateCollectionSnapshots(command.owner, snapshot.resource.collection, [snapshot]); }
    catch { throw Object.assign(new Error('Mismatched related acknowledgement owner or resource'), { code: 'data-loss' }); }
  }
}

function validateSeriesComparisons(command: DataCommand, result: Extract<CommandResult, { kind: 'refused' }>): void {
  const comparisons = result.seriesMembershipComparisons;
  if (!comparisons) return;
  const mismatch = () => Object.assign(new Error('Mismatched series comparison'), { code: 'data-loss' });
  if (result.code !== 'membership-already-assigned' || command.kind !== 'relation' || command.relation !== 'series-membership') throw mismatch();
  const intended = new Map<string, { id: string; generation: string | null } | null>();
  for (const edit of command.edits) {
    for (const { type, refId } of edit.membership?.removed ?? []) {
      const key = type + ':' + refId;
      if (!intended.has(key)) intended.set(key, null);
    }
    for (const { type, refId } of edit.membership?.added ?? []) intended.set(type + ':' + refId, { id: edit.resource.id, generation: edit.generation });
  }
  for (const { ref, proposed } of comparisons) {
    const key = ref.type + ':' + ref.refId;
    const selected = intended.get(key);
    if (selected === undefined || selected?.id !== proposed?.id || selected?.generation !== proposed?.generation) throw mismatch();
    intended.delete(key);
  }
}

function receiveClock(probe: ReturnType<typeof actionClock.begin> | undefined, owner: string, value: unknown): void {
  if (!probe || !value || typeof value !== 'object' || !('actionClock' in value)) return;
  const echo = value.actionClock;
  if (echo && typeof echo === 'object' && 'challenge' in echo && echo.challenge === probe.challenge
    && 'serverMs' in echo && isClockTime(echo.serverMs)) probe.receive(owner, echo.serverMs);
}

export function createHttpEngineTransport(clock: Pick<typeof actionClock, 'begin'> & Partial<Pick<typeof actionClock, 'deliveryWitness'>> = actionClock): EngineTransport & CollectionTransport {
  let clockCheck: { wait: Promise<void>; capturedWallMs: number } | undefined;
  function waitForClock(capturedWallMs: number, deadline: number, hasFreshWitness: () => boolean): Promise<void> {
    if (clockCheck) {
      const pending = clockCheck;
      if (pending.capturedWallMs >= capturedWallMs) return pending.wait;
      return pending.wait.then(() => {
        if (clockCheck !== pending && performance.now() < deadline && !hasFreshWitness()) {
          return waitForClock(capturedWallMs, deadline, hasFreshWitness);
        }
      });
    }
    const wait = new Promise<void>(resolve => {
      const timer = setTimeout(resolve, Math.max(0, deadline - performance.now()));
      // Share the bounded wait while this probe is still in flight, even after the deadline.
      void Promise.resolve().then(() => knockNow({ capturedWallMs, deadline })).catch(() => {}).finally(() => {
        clearTimeout(timer);
        clockCheck = undefined;
        resolve();
      });
    });
    clockCheck = { wait, capturedWallMs };
    return wait;
  }
  return {
    async send(command) {
      assertOwner(command.owner);
      const query = command.kind === 'relation' && command.relation === 'share-link-revoke' ? '?shareNoteReceipt=1' : '';
      const stamps = command.provisionalActionTimes;
      const provisional = Boolean(stamps?.length);
      const capturedWallMs = stamps?.reduce((latest, { stamp }) => Math.max(latest, provisionalCaptureWallMs(stamp)), 0) ?? 0;
      const freshWitness = () => {
        const witness = clock.deliveryWitness?.(command.owner);
        // Admission compares against the start of the round trip, including its rounding margin.
        if (witness && witness.wallMs > capturedWallMs && capturedWallMs <= clockWitnessStartsAt(witness)) return witness;
      };
      let witness = provisional ? freshWitness() : undefined;
      if (provisional && !witness) {
        await waitForClock(capturedWallMs, performance.now() + MAX_CLOCK_ROUND_TRIP_MS, () => Boolean(freshWitness()));
        assertOwner(command.owner);
        witness = freshWitness();
      }
      const headers = provisional ? { [DEVICE_CLOCK_HEADER]: String(Date.now()), ...(witness && {
        [CLOCK_WITNESS_HEADER]: [witness.wallMs, witness.offsetMs, witness.marginMs].join(':'),
      }) } : undefined;
      const capability = hardQuestionCommandCapability(command);
      const endpoint = capability ? `/api/data-engine/commands/${capability}` : '/api/data-engine/commands' + query;
      const { status, value } = await requestOwnerJson<unknown>(endpoint, {
        method: 'POST', payload: command, ...(headers && { headers }), messages, answerStatuses: [409, 413],
      });
      assertOwner(command.owner);
      // The command route rejects 413 before processing: no receipt or write is in doubt.
      if (status === 413) return { kind: 'refused', operationId: command.operationId, code: 'resource-exhausted' };
      const result = parse(resultSchema, value);
      if (result.operationId !== command.operationId || ('snapshot' in result && (
        result.snapshot.resource.collection !== command.resource.collection || result.snapshot.resource.id !== command.resource.id
      ))) throw Object.assign(new Error('Mismatched data engine response'), { code: 'data-loss' });
      if (result.kind === 'acknowledged') validateRelatedSnapshots(command, result);
      if (result.kind === 'refused') validateSeriesComparisons(command, result);
      return result;
    },
    async read(owner, resource, options) {
      assertOwner(owner);
      const query = options?.fresh ? new URLSearchParams({ read: newClientId() }).toString() : '';
      const probe = readsDocumentActionClock(resource.collection) ? clock.begin() : undefined;
      const { value } = await requestOwnerJson<unknown>(`/api/data-engine/documents/${encodeURIComponent(resource.collection)}/${encodeURIComponent(resource.id)}` + (query ? '?' + query : ''), { method: 'GET', answerStatuses: [], messages,
        ...(probe && { headers: { [ACTION_CLOCK_HEADER]: probe.challenge } }),
      });
      assertOwner(owner);
      const snapshot = parse(snapshotSchema, value);
      if (snapshot.resource.collection !== resource.collection || snapshot.resource.id !== resource.id) {
        throw Object.assign(new Error('Mismatched data engine response'), { code: 'data-loss' });
      }
      // The same owner rule as a list: another account's document is never this owner's answer,
      // even when a cache on the way (the service worker) hands one back (cross-account entry, BUGS.md).
      validateCollectionSnapshots(owner, resource.collection, [snapshot]);
      receiveClock(probe, owner, value);
      return snapshot;
    },
    async readSeriesRemovalProof(owner, source, member, destination) {
      assertOwner(owner);
      const query = new URLSearchParams({ source: source.id, read: newClientId(), ...(destination && { destination: destination.id }) });
      const endpoint = `/api/data-engine/documents/${encodeURIComponent(member.collection)}/${encodeURIComponent(member.id)}/series-removal-proof?${query}`;
      const { value, status } = await requestOwnerJson<unknown>(endpoint, { method: 'GET', answerStatuses: [404], messages });
      assertOwner(owner);
      if (value === null || status === 404) return null;
      const proof = parse(z.object({ stored: snapshotSchema, destination: snapshotSchema.optional(),
        member: resourceSchema, catalogVersion: z.number().int().safe().nonnegative() }), value);
      if (proof.member.collection !== member.collection || proof.member.id !== member.id
        || proof.stored.resource.collection !== source.collection || proof.stored.resource.id !== source.id
        || (destination ? proof.destination?.resource.id !== destination.id : Boolean(proof.destination))) {
        throw Object.assign(new Error('Mismatched series membership proof'), { code: 'data-loss' });
      }
      validateCollectionSnapshots(owner, 'series', proof.destination ? [proof.stored, proof.destination] : [proof.stored]);
      return proof;
    },
    async readSeriesCatalogProof(owner, sources, members, destination) {
      assertOwner(owner);
      const [source, ...otherSources] = sources;
      const route = source ?? destination;
      const endpoint = `/api/data-engine/documents/${encodeURIComponent(route.collection)}/${encodeURIComponent(route.id)}/series-removal-proof`;
      const { value, status } = await requestOwnerJson<unknown>(endpoint, {
        method: 'POST', payload: { members, ...(source && { destination: destination.id }),
          ...(otherSources.length && { otherSources: otherSources.map(resource => resource.id) }) }, answerStatuses: [404, 405], messages,
      });
      assertOwner(owner);
      if (value === null || status === 404 || status === 405) return null;
      const proof = parse(z.object({ sources: z.array(snapshotSchema).length(sources.length), destination: snapshotSchema,
        members: z.array(resourceSchema).length(members.length), catalogVersion: version }), value);
      if (!equalValues(proof.members, members) || !equalValues(proof.sources.map(snapshot => snapshot.resource), sources)
        || !equalValues(proof.destination.resource, destination)) {
        throw Object.assign(new Error('Mismatched series membership proof'), { code: 'data-loss' });
      }
      validateCollectionSnapshots(owner, 'series', [...proof.sources, proof.destination]);
      return proof;
    },
    async list(owner, collection, options) {
      assertOwner(owner);
      const query = collectionQuery(collection, options);
      const probe = usesActionClock(collection) ? clock.begin() : undefined;
      const { value } = await requestOwnerJson<unknown>(`/api/data-engine/collections/${encodeURIComponent(collection)}${query ? `?${query}` : ''}`, { method: 'GET', answerStatuses: [], messages,
        ...(probe && { headers: { [ACTION_CLOCK_HEADER]: probe.challenge } }),
      });
      assertOwner(owner);
      const page = parse(pageSchema, value);
      validateCollectionSnapshots(owner, collection, page.snapshots);
      receiveClock(probe, owner, value);
      return page;
    },
    async changes(owner, collection, after, options) {
      assertOwner(owner);
      const query = collectionQuery(collection, options);
      if (!Number.isSafeInteger(after) || after < 0) throw Object.assign(new Error('Invalid collection cursor'), { code: 'invalid-argument' });
      // The feed is the only read of a device that already holds its list: take the server-time sample here too.
      const probe = usesActionClock(collection) ? clock.begin() : undefined;
      const { value } = await requestOwnerJson<unknown>(`/api/data-engine/changes/${encodeURIComponent(collection)}?after=${after}${query ? `&${query}` : ''}`, { method: 'GET', answerStatuses: [], messages,
        ...(probe && { headers: { [ACTION_CLOCK_HEADER]: probe.challenge } }),
      });
      assertOwner(owner);
      const changes = parse(changesSchema, value);
      validateCollectionSnapshots(owner, collection, changes.snapshots);
      receiveClock(probe, owner, value);
      return changes;
    },
  };
}
