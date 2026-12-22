'use client';

import { z } from 'zod';

import { DOCUMENT_BOOKKEEPING_FIELDS } from '@/utils/documentBookkeeping';
import { isEmptyGroupMeetingDefault } from '@/utils/groupMeeting';
import { isPreparationConfirmation, isPreparationTextField, type PreparationConfirmation, type PreparationTextField } from '@/utils/preparationFieldValues';
import { isSermonTextRecoveryField, SERMON_TEXT_RECOVERY_FIELDS, type SermonTextRecoveryField } from '@/utils/sermonTextRecoveryFields';
import { projectServiceOrderStep, stepGap } from '@/utils/serviceOrderStepPlacement';

import { ACCOUNT_PREFERENCE_TARGETS, type AccountPreferenceField } from './accountPreference';
import { boundedCapturedActionTime } from './actionClock';
import { actionTimeBoundsSchema, actionTimeSchema as actionTime } from './actionClockCodec';
import { orderActionProjections } from './atomicCommits';
import { copyCheckpoint, isSaved, keepSaved } from './checkpointCopy';
import { isCouncilOutcome, type CouncilOutcome } from './councilOutcomeAction';
import { provesStandaloneCreation } from './deletionOrdering';
import { autosaveFieldTargets, holdIncompatibleAutosaveProofs } from './documentFieldAction';
import { latestQueued, shownAfter } from './editedVersion';
import { editorResourceFromIdentity, isListActionEditor, isSermonChoiceRecoveryIdentity, readManualScopeIdentity } from './editorIdentity';
import { recoverExegeticalPointProofs } from './exegeticalPointCapture';
import { readField } from './fieldValues';
import { outlinePlacementField } from './outlinePlacementResource';
import { unpackPendingNoteText } from './pendingNoteText';
import { diffFields, equalValues, getResourcePolicy, isValidIdentifier, matchesOutlinePointPlacement, validServiceOrderPlacementGap, validServiceOrderStepGap, validateCommand } from './protocol';
import { recoverySources } from './recoveryPresence';
import { recoveryOrigins } from './recoverySource';
import { hasRowProofTarget, rowProofKeys, unreadableRowProofs, validRecoveredRowProofs } from './rowFieldAutosave';
import { isSermonChurchFill, type SermonChurchFill } from './sermonChurchFill';
import { validSermonChurchRecovery } from './sermonChurchRecovery';
import { readRootPointOrder, retainedRootOrderChanged } from './sermonPointMoveRecovery';
import { changedPreparationChecks, validPreparationCheckRetry } from './sermonPreparationCheckRecovery';
import { changedSermonTextFields, sermonTextRetryMatches } from './sermonTextRecovery';
import { isUnfinishedServiceOrderReference } from './serviceOrderInput';
import { serviceOrderInputSchema } from './serviceOrderInputCodec';
import { placementSteps, retainedStepOrderChanged } from './serviceOrderStepPlacement';
import { DataSession, hasUnreadableDraftProof } from './session';
import { readDraftActionTimes } from './storedActionTimes';
import { validateNoteContentTracking } from './studyNoteContentCapture';
import { json, serviceOrderPlacementComparison, snapshotSchema } from './transport.client';

import type { CommitRequest } from './commits';
import type { CheckpointRecoveryStore, EditorRecord, RecoveryCheckpoint } from './controller';
import type { SessionCheckpoint } from './session';
import type { DocumentData, ConflictDetail, FieldValue, ResourceRef, ResourceSnapshot } from './types';

const id = z.string().refine(isValidIdentifier);
const fieldSchema = z.discriminatedUnion('exists', [z.object({ exists: z.literal(false) }), z.object({ exists: z.literal(true), value: json })]);
const groupPlacementWitness = z.array(z.object({ id, templateId: id }));
const groupPlacementGap = z.object({ previous: id.nullable(), next: id.nullable() });
const groupPlacementCapture = z.object({
  generation: id.nullable(), before: groupPlacementWitness, after: groupPlacementWitness,
  placement: z.object({ stepId: id, opening: groupPlacementGap, destination: groupPlacementGap,
    observedRevision: z.number().int().safe().nonnegative(), time: actionTimeBoundsSchema.nullable(), predecessorOperationId: id.optional(), queueId: id.optional() }),
});
const councilWitness = z.array(z.object({ id }));
const councilPlacementCapture = groupPlacementCapture.extend({ before: councilWitness, after: councilWitness });
const observedRevision = z.number().int().safe().nonnegative();
const commentPlaceObservation = z.object({ before: fieldSchema, after: fieldSchema, paragraph: fieldSchema,
  observedRevision: observedRevision.positive(), time: actionTime, predecessorOperationId: id.optional(),
  compound: z.literal(true).optional(), reviewed: z.literal(true).optional() });
const outlineSection = z.enum(['introduction', 'main', 'conclusion']);
const outlineGap = groupPlacementGap.extend({ section: outlineSection });
const outlineWitness = z.object({ introduction: councilWitness, main: councilWitness, conclusion: councilWitness });
const outlinePlacement = z.object({ generation: id.nullable(), before: outlineWitness, after: outlineWitness,
  placement: z.object({ pointId: id, opening: outlineGap, destination: outlineGap, observedRevision, time: actionTime, predecessorOperationId: id.optional() }),
});
const fieldAction = z.object({ observedRevision, time: actionTime, predecessorOperationId: id.optional() });
const textAction = fieldAction.extend({ before: z.string(), after: z.string() });
const autosaveDraft = z.object({ generation: id, editGeneration: observedRevision.optional() });
const groupFieldDraft = autosaveDraft.extend({ action: textAction });
const rowAction = fieldAction.extend({ rowId: z.string().min(1), rowCreatedAt: z.string(), unseenRevision: observedRevision.optional() });
function rowValues<T extends z.ZodTypeAny>(value: T) {
  return rowAction.extend({ before: value, after: value });
}
function rowDrafts<T extends z.ZodTypeAny>(action: T) {
  return z.record(z.string().min(1), z.object({ generation: id, reviewed: z.literal(true).optional(), unseenSuccessor: z.literal(true).optional(), action }));
}
const storedRowValue = z.union([z.string(), z.number().finite(), z.boolean(), z.null(), z.record(json)]);
const storedRowAction = rowValues(storedRowValue);
const titleAction = rowValues(z.string());
const nullableTitleAction = rowValues(z.string().nullable());
const listAction = rowValues(z.array(z.string()));
const preachDateCityAction = nullableTitleAction.extend({ scope: z.object({ id: z.string(), name: z.string() }) });
const preachDateChurchAction = rowValues(z.object({ id: z.string(), name: z.string(), city: z.string().optional() }));
const fieldValueAction = fieldAction.extend({ before: fieldSchema, after: fieldSchema });
const fieldValueDraft = autosaveDraft.extend({ action: fieldValueAction });
const noteDeletionSpans = z.array(z.object({ start: z.number().int().nonnegative(), count: z.number().int().positive() }));
const noteContentDraft = fieldValueDraft.extend({ noteDeletion: z.object({ opening: z.string(), spans: noteDeletionSpans }).optional().catch(undefined), noteReturn: z.literal(true).optional() });
const noteContentReturn = fieldValueDraft.extend({ deletions: noteDeletionSpans.optional() });
const commentKindObservation = fieldValueAction.extend({ reference: fieldSchema });
const exegeticalPointDraft = fieldAction.extend({
  nodeId: z.string().min(1).max(128), kind: z.enum(['title', 'remove']), generation: id,
  title: z.string().nullable(), ancestors: z.array(z.string().min(1)), removedPointId: z.string().min(1).max(128).optional(),
});
const unreadableExegeticalProof = exegeticalPointDraft.pick({ nodeId: true, kind: true, generation: true, ancestors: true });
const unreadableExegeticalAddress = unreadableExegeticalProof.extend({ pendingAddition: z.literal(true).optional() });
const accountPreferenceField = z.custom<AccountPreferenceField>(field => ACCOUNT_PREFERENCE_TARGETS.some(target => target.field === field));
const accountPreferenceFields = z.array(accountPreferenceField).min(1).max(ACCOUNT_PREFERENCE_TARGETS.length)
  .refine(fields => new Set(fields).size === fields.length);
