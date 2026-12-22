import { newClientId } from '@/utils/clientId';
import { getUtf8ByteLength } from '@/utils/feedbackPayload';
import { hasOutlinePointOrder } from '@/utils/outlineDnd';
import { matchesSermonNoteOpening, withSermonNoteText, type SermonNoteOpening } from '@/utils/sermonNoteText';
import { projectServiceOrderStep } from '@/utils/serviceOrderStepPlacement';


import { accountPreferenceRetryFields, type AccountPreferenceObservations } from './accountPreference';
import { boundedCapturedActionTime, type ActionTime } from './actionClock';
import { nameAddedRows, type AddedRows } from './addedRows';
import { sameAnalysisFrame } from './analysisReshapeFields';
import { advanceAtomicCommit, atomicParticipants, cancellationScope, cancelActionCommits, canCancelSavedIntent, initializeCommit, orderActionProjections, type AtomicCommitIdentity } from './atomicCommits';
import { isFirstBookMarksDraft } from './bibleMarksCreation';
import { captureBibleMarkStroke, restoreBibleMarkAncestor, withBibleMarkStroke, type CapturedBibleMarkStroke } from './bibleMarkStroke';
import { waitingNoteCapture, waitingNoteQueue, type WaitingNoteCapture, type WaitingNoteQueue } from './blockedNoteQueue';
import { copyCheckpoint } from './checkpointCopy';
import { prepareCommandActionTimes } from './commandActionTimes';
import { MAX_COMMAND_BYTES } from './commandSize';
import { matchesCommentKindRequest, type CommentKindObservation } from './commentKindAction';
import { matchesCommentPlaceDestination, matchesCommentPlaceRequest, matchesCommentPlaceScope, type CommentPlaceObservation } from './commentPlaceAction';
import { pendingCommitRetirement, retireCommitJournal } from './commitJournal';
import { CommitReceipts } from './commitReceipt';
import { captureCouncilAssembly, COUNCIL_ASSEMBLY_POLICY, matchingCouncilAssembly, type CouncilAssemblyActions } from './councilAssemblyAction';
import { captureCouncilTopicKind, COUNCIL_TOPIC_KIND_POLICY, matchingCouncilTopicKind, type CouncilTopicKindActions } from './councilTopicKindAction';
import { councilTopicPlacementPredecessor, councilTopicWitness, newCouncilTopicQueueId, projectCouncilTopicOnDocument } from './councilTopicPlacement';
import { captureCreationFields, continuedQueue, onCreatedDocument, type CreationFieldOpening } from './creationFields';
import { capturedDateBaseline, captureDatedRowAction, datedRowTarget, existingRowDate, matchesDatedRowChange, MEETING_DATE_TARGET, replaceExistingDate, type DatedRowActionCapture, type DatedRowActionEvidence } from './datedRowAction';
import { captureDeleteOrder, captureRemovalLineage, deleteOrderReady, replayDeleteOrder, type PendingRemovalOpening } from './deletionOrdering';
import { captureDocumentMetadataFields, capturePreparationConfirmation, type PreparationConfirmationObservations, capturedDocumentField, captureServiceOrderTitle, documentFieldCommandAncestor, documentFieldTargets, hasUncapturedAutosaveField, uncapturedAutosaveFields, validatedTitleCapture, withDocumentFieldAction } from './documentFieldAction';
import { commandReferenceResources, documentReferenceResources, referenceReadiness } from './documentReferences';
import { pendingDocumentTags, restoreDocumentTagAncestor } from './documentTagCapture';
import { documentTagChange, documentTagCommandActions } from './documentTagMembership';
import { prepareAtomicSeriesCommand, prepareDomainCommand, requiredDomainTargets } from './domainPolicy';
import { areDifferentTabManualParents, protectedSermonRecoveryKind, readManualScopeIdentity, sharesEditorOpening, type LeasedAtomicAction } from './editorIdentity';
import { captureExegeticalPointActions, matchingExegeticalPointActions, restoreExegeticalQueueBasis, type ExegeticalQueueBasis } from './exegeticalPointCapture';
import { AddressedFailures, type AddressedFailure } from './failures';
import { object, readField, writeField } from './fieldValues';
import { captureFirstGroupMeetingChange } from './groupFirstMeeting';
import { matchingGroupFlowCopySources, matchingGroupFlowRetirements } from './groupFlowTopology';
import { captureMeetingFieldActions, GROUP_MEETING_FIELD_POLICY, matchingMeetingFieldActions } from './groupMeetingFieldAction';
import { groupMeetingReviewForSave } from './groupMeetingReview';
import { groupStepPlacementPredecessor, groupStepWitness, projectGroupStepOnDocument } from './groupStepPlacement';
import { captureHardQuestionBasisFields, HARD_QUESTION_BASIS_POLICY } from './hardQuestionBasisFields';
import { captureHardQuestionBasisRowActions, matchingHardQuestionBasisRowActions, pendingHardQuestionBasisRowRebases } from './hardQuestionBasisQueue';
import { HARD_QUESTION_GROUP_CREATE, type HardQuestionGroupIntent } from './hardQuestionGroupCreation';
import { captureHardQuestionGroupTitle, HARD_QUESTION_GROUP_TITLE_POLICY, type HardQuestionGroupTitleActions } from './hardQuestionGroupTitleAction';
import { captureHardQuestionPlacement, matchesHardQuestionPlacement, projectHardQuestionPlace, type HardQuestionPlacement } from './hardQuestionPlacement';
import { hardQuestionRankCollection, HARD_QUESTION_REORDER, type CapturedHardQuestionRankWitness, type HardQuestionRankOpening, type HardQuestionRankScope } from './hardQuestionRankOrder';
import { captureHardQuestionThemeOrder, matchingHardQuestionThemeOrder, restoreThemeOrderOpening, type HardQuestionThemeOrder } from './hardQuestionThemeOrder';
import { captureHomileticMoves, captureHomileticTitles, matchingHomileticMoves, matchingHomileticPositionReviews, matchingHomileticTitles, restoreHomileticOpenings } from './homileticPlanCapture';
import { seriesCommandParticipant } from './membershipIntent';
import { hasPendingOccasionTopicWrites } from './occasionTopicDeletion';
import { outlinePlacementField } from './outlinePlacementResource';
import { projectResourceOutlinePoint, sameOutlinePointGesture } from './outlinePointPlacement';
import { captureOutlineSubpointMove } from './outlineSubpointMove';
import { noteCorrectionOpening, oversizedNoteOpening, shortenedNoteContent } from './oversizedNoteCorrection';
import { ownLine, placeInLine, shownSaves, type LineOpening, type ShownSaves } from './ownSaveLine';
import { capturePlanCellActions, matchingPlanCellActions, PLAN_CELL_POLICY, type PlanCellAction } from './planCellAction';
import { capturePreachDateFields, compactPreachDateFields, PREACH_DATE_FIELD_POLICY } from './preachDateFieldAction';
import { capturePreachStatusActions, matchingPreachStatusActions, pendingPreachStatusActions, replacePreachStatuses } from './preachStatusAction';
import { confirmedExistingDeletion, equalValues, isValidIdentifier, mergeDocumentAfterAcknowledgement, MAX_RELATION_RESOURCES } from './protocol';
import { compactRowTextStamps } from './rowDetailAction';
import { followsAcknowledgedCreation, matchingRowDetailActions, pendingRowDetailRebases } from './rowDetailCapture';
import { existingRowField, replaceExistingRowField } from './rowFieldAction';
import { captureQueuedCreationRowFields, captureRowFields, hasQueuedCreationRowFields, matchingRowFields, pendingAutosaveRowFieldRebases, sameAutosaveRowFieldCaptures } from './rowFieldAutosave';
import { captureScratchPlacement, type ScratchPlacementAction } from './scratchPlacementAction';
import { validSermonChurchRecovery } from './sermonChurchRecovery';
import { capturePlanCellOpenings, capturePlanCellStamps, reservePrivatePlanCells, selectPlanCellSave, undoPlanCellOpenings } from './sermonPlanCellSession';
import { capturePlanTextEvidence, captureStandingPlanTextRestore, type PlanTextEvidence } from './sermonPlanText';
import { validPreparationCheckRetry } from './sermonPreparationCheckRecovery';
import { exactAmendedScratchAppend } from './sermonScratchFrame';
import { committedSermonText, selectSermonTextOpenings, sermonTextKey, type CommittedSermonText, type SermonTextOpenings } from './sermonTextOpenings';
import { capturedSermonTextRetry, sermonTextRetryMatches } from './sermonTextRecovery';
import { hasNewerServiceOrderInputOpening, selectServiceOrderInputSave, ServiceOrderInputDecisionError, type ServiceOrderInput, type ServiceOrderInputComparison } from './serviceOrderInput';
import { captureServiceOrderStep, matchesServiceOrderStep, SERVICE_ORDER_FLAG_POLICY, SERVICE_ORDER_FLAG_TARGET, SERVICE_ORDER_STEP_BODY_POLICY, SERVICE_ORDER_STEP_BODY_TARGET, SERVICE_ORDER_STEP_SCRIPTURE_LIST, SERVICE_ORDER_STEP_SCRIPTURE_LINE_POLICY, SERVICE_ORDER_STEP_TITLE_POLICY, SERVICE_ORDER_STEP_TITLE_TARGET, type ServiceOrderFlagActions, type ServiceOrderStepBodyActions, type ServiceOrderStepScriptureActions, type ServiceOrderStepTitleActions } from './serviceOrderStepAction';
import { placementSteps } from './serviceOrderStepPlacement';
import { captureShownFields, requireShownOpening } from './shownFields';
import { coversCommittedEffect } from './snapshotFreshness';
import { SOURCE_NOTE_FIELD, sourceNoteLinkChange, validSourceNoteLinkAction } from './sourceNoteLinkAction';
import { matchesSourceNoteOpening, sourceNoteCommandCopies, sourceNoteQueueCapture, type SourceNoteLinkCapture } from './sourceNoteLinkCapture';
import { isStagedBoardAction } from './structureAction';
import { captureStudyNoteContent, type StudyNoteContentObservation } from './studyNoteContentCapture';
import { captureStudyNoteReferenceChange } from './studyNoteReferenceMerge';
import { THOUGHT_BOARD_FIELDS } from './thoughtBoardRepair';
import { readThoughtLocation } from './thoughtPlacementAction';
import { captureThoughtTagActions, pendingThoughtTagRebases, thoughtTagCommandActions } from './thoughtTagAction';
import { hasTwoPrivateServiceOrderMoves, hasUnreadableDraftProof } from './unreadableDraftProof';

import type { CaptureTransferProof, CaptureTransferResult } from './captureTransfer';
import type { CommentCompanionProofs } from './commentPlaceChoice';
import type { DocumentWriteReceipt } from './commitReceipt';
import type { EditorRecord } from './controller';
import type { CouncilFieldActions } from './councilFieldAction';
import type { DocumentFieldObservation, PreparationTextObservations, SermonChurchObservation, SermonPlanModeObservation, SermonThesisObservations } from './documentFieldAction';
import type { ExegeticalPointStamp } from './exegeticalPointAction';
import type { GroupMeetingFieldActions, GroupMeetingFieldCaptures } from './groupMeetingFieldAction';
import type { GroupTextReviewStage } from './groupTextReview';
import type { HardQuestionBasisActions, HardQuestionBasisRowActions } from './hardQuestionBasisFields';
import type { HardQuestionFieldObservations } from './hardQuestionFieldAction';
import type { HomileticMoveActions, HomileticMoveGesture, HomileticPositionReviews, HomileticTitleActions } from './homileticPlan';
import type { StoredManualScope } from './manualScopes.client';
import type { SeriesMembershipCapture } from './membershipIntent';
import type { MembershipScopeRecord } from './membershipScope';
import type { PrayerStatusObservations } from './prayerStatusAction';
import type { PrayerTextObservations } from './prayerTextAction';
import type { PreachDateFieldActions, PreachDateFieldSave } from './preachDateFieldAction';
import type { PreachStatusAction, PreachStatusCapture } from './preachStatusAction';
import type { RowTextReceipts } from './rowFieldAutosave';
import type { AutosaveRowFieldActions, CapturedRowFields } from './rowFieldAutosave';
import type { DataEngineRuntime } from './runtime';
import type { SeriesFieldObservations } from './seriesFieldAction';
import type { SermonChurchFill } from './sermonChurchFill';
import type { SessionCheckpoint } from './session';
import type { TagMembershipAction } from './tagMembershipOrder';
import type { ThoughtTagAction } from './thoughtTagAction';
import type { CommandResult, CouncilTopicPlacementCapture, DataCommand, DocumentData, EditorCommitAction, EngineMetadata, FieldChange, FieldValue, GroupFlowStepPlacementCapture, OutlinePointPlacementCapture, OutlineSubpointMove, ResourceRef, ResourceSnapshot, SeriesCatalogProof, ServiceOrderPlacementCapture, ServiceOrderStepPlacementCapture, StudyNoteContentCapture, StudyNoteReferenceEvidence } from './types';

export interface CommitRequest extends CouncilFieldActions, PrayerStatusObservations, CapturedRowFields {
  id: string;
  atomic?: AtomicCommitIdentity;
  hardQuestionGroupIntent?: HardQuestionGroupIntent;
  hardQuestionRankOpening?: HardQuestionRankOpening;
  /** Immutable physical ownership for requests requiring the newer question proof interpreter. */
  isolatedHardQuestionEvidence?: true;
  /** Its rejected order was already separated from this ordinary Save's retained intent. */
  settledHardQuestionRankPredecessor?: true;
  seriesMembership?: SeriesMembershipCapture;
  /** Captured catalog copy when it came from a queued predecessor rather than the baseline. */
  seriesMembershipOpening?: DocumentData;
  seriesMembershipPredecessor?: string;
  /** A durable stage owns capture before it can persist the resulting request IDs. */
  retentionScope?: string;
  /** Present only when the native store captured a replacement and retired its sources atomically. */
  transferredFrom?: CaptureTransferProof;
  /** Technical ownership transfer, distinct from the person choosing a stored version. */
  transferredTo?: { requestId: string; resource: ResourceRef };
  /** Whole-action discard removes membership intent while retaining later metadata edits. */
  cancelledByAction?: boolean;
  /**
   * Cancelled because the person chose about exactly this request — the deciding editor held it
   * and showed it — not swept along as a dependent of someone else's choice. A closed checkpoint
   * whose latest request was decided this way waits for nothing (`reconcileRecoveryRecord`).
   */
  cancelledByChoice?: boolean;
  /** A later dependent stopped by an exact choice has its own durable recovery copy. */
  retainedAfterChoice?: true;
  /** Confirmed order chosen for a refused placement, also needed by other and closed editors. */
  placementChoiceStored?: ResourceSnapshot;
  groupTextReview?: GroupTextReviewStage;
  owner: string;
  editorId: string;
  editGeneration: number;
  baseline: ResourceSnapshot;
  value: DocumentData | null;
  predecessor: string | null;
  /** Immutable evidence taken before this action leaves its editor. */
  planTextEvidence?: PlanTextEvidence;
  scratchPlacement?: ScratchPlacementAction;
  preachDateAction?: DatedRowActionEvidence;
  meetingDateAction?: DatedRowActionEvidence;
  groupMeetingFieldActions?: GroupMeetingFieldActions;
  groupFirstMeetingChange?: FieldChange;
  preachDateFieldActions?: PreachDateFieldActions;
  preachStatusActions?: PreachStatusAction[];
  deferPreachDateRebase?: true;
  bibleMarkStroke?: CapturedBibleMarkStroke;
  deferBibleMarkRebase?: true;
  serviceOrderPlacement?: ServiceOrderPlacementCapture;
  serviceOrderStepPlacement?: ServiceOrderStepPlacementCapture;
  outlinePointPlacement?: OutlinePointPlacementCapture;
  outlineSubpointMoves?: OutlineSubpointMove[];
  thoughtBoardRepair?: Extract<EditorCommitAction, { kind: 'thought-board-repair' }>['repair'];
  outlineSubpointPredecessor?: { operationId: string; childIds: string[] };
  /** The revision of the answer to this device's own earlier command, when that answer shows the sub-points where these gestures found them. */
  outlineSubpointSeen?: number;
  /** «Undo» of a plan removal: the command carries the mark that makes the server put a thought back only where the removal left it. */
  outlineRestore?: true;
  /** This device's own unbroken run of commits ending at the answer this command was prepared on: every revision in (base, head] is its own writing (`atomicCommits.ownRunAfter`). */
  ownRun?: { base: number; head: number };
  /** What the screen showed beside the predecessor's own copy (`ownSaveLine.ts`). */
  lineOpening?: LineOpening;
  /** Own Saves of other branches the screen showed before this one and that still waited then. */
  madeAfter?: string[];
  /** Own Saves of other branches whose words this one changes again: it waits for them and shares their answer. */
  continues?: string[];
  /** Never stored: in a line of own Saves, the document this one was made on (`ownSaveLine.ts`). */
  branchOpening?: DocumentData | null;
  /** The rows this queue itself added and the revision each was saved at (`addedRows.ts`). */
  addedRows?: AddedRows;
  groupFlowStepPlacement?: GroupFlowStepPlacementCapture;
  councilTopicPlacement?: CouncilTopicPlacementCapture;
  serviceOrderTitleAction?: DocumentFieldObservation;
  serviceOrderFlagActions?: ServiceOrderFlagActions;
  councilTopicQueue?: string;
  councilAssemblyActions?: CouncilAssemblyActions;
  councilTopicKindActions?: CouncilTopicKindActions;
  planCellActions?: PlanCellAction[];
  serviceOrderStepTitleActions?: ServiceOrderStepTitleActions;
  serviceOrderStepBodyActions?: ServiceOrderStepBodyActions;
  serviceOrderStepScriptureActions?: ServiceOrderStepScriptureActions;
  prayerTitleAction?: DocumentFieldObservation;
  studyNoteTitleAction?: DocumentFieldObservation<FieldValue>;
  studyNoteContentAction?: StudyNoteContentObservation;
  /** Original acknowledged frame revision when a replay includes a newer head. */
  analysisFramePredecessorRevision?: number;
  analysisFrameActionTime?: ActionTime;
  analysisFrameOpeningMatches?: boolean;
  studyNoteTypeAction?: DocumentFieldObservation<FieldValue>;
  commentKindAction?: CommentKindObservation;
  commentPlaceAction?: CommentPlaceObservation;
  /** Exact opening words from a saved text edit carried beyond a place choice. */
  commentTextOpening?: FieldValue;
  planTemplateNameAction?: DocumentFieldObservation;
  occasionPassagesAction?: DocumentFieldObservation<FieldValue>;
  occasionTopicNameAction?: DocumentFieldObservation<FieldValue>;
  tagColorAction?: DocumentFieldObservation;
  /** Captured by the same native transaction that settled an exact closed color comparison. */
  closedTagColorChoice?: true;
  /** Captured by the native transaction that settled an exact closed template name comparison. */
  closedPlanTemplateNameChoice?: true;
  sermonTitleAction?: DocumentFieldObservation;
  sermonVerseAction?: import('./documentFieldAction').ReviewedSermonFieldObservation;
  sermonChurchAction?: SermonChurchObservation;
  sermonGoalTypeAction?: import('./documentFieldAction').ReviewedSermonFieldObservation<FieldValue>;
  sermonThesisFieldActions?: SermonThesisObservations;
  sermonPreparationTextActions?: PreparationTextObservations;
  sermonRepeatedWordsAction?: DocumentFieldObservation<FieldValue>;
  sermonPlanModeAction?: SermonPlanModeObservation;
  accountPreferenceActions?: AccountPreferenceObservations;
  sermonPreparationCheckActions?: PreparationConfirmationObservations;
  exegeticalPlanActions?: ExegeticalPointStamp[];
  homileticTitleActions?: HomileticTitleActions;
  homileticMoveActions?: HomileticMoveActions;
  homileticPositionReviews?: HomileticPositionReviews;
  thoughtTagActions?: ThoughtTagAction[];
  tagMembershipActions?: TagMembershipAction[];
  sourceNoteLink?: SourceNoteLinkCapture;
  sermonNoteText?: SermonNoteOpening;
  scratchRemoval?: true;
  scratchTextRecovery?: true;
  amendedScratchAppend?: true;
  sermonTextOpenings?: SermonTextOpenings;
  sermonTextPredecessorRevision?: number;
  sermonTextContinuation?: SermonTextOpenings;
  committedSermonText?: CommittedSermonText;
  /** Row openings supplied by this new document's own queued writes. */
  creationRowOpening?: AutosaveRowFieldActions;
  /** The same for the document's own fields. */
  creationFieldOpening?: CreationFieldOpening;
  /** Sent fields retained after delivery clears the command, distinct from a local no-op. */
  deliveredSermonChanges?: FieldChange[];
  exegeticalQueueBasis?: ExegeticalQueueBasis;
  rebasedGroupCopySources?: DocumentData[];
  rebasedGroupRetirements?: DocumentData[];
  studyNoteReferenceChange?: FieldChange;
  studyNoteReferenceEvidence?: StudyNoteReferenceEvidence;
  sermonChurchFill?: SermonChurchFill;
  seriesFieldActions?: SeriesFieldObservations;
  hardQuestionFieldActions?: HardQuestionFieldObservations;
  hardQuestionGroupTitleActions?: HardQuestionGroupTitleActions;
  hardQuestionBasisFieldActions?: HardQuestionBasisActions;
  hardQuestionBasisRowActions?: HardQuestionBasisRowActions;
  hardQuestionThemeMoves?: HardQuestionThemeOrder['hardQuestionThemeMoves'];
  hardQuestionThemeOrderSeen?: HardQuestionThemeOrder['hardQuestionThemeOrderSeen'];
  hardQuestionPlacement?: HardQuestionPlacement;
  prayerTextActions?: PrayerTextObservations;
  groupTitleAction?: DocumentFieldObservation;
  groupStatusAction?: DocumentFieldObservation;
  groupDescriptionAction?: DocumentFieldObservation<FieldValue>;
  /** Earlier locally captured uses of this resource; owned atomically by DELETE capture storage. */
  deleteAfter?: string[];
  /** Exact visible saves that authorize an ordinary deletion once they are accepted. */
  removalLineage?: string[];
  revision: number;
  initialized: boolean;
  working: ResourceSnapshot;
  intended: DocumentData | null;
  command: DataCommand | null;
  submitted: DocumentData | null;
  sequence: number;
  state: 'queued' | 'prepared' | 'acknowledged' | 'conflict' | 'refused' | 'cancelled';
  result: CommandResult | null;
  /** Journal cleanup owned durably by this request, including explicit cancellation. */
  unfinalized: string[];
}

