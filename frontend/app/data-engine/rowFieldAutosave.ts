import { boundedCapturedActionTime } from './actionClock';
import { isAuthoredStringList } from './authoredStringList';
import { COUNCIL_OUTCOME, COUNCIL_OUTCOME_POLICY, councilOutcomeRow } from './councilOutcomeAction';
import { COUNCIL_TOPIC_KIND, councilTopicKindRow } from './councilTopicKindAction';
import { COUNCIL_TOPIC_TEXT_POLICY } from './councilTopicTextAction';
import { COUNCIL_TOPIC_SUMMARY_POLICY, COUNCIL_TOPIC_TITLE_POLICY } from './councilTopicTitleAction';
import { beforeCreation, editedVersion, latestQueued, shownAfter } from './editedVersion';
import { acceptedOwnOpening, continuedEdit, equalValues, object } from './fieldValues';
import { GROUP_BLOCK_STATUS_POLICY } from './groupBlockStatusAction';
import { GROUP_BLOCK_CONTENT_POLICY, GROUP_BLOCK_TITLE_POLICY, GROUP_STEP_NOTES_POLICY, GROUP_STEP_TITLE_POLICY } from './groupFlowTitleAction';
import { GROUP_STEP_DURATION_POLICY } from './groupStepDurationAction';
import { outlinePlacementField } from './outlinePlacementResource';
import { outlineTitleId, outlineTitlePath, outlineTitlePolicy, OUTLINE_TITLE_QUEUED, OUTLINE_TITLE_SETTLED } from './outlineTitleAction';
import { openedOn } from './ownSaveLine';
import { changesCityOnly, orderedPreachDateFieldConflict, PREACH_DATE_FIELD_POLICY, preachDateFieldScope } from './preachDateFieldAction';
import { hasUnseenRowText, matchesRowDetailBirth, sameRowText } from './rowDetailAction';
import { followsAcknowledgedCreation, knownRowDetailPredecessor, pendingRowDetailRebases } from './rowDetailCapture';
import { boundedRowId, existingRowField, existingRowFields, isCapturedRowConflict, isRowChange, matchesRowAction, replaceExistingRowField, rowConflictId, rowConflictPath, rowConflictValue } from './rowFieldAction';
import { OUTLINE_NOTE_POLICY, outlineNoteId, outlineNotePath, SCRATCH_TEXT_POLICY } from './sermonNoteTextAction';
import { matchesThoughtLockDraft } from './sermonThoughtLockRecovery';
import { matchesThoughtPlacementDraft } from './sermonThoughtPlacementRecovery';
import { THOUGHT_FRAGMENTS_POLICY } from './thoughtFragmentAction';
import { THOUGHT_LOCK_POLICY } from './thoughtLockAction';
import { isThoughtLocation, isThoughtPlacementPart, THOUGHT_PLACEMENT_POLICY } from './thoughtPlacementAction';
import { THOUGHT_TEXT_POLICY } from './thoughtTextAction';

import type { ActionTime } from './actionClock';
import type { CommitRequest } from './commits';
import type { PreachDateFieldActions, PreachDateFieldSave } from './preachDateFieldAction';
import type { RowDetailObservation, RowDetailPolicy } from './rowDetailAction';
import type { SessionCheckpoint, ShownCopy } from './session';
import type { ConflictDetail, DocumentData, EngineMetadata, FieldChange, ResourceSnapshot } from './types';
import type { OutlineTitleOpening } from '@/utils/sermonNoteText';


type Value = string | number | boolean | null | DocumentData | string[];
type Action = RowDetailObservation<Value> & { scope?: DocumentData };
type Draft = { generation: string; action: Action; reviewed?: true; unseenSuccessor?: true };
type DraftKey = 'councilOutcomeDrafts' | 'councilTopicTitleDrafts' | 'councilTopicSummaryDrafts' | 'councilTopicTextDrafts' | 'groupBlockTitleDrafts' | 'groupStepTitleDrafts' | 'groupBlockContentDrafts' | 'groupStepNotesDrafts' | 'groupBlockStatusDrafts' | 'groupStepDurationDrafts' | 'thoughtLockDrafts' | 'thoughtTextDrafts' | 'thoughtFragmentDrafts' | 'thoughtPlacementDrafts' | 'outlineTitleDrafts' | 'scratchTextDrafts' | 'outlineNoteDrafts' | 'preachDateNotesDrafts' | 'preachDateAudienceDrafts' | 'preachDateCityDrafts' | 'preachDateChurchDrafts';
type ActionKey = 'councilOutcomeActions' | 'councilTopicTitleActions' | 'councilTopicSummaryActions' | 'councilTopicTextActions' | 'groupBlockTitleActions' | 'groupStepTitleActions' | 'groupBlockContentActions' | 'groupStepNotesActions' | 'groupBlockStatusActions' | 'groupStepDurationActions' | 'thoughtLockActions' | 'thoughtTextActions' | 'thoughtFragmentActions' | 'thoughtPlacementActions' | 'outlineTitleActions' | 'scratchTextActions' | 'outlineNoteActions' | 'preachDateNotesActions' | 'preachDateAudienceActions' | 'preachDateCityActions' | 'preachDateChurchActions';
export type RowFieldActionKind = 'council-topic-outcome' | 'council-topic-title' | 'council-topic-summary' | 'council-topic-text' | 'group-block-title' | 'group-step-title' | 'group-block-content' | 'group-step-notes' | 'group-block-status' | 'group-step-duration' | 'thought-lock' | 'thought-text' | 'thought-fragments' | 'thought-placement' | 'outline-title' | 'scratch-text' | 'outline-note' | 'preach-date-notes' | 'preach-date-audience' | 'preach-date-city' | 'preach-date-church';
/** The words a window was opened with, when they can be older than the page. */
type RowOpening = { text: string | null; version?: { generation: string | null; observedRevision: number } };
export type RowFieldStamp = { field: RowFieldActionKind; time: ActionTime | null } & (
  { rowId: string; titleOpening?: OutlineTitleOpening; noteOpening?: RowOpening } | { rowIds: readonly string[] }
);
export type RowFieldDrafts = Partial<Record<DraftKey, Record<string, Draft>>>;
export type AutosaveRowFieldActions = Partial<Record<ActionKey, Action[]>>;
export type CapturedRowFields = AutosaveRowFieldActions & { addedRowFields?: AutosaveRowFieldActions };

type RowTextReceipt = { rowId: string; birth: string; operationId: string; revision: number };
export type RowTextReceipts = { base: number; head: EngineMetadata; rows: Partial<Record<ActionKey, RowTextReceipt[]>>; creationDraft?: DocumentData | null };

type Target = {
  stamp: RowFieldActionKind; draft: DraftKey; action: ActionKey; field: string; keepReselection: boolean;
  /** Rows inside the outline are compared at the place where their point stands. */
  nested?: { path: (id: string, rows: unknown) => string[] | undefined; rowId: (path: readonly string[]) => string | undefined };
  policy: Pick<RowDetailPolicy<string, Value>, 'collection' | 'fields' | 'birth' | 'target' | 'acceptsRowId' | 'scopes' | 'proofs' | 'actions' | 'history' | 'compareUnseenText'>;
};

function autosaveTarget<Field extends string, Item extends Value>(policy: RowDetailPolicy<Field, Item>, field: Field,
  stamp: RowFieldActionKind, draft: DraftKey, action: ActionKey): Target {
  const { collection, birth, proofs, actions, history, acceptsRowId, scopes, compareUnseenText } = policy;
  return { stamp, draft, action, field, keepReselection: Boolean(policy.allowUnchanged), policy: { collection, birth, proofs, actions, history, acceptsRowId, compareUnseenText,
    fields: [field], target: () => policy.target(field), ...(stamp === 'preach-date-city' && scopes && { scopes: rows => scopes(rows, field) }) } };
}

const TARGETS: readonly Target[] = [
  autosaveTarget(COUNCIL_OUTCOME_POLICY, 'outcome', 'council-topic-outcome', 'councilOutcomeDrafts', 'councilOutcomeActions'),
  autosaveTarget(COUNCIL_TOPIC_TITLE_POLICY, 'title', 'council-topic-title', 'councilTopicTitleDrafts', 'councilTopicTitleActions'),
  autosaveTarget(COUNCIL_TOPIC_SUMMARY_POLICY, 'summary', 'council-topic-summary', 'councilTopicSummaryDrafts', 'councilTopicSummaryActions'),
  autosaveTarget(COUNCIL_TOPIC_TEXT_POLICY, 'text', 'council-topic-text', 'councilTopicTextDrafts', 'councilTopicTextActions'),
  autosaveTarget(GROUP_BLOCK_TITLE_POLICY, 'title', 'group-block-title', 'groupBlockTitleDrafts', 'groupBlockTitleActions'),
  autosaveTarget(GROUP_STEP_TITLE_POLICY, 'title', 'group-step-title', 'groupStepTitleDrafts', 'groupStepTitleActions'),
  autosaveTarget(GROUP_BLOCK_CONTENT_POLICY, 'content', 'group-block-content', 'groupBlockContentDrafts', 'groupBlockContentActions'),
  autosaveTarget(GROUP_STEP_NOTES_POLICY, 'instanceNotes', 'group-step-notes', 'groupStepNotesDrafts', 'groupStepNotesActions'),
  autosaveTarget(GROUP_BLOCK_STATUS_POLICY, 'status', 'group-block-status', 'groupBlockStatusDrafts', 'groupBlockStatusActions'),
  autosaveTarget(GROUP_STEP_DURATION_POLICY, 'durationMin', 'group-step-duration', 'groupStepDurationDrafts', 'groupStepDurationActions'),
  autosaveTarget(THOUGHT_TEXT_POLICY, 'text', 'thought-text', 'thoughtTextDrafts', 'thoughtTextActions'),
  autosaveTarget(THOUGHT_FRAGMENTS_POLICY, 'keyFragments', 'thought-fragments', 'thoughtFragmentDrafts', 'thoughtFragmentActions'),
  autosaveTarget(THOUGHT_LOCK_POLICY, 'isLocked', 'thought-lock', 'thoughtLockDrafts', 'thoughtLockActions'),
  autosaveTarget(THOUGHT_PLACEMENT_POLICY, 'outlineLocation', 'thought-placement', 'thoughtPlacementDrafts', 'thoughtPlacementActions'),
  autosaveTarget(PREACH_DATE_FIELD_POLICY, 'notes', 'preach-date-notes', 'preachDateNotesDrafts', 'preachDateNotesActions'),
  autosaveTarget(PREACH_DATE_FIELD_POLICY, 'audience', 'preach-date-audience', 'preachDateAudienceDrafts', 'preachDateAudienceActions'),
  autosaveTarget(PREACH_DATE_FIELD_POLICY, 'churchCity', 'preach-date-city', 'preachDateCityDrafts', 'preachDateCityActions'),
  autosaveTarget(PREACH_DATE_FIELD_POLICY, 'church', 'preach-date-church', 'preachDateChurchDrafts', 'preachDateChurchActions'),
  ...['sermons', 'planTemplates'].map(collection => ({ ...autosaveTarget(outlineTitlePolicy(collection)!, 'text', 'outline-title',
    'outlineTitleDrafts', 'outlineTitleActions'), nested: { path: (id: string, rows: unknown) => outlineTitlePath(outlinePlacementField(collection)!, id, rows),
    rowId: (path: readonly string[]) => outlineTitleId(path, collection) } })),
  autosaveTarget(SCRATCH_TEXT_POLICY, 'text', 'scratch-text', 'scratchTextDrafts', 'scratchTextActions'),
  { ...autosaveTarget(OUTLINE_NOTE_POLICY, 'note', 'outline-note', 'outlineNoteDrafts', 'outlineNoteActions'), nested: { path: outlineNotePath, rowId: outlineNoteId } },
];