const checkpointConflict = z.object({
  path: z.array(z.string()), base: fieldSchema, mine: fieldSchema, theirs: fieldSchema, code: z.string().optional(),
  outlineSubpointIds: z.array(id).max(32).optional(),
  orderedOutlineSubpoints: z.array(z.object({ id, side: z.enum(['local', 'remote']) })).max(32).optional(),
  studyNoteReferenceOpening: fieldSchema.optional(),
  hardQuestionListVersions: z.object({ local: fieldSchema, remote: fieldSchema, undecided: z.array(z.string()) }).optional(),
});
const pendingShape = {
  commentPlaceAction: commentPlaceObservation.optional(), outlinePointPlacement: outlinePlacement.optional(),
  commentKindAction: commentKindObservation.optional(),
  groupFlowStepPlacement: groupPlacementCapture.optional(), councilTopicPlacement: councilPlacementCapture.optional(),
  generation: observedRevision, value: z.unknown(), screen: z.unknown().optional(), operations: z.array(id).optional(), amendedScratchAppend: z.enum(['captured', 'conflict']).optional(),
  scratchTextConflict: z.object({ id, createdAt: z.string().min(1), words: z.string() }).optional(),
  borrowedRowText: z.literal(true).optional(), planCells: z.array(id).optional(),
  borrowedManualScope: z.string().refine(value => readManualScopeIdentity(value) !== null).optional(),
  groupTitleAction: textAction.optional(), groupStatusAction: textAction.optional(), groupDescriptionAction: fieldValueAction.optional(),
  studyNoteContentAction: fieldValueAction.optional(), studyNoteTitleAction: fieldValueAction.optional(), studyNoteTypeAction: fieldValueAction.optional(),
  councilTitleAction: textAction.optional(), councilDateAction: fieldValueAction.optional(), councilLifecycleAction: fieldValueAction.optional(),
  councilOutcomeActions: z.array(storedRowAction).optional(), councilTopicTitleActions: z.array(titleAction).optional(),
  groupBlockTitleActions: z.array(titleAction).optional(), groupStepTitleActions: z.array(nullableTitleAction).optional(),
  councilTopicSummaryActions: z.array(nullableTitleAction).optional(), councilTopicTextActions: z.array(nullableTitleAction).optional(), thoughtTextActions: z.array(titleAction).optional(), thoughtFragmentActions: z.array(listAction).optional(),
  groupBlockContentActions: z.array(titleAction).optional(), groupStepNotesActions: z.array(nullableTitleAction).optional(),
  groupBlockStatusActions: z.array(titleAction).optional(), groupStepDurationActions: z.array(storedRowAction).optional(),
  thoughtLockActions: z.array(storedRowAction).optional(), thoughtPlacementActions: z.array(storedRowAction).optional(),
  outlineTitleActions: z.array(titleAction).optional(), scratchTextActions: z.array(titleAction).optional(), outlineNoteActions: z.array(nullableTitleAction).optional(), preachDateNotesActions: z.array(nullableTitleAction).optional(),
  preachDateAudienceActions: z.array(nullableTitleAction).optional(), preachDateCityActions: z.array(preachDateCityAction).optional(),
  preachDateChurchActions: z.array(preachDateChurchAction).optional(),
} satisfies Record<keyof SessionCheckpoint['pending'][string], z.ZodTypeAny>;
const sourceNoteSelection = z.discriminatedUnion('exists', [z.object({ exists: z.literal(false) }),
  z.object({ exists: z.literal(true), value: z.array(id) })]);
const sourceNoteLinkCapture = z.object({
  opening: z.object({ sermonId: id, generation: id.nullable(), revision: observedRevision, selected: sourceNoteSelection, pending: z.array(id) }),
  action: z.object({ observedRevision, time: actionTime, reviewed: z.literal(true).optional(),
    changes: z.array(z.object({ noteId: id, linked: z.boolean(), queueId: id.optional(), predecessorOperationId: id.optional(),
      prior: z.object({ before: z.boolean(), observedRevision: observedRevision.nullable(), time: actionTime }).optional() })).min(1) }),
});
const sermonNoteOpening = z.object({
  sermonId: id, generation: id.nullable(), legacyBirth: z.string().min(1).optional(), pending: z.array(id), text: z.string().nullable(), observedRevision: observedRevision.nullable().optional(),
  target: z.union([
    z.object({ kind: z.literal('scratch'), id, createdAt: z.string().min(1) }),
    z.object({ kind: z.enum(['point', 'subpoint']), id }),
  ]),
});
const rankAnchor = z.object({ id, generation: id.nullable() });
const rankGap = z.object({ previous: rankAnchor.nullable(), next: rankAnchor.nullable() });
const rankRetry = z.object({ generation: id.nullable(), before: fieldSchema, rank: z.number().finite(),
  afterRequests: z.array(id).optional(), placement: z.object({ opening: rankGap, destination: rankGap,
    observedRevision, time: actionTime, predecessorOperationId: id.optional() }),
});
const stepRetry = z.object({ generation: id.nullable(), shownIds: z.array(id),
  placement: z.object({ stepId: id, opening: groupPlacementGap, destination: groupPlacementGap,
    observedRevision, time: actionTime, predecessorOperationId: id.optional() }),
});
const groupTextDecision = z.object({
  path: z.array(z.string()), birth: z.string().nullable(), mine: z.union([z.string(), z.number(), z.boolean(), z.null(), z.custom<CouncilOutcome>(isCouncilOutcome)]),
  stored: z.union([z.string(), z.number(), z.boolean(), z.null(), z.custom<CouncilOutcome>(isCouncilOutcome)]), side: z.enum(['local', 'remote']),
  time: actionTime.optional(),
  row: z.record(z.string(), z.unknown()).optional(), removedBy: z.enum(['local', 'remote']).optional(),
  linkedSteps: z.array(z.record(z.string(), z.unknown())).optional(),
});

const privateFieldDecision = groupTextDecision.omit({ row: true, linkedSteps: true }).extend({
  witness: z.string().min(1).optional(),
  mine: z.union([z.string(), z.number(), z.null(), z.custom<CouncilOutcome>(isCouncilOutcome)]),
  stored: z.union([z.string(), z.number(), z.null(), z.custom<CouncilOutcome>(isCouncilOutcome)]),
});

const recordSchema = z.object({
  owner: id, editorId: z.string().min(1), prepared: z.unknown().nullable(), unfinalized: z.array(id).default([]),
  completedCommits: z.array(id).optional(),
  resumedQuestionId: id.optional(),
  autoSaveOnResume: z.boolean().optional(),
  planCellAlternative: z.literal(true).optional(),
  recoveryVersion: z.string().min(1).optional(),
  retainedManualChoice: z.object({ base: z.unknown(), decidingEditorId: z.string().min(1).optional(),
    groupStepPlacement: groupPlacementCapture.optional(), groupFieldsGeneration: id.nullable().optional(),
    councilTopicPlacement: councilPlacementCapture.optional(), councilFieldsGeneration: id.nullable().optional(),
    outlinePointPlacement: outlinePlacement.optional(), templateFieldsGeneration: id.nullable().optional(),
    sourceNoteLinks: sourceNoteLinkCapture.optional(), sermonNoteText: sermonNoteOpening.optional(), sermonFieldsGeneration: id.nullable().optional(), commentText: z.literal(true).optional(),
    fieldsGeneration: id.nullable().optional() }).optional(),
  recoveryOrigins: z.array(z.object({ id: z.string().min(1), version: z.string().min(1) })).optional(),
  recoverySources: z.array(z.object({ id: z.string().min(1) })).optional(),
  checkpoint: z.object({
    confirmed: snapshotSchema, draft: z.unknown(), dirty: z.boolean(), editGeneration: z.number().int().safe().nonnegative(),
    remoteCandidate: snapshotSchema.nullable(),
    conflicts: z.array(checkpointConflict).default([]),
    unreadableAutosaveOpening: z.object({ generation: id, revision: observedRevision }).optional(),
    unreadableScalarProof: z.array(z.string()).min(1).max(Math.max(ACCOUNT_PREFERENCE_TARGETS.length, SERMON_TEXT_RECOVERY_FIELDS.length)).optional(),
    unreadableRowProofs: z.array(z.object({ field: z.enum(['councilOutcomeDrafts', 'councilTopicTitleDrafts', 'councilTopicSummaryDrafts', 'councilTopicTextDrafts', 'groupBlockTitleDrafts',
      'groupStepTitleDrafts', 'groupBlockContentDrafts', 'groupStepNotesDrafts', 'groupBlockStatusDrafts', 'groupStepDurationDrafts', 'thoughtLockDrafts', 'thoughtPlacementDrafts', 'thoughtTextDrafts', 'thoughtFragmentDrafts', 'outlineTitleDrafts', 'scratchTextDrafts', 'outlineNoteDrafts', 'preachDateNotesDrafts',
      'preachDateAudienceDrafts', 'preachDateCityDrafts', 'preachDateChurchDrafts', 'thoughtRemoval', 'scratchRemoval']),
      rowId: z.string().min(1), birth: z.string(), generation: id, returnedToOpening: z.literal(true).optional(), unproven: z.literal(true).optional(), verifiedRevision: observedRevision.optional(),
      scratchRemovalReceipts: z.array(z.object({ operationId: id, editGeneration: observedRevision,
        changes: z.array(z.object({ path: z.tuple([id]), before: fieldSchema, after: fieldSchema })) })).optional() })).optional(),
    exegeticalPointDrafts: z.array(exegeticalPointDraft).max(32).optional(),
    guardedScratchText: sermonNoteOpening.optional(),
    planCellDrafts: z.record(id, z.object({ opening: z.string(), text: z.string(), unverified: z.literal(true).optional(), time: actionTime.optional(), follows: id.optional() }).and(z.union([
      z.object({ generation: id, observedRevision: observedRevision.positive() }),
      z.object({ generation: z.null(), observedRevision: z.null(), legacyBirth: z.string().optional() }),
    ]))).optional(),
    serviceOrderInputs: z.record(z.string(), serviceOrderInputSchema).optional(),
    unreadableExegeticalProofs: z.array(unreadableExegeticalAddress).max(32).optional(),
    serviceOrderPlacementComparison: serviceOrderPlacementComparison.optional(),
    accountPreferenceRetry: z.union([
      z.object({ field: accountPreferenceField, time: actionTime }).strict(),
      z.object({ fields: accountPreferenceFields, time: actionTime }).strict(),
    ]).optional(),
    sermonChurchRecovery: z.object({ generation: id,
      observation: z.object({ before: fieldSchema, after: fieldSchema, observedRevision, time: actionTime, reviewed: z.literal(true).optional() }).strict().optional(),
      fill: z.custom<SermonChurchFill>(isSermonChurchFill).optional(),
    }).strict().optional(),
    preparationCheckRetry: z.object({ field: z.custom<PreparationConfirmation>(isPreparationConfirmation), generation: id,
      action: z.object({ before: fieldSchema, after: fieldSchema, observedRevision, time: actionTime, reviewed: z.literal(true).optional() }).strict() }).strict().optional(),
    sermonTextRetry: z.object({ field: z.custom<SermonTextRecoveryField>(isSermonTextRecoveryField), generation: id,
      action: z.object({ before: fieldSchema, after: fieldSchema, observedRevision, time: actionTime, reviewed: z.literal(true).optional() }).strict() }).strict().optional(),
    preparationTextRetry: z.object({ field: z.custom<PreparationTextField>(isPreparationTextField), generation: id,
      action: z.object({ before: fieldSchema, after: fieldSchema, observedRevision, time: actionTime }).strict() }).strict().optional(),
    privateFieldReview: z.object({ revision: z.number().int().safe().nonnegative(),
      decisions: z.array(privateFieldDecision), groupCopySources: z.array(id).optional() }).optional(),
    groupMeetingReview: z.object({ generation: id, rowId: z.string().min(1), rowCreatedAt: z.string().min(1),
      fields: z.object({ location: nullableTitleAction.optional(), audience: nullableTitleAction.optional() }).optional(),
      date: rowValues(z.string()).omit({ rowCreatedAt: true }).optional(),
    }).optional(),
    groupTextReview: z.object({ requestId: id, revision: z.number().int().safe().nonnegative(),
      decisions: z.array(groupTextDecision), separateDraft: z.literal(true).optional() }).optional(),
    sourceNoteLinkRetry: sourceNoteLinkCapture.optional(),
    serviceOrderPlacementRetry: rankRetry.optional(),
    serviceOrderStepPlacementRetry: stepRetry.optional(),
    unreadableServiceOrderStepPlacement: z.literal(true).optional(),
    outlinePointPlacementRetry: outlinePlacement.optional(),
    unreadableOutlinePointPlacement: z.literal(true).optional(),
    reviewedSermonOutlineOrder: z.object({ generation: id.nullable(), observedRevision, before: outlineWitness, after: outlineWitness }).optional(),
    groupFlowStepPlacementRetry: groupPlacementCapture.optional(),
    councilTopicPlacementRetry: councilPlacementCapture.optional(),
    groupTitleDraft: groupFieldDraft.optional(), groupStatusDraft: groupFieldDraft.optional(), groupDescriptionDraft: fieldValueDraft.optional(),
    studyNoteContentDraft: noteContentDraft.optional(), studyNoteTitleDraft: fieldValueDraft.optional(), studyNoteTypeDraft: fieldValueDraft.optional(),
    studyNoteContentReturn: noteContentReturn.optional(),
    commentKindDraft: autosaveDraft.extend({ action: commentKindObservation }).optional(),
    commentPlaceDraft: autosaveDraft.extend({ action: commentPlaceObservation }).optional(),
    councilTitleDraft: groupFieldDraft.optional(), councilDateDraft: fieldValueDraft.optional(),
    councilLifecycleDraft: fieldValueDraft.optional(), councilTopicTitleDrafts: rowDrafts(titleAction).optional(),
    councilTopicSummaryDrafts: rowDrafts(nullableTitleAction).optional(),
    councilTopicTextDrafts: rowDrafts(nullableTitleAction).optional(),
    councilOutcomeDrafts: rowDrafts(storedRowAction).optional(),
    groupBlockTitleDrafts: rowDrafts(titleAction).optional(), groupBlockStatusDrafts: rowDrafts(titleAction).optional(),
    groupStepTitleDrafts: rowDrafts(nullableTitleAction).optional(),
    groupBlockContentDrafts: rowDrafts(titleAction).optional(), groupStepNotesDrafts: rowDrafts(nullableTitleAction).optional(), groupStepDurationDrafts: rowDrafts(storedRowAction).optional(),
    thoughtTextDrafts: rowDrafts(titleAction).optional(), thoughtFragmentDrafts: rowDrafts(listAction).optional(), thoughtLockDrafts: rowDrafts(storedRowAction).optional(), thoughtPlacementDrafts: rowDrafts(storedRowAction).optional(),
    outlineTitleDrafts: rowDrafts(titleAction).optional(), scratchTextDrafts: rowDrafts(titleAction).optional(), outlineNoteDrafts: rowDrafts(nullableTitleAction).optional(), preachDateNotesDrafts: rowDrafts(nullableTitleAction).optional(),
    preachDateAudienceDrafts: rowDrafts(nullableTitleAction).optional(), preachDateCityDrafts: rowDrafts(preachDateCityAction).optional(),
    preachDateChurchDrafts: rowDrafts(preachDateChurchAction).optional(),
    pending: z.record(id, z.object(pendingShape)),
  } satisfies Record<keyof SessionCheckpoint | 'preparationTextRetry', z.ZodTypeAny>),
});
const sameResource = (a: ResourceRef, b: ResourceRef) => a.collection === b.collection && a.id === b.id;
const clone = <T,>(value: T): T => JSON.parse(JSON.stringify(value)) as T;
export const recoveryCheckpointId = (owner: string, editorId: string): string => JSON.stringify([owner, editorId]);

