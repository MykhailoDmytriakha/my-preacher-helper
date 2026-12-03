import { readManualScopeIdentity } from './editorIdentity';
import { diffFields, equalValues, readField } from './protocol';
import { canReplaceSnapshot } from './snapshotFreshness';

import type { CommitRequest } from './commits';
import type { ManualPath } from './manualScope';
import type { StoredManualScope } from './manualScopes.client';
import type { FieldChange, ResourceRef, ResourceSnapshot } from './types';

const SERIES_TEXT_FIELDS = ['bookOrTopic', 'description'];
const SERIES_TEXT_COMMAND_KEYS = new Set(['protocol', 'kind', 'operationId', 'owner', 'resource',
  'generation', 'dependsOn', 'changes', 'seriesFieldActions']);

export function canCheckClosedManualSave(resource: ResourceRef, slot: string, selection: readonly ManualPath[]): boolean {
  if (resource.collection === 'sermons') {
    return (slot === 'title' || slot === 'verse') && equalValues(selection, [[slot]]);
  }
  return resource.collection === 'series' && slot === 'series-metadata'
    && SERIES_TEXT_FIELDS.every(field => selection.some(path => equalValues(path, [field])));
}

/** Prove only the fields written by the same closed Save, without any later input or separate action. */
export function closedManualSave(source: StoredManualScope, request: CommitRequest | undefined) {
  const { record } = source;
  const scope = readManualScopeIdentity(source.scopeId);
  const generation = record.baseline.metadata?.generation;
  if (!request || !source.recoveryVersion || !generation || !canCheckClosedManualSave(record.resource, source.slot, record.selection)
    || !scope || scope.slot !== source.slot || scope.parentEditorId !== source.parentEditorId
    || record.owner !== source.owner || record.scopeId !== source.scopeId || record.active || record.recoverySources?.length
    || !equalValues(record.stage, record.savedSelection)
    || request.id !== record.predecessor?.id || !equalValues(source.commitReferences, [request.id])
    || request.editorId !== source.scopeId || request.owner !== source.owner || request.editGeneration !== record.savedGeneration
    || request.atomic || request.predecessor || request.unfinalized.length || !request.initialized
    || (request.state !== 'refused' && request.state !== 'conflict')
    || request.result?.kind !== request.state || request.result.operationId !== request.id
    || !equalValues(request.baseline.resource, record.resource) || request.baseline.metadata?.generation !== generation
    || !request.baseline.value || !request.value || !equalValues(request.value, record.predecessor.value)) return;
  const command = request.command;
  if (command?.kind !== 'update' || command.owner !== source.owner || command.generation !== generation
    || command.operationId !== request.id || command.dependsOn.length || !equalValues(command.resource, record.resource)) return;
  const series = record.resource.collection === 'series';
  const allowed = series ? SERIES_TEXT_FIELDS : [source.slot];
  const authored = ({ path }: FieldChange) => !equalValues(path, ['updatedAt']);
  const changes = diffFields(request.baseline.value, request.value).filter(authored);
  const submitted = command.changes.filter(authored);
  const reaches = (paths: readonly FieldChange[], path: readonly string[]) => paths.filter(change => equalValues(change.path, path));
  const exact = changes.every(change => {
    const [field] = change.path;
    const selected = record.selection.findIndex(path => equalValues(path, change.path));
    const sent = reaches(submitted, change.path);
    return change.path.length === 1 && allowed.includes(field) && selected >= 0
      && equalValues(record.stage[selected], change.after)
      && (change.after.exists ? typeof change.after.value === 'string' : series && field === 'description')
      && sent.length === 1 && equalValues(sent[0].after, change.after);
  });
  if (!changes.length || changes.length !== submitted.length || !exact
    || (series && (Object.entries(command).some(([key, value]) => value !== undefined && !SERIES_TEXT_COMMAND_KEYS.has(key))
      || Object.keys(command.seriesFieldActions ?? {}).some(field => reaches(changes, [field]).length !== 1)))
    || (request.result.kind === 'conflict' && !request.result.conflicts.every(item => reaches(changes, item.path).length === 1))) return;
  return { request, changes, generation, value: request.value };
}

type Proof = NonNullable<ReturnType<typeof closedManualSave>>;

export function serverMatchesClosedManualSave(source: StoredManualScope, proof: Proof,
  snapshot: ResourceSnapshot | null | undefined): snapshot is ResourceSnapshot {
  const value = snapshot?.value;
  return Boolean(snapshot?.metadata && !snapshot.metadata.deleted && snapshot.metadata.generation === proof.generation
    && snapshot.metadata.revision >= (proof.request.baseline.metadata?.revision ?? 0)
    && equalValues(snapshot.resource, source.record.resource) && value?.userId === source.owner
    && proof.changes.every(change => equalValues(readField(value, change.path), change.after)));
}

export function latestMatchingManualSave(source: StoredManualScope, proof: Proof,
  saved: ResourceSnapshot, observed: readonly (ResourceSnapshot | null | undefined)[]): ResourceSnapshot | undefined {
  let newest = saved;
  for (const candidate of observed) {
    if (!candidate?.metadata) continue;
    if (candidate.metadata.generation !== proof.generation) return;
    if (!canReplaceSnapshot(newest, candidate)) continue;
    if (candidate.metadata.revision === newest.metadata?.revision && proof.changes.some(({ path }) =>
      !equalValues(readField(candidate.value ?? {}, path), readField(newest.value ?? {}, path)))) return;
    newest = candidate;
  }
  return serverMatchesClosedManualSave(source, proof, newest) ? newest : undefined;
}