const pathOfRow = (target: Target, id: string, rows: unknown) => target.nested ? target.nested.path(id, rows) : rowConflictPath(id, target.policy.target(target.field));
const rowOfPath = (target: Target, path: readonly string[]) => target.nested ? target.nested.rowId(path) : rowConflictId(path, target.policy.target(target.field));

const isPreachDate = (target: Target) => target.policy.birth.field === 'preachDates';
const targetsFor = (collection: string) => TARGETS.filter(target => target.policy.collection === collection);
/** A row edited before its new document reached the server names its own earlier edit, whichever field it is. */
export const hasQueuedCreationRowFields = (collection: string) => targetsFor(collection).length > 0;
export const PREACH_DATE_REVIEW_FIELDS = ['preach-date-notes', 'preach-date-audience', 'preach-date-city', 'preach-date-church'] as const;
const scopeAt = (rows: unknown, rowId: string, target: Target) => target.policy.scopes?.(rows, target.field)?.get(rowId);
const matchesScope = (rows: unknown, action: Action, target: Target) =>
  target.stamp !== 'preach-date-city' || (action.scope !== undefined && equalValues(action.scope, scopeAt(rows, action.rowId, target)));

const fieldAt = (value: DocumentData | null | undefined, id: string, target: Target) =>
  existingRowField(value?.[target.policy.birth.field], id, target.policy.target(target.field));
const birthAt = (value: DocumentData | null | undefined, id: string, target: Target) =>
  existingRowField(value?.[target.policy.birth.field], id, target.policy.birth);
const sameCapture = (first: Action, second: Action) => first.rowId === second.rowId
  && first.rowCreatedAt === second.rowCreatedAt && equalValues(first.before, second.before) && equalValues(first.after, second.after)
  && first.observedRevision === second.observedRevision && first.unseenRevision === second.unseenRevision
  && equalValues(first.time, second.time) && equalValues(first.scope, second.scope);

/** Pending generations belong to this checkpoint, including chains adopted from another editor.
 * A return to the same words is a new edit after an intervening change to this exact field. */
function isCaptured(checkpoint: SessionCheckpoint, action: Action, target: Target): boolean {
  let latest: number | undefined;
  let covered = false;
  for (const pending of Object.values(checkpoint.pending)) {
    if (latest !== undefined && pending.generation < latest) continue;
    const sent = pending[target.action]?.find(item => item.rowId === action.rowId);
    if (!sent) continue;
    // Tied generations must agree. Object keys do not establish an action order.
    covered = (latest !== pending.generation || covered) && sameCapture(action, sent);
    latest = pending.generation;
  }
  return covered;
}

export function hasRowProofTarget(collection: string, key: string): boolean {
  return targetsFor(collection).some(target => target.draft === key);
}

/** The draft keys of the fields of this collection whose edits carry a proof of their order. */
export const rowProofKeys = (collection: string): readonly string[] => targetsFor(collection)
  // A move of a thought, the title of a plan point and the church of a day follow the plan or the calendar, which can change them
  // without a proof of their own: their own frames and fills speak for them.
  // Sketches and reminders written before they carried a time, and those kept after a refusal, name the copy they were seen on instead.
  // A fragment is never asked about: without a time it stays marked.
  .filter(target => !['thought-placement', 'outline-title', 'preach-date-church', 'preach-date-city', 'scratch-text', 'outline-note', 'thought-fragments'].includes(target.stamp)).map(target => target.draft);

export type UnreadableRowProof = {
  field: DraftKey | 'thoughtRemoval' | 'scratchRemoval';
  rowId: string;
  birth: string;
  generation: string;
  returnedToOpening?: true;
  /** The ordinary draft has no usable observation. Only a fresh match with its opening can release it. */
  unproven?: true;
  verifiedRevision?: number;
  scratchRemovalReceipts?: { operationId: string; editGeneration: number; changes: FieldChange[] }[];
};

/** A readable proof must still name this generation and match the exact words on the device. */
export function validRecoveredRowProofs(checkpoint: Pick<SessionCheckpoint, 'confirmed' | 'draft'>, key: string,
  proofs: Record<string, unknown>, pendingOpenings: readonly DocumentData[]): Record<string, unknown> {
  const { confirmed, draft } = checkpoint;
  const metadata = confirmed.metadata;
  const target = targetsFor(confirmed.resource.collection).find(item => item.draft === key);
  if (target && draft && beforeCreation(confirmed)) {
    return Object.fromEntries(Object.entries(proofs).filter(([id, proof]) => object(proof) && object(proof.action)
      && proof.action.rowId === id && rowEditMatches(proof.action as Action, draft, target)));
  }
  if (!metadata || metadata.deleted || !target || !draft) return {};
  const field = target.policy.target(target.field);
  const opening = existingRowFields(confirmed.value?.[field.field], field);
  const openingBirths = existingRowFields(confirmed.value?.[field.field], target.policy.birth);
  const values = existingRowFields(draft[field.field], field);
  const births = existingRowFields(draft[field.field], target.policy.birth);
  return Object.fromEntries(Object.entries(proofs).filter(([id, proof]) => {
    if (!object(proof) || !object(proof.action) || proof.generation !== metadata.generation) return false;
    const action = proof.action;
    if (action.rowId !== id || !(target.policy.acceptsRowId ?? boundedRowId)(id)
      || typeof action.observedRevision !== 'number' || action.observedRevision > metadata.revision
      || (action.unseenRevision !== undefined && !(target.policy.compareUnseenText && hasUnseenRowText(action, metadata.revision)))
      || births.get(id) !== action.rowCreatedAt || !equalValues(values.get(id), action.after)
      || (target.stamp === 'preach-date-city' && (!object(action.scope)
        || !equalValues(action.scope, scopeAt(draft[field.field], id, target))))) return false;
    // Placement and outline-title edits have separately validated frames that can differ
    // from the document field's value at the same revision.
    if (target.stamp === 'thought-placement' || target.stamp === 'outline-title') return true;
    if (action.observedRevision < metadata.revision || openingBirths.get(id) !== action.rowCreatedAt
      || equalValues(opening.get(id), action.before)) return true;
    return pendingOpenings.some(pending => birthAt(pending, id, target) === action.rowCreatedAt
      && equalValues(fieldAt(pending, id, target), action.before));
  }));
}

/**
 * The corrupt observation cannot establish identity or order. Use the exact rows whose values
 * the readable copies show changing. A later undo may match confirmed while differing from the
 * last submitted value of the original row.
 */
export function unreadableRowProofs(checkpoint: Pick<SessionCheckpoint, 'confirmed' | 'draft'>, key: string,
  readable: Record<string, unknown>, { submitted, damaged, missing }: {
    submitted?: DocumentData; damaged?: Record<string, unknown>; missing?: true;
  }): UnreadableRowProof[] {
  const { confirmed, draft } = checkpoint;
  const metadata = confirmed.metadata;
  const collection = confirmed.resource.collection;
  const target = targetsFor(collection).find(item => item.draft === key);
  if (!target || !draft || !confirmed.value || !metadata || metadata.deleted) return [];
  // These fields already review the exact recovered row against a freshly read saved version.
  const moveProof = target.stamp === 'thought-placement';
  const lockProof = target.stamp === 'thought-lock';
  const earlier = missing || collection === 'groups' || collection === 'councils' || lockProof || moveProof ? submitted : undefined;
  const rowField = target.policy.target(target.field);
  const opening = existingRowFields(confirmed.value[rowField.field], rowField);
  const proposed = existingRowFields(draft[rowField.field], rowField);
  const oldBirths = existingRowFields(confirmed.value[rowField.field], target.policy.birth);
  const newBirths = existingRowFields(draft[rowField.field], target.policy.birth);
  const queuedFields = existingRowFields(earlier?.[rowField.field], rowField);
  const queuedBirths = existingRowFields(earlier?.[rowField.field], target.policy.birth);
  const unresolved = [...proposed].flatMap<UnreadableRowProof>(([rowId, after]) => {
    const before = opening.get(rowId), birth = newBirths.get(rowId);
    if (!(target.policy.acceptsRowId ?? boundedRowId)(rowId) || Object.hasOwn(readable, rowId)
      || before === undefined || after === undefined || birth === undefined || oldBirths.get(rowId) !== birth) return [];
    const address = { field: target.draft, rowId, birth, generation: metadata.generation };
    const queued = queuedFields.get(rowId);
    // A pending Save can own the proof for these exact words, never a later edit on another row.
    if (missing && queuedBirths.get(rowId) === birth && equalValues(queued, after)) return [];
    if (!equalValues(before, after)) return [address];
    const returnedToOpening = (!damaged || Object.hasOwn(damaged, rowId))
      && queuedBirths.get(rowId) === birth && queued !== undefined && !equalValues(queued, after)
      && equalValues(scopeAt(earlier?.[rowField.field], rowId, target), scopeAt(draft[rowField.field], rowId, target));
    return returnedToOpening ? [{ ...address, returnedToOpening: true }] : [];
  });
  if (!unresolved.some(address => address.returnedToOpening)) return unresolved;
  const projectionMatches = lockProof ? matchesThoughtLockDraft(confirmed.value, draft, unresolved.map(address => address.rowId))
    : !moveProof || matchesThoughtPlacementDraft(confirmed.value, draft, unresolved);
  return projectionMatches ? unresolved : unresolved.filter(address => !address.returnedToOpening);
}