/** Decode the same owner-scoped physical identity for discovery, forking and retirement. */
export function recoveryCheckpointEditorId(owner: string, sourceId: unknown): string | null {
  if (typeof sourceId !== 'string') return null;
  let identity: unknown;
  try { identity = JSON.parse(sourceId); } catch { return null; }
  return Array.isArray(identity) && identity.length === 2 && identity[0] === owner && typeof identity[1] === 'string'
    && sourceId === recoveryCheckpointId(owner, identity[1]) ? identity[1] : null;
}

const { confirmed: _confirmed, draft: _draft, dirty: _dirty, editGeneration: _generation,
  remoteCandidate: _remote, conflicts: _conflicts, pending: _pending, unreadableScalarProof: _unreadableScalars,
  unreadableRowProofs: _unreadableRows, unreadableExegeticalProofs: _unreadablePoints, ...checkpointEvidence } = recordSchema.shape.checkpoint.shape;
const { generation: _intentGeneration, value: _intentValue, screen: _intentScreen, operations: _operations,
  borrowedManualScope: _borrow, ...pendingEvidence } = pendingShape;

/**
 * The codec reports the names of unreadable observations once per page session, without values or text.
 * An unreadable clock may be dropped while the rest of its observation survives validation. A reporter or console
 * that throws is ignored here, so a diagnostic never decides whether a draft is readable. The reporter lives in a
 * global slot so the Jest setup can collect names without loading this module first.
 */
export type DroppedEvidenceReporter = (fields: readonly string[]) => void;
const DROPPED_EVIDENCE_REPORTER = Symbol.for('preacher.dataEngine.droppedEvidenceReporter');
const reportedFields = new Set<string>();
const sayDroppedEvidence: DroppedEvidenceReporter = fields => {
  const unsaid = fields.filter(field => !reportedFields.has(field));
  if (!unsaid.length) return;
  unsaid.forEach(field => reportedFields.add(field));
  console.error('Data engine dropped unreadable checkpoint evidence:', unsaid.join(', '));
};
function reportDroppedEvidence(fields: readonly string[]): void {
  try {
    const installed = (globalThis as unknown as Record<symbol, DroppedEvidenceReporter | undefined>)[DROPPED_EVIDENCE_REPORTER];
    (installed ?? sayDroppedEvidence)(fields);
  } catch { /* A diagnostic that fails says nothing. */ }
}

type Fields = Record<string, unknown>;
const isFields = (value: unknown): value is Fields => typeof value === 'object' && value !== null && !Array.isArray(value);
/**
 * Every proof a producer writes nests at most four levels (a row map, its row, the action, a flat before/after).
 * A proof deeper than the bound is unreadable and is dropped before any recursive parse — this one or the record's
 * own second parse — can come near the stack limit; a parser that throws drops it too.
 */
const MAX_PROOF_DEPTH = 32;
function nestsDeeperThan(value: unknown, limit: number): boolean {
  const open: Array<[unknown, number]> = [[value, 1]];
  for (let next = open.pop(); next; next = open.pop()) {
    const [node, depth] = next;
    if (typeof node !== 'object' || node === null) continue;
    if (depth > limit) return true;
    for (const child of Object.values(node)) open.push([child, depth + 1]);
  }
  return false;
}
function accepts(schema: z.ZodTypeAny, value: unknown): boolean {
  if (nestsDeeperThan(value, MAX_PROOF_DEPTH)) return false;
  try { return schema.safeParse(value).success; } catch { return false; }
}

function splitRowProofs(key: string, raw: unknown) {
  if (!isFields(raw)) return;
  const schema = (checkpointEvidence as Record<string, z.ZodTypeAny>)[key];
  const readable: [string, unknown][] = [];
  for (const [rowId, proof] of Object.entries(raw)) {
    const candidate = !nestsDeeperThan(proof, MAX_PROOF_DEPTH) ? draftWithoutUnreadableClock(proof) : proof;
    if (accepts(schema, { [rowId]: candidate })) readable.push([rowId, candidate]);
  }
  return Object.fromEntries(readable);
}

/** Drop the clock alone when the rest of the observation can still order an edit by its revision. */
function withoutUnreadableClock(value: unknown): unknown {
  if (!isFields(value) || value.time === null || boundedCapturedActionTime(value.time)) return value;
  return { ...value, time: null };
}

function draftWithoutUnreadableClock(value: unknown): unknown {
  return isFields(value) ? { ...value, action: withoutUnreadableClock(value.action) } : value;
}

const clockFallbacks: Readonly<Record<string, (value: unknown) => unknown>> = {
  groupTitleDraft: draftWithoutUnreadableClock,
  groupStatusDraft: draftWithoutUnreadableClock,
  groupDescriptionDraft: draftWithoutUnreadableClock,
  studyNoteContentDraft: draftWithoutUnreadableClock, studyNoteContentReturn: draftWithoutUnreadableClock,
  studyNoteTitleDraft: draftWithoutUnreadableClock, studyNoteTypeDraft: draftWithoutUnreadableClock,
  commentKindDraft: draftWithoutUnreadableClock, commentPlaceDraft: draftWithoutUnreadableClock,
  councilTitleDraft: draftWithoutUnreadableClock,
  councilDateDraft: draftWithoutUnreadableClock,
  councilLifecycleDraft: draftWithoutUnreadableClock,
  exegeticalPointDrafts: value => Array.isArray(value) ? value.map(withoutUnreadableClock) : value,
  serviceOrderInputs: value => isFields(value)
    ? Object.fromEntries(Object.entries(value).map(([key, input]) => [key, withoutUnreadableClock(input)])) : value,
};