export interface ManualChoiceRecovery {
  rootId: string;
  requestIds: string[];
  tipId: string;
  stored: ResourceSnapshot;
}

export type ChoiceCheckpoint = EditorRecord | EditorRecord[] | {
  editorRecords: EditorRecord[];
  manualRecoveries: ManualChoiceRecovery[];
  replacements?: readonly CommitRequest[];
  /** A closed action choice must still own the exact comparison it will retire. */
  closedAction?: EditorRecord;
  closedManualSource?: StoredManualScope;
  membershipSource?: { source: MembershipScopeRecord; stored: readonly ResourceSnapshot[]; proof?: SeriesCatalogProof };
};

export interface ExactMembershipChoice {
  source: MembershipScopeRecord;
  requestRevisions: readonly { id: string; revision: number }[];
  proof?: SeriesCatalogProof;
  assertStillShown: () => void;
  withConfirmedCopy: (retire: (stored: readonly ResourceSnapshot[], signal: AbortSignal) => Promise<CommitRequest[]>) => Promise<CommitRequest[]>;
}

export interface CommitStore {
  validatesMembershipChoiceSource?: true;
  /** The native choice transaction can compare its original closed manual form. */
  validatesClosedManualSource?: true;
  list(owner: string): Promise<CommitRequest[]>;
  /** Only for local preparation. A null result requires the ordinary full read. */
  readWaitingNoteRoot?(owner: string, candidate: WaitingNoteQueue): Promise<CommitRequest | null>;
  /** The full current queue, using borrowed history only after a native revision check. */
  listForNoteCapture?(owner: string, candidate: WaitingNoteCapture): Promise<CommitRequest[]>;
  /** Return no rows only when the store can prove that there is no accepted projection work. */
  listForAcceptedProjections?(owner: string, history?: () => WaitingNoteCapture | null): Promise<CommitRequest[]>;
  /** False only when a fresh read rules out both conflicts and refusals. */
  mayHaveDocumentAnswers?(owner: string): Promise<boolean>;
  /** Screen editors use fresh IDs. A one-shot tag creation can resume the exact stored draft. */
  activateOrdinaryEditor?(owner: string, editorId: string, shown?: EditorRecord): Promise<void>;
  /** Revoke future captures after the last admitted local write completes. */
  retireOrdinaryEditor?(owner: string, editorId: string): Promise<void>;
  listForCollection?(owner: string, collection: string): Promise<CommitRequest[]>;
  /** Full cancellation evidence is needed only if this owner has an analysis action. */
  listForAnalysisRecovery?(owner: string): Promise<CommitRequest[]>;
  /** Read the current rows for a known operation without opening the rest of the queue. */
  readByIds?(owner: string, ids: readonly string[]): Promise<CommitRequest[]>;
  /** Return exact rows only while the snapshot contains every current request identity. */
  readChainStep?(owner: string, knownIds: ReadonlySet<string>, expected: readonly CommitRequest[]): Promise<CommitRequest[] | null>;
  /** Atomically unique by owner/editor/generation. Repeats return the original request. */
  create(request: CommitRequest): Promise<CommitRequest>;
  /**
   * Native adapters capture the exact checkpoint and canonical request in one transaction. `deferRetention`
   * leaves the sweep of retained rows to the next pass, so a page being left writes only what it must keep.
   */
  createWithCheckpoint?(request: CommitRequest, project: (saved: CommitRequest) => EditorRecord,
    options?: { deferRetention?: true; resumeVersion?: string; scratchVersion?: string; resumedServiceInput?: ServiceOrderInput }): Promise<CommitRequest>;
  /** Exact replacement capture and refused-source retirement share one native transaction. */
  createWithMeetingResume?(request: CommitRequest, sourceVersion: string): Promise<CommitRequest>;
  createWithTransfer?(request: CommitRequest, project: (saved: CommitRequest) => EditorRecord,
    sources: readonly CommitRequest[]): Promise<CaptureTransferResult>;
  /** Atomically compares revision, then increments it. A loser must reload. */
  compareAndSet(previous: CommitRequest, next: CommitRequest): Promise<CommitRequest>;
  /** Hold the lease until this atomic action's native capture settles. */
  withAtomicActionAdmission?<T>(owner: string, kind: LeasedAtomicAction, capture: (leaseId: string | null) => Promise<T>, scope?: string): Promise<T>;
  /** Atomic participant capture; custom document-only ports may omit this capability. */
  createBatch?(requests: readonly CommitRequest[]): Promise<CommitRequest[]>;
  /** Release a completed participant projection after its confirmed copy is durable elsewhere. */
  releaseProjection?(owner: string, ids: readonly string[], cachedRevisions?: ReadonlyMap<string, number>): Promise<void>;
  /** Requests still held by their exact durable capture references. */
  listCaptures?(owner: string, scopePrefix: string): Promise<CommitRequest[]>;
  /** Release only this owner/scope/request hold, then use the shared collector. */
  releaseCapture?(owner: string, scope: string, requestId: string): Promise<void>;
  /** All revisions win together, or no participant changes. */
  /** With choice roots, reject if the full dependency scope differs from the batch in the same transaction. */
  compareAndSetBatch?(changes: readonly { previous: CommitRequest; next: CommitRequest }[],
    choiceRequestIds?: readonly string[]): Promise<CommitRequest[]>;
  /** Cancellation and its chosen editor projection commit together, or neither is published. */
  compareAndSetWithCheckpoint?(changes: readonly { previous: CommitRequest; next: CommitRequest }[],
    project: (saved: CommitRequest[]) => ChoiceCheckpoint, choiceRequestIds?: readonly string[], signal?: AbortSignal): Promise<CommitRequest[]>;
}

export function assertCommitIdentities(requests: readonly CommitRequest[]): void {
  if (!requests.length) return;
  const owner = requests[0].owner;
  const identities = new Set(requests.map(request => request.id));
  const generations = new Set(requests.map(request => JSON.stringify([request.editorId, request.editGeneration])));
  if (requests.some(request => request.owner !== owner) || identities.size !== requests.length || generations.size !== requests.length) {
    throw new Error('Atomic commit participants must have one owner and distinct identities');
  }
}

export function assertCommitBatch(requests: readonly CommitRequest[]): void {
  assertCommitIdentities(requests);
  const identities = new Set(requests.map(request => request.id));
  if (requests.some(request => request.predecessor && identities.has(request.predecessor))) {
    throw new Error('Atomic participants cannot depend on each other');
  }
}

export interface AtomicCapture {
  editorId: string;
  captured: SessionCheckpoint;
  predecessorId?: string | null;
  retentionScope?: string;
  seriesMembership?: SeriesMembershipCapture;
  hardQuestionGroupIntent?: HardQuestionGroupIntent;
  hardQuestionRankOpening?: HardQuestionRankOpening;
  hardQuestionRankWitnesses?: CapturedHardQuestionRankWitness[];
  hardQuestionRankScope?: HardQuestionRankScope | null;
  hardQuestionRankScopeRequests?: string[];
}

export interface CommitEvent { request: CommitRequest }
export type TrackCommitAnswer = (request: CommitRequest, apply: (result: CommandResult) => Promise<boolean>) => void;
export function assertCommitCapture(current: CommitRequest, incoming: CommitRequest): void {
  if (current.owner !== incoming.owner || current.editorId !== incoming.editorId || current.editGeneration !== incoming.editGeneration
    || current.predecessor !== incoming.predecessor || !equalValues(current.baseline, incoming.baseline)
    || !equalValues(current.planTextEvidence ?? null, incoming.planTextEvidence ?? null)
    || Boolean(current.outlineRestore) !== Boolean(incoming.outlineRestore)
    || !equalValues(current.scratchPlacement ?? null, incoming.scratchPlacement ?? null)
    || !equalValues(current.serviceOrderTitleAction ?? null, incoming.serviceOrderTitleAction ?? null)
    || !equalValues(current.serviceOrderFlagActions ?? null, incoming.serviceOrderFlagActions ?? null)
    || !equalValues(current.serviceOrderStepTitleActions ?? null, incoming.serviceOrderStepTitleActions ?? null)
    || !equalValues(current.serviceOrderStepBodyActions ?? null, incoming.serviceOrderStepBodyActions ?? null)
    || !equalValues(current.serviceOrderStepScriptureActions ?? null, incoming.serviceOrderStepScriptureActions ?? null)
    || !sameAutosaveRowFieldCaptures(current, incoming)
    || !equalValues(current.councilAssemblyActions ?? null, incoming.councilAssemblyActions ?? null)
    || !equalValues(current.councilTopicKindActions ?? null, incoming.councilTopicKindActions ?? null)
    || !equalValues(current.planCellActions ?? null, incoming.planCellActions ?? null)
    || !equalValues(current.prayerTitleAction ?? null, incoming.prayerTitleAction ?? null)
    || !equalValues(current.commentKindAction ?? null, incoming.commentKindAction ?? null)
    || !equalValues(current.commentPlaceAction ?? null, incoming.commentPlaceAction ?? null)
    || !equalValues(current.commentTextOpening ?? null, incoming.commentTextOpening ?? null)
    || !equalValues(current.studyNoteTypeAction ?? null, incoming.studyNoteTypeAction ?? null)
    || !equalValues(current.studyNoteTitleAction ?? null, incoming.studyNoteTitleAction ?? null)
    || !equalValues(current.studyNoteContentAction ?? null, incoming.studyNoteContentAction ?? null)
    || !equalValues(current.analysisFrameActionTime ?? null, incoming.analysisFrameActionTime ?? null)
    || !equalValues(current.planTemplateNameAction ?? null, incoming.planTemplateNameAction ?? null)
    || !equalValues(current.occasionPassagesAction ?? null, incoming.occasionPassagesAction ?? null)
    || !equalValues(current.occasionTopicNameAction ?? null, incoming.occasionTopicNameAction ?? null)
    || !equalValues(current.tagColorAction ?? null, incoming.tagColorAction ?? null)
    || current.closedTagColorChoice !== incoming.closedTagColorChoice
    || current.closedPlanTemplateNameChoice !== incoming.closedPlanTemplateNameChoice
    || !equalValues(current.prayerStatusAction ?? null, incoming.prayerStatusAction ?? null)
    || !equalValues(current.prayerAnsweredAtAction ?? null, incoming.prayerAnsweredAtAction ?? null)
    || !equalValues(current.sermonTitleAction ?? null, incoming.sermonTitleAction ?? null)
    || !equalValues(current.sermonVerseAction ?? null, incoming.sermonVerseAction ?? null)
    || !equalValues(current.sermonChurchAction ?? null, incoming.sermonChurchAction ?? null)
    || !equalValues(current.sermonGoalTypeAction ?? null, incoming.sermonGoalTypeAction ?? null)
    || !equalValues(current.sermonThesisFieldActions ?? null, incoming.sermonThesisFieldActions ?? null)
    || !equalValues(current.sermonPreparationTextActions ?? null, incoming.sermonPreparationTextActions ?? null)
    || !equalValues(current.sermonRepeatedWordsAction ?? null, incoming.sermonRepeatedWordsAction ?? null)
    || !equalValues(current.sermonPlanModeAction ?? null, incoming.sermonPlanModeAction ?? null)
    || !equalValues(current.serviceOrderPlacement ?? null, incoming.serviceOrderPlacement ?? null)
    || !equalValues(current.serviceOrderStepPlacement ?? null, incoming.serviceOrderStepPlacement ?? null)
    || !equalValues(current.outlinePointPlacement ?? null, incoming.outlinePointPlacement ?? null)
    || !equalValues(current.groupFlowStepPlacement ?? null, incoming.groupFlowStepPlacement ?? null)
    || !equalValues(current.councilTopicPlacement ?? null, incoming.councilTopicPlacement ?? null)
    || !equalValues(current.accountPreferenceActions ?? null, incoming.accountPreferenceActions ?? null)
    || !equalValues(current.thoughtTagActions ?? null, incoming.thoughtTagActions ?? null)
    || !equalValues(current.tagMembershipActions ?? null, incoming.tagMembershipActions ?? null)
    || !equalValues(current.sourceNoteLink ?? null, incoming.sourceNoteLink ?? null)
    || !equalValues(current.sermonNoteText ?? null, incoming.sermonNoteText ?? null)
    || current.scratchTextRecovery !== incoming.scratchTextRecovery
    || current.amendedScratchAppend !== incoming.amendedScratchAppend
    || !equalValues(current.sermonTextOpenings ?? null, incoming.sermonTextOpenings ?? null)
    || !equalValues(current.exegeticalPlanActions ?? null, incoming.exegeticalPlanActions ?? null)
    || !equalValues(current.homileticTitleActions ?? null, incoming.homileticTitleActions ?? null)
    || !equalValues(current.homileticMoveActions ?? null, incoming.homileticMoveActions ?? null)
    || !equalValues(current.outlineSubpointMoves ?? null, incoming.outlineSubpointMoves ?? null)
    || !equalValues(current.thoughtBoardRepair ?? null, incoming.thoughtBoardRepair ?? null)
    || !equalValues(current.homileticPositionReviews ?? null, incoming.homileticPositionReviews ?? null)
    || !equalValues(current.sermonPreparationCheckActions ?? null, incoming.sermonPreparationCheckActions ?? null)
    || !equalValues(current.sermonChurchFill ?? null, incoming.sermonChurchFill ?? null)
    || !equalValues(current.prayerTextActions ?? null, incoming.prayerTextActions ?? null)
    || !equalValues(current.seriesFieldActions ?? null, incoming.seriesFieldActions ?? null)
    || !equalValues(current.hardQuestionFieldActions ?? null, incoming.hardQuestionFieldActions ?? null)
    || !equalValues(current.hardQuestionGroupTitleActions ?? null, incoming.hardQuestionGroupTitleActions ?? null)
    || !equalValues(current.hardQuestionBasisFieldActions ?? null, incoming.hardQuestionBasisFieldActions ?? null)
    || !equalValues(current.hardQuestionBasisRowActions ?? null, incoming.hardQuestionBasisRowActions ?? null)
    || !equalValues(current.hardQuestionThemeMoves ?? null, incoming.hardQuestionThemeMoves ?? null)
    || !equalValues(current.hardQuestionThemeOrderSeen ?? null, incoming.hardQuestionThemeOrderSeen ?? null)
    || !equalValues(current.hardQuestionPlacement ?? null, incoming.hardQuestionPlacement ?? null)
    || !equalValues(current.seriesMembership ?? null, incoming.seriesMembership ?? null)
    || !equalValues(current.groupTitleAction ?? null, incoming.groupTitleAction ?? null)
    || !equalValues(current.groupStatusAction ?? null, incoming.groupStatusAction ?? null)
    || !equalValues(current.groupDescriptionAction ?? null, incoming.groupDescriptionAction ?? null)
    || !equalValues(current.councilTitleAction ?? null, incoming.councilTitleAction ?? null)
    || !equalValues(current.councilDateAction ?? null, incoming.councilDateAction ?? null)
    || !equalValues(current.councilLifecycleAction ?? null, incoming.councilLifecycleAction ?? null)
    || !equalValues(current.bibleMarkStroke ?? null, incoming.bibleMarkStroke ?? null)
    || !equalValues(current.preachDateAction ?? null, incoming.preachDateAction ?? null)
    || !equalValues(current.meetingDateAction ?? null, incoming.meetingDateAction ?? null)
    || !equalValues(current.groupMeetingFieldActions ?? null, incoming.groupMeetingFieldActions ?? null)
    || !equalValues(current.groupFirstMeetingChange ?? null, incoming.groupFirstMeetingChange ?? null)
    || !equalValues(current.preachDateFieldActions ?? null, incoming.preachDateFieldActions ?? null)
    || !equalValues(current.preachStatusActions ?? null, incoming.preachStatusActions ?? null)
    || !equalValues(current.hardQuestionGroupIntent ?? null, incoming.hardQuestionGroupIntent ?? null)
    || !equalValues(current.hardQuestionRankOpening ?? null, incoming.hardQuestionRankOpening ?? null)
    || !equalValues(current.value, incoming.value) || !equalValues(current.atomic ?? null, incoming.atomic ?? null)
    || !equalValues(current.deleteAfter ?? null, incoming.deleteAfter ?? null)
    || !equalValues(current.removalLineage ?? null, incoming.removalLineage ?? null)
    || current.retentionScope !== incoming.retentionScope
    || !equalValues(current.transferredFrom ?? null, incoming.transferredFrom ?? null)) throw new Error('Saved generation cannot change its captured intent');
}
const AUTHENTICATION_REQUIRED = 'Authentication required';
const COMMIT_CHANGED = 'commit-changed';
const INVALID_PREDECESSOR_REQUEST = 'Invalid predecessor request';
const clone = <T,>(value: T): T => JSON.parse(JSON.stringify(value)) as T;
const terminal = (request: CommitRequest) => ['acknowledged', 'conflict', 'refused', 'cancelled'].includes(request.state);
const resourceMatches = (a: ResourceRef, b: ResourceRef) => a.collection === b.collection && a.id === b.id;
function retainedDeletionReply(record: CommitRequest): CommandResult | null {
  if (record.state !== 'conflict' || !record.command || record.result?.kind !== 'deleted'
    || record.result.operationId !== record.id) return null;
  // Earlier clients stored the terminal reply under the durable request identity.
  const answer = { ...record.result, operationId: record.command.operationId };
  return confirmedExistingDeletion(record.command, answer);
}

export const orderCommitRequests = (records: CommitRequest[]): CommitRequest[] => {
  const byId = new Map(records.map(record => [record.id, record]));
  const dependents = new Map<string, CommitRequest[]>();
  const ordered: CommitRequest[] = [];
  for (const record of records) {
    if (record.predecessor && byId.has(record.predecessor)) dependents.set(record.predecessor, [...(dependents.get(record.predecessor) ?? []), record]);
    else ordered.push(record);
  }
  for (let index = 0; index < ordered.length; index += 1) ordered.push(...(dependents.get(ordered[index].id) ?? []));
  if (ordered.length !== records.length) throw new Error('Invalid commit dependency cycle');
  return ordered;
};

function hasExternalIntent(snapshot: ResourceSnapshot, intended: DocumentData | null): boolean {
  return Boolean(documentReferenceResources(snapshot.resource, snapshot.value, intended).length
    || requiredDomainTargets(snapshot, intended).length);
}

type BatchScope = 'offline-head' | 'delivery-step' | 'full';

type DeliveryChains = {
  knownIds: ReadonlySet<string>;
  groups: CommitRequest[][];
  next: number;
};

/** A dialog's generation belongs to its own field. Only the explicit predecessor
 * links can order different fields from the same opening. */