/** A row choice reads and replaces one field only while the original row still exists. */
export function unreadableRowChoice(checkpoint: SessionCheckpoint, address: UnreadableRowProof) {
  const { confirmed, draft } = checkpoint;
  const stored = checkpoint.remoteCandidate ?? confirmed;
  const target = targetsFor(confirmed.resource.collection).find(item => item.draft === address.field);
  if (!target || !draft || !confirmed.value || address.generation !== confirmed.metadata?.generation) return;
  const { rowId, birth } = address;
  const rowField = target.policy.target(target.field);
  const path = pathOfRow(target, rowId, draft[rowField.field]);
  if (!path) return;
  const original = (value: DocumentData | null) => birthAt(value, rowId, target) === birth;
  const opening = original(confirmed.value) ? fieldAt(confirmed.value, rowId, target) : undefined;
  const mine = original(draft) ? fieldAt(draft, rowId, target) : undefined;
  const theirs = address.generation === stored.metadata?.generation && original(stored.value) ? fieldAt(stored.value, rowId, target) : undefined;
  if (mine === undefined) return;
  const apply = (value: DocumentData, field: 'opening' | 'mine') => {
    const selected = field === 'opening' ? opening : mine;
    if (selected === undefined || !original(value)) return value;
    const rows = replaceExistingRowField(value[rowField.field], rowId, selected, rowField);
    return rows === undefined ? value : { ...value, [rowField.field]: rows };
  };
  return { path, base: rowConflictValue(opening ?? null), mine: rowConflictValue(mine), theirs: rowConflictValue(theirs ?? null),
    available: theirs !== undefined, apply };
}

function validDrafts(checkpoint: SessionCheckpoint, value: DocumentData | null, target: Target) {
  const metadata = checkpoint.confirmed.metadata;
  if (!metadata || metadata.deleted) return [];
  return Object.values(checkpoint[target.draft] ?? {}).filter(({ generation, action }) => generation === metadata.generation
    && action.observedRevision <= metadata.revision && equalValues(fieldAt(value, action.rowId, target), action.after)
    && birthAt(value, action.rowId, target) === action.rowCreatedAt
    && matchesScope(value?.[target.policy.birth.field], action, target));
}

/**
 * An accepted field can be newer than the words the person is still editing.
 * A later action time alone cannot give that edit ownership of the incoming words.
 */
function receivedRowTextRevision(checkpoint: SessionCheckpoint, visible: ShownCopy, target: Target, rowId: string,
  birth: string, shownText: Value | undefined): number | undefined {
  if (!target.policy.compareUnseenText || shownText === undefined) return;
  const { value, metadata } = checkpoint.confirmed;
  const shownRevision = visible.confirmed.metadata!.revision;
  if (!metadata || metadata.revision <= shownRevision || birthAt(value, rowId, target) !== birth) return;
  const saved = fieldAt(value, rowId, target);
  if (!sameRowText(saved, shownText) && !sameRowText(saved, fieldAt(visible.confirmed.value, rowId, target))) return metadata.revision;
}

function observeRowEdit(checkpoint: SessionCheckpoint, value: DocumentData | null, visible: ShownCopy,
  target: Target, rowId: string, time: ActionTime | null, prior?: Action, opening?: RowOpening): Action | undefined {
  if (!(target.policy.acceptsRowId ?? boundedRowId)(rowId)) return;
  const old = fieldAt(checkpoint.draft, rowId, target), after = fieldAt(value, rowId, target);
  const rowCreatedAt = birthAt(checkpoint.draft, rowId, target);
  if (old === undefined || after === undefined
    || rowCreatedAt === undefined || birthAt(value, rowId, target) !== rowCreatedAt
    || (!opening && visible.draft && birthAt(visible.draft, rowId, target) !== rowCreatedAt)) return;
  const typing = prior && !isCaptured(checkpoint, prior, target);
  const shownValue = fieldAt(visible.draft, rowId, target);
  const before = typing ? prior.before : opening ? opening.text : shownValue === undefined ? old : shownValue;
  const observedRevision = prior?.observedRevision ?? opening?.version?.observedRevision ?? visible.confirmed.metadata!.revision;
  const unseenRevision = prior?.unseenRevision ?? receivedRowTextRevision(checkpoint, visible, target, rowId, rowCreatedAt, shownValue);
  if (unseenRevision || target.keepReselection || (!equalValues(old, after) && !equalValues(before, after))) {
    return { rowId, rowCreatedAt, before, after, time, observedRevision, ...(unseenRevision && { unseenRevision }) };
  }
}

function carryReviewedCouncilDrafts(checkpoint: SessionCheckpoint, value: DocumentData | null, target: Target): Draft[] {
  const revision = checkpoint.confirmed.metadata?.revision;
  return validDrafts(checkpoint, checkpoint.draft, target).flatMap(draft => {
    const action = draft.action;
    if (!draft.reviewed || action.observedRevision !== revision || isCaptured(checkpoint, action, target)) return [];
    const after = fieldAt(value, action.rowId, target);
    return after !== undefined && !equalValues(after, action.after) && birthAt(value, action.rowId, target) === action.rowCreatedAt
      ? [{ ...draft, action: { ...action, after } }] : [];
  });
}

/** A choice made again is a new choice; the same words typed again are the same words. */
const repeatsChoice = (target: Target) => target.keepReselection && !target.policy.compareUnseenText;
/** Edits made before the creation was answered. They already name the document the queued creation will make. */
const creationDrafts = (checkpoint: SessionCheckpoint, value: DocumentData | null, generation: string | undefined, target: Target) =>
  Object.values(checkpoint[target.draft] ?? {}).filter(draft => draft.generation === generation && rowEditMatches(draft.action, value, target));

/**
 * The server has not answered the creation, so there is no saved copy to compare with. The document will carry the
 * identity of the queued creation, and an edit starts from the words of the latest queued Save.
 */
function stageCreationField(checkpoint: SessionCheckpoint, value: DocumentData | null, stamp: RowFieldStamp | undefined, target: Target): Draft[] {
  const generation = editedVersion(checkpoint)?.generation;
  if (!generation) return [];
  const staged = creationDrafts(checkpoint, value, generation, target);
  const time = stamp?.field !== target.stamp ? undefined : stamp.time === null ? null : boundedCapturedActionTime(stamp.time);
  if (!stamp || time === undefined) return staged;
  const queued = latestQueued(checkpoint), opening = queued && shownAfter(queued);
  for (const rowId of 'rowIds' in stamp ? stamp.rowIds : [stamp.rowId]) {
    const before = fieldAt(opening, rowId, target), after = fieldAt(value, rowId, target), rowCreatedAt = birthAt(opening, rowId, target);
    if (!(target.policy.acceptsRowId ?? boundedRowId)(rowId) || before === undefined || after === undefined || rowCreatedAt === undefined
      || birthAt(value, rowId, target) !== rowCreatedAt || (equalValues(before, after) && !repeatsChoice(target))) continue;
    staged.push({ generation, action: { rowId, rowCreatedAt, before, after, time, observedRevision: 1 } });
  }
  return staged;
}

/** Another editor can append to a displayed save before this screen renders its new words.
 * The queued text is still the basis of the patch, but the edit did not see that text. */
function followsUndisplayedText(checkpoint: SessionCheckpoint, displayed: ShownCopy | undefined, target: Target, action: Action): boolean {
  if (!target.policy.compareUnseenText || !displayed?.draft || displayed.editGeneration >= checkpoint.editGeneration
    || sameRowText(fieldAt(displayed.draft, action.rowId, target), action.before)) return false;
  return Object.values(checkpoint.pending).some(pending => pending.generation > displayed.editGeneration
    && pending[target.action]?.some(item => item.rowId === action.rowId && (item.predecessorOperationId || pending.borrowedRowText)
      && rowEditMatches(item, checkpoint.draft, target)));
}

/** A returning tab can receive another tab's first save of a field. That save has no field predecessor. */
export function markBorrowedRowText(collection: string, pending: SessionCheckpoint['pending'][string]): void {
  if (targetsFor(collection).some(target => target.policy.compareUnseenText && pending[target.action]?.length)) {
    pending.borrowedRowText = true;
  }
}

function stageField(checkpoint: SessionCheckpoint, value: DocumentData | null, shown: ShownCopy | undefined,
  stamp: RowFieldStamp | undefined, target: Target): Draft[] {
  const staged = validDrafts(checkpoint, value, target);
  if (target.action === 'councilOutcomeActions') staged.push(...carryReviewedCouncilDrafts(checkpoint, value, target));
  const metadata = checkpoint.confirmed.metadata;
  if (!metadata || metadata.deleted || stamp?.field !== target.stamp) return staged;
  const time = stamp.time === null ? null : boundedCapturedActionTime(stamp.time);
  if (time === undefined) return staged;
  const opening = 'rowIds' in stamp ? undefined : target.stamp === 'outline-title' ? stamp.titleOpening : stamp.noteOpening;
  if (opening && (opening.version?.generation !== metadata.generation || opening.version.observedRevision > metadata.revision)) return staged;
  const rowIds = 'rowIds' in stamp ? stamp.rowIds : [stamp.rowId];
  const priorById = new Map(validDrafts(checkpoint, checkpoint.draft, target).map(item => [item.action.rowId, item]));
  const displayed = shown?.confirmed.metadata?.generation === metadata.generation ? shown : undefined;
  for (const rowId of rowIds) {
    const stagedBefore = priorById.get(rowId);
    const prior = stagedBefore && (!ordinaryTimedRowEdit(stagedBefore) || !rowEditMatches(stagedBefore.action, checkpoint.confirmed.value, target))
      ? stagedBefore.action : undefined;
    const stillOnSavedField = target.policy.compareUnseenText && !prior
      && equalValues(fieldAt(checkpoint.draft, rowId, target), fieldAt(checkpoint.confirmed.value, rowId, target));
    const visible = displayed && (displayed.editGeneration === checkpoint.editGeneration || stillOnSavedField) ? displayed : checkpoint;
    const action = observeRowEdit(checkpoint, value, visible, target, rowId, time, prior, opening);
    if (!action) continue;
    const unseenSuccessor = stagedBefore ? stagedBefore.unseenSuccessor && prior && !isCaptured(checkpoint, prior, target)
      : followsUndisplayedText(checkpoint, displayed, target, action);
    staged.push({ generation: metadata.generation, action, ...(unseenSuccessor && { unseenSuccessor: true }) });
  }
  return staged;
}