/** Keep the words and core fields even when an optional observation cannot be read. */
function withoutInvalidProof(fields: Fields, schemas: Record<string, z.ZodTypeAny>, prefix: string, dropped: string[]): Fields {
  let kept = fields;
  for (const [key, schema] of Object.entries(schemas)) {
    const value = fields[key];
    if (value === undefined || accepts(schema, value)) continue;
    if (kept === fields) kept = { ...fields };
    const withoutClock = !prefix && Object.hasOwn(clockFallbacks, key) && !nestsDeeperThan(value, MAX_PROOF_DEPTH)
      ? clockFallbacks[key](value) : undefined;
    if (withoutClock !== undefined && accepts(schema, withoutClock)) kept[key] = withoutClock;
    else delete kept[key];
    dropped.push(prefix + key);
  }
  return kept;
}

function recoverPointEvidence(checkpoint: Fields, raw: unknown, confirmed: ResourceSnapshot,
  pendingOpening: DocumentData | undefined, dropped: string[]): Fields {
  const list = Array.isArray(raw) && raw.length <= 32 ? raw : undefined;
  const points = list?.map(item => {
    if (nestsDeeperThan(item, MAX_PROOF_DEPTH)) return {};
    const draft = exegeticalPointDraft.safeParse(withoutUnreadableClock(item));
    const address = unreadableExegeticalProof.safeParse(item);
    return { draft: draft.success ? draft.data : undefined, address: address.success ? address.data : undefined,
      removedPointId: isFields(item) ? item.removedPointId : undefined };
  }) ?? [];
  const recovered = recoverExegeticalPointProofs(confirmed, checkpoint.draft as DocumentData, pendingOpening, points, !list);
  if (!recovered?.damaged) return checkpoint;
  dropped.push('exegeticalPointDrafts');
  const held = unreadableExegeticalAddress.array().max(32).safeParse(checkpoint.unreadableExegeticalProofs ?? []);
  const addresses = new Map((held.success ? held.data : []).map(address => [address.nodeId, address]));
  for (const address of recovered.held) addresses.set(address.nodeId, address);
  return { ...checkpoint, exegeticalPointDrafts: recovered.readable.length ? recovered.readable : undefined,
    unreadableExegeticalProofs: addresses.size ? [...addresses.values()].slice(0, 32) : undefined };
}

function submittedCheckpointValue(checkpoint: Fields): Fields | undefined {
  const pending = isFields(checkpoint.pending) ? Object.values(checkpoint.pending).filter(isFields) : [];
  const latest = pending.reduce<Fields | undefined>((last, item) => typeof item.generation === 'number'
    && (!last || item.generation > Number(last.generation)) ? item : last, undefined);
  // A Save of one branch does not carry the words of the others. The screen after it did.
  const shown = latest?.screen ?? latest?.value;
  return isFields(shown) ? shown : undefined;
}

/** An order's private numeric rank needs the exact move and its neighbour identities. */
function recoverRankRetry(checkpoint: Fields, confirmed: Fields, held: readonly unknown[]) {
  const retry = checkpoint.serviceOrderPlacementRetry as z.infer<typeof rankRetry> | undefined;
  const opening = confirmed.value, draft = checkpoint.draft, resource = confirmed.resource;
  if (!isFields(opening) || !isFields(draft) || !isFields(resource)) return { retry: undefined, review: false };
  const before = readField(opening as DocumentData, ['rank']);
  const mine = readField(draft as DocumentData, ['rank']);
  const metadata = isFields(confirmed.metadata) ? confirmed.metadata : undefined;
  const valid = retry && mine.exists && retry.rank === mine.value && equalValues(before, retry.before)
    && retry.generation === (metadata?.generation ?? null) && !metadata?.deleted
    && retry.placement.observedRevision <= Number(metadata?.revision ?? 0) && typeof resource.id === 'string'
    && validServiceOrderPlacementGap(retry.placement.opening, resource.id)
    && validServiceOrderPlacementGap(retry.placement.destination, resource.id);
  if (valid) return { retry, review: false };
  const latest = submittedCheckpointValue(checkpoint);
  const submitted = latest ? readField(latest as DocumentData, ['rank']) : before;
  return { retry: undefined, review: held.includes('rank') || !equalValues(mine, submitted) };
}

/** A step move owns the relative order only, even when its draft contains independent text. */
function recoverStepRetry(checkpoint: Fields, confirmed: Fields) {
  const opening = isFields(confirmed.value) && placementSteps(confirmed.value.steps);
  const draft = isFields(checkpoint.draft) && placementSteps(checkpoint.draft.steps);
  if (!opening || !draft) return { retry: undefined, review: undefined };
  const submitted = placementSteps(submittedCheckpointValue(checkpoint)?.steps) ?? opening;
  const retry = checkpoint.serviceOrderStepPlacementRetry as z.infer<typeof stepRetry> | undefined;
  const metadata = isFields(confirmed.metadata) ? confirmed.metadata : undefined;
  if (retry && retry.generation === (metadata?.generation ?? null) && !metadata?.deleted
    && retry.placement.observedRevision <= Number(metadata?.revision ?? 0)
    && equalValues(retry.shownIds, submitted.map(step => step.id))) {
    const { stepId, opening: source, destination } = retry.placement;
    const positioned = validServiceOrderStepGap(source, stepId) && validServiceOrderStepGap(destination, stepId)
      && equalValues(source, stepGap(submitted, stepId)) && projectServiceOrderStep(submitted, stepId, destination);
    if (positioned && equalValues(destination, stepGap(positioned, stepId))
      && equalValues(positioned.map(step => step.id), draft.map(step => step.id))) return { retry, review: undefined };
  }
  const review = checkpoint.unreadableServiceOrderStepPlacement === true || retainedStepOrderChanged(submitted, draft);
  return { retry: undefined, review: review ? true as const : undefined };
}

function recoverSermonPointRetry(checkpoint: Fields, confirmed: Fields, hadRetry: boolean) {
  const opening = isFields(confirmed.value) && readRootPointOrder(confirmed.value.outline);
  const draft = isFields(checkpoint.draft) && readRootPointOrder(checkpoint.draft.outline);
  if (!opening || !draft) return { retry: undefined, review: undefined, reviewed: undefined };
  const submitted = readRootPointOrder(submittedCheckpointValue(checkpoint)?.outline) ?? opening;
  const retry = checkpoint.outlinePointPlacementRetry as z.infer<typeof outlinePlacement> | undefined;
  const reviewed = checkpoint.reviewedSermonOutlineOrder as SessionCheckpoint['reviewedSermonOutlineOrder'];
  const metadata = isFields(confirmed.metadata) ? confirmed.metadata : undefined;
  if (!hadRetry && reviewed && reviewed.generation === (metadata?.generation ?? null) && !metadata?.deleted
    && reviewed.observedRevision <= Number(metadata?.revision ?? 0)
    && equalValues(reviewed.before, opening) && equalValues(reviewed.after, draft)) return { retry: undefined, review: undefined, reviewed };
  if (retry && retry.generation === (metadata?.generation ?? null) && !metadata?.deleted
    && retry.placement.observedRevision <= Number(metadata?.revision ?? 0)
    && equalValues(retry.before, submitted) && equalValues(retry.after, draft)
    && matchesOutlinePointPlacement(retry.before, retry.after, retry.placement)) return { retry, review: undefined, reviewed: undefined };
  const review = checkpoint.unreadableOutlinePointPlacement === true || retainedRootOrderChanged(submitted, draft);
  return { retry: undefined, review: review ? true as const : undefined, reviewed: undefined };
}