function deliveryOrder(group: CommitRequest[]): CommitRequest[] | null {
  if (group.every(record => record.editorId === group[0].editorId)) {
    return group.sort((a, b) => a.editGeneration - b.editGeneration);
  }
  const parent = readManualScopeIdentity(group[0].editorId)?.parentEditorId;
  if (!parent || group.some(record => readManualScopeIdentity(record.editorId)?.parentEditorId !== parent
    || record.removalLineage || record.serviceOrderPlacement?.afterRequests?.length)) return null;
  try {
    return orderCommitRequests(group);
  } catch {
    return null;
  }
}

/** Existing-document chains are independent only when each resource has one linear queue. */
function ordinaryDeliveryChains(records: readonly CommitRequest[]): DeliveryChains | null {
  const byResource = new Map<string, CommitRequest[]>();
  for (const record of records) {
    if (terminal(record) && !record.unfinalized.length) continue;
    if (record.atomic || record.deleteAfter !== undefined || !record.baseline.value || !record.value) return null;
    const { collection, id } = record.baseline.resource;
    const key = JSON.stringify([collection, id]);
    const group = byResource.get(key) ?? [];
    group.push(record);
    byResource.set(key, group);
  }
  if (![...byResource.values()].some(group => group.length > 1)) return null;
  const knownIds = new Set(records.map(record => record.id));
  if (knownIds.size !== records.length) return null;
  const groups: CommitRequest[][] = [];
  for (const requests of byResource.values()) {
    const group = deliveryOrder(requests);
    if (!group || group.slice(1).some((record, index) => record.state !== 'queued'
      || record.initialized || record.unfinalized.length || record.predecessor !== group[index].id)) return null;
    groups.push(group);
  }
  return { knownIds, groups, next: 1 };
}

type CommitSaveOptions = { scratchTextRecovery?: true; scratchRemoval?: true; noteContent?: StudyNoteContentCapture | null; commentCompanions?: CommentCompanionProofs; predecessorId?: string | null; predecessorIds?: readonly string[]; retentionScope?: string;
  pendingRemoval?: PendingRemovalOpening;
  rowTextReceipts?: RowTextReceipts;
  knowsRowTextRequest?: (request: CommitRequest) => boolean;
  /** Saves the person made on this page, by its buttons too (`ownSaveLine.ts`). */
  inOwnLine?: (request: CommitRequest) => boolean;
  /** A form saves from a copy of its own: the own Saves its page has shown. */
  shownSaves?: ShownSaves;
  seriesMembership?: SeriesMembershipCapture;
  preachDateAction?: DatedRowActionCapture;
  meetingDateAction?: DatedRowActionCapture;
  groupMeetingFieldCaptures?: GroupMeetingFieldCaptures;
  preachDateFieldSave?: PreachDateFieldSave;
  preachStatusCapture?: PreachStatusCapture;
  documentMetadataTime?: import('./actionClock').ActionTime | null;
  homileticMoves?: readonly HomileticMoveGesture[];
  outlineSubpointMoves?: readonly OutlineSubpointMove[];
  thoughtPlacementIds?: readonly string[];
  thoughtTagId?: string;
  thoughtTextId?: string;
  action?: EditorCommitAction;
  planCellSaveIds?: readonly string[];
  serviceOrderInput?: ServiceOrderInput;
  serviceOrderComparison?: ServiceOrderInputComparison;
  checkpoint?: (saved: CommitRequest) => EditorRecord;
  /** A Save captured while its page is left: request and checkpoint only, no retention sweep in that transaction. */
  deferRetention?: true;
  /** A Save from this opening can become durable while the closing editor waits. */
  followClosingCapture?: true;
  resumeVersion?: string;
  resumeMeetingVersion?: string;
  transfer?: { proof: CaptureTransferProof; sources: readonly CommitRequest[] } };

function pendingBibleMarkRebase(record: CommitRequest): CapturedBibleMarkStroke | undefined {
  return record.deferBibleMarkRebase && record.sequence === 0 ? record.bibleMarkStroke : undefined;
}

function pendingMeetingDateRebase(record: CommitRequest): DatedRowActionEvidence | undefined {
  const action = record.sequence === 0 ? record.meetingDateAction : undefined;
  if (!action || !record.working.value || record.working.metadata?.generation !== record.baseline.metadata?.generation
    || existingRowDate(record.working.value.meetingDates, action.rowId, MEETING_DATE_TARGET) === undefined
    || existingRowDate(record.intended?.meetingDates, action.rowId, MEETING_DATE_TARGET) !== action.after) return undefined;
  return action;
}

function pendingRowFields(record: CommitRequest) {
  return [
    ...pendingRowDetailRebases(record, record.groupMeetingFieldActions, GROUP_MEETING_FIELD_POLICY),
    ...pendingRowDetailRebases(record, record.preachDateFieldActions, PREACH_DATE_FIELD_POLICY),
    ...pendingRowDetailRebases(record, record.serviceOrderFlagActions, SERVICE_ORDER_FLAG_POLICY),
    ...pendingRowDetailRebases(record, record.serviceOrderStepTitleActions, SERVICE_ORDER_STEP_TITLE_POLICY),
    ...pendingRowDetailRebases(record, record.serviceOrderStepBodyActions, SERVICE_ORDER_STEP_BODY_POLICY),
    ...pendingRowDetailRebases(record, record.serviceOrderStepScriptureActions, SERVICE_ORDER_STEP_SCRIPTURE_LINE_POLICY),
    ...pendingRowDetailRebases(record, record.hardQuestionGroupTitleActions, HARD_QUESTION_GROUP_TITLE_POLICY),
    ...pendingRowDetailRebases(record, record.hardQuestionBasisFieldActions, HARD_QUESTION_BASIS_POLICY),
    ...pendingHardQuestionBasisRowRebases(record),
    ...pendingRowDetailRebases(record, record.councilAssemblyActions, COUNCIL_ASSEMBLY_POLICY),
    ...pendingRowDetailRebases(record, record.councilTopicKindActions, COUNCIL_TOPIC_KIND_POLICY),
    ...(record.planCellActions ?? []).flatMap(action => pendingRowDetailRebases(record, { text: action }, PLAN_CELL_POLICY)),
    ...pendingAutosaveRowFieldRebases(record),
    ...pendingThoughtTagRebases(record),
  ];
}

function initialMeetingChange(record: CommitRequest): FieldChange | undefined {
  if (record.sequence !== 0 || record.working.metadata?.generation !== record.baseline.metadata?.generation) return;
  return record.groupFirstMeetingChange;
}

export function hasTimedAncestor(record: CommitRequest): boolean {
  return record.sequence === 0 && Boolean(record.scratchPlacement || record.sourceNoteLink || record.seriesMembership || record.serviceOrderPlacement || record.serviceOrderStepPlacement || record.outlinePointPlacement || record.outlineSubpointMoves?.length || record.groupFlowStepPlacement || record.councilTopicPlacement || record.serviceOrderTitleAction || record.prayerTitleAction || record.prayerTextActions || record.planTemplateNameAction || record.occasionPassagesAction || record.occasionTopicNameAction || record.tagColorAction || record.studyNoteTitleAction || record.studyNoteContentAction || record.studyNoteTypeAction || record.commentKindAction || record.commentPlaceAction || record.prayerStatusAction || record.prayerAnsweredAtAction || record.sermonTitleAction || record.sermonVerseAction || record.sermonChurchAction || record.sermonGoalTypeAction || record.sermonThesisFieldActions || record.sermonPreparationTextActions || record.sermonRepeatedWordsAction || record.sermonPlanModeAction || record.accountPreferenceActions || record.sermonPreparationCheckActions || record.exegeticalPlanActions?.length || record.homileticTitleActions || record.homileticMoveActions || record.hardQuestionThemeMoves || record.seriesFieldActions || record.hardQuestionFieldActions || record.hardQuestionPlacement || record.groupTitleAction || record.groupStatusAction || record.groupDescriptionAction || record.councilTitleAction || record.councilDateAction || record.councilLifecycleAction || pendingBibleMarkRebase(record) || initialMeetingChange(record) || pendingMeetingDateRebase(record) || pendingDocumentTags(record).length || pendingRowFields(record).length || pendingPreachStatusActions(record).length);
}

function freezeSaveOptions(options: CommitSaveOptions | undefined): CommitSaveOptions | undefined {
  return options && { ...options, ...(options.seriesMembership && { seriesMembership: clone(options.seriesMembership) }), predecessorIds: options.predecessorIds && [...options.predecessorIds],
    planCellSaveIds: options.planCellSaveIds && [...options.planCellSaveIds],
    serviceOrderInput: options.serviceOrderInput && clone(options.serviceOrderInput),
    serviceOrderComparison: options.serviceOrderComparison && clone(options.serviceOrderComparison),
    pendingRemoval: options.pendingRemoval && clone(options.pendingRemoval),
    transfer: options.transfer && clone(options.transfer), preachDateAction: options.preachDateAction && clone(options.preachDateAction),
    meetingDateAction: options.meetingDateAction && clone(options.meetingDateAction),
    groupMeetingFieldCaptures: options.groupMeetingFieldCaptures && clone(options.groupMeetingFieldCaptures),
    preachDateFieldSave: options.preachDateFieldSave && clone(options.preachDateFieldSave),
    preachStatusCapture: options.preachStatusCapture && clone(options.preachStatusCapture),
    documentMetadataTime: options.documentMetadataTime && clone(options.documentMetadataTime),
    homileticMoves: options.homileticMoves && clone(options.homileticMoves),
    outlineSubpointMoves: options.outlineSubpointMoves && clone(options.outlineSubpointMoves),
    ...(options.noteContent !== undefined && { noteContent: clone(options.noteContent) }), action: options.action && clone(options.action) };
}

/** Equal parent generations still have an exact order in the durable dependency chain. */
function selectCandidatePredecessor(records: readonly CommitRequest[], ids: readonly string[], owner: string, resource: ResourceRef): CommitRequest {
  const remaining = new Set(ids);
  const candidates = records.filter(record => remaining.has(record.id));
  if (!remaining.size || candidates.length !== remaining.size || candidates.some(record => record.owner !== owner
    || record.state === 'cancelled' || !resourceMatches(record.baseline.resource, resource))) throw new Error(INVALID_PREDECESSOR_REQUEST);
  const latest = orderCommitRequests([...records]).filter(record => remaining.has(record.id)).at(-1)!;
  const byId = new Map(records.map(record => [record.id, record]));
  let cursor: CommitRequest | undefined = latest;
  while (cursor) {
    remaining.delete(cursor.id);
    cursor = cursor.predecessor ? byId.get(cursor.predecessor) : undefined;
  }
  if (remaining.size) throw new Error(INVALID_PREDECESSOR_REQUEST);
  return latest;
}

function selectSavePredecessor(records: readonly CommitRequest[], owner: string, editorId: string, resource: ResourceRef, options?: CommitSaveOptions): CommitRequest | undefined {
  if (options?.predecessorIds) {
    if (options.predecessorId !== undefined) throw new Error(INVALID_PREDECESSOR_REQUEST);
    return selectCandidatePredecessor(records, options.predecessorIds, owner, resource);
  }
  if (options?.predecessorId === null) return undefined;
  if (options?.predecessorId) {
    const predecessor = records.find(record => record.id === options.predecessorId);
    if (!predecessor || predecessor.owner !== owner || predecessor.state === 'cancelled'
      || !resourceMatches(predecessor.baseline.resource, resource)) throw new Error(INVALID_PREDECESSOR_REQUEST);
    return predecessor;
  }
  return records.filter(record => record.editorId === editorId && record.state !== 'cancelled')
    .sort((a, b) => b.editGeneration - a.editGeneration)[0];
}

/**
 * Every revision after the one this gesture named is this device's own writing (`ownRunAfter`), and the rows still stand as the
 * gesture saw them: it was made on the latest copy, before the server had numbered it.
 */
function seenThroughOwnRun({ ownRun }: Pick<CommitRequest, 'ownRun'>, observedRevision: number, stillShown: boolean): number {
  return stillShown && ownRun && observedRevision >= ownRun.base ? Math.max(observedRevision, ownRun.head) : observedRevision;
}

function outlineMovePredecessor(records: readonly CommitRequest[], predecessor: CommitRequest | undefined,
  move: OutlinePointPlacementCapture): string | undefined {
  if (!predecessor) return undefined;
  const chain = new Map(records.map(record => [record.id, record]));
  const { owner, baseline } = predecessor;
  const field = outlinePlacementField(baseline.resource.collection);
  if (!field) return undefined;
  let shown = move.before;
  let record: CommitRequest | undefined = predecessor;
  while (record && chain.delete(record.id)) {
    if (record.owner !== owner || !resourceMatches(record.baseline.resource, baseline.resource)
      || record.baseline.metadata?.generation !== baseline.metadata?.generation
      || record.state === 'cancelled' || record.state === 'conflict' || record.state === 'refused'
      || !hasOutlinePointOrder(record.value?.[field], shown)) return undefined;
    const previousMove = record.outlinePointPlacement;
    if (previousMove) {
      if (previousMove.generation !== move.generation || !hasOutlinePointOrder(previousMove.after, shown)) return undefined;
      if (previousMove.placement.pointId === move.placement.pointId) return record.id;
      // Rewind the exact move of the other point before inspecting earlier saves.
      shown = previousMove.before;
    }
    record = record.predecessor ? chain.get(record.predecessor) : undefined;
  }
}

/** A board may still show the previous list after this editor's save finished.
 * Once the queue has retired that save, the open editor's consecutive receipts
 * can account for the gap. A pending predecessor is handled at delivery. */
function capturedSubpointMoves(action: EditorCommitAction | undefined, intent: SessionCheckpoint,
  predecessor?: CommitRequest, options?: CommitSaveOptions): readonly OutlineSubpointMove[] | undefined {
  if (action?.kind !== 'outline-subpoint-placement') return options?.outlineSubpointMoves;
  const { move } = action;
  const receipts = options?.rowTextReceipts;
  const { confirmed, draft } = intent;
  if (predecessor || !receipts || !equalValues(receipts.head, confirmed.metadata)) return [move];
  const field = outlinePlacementField(confirmed.resource.collection);
  if (!field || move.observedRevision >= receipts.head.revision) return [move];
  // The list may have grown elsewhere. Never claim to have seen different neighbours.
  const replay = captureOutlineSubpointMove(confirmed.value?.[field], draft?.[field], move.subPointId, move.observedRevision, move.time);
  const ownRun = { base: receipts.base, head: receipts.head.revision };
  return [{ ...move, observedRevision: seenThroughOwnRun({ ownRun }, move.observedRevision, equalValues(replay, move)) }];
}

function observesAcknowledgedPredecessor(baseline: ResourceSnapshot, predecessor?: CommitRequest): boolean {
  const ack = predecessor?.result?.kind === 'acknowledged' ? predecessor.result : undefined;
  const effect = ack?.committed ?? ack?.snapshot.metadata;
  return Boolean(ack && effect && coversCommittedEffect(baseline, ack.snapshot.resource, effect));
}

function usesConfirmedStudyNoteReferences(intent: SessionCheckpoint, options?: CommitSaveOptions): boolean {
  const { confirmed, draft, pending } = intent;
  const action = options?.action;
  if (confirmed.resource.collection !== 'studyNotes' || !confirmed.value || !draft || Object.keys(pending).length
    || options?.predecessorId !== undefined || options?.predecessorIds || options?.followClosingCapture
    || action?.kind !== 'study-note-references' || action.tagMembership?.length
    || options?.noteContent || hasUncapturedAutosaveField(intent)) return false;
  const shown = action.referenceEvidence.shownChange;
  if (!shown || !equalValues(shown, captureStudyNoteReferenceChange(confirmed.value, draft))) return false;
  const { scriptureRefs: _saved, ...savedFields } = confirmed.value;
  const { scriptureRefs: _edited, ...editedFields } = draft;
  return equalValues(savedFields, editedFields);
}

function sermonPlanBasis(baseline: ResourceSnapshot, predecessor?: CommitRequest): DocumentData | null {
  // If this action already observed the ACK, use its captured baseline. Otherwise the earlier
  // local action's value is known, and a later ACK could contain unseen words.
  return observesAcknowledgedPredecessor(baseline, predecessor) ? baseline.value : predecessor?.value ?? baseline.value;
}

function captureSermonPlan(baseline: ResourceSnapshot, draft: DocumentData | null, predecessor?: CommitRequest): PlanTextEvidence {
  return capturePlanTextEvidence({ before: sermonPlanBasis(baseline, predecessor), after: draft });
}

const MAX_OWN_ANCESTORS = 64;
/**
 * The requests of this queue that stand before a new one and could change the places of a note, newest first; the first one that is gone from
 * the queue is named and ends the list. A long sitting saves other fields many times, and those say nothing about a place.
 */
function ownAncestors(records: readonly CommitRequest[], predecessor: CommitRequest | undefined): string[] {
  const byId = new Map(records.map(record => [record.id, record]));
  const ids: string[] = [];
  for (let cursor = predecessor; cursor && ids.length < MAX_OWN_ANCESTORS;) {
    const places = (value: DocumentData | null | undefined) => value?.scriptureRefs ?? [];
    const before = cursor.predecessor && byId.has(cursor.predecessor) ? byId.get(cursor.predecessor)!.value : cursor.baseline.value;
    if (cursor.studyNoteReferenceEvidence || !cursor.baseline.metadata || !equalValues(places(cursor.value), places(before))) ids.push(cursor.id);
    if (cursor.predecessor && !byId.has(cursor.predecessor)) ids.push(cursor.predecessor);
    cursor = cursor.predecessor ? byId.get(cursor.predecessor) : undefined;
  }
  return ids;
}

/** Saved intent lives independently of editors. Only this queue prepares its commands. */
export class CommitQueue {
  private owner: string | null = null;
  private generation = 0;
  private listeners = new Set<(event: CommitEvent) => void>();
  private emittedRevisions = new Map<string, number>();
  private readonly receipts = new CommitReceipts(assertCommitCapture);
  private running: Promise<void> | null = null;
  private runningGeneration = 0;
  private requested = false;
  private deliveryRequested = false;
  private waitingNote: WaitingNoteQueue | null = null;
  private offlineHistory: { hint: WaitingNoteQueue; noteId: string } | null = null;

  constructor(private readonly options: {
    store: CommitStore;
    runtime: DataEngineRuntime;
    operationId: () => string;
    readConfirmed: (resource: ResourceRef) => Promise<ResourceSnapshot>;
    /** A fresh write prerequisite; null defers preparation while offline. */
    readWriteTarget?: (resource: ResourceRef) => Promise<ResourceSnapshot | null>;
    readCommitted?: (resource: ResourceRef, proof: EngineMetadata) => Promise<ResourceSnapshot>;
    canDeliver?: () => boolean;
    knownRequests?: ReadonlyMap<string, CommitRequest>;
  }) {}

  setOwner(owner: string | null): void {
    if (owner === this.owner) return;
    this.waitingNote = null;
    this.offlineHistory = null;
    this.receipts.reset();
    this.emittedRevisions.clear();
    this.owner = owner;
    this.generation += 1;
  }

  subscribe(listener: (event: CommitEvent) => void): () => void {
    this.listeners.add(listener); return () => { this.listeners.delete(listener); };
  }

  async list(options?: { acceptedProjection?: true }): Promise<CommitRequest[]> {
    const owner = this.owner, generation = this.generation;
    if (!owner) return [];
    const records = await (options?.acceptedProjection && this.options.store.listForAcceptedProjections
      ? this.options.store.listForAcceptedProjections(owner, () => this.borrowOfflineHistory(owner)) : this.options.store.list(owner));
    if (!this.current(owner, generation)) return [];
    records.forEach(request => this.receipts.observe(request));
    return orderCommitRequests(records);
  }

  /** Read exact saved requests while tolerating stores without a complete identity index. */
  async listByIds(ids: ReadonlySet<string>): Promise<CommitRequest[]> {
    const owner = this.owner, generation = this.generation;
    if (!owner || !ids.size) return [];
    const indexed = await this.options.store.readByIds?.(owner, [...ids]);
    if (!this.current(owner, generation)) return [];
    const matching = new Map<string, CommitRequest>();
    for (const request of indexed ?? []) {
      if (request.owner === owner && ids.has(request.id)) matching.set(request.id, request);
    }
    if (matching.size !== ids.size) {
      return (await this.list()).filter(request => ids.has(request.id));
    }
    const records = [...matching.values()];
    records.forEach(request => this.receipts.observe(request));
    return records;
  }

  /** Only observe the current owner's delivery. Reading progress never starts or extends a pass. */
  get deliveryInProgress(): Promise<void> | null {
    return this.deliveryRequested && this.runningGeneration === this.generation ? this.running : null;
  }