export function stageRowFields(checkpoint: SessionCheckpoint, value: DocumentData | null, shown: ShownCopy | undefined, stamp?: RowFieldStamp): void {
  for (const target of targetsFor(checkpoint.confirmed.resource.collection)) {
    const staged = beforeCreation(checkpoint.confirmed) ? stageCreationField(checkpoint, value, stamp, target)
      : stageField(checkpoint, value, shown, stamp, target);
    if (staged.length) checkpoint[target.draft] = Object.fromEntries(staged.map(draft => [draft.action.rowId, draft]));
    else delete checkpoint[target.draft];
  }
}

/** A deliberate version choice sees the saved topic frame, including a kind-only change. */
export function stageReviewedCouncilTopics(checkpoint: SessionCheckpoint, conflicts: readonly ConflictDetail[]): void {
  const { confirmed, draft } = checkpoint;
  if (confirmed.resource.collection !== 'councils' || !confirmed.metadata || !confirmed.value || !draft) return;
  const { generation, revision: observedRevision } = confirmed.metadata;
  const rows = new Set(conflicts.flatMap(({ path }) => councilOutcomeRow(path) ?? councilTopicKindRow(path) ?? []));
  if (!rows.size) return;
  const opening = existingRowFields(confirmed.value.topics, COUNCIL_OUTCOME), proposed = existingRowFields(draft.topics, COUNCIL_OUTCOME);
  const beforeKinds = existingRowFields(confirmed.value.topics, COUNCIL_TOPIC_KIND), afterKinds = existingRowFields(draft.topics, COUNCIL_TOPIC_KIND);
  const birth = COUNCIL_OUTCOME_POLICY.birth;
  const beforeBirths = existingRowFields(confirmed.value.topics, birth), afterBirths = existingRowFields(draft.topics, birth);
  const stamps = [...rows].flatMap(rowId => {
    const before = opening.get(rowId), after = proposed.get(rowId), rowCreatedAt = beforeBirths.get(rowId);
    if (!before || !after || !rowCreatedAt || rowCreatedAt !== afterBirths.get(rowId)
      || (equalValues(before, after) && beforeKinds.get(rowId) === afterKinds.get(rowId))) return [];
    return [[rowId, { generation, reviewed: true, action: { rowId, rowCreatedAt, before, after, time: null, observedRevision } }]] as const;
  });
  if (stamps.length) checkpoint.councilOutcomeDrafts = { ...checkpoint.councilOutcomeDrafts, ...Object.fromEntries(stamps) };
}

export function withQueuedRowFieldProofs(source: SessionCheckpoint,
  fields: readonly { path: string[]; birth: string; before?: Value; mine: Value }[]): SessionCheckpoint {
  const { resource, metadata } = source.confirmed;
  if (!fields.length || !metadata || metadata.generation !== source.remoteCandidate?.metadata?.generation) return source;
  const retained = { ...source };
  for (const target of targetsFor(resource.collection)) {
    const field = target.policy.target(target.field);
    for (const queued of fields) {
      const rowId = rowConflictId(queued.path, field);
      if (!(target.policy.acceptsRowId ?? boundedRowId)(rowId)) continue;
      const action = Object.values(source.pending).flatMap(request => request[target.action] ?? []).find(item =>
        item.rowId === rowId && item.rowCreatedAt === queued.birth && (queued.before === undefined || equalValues(item.before, queued.before))
        && equalValues(item.after, queued.mine) && item.time != null);
      if (!action || equalValues(retained[target.draft]?.[rowId]?.action.after, queued.mine)) continue;
      retained[target.draft] = { ...retained[target.draft], [rowId]: { generation: metadata.generation, action } };
    }
  }
  return retained;
}

export function stageReviewedGroupFlowText(checkpoint: SessionCheckpoint, paths: readonly (readonly string[])[], time: ActionTime | null): void {
  if (checkpoint.confirmed.resource.collection === 'groups') {
    stageReviewedRowFields(checkpoint, paths, time, ['group-block-content', 'group-step-notes', 'group-block-title', 'group-step-title']);
  }
}

export function stageReviewedRowFields(checkpoint: SessionCheckpoint, paths: readonly (readonly string[])[], time: ActionTime | null,
  kinds?: readonly RowFieldActionKind[]): void {
  const { confirmed, draft } = checkpoint;
  const metadata = confirmed.metadata;
  if (!metadata || metadata.deleted || !draft) return;
  for (const target of targetsFor(confirmed.resource.collection).filter(item => !kinds || kinds.includes(item.stamp))) {
    const field = target.policy.target(target.field);
    for (const path of paths) {
      const rowId = rowOfPath(target, path);
      if (!(target.policy.acceptsRowId ?? boundedRowId)(rowId)) continue;
      const before = fieldAt(confirmed.value, rowId, target), after = fieldAt(draft, rowId, target);
      const rowCreatedAt = birthAt(confirmed.value, rowId, target);
      if (before === undefined || after === undefined || equalValues(before, after) || rowCreatedAt === undefined
        || birthAt(draft, rowId, target) !== rowCreatedAt) continue;
      const scope = target.stamp === 'preach-date-city' ? scopeAt(confirmed.value?.[field.field], rowId, target) : undefined;
      if (target.stamp === 'preach-date-city' && (!object(scope) || !equalValues(scope, scopeAt(draft[field.field], rowId, target)))) continue;
      checkpoint[target.draft] = { ...checkpoint[target.draft], [rowId]: { generation: metadata.generation,
        action: { rowId, rowCreatedAt, before, after, observedRevision: metadata.revision, time, ...(object(scope) && { scope }) } } };
    }
  }
}

/** A title choice sees the exact saved revision, even when it contains a repeated title. */
export function stageReviewedOutlineTitles(checkpoint: SessionCheckpoint, conflicts: readonly ConflictDetail[], time: ActionTime | null): void {
  const collection = checkpoint.confirmed.resource.collection;
  stageReviewedOutlineTitleIds(checkpoint, conflicts.flatMap(({ path }) => outlineTitleId(path, collection) ?? []), time);
}

export function stageReviewedOutlineTitleIds(checkpoint: SessionCheckpoint, ids: readonly string[], time: ActionTime | null): void {
  const { confirmed, draft } = checkpoint;
  const metadata = confirmed.metadata;
  if (!metadata || metadata.deleted || !draft) return;
  const collection = confirmed.resource.collection;
  const target = targetsFor(collection).find(item => item.stamp === 'outline-title');
  if (!target) return;
  for (const rowId of ids) {
    const before = fieldAt(confirmed.value, rowId, target), after = fieldAt(draft, rowId, target);
    const rowCreatedAt = birthAt(confirmed.value, rowId, target);
    if (typeof before !== 'string' || typeof after !== 'string' || before === after || rowCreatedAt === undefined
      || birthAt(draft, rowId, target) !== rowCreatedAt) continue;
    checkpoint.outlineTitleDrafts = { ...checkpoint.outlineTitleDrafts,
      [rowId]: { generation: metadata.generation, action: { rowId, rowCreatedAt, before, after, observedRevision: metadata.revision, time } } };
  }
}

/** Preserve independent title actions and queued winners through a choice about a different field. */
export function carryOutlineTitleActions(source: SessionCheckpoint, checkpoint: SessionCheckpoint): void {
  const { confirmed, draft } = checkpoint;
  const metadata = confirmed.metadata;
  const collection = confirmed.resource.collection;
  const target = targetsFor(collection).find(item => item.stamp === 'outline-title');
  if (!target || !metadata || metadata.deleted || source.confirmed.metadata?.generation !== metadata.generation) return;
  const staged = Object.values(source.outlineTitleDrafts ?? {}).filter(({ generation, action }) =>
    generation === metadata.generation && action.observedRevision <= metadata.revision
    && fieldAt(draft, action.rowId, target) === action.after && fieldAt(confirmed.value, action.rowId, target) !== action.after
    && birthAt(confirmed.value, action.rowId, target) === action.rowCreatedAt && birthAt(draft, action.rowId, target) === action.rowCreatedAt);
  if (staged.length) checkpoint.outlineTitleDrafts = { ...checkpoint.outlineTitleDrafts,
    ...Object.fromEntries(staged.map(item => [item.action.rowId, item])) };
  for (const { path, code, mine } of source.conflicts) {
    const rowId = code === OUTLINE_TITLE_QUEUED && outlineTitleId(path, collection);
    if (!rowId || checkpoint.outlineTitleDrafts?.[rowId] || fieldAt(draft, rowId, target) !== mine.value || fieldAt(confirmed.value, rowId, target) === mine.value) continue;
    const actions = [source.outlineTitleDrafts?.[rowId]?.action, ...Object.values(source.pending).flatMap(value => value.outlineTitleActions ?? [])];
    const action = actions.find(candidate => candidate?.rowId === rowId && candidate.after === mine.value
      && candidate.observedRevision <= metadata.revision && birthAt(confirmed.value, rowId, target) === candidate.rowCreatedAt);
    if (action) checkpoint.outlineTitleDrafts = { ...checkpoint.outlineTitleDrafts, [rowId]: { generation: metadata.generation, action } };
  }
}

