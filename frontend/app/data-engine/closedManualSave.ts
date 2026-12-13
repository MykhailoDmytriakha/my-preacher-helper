import { preparationSavePathForSlot, preparationVersePath } from '@/utils/preparationFieldValues';

import { isSermonChurch } from './churchFieldValue';
import { closedCalendarSave } from './closedCalendarSave';
import { closedSermonCalendarProof, readClosedSermonCalendarField } from './closedSermonDate';
import { restoreCommandActionTimes } from './commandActionTimes';
import { plainPreachDateSave, PREACH_DATE_SELECTION } from './datedRowAction';
import { capturedDocumentField, documentFieldTargets } from './documentFieldAction';
import { readManualScopeIdentity } from './editorIdentity';
import { writeField } from './fieldValues';
import { diffFields, equalValues, readField } from './protocol';
import { SERIES_FIELD_TARGETS } from './seriesFieldAction';
import { canReplaceSnapshot } from './snapshotFreshness';

import type { ClosedSermonCalendarRow } from './closedSermonDate';
import type { CommitRequest } from './commits';
import type { ManualPath } from './manualScope';
import type { StoredManualScope } from './manualScopes.client';
import type { ConflictDetail, DocumentData, EngineMetadata, FieldChange, ResourceRef, ResourceSnapshot } from './types';

export type ClosedManualField = Pick<FieldChange, 'path' | 'after'> & { calendarRow?: ClosedSermonCalendarRow };

export type ClosedManualDetails = { revision: number; fields: readonly ClosedManualField[] };
export type ClosedManualMatch = Pick<EngineMetadata, 'generation' | 'revision'>;

export function readClosedManualField(value: DocumentData, { path, calendarRow }: ClosedManualField) {
  return calendarRow ? readClosedSermonCalendarField(value.preachDates, calendarRow) : readField(value, path);
}

const SERIES_TEXT_FIELDS = ['bookOrTopic', 'description'];
const UPDATE_COMMAND_KEYS = ['protocol', 'kind', 'operationId', 'owner', 'resource', 'generation', 'dependsOn', 'changes', 'provisionalActionTimes'];
const preparationFields = documentFieldTargets('sermons').filter(target =>
  target.action === 'sermonPreparationTextActions' || target.action === 'sermonThesisFieldActions'
    || target.action === 'sermonGoalTypeAction' || target.action === 'sermonRepeatedWordsAction');
const SERIES_UPDATE_COMMAND_KEYS = new Set([...UPDATE_COMMAND_KEYS, 'seriesFieldActions']);
const PREACH_DATE_EDITOR_COMMAND_KEYS = new Set([...UPDATE_COMMAND_KEYS, 'preachDateAction', 'preachDateFieldActions', 'preachStatusActions', 'sermonTextObservedRevision']);
const SERMON_TEXT_FIELDS = ['title', 'verse'];
const SERMON_METADATA_ACTIONS = [
  ['title', 'sermonTitleAction'], ['verse', 'sermonVerseAction'], ['church', 'sermonChurchAction'], ['preachDates', 'preachDateAction'],
] as const;
const SERMON_METADATA_UPDATE_COMMAND_KEYS = new Set([
  ...UPDATE_COMMAND_KEYS, 'sermonChurchFill', 'sermonTextObservedRevision', ...SERMON_METADATA_ACTIONS.map(([, action]) => action),
]);

export function canCheckClosedManualSave(resource: ResourceRef, slot: string, selection: readonly ManualPath[]): boolean {
  if (resource.collection === 'sermons') {
    const preparation = preparationSavePathForSlot(slot);
    if (preparation) return equalValues(selection, [preparation]);
    if (plainPreachDateSave(slot)) return equalValues(selection, PREACH_DATE_SELECTION);
    return slot === 'sermon-metadata'
      ? SERMON_TEXT_FIELDS.every(field => selection.some(path => equalValues(path, [field])))
      : SERMON_TEXT_FIELDS.includes(slot) && equalValues(selection, [[slot]]);
  }
  return resource.collection === 'series' && slot === 'series-metadata'
    && SERIES_TEXT_FIELDS.every(field => selection.some(path => equalValues(path, [field])));
}

function closedPreachDateEditorSave(action: NonNullable<ReturnType<typeof plainPreachDateSave>>, stage: readonly FieldChange['after'][], changes: FieldChange[], submitted: FieldChange[],
  request: CommitRequest, command: Extract<NonNullable<CommitRequest['command']>, { kind: 'update' }>): ClosedManualField[] | undefined {
  if (!equalValues(changes, submitted)
    || Object.entries(command).some(([key, value]) => value !== undefined && !PREACH_DATE_EDITOR_COMMAND_KEYS.has(key))) return;
  const proof = closedCalendarSave(action, stage, changes, request, command);
  if (!proof?.fields.length
    || (request.result?.kind === 'conflict' && !request.result.conflicts.every(proof.matchesConflict))) return;
  if (command.provisionalActionTimes !== undefined && (restoreCommandActionTimes(command, () => undefined) !== command
    || !command.provisionalActionTimes.every(({ path }) => proof.timePaths.some(allowed => equalValues(path, allowed))))) return;
  return proof.fields;
}