  /** Collection presentation can use its own snapshot of native request rows. */
  async listForCollection(collection: string): Promise<CommitRequest[]> {
    const owner = this.owner, generation = this.generation;
    if (!owner) return [];
    if (!this.options.store.listForCollection) {
      return (await this.list()).filter(request => request.owner === owner && request.baseline.resource.collection === collection);
    }
    const records = await this.options.store.listForCollection(owner, collection);
    if (!this.current(owner, generation)) return [];
    records.forEach(request => this.receipts.observe(request));
    return orderCommitRequests(records);
  }

  /** Reread device captures on return, without preparing commands or asking the server. */
  async refreshStored(): Promise<CommitRequest[]> {
    const owner = this.owner, generation = this.generation;
    const requests = await this.list();
    if (!owner || !this.current(owner, generation)) return [];
    for (const request of orderActionProjections(requests)) {
      if (!this.current(owner, generation)) return [];
      // A previous read may have found private typing or an active form. Retry admission
      // on return even at the same version; emit still refuses an older delivery state.
      this.emit(request);
    }
    return requests;
  }

  /** Opt-in acceptance proof; ordinary save keeps its local-capture contract. */
  saveWithReceipt(editorId: string, captured: SessionCheckpoint, options?: CommitSaveOptions): Promise<{ request: CommitRequest | null; receipt: DocumentWriteReceipt }> {
    if (!this.owner) return Promise.reject(new Error(AUTHENTICATION_REQUIRED));
    const owner = this.owner, generation = this.generation;
    return this.receipts.capture(owner, editorId, captured, () => this.save(editorId, captured, options), async () => {
      const requests = await this.list(); this.assertCurrent(owner, generation);
      return !requests.some(request => resourceMatches(request.baseline.resource, captured.confirmed.resource)
        && !['acknowledged', 'cancelled'].includes(request.state));
    });
  }

  async save(editorId: string, captured: SessionCheckpoint, options?: CommitSaveOptions): Promise<CommitRequest | null> {
    const owner = this.owner, generation = this.generation;
    if (!owner) throw new Error(AUTHENTICATION_REQUIRED);
    const action = options?.action;
    const boardDrop = captured.confirmed.resource.collection === 'sermons' && options?.checkpoint && this.options.store.createWithCheckpoint
      && isStagedBoardAction(action) && 'storeBeforeShowing' in action;
    return this.captureSaved(owner, editorId, captured, options, stored => {
      // Before writing, require the same session. After the atomic write a closed board
      // still owns its local result, but the new account must never receive its events.
      if (!boardDrop || stored?.owner !== owner) this.assertCurrent(owner, generation);
    }, saved => {
      if (this.current(owner, generation)) { this.emit(saved); this.requested = true; }
    });
  }

  async replaceOversizedNote(source: CommitRequest, editorId: string, captureScope: string | undefined, corrected: SessionCheckpoint,
    project: (saved: CommitRequest) => EditorRecord, content?: StudyNoteContentCapture | null): Promise<DocumentWriteReceipt | null> {
    if (!oversizedNoteOpening(source) || !corrected.draft || !equalValues(corrected.confirmed, source.working)
      || !shortenedNoteContent(source.value, corrected.draft)) return null;
    return this.replaceNoteRequest(source, editorId, captureScope, corrected, project, noteCorrectionOpening(source, content));
  }

  /** Replace a pinned terminal request and capture its continuation in one local transaction. */
  async replaceNoteRequest(source: CommitRequest, editorId: string, captureScope: string | undefined, corrected: SessionCheckpoint,
    project: (saved: CommitRequest) => EditorRecord, noteContent: StudyNoteContentCapture | null): Promise<DocumentWriteReceipt | null> {
    const owner = this.owner, generation = this.generation;
    const store = this.options.store;
    if (!owner || owner !== source.owner || !store.compareAndSetWithCheckpoint
      || !['conflict', 'refused'].includes(source.state) || !corrected.draft
      || source.baseline.resource.collection !== 'studyNotes'
      || !resourceMatches(source.baseline.resource, corrected.confirmed.resource)) return null;
    const replacement = this.buildRequest(owner, editorId, corrected, [], undefined, { retentionScope: captureScope, noteContent });
    if (!replacement) return null;
    const prepared = this.prepareIndependentUpdate({ ...replacement, initialized: true }, owner);
    if (!prepared || getUtf8ByteLength(JSON.stringify(prepared.command)) > MAX_COMMAND_BYTES) return null;
    const scope = await this.planCancellation('', [source.id], false);
    this.assertCurrent(owner, generation);
    const [previous] = scope.records;
    if (scope.records.length !== 1 || previous.id !== source.id || previous.revision !== source.revision || previous.state !== source.state) return null;

    const { receipt } = await this.receipts.capture(owner, editorId, corrected, async () => {
      const saved = await store.compareAndSetWithCheckpoint!([
        { previous, next: this.cancelledRequest(previous, scope.chosen) },
      ], () => {
        this.assertCurrent(owner, generation);
        return { editorRecords: [project(prepared)], manualRecoveries: [], replacements: [prepared] };
      }, [previous.id]);
      this.assertCurrent(owner, generation);
      saved.forEach(request => this.emit(request));
      this.requested = true;
      return saved.find(request => request.id === prepared.id)!;
    });
    return receipt;
  }

  /** Admit exactly these immutable words now; later retirement may finish only their local capture. */
  admitSave(editorId: string, captured: SessionCheckpoint): (options?: CommitSaveOptions) => Promise<CommitRequest | null> {
    const owner = this.owner, generation = this.generation;
    if (!owner) throw new Error(AUTHENTICATION_REQUIRED);
    const frozen = copyCheckpoint(captured);
    return options => this.captureSaved(owner, editorId, frozen, options, () => undefined, saved => {
      if (this.current(owner, generation)) { this.emit(saved); this.requested = true; }
    });
  }

  private captureHistory(owner: string, editorId: string, intent: SessionCheckpoint): Promise<CommitRequest[]> {
    const { store, knownRequests, canDeliver } = this.options;
    const { resource } = intent.confirmed;
    if (resource.collection === 'studyNotes' && knownRequests && store.listForNoteCapture && canDeliver?.() === false) {
      const history = waitingNoteCapture(owner, editorId, resource.id, Object.keys(intent.pending), knownRequests);
      if (history) return store.listForNoteCapture(owner, history);
    }
    return store.list(owner);
  }

  private async captureSaved(owner: string, editorId: string, captured: SessionCheckpoint, options: CommitSaveOptions | undefined,
    check: (stored?: CommitRequest) => void, publish: (request: CommitRequest) => void): Promise<CommitRequest | null> {
    const generation = this.generation;
    let intent = copyCheckpoint(captured);
    let frozenOptions = freezeSaveOptions(options);
    if (frozenOptions?.transfer && (!this.options.store.createWithTransfer || !frozenOptions.checkpoint)) {
      throw new Error('Atomic capture transfer storage is required');
    }
    const capture = async (record: CommitRequest): Promise<CaptureTransferResult> => frozenOptions?.transfer
      ? this.options.store.createWithTransfer!(record, frozenOptions.checkpoint!, frozenOptions.transfer.sources)
      : { request: await this.captureRequest(record, frozenOptions?.checkpoint, frozenOptions?.deferRetention, frozenOptions?.resumeVersion, frozenOptions?.resumeMeetingVersion, frozenOptions?.serviceOrderInput,
        frozenOptions?.action?.kind === 'sermon-scratch-add' ? frozenOptions.action.draftVersion : undefined), retired: [] };
    const { collection } = intent.confirmed.resource;
    const freshResume = frozenOptions && ((collection === 'groups' && frozenOptions.resumeMeetingVersion)
      || (collection === 'serviceOrders' && frozenOptions.resumeVersion && frozenOptions.serviceOrderInput && !frozenOptions.serviceOrderComparison))
      && frozenOptions.predecessorId === null && !frozenOptions.predecessorIds && !frozenOptions.action
      && !frozenOptions.transfer && !Object.keys(intent.pending).length;
    const records = await (freshResume && this.options.store.listForCollection
      ? this.options.store.listForCollection(owner, collection) : this.captureHistory(owner, editorId, intent));
    check();
    const existing = records.find(record => record.editorId === editorId && record.editGeneration === intent.editGeneration);
    let predecessor = selectSavePredecessor(records, owner, editorId, intent.confirmed.resource, frozenOptions);
    if (frozenOptions?.followClosingCapture && predecessor) {
      const beforeClose = selectSavePredecessor(records.filter(record => record.editGeneration < intent.editGeneration),
        owner, editorId, intent.confirmed.resource);
      if (beforeClose && beforeClose.id !== predecessor.id && !Object.hasOwn(intent.pending, beforeClose.id)) {
        predecessor = selectCandidatePredecessor(records, [predecessor.id, beforeClose.id], owner, intent.confirmed.resource);
      }
    }
    // A reference-only action can use the exact confirmed list it already saw. The
    // collector is free to remove that acknowledged request before this Save is written.
    if (predecessor?.state === 'acknowledged' && observesAcknowledgedPredecessor(intent.confirmed, predecessor)
      && usesConfirmedStudyNoteReferences(intent, frozenOptions)) predecessor = undefined;
    const action = frozenOptions?.action;
    // An ACK can remove the opening from the live controller after it froze this Save.
    // Recover only a request in that frozen checkpoint that still proves what was displayed.
    if (!predecessor && (action?.kind === 'comment-kind' || action?.kind === 'comment-place')) {
      const seen = action.kind === 'comment-kind' ? action.commentKind.seen : action.commentPlace.seen;
      const opening = seen.requestId && Object.prototype.hasOwnProperty.call(intent.pending, seen.requestId)
        ? records.find(record => record.id === seen.requestId && record.state === 'acknowledged') : undefined;
      const shown = opening && onCreatedDocument(opening, intent.confirmed.metadata);
      if (shown && (action.kind === 'comment-kind'
        ? matchesCommentKindRequest(shown, owner, intent.confirmed.resource, action.commentKind.seen)
        : matchesCommentPlaceRequest(shown, owner, intent.confirmed.resource, action.commentPlace.seen))) predecessor = opening;
    }
    const planCellSaveIds = frozenOptions?.planCellSaveIds;
    if (planCellSaveIds || intent.planCellDrafts) {
      const prior = existing ? records.find(record => record.id === existing.predecessor) : predecessor;
      const basis = sermonPlanBasis(intent.confirmed, prior);
      if (planCellSaveIds) {
        intent = selectPlanCellSave(intent, planCellSaveIds, basis);
        if (!existing && !intent.dirty && !intent.conflicts.length) return null;
      } else {
        const fields = action?.kind === 'sermon-plan-text' ? Object.keys(action.openings) : [];
        if (action?.kind === 'sermon-plan-text' && action.transfer) fields.push(action.transfer.pointId, action.transfer.subPointId);
        if (action?.kind === 'sermon-plan-text' && action.undoWords) {
          frozenOptions = { ...frozenOptions, action: { ...action, undoWords: undoPlanCellOpenings(intent, basis, action.undoWords) } };
        }
        intent = reservePrivatePlanCells(intent, basis, fields);
        if (!action && !intent.dirty && !intent.conflicts.length) return null;
      }
    }
    if (frozenOptions?.serviceOrderInput) {
      const input = frozenOptions.serviceOrderInput;
      const compared = frozenOptions.serviceOrderComparison;
      if (!existing && !compared && hasNewerServiceOrderInputOpening(intent, input, predecessor)) predecessor = undefined;
      const prior = existing ? records.find(record => record.id === existing.predecessor) : predecessor;
      const selected = selectServiceOrderInputSave(intent, input, prior ? prior.value : intent.confirmed.value, compared);
      if (compared) predecessor = undefined;
      if (!selected && !existing) return null;
      if (selected) {
        intent = selected.intent;
        let action = selected.action;
        if (action?.kind === 'service-order-title' && input.followsCaptured && prior?.value?.title === input.before
          && !['conflict', 'refused', 'cancelled'].includes(prior.state)) {
          action = { ...action, title: { ...action.title, seen: { ...action.title.seen, requestId: prior.id } } };
        }
        frozenOptions = { ...frozenOptions, action };
      }
    }
    if (existing) {
      const outlineMove = frozenOptions?.action ? frozenOptions.action.kind === 'outline-point-placement' ? frozenOptions.action.move : undefined
        : intent.outlinePointPlacementRetry;
      if (existing.retentionScope !== frozenOptions?.retentionScope
        || !equalValues(existing.seriesMembership ?? null, frozenOptions?.seriesMembership ?? null)
        || !equalValues(existing.transferredFrom ?? null, frozenOptions?.transfer?.proof ?? null)) throw new Error('Saved capture retention cannot change');
      const sameGroupPlacement = existing.groupFlowStepPlacement
        && equalValues(groupStepWitness(intent.draft?.flow), existing.groupFlowStepPlacement.after);
      const sameCouncilPlacement = existing.councilTopicPlacement
        && equalValues(councilTopicWitness(intent.draft?.topics), existing.councilTopicPlacement.after);
      const savedMove = existing.outlinePointPlacement;
      const sameTemplatePlacement = intent.confirmed.resource.collection === 'planTemplates' && outlineMove && savedMove
        && sameOutlinePointGesture(savedMove, outlineMove);
      if (intent.dirty && !equalValues(existing.value, intent.draft) && !sameGroupPlacement && !sameCouncilPlacement && !sameTemplatePlacement) {
        throw new Error('Saved generation cannot change its captured intent');
      }
      const result = frozenOptions?.checkpoint ? await capture(existing) : { request: existing, retired: [] };
      check(result.request);
      result.retired.forEach(publish);
      return clone(result.request);
    }
    const record = this.buildRequest(owner, editorId, intent, records, predecessor, frozenOptions);
    if (!record) return null;
    const result = await capture(record);
    check(result.request);
    result.retired.forEach(publish);
    this.rememberOfflineChain(owner, generation, records, result.request);
    publish(result.request);
    return clone(result.request);
  }

  /** Build from the exact chosen copy after retiring its answered predecessors. */
  choiceReplacement(editorId: string, intent: SessionCheckpoint,
    options: { scratchTextRecovery?: true; scratchRemoval?: true; action?: EditorCommitAction; predecessor?: CommitRequest; commentTextOpening?: FieldValue; noteContent?: StudyNoteContentCapture; commentCompanions?: CommentCompanionProofs; retentionScope?: string } = {}): CommitRequest | null {
    if (!this.owner) throw new Error(AUTHENTICATION_REQUIRED);
    const { action, predecessor, commentTextOpening, noteContent, commentCompanions, scratchRemoval, scratchTextRecovery, retentionScope } = options;
    const replacement = this.buildRequest(this.owner, editorId, intent, [], predecessor, {
      ...(action && { action }), noteContent: commentTextOpening ? null : noteContent, commentCompanions, scratchRemoval, scratchTextRecovery, retentionScope,
    });
    return replacement && { ...replacement, ...commentCompanions, ...(commentTextOpening && { commentTextOpening }) };
  }