/** Retry a known local winner with its original opening and time after a sibling choice. */
export function carryOrderedPreachDateFields(checkpoint: SessionCheckpoint, request: CommitRequest | undefined): void {
  const { confirmed, draft } = checkpoint;
  const metadata = confirmed.metadata;
  const answer = request?.result;
  if (!request || !metadata || metadata.deleted || answer?.kind !== 'conflict'
    || request.baseline.resource.collection !== confirmed.resource.collection || request.baseline.resource.id !== confirmed.resource.id
    || request.baseline.metadata?.generation !== metadata.generation) return;
  for (const conflict of answer.conflicts) {
    const ordered = orderedPreachDateFieldConflict(conflict);
    if (!ordered?.queued) continue;
    const { rowId, field } = ordered;
    const target = TARGETS.find(item => item.policy.birth.field === 'preachDates' && item.field === field)!;
    const action = request[target.action]?.find(item => item.rowId === rowId) ?? request.preachDateFieldActions?.[field];
    if (!action?.time || action.rowId !== rowId || action.observedRevision > metadata.revision
      || !equalValues(rowConflictValue(action.after), conflict.mine) || !equalValues(fieldAt(draft, rowId, target), action.after)
      || equalValues(fieldAt(confirmed.value, rowId, target), action.after) || birthAt(draft, rowId, target) !== action.rowCreatedAt
      || birthAt(confirmed.value, rowId, target) !== action.rowCreatedAt) continue;
    const opening = request.command?.kind === 'update' && request.command.changes.find(change => isRowChange(change, target.policy.target(field)));
    const scope = preachDateFieldScope(opening ? opening.before.value : request.baseline.value?.preachDates, rowId, field);
    const retry = { ...action, ...(object(scope) && { scope }) };
    if (!matchesScope(draft?.preachDates, retry, target) || !matchesScope(confirmed.value?.preachDates, retry, target)) continue;
    checkpoint[target.draft] = { ...checkpoint[target.draft], [rowId]: { generation: metadata.generation, action: retry } };
  }
}

function ordinaryTimedRowEdit({ action, reviewed }: Draft): boolean {
  return action.time !== null && !reviewed && action.unseenRevision === undefined && !equalValues(action.before, action.after);
}

function rowEditMatches(action: Action, value: DocumentData | null, target: Target): boolean {
  return birthAt(value, action.rowId, target) === action.rowCreatedAt && matchesScope(value?.[target.policy.birth.field], action, target)
    && equalValues(fieldAt(value, action.rowId, target), action.after);
}

export function observedRowFieldsMatch(checkpoint: SessionCheckpoint, incoming: DocumentData,
  merged: DocumentData, awaitingOrder: boolean): boolean {
  return targetsFor(checkpoint.confirmed.resource.collection).every(target =>
    validDrafts(checkpoint, checkpoint.draft, target).every(draft => {
      const { action } = draft;
      const sameRow = [incoming, merged].every(value => birthAt(value, action.rowId, target) === action.rowCreatedAt
        && matchesScope(value[target.policy.birth.field], action, target));
      return sameRow && (equalValues(fieldAt(merged, action.rowId, target), action.after) || target.policy.target(target.field).items
        || (awaitingOrder && ordinaryTimedRowEdit(draft) && rowEditMatches(action, checkpoint.confirmed.value, target)));
    }));
}

type QueuedRows = { generation: number } & AutosaveRowFieldActions;
const asItems = (value: Value | undefined) => isAuthoredStringList(value) ? value : undefined;

/**
 * The lists put together item by item, as the page shows them once the server answered one Save of a queue: the accepted copy with what the Saves still
 * waiting and the unsent edit take out and put in. An ordinary merge would take an item of the other device, removed later in this queue, for an addition of
 * this one. A list that is not exactly what the queue made of the earlier copy is left to that merge.
 */
export function rowItemsAfterReceipt(checkpoint: SessionCheckpoint, submitted: AutosaveRowFieldActions, accepted: DocumentData | null,
  later: readonly QueuedRows[]): (draft: DocumentData | null) => DocumentData | null {
  const shown: { target: Target; id: string; items: string[] }[] = [];
  const inTurn = (queue: readonly QueuedRows[]) => [...queue].sort((first, second) => first.generation - second.generation);
  for (const target of targetsFor(checkpoint.confirmed.resource.collection)) {
    if (!target.policy.target(target.field).items) continue;
    const own = (queue: readonly AutosaveRowFieldActions[], id: string) => {
      const unsent = checkpoint[target.draft]?.[id]?.action;
      const actions = queue.flatMap(save => save[target.action]?.filter(action => action.rowId === id) ?? []);
      return unsent && !isCaptured(checkpoint, unsent, target) ? [...actions, unsent] : actions;
    };
    const apply = (items: string[], actions: readonly Action[]) => actions.reduce((list, action) => {
      const before = asItems(action.before) ?? [], after = asItems(action.after) ?? [];
      return [...list.filter(item => after.includes(item) || !before.includes(item)), ...after.filter(item => !before.includes(item) && !list.includes(item))];
    }, items);
    for (const [id, birth] of existingRowFields(accepted?.[target.policy.birth.field], target.policy.birth)) {
      const [earlier, current, next] = [checkpoint.confirmed.value, checkpoint.draft, accepted].map(value =>
        birthAt(value, id, target) === birth ? asItems(fieldAt(value, id, target)) : undefined);
      if (!earlier || !current || !next) continue;
      const expected = apply(earlier, own([submitted, ...inTurn(Object.values(checkpoint.pending))], id));
      if (expected.length === current.length && expected.every(item => current.includes(item))) shown.push({ target, id, items: apply(next, own(inTurn(later), id)) });
    }
  }
  return draft => shown.reduce((value, { target, id, items }) => {
    const field = target.policy.target(target.field);
    if (!value || equalValues(fieldAt(value, id, target), items)) return value;
    const rows = replaceExistingRowField(value[field.field], id, items, field);
    return rows === undefined ? value : { ...value, [field.field]: rows };
  }, draft);
}

/**
 * A list whose items are put together can come back from the server longer or shorter than the person left it. A Save already in the queue carries its
 * own copy of the edit; an edit not yet saved goes on from the list the page shows now, with the moment it was made.
 */
export function followMergedRowItems(checkpoint: SessionCheckpoint): void {
  for (const target of targetsFor(checkpoint.confirmed.resource.collection)) {
    const drafts = checkpoint[target.draft];
    if (!drafts || !target.policy.target(target.field).items) continue;
    const kept = Object.entries(drafts).flatMap(([id, draft]) => {
      if (rowEditMatches(draft.action, checkpoint.draft, target)) return [[id, draft] as const];
      const before = fieldAt(checkpoint.confirmed.value, id, target), after = fieldAt(checkpoint.draft, id, target);
      return isCaptured(checkpoint, draft.action, target) || before === undefined || after === undefined || equalValues(before, after) ? []
        : [[id, { ...draft, action: { ...draft.action, before, after } }] as const];
    });
    if (kept.length) checkpoint[target.draft] = Object.fromEntries(kept);
    else delete checkpoint[target.draft];
  }
}

export function retireObservedAutosaveRowFields(checkpoint: SessionCheckpoint): void {
  for (const target of targetsFor(checkpoint.confirmed.resource.collection)) {
    const drafts = checkpoint[target.draft];
    if (!drafts) continue;
    for (const { action, reviewed } of validDrafts(checkpoint, checkpoint.draft, target)) {
      if (action.time === null && !reviewed && action.unseenRevision === undefined && !equalValues(action.before, action.after)
        && equalValues(action.after, fieldAt(checkpoint.confirmed.value, action.rowId, target))) delete drafts[action.rowId];
    }
    if (!Object.keys(drafts).length) delete checkpoint[target.draft];
  }
}

function uncaptured(checkpoint: SessionCheckpoint, target: Target) {
  return validDrafts(checkpoint, checkpoint.draft, target).map(draft => draft.action).filter(action => !isCaptured(checkpoint, action, target));
}

export function hasUncapturedAutosaveRowField(checkpoint: SessionCheckpoint): boolean {
  return targetsFor(checkpoint.confirmed.resource.collection).some(target => uncaptured(checkpoint, target).length > 0);
}

const isSelectedByForm = (target: Target) =>
  target.stamp === 'group-step-duration' || target.stamp === 'council-topic-outcome' || target.stamp === 'outline-title';

/** The times a form's Save brings along; its checkpoint holds no staged edits. */
export type ManualRowTimes = { documentMetadataTime?: ActionTime | null; thoughtPlacementIds?: readonly string[]; thoughtTextId?: string;
  preachDateFieldSave?: PreachDateFieldSave };

/** When the person made exactly this edit: the stamp staged with it or the Save of its form. Unknown stays unknown. */
function authoredRowTime(checkpoint: SessionCheckpoint, saved: ManualRowTimes | undefined, target: Target,
  { rowId, rowCreatedAt, after }: Pick<Action, 'rowId' | 'rowCreatedAt' | 'after'>): ActionTime | null {
  const staged = checkpoint[target.draft]?.[rowId]?.action;
  if (staged?.rowCreatedAt === rowCreatedAt && equalValues(staged.after, after)) return staged.time;
  const dates = isPreachDate(target) ? saved?.preachDateFieldSave : undefined;
  const entered: Partial<Record<string, true>> = dates?.rowId === rowId && dates.rowCreatedAt === rowCreatedAt ? dates.fields : {};
  const selected = isSelectedByForm(target) || (target.stamp === 'thought-placement' && saved?.thoughtPlacementIds?.includes(rowId))
    || (target.stamp === 'thought-text' && saved?.thoughtTextId === rowId);
  const time = entered[target.field] || (target.field === 'churchCity' && entered.church) ? dates?.time
    : selected ? saved?.documentMetadataTime : undefined;
  return time && boundedCapturedActionTime(time) || null;
}

function manualRowActions(checkpoint: SessionCheckpoint, baseline: ResourceSnapshot, opening: DocumentData | null,
  target: Target, captured: ActionTime | null | undefined, thoughtPlacementIds?: readonly string[], thoughtTextId?: string): Action[] {
  const selectedByForm = isSelectedByForm(target);
  const selected = target.stamp === 'thought-placement' ? thoughtPlacementIds?.filter(boundedRowId)
    : target.stamp === 'thought-text' && boundedRowId(thoughtTextId) ? [thoughtTextId] : undefined;
  if ((!selectedByForm && !selected?.length) || captured === undefined || !baseline.metadata || baseline.metadata.deleted) return [];
  const time = captured === null ? null : boundedCapturedActionTime(captured);
  if (time === undefined) return [];
  const field = target.policy.target(target.field);
  const shown = existingRowFields(opening?.[field.field], field);
  const next = existingRowFields(checkpoint.draft?.[field.field], field);
  const candidates = selected ? [...new Set(selected)].map(id => [id, shown.get(id)] as const) : [...shown];
  return candidates.flatMap(([rowId, before]) => {
    const after = next.get(rowId), rowCreatedAt = birthAt(opening, rowId, target);
    return (target.policy.acceptsRowId ?? boundedRowId)(rowId) && before !== undefined && after !== undefined && !equalValues(before, after)
      && rowCreatedAt !== undefined && birthAt(checkpoint.draft, rowId, target) === rowCreatedAt
      ? [{ rowId, rowCreatedAt, before, after, time, observedRevision: baseline.metadata!.revision }] : [];
  });
}