function matchesSeriesMetadataField(change: FieldChange, pairedTitle: boolean): boolean {
  const field = change.path[0];
  if (field === 'theme') return pairedTitle;
  if (field === 'title' && !pairedTitle) return false;
  const policy = SERIES_FIELD_TARGETS.find(target => target.field === field);
  return !!policy && (change.after.exists ? policy.accepts(change.after.value) : 'optional' in policy);
}

type SavedUpdate = Extract<NonNullable<CommitRequest['command']>, { kind: 'update' }>;

function preparationAction(path: readonly string[], after: FieldChange['after'], request: CommitRequest, command: SavedUpdate) {
  // The passage is a document field. Its command carries strings, while nested fields carry FieldValue.
  if (equalValues(path, preparationVersePath)) {
    const verse = request.sermonVerseAction;
    if (!verse || typeof verse.before !== 'string' || typeof verse.after !== 'string' || !verse.after.trim()) return;
    return { action: 'sermonVerseAction', sent: command.sermonVerseAction, timePath: ['sermonVerseAction', 'time'],
      captured: { ...verse, before: { exists: true, value: verse.before }, after: { exists: true, value: verse.after } } };
  }
  const target = preparationFields.find(item => equalValues(item.path, path));
  if (!target || !target.accepts(after.value)) return;
  const { action, field } = target;
  const grouped = action === 'sermonThesisFieldActions' || action === 'sermonPreparationTextActions';
  if (grouped && (Object.keys(command[action] ?? {}).length !== 1 || Object.keys(request[action] ?? {}).length !== 1)) return;
  const sent = action === 'sermonThesisFieldActions' ? command.sermonThesisFieldActions?.[field]
    : action === 'sermonPreparationTextActions' ? command.sermonPreparationTextActions?.[field] : command[action];
  return { action, sent, captured: capturedDocumentField(request, target), timePath: grouped ? [action, field, 'time'] : [action, 'time'] };
}

/** Rebuild the submitted root from just this one field before trusting a match. */
function closedPreparationField(path: readonly string[], stage: readonly FieldChange['after'][], changes: FieldChange[], submitted: FieldChange[],
  request: CommitRequest, command: SavedUpdate): ClosedManualField[] | undefined {
  const [change] = changes, [after] = stage;
  if (!request.baseline.value || changes.length !== 1 || !equalValues(change.path, [path[0]])
    || !equalValues(changes, submitted) || stage.length !== 1 || !after.exists
    || !equalValues(readField(writeField(request.baseline.value, path, after), change.path), change.after)) return;
  const proof = preparationAction(path, after, request, command);
  if (!proof || Object.entries(command).some(([key, value]) => value !== undefined && key !== proof.action && !UPDATE_COMMAND_KEYS.includes(key))) return;
  const { sent, captured, timePath } = proof;
  // A deliberate answer to a comparison has its own semantics, even if the words coincide.
  if (!sent || !captured || ('reviewed' in sent && sent.reviewed) || ('reviewed' in captured && captured.reviewed)
    || sent.predecessorOperationId || captured.predecessorOperationId || sent.observedRevision !== request.baseline.metadata?.revision
    || captured.observedRevision !== sent.observedRevision || !equalValues(captured.after, after)
    || !equalValues(captured.before, readField(request.baseline.value, path))) return;
  if (command.provisionalActionTimes !== undefined && (restoreCommandActionTimes(command, () => undefined) !== command
    || !command.provisionalActionTimes.every(item => equalValues(item.path, timePath)))) return;
  if (request.result?.kind === 'conflict' && !request.result.conflicts.every(detail =>
    equalValues(detail.path, path) && equalValues(detail.mine, after) && equalValues(detail.base, captured.before))) return;
  return [{ path: [...path], after }];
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
  const authored = ({ path }: FieldChange) => !equalValues(path, ['updatedAt']);
  const changes = diffFields(request.baseline.value, request.value).filter(authored);
  const submitted = command.changes.filter(authored);
  const plainDate = plainPreachDateSave(source.slot);
  const preparation = preparationSavePathForSlot(source.slot);
  const compared = preparation ? closedPreparationField(preparation, record.stage, changes, submitted, request, command)
    : plainDate ? closedPreachDateEditorSave(plainDate, record.stage, changes, submitted, request, command)
    : closedDocumentSaveFields(source, request, command, changes, submitted);
  if (compared) return { request, compared, generation, value: request.value };
}