  private buildRequest(owner: string, editorId: string, captured: SessionCheckpoint, saved: readonly CommitRequest[],
    follows: CommitRequest | undefined, frozenOptions?: CommitSaveOptions): CommitRequest | null {
    const shown = frozenOptions?.shownSaves ?? shownSaves(captured.pending);
    const knowsRowTextRequest = frozenOptions?.knowsRowTextRequest ?? ((request: CommitRequest) => sharesEditorOpening(request.editorId, editorId));
    const inOwnLine = frozenOptions?.inOwnLine ?? knowsRowTextRequest;
    const { baseline: opened, predecessor, records, opening: lineOpening } = ownLine(captured.confirmed, captured.draft, follows, saved,
      { shown, knows: inOwnLine, editorId });
    const intent = opened === captured.confirmed ? captured : { ...captured, confirmed: opened };
    const outlineMove = frozenOptions?.action ? frozenOptions.action.kind === 'outline-point-placement' ? frozenOptions.action.move : undefined
      : intent.outlinePointPlacementRetry;
    const accountRetry = intent.accountPreferenceRetry;
    const editorAction = intent.guardedScratchText ? { kind: 'sermon-note-text', opening: intent.guardedScratchText } as const
      : frozenOptions?.action ?? (intent.sourceNoteLinkRetry
      ? { kind: 'sermon-source-note-links', selection: intent.sourceNoteLinkRetry } as const
      : accountRetry
      ? { kind: 'account-preference', fields: accountPreferenceRetryFields(accountRetry), time: accountRetry.time } as const
      : intent.serviceOrderPlacementRetry
      ? { kind: 'service-order-placement', move: intent.serviceOrderPlacementRetry } as const
      : intent.serviceOrderStepPlacementRetry
        ? { kind: 'service-order-step-placement', move: intent.serviceOrderStepPlacementRetry } as const
        : intent.outlinePointPlacementRetry ? { kind: 'outline-point-placement', move: intent.outlinePointPlacementRetry } as const
          : intent.groupFlowStepPlacementRetry ? { kind: 'group-flow-step-placement', move: intent.groupFlowStepPlacementRetry } as const
            : intent.councilTopicPlacementRetry ? { kind: 'council-topic-placement', move: intent.councilTopicPlacementRetry } as const : undefined);
    if (intent.conflicts.length || hasUnreadableDraftProof(intent) || (!frozenOptions?.action && hasTwoPrivateServiceOrderMoves(intent))) {
      throw Object.assign(new Error('Resolve the conflict before saving'), { code: 'resolve-version-first' });
    }
    const step = editorAction?.kind === 'service-order-flag' ? { field: 'flagged' as const, change: editorAction.flag }
      : editorAction?.kind === 'service-order-step-title' ? { field: 'title' as const, change: editorAction.title }
        : editorAction?.kind === 'service-order-step-body' ? { field: 'body' as const, change: editorAction.body }
        : editorAction?.kind === 'service-order-step-scripture' ? { field: 'scriptureRefs' as const, change: editorAction.scripture }
          : editorAction?.kind === 'service-order-step-scripture-review' ? { field: 'scriptureReview' as const, changes: editorAction.scriptures } : undefined;
    const commentCompanions = frozenOptions?.commentCompanions;
    const assembly = editorAction?.kind === 'council-assembly' ? editorAction.flag : undefined;
    const topicKind = editorAction?.kind === 'council-topic-kind' ? editorAction.topicKind : undefined;
    const groupTitle = editorAction?.kind === 'hard-question-group-title' ? editorAction.groupTitle : undefined;
    const confirmQuestionList = editorAction?.kind === 'document-metadata' && editorAction.hardQuestionFieldReview?.confirmedLists;
    const confirmBasisFields = editorAction?.kind === 'document-metadata' && editorAction.hardQuestionBasisReview?.fields.length;
    const confirmQuestionPlacement = editorAction?.kind === 'document-metadata' && editorAction.hardQuestionPlacementReviewed;
    if (!groupTitle && !confirmQuestionPlacement && !confirmBasisFields && !confirmQuestionList && !step && !assembly && !topicKind && editorAction?.kind !== 'service-order-title' && editorAction?.kind !== 'service-order-placement' && editorAction?.kind !== 'service-order-step-placement' && editorAction?.kind !== 'outline-point-placement' && editorAction?.kind !== 'outline-subpoint-placement' && editorAction?.kind !== 'group-flow-step-placement' && editorAction?.kind !== 'council-topic-placement' && editorAction?.kind !== 'prayer-title' && editorAction?.kind !== 'prayer-text' && editorAction?.kind !== 'study-note-title' && editorAction?.kind !== 'study-note-type' && editorAction?.kind !== 'sermon-plan-mode' && editorAction?.kind !== 'comment-kind' && editorAction?.kind !== 'comment-place' && editorAction?.kind !== 'document-tags' && editorAction?.kind !== 'plan-template-name' && editorAction?.kind !== 'tag-color' && editorAction?.kind !== 'prayer-status' && editorAction?.kind !== 'sermon-source-note-links'
      && !commentCompanions?.commentKindAction && !commentCompanions?.commentPlaceAction
      && !frozenOptions?.transfer && !frozenOptions?.noteContent && !intent.dirty && (!predecessor || equalValues(predecessor.value, intent.draft))) return null;
    const baseline = clone(intent.confirmed);
    const removalLineage = frozenOptions?.pendingRemoval && captureRemovalLineage(frozenOptions.pendingRemoval, baseline, predecessor, records);
    const sourceNoteLink = editorAction?.kind === 'sermon-source-note-links'
      ? sourceNoteQueueCapture(editorAction.selection, newClientId) : undefined;
    if (sourceNoteLink && (!intent.draft || !matchesSourceNoteOpening(baseline, sourceNoteLink))) {
      throw Object.assign(new Error('The shown sermon changed'), { code: 'decision-changed' });
    }
    if (editorAction?.kind === 'service-order-step-placement'
      && (baseline.resource.collection !== 'serviceOrders'
        || editorAction.move.generation !== (baseline.metadata?.generation ?? null))) {
      throw Object.assign(new Error('The service order shown when moving the step has changed'), { code: 'generation-mismatch' });
    }
    if (outlineMove && (!outlinePlacementField(baseline.resource.collection)
      || (outlineMove.generation !== null && outlineMove.generation !== baseline.metadata?.generation))) {
      throw Object.assign(new Error('The outline shown when moving the point has changed'), { code: 'generation-mismatch' });
    }
    const priorOutlineMove = outlineMove && outlineMovePredecessor(records, predecessor, outlineMove);
    const groupMove = editorAction?.kind === 'group-flow-step-placement' ? editorAction.move : undefined;
    if (groupMove && (baseline.resource.collection !== 'groups'
      || (baseline.metadata?.generation ?? null) !== groupMove.generation)) {
      throw Object.assign(new Error('The group shown when moving the step has changed'), { code: 'generation-mismatch' });
    }
    const earlierGroupMove = groupMove && groupStepPlacementPredecessor(records, predecessor, groupMove);
    const earlierGroupQueue = earlierGroupMove && sharesEditorOpening(earlierGroupMove.editorId, editorId)
      ? earlierGroupMove.groupFlowStepPlacement?.placement.queueId : undefined;
    const councilMove = editorAction?.kind === 'council-topic-placement' ? editorAction.move : undefined;
    if (councilMove && (baseline.resource.collection !== 'councils'
      || (baseline.metadata?.generation ?? null) !== councilMove.generation)) {
      throw Object.assign(new Error('The council shown when moving the section has changed'), { code: 'generation-mismatch' });
    }
    // The creation answer does not end the queue that created the council.
    const councilTopicQueue = baseline.resource.collection === 'councils' ? (predecessor && sharesEditorOpening(predecessor.editorId, editorId)
      && (predecessor.baseline.metadata?.generation === baseline.metadata?.generation
        || followsAcknowledgedCreation(predecessor, new Map(records.map(record => [record.id, record])), baseline, knowsRowTextRequest))
      && predecessor.councilTopicQueue) || newCouncilTopicQueueId() : undefined;
    const earlierCouncilMove = councilMove && councilTopicPlacementPredecessor(records, predecessor, councilMove);
    const councilPredecessor = earlierCouncilMove?.councilTopicQueue === councilTopicQueue ? earlierCouncilMove?.id : undefined;
    const planTextEvidence = baseline.resource.collection === 'sermons' ? captureSermonPlan(baseline, intent.draft, predecessor) : undefined;
    const shownScratchPlacement = editorAction?.kind === 'sermon-scratch-placement' && baseline.resource.collection === 'sermons'
      ? captureScratchPlacement(sermonPlanBasis(baseline, predecessor), intent.draft, baseline.metadata, editorAction.move) : undefined;
    if (editorAction?.kind === 'sermon-scratch-placement' && !shownScratchPlacement) {
      throw Object.assign(new Error('The shown scratch placement changed'), { code: 'decision-changed' });
    }
    const scratchChain = shownScratchPlacement && predecessor ? records.filter(request => request.editorId === editorId
      && request.editGeneration <= predecessor.editGeneration
      && request.baseline.metadata?.generation === baseline.metadata?.generation
      && !['cancelled', 'refused', 'conflict'].includes(request.state)).sort((a, b) => b.editGeneration - a.editGeneration) : [];
    const scratchPlacement = shownScratchPlacement && {
      ...shownScratchPlacement, notes: shownScratchPlacement.notes.map(note => {
        const prior = scratchChain.find(request => request.scratchPlacement?.notes.some(row => row.id === note.id && row.createdAt === note.createdAt));
        return prior ? { ...note, predecessorOperationId: prior.id } : note;
      }),
    };
    if (planTextEvidence && editorAction?.kind === 'sermon-plan-text') {
      const { transfer, undoWords } = editorAction;
      if (transfer) {
        if (planTextEvidence.observedPlanTextRemoval?.[transfer.subPointId] !== transfer.openingText) {
          throw Object.assign(new Error('The subpoint opening could not be verified'), { code: 'decision-changed' });
        }
        planTextEvidence.planSubpointTransfer = transfer;
      }
      if (undoWords) {
        const restore = captureStandingPlanTextRestore({
          before: sermonPlanBasis(baseline, predecessor), after: intent.draft,
        }, undoWords, baseline.metadata?.revision ?? 0);
        if (restore) planTextEvidence.observedPlanTextRestore = restore;
      }
    }
    const dateTarget = datedRowTarget(baseline.resource.collection);
    const reviewedMeeting = groupMeetingReviewForSave(intent.groupMeetingReview, baseline, intent.draft);
    const headerReview = editorAction?.kind === 'document-metadata' ? editorAction.sermonMetadataReview : undefined;
    const reviewedDate = dateTarget?.evidence === 'preachDateAction' ? headerReview?.date : undefined;
    const datedAction = dateTarget && captureDatedRowAction(baseline, predecessor, intent.draft,
      frozenOptions?.[dateTarget.evidence] ?? reviewedDate, records);
    const action = datedAction ? { ...datedAction, ...(reviewedDate && { observedRevision: reviewedDate.observedRevision }) } : reviewedMeeting?.date;
    const mark = captureBibleMarkStroke(baseline, predecessor, intent.draft, editorAction?.kind === 'bible-mark-stroke' ? editorAction.time : undefined, records);
    let titleCapture = editorAction?.kind === 'service-order-title' ? editorAction.title : undefined;
    if (frozenOptions?.serviceOrderInput && titleCapture) {
      const { seen } = titleCapture;
      const opening = seen.requestId ? records.find(record => record.id === seen.requestId) : undefined;
      const known = Boolean(opening && opening.owner === owner && resourceMatches(opening.baseline.resource, baseline.resource)
        && opening.baseline.metadata?.generation === seen.generation && opening.value?.title === seen.title
        && !['conflict', 'refused', 'cancelled'].includes(opening.state));
      try {
        titleCapture = validatedTitleCapture(baseline, predecessor ? predecessor.value : baseline.value, intent.draft, titleCapture, known);
      } catch {
        throw new ServiceOrderInputDecisionError('The saved service title opening could not be verified');
      }
    }
    const title = captureServiceOrderTitle(baseline, intent.draft, titleCapture);
    const stepActions = captureServiceOrderStep(baseline, predecessor, intent.draft, step, records);
    if (frozenOptions?.serviceOrderInput?.version && !frozenOptions.serviceOrderComparison && !title && !stepActions) {
      throw new ServiceOrderInputDecisionError('The saved service input opening could not be verified');
    }
    const queue = continuedQueue(baseline, predecessor, records);
    const councilAssemblyActions = captureCouncilAssembly(baseline, queue.predecessor, intent.draft, assembly, queue.records);
    const councilTopicKindActions = captureCouncilTopicKind(baseline, queue.predecessor, intent.draft, topicKind, queue.records);
    const hardQuestionGroupTitleActions = captureHardQuestionGroupTitle(baseline, predecessor, intent.draft, groupTitle, records);
    if (groupTitle && !hardQuestionGroupTitleActions) {
      throw Object.assign(new Error('The shown group changed'), { code: 'decision-changed' });
    }
    const shownFields = captureShownFields(baseline, intent.draft, editorAction, queue, owner);
    const noteContent = captureStudyNoteContent(baseline, intent.draft, queue.predecessor, frozenOptions?.noteContent, queue.records);
    const analysisOpening = predecessor ? predecessor.value : baseline.value;
    const analysisFrameActionTime = editorAction?.kind === 'analysis-frame' && baseline.resource.collection === 'studyNotes'
      && analysisOpening?.type === 'analysis' && intent.draft?.type === 'analysis' && !sameAnalysisFrame(analysisOpening, intent.draft)
      ? boundedCapturedActionTime(editorAction.time) : undefined;
    const studyNoteReferenceEvidence = baseline.resource.collection === 'studyNotes' && editorAction && 'referenceEvidence' in editorAction
      ? { ...editorAction.referenceEvidence, ancestors: ownAncestors(records, predecessor) } : undefined;
    const checkRetry = intent.preparationCheckRetry;
    if (checkRetry && !validPreparationCheckRetry(intent, checkRetry)) {
      throw Object.assign(new Error('The recovered preparation check changed'), { code: 'decision-changed' });
    }
    const preparationChecks = checkRetry ? { [checkRetry.field]: checkRetry.action } : editorAction?.kind === 'sermon-preparation-check'
      ? capturePreparationConfirmation(baseline, queue.predecessor, intent.draft, editorAction, queue.records) : undefined;
    const metadataTime = editorAction?.kind === 'account-preference' || editorAction?.kind === 'document-metadata'
      ? editorAction.time : frozenOptions?.documentMetadataTime;
    const churchRecovery = intent.sermonChurchRecovery;
    if (churchRecovery && (!validSermonChurchRecovery(intent, churchRecovery)
      || (!churchRecovery.observation && !equalValues(readField(baseline.value ?? {}, ['church']), readField(intent.draft ?? {}, ['church']))))) {
      throw Object.assign(new Error('The recovered church changed'), { code: 'decision-changed' });
    }
    const textRetry = intent.sermonTextRetry;
    if (textRetry && !sermonTextRetryMatches(intent, textRetry)) {
      throw Object.assign(new Error('The recovered sermon text changed'), { code: 'decision-changed' });
    }
    const capturedMetadata = captureDocumentMetadataFields(baseline, queue.predecessor, intent.draft, metadataTime, queue.records,
      editorAction?.kind === 'account-preference' ? editorAction.fields : undefined,
      headerReview, editorAction?.kind === 'document-metadata' ? editorAction.seriesFieldReview : undefined,
      editorAction?.kind === 'document-metadata' ? editorAction.hardQuestionFieldReview : undefined);
    const hardQuestionPlacement = captureHardQuestionPlacement(baseline, predecessor ? predecessor.value : baseline.value,
      intent.draft, metadataTime, predecessor?.hardQuestionPlacement && { id: predecessor.id, move: predecessor.hardQuestionPlacement },
      confirmQuestionPlacement || undefined, editorAction?.kind === 'document-metadata' ? editorAction.hardQuestionPlacementOpening : undefined);
    const basisAction = editorAction?.kind === 'document-metadata' ? editorAction : undefined;
    const basisReviews = basisAction?.hardQuestionBasisReviews;
    const hardQuestionBasisFieldActions = !basisReviews
      ? captureHardQuestionBasisFields(baseline, predecessor, intent.draft, metadataTime, records, basisAction?.hardQuestionBasisReview) : undefined;
    const hardQuestionBasisRowActions = basisReviews
      ? captureHardQuestionBasisRowActions(baseline, predecessor, intent.draft, metadataTime, records, basisReviews) : undefined;
    const themeOrder = captureHardQuestionThemeOrder(baseline, predecessor, intent.draft, basisAction?.hardQuestionThemeRow, metadataTime, records);
    const metadataFields = textRetry
      ? { ...capturedMetadata, ...capturedSermonTextRetry(textRetry,
        'sermonPreparationTextActions' in capturedMetadata ? capturedMetadata.sermonPreparationTextActions : undefined) }
      : capturedMetadata;
    const exegeticalPlanActions = captureExegeticalPointActions(intent, baseline, predecessor, records);
    const homileticTitleActions = captureHomileticTitles(baseline, predecessor, intent.draft, metadataTime, records);
    const homileticMoveActions = captureHomileticMoves(baseline, predecessor, intent.draft, frozenOptions?.homileticMoves, metadataTime, records);
    const outlineSubpointMoves = capturedSubpointMoves(editorAction, intent, predecessor, frozenOptions);
    const homileticPositionReviews = editorAction?.kind === 'document-metadata' && editorAction.homileticPositionReview && baseline.metadata
      ? { [editorAction.homileticPositionReview]: baseline.metadata.revision } : undefined;
    const autosaveFields = groupMove || councilMove ? {} : uncapturedAutosaveFields(intent, baseline, queue.predecessor, queue.records, editorId);
    const rowFields = groupMove || councilMove ? {}
      : captureRowFields(intent, baseline, predecessor, records, frozenOptions?.documentMetadataTime, frozenOptions?.thoughtPlacementIds, frozenOptions?.thoughtTextId,
        { knows: knowsRowTextRequest, receipts: frozenOptions?.rowTextReceipts });
    // The queue supplied the copy this Save was made on: it is pending in the same checkpoint, or it is the one the form opened on.
    const followsCreation = baseline.value === null && baseline.metadata === null && predecessor
      && (Object.hasOwn(shown, predecessor.id) || frozenOptions?.predecessorId === predecessor.id
        || sharesEditorOpening(editorId, predecessor.editorId)) ? predecessor : undefined;
    const creationRowOpening = followsCreation && hasQueuedCreationRowFields(baseline.resource.collection)
      ? captureQueuedCreationRowFields(baseline, intent.draft, followsCreation, records, { checkpoint: intent, saved: frozenOptions }) : undefined;
    const creationFieldOpening = followsCreation && captureCreationFields(baseline, followsCreation, intent, records,
      { time: metadataTime, action: editorAction, noteContent: frozenOptions?.noteContent });
    requireShownOpening(editorAction, { ...creationFieldOpening?.actions, ...shownFields });
    const thoughtTagActions = captureThoughtTagActions(baseline, predecessor, intent.draft, frozenOptions?.thoughtTagId, frozenOptions?.documentMetadataTime, records);
    const stagedMeetingFields = captureMeetingFieldActions(baseline, predecessor, intent.draft, frozenOptions?.groupMeetingFieldCaptures, records);
    const groupMeetingFieldActions = reviewedMeeting?.fields ? { ...reviewedMeeting.fields, ...stagedMeetingFields } : stagedMeetingFields;
    const preachDateFieldActions = capturePreachDateFields(baseline, queue.predecessor, intent.draft, frozenOptions?.preachDateFieldSave, queue.records);
    const preachStatusActions = capturePreachStatusActions(baseline, predecessor, intent.draft, frozenOptions?.preachStatusCapture, records);
    const basis = predecessor?.value ?? baseline.value;
    const firstMeeting = baseline.resource.collection === 'groups' ? captureFirstGroupMeetingChange(basis, intent.draft) : undefined;
    const templateMove = outlineMove && baseline.resource.collection === 'planTemplates';
    const value = groupMove ? projectGroupStepOnDocument(basis, groupMove)
      : councilMove ? projectCouncilTopicOnDocument(basis, councilMove)
        : templateMove ? projectResourceOutlinePoint('planTemplates', basis, outlineMove) : intent.draft;
    if (templateMove && !value) throw Object.assign(new Error('The template point position is unavailable'), { code: 'decision-changed' });
    const planCellOpenings = capturePlanCellOpenings(intent);
    const planText = editorAction?.kind === 'sermon-plan-text' && editorAction.time !== undefined && !editorAction.transfer && !editorAction.undoWords ? editorAction : undefined;
    const planCellActions = baseline.resource.collection === 'sermons' ? capturePlanCellActions(baseline, predecessor, intent.draft, {
      ...(planText && Object.fromEntries(Object.entries(planText.openings).map(([id, observedRevision]) => [id, { time: planText.time ?? null, observedRevision }]))),
      ...capturePlanCellStamps(intent) }, records) : undefined;
    return {
      id: this.options.operationId(), owner, editorId, editGeneration: intent.editGeneration,
      ...(creationRowOpening && { creationRowOpening }),
      ...(creationFieldOpening && { creationFieldOpening }),
      ...(councilTopicQueue && { councilTopicQueue }),
      ...(mark && { bibleMarkStroke: mark }),
      ...(title && { serviceOrderTitleAction: title }),
      ...(editorAction?.kind === 'service-order-placement' && { serviceOrderPlacement: editorAction.move }),
      ...(editorAction?.kind === 'service-order-step-placement' && { serviceOrderStepPlacement: editorAction.move }),
      ...(outlineMove && { outlinePointPlacement: { ...outlineMove, placement: { ...outlineMove.placement,
        ...(priorOutlineMove && { predecessorOperationId: priorOutlineMove }),
      } } }),
      ...(councilMove && { councilTopicPlacement: { ...councilMove, placement: { ...councilMove.placement,
        ...(councilPredecessor && { predecessorOperationId: councilPredecessor }),
      } } }),
      ...(groupMove && { groupFlowStepPlacement: { ...groupMove, placement: { ...groupMove.placement,
        queueId: earlierGroupQueue || newClientId(),
        ...(earlierGroupQueue && earlierGroupMove && { predecessorOperationId: earlierGroupMove.id }),
      } } }),
      ...stepActions,
      ...(councilAssemblyActions && { councilAssemblyActions }),
      ...(councilTopicKindActions && { councilTopicKindActions }),
      ...shownFields,
      ...(noteContent && { studyNoteContentAction: noteContent }),
      ...(analysisFrameActionTime && { analysisFrameActionTime }),
      ...metadataFields,
      ...(hardQuestionGroupTitleActions && { hardQuestionGroupTitleActions }),
      ...(hardQuestionBasisFieldActions && { hardQuestionBasisFieldActions }),
      ...(hardQuestionBasisRowActions && { hardQuestionBasisRowActions }),
      ...(hardQuestionPlacement && { hardQuestionPlacement }),
      ...themeOrder,
      ...(churchRecovery && { sermonChurchAction: churchRecovery.observation, sermonChurchFill: churchRecovery.fill }),
      ...(preparationChecks && { sermonPreparationCheckActions: preparationChecks }),
      ...(exegeticalPlanActions && { exegeticalPlanActions }),
      ...(homileticTitleActions && { homileticTitleActions }),
      ...(homileticMoveActions && { homileticMoveActions }),
      ...(outlineSubpointMoves?.length && { outlineSubpointMoves: clone([...outlineSubpointMoves]) }),
      ...(editorAction?.kind === 'thought-board-repair' && { thoughtBoardRepair: clone(editorAction.repair) }),
      ...(homileticPositionReviews && { homileticPositionReviews }),
      ...autosaveFields,
      ...rowFields,
      ...(thoughtTagActions && { thoughtTagActions }),
      ...(studyNoteReferenceEvidence && { studyNoteReferenceEvidence: clone(studyNoteReferenceEvidence) }),
      ...(studyNoteReferenceEvidence?.shownChange && { studyNoteReferenceChange: clone(studyNoteReferenceEvidence.shownChange) }),
      ...(sourceNoteLink && { sourceNoteLink }),
      ...(editorAction?.kind === 'sermon-note-text' && { sermonNoteText: editorAction.opening }),
      ...(frozenOptions?.scratchRemoval && { scratchRemoval: true as const }),
      ...((intent.guardedScratchText || frozenOptions?.scratchTextRecovery) && { scratchTextRecovery: true as const }),
      ...(!editorAction && protectedSermonRecoveryKind(editorId) === 'sermon-amended-sketch' && exactAmendedScratchAppend(baseline.value, value)
        && { amendedScratchAppend: true as const }),
      ...(planCellActions && { planCellActions }),
      ...(planCellOpenings || editorAction?.kind === 'sermon-plan-text' ? {
        sermonTextOpenings: { ...(editorAction?.kind === 'sermon-plan-text' && Object.fromEntries(
          Object.entries(editorAction.openings).map(([id, revision]) => [sermonTextKey('planText', id), revision]))), ...planCellOpenings },
      } : {}),
      ...(groupMeetingFieldActions && { groupMeetingFieldActions }),
      ...(firstMeeting && { groupFirstMeetingChange: firstMeeting }),
      ...(preachDateFieldActions && { preachDateFieldActions }),
      ...(preachStatusActions && { preachStatusActions }),
      ...(dateTarget && action && { [dateTarget.evidence]: action }),
      ...(frozenOptions?.retentionScope ? { retentionScope: frozenOptions.retentionScope } : {}),
      ...(frozenOptions?.seriesMembership && { seriesMembership: frozenOptions.seriesMembership }),
      ...(frozenOptions?.transfer ? { transferredFrom: clone(frozenOptions.transfer.proof) } : {}),
      ...(removalLineage && { removalLineage }),
      baseline, value: clone(value), predecessor: follows?.id ?? null, ...(lineOpening && { lineOpening }),
      ...placeInLine(follows, basis, value, saved, { shown, knows: inOwnLine }),
      ...(planTextEvidence ? { planTextEvidence } : {}),
      ...(editorAction?.kind === 'sermon-plan-text' && editorAction.undoWords !== undefined && baseline.resource.collection === 'sermons' && { outlineRestore: true as const }),
      ...(scratchPlacement && { scratchPlacement }),
      revision: 0, initialized: false, working: baseline, intended: clone(value),
      command: null, submitted: null, sequence: 0, state: 'queued', result: null, unfinalized: [],
    };
  }