export function captureRowFields(checkpoint: SessionCheckpoint, baseline: ResourceSnapshot,
  predecessor: CommitRequest | undefined, records: readonly CommitRequest[], manualTime?: ActionTime | null, thoughtPlacementIds?: readonly string[], thoughtTextId?: string,
  evidenceFor?: { knows: (request: CommitRequest) => boolean; receipts?: RowTextReceipts }): CapturedRowFields {
  const byId = new Map(records.map(record => [record.id, record]));
  const opening = predecessor ? predecessor.value : baseline.value;
  const knows = evidenceFor?.knows;
  const evidence = knows && evidenceFor?.receipts && equalValues(evidenceFor.receipts.head, baseline.metadata)
    && (!predecessor || knows(predecessor))
    && Object.keys(checkpoint.pending).every(id => {
      const request = byId.get(id);
      return request && knows(request);
    }) ? evidenceFor.receipts : undefined;
  const creation = knows && evidence?.creationDraft && predecessor && equalValues(checkpoint.pending[predecessor.id]?.value, predecessor.value)
    && followsAcknowledgedCreation(predecessor, byId, baseline, knows)
    ? deriveCreationRowFields(baseline, checkpoint.draft, predecessor, records, { knows, creationDraft: evidence.creationDraft }) : undefined;
  const candidate = checkpoint.remoteCandidate?.metadata;
  const receipts = !candidate || equalValues(candidate, baseline.metadata)
    || (candidate.operationId && Object.hasOwn(checkpoint.pending, candidate.operationId)) ? evidence?.rows : undefined;
  const result: CapturedRowFields = {};
  for (const target of targetsFor(baseline.resource.collection)) {
    const autosaved = uncaptured(checkpoint, target);
    // The addition already carries these words. Keep the exact edit locally for its receipt,
    // without asking the server to update a field that did not exist in the opening.
    const added = autosaved.filter(action => birthAt(opening, action.rowId, target) === undefined);
    if (added.length) (result.addedRowFields ??= {})[target.action] = added;
    const manual = manualRowActions(checkpoint, baseline, opening, target, manualTime, thoughtPlacementIds, thoughtTextId);
    const autosavedIds = new Set(autosaved.map(action => action.rowId));
    const actions = [...autosaved, ...manual.filter(action => !autosavedIds.has(action.rowId))]
      .filter(action => birthAt(opening, action.rowId, target) === action.rowCreatedAt
        && matchesScope(opening?.[target.policy.birth.field], action, target))
      .map(action => {
        // Let the server compare the actual action times. A queue link alone cannot order unseen edits.
        if (autosavedIds.has(action.rowId) && checkpoint[target.draft]?.[action.rowId]?.unseenSuccessor) return action;
        const outcome = target.action === 'councilOutcomeActions';
        const policy: RowDetailPolicy<string, Value> = outcome
          ? { ...target.policy, scopes: rows => COUNCIL_OUTCOME_POLICY.scopes?.(rows, 'outcome') }
          : target.policy;
        const scope = policy.scopes?.(opening?.[policy.birth.field], target.field)?.get(action.rowId);
        const queuedPredecessor = knownRowDetailPredecessor(predecessor, byId, baseline, policy, (request, bridged) => {
          const captured = (request[target.action] ?? (bridged ? request.creationRowOpening?.[target.action] : undefined))?.find(item => item.rowId === action.rowId);
          if (captured) return captured;
          const parent = openedOn(request, byId);
          const created = (parent !== undefined || !bridged)
            && birthAt(parent, action.rowId, target) === undefined;
          const kinds = request.councilTopicKindActions ?? request.creationFieldOpening?.actions.councilTopicKindActions;
          const changedType = outcome && kinds?.kind.rowId === action.rowId;
          if ((created || changedType) && equalValues(fieldAt(request.value, action.rowId, target), action.before)) {
            return { rowId: action.rowId, rowCreatedAt: action.rowCreatedAt, after: action.before };
          }
        }, target.field, action.rowId, action.rowCreatedAt, action.before, scope, undefined,
          action.predecessorOperationId ? undefined : knows);
        const receipt = !queuedPredecessor && !action.predecessorOperationId
          && birthAt(baseline.value, action.rowId, target) === action.rowCreatedAt
          && equalValues(fieldAt(baseline.value, action.rowId, target), action.before)
          && Object.values(checkpoint.pending).every(({ value }) => birthAt(value, action.rowId, target) === action.rowCreatedAt
            && equalValues(fieldAt(value, action.rowId, target), action.before))
          ? receipts?.[target.action]?.find(row => row.rowId === action.rowId
            && row.birth === action.rowCreatedAt && row.revision > action.observedRevision) : undefined;
        const predecessorOperationId = queuedPredecessor ?? receipt?.operationId;
        return { ...action, ...(predecessorOperationId && { predecessorOperationId }) };
      });
    const continued = creation?.[target.action]?.filter(action => !actions.some(captured => captured.rowId === action.rowId));
    if (continued?.length) actions.push(...continued);
    if (actions.length) result[target.action] = actions;
  }
  return result;
}

export function matchingRowFields(changes: FieldChange[], captured: AutosaveRowFieldActions, collection: string): AutosaveRowFieldActions {
  const result: AutosaveRowFieldActions = {};
  for (const target of targetsFor(collection)) {
    const field = target.policy.target(target.field);
    const change = target.stamp === 'preach-date-city' ? changes.find(change => isRowChange(change, field)) : undefined;
    const actions = captured[target.action]?.filter(action => matchesRowDetailBirth(changes, action, target.policy.birth)
      && matchesRowAction(changes, action, field) && matchesScope(change?.before.value, action, target)
      && matchesScope(change?.after.value, action, target));
    if (actions?.length) result[target.action] = actions;
  }
  return result;
}

/** Name the earlier queued write that supplied these exact words before the document reached the server. */
export function captureQueuedCreationRowFields(baseline: ResourceSnapshot, draft: DocumentData | null, predecessor: CommitRequest,
  records: readonly CommitRequest[], authored?: { checkpoint: SessionCheckpoint; saved?: ManualRowTimes }): AutosaveRowFieldActions {
  if (!beforeCreation(baseline)) return {};
  const captured = deriveCreationRowFields(baseline, draft, predecessor, records, { checkpoint: authored?.checkpoint });
  if (authored) for (const target of targetsFor(baseline.resource.collection)) {
    for (const action of captured[target.action] ?? []) action.time = authoredRowTime(authored.checkpoint, authored.saved, target, action);
  }
  return captured;
}

/** A city typed within the same church is an edit of the city, not a choice of church. Another church brings its own city. */
const belongsToOtherChurchField = (target: Target, before: Value, after: Value, scope: unknown, nextScope: unknown) =>
  (target.stamp === 'preach-date-church' && changesCityOnly(before, after)) || (target.stamp === 'preach-date-city' && !equalValues(scope, nextScope));

/** Choosing the shown value again is an edit of its own when no queued Save has taken it yet. */
function isQueuedRepeat(checkpoint: SessionCheckpoint | undefined, target: Target, rowId: string, value: Value): boolean {
  const action = repeatsChoice(target) ? checkpoint?.[target.draft]?.[rowId]?.action : undefined;
  return Boolean(checkpoint && action && equalValues(action.after, value) && !isCaptured(checkpoint, action, target));
}

function deriveCreationRowFields(baseline: ResourceSnapshot, draft: DocumentData | null, predecessor: CommitRequest,
  records: readonly CommitRequest[], { knows, creationDraft, checkpoint }: { knows?: (request: CommitRequest) => boolean;
    creationDraft?: DocumentData; checkpoint?: SessionCheckpoint }): AutosaveRowFieldActions {
  if (!draft || !predecessor.value) return {};
  const targets = targetsFor(baseline.resource.collection);
  if (!targets.length) return {};
  const eligible = (request: CommitRequest) => request.owner === predecessor.owner && !request.atomic
    && request.baseline.value === null && request.baseline.metadata === null
    && equalValues(request.baseline.resource, baseline.resource) && !['conflict', 'refused', 'cancelled'].includes(request.state);
  if (!eligible(predecessor)) return {};
  const chain = new Map(records.filter(eligible).map(request => [request.id, request]));
  const captured: AutosaveRowFieldActions = {};
  for (const target of targets) {
    const field = target.policy.target(target.field);
    const opening = existingRowFields(predecessor.value?.[field.field], field);
    const openingBirths = existingRowFields(predecessor.value?.[field.field], target.policy.birth);
    const authored = existingRowFields(draft[field.field], field);
    const authoredBirths = existingRowFields(draft[field.field], target.policy.birth);
    const actions = [...opening].flatMap(([rowId, before]) => {
      const rowCreatedAt = openingBirths.get(rowId);
      const after = authored.get(rowId);
      if (!rowCreatedAt || before === undefined || after === undefined
        || (equalValues(before, after) && !isQueuedRepeat(checkpoint, target, rowId, after))
        || authoredBirths.get(rowId) !== rowCreatedAt || (creationDraft && (birthAt(creationDraft, rowId, target) !== rowCreatedAt
          || !equalValues(fieldAt(creationDraft, rowId, target), after)))) return [];
      const scope = scopeAt(predecessor.value?.[field.field], rowId, target);
      if (belongsToOtherChurchField(target, before, after, scope, scopeAt(draft[field.field], rowId, target))) return [];
      const predecessorOperationId = knownRowDetailPredecessor(predecessor, chain, baseline, target.policy, request => {
        const sent = request.creationRowOpening?.[target.action]?.find(item => item.rowId === rowId);
        if (sent) return sent;
        const previous = openedOn(request, chain);
        if (previous === undefined) return;
        if (birthAt(previous, rowId, target) !== rowCreatedAt || !equalValues(fieldAt(previous, rowId, target), before)) {
          return { rowId, rowCreatedAt, after: before };
        }
      }, target.field, rowId, rowCreatedAt, before, scope, undefined, knows);
      // The server still verifies that this exact operation last wrote the row.
      return predecessorOperationId ? [{ rowId, rowCreatedAt, before, after, time: null, observedRevision: 1, predecessorOperationId,
        ...(object(scope) && { scope }) }] : [];
    });
    if (actions.length) captured[target.action] = actions;
  }
  return captured;
}