/** Validate recovered disk data before it can enter a controller or another account. */
export function validateRecoveryRecord(value: unknown, owner: string, editorId: string, resource?: ResourceRef): EditorRecord {
  value = readDraftActionTimes(unpackPendingNoteText(value), 'checkpoint');
  const dropped: string[] = [];
  let checked = value;
  if (isFields(value) && isFields(value.checkpoint)) {
    const guarded = value.checkpoint.guardedScratchText;
    if (guarded !== undefined && !accepts(sermonNoteOpening, guarded)) {
      // Dropping this opening would authorize an ordinary Save with the wrong text revision.
      throw new Error('Guarded scratch text opening is unreadable');
    }
    let checkpoint = withoutInvalidProof(value.checkpoint, checkpointEvidence, '', dropped);
    if (checkpoint.privateFieldReview === undefined && accepts(checkpointEvidence.privateFieldReview, checkpoint.privateGroupTextReview)
      && checkpoint.privateGroupTextReview !== undefined) {
      checkpoint = { ...checkpoint, privateFieldReview: checkpoint.privateGroupTextReview };
    }
    const confirmed = checkpoint.confirmed;

    if (isFields(checkpoint.pending)) {
      const pending = checkpoint.pending;
      const kept = Object.fromEntries(Object.entries(pending).map(([operationId, intent]) =>
        [operationId, isFields(intent) ? withoutInvalidProof(intent, pendingEvidence, 'pending.', dropped) : intent]));
      if (Object.keys(kept).some(operationId => kept[operationId] !== pending[operationId])) checkpoint = { ...checkpoint, pending: kept };
    }
    const collection = isFields(confirmed) && isFields(confirmed.resource) && confirmed.resource.collection;
    if (collection === 'sermons' && isFields(confirmed)) {
      const { retry, review, reviewed } = recoverSermonPointRetry(checkpoint, confirmed,
        value.checkpoint.outlinePointPlacementRetry !== undefined);
      if (retry !== checkpoint.outlinePointPlacementRetry || review !== checkpoint.unreadableOutlinePointPlacement
        || reviewed !== checkpoint.reviewedSermonOutlineOrder) {
        checkpoint = { ...checkpoint, outlinePointPlacementRetry: retry, unreadableOutlinePointPlacement: review, reviewedSermonOutlineOrder: reviewed };
      }
    } else if ((collection !== 'planTemplates' && checkpoint.outlinePointPlacementRetry !== undefined)
      || checkpoint.unreadableOutlinePointPlacement !== undefined || checkpoint.reviewedSermonOutlineOrder !== undefined) {
      const { outlinePointPlacementRetry: retry, unreadableOutlinePointPlacement: _held, reviewedSermonOutlineOrder: _reviewed, ...rest } = checkpoint;
      checkpoint = collection === 'planTemplates' ? { ...rest, outlinePointPlacementRetry: retry } : rest;
    }
    if (collection === 'serviceOrders' && isFields(confirmed)) {
      const { retry, review } = recoverStepRetry(checkpoint, confirmed);
      if (retry !== checkpoint.serviceOrderStepPlacementRetry || review !== checkpoint.unreadableServiceOrderStepPlacement) {
        checkpoint = { ...checkpoint, serviceOrderStepPlacementRetry: retry, unreadableServiceOrderStepPlacement: review };
      }
    } else if (checkpoint.serviceOrderPlacementRetry !== undefined || checkpoint.serviceOrderStepPlacementRetry !== undefined
      || checkpoint.unreadableServiceOrderStepPlacement !== undefined) {
      const { serviceOrderPlacementRetry: _rank, serviceOrderStepPlacementRetry: _step,
        unreadableServiceOrderStepPlacement: _held, ...rest } = checkpoint;
      checkpoint = rest;
    }
    if (dropped.length || checkpoint.unreadableScalarProof !== undefined || collection === 'serviceOrders') {
      const held = Array.isArray(checkpoint.unreadableScalarProof) ? checkpoint.unreadableScalarProof : [];
      const fields: string[] = typeof collection === 'string' ? autosaveFieldTargets(collection).filter(target => held.includes(target.field)
        || (dropped.includes(target.draft) && checkpoint[target.draft] === undefined)).map(target => target.field) : [];
      if (collection === 'users') {
        const lostRetry = dropped.includes('accountPreferenceRetry') && checkpoint.accountPreferenceRetry === undefined;
        const retry = value.checkpoint.accountPreferenceRetry;
        const field = accountPreferenceField.safeParse(isFields(retry) ? retry.field : undefined);
        const batch = accountPreferenceFields.safeParse(isFields(retry) ? retry.fields : undefined);
        const malformedShape = isFields(retry) && Object.hasOwn(retry, 'field') && Object.hasOwn(retry, 'fields');
        const namedFields = malformedShape ? undefined : field.success ? [field.data] : batch.success ? batch.data : undefined;
        const opening = isFields(confirmed) && isFields(confirmed.value) ? confirmed.value as DocumentData : null;
        const draft = isFields(checkpoint.draft) ? checkpoint.draft as DocumentData : null;
        for (const { field, path } of ACCOUNT_PREFERENCE_TARGETS) {
          // When the retry cannot identify its field, keep every possible pending preference under review.
          if (held.includes(field) || (lostRetry && (!namedFields || namedFields.includes(field)) && opening && draft
            && !equalValues(readField(opening, path), readField(draft, path)))) fields.push(field);
        }
      }
      if (collection === 'sermons' && isFields(confirmed)) {
        const opening = isFields(confirmed.value) ? confirmed.value as DocumentData : null;
        const draft = isFields(checkpoint.draft) ? checkpoint.draft as DocumentData : null;
        fields.push(...held.filter(field => field === 'church' || isSermonTextRecoveryField(field) || isPreparationConfirmation(field)));
        if (dropped.includes('preparationCheckRetry') && opening && draft) fields.push(...changedPreparationChecks(opening, draft));
        if (dropped.includes('sermonChurchRecovery')) fields.push('church');
        if (dropped.includes('sermonTextRetry') || dropped.includes('preparationTextRetry')) {
          const { sermonTextRetry: _invalid, preparationTextRetry: _legacy, ...rest } = checkpoint;
          checkpoint = rest;
          if (opening && draft) fields.push(...changedSermonTextFields(opening, draft));
        }
      }
      if (collection === 'serviceOrders' && isFields(confirmed)) {
        const { retry, review } = recoverRankRetry(checkpoint, confirmed, held);
        if (retry !== checkpoint.serviceOrderPlacementRetry) checkpoint = { ...checkpoint, serviceOrderPlacementRetry: retry };
        if (review) fields.push('rank');
      }
      if (fields.length || checkpoint.unreadableScalarProof !== undefined) checkpoint = { ...checkpoint, unreadableScalarProof: fields.length ? [...new Set(fields)] : undefined };
    }
    const rawExegeticalProofs = value.checkpoint.exegeticalPointDrafts;
    const checkPointProofs = collection === 'sermons' && rawExegeticalProofs !== undefined;
    if (typeof collection === 'string' && isFields(checkpoint.draft)) {
      const original = value.checkpoint;
      const rowKeys = Object.keys(original).filter(key => original[key] !== undefined && hasRowProofTarget(collection, key));
      const ordinary = rowProofKeys(collection);
      const editGeneration = checkpoint.editGeneration;
      const pending = isFields(checkpoint.pending) ? Object.values(checkpoint.pending).filter(isFields) : [];
      const latestPending = pending.reduce<Fields | undefined>((latest, intent) =>
        typeof intent.generation === 'number' && (!latest || Number(latest.generation) < intent.generation) ? intent : latest, undefined);
      const pendingOpening = submittedCheckpointValue(checkpoint) as DocumentData | undefined;
      const submittedBeforeDraft = typeof editGeneration === 'number' && typeof latestPending?.generation === 'number'
        && latestPending.generation < editGeneration ? pendingOpening : undefined;
      // Only the submitted part of a draft can rely on the queue to recover the proof.
      const unsentKeys = submittedBeforeDraft || (!pending.length && checkpoint.dirty === true) ? ordinary : [];
      const checkOpening = rowKeys.length > 0 || unsentKeys.length > 0 || checkPointProofs;
      const parsed = checkOpening ? snapshotSchema.safeParse(confirmed) : undefined;
      const pendingRowOpenings = rowKeys.length ? pending.flatMap(intent => typeof editGeneration === 'number'
        && typeof intent.generation === 'number' && intent.generation < editGeneration && isFields(intent.value)
        ? [intent.value as DocumentData] : []) : [];
      const rows = parsed?.success ? rowKeys.flatMap(key => {
        const structurallyReadable = checkpoint[key] ?? splitRowProofs(key, original[key]);
        const source = { confirmed: parsed.data, draft: checkpoint.draft as EditorRecord['checkpoint']['draft'] };
        const readable = validRecoveredRowProofs(source, key, isFields(structurallyReadable) ? structurallyReadable : {}, pendingRowOpenings);
        const lost = !isFields(structurallyReadable) || Object.keys(readable).length !== Object.keys(structurallyReadable).length;
        if (!lost && !dropped.includes(key)) return [];
        dropped.push(key);
        checkpoint = { ...checkpoint, [key]: Object.keys(readable).length ? readable : undefined };
        const damaged = isFields(original[key]) ? original[key] : undefined;
        return unreadableRowProofs(source, key, readable, { submitted: submittedBeforeDraft, damaged })
          .map(address => address.returnedToOpening || !ordinary.includes(key) ? address : { ...address, unproven: true as const });
      }) : [];
      const missing = parsed?.success ? unsentKeys.flatMap(key => {
        const known = original[key];
        const source = { confirmed: parsed.data, draft: checkpoint.draft as EditorRecord['checkpoint']['draft'] };
        return unreadableRowProofs(source, key, isFields(known) ? known : {}, { submitted: submittedBeforeDraft, missing: true })
          .map(address => address.returnedToOpening ? address : { ...address, unproven: true as const });
      }) : [];
      if (rows.length || missing.length) {
        const existing = Array.isArray(checkpoint.unreadableRowProofs) ? checkpoint.unreadableRowProofs : [];
        // Keep the established order and any explicit decision (e.g. a lock from a refused request) on reopen.
        const distinct = new Map<string, Fields>();
        for (const row of [...existing, ...rows, ...missing].filter(isFields)) {
          const id = JSON.stringify([row.field, row.rowId, row.birth, row.generation]);
          if (!distinct.has(id) || (row.returnedToOpening && !distinct.get(id)?.returnedToOpening)) distinct.set(id, row);
        }
        checkpoint = { ...checkpoint, unreadableRowProofs: [...distinct.values()] };
      }
      if (checkPointProofs && parsed?.success) {
        checkpoint = recoverPointEvidence(checkpoint, rawExegeticalProofs, parsed.data, submittedBeforeDraft, dropped);
      }
    }
    if (checkpoint !== value.checkpoint) checked = { ...value, checkpoint };
  }
  if (dropped.length) reportDroppedEvidence([...new Set(dropped)]);
  const record = decodeRecoveryRecord(checked, owner, editorId, resource);
  const { checkpoint } = record;
  const { metadata, resource: ref } = checkpoint.confirmed;
  const alreadyHeld = isFields(value) && isFields(value.checkpoint)
    && (value.checkpoint.unreadableRowProofs !== undefined || value.checkpoint.unreadableScalarProof !== undefined);
  // Bind newly discovered damage only once. Later reads (e.g. after an older Save) must keep the original revision.
  if (!alreadyHeld && metadata && !metadata.deleted && (checkpoint.unreadableRowProofs?.some(row => row.unproven)
    || ((ref.collection === 'groups' || ref.collection === 'councils') && checkpoint.unreadableScalarProof?.length))) {
    checkpoint.unreadableAutosaveOpening = { generation: metadata.generation, revision: metadata.revision };
  }
  return record;
}