  private async captureRequest(record: CommitRequest, checkpoint?: (saved: CommitRequest) => EditorRecord,
    deferRetention?: true, resumeVersion?: string, resumeMeetingVersion?: string, serviceOrderInput?: ServiceOrderInput, scratchVersion?: string): Promise<CommitRequest> {
    if (resumeMeetingVersion) {
      const resume = this.options.store.createWithMeetingResume;
      if (!resume || checkpoint || resumeVersion) throw new Error('Meeting recovery requires its exact stage capture');
      return resume(record, resumeMeetingVersion);
    }
    if (checkpoint && this.options.store.createWithCheckpoint) {
      return this.options.store.createWithCheckpoint(record, checkpoint,
        ...(deferRetention || resumeVersion || scratchVersion ? [{ deferRetention, resumeVersion, scratchVersion, resumedServiceInput: resumeVersion ? serviceOrderInput : undefined }] : []));
    }
    if (resumeVersion || scratchVersion) throw new Error('Automatic draft recovery requires exact checkpoint capture');
    // Custom document-only ports project afterward, without native atomicity.
    return this.options.store.create(record);
  }

  /** Internal capture for a relation touching several resources; transport remains in this queue. */
  async saveAtomic(captures: readonly AtomicCapture[]): Promise<CommitRequest[]> {
    const owner = this.owner, generation = this.generation;
    if (!owner) throw new Error(AUTHENTICATION_REQUIRED);
    if (!this.options.store.createBatch || !this.options.store.compareAndSetBatch) throw new Error('Atomic commit storage is required');
    const frozen = clone(captures);
    const absentCreation = frozen.length === 2 && frozen[0].captured.confirmed.value === null
      && frozen[0].captured.confirmed.metadata === null && frozen[0].captured.draft !== null && frozen[0].predecessorId === null;
    const creation = absentCreation && ['sermons', 'groups'].includes(frozen[0].captured.confirmed.resource.collection);
    const questionGroupCreation = absentCreation && frozen[0].captured.confirmed.resource.collection === 'hardQuestions'
      && frozen[1].captured.confirmed.resource.collection === 'hardQuestionThemes' && frozen[1].hardQuestionGroupIntent
      && !frozen[1].captured.confirmed.metadata?.deleted && frozen[1].captured.draft !== null
      && (frozen[1].captured.confirmed.value !== null || Boolean(frozen[1].predecessorId));
    const firstCollection = frozen[0]?.captured.confirmed.resource.collection;
    const questionReorder = firstCollection && hardQuestionRankCollection(firstCollection) && frozen.every(item =>
      item.captured.confirmed.resource.collection === firstCollection && item.hardQuestionRankOpening
      && !item.captured.confirmed.metadata?.deleted && item.captured.draft !== null
      && (item.captured.confirmed.value !== null || Boolean(item.predecessorId)));
    const councilCarry = frozen.length === 2 && frozen.every(item => item.captured.confirmed.resource.collection === 'councils')
      && frozen[0].captured.confirmed.value !== null && frozen.every(item => item.captured.draft !== null)
      && (frozen[1].captured.confirmed.value !== null || frozen[1].captured.confirmed.metadata === null);
    const analysisReshape = frozen.length >= 2 && frozen.length <= 3
      && frozen.every(item => item.captured.confirmed.resource.collection === 'studyNotes' && item.captured.draft !== null
        && !item.captured.confirmed.metadata?.deleted && (item.captured.confirmed.value !== null || item.captured.confirmed.metadata === null))
      && frozen[0].captured.confirmed.value !== null;
    if (frozen.length < (questionReorder ? 1 : 2) || frozen.length > MAX_RELATION_RESOURCES
      || new Set(frozen.map(item => JSON.stringify(item.captured.confirmed.resource))).size !== frozen.length
      || frozen.some((item, index) => item.captured.conflicts.length || (!(creation && index === 0)
        && !questionGroupCreation && !questionReorder && !councilCarry && !analysisReshape && item.captured.confirmed.resource.collection !== 'series'))) throw new Error('Invalid atomic relation capture');
    if (frozen.some(item => (item.captured.confirmed.value && item.captured.confirmed.value.userId !== owner)
      || (item.captured.draft && item.captured.draft.userId !== owner))) throw new Error('Atomic capture belongs to another owner');
    const records = await this.options.store.list(owner); this.assertCurrent(owner, generation);
    const repeated = (available: CommitRequest[]): CommitRequest[] | null => {
      const existing = frozen.map(item => available.find(record => record.editorId === item.editorId && record.editGeneration === item.captured.editGeneration));
      if (!existing.some(Boolean)) return null;
      if (!existing.every(Boolean) || !existing[0]!.atomic || existing.some(record => !equalValues(existing[0]!.atomic, record!.atomic))
        || !equalValues(existing[0]!.atomic.participants, existing.map(record => record!.id))
        || !equalValues(existing[0]!.atomic.hardQuestionRankWitnesses, frozen[0].hardQuestionRankWitnesses)
        || !equalValues(existing[0]!.atomic.hardQuestionRankScope, frozen[0].hardQuestionRankScope)
        || !equalValues(existing[0]!.atomic.hardQuestionRankScopeRequests, frozen[0].hardQuestionRankScopeRequests)
        || existing.some((record, index) => !equalValues(record!.baseline, frozen[index].captured.confirmed) || !equalValues(record!.value, frozen[index].captured.draft)
          || frozen[index].retentionScope !== record!.retentionScope
          || !equalValues(frozen[index].hardQuestionGroupIntent ?? null, record!.hardQuestionGroupIntent ?? null)
          || !equalValues(frozen[index].hardQuestionRankOpening ?? null, record!.hardQuestionRankOpening ?? null)
          || !equalValues(frozen[index].seriesMembership ?? null, record!.seriesMembership ?? null)
          || (frozen[index].predecessorId !== undefined && frozen[index].predecessorId !== record!.predecessor))) throw new Error('Saved atomic capture cannot change');
      return clone(existing as CommitRequest[]);
    };
    const existing = repeated(records); if (existing) return existing;
    const id = this.options.operationId();
    const atomic: AtomicCommitIdentity = { id, participants: frozen.map((_, index) => index === 0 ? id : `${id}-participant-${index}`),
      ...(creation ? { kind: 'create-member' as const } : councilCarry ? { kind: 'council-carry' as const }
        : analysisReshape ? { kind: 'analysis-reshape' as const } : questionGroupCreation ? { kind: HARD_QUESTION_GROUP_CREATE }
          : questionReorder ? { kind: HARD_QUESTION_REORDER, hardQuestionRankWitnesses: frozen[0].hardQuestionRankWitnesses,
            hardQuestionRankScope: frozen[0].hardQuestionRankScope,
            hardQuestionRankScopeRequests: frozen[0].hardQuestionRankScopeRequests } : {}) };
    const requests = frozen.map((item, index): CommitRequest => {
      const predecessors = records.filter(record => record.editorId === item.editorId && record.state !== 'cancelled');
      const predecessor = item.predecessorId === null ? undefined : item.predecessorId ? records.find(record => record.id === item.predecessorId)
        : predecessors.sort((a, b) => b.editGeneration - a.editGeneration)[0];
      if ((questionGroupCreation || questionReorder) && item.predecessorId && (!predecessor || predecessor.state === 'cancelled')) {
        throw Object.assign(new Error(INVALID_PREDECESSOR_REQUEST), { code: 'commit-reference-changed' });
      }
      if ((item.predecessorId && !predecessor) || (predecessor && (predecessor.owner !== owner || predecessor.state === 'cancelled'
        || !resourceMatches(predecessor.baseline.resource, item.captured.confirmed.resource)))) throw new Error(INVALID_PREDECESSOR_REQUEST);
      const baseline = item.captured.confirmed;
      return { id: atomic.participants[index], atomic, owner, editorId: item.editorId, editGeneration: item.captured.editGeneration,
        ...(item.retentionScope ? { retentionScope: item.retentionScope } : {}),
        ...(item.seriesMembership && { seriesMembership: item.seriesMembership }),
        ...(item.hardQuestionGroupIntent && { hardQuestionGroupIntent: item.hardQuestionGroupIntent }),
        ...(item.hardQuestionRankOpening && { hardQuestionRankOpening: item.hardQuestionRankOpening }),
        baseline, value: item.captured.draft, predecessor: predecessor?.id ?? null, revision: 0, initialized: false,
        working: baseline, intended: item.captured.draft, command: null, submitted: null, sequence: 0, state: 'queued', result: null, unfinalized: [] };
    });
    let saved: CommitRequest[];
    try { saved = await this.options.store.createBatch(requests); }
    catch (error) {
      // Two tabs can choose identities before either capture commits. The winning
      // immutable group is authoritative; only an exact capture may adopt it.
      const available = await this.options.store.list(owner); this.assertCurrent(owner, generation);
      const winner = repeated(available); if (!winner) throw error;
      saved = winner;
    }
    this.assertCurrent(owner, generation);
    saved.forEach(record => this.emit(record)); this.requested = true; return clone(saved);
  }

  private rememberOfflineChain(owner: string, generation: number, records: CommitRequest[], saved: CommitRequest): void {
    if (!this.current(owner, generation)) return;
    const hint = this.options.store.readWaitingNoteRoot && this.options.canDeliver?.() === false
      ? waitingNoteQueue(records, saved) : null;
    this.waitingNote = hint && hint.rows.length === records.length + 1 ? hint : null;
    this.offlineHistory = hint ? { hint, noteId: saved.baseline.resource.id } : null;
  }

  private borrowOfflineHistory(owner: string) {
    const { knownRequests, canDeliver } = this.options;
    if (!this.offlineHistory || !knownRequests || canDeliver?.() !== false) return null;
    const { hint, noteId } = this.offlineHistory;
    return waitingNoteCapture(owner, hint.editorId, noteId, hint.rows.map(row => row.id), knownRequests);
  }

  /** A hint is good for just the next pass. Keep ordinary reads on their original
   * path: even an extra promise there can reorder recovery against delivery. */
  private takeWaitingNote(owner: string, chains: DeliveryChains | null): Promise<CommitRequest | null> | null {
    const hint = this.waitingNote;
    this.waitingNote = null;
    if (chains || this.deliveryRequested || !hint) return null;
    return this.options.store.readWaitingNoteRoot?.(owner, hint) ?? null;
  }

  private partialBatch(step: CommitRequest[] | null, head: CommitRequest | null) {
    if (step) return { records: step, scope: 'delivery-step' as const };
    // A reconnect during the check needs the entire queue for delivery.
    if (head && !this.deliveryRequested) return { records: [head], scope: 'offline-head' as const };
    return null;
  }

  /** Local preparation is permitted offline; transport delivery follows engine lifecycle. */
  async drain(deliver: boolean): Promise<void> {
    this.requested = true;
    this.deliveryRequested ||= deliver;
    if (this.running) {
      const generation = this.runningGeneration;
      try { await this.running; } catch (error) { if (generation === this.generation) throw error; }
      if (this.requested || generation !== this.generation) return this.drain(deliver);
      return;
    }
    const owner = this.owner, generation = this.generation;
    if (!owner) { this.requested = false; return; }
    const run = async () => {
      let races = 0;
      const attempted = new Set<string>();
      const failures = new Map<string, AddressedFailure>();
      let chains: DeliveryChains | null = null;
      do {
        this.requested = false;
        const checking = this.takeWaitingNote(owner, chains);
        const step: CommitRequest[] | null = chains && await this.readChainStep(owner, chains);
        const checked = checking && await checking;
        this.assertCurrent(owner, generation);
        const partial = this.partialBatch(step, checked);
        const history = !partial && !this.deliveryRequested && this.borrowOfflineHistory(owner);
        const records: CommitRequest[] = partial?.records ?? await (history && this.options.store.listForNoteCapture
          ? this.options.store.listForNoteCapture(owner, history) : this.options.store.list(owner));
        const scope = partial?.scope ?? 'full';
        this.assertCurrent(owner, generation);
        const deliveryStep = scope === 'delivery-step';
        if (deliveryStep && chains) chains.next += 1;
        else chains = scope === 'full' && this.deliveryRequested && this.options.store.readChainStep ? ordinaryDeliveryChains(records) : null;
        records.forEach(request => this.receipts.observe(request));
        const batch = await this.advanceBatch(records, owner, generation, failures, races, attempted, scope);
        races = batch.races;
        // A delivery step never declares the full queue exhausted.
        this.requested = this.requested || batch.changed || deliveryStep;
      } while (this.requested && this.current(owner, generation));
      // Every request that failed, each about its own document (BUG-20261003-background-failure-without-address).
      if (failures.size) throw new AddressedFailures([...failures.values()]);
    };
    this.runningGeneration = generation;
    this.running = run();
    try { await this.running; } finally { this.running = null; if (!this.requested) this.deliveryRequested = false; }
  }

  /** A terminal failed chain has no unknown effects; retiring it is an explicit user choice. */
  cancel(editorId: string, additionalRequestIds: readonly string[] = []): Promise<void> {
    return this.cancelOwned(editorId, additionalRequestIds, false);
  }

  /** An editor choice owns both the cancellation and its exact durable checkpoint. */
  async cancelWithCheckpoint(editorId: string, additionalRequestIds: readonly string[],
    project: (saved: CommitRequest[]) => ChoiceCheckpoint,
    review?: { roots: readonly CommitRequest[]; retained?: ReadonlySet<string>; included?: ReadonlySet<string>;
      placementChoice?: ReadonlyMap<string, ResourceSnapshot>; groupTextReview?: true }
      | { assertScope: (requests: readonly CommitRequest[]) => void }): Promise<void> {
    if (!this.options.store.compareAndSetWithCheckpoint) throw new Error('Atomic choice checkpoint storage is required');
    const { owner, generation, records, chosen } = await this.planCancellation(editorId, additionalRequestIds, false);
    const reviewed = review && 'roots' in review ? review : undefined;
    if (review && 'assertScope' in review) review.assertScope(records);
    if (reviewed && (chosen.size !== reviewed.roots.length || reviewed.roots.some(root => !chosen.has(root.id)
      || !records.some(record => record.id === root.id && record.revision === root.revision
        && ['conflict', 'refused'].includes(record.state))))) {
      throw Object.assign(new Error('The shown saved copy changed'), { code: 'decision-changed' });
    }
    if (records.some(record => record.groupTextReview) && !reviewed?.groupTextReview) {
      throw Object.assign(new Error('Finish comparing the group fields'), { code: 'decision-changed' });
    }
    const selectedManual = records.filter(record => chosen.has(record.id) && readManualScopeIdentity(record.editorId));
    if (!reviewed && selectedManual.some(root => {
      const origin = readManualScopeIdentity(root.editorId)!.parentEditorId;
      return cancellationScope(records, '', [root.id]).some(dependent => {
        const writer = readManualScopeIdentity(dependent.editorId)?.parentEditorId ?? dependent.editorId;
        return dependent.editorId !== root.editorId
          && (!chosen.has(dependent.id) || areDifferentTabManualParents(origin, writer, root.baseline.resource));
      });
    })) {
      throw Object.assign(new Error('Resolve the failed Save from its form to preserve later work'), { code: 'pending-delivery-first' });
    }
    const choiceRequestIds = review || selectedManual.length ? [...chosen] : undefined;
    // A reviewed aggregate can explicitly include the unsent descendants whose words were shown.
    const decided = new Set(chosen);
    for (const id of reviewed?.included ?? []) {
      if (!records.some(record => record.id === id && record.state === 'queued' && !record.command)) {
        throw Object.assign(new Error('The shown dependent save changed'), { code: 'decision-changed' });
      }
      decided.add(id);
    }
    const placementByRequest = new Map<string, ResourceSnapshot>();
    for (const root of reviewed?.roots ?? []) {
      const stored = reviewed?.placementChoice?.get(root.id);
      if (stored) for (const request of cancellationScope(records, '', [root.id])) placementByRequest.set(request.id, stored);
    }
    const saved = await this.options.store.compareAndSetWithCheckpoint(records.map(previous => ({ previous,
      next: { ...this.cancelledRequest(previous, decided), ...(reviewed && !decided.has(previous.id) && (reviewed.retained?.has(previous.id) ?? true)
        ? { retainedAfterChoice: true as const } : {}),
      ...(placementByRequest.has(previous.id) && { placementChoiceStored: placementByRequest.get(previous.id) }) },
    })), requests => {
      this.assertCurrent(owner, generation);
      return project(requests);
    }, choiceRequestIds);
    this.assertCurrent(owner, generation);
    this.requested = true;
    const projected = placementByRequest.size ? orderCommitRequests(saved) : saved;
    projected.forEach(request => this.emit(request));
  }

  async stageGroupTextReview(root: CommitRequest, stage: GroupTextReviewStage,
    project: (saved: CommitRequest) => EditorRecord): Promise<void> {
    if (!this.options.store.compareAndSetWithCheckpoint) throw new Error('Atomic choice checkpoint storage is required');
    const { owner, generation, records } = await this.planCancellation('', [root.id], false);
    const current = records.find(request => request.id === root.id);
    const collection = root.baseline.resource.collection;
    if (!current || current.revision !== root.revision || root.state !== 'conflict' || (collection !== 'groups' && collection !== 'councils')) {
      throw Object.assign(new Error('The shown saved copy changed'), { code: 'decision-changed' });
    }
    // The store checks the decision against everything that waits behind this Save, so the Saves after it take part unchanged.
    const saved = await this.options.store.compareAndSetWithCheckpoint(
      [{ previous: root, next: { ...root, groupTextReview: stage } },
        ...records.filter(request => request.id !== root.id).map(request => ({ previous: request, next: request }))], requests => {
        this.assertCurrent(owner, generation);
        return project(requests.find(request => request.id === root.id)!);
      }, [root.id]);
    this.assertCurrent(owner, generation);
    saved.forEach(request => this.emit(request));
  }

  /** Only the action owner may retire a relation and its dependent local work. */
  cancelAction(requestIds: readonly string[], onlyThoseRequests = false, exact?: ExactMembershipChoice): Promise<void> {
    return this.cancelOwned('', requestIds, true, onlyThoseRequests, exact);
  }

  /** The deciding owner calls this only after its chosen projection is durable. */
  async finishCancellation(editorId: string, additionalRequestIds: readonly string[] = []): Promise<void> {
    const owner = this.owner, generation = this.generation;
    if (!owner) throw new Error(AUTHENTICATION_REQUIRED);
    let races = 0;
    for (;;) {
      const all = await this.options.store.list(owner);
      this.assertCurrent(owner, generation);
      const records = orderCommitRequests(cancellationScope(all, editorId, additionalRequestIds, true).filter(record => record.state === 'cancelled'));
      const processed = new Set<string>();
      try {
        for (const record of records) {
          const groupId = record.atomic?.id ?? record.id;
          if (processed.has(groupId) || !record.unfinalized.length) continue;
          processed.add(groupId);
          await this.advanceRequest(record, all, owner, generation);
        }
        return;
      } catch (error) {
        this.assertCurrent(owner, generation);
        // Another worker may already have retired the same immutable journal entry.
        if ((error as { code?: string }).code === COMMIT_CHANGED && ++races < 100) continue;
        throw error;
      }
    }
  }

  private async planCancellation(editorId: string, additionalRequestIds: readonly string[], wholeAction: boolean) {
    const owner = this.owner, generation = this.generation;
    if (!owner) throw new Error(AUTHENTICATION_REQUIRED);
    const all = await this.options.store.list(owner);
    const records = cancellationScope(all, editorId, additionalRequestIds);
    // Only what the deciding editor held was chosen about; dependents and participants are swept.
    const chosen = new Set(all.filter(record => record.editorId === editorId || additionalRequestIds.includes(record.id)).map(record => record.id));
    this.assertCurrent(owner, generation);
    if (!wholeAction && records.some(record => record.atomic)) throw Object.assign(
      new Error('Resolve the complete action before replacing one participant'), { code: 'atomic-action-resolution-required' });
    const journal = await this.options.runtime.list();
    this.assertCurrent(owner, generation);
    if (!canCancelSavedIntent(records, journal)) throw Object.assign(new Error('Resolve pending commands before replacing saved intent'), { code: 'pending-delivery-first' });
    return { owner, generation, records, chosen };
  }

  private cancelledRequest(record: CommitRequest, chosen: ReadonlySet<string>): CommitRequest {
    return { ...record, state: 'cancelled', unfinalized: pendingCommitRetirement(record),
      ...(chosen.has(record.id) ? { cancelledByChoice: true } : {}) };
  }