/**
 * The latest queued Save owns the words it carries until it is answered, as in a document the server knows.
 * Words typed while that Save was being stored start from it.
 */
export function registerCreationRowFields(checkpoint: SessionCheckpoint, pending: SessionCheckpoint['pending'][string],
  captured: AutosaveRowFieldActions | undefined): void {
  if (!captured || !beforeCreation(checkpoint.confirmed) || latestQueued(checkpoint)!.generation > pending.generation) return;
  const queued = Object.values(checkpoint.pending);
  for (const target of targetsFor(checkpoint.confirmed.resource.collection)) {
    for (const draft of Object.values(checkpoint[target.draft] ?? {})) {
      const { rowId, after } = draft.action;
      const carried = captured[target.action]?.find(item => item.rowId === rowId && equalValues(item.after, after));
      const before = carried ? carried.before : fieldAt(shownAfter(pending), rowId, target);
      if (before === undefined || (!carried && equalValues(before, after))) continue;
      draft.action = { ...draft.action, before, ...(carried && { time: carried.time, ...(carried.scope && { scope: carried.scope }) }) };
      if (carried) ownRowField(queued, pending, target, draft.action);
    }
  }
}

/** Only one queued Save can own the latest words of a row: the same two values can have followed each other before. */
function ownRowField(queued: readonly SessionCheckpoint['pending'][string][], owner: AutosaveRowFieldActions, target: Target, action: Action): void {
  for (const item of queued) {
    const others = item[target.action]?.filter(other => other.rowId !== action.rowId);
    if (others?.length) item[target.action] = others;
    else delete item[target.action];
  }
  owner[target.action] = [...(owner[target.action] ?? []), action];
}

export function registerRowFields(pending: AutosaveRowFieldActions & { value: DocumentData | null },
  captured: CapturedRowFields | undefined, collection: string): void {
  for (const target of targetsFor(collection)) {
    const { action } = target;
    const edits = captured?.[action];
    const additions = captured?.addedRowFields?.[action]?.filter(item => rowEditMatches(item, pending.value, target));
    if (edits || additions?.length) pending[action] = JSON.parse(JSON.stringify([...(edits ?? []), ...(additions ?? [])])) as Action[];
  }
}

export function acknowledgeRowFields(checkpoint: SessionCheckpoint, captured: AutosaveRowFieldActions): void {
  for (const target of targetsFor(checkpoint.confirmed.resource.collection)) {
    const remaining = Object.entries(checkpoint[target.draft] ?? {}).filter(([, { action }]) =>
      !captured[target.action]?.some(sent => sameCapture(action, sent)));
    if (remaining.length) checkpoint[target.draft] = Object.fromEntries(remaining);
    else delete checkpoint[target.draft];
  }
}

/** Remember exact effects of consecutive requests known to this opening. */
export function carryRowTextReceipts(checkpoint: SessionCheckpoint, accepted: ResourceSnapshot,
  previous: RowTextReceipts | undefined, request: CommitRequest | undefined, knownRequest: boolean): RowTextReceipts | undefined {
  const head = accepted.metadata;
  const prior = checkpoint.confirmed.metadata;
  if (!knownRequest || !head || head.deleted || !request || request.atomic || request.sequence !== 1 || request.id !== head.operationId
    || request.result?.kind !== 'acknowledged' || !equalValues(request.result.committed ?? request.result.snapshot.metadata, head)
    || accepted.value?.userId !== request.owner || !equalValues(request.baseline.resource, accepted.resource)
    // Another device's revisions may stand between the two copies: what this request wrote is still told by its own effect on the row.
    || (prior ? prior.generation !== head.generation || head.revision <= prior.revision
      : head.generation !== request.id || head.revision !== 1)) return;
  const contiguous = Boolean(prior) && prior!.revision + 1 === head.revision;
  const preceding = contiguous && equalValues(previous?.head, prior) ? previous : undefined;
  // A submitted successor can still depend on a different editor's save.
  if (request.predecessor && request.predecessor !== preceding?.head.operationId) return;
  const rows: RowTextReceipts['rows'] = {};
  for (const target of targetsFor(accepted.resource.collection)) {
    if (!target.policy.compareUnseenText) continue;
    const field = target.policy.target(target.field);
    const source = preceding?.rows[target.action] ?? [];
    const matchesAccepted = (rowId: string, birth: string, value: DocumentData | null) =>
      birthAt(value, rowId, target) === birth && equalValues(fieldAt(value, rowId, target), fieldAt(accepted.value, rowId, target));
    const effects = [...existingRowFields(accepted.value?.[field.field], target.policy.birth)].flatMap(([rowId, birth]) =>
      typeof birth === 'string' && !matchesAccepted(rowId, birth, checkpoint.confirmed.value) && matchesAccepted(rowId, birth, request.value)
        ? [{ rowId, birth, operationId: request.id, revision: head.revision }] : []);
    const actions = request[target.action] ?? request.creationRowOpening?.[target.action];
    const carried = [...source.filter(row => matchesAccepted(row.rowId, row.birth, checkpoint.confirmed.value)
      && !actions?.some(action => action.rowId === row.rowId)), ...effects];
    if (carried.length) rows[target.action] = carried;
  }
  // The draft at the create ACK shows which row words were already here before confirmation.
  // Revisions of another device in between were not seen: the run of own ones begins with this request.
  return { base: preceding?.base ?? (prior && !contiguous ? head.revision : prior?.revision ?? 0), head, rows, creationDraft: prior ? preceding?.creationDraft : checkpoint.draft };
}

/**
 * The row fields of Saves that left the editor live on their requests alone after a reload. Each row gets back the edit its waiting Saves made,
 * first opening to last words; words that came back to where they started (A, B, A) keep their last step, which is still an edit.
 */
export function savedRowFieldDrafts(checkpoint: SessionCheckpoint, requests: readonly CommitRequest[], replace = false): Partial<SessionCheckpoint> {
  const restored: Partial<Record<DraftKey, Record<string, Draft>>> = {};
  const generation = checkpoint.confirmed.metadata?.generation;
  if (!generation) return restored;
  for (const target of targetsFor(checkpoint.confirmed.resource.collection)) {
    const rows: Record<string, { action: Action; last: Action }> = {};
    for (const request of requests) {
      if (!checkpoint.pending[request.id]) continue;
      for (const item of request[target.action] ?? []) {
        if (!replace && checkpoint[target.draft]?.[item.rowId]) continue;
        rows[item.rowId] = { action: continuedEdit(rows[item.rowId]?.action, item), last: item };
      }
    }
    const drafts = Object.fromEntries(Object.entries(rows).map(([rowId, { action, last }]) => [rowId, { generation,
      action: equalValues(action.before, action.after) && !equalValues(last.before, last.after) ? last : action }]));
    if (Object.keys(drafts).length) restored[target.draft] = { ...(replace ? {} : checkpoint[target.draft]), ...drafts };
  }
  return restored;
}

/** Adds the edits of a saved request to those an earlier one of the same branch left there. */
export function restoreSavedRowFieldDrafts(request: CommitRequest, checkpoint: SessionCheckpoint): void {
  const generation = checkpoint.confirmed.metadata?.generation;
  if (!generation) return;
  for (const { draft, action } of targetsFor(checkpoint.confirmed.resource.collection)) {
    const saved = request[action];
    if (saved?.length) checkpoint[draft] = { ...checkpoint[draft],
      ...Object.fromEntries(saved.map(item => [item.rowId, { generation, action: continuedEdit(checkpoint[draft]?.[item.rowId]?.action, item) }])) };
  }
}

/** The same for the fields of rows, see `fieldDraftsFromOpening`. */
export function rowDraftsFromOpening(checkpoint: SessionCheckpoint, returned?: string[][]): Partial<SessionCheckpoint> {
  const { confirmed: { resource, value }, pending } = checkpoint;
  return Object.fromEntries(targetsFor(resource.collection).flatMap(target => {
    const drafts = checkpoint[target.draft];
    if (!drafts) return [];
    return [[target.draft, Object.fromEntries(Object.entries(drafts).flatMap(([id, staged]) => {
      const { predecessorOperationId, ...action } = staged.action;
      const opening = fieldAt(value, action.rowId, target);
      if (staged.reviewed || opening === undefined || birthAt(value, action.rowId, target) !== action.rowCreatedAt
        || !matchesScope(value?.[target.policy.birth.field], action, target)) return [[id, staged]];
      const accepted = acceptedOwnOpening(pending, opening, save => save[target.action]?.find(edit => edit.rowId === id && edit.rowCreatedAt === action.rowCreatedAt));
      if (equalValues(opening, action.before) && !(predecessorOperationId && pending[predecessorOperationId])) {
        return [[id, accepted ? { ...staged, action: { ...staged.action, ...accepted } } : staged]];
      }
      if (!equalValues(opening, action.after)) return [[id, { ...staged, action: { ...action, before: opening, ...accepted } }]];
      // A → B → A after B was actually saved locally. A remote edit of the same row still has to
      // meet that last action, with the real words B that the person changed, and its original time.
      const other = checkpoint.remoteCandidate;
      if (!returned || !other?.metadata || staged.generation !== other.metadata.generation
        || staged.generation !== checkpoint.confirmed.metadata?.generation || !rowEditMatches(action, checkpoint.draft, target)
        || action.unseenRevision !== undefined || equalValues(action.before, action.after) || equalValues(fieldAt(other.value, id, target), opening)
        || birthAt(other.value, id, target) !== action.rowCreatedAt || !matchesScope(other.value?.[target.policy.birth.field], action, target)
        || !Object.values(pending).some(save => save[target.action]?.some(edit => edit.rowId === id
          && edit.rowCreatedAt === action.rowCreatedAt && equalValues(edit.after, action.before)))) return [];
      returned.push(rowConflictPath(id, target.policy.target(target.field)));
      return [[id, { ...staged, action }]];
    }))]];
  }));
}