function validateScopedEvidence(record: z.infer<typeof recordSchema>, collection: string): void {
  const pendingIntents = Object.values(record.checkpoint.pending);
  if (collection !== 'groups' && (record.retainedManualChoice?.groupStepPlacement
    || record.retainedManualChoice?.groupFieldsGeneration !== undefined || record.checkpoint.groupFlowStepPlacementRetry
    || pendingIntents.some(intent => intent.groupFlowStepPlacement))) throw new Error('Group placement checkpoint identity mismatch');
  if (collection !== 'councils' && (record.retainedManualChoice?.councilTopicPlacement
    || record.retainedManualChoice?.councilFieldsGeneration !== undefined || record.checkpoint.councilTopicPlacementRetry
    || pendingIntents.some(intent => intent.councilTopicPlacement))) throw new Error('Council placement checkpoint identity mismatch');
  if (collection !== 'planTemplates' && record.retainedManualChoice?.templateFieldsGeneration !== undefined) {
    throw new Error('Template recovery checkpoint identity mismatch');
  }
  if (collection !== 'sermons' && record.retainedManualChoice?.sermonFieldsGeneration !== undefined) {
    throw new Error('Sermon recovery checkpoint identity mismatch');
  }
  if (!outlinePlacementField(collection)
    && (record.retainedManualChoice?.outlinePointPlacement || pendingIntents.some(intent => intent.outlinePointPlacement))) {
    throw new Error('Outline checkpoint identity mismatch');
  }
}

/**
 * The content of a Save that has passed this codec once, with the document it was read for. It is frozen (`checkpointCopy.ts`),
 * so reading it again can say nothing new: every letter typed stores the editor's copy with all its unsent Saves.
 */
const readContent = new WeakMap<object, { address: string; content: unknown }>();

/** Core fields, identity and ownership stay strict. */
function decodeRecoveryRecord(value: unknown, owner: string, editorId: string, resource?: ResourceRef): EditorRecord {
  const record = recordSchema.parse(value);
  const ref = record.checkpoint.confirmed.resource;
  if (record.owner !== owner || record.editorId !== editorId || (resource && !sameResource(resource, ref))
    || (record.checkpoint.remoteCandidate && !sameResource(ref, record.checkpoint.remoteCandidate.resource))) throw new Error('Checkpoint identity mismatch');
  if (record.retainedManualChoice?.commentText && ref.collection !== 'studyNotes') throw new Error('Comment text checkpoint identity mismatch');
  if (record.checkpoint.serviceOrderInputs && ref.collection !== 'serviceOrders') throw new Error('Service input checkpoint identity mismatch');
  if (record.planCellAlternative && (ref.collection !== 'sermons' || record.autoSaveOnResume !== false || record.prepared !== null
    || record.unfinalized.length || Object.keys(record.checkpoint.pending).length
    || Object.keys(record.checkpoint.planCellDrafts ?? {}).length !== 1)) throw new Error('Plan cell alternative identity mismatch');
  const guarded = record.checkpoint.guardedScratchText;
  if (!guarded && record.checkpoint.dirty && isSermonChoiceRecoveryIdentity(editorId, 'sermon-scratch-text')) {
    throw new Error('Guarded scratch text opening is missing');
  }
  if (guarded && (ref.collection !== 'sermons' || guarded.sermonId !== ref.id || guarded.target.kind !== 'scratch'
    || typeof guarded.text !== 'string')) throw new Error('Guarded scratch text checkpoint identity mismatch');
  const note = record.retainedManualChoice?.sermonNoteText;
  if (note && (ref.collection !== 'sermons' || note.sermonId !== ref.id)) throw new Error('Sermon note checkpoint identity mismatch');
  const sourceLinks = [record.checkpoint.sourceNoteLinkRetry, record.retainedManualChoice?.sourceNoteLinks];
  if (sourceLinks.some(links => links && (ref.collection !== 'sermons' || links.opening.sermonId !== ref.id
    || links.action.observedRevision !== links.opening.revision))) throw new Error('Source note checkpoint identity mismatch');
  const groupTextReview = record.checkpoint.groupTextReview;
  if (groupTextReview && (!['groups', 'councils'].includes(ref.collection) || !record.checkpoint.pending[groupTextReview.requestId])) {
    throw new Error('Group text review checkpoint identity mismatch');
  }
  validateScopedEvidence(record, ref.collection);
  const document = (data: unknown) => snapshotSchema.parse({ resource: ref, value: data, metadata: null }).value;
  const policy = getResourcePolicy(ref.collection);
  const ownedDocument = (data: unknown, createIntent = false) => {
    const value = document(data);
    if (policy.ownerField === 'id' ? ref.id !== owner : value !== null && value[policy.ownerField] !== owner
      && !(createIntent && !Object.prototype.hasOwnProperty.call(value, policy.ownerField))) throw new Error('Checkpoint document ownership mismatch');
    return value;
  };
  ownedDocument(record.checkpoint.confirmed.value);
  if (record.checkpoint.remoteCandidate) ownedDocument(record.checkpoint.remoteCandidate.value);
  const field = (input: z.infer<typeof fieldSchema>): FieldValue => input.exists
    ? { exists: true, value: document({ value: input.value })!.value } : { exists: false };
  const prepared = record.prepared === null ? null : validateCommand(record.prepared);
  if (prepared && (prepared.owner !== owner || !sameResource(prepared.resource, ref)
    || !Object.prototype.hasOwnProperty.call(record.checkpoint.pending, prepared.operationId))) throw new Error('Prepared checkpoint identity mismatch');
  const conflicts: ConflictDetail[] = record.checkpoint.conflicts.map(({ studyNoteReferenceOpening, hardQuestionListVersions, ...conflict }) => ({
    ...conflict, base: field(conflict.base), mine: field(conflict.mine), theirs: field(conflict.theirs),
    ...(studyNoteReferenceOpening && { studyNoteReferenceOpening: field(studyNoteReferenceOpening) }),
    ...(hardQuestionListVersions && { hardQuestionListVersions: {
      local: field(hardQuestionListVersions.local), remote: field(hardQuestionListVersions.remote), undecided: hardQuestionListVersions.undecided,
    } }),
  }));
  const createIntent = record.checkpoint.confirmed.value === null && record.checkpoint.confirmed.metadata === null;
  // The words are in the Saves themselves. Without this aid a form's answer is compared with the form's own copy.
  const readableScreen = (data: unknown) => { try { return data === undefined ? undefined : ownedDocument(data, createIntent); } catch { return undefined; } };
  const address = JSON.stringify([owner, ref.collection, ref.id, createIntent]);
  const stored = (value as { checkpoint: { pending: Record<string, Record<string, unknown>> } }).checkpoint.pending;
  const pending = Object.fromEntries(Object.entries(record.checkpoint.pending).map(([operationId, intent]) => {
    const { commentPlaceAction: place, commentKindAction: kind, screen: shown, ...held } = intent;
    const known = (content: unknown) => {
      const read = isSaved(content) ? readContent.get(content) : undefined;
      return read?.address === address ? read : undefined;
    };
    const screen = known(shown) ? shown : readableScreen(shown);
    if ((place || kind) && ref.collection !== 'studyNotes') throw new Error('Comment checkpoint identity mismatch');
    const decoded = { ...held, value: known(intent.value) ? intent.value as DocumentData : ownedDocument(intent.value, createIntent), ...(screen ? { screen } : {}),
      ...(kind && { commentKindAction: { ...kind, before: field(kind.before), after: field(kind.after), reference: field(kind.reference) } }),
      ...(place && { commentPlaceAction: { ...place, before: field(place.before), after: field(place.after), paragraph: field(place.paragraph) } }) };
    return [operationId, Object.fromEntries(Object.entries(decoded).map(([name, read]) => {
      const before = stored[operationId][name], again = known(before);
      if (again) return [name, again.content];
      const content = keepSaved(read);
      for (const one of [before, content]) if (isSaved(one)) readContent.set(one, { address, content });
      return [name, content];
    })) as typeof decoded];
  })) as SessionCheckpoint['pending'];
  const retainedManualChoice = record.retainedManualChoice && {
    ...record.retainedManualChoice, base: ownedDocument(record.retainedManualChoice.base),
  };
  const groupReview = groupTextReview && { ...groupTextReview, decisions: groupTextReview.decisions.map(decision => ({
    ...decision, row: decision.row ? document(decision.row)! : undefined,
    linkedSteps: decision.linkedSteps?.map(step => document(step)!),
  })) };
  const { preparationTextRetry: legacyRetry, ...decoded } = record.checkpoint;
  const competingRetries = decoded.sermonTextRetry && legacyRetry && !equalValues(decoded.sermonTextRetry, legacyRetry);
  const checkpoint: SessionCheckpoint = { ...decoded, draft: ownedDocument(decoded.draft, createIntent), pending, conflicts, groupTextReview: groupReview };
  // Old group editors could stage their view's empty default alongside unrelated words.
  if (ref.collection === 'groups' && checkpoint.confirmed.value && checkpoint.draft
    && isEmptyGroupMeetingDefault(checkpoint.confirmed.value.meetingDates, checkpoint.draft.meetingDates)
    && !prepared && !record.unfinalized.length && !Object.keys(pending).length && !retainedManualChoice
    && !checkpoint.groupMeetingReview && !conflicts.some(({ path }) => path[0] === 'meetingDates')) {
    delete checkpoint.draft.meetingDates;
  }
  validateNoteContentTracking(checkpoint);
  holdIncompatibleAutosaveProofs(checkpoint);
  const church = checkpoint.sermonChurchRecovery;
  if (church && !validSermonChurchRecovery(checkpoint, church)) {
    delete checkpoint.sermonChurchRecovery;
    if (ref.collection === 'sermons') checkpoint.unreadableScalarProof = [...new Set([...(checkpoint.unreadableScalarProof ?? []), 'church'])];
  } else if (church && !church.observation && checkpoint.confirmed.value && checkpoint.draft
    && !equalValues(readField(checkpoint.confirmed.value, ['church']), readField(checkpoint.draft, ['church']))) {
    checkpoint.unreadableScalarProof = [...new Set([...(checkpoint.unreadableScalarProof ?? []), 'church'])];
  }
  const checkRetry = checkpoint.preparationCheckRetry;
  if (checkRetry && !validPreparationCheckRetry(checkpoint, checkRetry)) {
    delete checkpoint.preparationCheckRetry;
    if (ref.collection === 'sermons' && checkpoint.confirmed.value && checkpoint.draft) {
      const changed = changedPreparationChecks(checkpoint.confirmed.value, checkpoint.draft);
      if (changed.length) checkpoint.unreadableScalarProof = [...new Set([...(checkpoint.unreadableScalarProof ?? []), ...changed])];
    }
  }
  const retry = checkpoint.sermonTextRetry ?? legacyRetry;
  if (retry && !competingRetries && sermonTextRetryMatches(checkpoint, retry)) checkpoint.sermonTextRetry = retry;
  else if (retry) {
    delete checkpoint.sermonTextRetry;
    if (ref.collection === 'sermons' && checkpoint.confirmed.value && checkpoint.draft) {
      const changed = changedSermonTextFields(checkpoint.confirmed.value, checkpoint.draft);
      if (changed.length) checkpoint.unreadableScalarProof = [...new Set([...(checkpoint.unreadableScalarProof ?? []), ...changed])];
    }
  }
  // The copy of the state is made apart, so that it shares the content of the Saves; its place among the fields stays.
  return { ...clone({ ...record, retainedManualChoice, prepared, checkpoint: {} }),
    checkpoint: hasUnreadableDraftProof(checkpoint) ? DataSession.restore(checkpoint).checkpoint() : copyCheckpoint(checkpoint) } as EditorRecord;
}