  private async cancelOwned(editorId: string, additionalRequestIds: readonly string[], wholeAction: boolean, onlyThoseRequests = false,
    exact?: ExactMembershipChoice): Promise<void> {
    const { owner, generation, records, chosen } = await this.planCancellation(editorId, additionalRequestIds, wholeAction);
    if (onlyThoseRequests && records.some(record => !additionalRequestIds.includes(record.id))) {
      throw Object.assign(new Error('A later Save depends on this assignment'), { code: 'membership-stage-changed' });
    }
    if (records.some(record => record.groupTextReview && record.state === 'conflict')) {
      throw Object.assign(new Error('Finish comparing the group fields'), { code: 'decision-changed' });
    }
    this.requested = true;
    if (wholeAction) return cancelActionCommits(orderCommitRequests(records), additionalRequestIds, this.atomicContext(owner, generation), exact);
    for (const record of records) {
      this.assertCurrent(owner, generation);
      const cancelled = await this.options.store.compareAndSet(record, this.cancelledRequest(record, chosen));
      this.assertCurrent(owner, generation);
      this.emit(cancelled);
    }
  }

  private async readChainStep(owner: string, { groups, knownIds, next }: DeliveryChains): Promise<CommitRequest[] | null> {
    const successors = groups.flatMap(group => group[next] ?? []);
    if (!successors.length) return null;
    try {
      if (successors.some(expected => hasExternalIntent(expected.baseline, expected.value))) return null;
    } catch {
      return null;
    }
    // Include a just-finished chain for its last journal retirement, even without a successor.
    const previous = groups.flatMap(group => group[next - 1] ?? []);
    const step = await this.options.store.readChainStep?.(owner, knownIds, [...previous, ...successors]);
    if (!step || step.slice(0, previous.length).some(prior => prior.state !== 'acknowledged'
      || prior.result?.kind !== 'acknowledged')) return null;
    for (const [index, expected] of successors.entries()) {
      const current = step[previous.length + index];
      if (current.revision !== expected.revision) return null;
      assertCommitCapture(current, expected);
    }
    return step;
  }

  private async advanceBatch(records: CommitRequest[], owner: string, generation: number,
    failures: Map<string, AddressedFailure>, races: number, attempted: Set<string>, scope: BatchScope) {
    let changed = false;
    const advancedOperations = new Set<string>();
    const awaiting = new Map<string, { request: CommitRequest; apply: (result: CommandResult) => Promise<boolean> }>();
    const trackAnswer: TrackCommitAnswer = (request, apply) => {
      if (request.command) awaiting.set(request.command.operationId, { request, apply });
    };
    const onFailure = (request: CommitRequest, error: unknown) => {
      if (!this.current(owner, generation)) throw error;
      if ((error as { code?: string }).code === COMMIT_CHANGED && ++races < 100) {
        changed = true;
        return;
      }
      for (const participant of atomicParticipants(request, records)) failures.set(participant.id, { error, about: participant.baseline.resource });
    };
    const ready = referenceReadiness(owner, records);
    for (const record of records) {
      this.assertCurrent(owner, generation);
      const groupId = record.atomic?.id;
      if (failures.has(record.id) || (groupId && advancedOperations.has(groupId))) continue;
      const deletion = retainedDeletionReply(record);
      if (terminal(record) && !record.unfinalized.length && !deletion) {
        // A retained answer is evidence for its dependents, not a new answer on every pass.
        // Explicit device refresh still replays it for a newly ready editor.
        this.emit(record, false);
        continue;
      }
      advancedOperations.add(groupId ?? record.id);
      try {
        changed = await this.advanceRequest(record, records, owner, generation, ready, trackAnswer, deletion) || changed;
      } catch (error) { onFailure(record, error); }
    }
    const journal = this.deliveryRequested ? await this.deliverBatch(owner, generation, attempted, ready, scope, awaiting, records) : [];
    for (const entry of journal) {
      if (!['acknowledged', 'conflict', 'refused'].includes(entry.state)) continue;
      const answer = awaiting.get(entry.command.operationId);
      if (answer && entry.result) {
        // The answer only updates its exact durable capture. Selecting successors still takes a fresh snapshot.
        try { changed = await answer.apply(entry.result) || changed; }
        catch (error) { onFailure(answer.request, error); }
      } else if (records.some(record => !failures.has(record.id) && !terminal(record)
        && record.command?.operationId === entry.command.operationId)) changed = true;
    }
    return { changed, races };
  }

  private async deliverBatch(owner: string, generation: number, attempted: Set<string>,
    ready: ReturnType<typeof referenceReadiness>, scope: BatchScope, submitted: ReadonlyMap<string, unknown>, records: readonly CommitRequest[]) {
    // A reconnect while advancing the head requests another pass. Never send against a partial view.
    if (scope === 'offline-head') return [];
    let snapshot: Awaited<ReturnType<DataEngineRuntime['list']>> | undefined;
    await this.options.runtime.drain(attempted, this.options.canDeliver ?? (() => true), command => {
      const references = commandReferenceResources(command);
      if (hasPendingOccasionTopicWrites(command, records)) return false;
      return (scope === 'full' || (submitted.has(command.operationId) && !references.length)) && ready(references, command.operationId);
    }, entries => { snapshot = entries; });
    this.assertCurrent(owner, generation);
    // Joining a drain already in progress requires our own fresh read.
    const journal = snapshot ?? await this.options.runtime.list();
    this.assertCurrent(owner, generation);
    return journal;
  }

  private atomicContext(owner: string, generation: number, trackAnswer?: TrackCommitAnswer) {
    return { ...this.options, assertCurrent: () => this.assertCurrent(owner, generation), emit: (request: CommitRequest) => this.emit(request), trackAnswer };
  }

  private advanceRequest(record: CommitRequest, records: CommitRequest[], owner: string, generation: number,
    ready = referenceReadiness(owner, records), trackAnswer?: TrackCommitAnswer, retainedDeletion: CommandResult | null = null): Promise<boolean> {
    if (retainedDeletion) return this.applyCommandAnswer(record, retainedDeletion, owner, generation);
    const prerequisites = record.serviceOrderPlacement?.afterRequests;
    if (prerequisites?.length) {
      const requiredMoves = records.filter(candidate => prerequisites.includes(candidate.id));
      if (requiredMoves.some(candidate => ['cancelled', 'refused', 'conflict'].includes(candidate.state))) {
        return this.persistTransition(record, { ...record, state: 'refused',
          result: { kind: 'refused', operationId: record.id, code: 'service-order-position-needs-review' } }, owner, generation).then(() => true);
      }
      if (requiredMoves.some(candidate => candidate.state !== 'acknowledged')) return Promise.resolve(false);
    }
    const participants = atomicParticipants(record, records);
    // An earlier refused Save can leave a later Save waiting forever. Resolve that
    // Delete outcome during initialization, before its normal delivery frontier.
    if (participants.some(participant => (participant.initialized || !participant.removalLineage)
      && !deleteOrderReady(participant, records))) return Promise.resolve(false);
    if (!participants[0].command && participants.every(participant => participant.initialized && !terminal(participant) && !participant.unfinalized.length)) {
      const references = participants.flatMap(participant => [
        ...documentReferenceResources(participant.working.resource, participant.working.value, participant.intended),
        ...requiredDomainTargets(participant.working, participant.intended),
      ]);
      // A saved source create owns existence until its answer. Do not prepare a permanent
      // refusal from today's absence, or invent a confirmed source from local planned words.
      if (!ready(references, record.atomic?.id ?? record.id)) return Promise.resolve(false);
    }
    return record.atomic ? advanceAtomicCommit(participants, records, this.atomicContext(owner, generation, trackAnswer))
      : this.advance(record, records, owner, generation, trackAnswer);
  }

  private async persistTransition(record: CommitRequest, next: CommitRequest, owner: string, generation: number): Promise<CommitRequest> {
    this.assertCurrent(owner, generation);
    const updated = await this.options.store.compareAndSet(record, next);
    this.assertCurrent(owner, generation);
    this.emit(updated);
    return updated;
  }

  private async advance(record: CommitRequest, records: CommitRequest[], owner: string, generation: number,
    trackAnswer?: TrackCommitAnswer): Promise<boolean> {
    const commit = async (next: CommitRequest, queueNow = false) => {
      const updated = await this.persistTransition(record, next, owner, generation);
      // Only the durable materialization winner can enqueue the command.
      if (queueNow && updated.command && this.current(owner, generation)) {
        await this.options.runtime.submit(updated.command);
        this.assertCurrent(owner, generation);
        trackAnswer?.(updated, result => this.applyCommandAnswer(updated, result, owner, generation));
      }
      return true;
    };
    if (record.unfinalized.length) {
      await retireCommitJournal([record], this.options.runtime, () => this.assertCurrent(owner, generation));
      return commit({ ...record, unfinalized: [] });
    }
    if (!record.initialized) {
      const initialized = initializeCommit(record, records);
      if (!initialized) return false;
      const prepared = this.prepareIndependentUpdate(initialized, owner);
      return commit(prepared ?? initialized, prepared !== null);
    }
    if (record.command) return this.advanceCommand(record, owner, generation, trackAnswer);
    if (!hasTimedAncestor(onCreatedDocument(record, record.working.metadata)) && equalValues(record.working.value, record.intended)) return commit({ ...record, state: 'acknowledged', result: { kind: 'acknowledged', operationId: record.id, snapshot: record.working } });
    const targets = await Promise.all(requiredDomainTargets(record.working, record.intended).map(this.options.readConfirmed));
    if (isFirstBookMarksDraft(record.working, record.intended)) {
      const target = await (this.options.readWriteTarget ?? this.options.readConfirmed)(record.working.resource);
      this.assertCurrent(owner, generation);
      if (!target) return false;
      targets.push(target);
    }
    this.assertCurrent(owner, generation);
    return commit(this.materialize(record, owner, targets));
  }

  /** A local, single-document update can initialize and prepare from the same durable evidence. */
  private prepareIndependentUpdate(record: CommitRequest, owner: string): CommitRequest | null {
    if (record.state !== 'queued' || record.command || record.deleteAfter?.length
      || !record.working.value || !record.intended || (!hasTimedAncestor(onCreatedDocument(record, record.working.metadata)) && equalValues(record.working.value, record.intended))) return null;
    try {
      if (hasExternalIntent(record.working, record.intended)) return null;
      const prepared = this.materialize(record, owner, []);
      return prepared.command?.kind === 'update' && !commandReferenceResources(prepared.command).length ? prepared : null;
    } catch {
      // Preserve the ordinary initialize-then-prepare path and its retryable failures.
      return null;
    }
  }

  private materialize(record: CommitRequest, owner: string, targets: ResourceSnapshot[]): CommitRequest {
    const prepared = this.buildCommand(record, owner, targets);
    if (!prepared.command) return prepared;
    const command = prepareCommandActionTimes(prepared.command);
    return command === prepared.command ? prepared : { ...prepared, command };
  }

