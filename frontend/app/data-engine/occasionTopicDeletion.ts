import { serializeContent } from '@/utils/contentFingerprint';

import type { CommitRequest } from './commits';
import type { DataCommand, DocumentData, JournalEntry, ResourceSnapshot } from './types';

export const OCCASION_TOPIC_PLACES_CHANGED = 'occasion-topic-places-changed';

export function occasionPlaceDeletionOpening(value: DocumentData): string {
  return serializeContent({ createdAt: value.createdAt, ref: value.ref, refs: value.refs });
}

export function isOccasionTopicDeletion(command: DataCommand): command is Extract<DataCommand, { relation: 'occasion-topic-delete' }> {
  return command.kind === 'relation' && command.relation === 'occasion-topic-delete' && command.resource.collection === 'occasionTopics';
}

export function occasionTopicDeletionFailed(entry: JournalEntry): boolean {
  return entry.state === 'refused' || entry.state === 'conflict';
}

export type OccasionTopicDeletionState = { operationId: string; phase: 'pending' | 'failed'; code?: string };

export function occasionDeletionState(entry: JournalEntry): OccasionTopicDeletionState {
  return { operationId: entry.command.operationId, phase: occasionTopicDeletionFailed(entry) ? 'failed' : 'pending',
    ...(entry.result?.kind === 'refused' && { code: entry.result.code }) };
}

/** An accepted deletion projects both collections from the very same journal receipt. */
export function occasionDeletionSnapshots(entry: JournalEntry, collection: string): ResourceSnapshot[] {
  const { command, result } = entry;
  if (!isOccasionTopicDeletion(command) || result?.kind !== 'acknowledged') return [];
  if (collection === 'occasionTopics') return [result.snapshot];
  if (collection !== 'occasionPlaces') return [];
  const expected = new Set(command.places.map(place => place.id));
  const belongs = (resource: ResourceSnapshot['resource']) => resource.collection === collection && expected.has(resource.id);
  // The deletion proof gives the full value of a tombstone. If the server supplied a newer
  // related snapshot, it may still replace the proof via the usual freshness comparison.
  const deleted = (result.affected ?? []).filter(effect => belongs(effect.resource) && effect.metadata.deleted)
    .map(effect => ({ ...effect, value: null }));
  return [...deleted, ...(result.relatedSnapshots ?? []).filter(snapshot => belongs(snapshot.resource))];
}

/** A topic can keep a saved local name before the server sees that version. */
export function pendingOccasionTopicOpening(owner: string, id: string, shownName: string, requests: readonly CommitRequest[]) {
  const pending = requests.filter(request => request.owner === owner && request.baseline.resource.collection === 'occasionTopics'
    && request.baseline.resource.id === id && (request.state === 'queued' || request.state === 'prepared'));
  const predecessors = new Set(pending.map(request => request.predecessor));
  const tips = pending.filter(request => !predecessors.has(request.id));
  if (tips.length !== 1) return null;
  const [tip] = tips;
  if (!tip.value || tip.value.name !== shownName || tip.value.userId !== owner) return null;
  const byId = new Map(requests.map(request => [request.id, request]));
  let current = tip;
  const visited = new Set<string>();
  while (current.predecessor && !current.working.metadata) {
    if (visited.has(current.id)) return null;
    visited.add(current.id);
    const prior = byId.get(current.predecessor);
    if (!prior || prior.owner !== owner || prior.baseline.resource.collection !== 'occasionTopics' || prior.baseline.resource.id !== id
      || !prior.value || !['queued', 'prepared', 'acknowledged'].includes(prior.state)) return null;
    current = prior;
  }
  if (current.atomic || current.working.metadata?.deleted || current.baseline.metadata?.deleted) return null;
  const generation = current.working.metadata?.generation ?? current.baseline.metadata?.generation ?? current.id;
  return { baseline: tip.value, generation };
}

/** Pending place writes can change membership even when their card is already hidden. */
export function hasPendingOccasionTopicWrites(command: DataCommand, records: readonly CommitRequest[]): boolean {
  if (!isOccasionTopicDeletion(command)) return false;
  const topicId = command.resource.id;
  const places = new Set(command.places.map(place => place.id));
  return records.some(record => {
    if (record.owner !== command.owner || (record.state !== 'queued' && record.state !== 'prepared')) return false;
    const { collection, id } = record.baseline.resource;
    if (collection === 'occasionTopics') return id === topicId;
    return collection === 'occasionPlaces' && (places.has(id)
      || [record.baseline.value, record.working.value, record.value].some(value => value?.occasionId === topicId));
  });
}
