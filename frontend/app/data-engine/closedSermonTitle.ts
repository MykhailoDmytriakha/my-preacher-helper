import { readManualScopeIdentity } from './editorIdentity';
import { diffFields, equalValues } from './protocol';
import { canReplaceSnapshot } from './snapshotFreshness';

import type { CommitRequest } from './commits';
import type { StoredManualScope } from './manualScopes.client';
import type { ResourceSnapshot } from './types';

/** The direct choice covers only an exact, closed title Save with no additional words or actions. */
export function closedSermonTitleSave(source: StoredManualScope, request: CommitRequest | undefined) {
  const { record } = source;
  const scope = readManualScopeIdentity(source.scopeId);
  const title = record.stage[0]?.exists ? record.stage[0].value : undefined;
  const generation = record.baseline.metadata?.generation;
  if (!request || !source.recoveryVersion || !generation || typeof title !== 'string' || record.resource.collection !== 'sermons'
    || !scope || scope.slot !== 'title' || source.slot !== 'title' || scope.parentEditorId !== source.parentEditorId
    || record.owner !== source.owner || record.scopeId !== source.scopeId || record.active || record.recoverySources?.length
    || !equalValues(record.selection, [['title']]) || !equalValues(record.stage, record.savedSelection)
    || request.id !== record.predecessor?.id || !equalValues(source.commitReferences, [request.id])
    || request.editorId !== source.scopeId || request.owner !== source.owner || request.editGeneration !== record.savedGeneration
    || request.atomic || request.predecessor || request.unfinalized.length || !request.initialized
    || (request.state !== 'refused' && request.state !== 'conflict')
    || request.result?.kind !== request.state || request.result.operationId !== request.id
    || !equalValues(request.baseline.resource, record.resource) || request.baseline.metadata?.generation !== generation
    || !request.baseline.value || !request.value || title !== request.value.title
    || !equalValues(request.value, record.predecessor.value)) return;
  const command = request.command;
  if (command?.kind !== 'update' || command.owner !== source.owner || command.generation !== generation
    || command.operationId !== request.id || command.dependsOn.length || !equalValues(command.resource, record.resource)) return;
  const reachesTitle = ({ path }: { path: readonly string[] }) => equalValues(path, ['title']);
  const titleOrTimestamp = ({ path }: { path: readonly string[] }) => reachesTitle({ path }) || equalValues(path, ['updatedAt']);
  const changes = diffFields(request.baseline.value, request.value);
  if (!changes.every(titleOrTimestamp) || !changes.some(reachesTitle) || !command.changes.every(titleOrTimestamp)) return;
  const sentTitle = command.changes.filter(reachesTitle);
  if (sentTitle.length !== 1 || !equalValues(sentTitle[0].after, { exists: true, value: title })
    || (request.result.kind === 'conflict' && !request.result.conflicts.every(reachesTitle))) return;
  return { request, title, generation };
}

export function serverMatchesClosedSermonTitle(source: StoredManualScope, proof: NonNullable<ReturnType<typeof closedSermonTitleSave>>,
  snapshot: ResourceSnapshot | null | undefined): snapshot is ResourceSnapshot {
  return Boolean(snapshot?.metadata && !snapshot.metadata.deleted && snapshot.metadata.generation === proof.generation
    && snapshot.metadata.revision >= (proof.request.baseline.metadata?.revision ?? 0)
    && equalValues(snapshot.resource, source.record.resource) && snapshot.value?.userId === source.owner && snapshot.value.title === proof.title);
}

export function latestMatchingSermonTitle(source: StoredManualScope, proof: NonNullable<ReturnType<typeof closedSermonTitleSave>>,
  saved: ResourceSnapshot, observed: readonly (ResourceSnapshot | null | undefined)[]): ResourceSnapshot | undefined {
  let newest = saved;
  for (const candidate of observed) {
    if (!candidate?.metadata) continue;
    if (candidate.metadata.generation !== proof.generation) return;
    if (!canReplaceSnapshot(newest, candidate)) continue;
    if (candidate.metadata.revision === newest.metadata?.revision && candidate.value?.title !== newest.value?.title) return;
    newest = candidate;
  }
  return serverMatchesClosedSermonTitle(source, proof, newest) ? newest : undefined;
}