  private buildCommand(record: CommitRequest, owner: string, targets: ResourceSnapshot[]): CommitRequest {
    const operationId = record.sequence === 0 ? record.id : `${record.id}-${record.sequence}`;
    let prepared: ReturnType<typeof prepareDomainCommand>;
    const evidence = record.working.resource.collection === 'sermons'
      ? record.planTextEvidence ?? capturePlanTextEvidence({ before: record.baseline.value, after: record.value })
      : undefined;
    const placement = record.sequence === 0 ? record.serviceOrderPlacement : undefined;
    if (placement && record.working.value) {
      // A one-shot move affects one logical position. Preserve other fields from the latest ACK.
      const source = { ...record.working, value: writeField(record.working.value, ['rank'], placement.before) };
      const intended = { ...record.working.value, rank: placement.rank };
      const { command, submittedValue } = prepareDomainCommand(owner, operationId, source, intended, [], undefined, ['rank']);
      if (command.kind !== 'update') throw new Error('A service-order placement requires an update');
      return { ...record, command: { ...command, dependsOn: placement.afterRequests ?? [], serviceOrderPlacement: placement.placement }, submitted: submittedValue, state: 'prepared' };
    }
    const stepMove = record.sequence === 0 ? record.serviceOrderStepPlacement : undefined;
    if (stepMove && record.working.value) {
      const before = stepMove.shownIds.map(id => ({ id }));
      const after = projectServiceOrderStep(before, stepMove.placement.stepId, stepMove.placement.destination);
      if (!after) throw new Error('Invalid captured service step placement');
      const command: DataCommand = {
        protocol: 1, kind: 'update', operationId, owner, resource: record.working.resource,
        generation: record.working.metadata?.generation ?? null, dependsOn: [],
        changes: [{ path: ['steps'], before: { exists: true, value: before }, after: { exists: true, value: after } }],
        serviceOrderStepPlacement: stepMove.placement,
      };
      const source = placementSteps(record.working.value.steps);
      const sentPosition = source && projectServiceOrderStep(source, stepMove.placement.stepId, stepMove.placement.destination);
      // A stale working copy must not prevent the captured command from reaching the server.
      const submitted = sentPosition ? { ...record.working.value, steps: sentPosition } : record.working.value;
      return { ...record, command, submitted, state: 'prepared' };
    }
    const groupMove = record.sequence === 0 ? record.groupFlowStepPlacement : undefined;
    if (groupMove && record.working.value && groupMove.placement.queueId) {
      const { predecessorOperationId, queueId } = groupMove.placement;
      const command: DataCommand = {
        protocol: 1, kind: 'update', operationId, owner, resource: record.working.resource,
        generation: record.working.metadata?.generation ?? null, dependsOn: predecessorOperationId ? [predecessorOperationId] : [],
        changes: [{ path: ['flow'], before: { exists: true, value: groupMove.before },
          after: { exists: true, value: groupMove.after } }],
        groupFlowStepPlacement: { ...groupMove.placement, queueId, observedRevision: seenThroughOwnRun(record,
          groupMove.placement.observedRevision, equalValues(groupStepWitness(record.working.value.flow), groupMove.before)) },
      };
      return { ...record, command, submitted: record.intended, state: 'prepared' };
    }
    const councilMove = record.sequence === 0 ? record.councilTopicPlacement : undefined;
    if (councilMove && record.working.value && record.councilTopicQueue) {
      const previous = councilMove.placement.predecessorOperationId;
      const command: DataCommand = {
        protocol: 1, kind: 'update', operationId, owner, resource: record.working.resource,
        generation: record.working.metadata?.generation ?? null, dependsOn: previous ? [previous] : [],
        changes: [{ path: ['topics'], before: { exists: true, value: councilMove.before },
          after: { exists: true, value: councilMove.after } }],
        councilTopicQueue: record.councilTopicQueue,
        councilTopicPlacement: { ...councilMove.placement, observedRevision: seenThroughOwnRun(record,
          councilMove.placement.observedRevision, equalValues(councilTopicWitness(record.working.value.topics), councilMove.before)) },
      };
      return { ...record, command, submitted: record.intended, state: 'prepared' };
    }
    const outlineMove = record.sequence === 0 ? record.outlinePointPlacement : undefined;
    const outlineField = outlinePlacementField(record.working.resource.collection);
    if (outlineMove && outlineField && record.working.value) {
      const previous = outlineMove.placement.predecessorOperationId;
      const command: DataCommand = {
        protocol: 1, kind: 'update', operationId, owner, resource: record.working.resource,
        generation: record.working.metadata?.generation ?? null, dependsOn: previous ? [previous] : [],
        changes: [{ path: [outlineField], before: { exists: true, value: outlineMove.before },
          after: { exists: true, value: outlineMove.after } }],
        outlinePointPlacement: { ...outlineMove.placement, observedRevision: seenThroughOwnRun(record,
          outlineMove.placement.observedRevision, hasOutlinePointOrder(record.working.value[outlineField], outlineMove.before)) },
      };
      const submitted = projectResourceOutlinePoint(record.working.resource.collection, record.working.value, outlineMove) ?? record.working.value;
      return { ...record, command, submitted, state: 'prepared' };
    }
    const markRebase = pendingBibleMarkRebase(record);
    const edited = onCreatedDocument(record, record.working.metadata);
    const commentPlace = record.sequence === 0 ? edited.commentPlaceAction : undefined;
    const commentKind = record.sequence === 0 && !commentPlace?.compound ? edited.commentKindAction : undefined;
    const fields = record.sequence === 0
      ? documentFieldTargets(record.working.resource.collection).filter(target => !commentPlace?.compound || target.action !== 'commentKindAction') : [];
    if (commentPlace && (record.working.metadata?.generation !== edited.baseline.metadata?.generation
      || !matchesCommentPlaceScope(record.working.value, commentPlace.before, commentPlace.paragraph)
      || !matchesCommentPlaceDestination(record.intended, commentPlace.after, commentPlace.paragraph, commentPlace.compound))) {
      return { ...record, state: 'refused', result: { kind: 'refused', operationId: record.id, code: 'decision-changed' } };
    }
    const meeting = pendingMeetingDateRebase(record);
    const questionPlacement = record.sequence === 0 && record.working.metadata?.generation === record.baseline.metadata?.generation
      ? record.hardQuestionPlacement : undefined;
    let source = record.working;
    if (questionPlacement && source.value) source = { ...source, value: projectHardQuestionPlace(source.value, questionPlacement.before) };
    if (record.sequence === 0 && record.commentTextOpening && source.value) {
      source = { ...source, value: writeField(source.value, ['content'], record.commentTextOpening) };
    }
    for (const target of fields) {
      const action = capturedDocumentField(edited, target);
      if (action) source = documentFieldCommandAncestor(source, action, target);
    }
    if (markRebase) source = restoreBibleMarkAncestor(source, markRebase);
    if (record.sequence === 0 && record.exegeticalQueueBasis) source = restoreExegeticalQueueBasis(source, record.exegeticalQueueBasis);
    source = restoreThemeOrderOpening(restoreHomileticOpenings(source, record), record);
    // Even when the previous ACK already shows the intended date, the server
    // still needs this action's exact ancestor and time to arbitrate later deliveries.
    if (meeting && source.value) {
      const rows = replaceExistingDate(source.value.meetingDates, meeting.rowId, meeting.before, MEETING_DATE_TARGET);
      if (rows !== undefined) source = { ...source, value: { ...source.value, meetingDates: rows } };
    }
    const documentTags = pendingDocumentTags(edited);
    source = restoreDocumentTagAncestor(source, documentTags);
    const rowFields = pendingRowFields(edited);
    for (const { action, target } of rowFields) {
      if (!source.value) break;
      // The stored copy can leave out what reads as the same value: an unset flag, a cell nobody has written in.
      if ((target === SERVICE_ORDER_FLAG_TARGET || target.container?.blank)
        && existingRowField(source.value[target.field], action.rowId, target) === action.before) continue;
      const rows = replaceExistingRowField(source.value[target.field], action.rowId, action.before, target);
      if (rows !== undefined) source = { ...source, value: { ...source.value, [target.field]: rows } };
    }
    const status = pendingPreachStatusActions(record);
    if (source.value && status.length) source = { ...source, value: replacePreachStatuses(source.value, status, 'before') };
    const retainedRoots = rowFields.filter(({ action }) => equalValues(action.before, action.after)).map(({ target }) => target.field);
    if (status.length) retainedRoots.push('preachDates');
    if (questionPlacement?.reviewed) retainedRoots.push('rank');
    for (const target of fields) {
      if (target.action === 'hardQuestionFieldActions' && record.hardQuestionFieldActions?.[target.field]?.confirmedItems?.length) {
        retainedRoots.push(target.field);
      }
    }
    const subpointMoves = record.sequence === 0 ? record.outlineSubpointMoves : undefined;
    if (subpointMoves?.length && outlineField) retainedRoots.push(outlineField);
    const noteOpening = record.sequence === 0 ? record.sermonNoteText : undefined;
    if (noteOpening) {
      const original = matchesSermonNoteOpening(source, noteOpening) && withSermonNoteText(source.value, noteOpening.target, noteOpening.text);
      if (!original) return { ...record, state: 'refused', result: { kind: 'refused', operationId: record.id, code: 'decision-changed' } };
      source = { ...source, value: original };
    }
    const sourceNoteLink = record.sequence === 0 ? record.sourceNoteLink : undefined;
    let intended = record.intended;
    for (const { action, target } of rowFields) if (target.items && intended) {
      // The server puts the items of both devices together, so it has to see what this edit itself took out and put in.
      const rows = replaceExistingRowField(intended[target.field], action.rowId, action.after, target);
      if (rows !== undefined) intended = { ...intended, [target.field]: rows };
    }
    if (questionPlacement && intended) intended = projectHardQuestionPlace(intended, questionPlacement.after);
    if (sourceNoteLink) {
      if (!source.value || !intended || !matchesSourceNoteOpening(source, sourceNoteLink)) {
        return { ...record, state: 'refused', result: { kind: 'refused', operationId: record.id, code: 'decision-changed' } };
      }
      ({ source, intended } = sourceNoteCommandCopies(source, intended, sourceNoteLink));
      retainedRoots.push(SOURCE_NOTE_FIELD);
    }
    const mode = record.sequence === 0 ? edited.sermonPlanModeAction : undefined;
    if (mode && equalValues(mode.before, mode.after)) retainedRoots.push('planMode');
    // A save of the words of a point that the saved copy now holds is still the person's action, not an empty one.
    if (record.sequence === 0 && record.exegeticalPlanActions?.length) retainedRoots.push('preparation');
    const scratchPlacement = record.sequence === 0 ? record.scratchPlacement : undefined;
    if (scratchPlacement) retainedRoots.push('scratch');
    const firstMeeting = initialMeetingChange(record);
    if (firstMeeting) retainedRoots.push('meetingDates');
    try {
      const participant = seriesCommandParticipant(record);
      prepared = participant.captured
        ? { command: prepareAtomicSeriesCommand(owner, operationId, [participant]), submittedValue: record.intended }
        : prepareDomainCommand(owner, operationId, source, intended, targets, evidence, retainedRoots);
    } catch (error) {
      // The policy names WHY this draft can never be a command (two sections carried in one
      // save, a destination that was deleted, a derived field). Left as a throw, the request
      // stayed `queued` and was retried for ever, and `cancel` — which needs something terminal —
      // refused the person both ways out. A coded refusal is terminal; nothing was sent.
      // A failure WITHOUT a code (a target that could not be read offline) stays retryable.
      const code = (error as { code?: unknown }).code;
      if (typeof code !== 'string') throw error;
      return { ...record, state: 'refused', result: { kind: 'refused', operationId: record.id, code } };
    }
    if (!resourceMatches(prepared.command.resource, record.baseline.resource)) throw new Error('Commit resource changed');
    const { command } = prepared;
    if (questionPlacement && command.kind === 'update' && matchesHardQuestionPlacement(command.changes, questionPlacement)) {
      command.hardQuestionPlacement = questionPlacement;
    }
    if (command.kind === 'update' && command.analysisFrameObservedRevision !== undefined) {
      if (record.analysisFramePredecessorRevision !== undefined) command.analysisFrameObservedRevision = record.analysisFramePredecessorRevision;
      // A rebase that changes either frame no longer carries the exact authored action.
      if (record.sequence === 0 && record.analysisFrameActionTime && (!record.predecessor || record.analysisFrameOpeningMatches)
        && sameAnalysisFrame(record.value, intended)) command.analysisFrameActionTime = record.analysisFrameActionTime;
    }
    if (command.kind === 'update' && command.resource.collection === 'sermons' && record.sequence === 0) {
      if (scratchPlacement) {
        // The server clears an inline field only if it still owns the exact reminder being converted.
        if (scratchPlacement.reminders) command.changes = command.changes.filter(change => change.path[0] !== 'outline');
        command.scratchPlacement = { ...scratchPlacement,
          observedRevision: seenThroughOwnRun(record, scratchPlacement.observedRevision, true) };
      }
      if (record.sermonTextPredecessorRevision !== undefined && command.sermonTextObservedRevision !== undefined) {
        command.sermonTextObservedRevision = record.sermonTextPredecessorRevision;
      }
      const note = record.sermonNoteText;
      const target = note?.target;
      const openings = selectSermonTextOpenings(command.changes,
        note && target ? { ...record.sermonTextOpenings,
          [target.kind === 'scratch' ? sermonTextKey('scratch', target.id, target.createdAt) : sermonTextKey('outline', target.id)]:
            note.observedRevision ?? null, ...record.sermonTextContinuation }
          : { ...record.sermonTextOpenings, ...record.sermonTextContinuation });
      if (openings) command.sermonTextOpenings = openings;
    }
    if (record.sequence === 0 && command.kind === 'update' && record.studyNoteReferenceChange) {
      const referenceChange = record.studyNoteReferenceChange;
      command.changes = command.changes.map(change => equalValues(change.path, referenceChange.path) ? clone(referenceChange) : change);
    }
    if (record.sequence === 0 && command.kind === 'update' && command.resource.collection === 'studyNotes'
      && command.generation === record.baseline.metadata?.generation
      && command.changes.some(change => change.path.length === 1 && change.path[0] === 'scriptureRefs')) {
      const evidence = record.studyNoteReferenceEvidence;
      if (evidence?.times) command.studyNoteReferenceTimes = clone(evidence.times);
      if (evidence?.observedRevisions) command.studyNoteReferenceObservedRevisions = clone(evidence.observedRevisions);
      // A request that names its own earlier requests, even none, can be told from a request of an older page.
      if (evidence?.observedRevisions && evidence.ancestors) command.studyNoteReferencePredecessors = [...evidence.ancestors];
    }
    if (firstMeeting && command.kind === 'update') {
      command.changes = command.changes.map(change => change.path[0] === 'meetingDates' ? clone(firstMeeting) : change);
    }
    if (command.kind === 'update' && record.sequence === 0 && record.rebasedGroupCopySources) {
      const live = command.groupFlowCopySources ?? [];
      const liveIds = new Set(live.map(source => source.id));
      const fallback = matchingGroupFlowCopySources(command.changes, record.rebasedGroupCopySources)
        .filter(source => !liveIds.has(source.id));
      if (fallback.length) command.groupFlowCopySources = [...live, ...fallback];
    }
    if (command.kind === 'update' && record.sequence === 0 && record.rebasedGroupRetirements) {
      const sources = matchingGroupFlowRetirements(command.changes, record.rebasedGroupRetirements);
      const capturedIds = new Set(sources.map(source => source.id));
      const other = command.groupFlowRetirements?.filter(source => !capturedIds.has(String(source.id))) ?? [];
      if (sources.length) command.groupFlowRetirements = [...sources, ...other];
    }
    const dateTarget = datedRowTarget(command.resource.collection);
    const action = dateTarget && record[dateTarget.evidence];
    if (dateTarget && action && command.kind === 'update' && record.sequence === 0
      && command.generation === record.baseline.metadata?.generation) {
      const changes = record.deferPreachDateRebase ? capturedDateBaseline(command.changes, action, dateTarget) : command.changes;
      if (matchesDatedRowChange(changes, action, dateTarget)) {
        command.changes = changes;
        command[dateTarget.evidence] = action;
      }
    }
    if (subpointMoves?.length && outlineField && command.kind === 'update'
      && (command.generation === record.baseline.metadata?.generation
        || (record.baseline.metadata === null && record.outlineSubpointSeen !== undefined
          && command.generation === record.working.metadata?.generation && record.outlineSubpointSeen === record.working.metadata?.revision))
      && command.changes.some(change => change.path[0] === outlineField)) {
      const preceding = record.outlineSubpointPredecessor, seen = record.outlineSubpointSeen;
      command.outlineSubpointMoves = subpointMoves.map(move => ({ ...clone(move),
        // The saved copy the hand worked on got its number after the gesture (`atomicCommits`): the command names it.
        ...(seen !== undefined && move.observedRevision < seen && { observedRevision: seen }),
        ...(preceding?.childIds.includes(move.subPointId) && { predecessorOperationId: preceding.operationId }) }));
      command.dependsOn = [...new Set([...command.dependsOn, ...command.outlineSubpointMoves.flatMap(move =>
        move.predecessorOperationId ? [move.predecessorOperationId] : [])])];
    }
    if (command.kind === 'update' && record.sequence === 0 && command.generation === record.baseline.metadata?.generation) {
      const meetingActions = matchingMeetingFieldActions(command.changes, record.groupMeetingFieldActions);
      if (meetingActions) command.groupMeetingFieldActions = meetingActions;
      if (record.sermonChurchFill && command.changes.some(change => change.path[0] === 'preachDates')) command.sermonChurchFill = record.sermonChurchFill;
      const preachActions = matchingRowDetailActions(command.changes, record.preachDateFieldActions, PREACH_DATE_FIELD_POLICY);
      if (preachActions) command.preachDateFieldActions = compactPreachDateFields(preachActions);
      const flags = record.serviceOrderFlagActions;
      if (flags && matchesServiceOrderStep(command.changes, SERVICE_ORDER_FLAG_TARGET, flags.flagged)) command.serviceOrderFlagActions = flags;
      const stepTitles = record.serviceOrderStepTitleActions;
      if (stepTitles && matchesServiceOrderStep(command.changes, SERVICE_ORDER_STEP_TITLE_TARGET, stepTitles.title)) command.serviceOrderStepTitleActions = stepTitles;
      const stepBody = record.serviceOrderStepBodyActions?.body;
      if (stepBody && matchesServiceOrderStep(command.changes, SERVICE_ORDER_STEP_BODY_TARGET, stepBody)) {
        command.serviceOrderStepBodyActions = compactRowTextStamps([stepBody]);
      }
      const stepScripture = record.serviceOrderStepScriptureActions;
      const reviewed = stepScripture?.reviewed?.filter(action => matchesServiceOrderStep(command.changes, SERVICE_ORDER_STEP_SCRIPTURE_LIST, action));
      if (reviewed?.length) command.serviceOrderStepScriptureActions = { reviewed };
      else if (stepScripture && matchesServiceOrderStep(command.changes, SERVICE_ORDER_STEP_SCRIPTURE_LIST, stepScripture.scriptureRefs)) {
        command.serviceOrderStepScriptureActions = stepScripture;
      }
      const planCells = matchingPlanCellActions(command.changes, record.planCellActions);
      if (planCells) command.planCellActions = compactRowTextStamps(planCells);
      const questionGroup = matchingRowDetailActions(command.changes, record.hardQuestionGroupTitleActions, HARD_QUESTION_GROUP_TITLE_POLICY);
      if (questionGroup?.title) command.hardQuestionGroupTitleActions = record.hardQuestionGroupTitleActions;
      const basisFields = matchingRowDetailActions(command.changes, record.hardQuestionBasisFieldActions, HARD_QUESTION_BASIS_POLICY);
      if (basisFields) command.hardQuestionBasisFieldActions = basisFields;
      const basisRows = matchingHardQuestionBasisRowActions(command.changes, record);
      if (basisRows) command.hardQuestionBasisRowActions = basisRows;
      Object.assign(command, matchingHardQuestionThemeOrder(command.changes, record));
      const exegeticalActions = matchingExegeticalPointActions(command.changes, record.exegeticalPlanActions);
      if (exegeticalActions) command.exegeticalPlanActions = exegeticalActions;
      const homileticTitles = matchingHomileticTitles(command.changes, record.homileticTitleActions);
      if (homileticTitles) command.homileticTitleActions = homileticTitles;
      const homileticMoves = matchingHomileticMoves(command.changes, record.homileticMoveActions);
      if (homileticMoves) command.homileticMoveActions = homileticMoves;
      const homileticReviews = matchingHomileticPositionReviews(command.changes, record);
      if (homileticReviews) command.homileticPositionReviews = homileticReviews;
      if (record.thoughtBoardRepair && command.resource.collection === 'sermons'
        && command.changes.some(change => THOUGHT_BOARD_FIELDS.some(field => field === change.path[0]))) {
        command.thoughtBoardRepair = clone(record.thoughtBoardRepair);
      }
      const tags = thoughtTagCommandActions(command.changes, record.thoughtTagActions);
      if (tags.length) command.thoughtTagActions = tags;
      const statusActions = matchingPreachStatusActions(command.changes, status);
      if (statusActions.length) command.preachStatusActions = statusActions;
    }
    if (command.kind === 'update' && record.sequence === 0 && command.generation === edited.baseline.metadata?.generation) {
      const assembly = matchingCouncilAssembly(command.changes, edited.councilAssemblyActions);
      if (assembly) command.councilAssemblyActions = assembly;
      const topicKind = matchingCouncilTopicKind(command.changes, edited.councilTopicKindActions);
      if (topicKind) command.councilTopicKindActions = topicKind;
      const membership = documentTagChange(command.changes);
      const matched = membership && documentTagCommandActions(membership, documentTags);
      if (matched?.length) command.tagMembershipActions = matched;
    }
    const rowOpening = command.generation === record.baseline.metadata?.generation ? record : record.creationRowOpening;
    if (command.kind === 'update' && record.sequence === 0 && rowOpening) {
      const { councilOutcomeActions, councilTopicSummaryActions, councilTopicTextActions, groupBlockContentActions, groupStepNotesActions, thoughtTextActions,
        preachDateNotesActions, preachDateAudienceActions, preachDateCityActions, preachDateChurchActions, ...rowFields } = matchingRowFields(command.changes, rowOpening, command.resource.collection);
      Object.assign(command, rowFields);
      const retriedNote = preachDateNotesActions?.[0];
      if (retriedNote && !command.preachDateFieldActions?.notes) {
        command.preachDateFieldActions = { ...command.preachDateFieldActions, notes: compactRowTextStamps([retriedNote])[0] };
      }
      for (const [field, retry] of [['audience', preachDateAudienceActions?.[0]], ['churchCity', preachDateCityActions?.[0]], ['church', preachDateChurchActions?.[0]]] as const) {
        if (!retry || command.preachDateFieldActions?.[field]) continue;
        const target = PREACH_DATE_FIELD_POLICY.target(field);
        const { before, after, scope: _scope, ...observation } = retry;
        if (target.accepts(before) && target.accepts(after)) {
          command.preachDateFieldActions = { ...command.preachDateFieldActions, [field]: { ...observation, before, after } };
        }
      }
      // The two row arrays on the command already carry these exact values.
      for (const [key, actions] of Object.entries({ councilOutcomeActions, councilTopicSummaryActions, councilTopicTextActions, groupBlockContentActions, groupStepNotesActions, thoughtTextActions })) {
        if (actions) Object.assign(command, { [key]: compactRowTextStamps(actions) });
      }
    }
    if (command.kind === 'update' && command.resource.collection === 'sermons') {
      if (record.outlineRestore && command.changes.some(change => change.path[0] === 'outline')) command.outlineRestore = true;
      // A move of a thought made after this device's own earlier command, before the server answered it, could only name the
      // revision before that command. It names the answer's when every revision since is this device's own writing
      // (`ownRun`) and the thought still stands in the answer where the gesture found it.
      const answered = new Map((Array.isArray(record.working.value?.thoughts) ? record.working.value!.thoughts as DocumentData[] : []).filter(object).map(row => [row.id, row]));
      if (record.ownRun && Array.isArray(command.thoughtPlacementActions)) {
        command.thoughtPlacementActions = command.thoughtPlacementActions.map(action => {
          const row = object(action) ? answered.get(action.rowId) : undefined;
          const shown = row ? readThoughtLocation(row) : undefined;
          const observedRevision = seenThroughOwnRun(record, action.observedRevision, Boolean(shown && equalValues(shown, action.before)));
          return observedRevision === action.observedRevision ? action : { ...action, observedRevision };
        });
      }
    }
    if (sourceNoteLink) {
      if (command.kind !== 'update' || !validSourceNoteLinkAction(sourceNoteLink.action, sourceNoteLinkChange(command.changes), isValidIdentifier)) {
        return { ...record, state: 'refused', result: { kind: 'refused', operationId: record.id, code: 'decision-changed' } };
      }
      command.sourceNoteLinkAction = sourceNoteLink.action;
    }
    if (record.councilTopicQueue && command.resource.collection === 'councils' && (command.kind === 'create'
      || (command.kind === 'update' && command.changes.some(change => change.path.length === 1 && change.path[0] === 'topics')))) {
      command.councilTopicQueue = record.councilTopicQueue;
    }
    const stamped = fields.reduce((current, target) => withDocumentFieldAction(current, target, capturedDocumentField(edited, target)), command);
    if (commentKind && (stamped.kind !== 'update' || !stamped.commentKindAction)) {
      return { ...record, state: 'refused', result: { kind: 'refused', operationId: record.id, code: 'decision-changed' } };
    }
    if (commentPlace && (stamped.kind !== 'update' || !stamped.commentPlaceAction)) {
      return { ...record, state: 'refused', result: { kind: 'refused', operationId: record.id, code: 'decision-changed' } };
    }
    const timed = record.sequence === 0 ? withBibleMarkStroke(stamped, record.bibleMarkStroke) : command;
    return { ...record, command: nameAddedRows(timed, record.addedRows), submitted: prepared.submittedValue, state: 'prepared' };
  }

  private async advanceCommand(record: CommitRequest, owner: string, generation: number, trackAnswer?: TrackCommitAnswer): Promise<boolean> {
    const journal = await this.options.runtime.list();
    this.assertCurrent(owner, generation);
    const entry = journal.find(item => item.command.operationId === record.command!.operationId);
    if (!entry || !entry.result || !['acknowledged', 'conflict', 'refused'].includes(entry.state)) {
      // The persisted command won CAS before any tab may submit it.
      await this.options.runtime.submit(record.command!);
      this.assertCurrent(owner, generation);
      trackAnswer?.(record, result => this.applyCommandAnswer(record, result, owner, generation));
      return false;
    }
    return this.applyCommandAnswer(record, entry.result, owner, generation);
  }

  private async applyCommandAnswer(record: CommitRequest, result: CommandResult, owner: string, generation: number): Promise<boolean> {
    const commit = async (next: CommitRequest) => { await this.persistTransition(record, next, owner, generation); return true; };
    if (record.command) result = confirmedExistingDeletion(record.command, result) ?? result;
    if (result.kind !== 'acknowledged') return commit({ ...record, state: result.kind === 'refused' ? 'refused' : 'conflict', result: { ...result, operationId: record.id } });
    const rebased = mergeDocumentAfterAcknowledgement(record.submitted, record.intended, result.snapshot);
    if (rebased.conflicts.length) return commit({ ...record, state: 'conflict', result: { kind: 'conflict', operationId: record.id, snapshot: result.snapshot, conflicts: rebased.conflicts } });
    const intended = rebased.value.exists ? rebased.value.value as DocumentData : null;
    const complete = equalValues(intended, result.snapshot.value);
    const command = record.command!;
    const sermonText = committedSermonText(command, result, record.working);
    const deliveredSermonChanges = command.resource.collection === 'sermons' ? [
      ...(record.deliveredSermonChanges ?? []), ...(command.kind === 'update' ? command.changes : []),
    ] : undefined;
    // The durable request owns projection; an editor is not needed to retire ACKs.
    return commit({ ...record, working: clone(result.snapshot), intended, committedSermonText: sermonText, deliveredSermonChanges,
      command: null, submitted: null, sequence: record.sequence + 1,
      state: complete ? 'acknowledged' : 'queued', result: complete ? { ...result, operationId: record.id } : null,
      unfinalized: [...record.unfinalized, record.command!.operationId] });
  }

  private emit(request: CommitRequest, allowRepeat = true): void {
    const previous = this.emittedRevisions.get(request.id);
    if (previous !== undefined && (previous > request.revision || (!allowRepeat && previous === request.revision))) return;
    this.emittedRevisions.set(request.id, request.revision);
    this.receipts.observe(request);
    for (const listener of this.listeners) { try { listener({ request: clone(request) }); } catch { /* Rendering cannot change delivery. */ } }
  }
  private current(owner: string, generation: number): boolean { return owner === this.owner && generation === this.generation; }
  private assertCurrent(owner: string, generation: number): void { if (!this.current(owner, generation)) throw new Error('Account changed'); }
}

/** Test/custom in-memory port; production supplies IndexedDB. */
export function createMemoryCommitStore(): CommitStore {
  const records = new Map<string, CommitRequest>();
  const captures = new Set<string>();
  const captureKey = (owner: string, scope: string, id: string) => JSON.stringify([owner, scope, id]);
  return {
    list: async owner => clone([...records.values()].filter(record => record.owner === owner)),
    listCaptures: async (owner, prefix) => clone([...records.values()].filter(record => record.owner === owner
      && record.retentionScope?.startsWith(prefix) && captures.has(captureKey(owner, record.retentionScope, record.id)))),
    releaseCapture: async (owner, scope, id) => { captures.delete(captureKey(owner, scope, id)); },
    create: async request => {
      const existing = [...records.values()].find(record => record.owner === request.owner && record.editorId === request.editorId && record.editGeneration === request.editGeneration);
      if (existing) { assertCommitCapture(existing, replayDeleteOrder(request, existing)); return clone(existing); }
      const saved = captureDeleteOrder(request, [...records.values()]);
      records.set(saved.id, clone(saved));
      if (saved.retentionScope) captures.add(captureKey(saved.owner, saved.retentionScope, saved.id));
      return clone(saved);
    },
    compareAndSet: async (previous, next) => {
      const current = records.get(previous.id);
      if (!current || current.revision !== previous.revision) throw Object.assign(new Error('Commit changed'), { code: COMMIT_CHANGED });
      assertCommitCapture(current, next);
      const updated = { ...clone(next), revision: previous.revision + 1 };
      records.set(previous.id, updated); return clone(updated);
    },
  };
}