function closedDocumentSaveFields(source: StoredManualScope, request: CommitRequest,
  command: Extract<NonNullable<CommitRequest['command']>, { kind: 'update' }>, changes: FieldChange[], submitted: FieldChange[]): ClosedManualField[] | undefined {
  const { record } = source;
  const series = record.resource.collection === 'series';
  const sermonMetadata = source.slot === 'sermon-metadata';
  const reaches = (paths: readonly FieldChange[], path: readonly string[]) => paths.filter(change => equalValues(change.path, path));
  const title = reaches(changes, ['title'])[0], theme = reaches(changes, ['theme'])[0];
  const calendarChange = sermonMetadata ? reaches(changes, ['preachDates'])[0] : undefined;
  const calendar = sermonMetadata ? closedSermonCalendarProof(calendarChange, request, command) : undefined;
  if (sermonMetadata && !calendar) return;
  // The form can rename a series whose legacy theme already holds the new title.
  const savedTheme = theme?.after ?? readField(request.baseline.value ?? {}, ['theme']);
  const pairedTitle = Boolean(title?.after.exists && equalValues(title.after, savedTheme));
  const belongsToSave = (conflict: ConflictDetail) => {
    if (calendarChange && conflict.path[0] === 'preachDates') return calendar?.matchesConflict(conflict);
    return reaches(changes, conflict.path).length === 1;
  };
  const exact = changes.every(change => {
    const [field] = change.path;
    const selected = record.selection.findIndex(path => equalValues(path, change.path));
    const sent = reaches(submitted, change.path);
    if (change.path.length !== 1 || selected < 0 || !equalValues(record.stage[selected], change.after)
      || sent.length !== 1 || !equalValues(sent[0].after, change.after)) return false;
    if (series) return matchesSeriesMetadataField(change, pairedTitle);
    if (sermonMetadata && field === 'church') return isSermonChurch(change.after);
    if (field === 'preachDates') return Boolean(calendar?.fields.length && equalValues(sent[0].before, change.before));
    return (sermonMetadata ? SERMON_TEXT_FIELDS.includes(field) : field === source.slot)
      && change.after.exists && typeof change.after.value === 'string';
  });
  if (!changes.length || changes.length !== submitted.length || !exact
    || (series && (Object.entries(command).some(([key, value]) => value !== undefined && !SERIES_UPDATE_COMMAND_KEYS.has(key))
      || Object.keys(command.seriesFieldActions ?? {}).some(field =>
        !SERIES_FIELD_TARGETS.some(target => target.field === field) || reaches(changes, [field]).length !== 1)))
    || (sermonMetadata && (Object.entries(command).some(([key, value]) => value !== undefined && !SERMON_METADATA_UPDATE_COMMAND_KEYS.has(key))
      || SERMON_METADATA_ACTIONS.some(([field, action]) => command[action] && reaches(changes, [field]).length !== 1)))
    || (request.result?.kind === 'conflict' && !request.result.conflicts.every(belongsToSave))) return;
  const provisional = command.provisionalActionTimes;
  if (provisional !== undefined) {
    // The clock codec discards malformed or unbound witnesses. No time is resolved by this read.
    if (restoreCommandActionTimes(command, () => undefined) !== command) return;
    const allowed = series ? changes.map(({ path: [field] }) => ['seriesFieldActions', field, 'time'])
      : SERMON_METADATA_ACTIONS.filter(([field]) => reaches(changes, [field]).length === 1).map(([, action]) => [action, 'time']);
    if (!provisional.every(({ path }) => allowed.some(candidate => equalValues(candidate, path)))) return;
  }
  return calendarChange && calendar
    ? changes.flatMap<ClosedManualField>(change => change === calendarChange ? calendar.fields : [change])
    : series && title && !theme ? [...changes, { path: ['theme'], after: savedTheme }] : changes;
}

type Proof = NonNullable<ReturnType<typeof closedManualSave>>;

export function serverMatchesClosedManualSave(source: StoredManualScope, proof: Proof,
  snapshot: ResourceSnapshot | null | undefined): snapshot is ResourceSnapshot {
  const value = snapshot?.value;
  return Boolean(snapshot?.metadata && !snapshot.metadata.deleted && snapshot.metadata.generation === proof.generation
    && snapshot.metadata.revision >= (proof.request.baseline.metadata?.revision ?? 0)
    && equalValues(snapshot.resource, source.record.resource) && value?.userId === source.owner
    && proof.compared.every(change => equalValues(readClosedManualField(value, change), change.after)));
}

export function latestMatchingManualSave(source: StoredManualScope, proof: Proof,
  saved: ResourceSnapshot, observed: readonly (ResourceSnapshot | null | undefined)[]): ResourceSnapshot | undefined {
  let newest = saved;
  for (const candidate of observed) {
    if (!candidate?.metadata) continue;
    if (candidate.metadata.generation !== proof.generation) return;
    if (!canReplaceSnapshot(newest, candidate)) continue;
    if (candidate.metadata.revision === newest.metadata?.revision) {
      if (candidate.metadata.deleted !== newest.metadata.deleted || proof.compared.some(field =>
        !equalValues(readClosedManualField(candidate.value ?? {}, field), readClosedManualField(newest.value ?? {}, field)))) return;
      // The server read owns the rest of that revision. Comparison only proves these fields.
      continue;
    }
    newest = candidate;
  }
  return serverMatchesClosedManualSave(source, proof, newest) ? newest : undefined;
}