export function isRecoverableCheckpoint(record: EditorRecord): boolean {
  return record.checkpoint.dirty
    || Object.values(record.checkpoint.serviceOrderInputs ?? {}).some(input => input.retainedOnly || isUnfinishedServiceOrderReference(input))
    || record.prepared !== null || Object.keys(record.checkpoint.pending).length > 0 || record.unfinalized.length > 0;
}

export function isResumableStudyNoteReturn(record: EditorRecord): boolean {
  const { checkpoint, prepared, unfinalized } = record;
  if (prepared || unfinalized.length || Object.keys(checkpoint.pending).length || checkpoint.conflicts.length) return false;
  if (checkpoint.studyNoteContentReturn) return !checkpoint.dirty && !checkpoint.remoteCandidate;
  const active = checkpoint.studyNoteContentDraft;
  return Boolean(active?.noteReturn && checkpoint.dirty && checkpoint.confirmed.value && checkpoint.draft
    && (checkpoint.remoteCandidate || equalValues(readField(checkpoint.confirmed.value, ['content']), active.action.before))
    && diffFields(checkpoint.confirmed.value, checkpoint.draft).every(({ path }) => path[0] === 'content'));
}

/** An unsubmitted return sleeps in this editor's record until a matching server copy makes it pending work. */
export function shouldRetainCheckpoint(record: EditorRecord): boolean {
  return isRecoverableCheckpoint(record) || record.checkpoint.studyNoteContentReturn !== undefined;
}

/** A submitted projection is distinct from a checkpoint that also contains private work. */
export function isOnlySubmittedCopy(record: EditorRecord, includes: (requestId: string) => boolean,
  matchesDraft: (value: DocumentData | null, requestId: string) => boolean = value => equalValues(value, record.checkpoint.draft)): boolean {
  const { checkpoint, prepared, unfinalized } = record;
  const pending = Object.entries(checkpoint.pending);
  return !prepared && !unfinalized.length && pending.every(([id]) => includes(id))
    && pending.some(([id, intent]) => intent.generation === checkpoint.editGeneration && matchesDraft(intent.value, id));
}

/** The server may have stamped a new revision on a draft without changing the submitted words. */
function onlyConfirmedStamps(value: DocumentData, draft: DocumentData, stored: DocumentData): boolean {
  return diffFields(value, draft).every(({ path, after }) => (path[0] === 'rev' || path[0] === 'updatedAt')
    && equalValues(after, readField(stored, path)));
}

/** A returned heading Save already offered by its form has no separate scratch draft to reopen. */
export function isOnlyBorrowedFormCopy(record: EditorRecord, includes: (requestId: string) => boolean, shown?: SessionCheckpoint) {
  const { confirmed, draft } = record.checkpoint;
  return isOnlySubmittedCopy(record, includes, (value, id) => {
    if (equalValues(value, draft)) return true;
    return Boolean(value && draft && confirmed.value && confirmed.resource.collection === 'sermons'
      && !record.retainedManualChoice && !record.recoveryOrigins?.length && !record.recoverySources?.length
      && shown && confirmed.metadata?.generation && confirmed.metadata.generation === shown.confirmed.metadata?.generation
      && equalValues(value, shown.pending[id]?.value) && onlyConfirmedStamps(value, draft, confirmed.value));
  });
}

/** A submitted creation already followed by Delete contributes no independent draft to reopen. */
export function isOnlyRemovedCreationCopy(record: EditorRecord, creations: ReadonlySet<string>): boolean {
  const { checkpoint } = record;
  return checkpoint.confirmed.value === null && !checkpoint.conflicts.length && !checkpoint.remoteCandidate
    && !record.retainedManualChoice && isOnlySubmittedCopy(record, id => creations.has(id));
}

/** These creation forms recover only words outside their still-delivering Save requests. */
export function isOnlyQueuedCreationCopy(record: EditorRecord, queued: ReadonlyMap<string, CommitRequest>): boolean {
  const { checkpoint, retainedManualChoice } = record;
  const { confirmed, conflicts, remoteCandidate, pending } = checkpoint;
  if (!['groups', 'series', 'councils', 'planTemplates', 'sermons'].includes(confirmed.resource.collection) || confirmed.value !== null || confirmed.metadata
    || conflicts.length || remoteCandidate || retainedManualChoice || checkpoint.groupMeetingReview || checkpoint.groupTextReview) return false;
  return isOnlySubmittedCopy(record, id => {
    const request = queued.get(id);
    return Boolean(request && request.owner === record.owner && sameResource(request.baseline.resource, confirmed.resource)
      && request.value !== null && equalValues(request.value, pending[id].value));
  });
}

/** Requests arrive in predecessor order. Prove each pre-creation update's generation once. */
function councilCreationQueue(record: EditorRecord, requests: ReadonlyMap<string, CommitRequest>): ReadonlySet<string> {
  const { confirmed } = record.checkpoint;
  const generation = confirmed.metadata?.generation;
  const proven = new Set<string>();
  if (!generation || confirmed.metadata?.deleted || confirmed.value?.userId !== record.owner) return proven;
  for (const request of requests.values()) {
    const { baseline, working, predecessor, command } = request;
    if (request.owner !== record.owner || !sameResource(baseline.resource, confirmed.resource)
      || baseline.value !== null || baseline.metadata !== null || !request.value || request.atomic || request.retentionScope
      || !['queued', 'prepared', 'acknowledged'].includes(request.state)
      || (working.metadata && (working.metadata.deleted || working.metadata.generation !== generation))) continue;
    if (predecessor === null) {
      if (request.id === generation && request.state === 'acknowledged' && provesStandaloneCreation(request)) proven.add(request.id);
      continue;
    }
    if (request.editorId !== record.editorId) continue;
    // Older queues may have collected the answer once this exact update was prepared against it.
    const preparedOnGeneration = !requests.has(predecessor) && request.initialized && request.sequence === 0
      && command?.kind === 'update' && command.operationId === request.id && command.owner === record.owner
      && sameResource(command.resource, confirmed.resource) && command.generation === generation
      && sameResource(working.resource, confirmed.resource) && working.metadata?.generation === generation
      && working.value?.userId === record.owner;
    if (proven.has(predecessor) || preparedOnGeneration) proven.add(request.id);
  }
  return proven;
}

// Discovery may show uncertain copies right away and check current storage once more after the journal answers.
export type RecoveryCheck = { recheckAfter: (ready: Promise<void>) => void } | 'recheck';

/** The reopened page of these documents continues its queued Saves, so a closed copy of them repeats what is on the screen. */
export const resumesQueuedSaves = (collection: string | undefined) => collection === 'councils' || collection === 'groups';

/**
 * Suppress only a closed copy that the open editor has already resumed.
 * Independent branches are still offered when neither is shown in the returning editor.
 */
export function isOnlyQueuedCopy(record: EditorRecord, shown: SessionCheckpoint, queued: ReadonlyMap<string, CommitRequest>,
  requests: ReadonlyMap<string, CommitRequest>,
  needsRecovery: (operationId: string) => boolean): boolean {
  const { checkpoint, retainedManualChoice } = record;
  const { confirmed, conflicts, remoteCandidate, pending } = checkpoint;
  if (!resumesQueuedSaves(confirmed.resource.collection) || checkpoint.groupMeetingReview || checkpoint.groupTextReview || !confirmed.value || confirmed.metadata?.deleted
    || !record.autoSaveOnResume || conflicts.length || remoteCandidate || retainedManualChoice || hasUnreadableDraftProof(checkpoint)
    || checkpoint.councilTopicPlacementRetry || checkpoint.serviceOrderPlacementComparison
    || !sameResource(shown.confirmed.resource, confirmed.resource) || shown.confirmed.metadata?.generation !== confirmed.metadata?.generation
    || shown.conflicts.length || shown.remoteCandidate) return false;
  // The shown copy may have moved on from this record, but only by continuing it: it still holds every one of this
  // record's submitted saves and each later save it added is itself waiting for delivery. A refused or answered
  // successor, or a copy that does not hold these saves, leaves the earlier words on offer.
  const continued = Object.keys(pending).every(id => shown.pending[id])
    && Object.keys(shown.pending).every(id => pending[id] || queued.has(id));
  if (!continued && !equalValues(shown.draft, checkpoint.draft)) return false;

  const stored = confirmed.value;
  const generation = confirmed.metadata?.generation;
  let creationQueue: ReadonlySet<string> | undefined;
  return isOnlySubmittedCopy(record, id => {
    const request = queued.get(id);
    // An earlier reload may have handed this record a save made by the editor before it; the shown copy holding it is the proof.
    return Boolean(request && request.owner === record.owner && (request.editorId === record.editorId || shown.pending[id])
      && sameResource(request.baseline.resource, confirmed.resource)
      && !request.atomic && !request.retentionScope && !request.result && !request.unfinalized.length && !pending[id].borrowedManualScope
      && request.value !== null && equalValues(request.value, pending[id].value) && equalValues(request.value, shown.pending[id]?.value)
      && (request.baseline.metadata?.generation === generation || (creationQueue ??= councilCreationQueue(record, requests)).has(id))
      && (!request.command || !needsRecovery(request.command.operationId)));
  }, (value, id) => {
    if (equalValues(value, checkpoint.draft)) return true;
    // A creation ACK can add the server revision and update time to the resumed draft.
    const opening = queued.get(id)?.baseline;
    return Boolean(value && checkpoint.draft && opening?.value === null && opening.metadata === null
      && onlyConfirmedStamps(value, checkpoint.draft, stored));
  });
}

