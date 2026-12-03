import { readManualScopeIdentity } from './editorIdentity';
import { diffFields, equalValues } from './protocol';
import { canReplaceSnapshot } from './snapshotFreshness';

import type { CommitRequest } from './commits';
import type { StoredManualScope } from './manualScopes.client';
import type { ResourceSnapshot } from './types';

export function isSermonHeaderTextField(slot: string): slot is 'title' | 'verse' {
  return slot === 'title' || slot === 'verse';
}

/** The direct choice covers only an exact, closed Save of one header field. */
export function closedSermonHeaderSave(source: StoredManualScope, request: CommitRequest | undefined) {
  const { record } = source;
  const scope = readManualScopeIdentity(source.scopeId);
  const field = source.slot;
  const text = record.stage[0]?.exists ? record.stage[0].value : undefined;
  const generation = record.baseline.metadata?.generation;
  if (!request || !source.recoveryVersion || !generation || typeof text !== 'string' || record.resource.collection !== 'sermons'
    || !scope || !isSermonHeaderTextField(field) || scope.slot !== field || scope.parentEditorId !== source.parentEditorId
    || record.owner !== source.owner || record.scopeId !== source.scopeId || record.active || record.recoverySources?.length
    || !equalValues(record.selection, [[field]]) || !equalValues(record.stage, record.savedSelection)
    || request.id !== record.predecessor?.id || !equalValues(source.commitReferences, [request.id])
    || request.editorId !== source.scopeId || request.owner !== source.owner || request.editGeneration !== record.savedGeneration
    || request.atomic || request.predecessor || request.unfinalized.length || !request.initialized
    || (request.state !== 'refused' && request.state !== 'conflict')
    || request.result?.kind !== request.state || request.result.operationId !== request.id
    || !equalValues(request.baseline.resource, record.resource) || request.baseline.metadata?.generation !== generation
    || !request.baseline.value || !request.value || text !== request.value[field]
    || !equalValues(request.value, record.predecessor.value)) return;
  const command = request.command;
  if (command?.kind !== 'update' || command.owner !== source.owner || command.generation !== generation
    || command.operationId !== request.id || command.dependsOn.length || !equalValues(command.resource, record.resource)) return;
  const reachesField = ({ path }: { path: readonly string[] }) => equalValues(path, [field]);
  const fieldOrTimestamp = ({ path }: { path: readonly string[] }) => reachesField({ path }) || equalValues(path, ['updatedAt']);
  const changes = diffFields(request.baseline.value, request.value);
  if (!changes.every(fieldOrTimestamp) || !changes.some(reachesField) || !command.changes.every(fieldOrTimestamp)) return;
  const sentField = command.changes.filter(reachesField);
  if (sentField.length !== 1 || !equalValues(sentField[0].after, { exists: true, value: text })
    || (request.result.kind === 'conflict' && !request.result.conflicts.every(reachesField))) return;
  return { request, field, text, generation };
}

export function serverMatchesClosedSermonHeader(source: StoredManualScope, proof: NonNullable<ReturnType<typeof closedSermonHeaderSave>>,
  snapshot: ResourceSnapshot | null | undefined): snapshot is ResourceSnapshot {
  return Boolean(snapshot?.metadata && !snapshot.metadata.deleted && snapshot.metadata.generation === proof.generation
    && snapshot.metadata.revision >= (proof.request.baseline.metadata?.revision ?? 0)
    && equalValues(snapshot.resource, source.record.resource) && snapshot.value?.userId === source.owner && snapshot.value[proof.field] === proof.text);
}

export function latestMatchingSermonHeader(source: StoredManualScope, proof: NonNullable<ReturnType<typeof closedSermonHeaderSave>>,
  saved: ResourceSnapshot, observed: readonly (ResourceSnapshot | null | undefined)[]): ResourceSnapshot | undefined {
  let newest = saved;
  for (const candidate of observed) {
    if (!candidate?.metadata) continue;
    if (candidate.metadata.generation !== proof.generation) return;
    if (!canReplaceSnapshot(newest, candidate)) continue;
    if (candidate.metadata.revision === newest.metadata?.revision && candidate.value?.[proof.field] !== newest.value?.[proof.field]) return;
    newest = candidate;
  }
  return serverMatchesClosedSermonHeader(source, proof, newest) ? newest : undefined;
}