/** See `chosenOver`: the fields of the rows. */
export function rowDraftsChosenOver(source: SessionCheckpoint, shown: ResourceSnapshot, time: ActionTime | null): Partial<SessionCheckpoint> {
  return Object.fromEntries(targetsFor(shown.resource.collection).flatMap(target => {
    const rows = source[target.draft];
    if (!rows) return [];
    return [[target.draft, Object.fromEntries(Object.entries(rows).map(([rowId, staged]) => {
      const before = fieldAt(shown.value, rowId, target);
      if (before === undefined || equalValues(before, fieldAt(source.confirmed.value, rowId, target))) return [rowId, staged];
      const { predecessorOperationId: _earlier, unseenRevision: _unseen, ...action } = staged.action;
      return [rowId, { ...staged, action: { ...action, before, observedRevision: shown.metadata!.revision, time } }];
    }))]];
  }));
}

/** The document without the row fields this Save changed: each has again the words the edit was made on. */
export function beforeSavedRowFields(document: DocumentData, saved: SessionCheckpoint['pending'][string], collection: string): DocumentData {
  return targetsFor(collection).reduce((result, target) => (saved[target.action] ?? []).reduce((value, action) => {
    const field = target.policy.target(target.field);
    if (birthAt(value, action.rowId, target) !== action.rowCreatedAt || !equalValues(fieldAt(value, action.rowId, target), action.after)) return value;
    const rows = replaceExistingRowField(value[field.field], action.rowId, action.before, field);
    return rows === undefined ? value : { ...value, [field.field]: rows };
  }, result), document);
}

export function carryRowFieldDrafts(source: SessionCheckpoint, target: SessionCheckpoint,
  keep: (path: readonly string[]) => boolean, only?: (draft: DraftKey) => boolean): void {
  for (const field of targetsFor(target.confirmed.resource.collection)) {
    if (!source[field.draft] || (only && !only(field.draft))) continue;
    target[field.draft] = source[field.draft];
    const valid = validDrafts(target, target.draft, field)
      .filter(({ action }) => keep(pathOfRow(field, action.rowId, target.draft?.[field.policy.birth.field])
        ?? rowConflictPath(action.rowId, field.policy.target(field.field))));
    if (valid.length) target[field.draft] = Object.fromEntries(valid.map(item => [item.action.rowId, item]));
    else delete target[field.draft];
  }
}

export function clearRowFieldDrafts(checkpoint: SessionCheckpoint): void {
  for (const { draft } of targetsFor(checkpoint.confirmed.resource.collection)) delete checkpoint[draft];
}

export function rowFieldAckAncestor(ancestor: DocumentData | null, accepted: ResourceSnapshot,
  checkpoint: SessionCheckpoint): DocumentData | null {
  const generation = accepted.metadata?.generation;
  // The answer to a creation can already carry another device's words. The edits still queued here keep their own until the server orders them.
  const created = beforeCreation(checkpoint.confirmed);
  if (!ancestor || (!created && generation !== checkpoint.confirmed.metadata?.generation)) return ancestor;
  let rebased = ancestor;
  for (const target of targetsFor(checkpoint.confirmed.resource.collection)) {
    const field = target.policy.birth.field;
    let rows = rebased[field];
    for (const { action } of created ? creationDrafts(checkpoint, checkpoint.draft, generation, target) : validDrafts(checkpoint, checkpoint.draft, target)) {
      if (target.policy.target(target.field).items) continue;
      const stored = fieldAt(accepted.value, action.rowId, target), opening = fieldAt(ancestor, action.rowId, target);
      if (stored !== undefined && !equalValues(opening, stored) && (created || equalValues(opening, action.before))
        && birthAt(accepted.value, action.rowId, target) === action.rowCreatedAt
        && matchesScope(rows, action, target) && matchesScope(accepted.value?.[field], action, target)) {
        rows = replaceExistingRowField(rows, action.rowId, stored, target.policy.target(target.field)) ?? rows;
      }
    }
    if (rows !== rebased[field]) rebased = { ...rebased, [field]: rows };
  }
  return rebased;
}

export function sameAutosaveRowFieldCaptures(first: CommitRequest, second: CommitRequest): boolean {
  return equalValues(first.addedRowFields ?? null, second.addedRowFields ?? null)
    && targetsFor(first.baseline.resource.collection).every(({ action }) => equalValues(first[action] ?? null, second[action] ?? null));
}

/** A command names one preaching date; the rows of a new document travel in the same shape. */
export const queuedPreachDateFields = (rows: AutosaveRowFieldActions): PreachDateFieldActions => Object.fromEntries(
  TARGETS.filter(isPreachDate).flatMap(target => {
    const [action] = rows[target.action] ?? [];
    return action ? [[target.field, action]] : [];
  }));

export function pendingAutosaveRowFieldRebases(record: CommitRequest) {
  return targetsFor(record.baseline.resource.collection).flatMap(target =>
    (record[target.action] ?? []).flatMap(action => matchesScope(record.working.value?.[target.policy.birth.field], action, target)
      ? pendingRowDetailRebases(record, { [target.field]: action }, target.policy) : []));
}

/**
 * Every captured row action with `before === after` is an explicit repeat. A person chose the value that was already shown while their own earlier save of the same value still waited.
 * The three-way merge sees "no change since the earlier save" and adopts whatever the server holds now, which can be
 * another device's older action. Put the repeated value back so the server orders it by its own action time.
 * Nothing changes when the stored value already equals the repeat, so a repeat with nothing in between stays silent.
 */
export function retainQueuedRepeats(merged: DocumentData | null, opening: DocumentData | null, draft: DocumentData | null,
  stored: DocumentData | null, record: CommitRequest): DocumentData | null {
  if (!merged || !opening || !draft || !stored) return merged;
  let result = merged;
  for (const target of targetsFor(record.baseline.resource.collection)) {
    const field = target.policy.target(target.field);
    for (const action of record[target.action] ?? []) {
      if (!equalValues(action.before, action.after)) continue;
      const shown = [opening, draft, stored, result].map(value => birthAt(value, action.rowId, target));
      if (shown.some(born => born !== action.rowCreatedAt)) continue;
      if (!equalValues(fieldAt(opening, action.rowId, target), action.after) || !equalValues(fieldAt(draft, action.rowId, target), action.after)
        || equalValues(fieldAt(result, action.rowId, target), action.after)) continue;
      const rows = replaceExistingRowField(result[field.field], action.rowId, action.after, field);
      if (rows !== undefined) result = { ...result, [field.field]: rows };
    }
  }
  return result;
}

/** Keep the observed pair whole until the server can compare it with the accepted outline. */
export function retainQueuedThoughtPlacements(merged: DocumentData | null, opening: DocumentData | null, draft: DocumentData | null,
  stored: DocumentData | null, captured: CommitRequest['thoughtPlacementActions']): DocumentData | null {
  if (!merged || !opening || !draft || !stored || !captured?.length) return merged;
  const { birth } = THOUGHT_PLACEMENT_POLICY;
  const target = THOUGHT_PLACEMENT_POLICY.target(THOUGHT_PLACEMENT_POLICY.fields[0]);
  let rows = merged.thoughts;
  for (const action of captured) {
    if (!isThoughtLocation(action.after) || !equalValues(existingRowField(opening.thoughts, action.rowId, target), action.before)
      || !equalValues(existingRowField(draft.thoughts, action.rowId, target), action.after)
      || ![opening.thoughts, draft.thoughts, stored.thoughts, rows].every(value => existingRowField(value, action.rowId, birth) === action.rowCreatedAt)) continue;
    rows = replaceExistingRowField(rows, action.rowId, action.after, target) ?? rows;
  }
  return rows === merged.thoughts ? merged : { ...merged, thoughts: rows };
}

function capturedPlacementPart(conflict: ConflictDetail, action: Action): boolean {
  const key = conflict.path[2];
  if (!isThoughtPlacementPart(conflict.path, action.rowId) || (key !== 'outlinePointId' && key !== 'subPointId')
    || !isThoughtLocation(action.before) || !isThoughtLocation(action.after)) return false;
  return equalValues(conflict.base.value ?? null, action.before[key]) && equalValues(conflict.mine.value ?? null, action.after[key]);
}

export function isCapturedAutosaveRowFieldConflict(conflict: ConflictDetail, record: CommitRequest): boolean {
  const collection = record.baseline.resource.collection;
  return targetsFor(collection).some(target => record[target.action]?.some(action =>
    isCapturedRowConflict(target.nested?.rowId(conflict.path) === action.rowId
      ? { ...conflict, path: rowConflictPath(action.rowId, target.policy.target(target.field)) } : conflict, action, target.policy.target(target.field))
    || (target.stamp === 'thought-placement' && capturedPlacementPart(conflict, action))));
}

export function isAutosaveRowFieldPath(path: readonly string[] | undefined, collection: string): boolean {
  return Boolean(path && targetsFor(collection).some(target => (target.policy.acceptsRowId ?? boundedRowId)(rowOfPath(target, path))));
}

export function hasAutosaveRowFieldCaptures(record: CommitRequest): boolean {
  return targetsFor(record.baseline.resource.collection).some(({ action }) => Boolean(record[action]?.length));
}

/**
 * The rows an edit of this request was captured for that the stored copy no longer has: no list, no such id, or the same id with
 * another birth (deleted there and created again). `words` are the latest the draft holds in the edited field.
 */
export function missingAutosaveRowTargets(stored: DocumentData, record: CommitRequest, draft: DocumentData | null = null,
  conflicts: readonly ConflictDetail[] = []): { list: string; id: string; words?: string }[] {
  const collection = record.baseline.resource.collection;
  const resolved = new Set(conflicts.flatMap(({ code, path }) =>
    code === OUTLINE_TITLE_SETTLED || code === OUTLINE_TITLE_QUEUED ? outlineTitleId(path, collection) ?? [] : []));
  return targetsFor(collection).flatMap(target => (record[target.action] ?? []).flatMap(action => {
    if ((target.stamp === 'outline-title' && resolved.has(action.rowId)) || birthAt(stored, action.rowId, target) === action.rowCreatedAt) return [];
    const words = fieldAt(draft, action.rowId, target);
    return [{ list: target.policy.birth.field, id: action.rowId, ...(typeof words === 'string' && words ? { words } : {}) }];
  }));
}

export function missingAutosaveRowFieldTarget(stored: DocumentData, record: CommitRequest, conflicts: readonly ConflictDetail[] = []): boolean {
  return missingAutosaveRowTargets(stored, record, null, conflicts).length > 0;
}