/** A saved projection still pins its receipts, but offers no competing recovery copy. */
export function isPassiveManualContinuation(record: EditorRecord): boolean {
  return isOnlySubmittedCopy(record, id => Boolean(record.checkpoint.pending[id].borrowedManualScope));
}

/**
 * Background delivery outlives the editor that saved. Project its durable results
 * before offering recovery, using exactly the mounted editor's ACK/rebase rule.
 * This is a read-only view: another live tab may still own the stored checkpoint.
 * Requests must be in dependency order, as returned by CommitQueue.list().
 */
export function reconcileRecoveryRecord(record: EditorRecord, requests: readonly CommitRequest[]): EditorRecord {
  return projectRecoveryRecord(record, orderActionProjections(requests));
}

/**
 * ACTIONS FROM A LIST, ONE AFTER ANOTHER, ARE ONE LINE. Each saves through an editor of its own, so each leaves a copy, and one question about the
 * first of them shows in every copy made after it. They are the person's successive steps, not drafts to choose between: the last copy holds
 * every step before it. Only copies whose waiting Saves are strictly nested, with one question and nothing beyond their own last Save, are a line.
 */
export function markActionLines(records: RecoveryCheckpoint[]): RecoveryCheckpoint[] {
  const documents = new Map<string, RecoveryCheckpoint[]>();
  for (const source of records) {
    const { editorId, prepared, unfinalized, checkpoint } = source.record, { resource } = checkpoint.confirmed, last = latestQueued(checkpoint);
    if (source.answer !== 'conflict' || source.actionResolutionRequired || prepared || unfinalized.length || !isListActionEditor(editorId, resource)
      || !last || !equalValues(shownAfter(last), checkpoint.draft)) continue;
    const key = JSON.stringify([resource.collection, resource.id]);
    documents.set(key, [...documents.get(key) ?? [], source]);
  }
  const lines = new Map<RecoveryCheckpoint, string>();
  const waiting = ({ record }: RecoveryCheckpoint) => Object.keys(record.checkpoint.pending);
  const asked = ({ record }: RecoveryCheckpoint) => JSON.stringify(record.checkpoint.conflicts.map(({ path }) => path));
  for (const copies of documents.values()) {
    const line = [...copies].sort((one, other) => waiting(one).length - waiting(other).length);
    const nested = line.every((copy, index) => !index || (waiting(copy).length > waiting(line[index - 1]).length && asked(copy) === asked(line[0])
      && waiting(line[index - 1]).every(id => Object.hasOwn(copy.record.checkpoint.pending, id))));
    if (line.length > 1 && nested) line.forEach(copy => lines.set(copy, line[line.length - 1].record.editorId));
  }
  return lines.size ? records.map(source => lines.has(source) ? { ...source, actionLineEditorId: lines.get(source) } : source) : records;
}

/** Project the same ordered queue into every closed editor without repeatedly scanning unrelated work. */
export function reconcileRecoveryRecords(sources: readonly RecoveryCheckpoint[], requests: readonly CommitRequest[]) {
  if (sources.length < 2) return sources.map(source => ({ source, reconciled: reconcileRecoveryRecord(source.record, requests) }));

  const byCollection = new Map<string, Map<string, CommitRequest[]>>();
  for (const { record } of sources) {
    const { collection, id } = record.checkpoint.confirmed.resource;
    let documents = byCollection.get(collection);
    if (!documents) byCollection.set(collection, documents = new Map());
    if (!documents.has(id)) documents.set(id, []);
  }
  // A whole-action cancellation can take the slot of another document's cancellation.
  // Preserve the full order relative to acknowledgements before narrowing to each document.
  for (const request of orderActionProjections(requests)) {
    const { collection, id } = request.baseline.resource;
    byCollection.get(collection)?.get(id)?.push(request);
  }
  return sources.map(source => {
    const { collection, id } = source.record.checkpoint.confirmed.resource;
    return { source, reconciled: projectRecoveryRecord(source.record, byCollection.get(collection)?.get(id) ?? []) };
  });
}

function projectRecoveryRecord(record: EditorRecord, requests: readonly CommitRequest[]): EditorRecord {
  const session = DataSession.restore(record.checkpoint);
  const completed = new Set(record.completedCommits ?? []);
  for (const request of requests) {
    if (request.owner !== record.owner || !sameResource(request.baseline.resource, record.checkpoint.confirmed.resource)
      || completed.has(request.id)
      || (request.editorId !== record.editorId && !session.checkpoint().pending[request.id])) continue;
    // Work the person decided on another editor settles here too (`DataSession.applyCommit`).
    if (session.applyCommit(request)) completed.add(request.id);
  }
  return { ...clone(record), checkpoint: session.checkpoint(), ...(completed.size ? { completedCommits: [...completed] } : {}) };
}

/** Owner filtering happens before reading another owner's record contents. */
export function examineRecoveryCheckpoints(records: readonly (readonly [unknown, unknown])[], owner: string, resource?: ResourceRef) {
  const selected: RecoveryCheckpoint[] = [];
  const unreadable: string[] = [];
  for (const [key, value] of records) {
    const editorId = recoveryCheckpointEditorId(owner, key);
    if (editorId === null || typeof key !== 'string') continue;
    try {
      const record = validateRecoveryRecord(value, owner, editorId, editorResourceFromIdentity(editorId));
      if ((!resource || sameResource(resource, record.checkpoint.confirmed.resource)) && isRecoverableCheckpoint(record)) {
        selected.push({ id: key, record });
      }
    } catch {
      unreadable.push(key);
    }
  }
  return { selected, unreadable };
}

export function selectRecoverableCheckpoints(records: readonly (readonly [unknown, unknown])[], owner: string, resource?: ResourceRef): RecoveryCheckpoint[] {
  return examineRecoveryCheckpoints(records, owner, resource).selected;
}

/** Readable words from a damaged record are a copy for the owner, never a live editor or a Save. */
export function unreadableCheckpointDraft(value: unknown, owner: string, editorId: string): Record<string, unknown> | undefined {
  if (!isFields(value) || value.owner !== owner || value.editorId !== editorId || !isFields(value.checkpoint)) return;
  const { confirmed, draft } = value.checkpoint;
  if (!isFields(confirmed) || !isFields(draft) || !isFields(confirmed.resource)) return;
  const { collection, id } = confirmed.resource;
  if (typeof collection !== 'string' || !isValidIdentifier(id) || nestsDeeperThan(draft, 64)) return;
  try {
    const policy = getResourcePolicy(collection);
    if (policy.ownerField === 'id' ? id !== owner || (draft.id !== undefined && draft.id !== owner) : draft[policy.ownerField] !== owner) return;
    const parsed = json.safeParse(draft);
    if (!parsed.success) return;
    return Object.fromEntries(Object.entries(draft).filter(([field]) => field !== policy.ownerField && !DOCUMENT_BOOKKEEPING_FIELDS.has(field)));
  } catch { return; }
}

function checkpointForkRecord(original: EditorRecord, sourceId: string, editorId: string, version: string | null): EditorRecord {
  return clone({ ...original, editorId, resumedQuestionId: undefined, recoveryVersion: undefined, retainedManualChoice: undefined, planCellAlternative: undefined,
    recoverySources: recoverySources(original.recoverySources, sourceId),
    recoveryOrigins: version ? recoveryOrigins(original.recoveryOrigins, { id: sourceId, version }) : undefined });
}

/** Explicit fork preserves pending operation identity and never takes over the source editor. */
export async function forkCheckpoint(store: Pick<CheckpointRecoveryStore, 'read' | 'create' | 'pinRecovery'>, owner: string, sourceId: string, newEditorId: string, resource: ResourceRef): Promise<EditorRecord> {
  const sourceEditorId = recoveryCheckpointEditorId(owner, sourceId);
  if (sourceEditorId === null || !newEditorId || newEditorId === sourceEditorId) throw new Error('Invalid checkpoint recovery identity');
  for (let attempt = 0; ; attempt += 1) {
    const value = await store.read(owner, sourceEditorId);
    if (!value) throw Object.assign(new Error('Recovery checkpoint no longer exists'), { code: 'draft-gone' });
    const original = validateRecoveryRecord(value, owner, sourceEditorId, resource);
    if (!isRecoverableCheckpoint(original)) throw Object.assign(new Error('The checkpoint has no pending local work'), { code: 'draft-done' });
    const version = await store.pinRecovery?.(original);
    if (version === null) {
      if (attempt < 2) continue;
      throw Object.assign(new Error('Recovery source changed before capture'), { code: 'decision-changed' });
    }
    const forked = checkpointForkRecord(original, sourceId, newEditorId, version ?? null);
    try {
      await store.create(forked, version ? { id: sourceId, version } : undefined);
      return clone(forked);
    }
    catch (error) {
      if ((error as { code?: string }).code !== 'commit-reference-changed' || attempt === 2) throw error;
    }
  }
}
