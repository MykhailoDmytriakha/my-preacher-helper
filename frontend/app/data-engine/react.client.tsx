'use client';

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';

import { SyncOutletProvider } from '@/components/common/syncOutlet';
import { useAuth } from '@/providers/AuthProvider';
import { failureWords, logFailureOnce, readOnlyError, refusalWords, sayFailure, type FailureWords } from '@/utils/actionFailureMessage';
import { newClientId } from '@/utils/clientId';
import { LIST_STORAGE, OPENING_STORAGE, getDeviceStorageHealth, isStorageSilent, subscribeDeviceStorage, untilStorageSilent } from '@/utils/deviceStorage';
import { connectDraftCaptureRecovery } from '@/utils/draftCaptureRecovery.client';
import { matchesSermonNoteOpening, readSermonNoteText, sermonNoteChanged, withSermonNoteText, type OutlineTitleOpening, type SermonNoteOpening, type SermonNoteTarget } from '@/utils/sermonNoteText';
import { useTranslation } from '@locales/useTranslation';

import { accountPreferenceValues as preferenceValues, readAccountPreferenceComparison as accountPreferenceComparison, needsAccountPreferenceReview as needsPreferenceReview, readAccountPreferenceReview as readPreferenceReview, readingPreferenceFields as readingFields, writeAccountPreference as writePreference, type AccountPreferenceResolution } from './accountPreference';
import { boundedActionTime } from './actionClock';
import { actionClock } from './actionClock.client';
import { analysisCreationScope as initialAnalysisScope } from './analysisCreation';
import { keepReviewedAuthoredLists } from './authoredListChoice';
import { createBrowserDataEngine, type BrowserDataEngine } from './browser.client';
import { churchFieldWords as churchWords, isChurchValue as churchValue } from './churchFieldValue';
import { isCollectionOnEngine, isDataEngineEnabled } from './clientPolicy';
import { isLiveCollectionDocument as liveCollectionDocument, knownCollectionRemovals as collectionRemovals, type CollectionPresentationRow } from './collectionPresentation';
import { COLLECTION_CACHE_UNAVAILABLE, type CollectionState } from './collections';
import { COMMENT_EDITOR_SLOT as existingCommentEditorSlot, newCommentEditorSlot as creationCommentSlot } from './commentEditorScope';
import { commentKindChoiceOpening, readCommentKindComparison as commentKindComparison } from './commentKindChoice';
import { firstCommentReference as readCommentReference, leadingReferenceValue as readLeadingReference, matchesCommentPlaceScope as matchesPlaceScope, replaceCommentReference as replacePlaceReference } from './commentPlaceAction';
import { commentPlaceChoiceOpening, readCommentPlaceComparison as commentPlaceComparison, readCommentTextComparison as commentTextComparison, readReturnedCommentText } from './commentPlaceChoice';
import { createComparisonCopyStore as comparisonCopyStore } from './comparisonCopies.client';
import { isInactiveEditorError as inactiveEditor } from './controller';
import { readCouncilSummaryChoice as councilSummaryChoice, readPrivateCouncilComparison as privateCouncilComparison } from './councilPrivateFields';
import { captureCouncilTopicPlacement as captureCouncilPlacement, projectCapturedCouncilTopic as projectCouncilPlacement } from './councilTopicPlacement';
import { councilTopicTextConflict, councilTopicTextId as topicTextId, replaceCouncilTopicText as replaceTopicText } from './councilTopicTextAction';
import { readCouncilTopicTextComparison as councilTopicTextComparison } from './councilTopicTextReview';
import { councilTopicTitleRow } from './councilTopicTitleAction';
import { councilTopicConflictCode, councilTopicRefusalCode } from './councilTopicTransition';
import { plainPreachDateSave as calendarSave, PREACH_DATE_SELECTION as calendarEditSelection } from './datedRowAction';
import { isDirectLegacyDocumentIntent, savedDocumentAnswer, type DocumentAnswer } from './documentDelivery';
import { isSermonPlanMode as validSermonPlanMode } from './documentFieldAction';
import { makeDocumentTagIntents, observeDocumentTagBasis, validDocumentTagIntents } from './documentTagCapture';
import { readDocumentTagComparison as documentTagComparison } from './documentTagChoice';
import { seriesTextChoiceFields as seriesChoice, readDocumentTextChoice } from './documentTextChoice';
import { keptCopyTitleKey as copyTitleKey, keptRowCopy as rowCopy, type KeptRowCopy } from './editedRowGone';
import { editedVersion } from './editedVersion';
import { ACTION_SLOT, editorSlot, HARD_QUESTION_THEME_REVIEW_SLOT, isDocumentEditorSlot, isManualChoiceRecoveryIdentity, readManualScopeIdentity, recoveryEditorIdentity, readRetirableActionEditor, tracksActionOpening, type ExistingActionOpening } from './editorIdentity';
import { needsConnection } from './engine';
import { exegeticalPlan, restoreExegeticalPoint as restorePointVersion } from './exegeticalPointAction';
import { equalValues as engineValuesEqual } from './fieldValues';
import { firstGroupMeetingReview } from './groupFirstMeeting';
import { GROUP_MEETING_SLOT as groupMeetingAutosaveSlot, groupMeetingRows as meetingRows, normalizeGroupMeetingDraft as normalizeMeetingDraft } from './groupMeetingAutosave';
import { captureGroupStepPlacement as captureGroupPlacement, projectCapturedGroupStep as projectGroupPlacement } from './groupStepPlacement';
import { readGroupTextReview } from './groupTextReview';
import { hardQuestionBasisConflict, hasHardQuestionBasisReview } from './hardQuestionBasisFields';
import { HARD_QUESTION_GROUP_TITLE_CAPABILITY } from './hardQuestionEvidence';
import { hardQuestionField, hasHardQuestionListReview } from './hardQuestionFieldAction';
import { hardQuestionGroupTitleOpenings, hardQuestionGroupTitleRow, type HardQuestionGroupTitleOpening } from './hardQuestionGroupTitleAction';
import { readHardQuestionPlacementConflict } from './hardQuestionPlacement';
import { readHardQuestionPlacementReview as placementReview } from './hardQuestionPlacementChoice';
import { hardQuestionRankOpening } from './hardQuestionRankOrder';
import { readHardQuestionThemeOrderReview as readThemeOrderReview, type HardQuestionThemeOrderChoices } from './hardQuestionThemeOrderReview';
import { LegacyQueryCopies, LegacyQueryMigrationGate } from './LegacyQueryRecovery';
import { ARCHIVED_COLLECTIONS, isEngineOwnedLegacyMutation, isEngineOwnedLegacyQuery, legacyCacheMayBeOverwritten } from './legacyQueryRecovery.client';
import { discoverLegacyRecovery as discoverLegacyOriginals, exportLegacyRecovery as exportLegacyOriginal, type LegacyRecoverySource } from './legacyRecovery.client';
import { manualOpeningObservation } from './manualScope';
import { seriesMembershipRefusalReason, type MembershipDelivery } from './membershipDelivery';
import { memberKey as seriesMemberKey, membershipItems as seriesMembershipItems } from './membershipIntent';
import { membershipStageErasable as erasableMembershipStage } from './membershipScopes.client';
import { occasionPlaceDeletionOpening, OCCASION_TOPIC_PLACES_CHANGED } from './occasionTopicDeletion';
import { answersShownWords as shownWordsAnswered, councilRefusalHeldOpen as refusalHeldOpen, recoveryHeldOpen as heldOpen, type OpenDocumentAnswer } from './openDocumentAnswers';
import { hasOutlineParentChoice, readOutlineParentComparison as outlineParentComparison, type OutlineTitleDecision } from './outlineParentChoice';
import { captureOutlinePointPlacement as captureOutlinePlacement, projectResourceOutlinePoint as projectOutlinePlacement, readOutlinePointPlacementComparison as outlinePointPlacementComparison } from './outlinePointPlacement';
import { captureOutlineSubpointMove as captureSubpointMove, showsOutlineSubpoints as showsSubpoints } from './outlineSubpointMove';
import { discardLegacyOutlineTitle as discardLegacyTitle, listLegacyOutlineTitleDraftIds as listLegacyTitleDraftIds,
  mergeOutlineTitleDrafts as mergeTitleDrafts, outlineTitleDraftKey as titleDraftKey, outlineTitleDraftResource as titleDraftResource,
  readLegacyOutlineTitleDrafts as readLegacyTitles, type OutlineTitleDraftCopy } from './outlineTitleDrafts.client';
import { readOutlineTitleComparison as outlineTitleComparison } from './outlineTitleEdit';
import { ownWordHistory } from './ownWordHistory';
import { laterPlanWords as laterWords, savedPlanCellTimes } from './planCellTimes.client';
import { prayerTextEditAction as capturePrayerTextEdit } from './prayerTextAction';
import { unresolvedPreachDateField } from './preachDateChoice';
import { readChangedPreachDateFieldVersions as changedDateFieldVersions } from './preachDateFieldAction';
import { mergeFields, rebaseAcceptedStudyNoteReferences as rebaseStudyReferences } from './protocol';
import { collectionRecordPresence, documentRecordPresence, UNKNOWN_RECORD_PRESENCE, type RecordPresence } from './recordPresence';
import { isOnlyBorrowedFormCopy, isOnlySubmittedCopy, type RecoveryCheck } from './recovery.client';
import { captureRecoveryChoice as captureChoice, recoveryChoiceFingerprint, type RecoveryChoiceScope } from './recoveryChoice';
import { validateResourceDocument } from './resourceSchemas';
import { readServiceOrderTitleConflict as serviceOrderTitleConflict, readCouncilTopicConflict as councilTopicConflict, readGroupFlowFieldConflict as groupFlowFieldConflict, readOutlineNoteConflict as outlineNoteConflict, readPlanTemplateNameConflict as planTemplateNameConflict, readSermonConflict as sermonConflict, readServiceStepConflict as serviceStepConflict, readTagColorConflict as tagColorConflict, readThoughtLockComparison as thoughtLockComparison, readThoughtPlacementComparison as thoughtPlacementComparison, readThoughtTagComparison as thoughtTagComparison } from './rowConflictDetails';
import { scratchDraftPreview as draftCardWords, scratchGeneration } from './scratchAdditionDraft';
import { scratchPlacementReviewVersions as scratchPlacementVersions } from './scratchPlacementAction';
import { readRecoveredSermonChurch, sermonChurchDraft as churchDraft } from './sermonChurchRecovery';
import { readSermonPlanModeComparison as sermonPlanModeComparison, readSermonSettingComparison } from './sermonFieldChoice';
import { guardedScratchTextReview as scratchTextReview } from './sermonGuardedScratchText';
import { readSermonOutlineReview as sermonOutlineReview, type SermonOutlineReviewInput } from './sermonOutlineReview';
import { readPlacedSketchComparison as placedSketchComparison, sermonSketchRecovery as sketchRecovery } from './sermonPlacedSketchRecovery';
import { planCellOpening, type PlanCellEdit, type PlanCellOpening } from './sermonPlanCellSession';
import { hasPrivateSermonPointMove as hasPrivatePointMove, readSermonPointMoveRecovery as pointMoveRecovery } from './sermonPointMoveRecovery';
import { sermonPreparationCheckDraft as preparationCheckDraft } from './sermonPreparationCheckRecovery';
import { pendingScratchRemoval as pendingSketchRemoval, recoveredScratchRemoval as recoveredSketchRemoval } from './sermonScratchRemovalRecovery';
import { readSermonTextDraftComparison, sermonTextDraft as textDraft } from './sermonTextRecovery';
import { recoveredThoughtLock as thoughtLockRecovery, sermonThoughtLockDraft as thoughtLockDraft } from './sermonThoughtLockRecovery';
import { sermonThoughtPlacementDraft as thoughtPlacementDraft } from './sermonThoughtPlacementRecovery';
import { pendingThoughtRemoval as pendingThoughtRemovalReview, recoveredThoughtRemoval as thoughtRemovalRecovery, sermonThoughtRemovalDraft as thoughtRemovalDraft } from './sermonThoughtRemovalRecovery';
import { isReturnedServiceOrderInput as returnedServiceInput, isUnfinishedServiceOrderReference as unfinishedServiceReference, readServiceOrderInputComparison as compareSavedServiceInput, readServiceOrderInputValue as readSavedServiceOrderInput, type ServiceOrderInput, type ServiceOrderInputComparison } from './serviceOrderInput';
import { deletedUnder, UNREADABLE_SCALAR_PROOF, type SessionCheckpoint } from './session';
import { canReplaceSnapshot } from './snapshotFreshness';
import { captureSourceNoteChoices, projectSourceNoteChoices, sourceNoteLinkOpening, type SourceNoteLinkOpening } from './sourceNoteLinkCapture';
import { readSourceNoteLinkComparison as sourceNoteLinkComparison } from './sourceNoteLinkChoice';
import { hasStableResourceAddress, isStableResourceReplacement } from './stableResourceReplacement';
import { describeManualSync, describeSync, type SyncStatus } from './status';
import { isStagedBoardAction } from './structureAction';
import { readStudyNoteReferenceComparison as studyNoteReferenceComparison } from './studyNoteReferenceChoice';
import { captureStudyNoteReferenceChange, hasStudyNoteReferenceReview } from './studyNoteReferenceMerge';
import { readStudyNoteFieldsComparison as studyNoteFieldsComparison } from './studyNoteTypeChoice';
import { restoreThoughtTag as restoreTagState } from './thoughtTagAction';
import { readThoughtBirth as thoughtBirth } from './thoughtTextAction';
import { shownDeliveryState } from './unanswered';
import { hasPrivateServiceOrderPosition as hasServicePosition, hasTwoPrivateServiceOrderMoves as hasTwoServiceMoves, privateServiceOrderPosition as readServicePosition, waitsForServiceOrderPosition as waitsForServicePosition } from './unreadableDraftProof';
import { useMatchingSavedManualCopy as useSavedManualCopy } from './useMatchingSavedManualCopy';
import { useRecoveryDiscovery as useDiscovery, type RecoveryDiscoveryOptions } from './useRecoveryDiscovery';



import type { ActionTime } from './actionClock';
import type { StudyAnalysisWrite } from './analysisReshape';
import type { DocumentWriteReceipt } from './commitReceipt';
import type { EditorRecord, EditorState, RecoveryCheckpoint } from './controller';
import type { DatedRowActionCapture } from './datedRowAction';
import type { ManagedEditor, ManagedManualForm, ManualRecoveryPolicy } from './engine';
import type { ExegeticalPointEdit } from './exegeticalPointCapture';
import type { GroupMeetingField, GroupMeetingFieldInput } from './groupMeetingFieldAction';
import type { HardQuestionGroupIntent } from './hardQuestionGroupCreation';
import type { HardQuestionRankChange, HardQuestionRankCollection, HardQuestionRankScope, HardQuestionRankWitness } from './hardQuestionRankOrder';
import type { ManualFieldInput, ManualObservedFollow, ManualPath, ManualDocumentMetadataSave } from './manualScope';
import type { StoredManualScope } from './manualScopes.client';
import type { MembershipAction, MembershipRef } from './membershipIntent';
import type { MembershipScope, MembershipScopeRecord } from './membershipScope';
import type { NoteBodyContinuation } from './noteRefusalContinuation';
import type { PreachStatusIntent } from './preachStatusAction';
import type { RowFieldActionKind } from './rowFieldAutosave';
import type { SeriesHistorySelection, SeriesMembershipComparison } from './seriesMembershipHistory';
import type { SeriesReorderComparison } from './seriesReorder';
import type { ServiceOrderInputFilter } from './serviceOrderAutosave';
import type { EditorCommitAction, StudyNoteContentCapture } from './types';
import type { CommandResult, OccasionPlaceDeletionTarget, ConflictDetail, DocumentData, EngineReadOptions, FailureAddress, FieldValue, JournalEntry, ResourceRef, ResourceSnapshot } from './types';
import type { AppLocale } from '@/utils/appLocale';
import type { BookText } from '@/utils/bibleText';

export type { HomileticMoveInput } from './homileticPlan';

export { isCollectionOnEngine, isDataEngineEnabled } from './clientPolicy';
export type { OwnWord } from './ownWordHistory';

/** Whether a left membership action can be erased as a draft; the rule lives with the stage store. */
export function membershipStageErasable(record: MembershipScopeRecord): boolean {
  return erasableMembershipStage(record);
}
export const COMMENT_EDITOR_SLOT = existingCommentEditorSlot;
export function newCommentEditorSlot(...args: Parameters<typeof creationCommentSlot>) { return creationCommentSlot(...args); }
export function leadingReferenceValue(...args: Parameters<typeof readLeadingReference>) { return readLeadingReference(...args); }
export function equalValues(left: unknown, right: unknown): boolean { return engineValuesEqual(left, right); }
export function isSermonPlanMode(value: unknown) { return validSermonPlanMode(value); }
export function canUseObservedSnapshot(current: ResourceSnapshot | undefined, observed: ResourceSnapshot): boolean {
  return canReplaceSnapshot(current, observed);
}
export function captureOccasionPlaceDeletionTarget(id: string, value: DocumentData, generation?: string): OccasionPlaceDeletionTarget {
  return { id, opening: occasionPlaceDeletionOpening(value), ...(generation && { generation }) };
}
export function isOccasionTopicPlaceSetChanged(code: string | undefined): boolean {
  return code === OCCASION_TOPIC_PLACES_CHANGED;
}
/** Stable capture ownership for the public initial-analysis creation flow. */
export function analysisCreationScope(id: string): string { return initialAnalysisScope(id); }

/** Exact conflict values for presentation, without exposing row matching or mutation. */
export function readCommentKindComparison(checkpoint: SessionCheckpoint) { return commentKindComparison(checkpoint); }
export function readCommentPlaceComparison(checkpoint: SessionCheckpoint) { return commentPlaceComparison(checkpoint); }
export function readCommentTextComparison(checkpoint: SessionCheckpoint) { return commentTextComparison(checkpoint); }
export function firstCommentReference(...args: Parameters<typeof readCommentReference>) { return readCommentReference(...args); }
export function matchesCommentPlaceScope(...args: Parameters<typeof matchesPlaceScope>) { return matchesPlaceScope(...args); }
export function replaceCommentReference(...args: Parameters<typeof replacePlaceReference>) { return replacePlaceReference(...args); }
export function readStudyNoteReferenceComparison(checkpoint: SessionCheckpoint) { return studyNoteReferenceComparison(checkpoint); }
export function captureStudyNoteReferenceEdit(...args: Parameters<typeof captureStudyNoteReferenceChange>) { return captureStudyNoteReferenceChange(...args); }
export function waitsForStudyNoteReferenceReview(checkpoint: SessionCheckpoint) { return hasStudyNoteReferenceReview(checkpoint.conflicts); }
export function readStudyNoteFieldsComparison(checkpoint: SessionCheckpoint) { return studyNoteFieldsComparison(checkpoint); }
export function rebaseAcceptedStudyNoteReferences(...args: Parameters<typeof rebaseStudyReferences>) { return rebaseStudyReferences(...args); }
export function councilTopicTextId(...args: Parameters<typeof topicTextId>) { return topicTextId(...args); }
export function replaceCouncilTopicText(...args: Parameters<typeof replaceTopicText>) { return replaceTopicText(...args); }
export function readCouncilTopicTextComparison(checkpoint: SessionCheckpoint) { return councilTopicTextComparison(checkpoint); }
export function readThoughtBirth(...args: Parameters<typeof thoughtBirth>) { return thoughtBirth(...args); }
export const PREACH_DATE_SELECTION = calendarEditSelection;
export function isPreachDateSave(slot?: string) { return Boolean(calendarSave(slot)); }
export function readChangedPreachDateFieldVersions(...args: Parameters<typeof changedDateFieldVersions>) { return changedDateFieldVersions(...args); }

export function readCouncilSummaryChoice(checkpoint: SessionCheckpoint) { return councilSummaryChoice(checkpoint); }
export function readPrivateCouncilComparison(checkpoint: SessionCheckpoint) { return privateCouncilComparison(checkpoint); }
export function readCouncilTopicConflict(checkpoint: SessionCheckpoint) { return councilTopicConflict(checkpoint); }
/** A recovered scalar comparison has no server request yet but still pins both displayed values. */
export function readUnreadableScalarComparison(checkpoint: SessionCheckpoint) {
  if (!checkpoint.unreadableScalarProof?.length || Object.keys(checkpoint.pending).length || checkpoint.conflicts.length !== 1) return;
  const [choice] = checkpoint.conflicts;
  const stored = checkpoint.remoteCandidate;
  if (choice.code !== UNREADABLE_SCALAR_PROOF || choice.path.length !== 1 || !stored?.value
    || stored.metadata?.generation !== checkpoint.confirmed.metadata?.generation) return;
  const text = ({ exists, value }: FieldValue) => !exists ? '' : typeof value === 'string' ? value : undefined;
  const mine = text(choice.mine), saved = text(choice.theirs);
  if (mine === undefined || saved === undefined) return;
  return { field: choice.path[0], mine, stored: saved,
    identity: JSON.stringify([checkpoint.editGeneration, stored.metadata?.revision, choice]) };
}
export const GROUP_MEETING_SLOT = groupMeetingAutosaveSlot;
export function groupMeetingRows(value: DocumentData | null | undefined) { return meetingRows(value); }
export function normalizeGroupMeetingDraft(value: DocumentData, initial: DocumentData | null | undefined) {
  return normalizeMeetingDraft(value, initial);
}
export function readGroupFlowFieldConflict(checkpoint: SessionCheckpoint) { return groupFlowFieldConflict(checkpoint); }
export function answersShownWords(...args: Parameters<typeof shownWordsAnswered>) { return shownWordsAnswered(...args); }
export const captureOutlinePointPlacement = captureOutlinePlacement;
export const captureOutlineSubpointMove = captureSubpointMove;
export const showsOutlineSubpoints = showsSubpoints;
export const projectResourceOutlinePoint = projectOutlinePlacement;
export function waitsForOutlineParentReview(checkpoint: SessionCheckpoint) {
  return hasOutlineParentChoice(checkpoint.confirmed.resource.collection, checkpoint.conflicts);
}

export function readOutlineParentComparison(checkpoint: SessionCheckpoint) { return outlineParentComparison(checkpoint); }
export function readOutlinePointPlacementComparison(checkpoint: SessionCheckpoint) { return outlinePointPlacementComparison(checkpoint); }
export function readServiceStepConflict(checkpoint: SessionCheckpoint) { return serviceStepConflict(checkpoint); }
export function previewReviewedListChoice(checkpoint: SessionCheckpoint) {
  return keepReviewedAuthoredLists(checkpoint.confirmed.resource.collection, checkpoint.draft, checkpoint.conflicts);
}
export function readPlanTemplateNameConflict(checkpoint: SessionCheckpoint) { return planTemplateNameConflict(checkpoint); }
export function readTagColorConflict(checkpoint: SessionCheckpoint) { return tagColorConflict(checkpoint); }
export function restoreExegeticalPoint(...args: Parameters<typeof restorePointVersion>) { return restorePointVersion(...args); }
export function needsAccountPreferenceReview(checkpoint: SessionCheckpoint): boolean { return needsPreferenceReview(checkpoint); }
export function readAccountPreferenceReview(checkpoint: SessionCheckpoint) { return readPreferenceReview(checkpoint); }
export const accountPreferenceValues = preferenceValues;
export const readingPreferenceFields = readingFields;
export const writeAccountPreference = writePreference;
export function readAccountPreferenceComparison(checkpoint: SessionCheckpoint) { return accountPreferenceComparison(checkpoint); }
export function readSermonPlanModeComparison(checkpoint: SessionCheckpoint) { return sermonPlanModeComparison(checkpoint); }
export function readOutlineTitleComparison(checkpoint: SessionCheckpoint) { return outlineTitleComparison(checkpoint); }
export function readSermonOutlineReview(checkpoint: SessionCheckpoint) { return sermonOutlineReview(checkpoint); }
export function readOutlineNoteConflict(checkpoint: SessionCheckpoint) { return outlineNoteConflict(checkpoint); }
export function readSermonConflict(checkpoint: SessionCheckpoint) { return sermonConflict(checkpoint); }
export function readThoughtLockComparison(checkpoint: SessionCheckpoint) { return thoughtLockComparison(checkpoint); }
export function readThoughtPlacementComparison(checkpoint: SessionCheckpoint, owned?: readonly OpenDocumentAnswer[]) {
  return thoughtPlacementComparison(checkpoint, owned);
}
export function readTagOpening(...args: Parameters<typeof observeDocumentTagBasis>) { return observeDocumentTagBasis(...args); }
export function captureTagIntents(...args: Parameters<typeof makeDocumentTagIntents>) { return makeDocumentTagIntents(...args); }
export function validTagIntents(...args: Parameters<typeof validDocumentTagIntents>) { return validDocumentTagIntents(...args); }
export function readDocumentTagComparison(checkpoint: SessionCheckpoint) { return documentTagComparison(checkpoint); }
export function readDocumentTextComparison(checkpoint: SessionCheckpoint) { return readDocumentTextChoice(checkpoint); }
export const isChurchValue: typeof churchValue = churchValue;
export function churchFieldWords(value: unknown): string | undefined { return churchWords(value); }
export type { HardQuestionPlace, HardQuestionPlacementOpening } from './hardQuestionPlacement';
export function readHardQuestionRankOpening(value: Parameters<typeof hardQuestionRankOpening>[0]) {
  return hardQuestionRankOpening(value);
}
export type { HardQuestionGroupTitleOpening };
export const hardQuestionThemeReviewOptions = { slot: HARD_QUESTION_THEME_REVIEW_SLOT, readOnlyCopy: true };
export function readHardQuestionGroupTitleOpening(saved: ResourceSnapshot | null, shown: DocumentData | null, id: string): HardQuestionGroupTitleOpening | undefined {
  return hardQuestionGroupTitleOpenings(shown, saved ?? undefined)?.[id];
}
export function readHardQuestionPlacementReview(checkpoint: SessionCheckpoint) { return placementReview(checkpoint); }
export function readHardQuestionThemeOrderReview(checkpoint: SessionCheckpoint) {
  return readThemeOrderReview(checkpoint);
}
export function readHardQuestionBasisConflict(checkpoint: SessionCheckpoint, result?: CommandResult | null) {
  if (checkpoint.confirmed.resource.collection !== 'hardQuestionThemes') return;
  const id = checkpoint.conflicts.map(hardQuestionBasisConflict).find(Boolean)?.id;
  if (!id) return;
  const requestId = result?.kind === 'conflict' && checkpoint.pending[result.operationId]
    && result.conflicts.some(conflict => hardQuestionBasisConflict(conflict)?.id === id) ? result.operationId : undefined;
  return { id, requestId };
}
export function waitsForHardQuestionGroupTitleReview(checkpoint: SessionCheckpoint) {
  return checkpoint.confirmed.resource.collection === 'hardQuestionThemes' && checkpoint.conflicts.some(({ path }) => hardQuestionGroupTitleRow(path));
}
export function waitsForHardQuestionExactReview(checkpoint: SessionCheckpoint) {
  const { collection } = checkpoint.confirmed.resource;
  return waitsForHardQuestionGroupTitleReview(checkpoint) || hasHardQuestionListReview(collection, checkpoint.conflicts)
    || hasHardQuestionBasisReview(collection, checkpoint.conflicts)
    || (collection === 'hardQuestions' && Boolean(readHardQuestionPlacementConflict(checkpoint.conflicts)));
}
export function hasHardQuestionFieldConflict(checkpoint: SessionCheckpoint) {
  return checkpoint.conflicts.some(({ path }) => hardQuestionField(checkpoint.confirmed.resource.collection, path));
}
export function seriesTextChoiceFields(...args: Parameters<typeof seriesChoice>) { return seriesChoice(...args); }
export function prayerTextEditAction(...args: Parameters<typeof capturePrayerTextEdit>) { return capturePrayerTextEdit(...args); }
export function readServiceOrderTitleConflict(...args: Parameters<typeof serviceOrderTitleConflict>) { return serviceOrderTitleConflict(...args); }
export function readSourceNoteLinkComparison(checkpoint: SessionCheckpoint) { return sourceNoteLinkComparison(checkpoint); }
export function readThoughtTagComparison(checkpoint: SessionCheckpoint) { return thoughtTagComparison(checkpoint); }
export function restoreThoughtTag(...args: Parameters<typeof restoreTagState>) { return restoreTagState(...args); }
export function councilTopicReviewCode(result: CommandResult | null | undefined, conflicts: readonly ConflictDetail[]): string | undefined {
  return councilTopicRefusalCode(result) ?? councilTopicConflictCode(conflicts);
}

/** Ordinary presentation only; raw collection state remains addressable for delivery and recovery. */
export function isLiveCollectionDocument<T extends CollectionPresentationRow>(row: T): row is T & { value: DocumentData } {
  return liveCollectionDocument(row);
}


// A refused draft stays available for recovery but cannot hide or add a word in the reader.
export function ownWordsOnDevice(owner: string, documents: CollectionState['documents']) {
  return ownWordHistory(owner, (documents ?? []).filter(isLiveCollectionDocument).filter(row => !row.needsAttention));
}

export function knownCollectionRemovals(state?: CollectionState | null): ReadonlySet<string> {
  return collectionRemovals(state);
}
export function memberKey(member: MembershipRef): string { return seriesMemberKey(member); }
export function membershipItems(value: DocumentData) { return seriesMembershipItems(value); }

export type { RecoveryChoiceScope } from './recoveryChoice';
export type { ServiceOrderInput } from './serviceOrderInput';

export function isUnfinishedServiceOrderReference(input: ServiceOrderInput): boolean {
  return unfinishedServiceReference(input);
}

export function readServiceOrderInputValue(value: DocumentData | null, input: ServiceOrderInput) {
  return readSavedServiceOrderInput(value, input);
}

export function readServiceOrderInputComparison(snapshot: ResourceSnapshot | null, input: ServiceOrderInput) {
  return compareSavedServiceInput(snapshot, input);
}

export function isReturnedServiceOrderInput(checkpoint: SessionCheckpoint, input: ServiceOrderInput) {
  return returnedServiceInput(checkpoint, input);
}
export type { LegacyRecoverySource } from './legacyRecovery.client';
export type { DocumentWriteReceipt } from './commitReceipt';

export function useMatchingSavedManualCopy(...args: Parameters<typeof useSavedManualCopy>) {
  return useSavedManualCopy(...args);
}

export type DocumentAction =
  | { kind: 'create'; value: DocumentData }
  | { kind: 'update'; update: (current: DocumentData | null, confirmed: ResourceSnapshot, sizeRefusedDraft?: DocumentData) => DocumentData | null }
  | { kind: 'delete' };
export type { OpenDocumentAnswer } from './openDocumentAnswers';
/** Whether the answering document screens hold every shown request and the same words. */
export function isRecoveryHeldOpen(records: readonly EditorRecord[], answers: readonly OpenDocumentAnswer[]): boolean { return heldOpen(records, answers); }
/** Whether the open council holds the same refusal while other draft words remain unseen. */
export function councilRefusalHeldOpen(records: readonly EditorRecord[], answers: readonly OpenDocumentAnswer[]): boolean { return refusalHeldOpen(records, answers); }
/** Capture shown recovery work through the public engine facade. */
export function captureRecoveryChoice(records: readonly EditorRecord[]): RecoveryChoiceScope { return captureChoice(records); }

/** Multiple projections of a single answered source-note Save share its exact question. */
export function commentPlaceChoiceRecord(records: readonly RecoveryCheckpoint[]): RecoveryCheckpoint | undefined {
  const editorId = records[0]?.commentPlaceChoiceEditorId;
  return editorId && records.every(record => record.commentPlaceChoiceEditorId === editorId)
    ? records.find(({ record }) => record.editorId === editorId && commentPlaceComparison(record.checkpoint)) : undefined;
}

/** List actions made one after another share one question; the last copy holds them all. */
export function actionLineRecord(records: readonly RecoveryCheckpoint[]): RecoveryCheckpoint | undefined {
  const editorId = records[0]?.actionLineEditorId;
  return editorId && records.every(record => record.actionLineEditorId === editorId) ? records.find(({ record }) => record.editorId === editorId) : undefined;
}

export function sourceNoteChoiceRecord(records: readonly RecoveryCheckpoint[]): RecoveryCheckpoint | undefined {
  const editorId = records[0]?.sourceNoteChoiceEditorId;
  return editorId && records.every(record => record.sourceNoteChoiceEditorId === editorId)
    ? records.find(({ record }) => record.editorId === editorId && sourceNoteLinkComparison(record.checkpoint)) : undefined;
}

/** Whether a pending edit was cancelled because its editor retired. */
export function isInactiveEditorError(error: unknown): boolean { return inactiveEditor(error); }

/** A refusal only because this device holds no copy and the server cannot be asked now (offline, hidden tab). */
export const needsConnectionFailure = (error: unknown): boolean => needsConnection(error);

interface EngineContextValue {
  browser: BrowserDataEngine | null;
  owner: string | null;
  /**
   * Background failures of this owner's engine, counted by what they were about (`failureKey`);
   * a waiting screen compares the counts of its own address with those when it started waiting.
   * See `useBackgroundFailure` for who may show them.
   */
  failures: Readonly<Record<string, number>>;
}
/** The count a failure about nothing in particular is kept under. */
const ANY_ADDRESS = '*';
const failureKey = (about?: FailureAddress) => (about ? (about.id ? `${about.collection}/${about.id}` : about.collection) : ANY_ADDRESS);
const NO_FAILURES: Readonly<Record<string, number>> = {};
const EngineContext = createContext<EngineContextValue | null>(null);

export type { OutlineTitleDraftCopy } from './outlineTitleDrafts.client';
export function outlineTitleDraftResource(collection: string, id: string) { return titleDraftResource(collection, id); }
export function outlineTitleDraftKey(owner: string, resource: string, openingId: string) { return titleDraftKey(owner, resource, openingId); }
export function readLegacyOutlineTitleDrafts(owner: string, resource: string) { return readLegacyTitles(owner, resource); }
export function listLegacyOutlineTitleDraftIds(owner: string, collection: string) { return listLegacyTitleDraftIds(owner, collection); }
export function discardLegacyOutlineTitle(copy: OutlineTitleDraftCopy) { return discardLegacyTitle(copy); }
export function mergeOutlineTitleDrafts(copies: Iterable<OutlineTitleDraftCopy>) { return mergeTitleDrafts(copies); }

export function useOutlineTitleDraftSession(owner: string | null, resource: string) {
  const current = useContext(EngineContext);
  const available = current?.owner === owner ? current?.browser?.outlineTitleDrafts : undefined;
  return useMemo(() => owner && available ? available.forDocument(owner, resource) : null, [available, owner, resource]);
}
export function useOutlineTitleDraftDocuments(owner: string | null, collection: string) {
  const current = useContext(EngineContext);
  const available = current?.owner === owner ? current?.browser?.outlineTitleDrafts : undefined;
  return useMemo(() => owner && available ? () => available.listDocuments(owner, collection) : null, [available, collection, owner]);
}

const EDITOR_CHANGED = 'The active editor changed';
const ENGINE_NOT_READY = 'The data engine is not ready';
/** What a list, or a screen waiting on the engine's background work, says when that work failed. */
const BACKGROUND_FAILED = 'dataSync.backgroundFailure';

/**
 * Why a copy shown for reading cannot take this change, in the person's words: when the device's
 * storage is silent, editing returns by itself once it answers; otherwise the editor is still opening.
 */
/** Why changes are refused over a copy for reading, as a key: said in the current language when shown. */
const readOnlyReasonKey = (storage = isStorageSilent()) => (storage ? 'dataSync.readOnly.storage' : 'dataSync.readOnly.opening');

function useReadOnlyReason() {
  const { t } = useTranslation();
  // Re-render when storage goes silent or answers, so a reason already on the screen stays true.
  useSyncExternalStore(subscribeDeviceStorage, getDeviceStorageHealth, getDeviceStorageHealth);
  // Stable on purpose: editor callbacks and form identities depend on it, and a `t` that changes
  // between renders would reopen forms in a loop.
  const translate = useRef(t);
  translate.current = t;
  return useCallback((storage = isStorageSilent()) => translate.current(readOnlyReasonKey(storage)), []);
}

/*
 * WHAT A FAILURE SAYS ON SCREEN (BUG-20261003-engine-error-sentence-on-screen).
 *
 * The engine's errors are sentences for developers ("The document is not available in the local
 * cache"), and screens printed them under their own translated "could not load". Each hook keeps
 * the words of a failure where it catches it and translates them when it renders: a failed read
 * says the hook's line (`failureWords`), a refused action keeps an instruction it may carry
 * (`refusalWords`); see `utils/actionFailureMessage.ts`. Thrown errors reach the caller unchanged.
 */
const DOCUMENT_FAILED = 'dataSync.documentFailed';

function useSayFailure() {
  const { t } = useTranslation();
  return (words: FailureWords | null | undefined): string | null => (words ? sayFailure(words, t) : null);
}

/** Show the translated state error and log unexpected failures once per observed value. */
function useStateFailure(raw: string | null | undefined, key = DOCUMENT_FAILED, log = true): string | null {
  const { t } = useTranslation();
  const logged = useRef<string | null>(null);
  useEffect(() => {
    const diagnostic = log ? raw ?? null : null;
    if (diagnostic && diagnostic !== logged.current) console.error('[data-engine]', diagnostic);
    logged.current = diagnostic;
  }, [raw, log]);
  return raw ? t(key) : null;
}

const COPY_RETRY_MS = 5000;

/**
 * LOOK FOR A COPY ONLY WHILE THE STORAGE THIS WAIT NEEDS IS SILENT
 * (BUG-20260927-engine-open-hangs-on-silent-device-storage). Time alone is not evidence: a slow
 * but healthy opening must stay the editor it is about to become. While the silence lasts, the
 * look is repeated whenever it may now succeed — network back, page shown, storage state changed —
 * and every few seconds, until the caller has what it needs.
 */
function useLookWhileSilent(active: boolean, databases: readonly string[], look: () => void) {
  const latest = useRef(look);
  latest.current = look;
  useEffect(() => {
    if (!active) return;
    const attempt = () => { if (isStorageSilent(databases)) latest.current(); };
    const stop = subscribeDeviceStorage(attempt);
    const retry = setInterval(attempt, COPY_RETRY_MS);
    window.addEventListener('online', attempt);
    document.addEventListener('visibilitychange', attempt);
    attempt();
    return () => {
      stop(); clearInterval(retry);
      window.removeEventListener('online', attempt);
      document.removeEventListener('visibilitychange', attempt);
    };
  }, [active, databases]);
}

/** Public recovery UI seam; storage and owner fencing remain inside the engine. */
/**
 * The engine's own three-way merge of one value — objects by field, lists by item id; a part written
 * differently on both sides is a conflict. For code that must merge before it hands a value over
 * (the sermon plan's `mergeOutline`), so there is one rule for what "both changed" means.
 */
export function mergeValues(base: FieldValue, mine: FieldValue, theirs: FieldValue) {
  return mergeFields(base, mine, theirs);
}

export type { ComparisonCopy } from './comparisonCopies.client';
export function createComparisonCopyStore<Value>(owner: string, aggregate: string, validate: (value: unknown, documentId: string) => boolean) {
  return comparisonCopyStore<Value>(owner, aggregate, validate);
}

/** Read-only historical originals; feature callers retain ownership and exact-byte removal checks. */
export function discoverLegacyRecovery(owner: string, options?: Parameters<typeof discoverLegacyOriginals>[1]) {
  return discoverLegacyOriginals(owner, options);
}

/** Export exactly the reviewed original, fenced to its owner. */
export function exportLegacyRecovery(source: LegacyRecoverySource, owner: string): string {
  return exportLegacyOriginal(source, owner);
}

/** A workspace restores its own unsent words as well as retained versions from a completed review. */
export function isWorkspaceRecoveryCopy(record: EditorRecord, slots: readonly string[]): boolean {
  if (isManualChoiceRecoveryIdentity(record.editorId)) return true;
  const { checkpoint } = record;
  return checkpoint.dirty && !isOnlySubmittedCopy(record, () => true)
    && slots.some(slot => isDocumentEditorSlot(record.editorId, checkpoint.confirmed.resource, slot));
}

/** Request IDs cover a document recovery choice only when it contains just the submitted words. */
export function submittedRecoveryRequestIds(record: EditorRecord): string[] {
  return !record.retainedManualChoice && isOnlySubmittedCopy(record, () => true)
    ? Object.keys(record.checkpoint.pending) : [];
}

/** Recovery previews for the sermon screens. The engine owns the saved versions and action proof. */
export function sermonChurchDraft(checkpoint: SessionCheckpoint) { return churchDraft(checkpoint); }
export function readPlacedSketchComparison(checkpoint: SessionCheckpoint) { return placedSketchComparison(checkpoint); }
export function scratchPlacementReviewVersions(checkpoint: SessionCheckpoint) { return scratchPlacementVersions(checkpoint); }
export function scratchDraftPreview(record: EditorRecord): string | undefined { return draftCardWords(record); }
export function keptRowCopy(record: EditorRecord): KeptRowCopy | undefined { return rowCopy(record); }
export function keptCopyTitleKey(list: string): string { return copyTitleKey(list); }
export function sermonSketchRecovery(record: EditorRecord) { return sketchRecovery(record); }
export function readSavedPlanCellTimes(sermonId: string, saved: Readonly<Record<string, string>>) { return savedPlanCellTimes(sermonId, saved); }
export function laterPlanWords(...times: Parameters<typeof laterWords>) { return laterWords(...times); }
export function sermonPreparationCheckDraft(checkpoint: SessionCheckpoint) { return preparationCheckDraft(checkpoint); }
export function recoveredThoughtLock(checkpoint: SessionCheckpoint, saved: ResourceSnapshot) { return thoughtLockRecovery(checkpoint, saved); }
export function sermonThoughtLockDraft(checkpoint: SessionCheckpoint) { return thoughtLockDraft(checkpoint); }
export function sermonThoughtPlacementDraft(checkpoint: SessionCheckpoint) { return thoughtPlacementDraft(checkpoint); }
export function pendingThoughtRemoval(checkpoint: SessionCheckpoint) { return pendingThoughtRemovalReview(checkpoint); }
export function recoveredThoughtRemoval(checkpoint: SessionCheckpoint, saved: ResourceSnapshot) { return thoughtRemovalRecovery(checkpoint, saved); }
export function sermonThoughtRemovalDraft(checkpoint: SessionCheckpoint) { return thoughtRemovalDraft(checkpoint); }
export function pendingScratchRemoval(checkpoint: SessionCheckpoint) { return pendingSketchRemoval(checkpoint); }
export function recoveredScratchRemoval(checkpoint: SessionCheckpoint, saved: ResourceSnapshot) { return recoveredSketchRemoval(checkpoint, saved); }
export function sermonTextDraft(checkpoint: SessionCheckpoint) { return textDraft(checkpoint); }
export function readGuardedScratchTextReview(checkpoint: SessionCheckpoint) { return scratchTextReview(checkpoint); }
export function hasPrivateSermonPointMove(checkpoint: SessionCheckpoint): boolean { return hasPrivatePointMove(checkpoint); }
export function readSermonPointMoveRecovery(checkpoint: SessionCheckpoint) { return pointMoveRecovery(checkpoint); }

/** The global recovery notice shows the saved move that still needs the owner's choice. */
export function hasPrivateServiceOrderPosition(checkpoint: SessionCheckpoint): boolean { return hasServicePosition(checkpoint); }
export function hasTwoPrivateServiceOrderMoves(checkpoint: SessionCheckpoint): boolean { return hasTwoServiceMoves(checkpoint); }
export function privateServiceOrderPosition(checkpoint: SessionCheckpoint) { return readServicePosition(checkpoint); }
export function waitsForServiceOrderPosition(checkpoint: SessionCheckpoint): boolean { return waitsForServicePosition(checkpoint); }

export function exegeticalRecoveryOpeningTitle(record: EditorRecord): string | undefined {
  if (!isManualChoiceRecoveryIdentity(record.editorId)) return;
  const { checkpoint } = record;
  const titles = checkpoint.exegeticalPointDrafts ?? checkpoint.unreadableExegeticalProofs;
  if (titles?.length !== 1 || titles[0].kind !== 'title') return;
  const opening = exegeticalPlan(checkpoint.confirmed.value?.preparation);
  const title = opening?.points.entries.get(titles[0].nodeId)?.fields.title;
  return typeof title === 'string' ? title : undefined;
}

export function exegeticalDraftTitlePreview(record: EditorRecord): string {
  const { draft, confirmed } = record.checkpoint;
  const next = exegeticalPlan(draft?.preparation);
  if (!next) return '';
  const opening = exegeticalPlan(confirmed.value?.preparation);
  const titles = [...next.points.entries].flatMap(([id, { fields }]) => {
    const title = fields.title;
    return typeof title === 'string' && title !== opening?.points.entries.get(id)?.fields.title ? [title] : [];
  });
  return titles.join('\n').slice(0, 500);
}

/** A persisted field action keeps an exact calibrated interval, or explicitly unknown time. */
export function isValidRecoveryActionTime(value: unknown): boolean {
  return value === null || boundedActionTime(value) !== undefined;
}

/** Admit only the supplied recovery fields; a partial backup never proves a whole document. */
export function isValidRecoveryPatch(collection: string, value: DocumentData): boolean {
  try {
    validateResourceDocument(collection, value, { kind: 'update', changedFields: Object.keys(value) });
    return true;
  } catch { return false; }
}

export function useRecoveryDiscovery<T>(options: RecoveryDiscoveryOptions<T>) {
  return useDiscovery(options);
}

/** Whether the query persister may write over the old cache yet: never before its copies are archived. */
export function queryCacheMayBeOverwritten(owner?: string): boolean {
  return legacyCacheMayBeOverwritten(owner);
}

/** Whether the persisted query cache may keep this query; engine-owned collections are session-only. */
export function shouldPersistLegacyQuery(queryKey: readonly unknown[]): boolean {
  return !isEngineOwnedLegacyQuery(queryKey, isCollectionOnEngine);
}

export function shouldPersistLegacyMutation(mutationKey: readonly unknown[] | undefined): boolean {
  return !isEngineOwnedLegacyMutation(mutationKey, isCollectionOnEngine);
}

/** Preserve old cache copies before the query provider may hydrate, expire or replace them. */
export function DataEngineMigrationGate({ children }: { children: ReactNode }) {
  const { user, loading } = useAuth();
  const owner = loading ? undefined : user?.uid;
  return ARCHIVED_COLLECTIONS.some(isCollectionOnEngine) ? <LegacyQueryMigrationGate key={JSON.stringify([owner ?? null])} enabled={isCollectionOnEngine} owner={owner}>{children}</LegacyQueryMigrationGate> : <>{children}</>;
}

/** Archived cache copies are evidence for the person, never confirmed engine snapshots. */
export function LegacyDataRecoveryNotice() {
  const { user } = useAuth();
  return user?.uid && ARCHIVED_COLLECTIONS.some(isCollectionOnEngine) ? <LegacyQueryCopies key={user.uid} owner={user.uid} /> : null;
}

/** Keep one owner-scoped engine alive when navigation chrome is hidden. */
export function DataEngineWorkspace({ children }: { children: ReactNode }) {
  return isDataEngineEnabled() ? <DataEngineProvider>{children}</DataEngineProvider> : <>{children}</>;
}

/** Mount once for the authenticated workspace, including screens that hide navigation. */
export function DataEngineProvider({ children }: { children: ReactNode }) {
  const { user } = useAuth();
  const owner = user?.uid ?? null;
  const [mounted, setMounted] = useState<{ owner: string | null; browser: BrowserDataEngine } | null>(null);
  const [failure, setFailure] = useState<{ owner: string | null; counts: Readonly<Record<string, number>> } | null>(null);
  useEffect(() => {
    let active = true;
    const instance = createBrowserDataEngine({ onError: (error, about) => {
      // The engine's own sentence is for developers; a screen that shows this failure says it in words.
      logFailureOnce(error, 'DataEngine background operation failed');
      const key = failureKey(about);
      if (active) setFailure(previous => ({ owner, counts: { ...previous?.counts, [key]: (previous?.counts[key] ?? 0) + 1 } }));
    } });
    instance.engine.setOwner(owner);
    const stopDraftCapture = owner ? connectDraftCaptureRecovery(owner, instance.engine) : () => undefined;
    setFailure(null);
    setMounted({ owner, browser: instance });
    return () => { active = false; stopDraftCapture(); instance.dispose(); };
  }, [owner]);
  const browser = mounted?.owner === owner ? mounted.browser : null;
  const failures = failure?.owner === owner ? failure.counts : NO_FAILURES;
  const value = useMemo(() => ({ browser, owner, failures }), [browser, owner, failures]);
  return <EngineContext.Provider value={value}>{children}</EngineContext.Provider>;
}

export function useDataEngine({ optional = false } = {}): EngineContextValue {
  const context = useContext(EngineContext);
  if (!context && !optional) throw new Error('Mount DataEngineProvider before using data');
  return context ?? idleEngine;
}

const NO_OPEN_ANSWERS: readonly ResourceRef[] = Object.freeze([]);
const noOpenAnswers = () => NO_OPEN_ANSWERS;

/** The engine owns this fact; opening/closing a screen must not wait for a recovery-list poll. */
export function useOpenDocumentAnswers(): readonly ResourceRef[] {
  const { browser } = useDataEngine();
  const subscribe = useCallback((listener: () => void) => browser?.engine.subscribeOpenAnswers(listener) ?? (() => undefined), [browser]);
  const snapshot = useCallback(() => browser?.engine.getOpenAnswers() ?? NO_OPEN_ANSWERS, [browser]);
  return useSyncExternalStore(subscribe, snapshot, noOpenAnswers);
}

const NO_OPEN_ANSWER_SCOPES: readonly OpenDocumentAnswer[] = Object.freeze([]);
const noOpenAnswerScopes = () => NO_OPEN_ANSWER_SCOPES;

/** Exact saved work shown by mounted document editors, updated locally without a recovery poll. */
export function useOpenDocumentAnswerScopes(): readonly OpenDocumentAnswer[] {
  const { browser } = useDataEngine();
  const subscribe = useCallback((listener: () => void) => browser?.engine.subscribeOpenAnswerScopes(listener) ?? (() => undefined), [browser]);
  const snapshot = useCallback(() => browser?.engine.getOpenAnswerScopes() ?? NO_OPEN_ANSWER_SCOPES, [browser]);
  return useSyncExternalStore(subscribe, snapshot, noOpenAnswerScopes);
}

/**
 * ONE ACTION ON A DOCUMENT THAT NO SCREEN HAS OPEN — a menu entry on a list row, a link made
 * from the other side of a relation. The editor opens on the document's own baseline, captures
 * exactly this change as one durable request and closes; delivery, retries and conflicts stay
 * with the engine like any save. A screen that shows the document keeps its own editor instead.
 */
/**
 * Whether a closed checkpoint holds a conflict or a saved request/legacy command answer. Work that is queued, or an edit still on its way into a
 * request (possibly another tab's), does not.
 */
export function waitsForDecision(record: EditorRecord, journal: readonly JournalEntry[], answer?: DocumentAnswer): boolean {
  return record.checkpoint.conflicts.length > 0 || (isOneShotRecord(record) && hasPrivateServiceOrderPosition(record.checkpoint))
    || Boolean(answer) || Boolean(savedDocumentAnswer(record.owner,
    record.checkpoint.confirmed.resource, Object.keys(record.checkpoint.pending), [], journal));
}

/**
 * Whether a checkpoint was left by a one-shot action (useDocumentActions) rather than by a
 * screen's editor. Only these are answered from the app-wide banner: a screen's editor offers
 * its own recovery when it is opened again, and settling it from elsewhere would retire the
 * very text that screen is there to show.
 */
export function isOneShotRecord(record: EditorRecord): boolean {
  return editorSlot(record.editorId) === ACTION_SLOT;
}

const decisionRequired = () => Object.assign(new Error('An earlier change to this document waits for a decision'), { code: 'decision-required' });

// A banner and an editor can share a document without sharing a hook instance.
const applyingDocumentChoices = new WeakMap<BrowserDataEngine, Map<string, Promise<number>>>();
const documentChoiceKey = (owner: string, { collection, id }: ResourceRef) => JSON.stringify([owner, collection, id]);

interface OpenStudyNoteBody {
  currentRequest(): { id: string; stillShown: boolean } | undefined;
  useStored(requestId: string, stored: ResourceSnapshot): void;
}

const studyNoteBodies = new WeakMap<BrowserDataEngine, Map<string, Set<OpenStudyNoteBody>>>();

/** Keep the live note aligned with a choice about its exact captured body. */
export function useStudyNoteBodyChoice(noteId: string, observer: OpenStudyNoteBody): void {
  const { browser, owner } = useContext(EngineContext) ?? idleEngine;
  const latest = useRef(observer);
  latest.current = observer;
  useEffect(() => {
    if (!browser || !owner) return;
    const key = documentChoiceKey(owner, { collection: 'studyNotes', id: noteId });
    let notes = studyNoteBodies.get(browser);
    if (!notes) studyNoteBodies.set(browser, notes = new Map());
    const active = notes.get(key) ?? new Set();
    notes.set(key, active);
    const entry: OpenStudyNoteBody = {
      currentRequest: () => latest.current.currentRequest(),
      useStored: (id, snapshot) => latest.current.useStored(id, snapshot),
    };
    active.add(entry);
    return () => {
      active.delete(entry);
      if (!active.size) notes.delete(key);
    };
  }, [browser, owner, noteId]);
}

function observeStudyNoteChoices(browser: BrowserDataEngine, key: string, scope?: RecoveryChoiceScope) {
  const active = studyNoteBodies.get(browser)?.get(key);
  if (!active || !scope) return [];
  return [...active].flatMap(note => {
    const capture = note.currentRequest();
    const comparison = capture && scope.records.find(({ checkpoint }) => checkpoint.pending[capture.id]
      && checkpoint.conflicts.length === 1 && checkpoint.conflicts[0].path.length === 1 && checkpoint.conflicts[0].path[0] === 'content');
    if (!comparison || !capture) return [];
    if (!capture.stillShown) throw decisionRequired();
    const generation = comparison.checkpoint.remoteCandidate?.metadata?.generation;
    return generation ? [{ note, requestId: capture.id, generation }] : [];
  });
}

const remoteDeleted = (record: EditorRecord) => {
  const candidate = record.checkpoint.remoteCandidate;
  return Boolean(candidate && (candidate.value === null || candidate.metadata?.deleted));
};

/**
 * Ask through the canonical engine reader, refusing offline/hidden reads. Use fresh:true
 * before retiring a local original: a unique request URL also prevents an older active
 * service worker from answering with a cached API response. Default readers retain their URL.
 */
export function useRemotePeek(options?: EngineReadOptions): ((resource: ResourceRef) => Promise<ResourceSnapshot>) | null {
  const { browser } = useContext(EngineContext) ?? idleEngine;
  const fresh = options?.fresh === true;
  return useMemo(() => browser ? (resource: ResourceRef) => (fresh ? browser.engine.peekRemote(resource, { fresh: true }) : browser.engine.peekRemote(resource)) : null, [browser, fresh]);
}

// The person took the stored version: a local, transient fact with no persistence or replay.
// Engine identity and owner scope observers; only a mounted subscriber for this resource hears it.
type StoredVersionTakenObserver = { owner: string; resource: ResourceRef; notify: () => void };
const storedVersionTakenObservers = new WeakMap<BrowserDataEngine['engine'], Set<StoredVersionTakenObserver>>();
function announceStoredVersionTaken(browser: BrowserDataEngine, owner: string, resource: ResourceRef) {
  for (const observer of [...storedVersionTakenObservers.get(browser.engine) ?? []]) {
    if (observer.owner !== owner || observer.resource.collection !== resource.collection || observer.resource.id !== resource.id) continue;
    try { observer.notify(); }
    catch (error) { logFailureOnce(error, 'DataEngine background operation failed'); }
  }
}

/** Hear when the person took the stored version for this resource in this engine/owner. */
export function useStoredVersionTaken() {
  const { browser, owner } = useContext(EngineContext) ?? idleEngine;
  return useCallback((resource: ResourceRef, notify: () => void) => {
    if (!browser || !owner) return () => undefined;
    let observers = storedVersionTakenObservers.get(browser.engine);
    if (!observers) { observers = new Set(); storedVersionTakenObservers.set(browser.engine, observers); }
    const observer = { owner, resource, notify };
    observers.add(observer);
    return () => { observers.delete(observer); };
  }, [browser, owner]);
}

export function useDocumentActions() {
  // Menus that offer these actions render in both deployments; without an engine they are not ready.
  const { browser, owner } = useContext(EngineContext) ?? idleEngine;
  const readOnlyReason = useReadOnlyReason();
  const actionOwner = useRef(owner); actionOwner.current = owner;
  /*
   * Opening an editor for one action changes nothing yet, so it may be abandoned; once the action
   * has run, its outcome must stay knowable and it is never raced. When the engine's storage goes
   * silent before the editor opens, the opening is cancelled — the action can never land later,
   * behind the person's back — and the menu hears why (BUG-20260927-engine-open-hangs-on-silent-device-storage).
   */
  const openFor = useCallback((resource: ResourceRef, editorId: string, options?: {
    creating?: boolean; actionOpening?: ExistingActionOpening; shownRecovery?: EditorRecord;
  }) => {
    if (!browser) throw new Error(ENGINE_NOT_READY);
    const cancellation = new AbortController();
    const openingOptions = { signal: cancellation.signal,
      ...(options?.shownRecovery && { shownRecovery: options.shownRecovery }),
      ...(options?.actionOpening && { actionOpening: options.actionOpening }) };
    const opening = options?.creating
      ? browser.engine.createEditor(resource, editorId, openingOptions)
      : browser.engine.openEditor(resource, editorId, openingOptions);
    let abandoned = false;
    void opening.then(editor => { if (abandoned) editor.close({ flush: false }); }, () => undefined);
    return untilStorageSilent(opening, () => { abandoned = true; cancellation.abort(); }, readOnlyReason(true));
  }, [browser, readOnlyReason]);
  /** The closed checkpoints of a document that wait for the person, if any. */
  /**
   * Every draft of a document that waits for the person — a screen editor's too. A one-shot
   * change opens on the document's local head, which still carries a refused draft; letting it
   * through would only build on the refused text and be refused in turn.
   */
  const waitingFor = useCallback(async (resource: ResourceRef) => {
    if (!browser) return [];
    const [records, journal] = await untilStorageSilent(Promise.all([browser.engine.listRecoverable(resource), browser.engine.listPending()]), () => undefined, readOnlyReason(true));
    return records.filter(({ record, answer }) => waitsForDecision(record, journal, answer));
  }, [browser, readOnlyReason]);
  const withEditor = useCallback(async <T,>(resource: ResourceRef, action: (editor: ManagedEditor) => Promise<T>, {
    creating = false, actionOpening, correctRefusal,
  }: { creating?: boolean; actionOpening?: ExistingActionOpening; correctRefusal?: (waiting: readonly EditorRecord[]) => Promise<T | null> } = {}): Promise<T> => {
    if (!browser || !owner) throw new Error(ENGINE_NOT_READY);
    // A document that waits for a decision takes no further one-shot change: each attempt
    // would only strand another checkpoint behind the answer (EngineConflictBanner asks first).
    if (!creating) {
      const applying = applyingDocumentChoices.get(browser)?.get(documentChoiceKey(owner, resource));
      // Allow a Save to follow a choice already made. An unanswered conflict still blocks it.
      if (applying) await applying.catch(() => undefined);
      if (actionOwner.current !== owner) throw new Error(EDITOR_CHANGED);
      const waiting = await waitingFor(resource);
      if (actionOwner.current !== owner) throw new Error(EDITOR_CHANGED);
      if (waiting.length) {
        const corrected = await correctRefusal?.(waiting.map(({ record }) => record));
        if (corrected != null) return corrected;
        throw decisionRequired();
      }
    }
    const opening = creating ? 'create' : actionOpening;
    const tracked = opening && tracksActionOpening(resource.collection, opening) ? opening : undefined;
    const editorId = tracked ? browser.editorId(resource, ACTION_SLOT, tracked) : browser.editorId(resource, ACTION_SLOT);
    const editor = await openFor(resource, editorId, { creating, actionOpening: tracked ? actionOpening : undefined }).catch(error => {
      if (!readRetirableActionEditor(editorId) || (error as { code?: string })?.code !== 'commit-editor-lease-unavailable'
        || actionOwner.current !== owner) throw error;
      const fallback = tracked === HARD_QUESTION_GROUP_TITLE_CAPABILITY
        ? browser.editorId(resource, ACTION_SLOT, tracked, true) : browser.editorId(resource, ACTION_SLOT);
      return openFor(resource, fallback, { creating });
    });
    try { return await action(editor); } finally { editor.close({ flush: false }); }
  }, [browser, owner, waitingFor, openFor]);
  return useMemo(() => ({
    owner,
    ready: Boolean(browser && owner),
    captureActionTime: () => owner && actionOwner.current === owner ? actionClock.capture(owner) : undefined,
    knownStudyNoteCreation: async (id: string) => {
      if (!browser || !owner || actionOwner.current !== owner) return false;
      const resource = { collection: 'studyNotes', id };
      const [saved, copies] = await untilStorageSilent(Promise.all([
        browser.engine.peekCached(resource), browser.engine.listRecoverable(resource),
      ]), () => undefined, readOnlyReason(true));
      return actionOwner.current === owner && (Boolean(saved?.value && saved.metadata && !saved.metadata.deleted)
        || copies.some(({ record }) => editorSlot(record.editorId) === 'study-note' && record.checkpoint.draft !== null));
    },
    listServiceOrderDraftLinks: async () => {
      if (!browser || !owner || actionOwner.current !== owner) return [];
      const copies = await untilStorageSilent(browser.engine.listServiceOrderDraftLinks(), () => undefined, readOnlyReason(true));
      return actionOwner.current === owner ? copies : [];
    },
    listStudyNoteCreations: async () => {
      if (!browser || !owner || actionOwner.current !== owner) return [];
      const records = await untilStorageSilent(browser.engine.listRecoverable(), () => undefined, readOnlyReason(true));
      if (actionOwner.current !== owner) return [];
      return records.flatMap(({ record }) => {
        const { confirmed, draft } = record.checkpoint;
        if (record.owner !== owner || editorSlot(record.editorId) !== 'study-note'
          || confirmed.resource.collection !== 'studyNotes' || confirmed.value || confirmed.metadata || !draft) return [];
        return [{ id: confirmed.resource.id, title: typeof draft.title === 'string' ? draft.title : '',
          content: typeof draft.content === 'string' ? draft.content : '',
          recordingSourceIds: Array.isArray(draft.recordingSourceIds) ? draft.recordingSourceIds.filter((id): id is string => typeof id === 'string') : [],
          dictationSourceIds: Array.isArray(draft.dictationSourceIds) ? draft.dictationSourceIds.filter((id): id is string => typeof id === 'string') : [] }];
      });
    },
    /** One user action, durably captured for every note or refused before changing any. */
    reshapeStudyAnalysis: async (edits: readonly StudyAnalysisWrite[]): Promise<void> => {
      if (!browser || !owner) throw new Error(ENGINE_NOT_READY);
      for (const edit of edits) if (edit.expected && (await waitingFor(edit.resource)).length) throw decisionRequired();
      if (actionOwner.current !== owner) throw new Error(EDITOR_CHANGED);
      return browser.engine.reshapeStudyAnalysis(edits);
    },
    findStudyAnalysisCreation: async (id: string) => {
      if (!browser || !owner || actionOwner.current !== owner) throw new Error(ENGINE_NOT_READY);
      return browser.engine.findStudyAnalysisCreation(id);
    },
    releaseStudyAnalysisCreation: async (sourceId: string, adoptedId: string) => {
      if (!browser || !owner || actionOwner.current !== owner) throw new Error(ENGINE_NOT_READY);
      return browser.engine.releaseStudyAnalysisCreation(sourceId, adoptedId);
    },
    transferStudyAnalysisCreation: async (sourceId: string, targetId: string, text: BookText) => {
      if (!browser || !owner || actionOwner.current !== owner) throw new Error(ENGINE_NOT_READY);
      if ((await waitingFor({ collection: 'studyNotes', id: targetId })).length) throw decisionRequired();
      return browser.engine.transferStudyAnalysisCreation(sourceId, targetId, text);
    },
    createHardQuestionWithGroup: (resource: ResourceRef, value: DocumentData, intent?: HardQuestionGroupIntent) => {
      if (!browser || !owner || actionOwner.current !== owner) throw new Error(ENGINE_NOT_READY);
      return browser.engine.createHardQuestionWithGroup(resource, value, intent);
    },
    reorderHardQuestionRows: (collection: HardQuestionRankCollection, changes: readonly HardQuestionRankChange[],
      witnesses: readonly HardQuestionRankWitness[], scope: HardQuestionRankScope | null) => {
      if (!browser || !owner || actionOwner.current !== owner) throw new Error(ENGINE_NOT_READY);
      return browser.engine.reorderHardQuestionRows(collection, changes, witnesses, scope);
    },
    /** A new document under a stable client ID; a retry with the same ID never creates a second one. */
    create: (resource: ResourceRef, value: DocumentData) => withEditor(resource, editor => editor.commit(() => value), { creating: true }),
    commit: (resource: ResourceRef, updater: (current: DocumentData | null) => DocumentData | null, action?: EditorCommitAction) =>
      withEditor(resource, editor => action ? editor.commit(updater, action) : editor.commit(updater),
        { actionOpening: action?.kind === HARD_QUESTION_GROUP_TITLE_CAPABILITY ? HARD_QUESTION_GROUP_TITLE_CAPABILITY
          : action?.kind === 'tag-color' || (!action && resource.collection === 'tags') ? 'tag-color' : 'update' }),
    openSourceNoteLinks: (resource: ResourceRef) => withEditor(resource, async editor =>
      editor.getSourceNoteLinkOpening?.() ?? sourceNoteLinkOpening(editor.getState().checkpoint)),
    saveSourceNoteLinks: (resource: ResourceRef, opening: SourceNoteLinkOpening, requested: string[], touched: readonly string[]) => {
      if (!owner || actionOwner.current !== owner) throw new Error(EDITOR_CHANGED);
      const selection = captureSourceNoteChoices(opening, requested, touched, actionClock.capture(owner) ?? null);
      return withEditor(resource, async editor => {
        await editor.commit(current => {
          if (!current) throw Object.assign(new Error('The sermon was deleted'), { code: 'decision-changed' });
          return projectSourceNoteChoices(current, selection.action.changes);
        }, { kind: 'sermon-source-note-links', selection });
        return sourceNoteLinkOpening(editor.getState().checkpoint);
      }, { actionOpening: 'sermon-source-note-links' });
    },
    remove: (resource: ResourceRef, matches?: (saved: ResourceSnapshot) => boolean) => withEditor(resource, editor => {
      // Opening the action editor can itself bring in a newer copy. Check the exact
      // baseline here, with no await between approval and the ordinary Delete.
      if (matches && matches(editor.getState().checkpoint.confirmed) !== true) {
        throw Object.assign(new Error('The shown record changed'), { code: 'decision-changed' });
      }
      return editor.remove();
    }, { actionOpening: 'delete' }),
    /** Resolves at local capture; its persistence promise follows only this complete request. */
    submit: (resource: ResourceRef, action: DocumentAction, options?: { captureScope?: string; action?: EditorCommitAction; noteContent?: StudyNoteContentCapture | null; noteContinuation?: NoteBodyContinuation }) => {
      const scope = options?.captureScope;
      const correction = action.kind === 'update' && resource.collection === 'studyNotes' && scope && !options?.action && browser
        ? async (waiting: readonly EditorRecord[]) => {
          const editorId = browser.editorId(resource, ACTION_SLOT);
          if (options?.noteContinuation) {
            const receipt = await browser.engine.continueRefusedNote(resource, editorId, scope, waiting, options.noteContinuation);
            if (receipt) return receipt;
          }
          return browser.engine.shortenRefusedNote(resource, editorId, scope, waiting, action.update, options?.noteContent);
        } : undefined;
      return withEditor(resource, editor => action.kind === 'delete'
        ? editor.removeWithReceipt(options)
        : editor.commitWithReceipt(action.kind === 'create' ? () => action.value : action.update, options),
      { creating: action.kind === 'create', actionOpening: action.kind === 'create' ? undefined : action.kind, correctRefusal: correction });
    },
    /**
     * Settle the answer the server gave to a document no screen has open — a conflict or a
     * refusal — without ever choosing for the person. "Mine" is allowed only when exactly one
     * checkpoint waits and the document still exists on the server: the engine gives no order
     * between several closed checkpoints of one document (their generations restart and tie),
     * so among several only "theirs" is possible, after the banner has shown every draft for
     * copying. "Theirs" retires exactly the waiting checkpoints; a refusal, which has no stored
     * version to accept, returns its draft to the confirmed copy. Queued work is never touched.
     * A reviewed scope pins modern request roots; their canonical cancellation projection needs no
     * reopened editor. Legacy direct commands still open only the exact shown checkpoint and check
     * it inside the controller queue. Omitted scope retains existing callers. Returns settled work.
     */
    resolve: async (resource: ResourceRef, choice: 'mine' | 'theirs', scope?: RecoveryChoiceScope,
      exactField = false, reviewedList?: EditorRecord): Promise<number> => {
      if (!browser || !owner) throw new Error(ENGINE_NOT_READY);
      // One-shot drafts only: a screen editor's draft of the same document is that screen's to settle.
      const comparedPlacement = scope?.records.some(({ owner: recordOwner, checkpoint }) => recordOwner === owner
        && checkpoint.confirmed.resource.id === resource.id && checkpoint.confirmed.resource.collection === resource.collection
        && (resource.collection === 'sermons' ? outlinePointPlacementComparison(checkpoint)
          : ['groups', 'councils'].includes(resource.collection) && checkpoint.serviceOrderPlacementComparison));
      const comparedSourceNotes = scope?.records.some(({ owner: recordOwner, checkpoint }) => recordOwner === owner
        && checkpoint.confirmed.resource.collection === 'sermons' && checkpoint.confirmed.resource.id === resource.id
        && sourceNoteLinkComparison(checkpoint));
      const comparedCommentText = exactField && resource.collection === 'studyNotes' && scope?.records.some(({ owner: recordOwner, checkpoint }) =>
        recordOwner === owner && checkpoint.confirmed.resource.id === resource.id && readReturnedCommentText(checkpoint));
      const placementTime = choice === 'mine' && (comparedCommentText || resource.collection === 'serviceOrders' || comparedPlacement || comparedSourceNotes || (exactField && ['prayerRequests', 'series', 'planTemplates', 'tags'].includes(resource.collection)))
        ? actionClock.capture(owner) ?? null : undefined;
      const key = documentChoiceKey(owner, resource);
      let applying = applyingDocumentChoices.get(browser);
      if (!applying) {
        applying = new Map();
        applyingDocumentChoices.set(browser, applying);
      }
      const applyChoice = async () => {
        const noteChoices = observeStudyNoteChoices(browser, key, scope);
        const publishStoredBody = noteChoices.length && choice === 'theirs'
          ? (snapshot: ResourceSnapshot) => {
            for (const { note, requestId, generation } of noteChoices) {
              if (snapshot.metadata?.generation === generation) note.useStored(requestId, snapshot);
            }
          } : undefined;
        if (actionOwner.current !== owner) throw new Error(EDITOR_CHANGED);
        let waiting = (await waitingFor(resource)).filter(({ record }) => isOneShotRecord(record));
        const fieldAnswer = (comparedSourceNotes && sourceNoteChoiceRecord(waiting))
          || (resource.collection === 'studyNotes' && exactField && commentPlaceChoiceRecord(waiting));
        const line = fieldAnswer ? undefined : actionLineRecord(waiting), sharedAnswer = fieldAnswer || line;
        if (sharedAnswer) waiting = [sharedAnswer];
        const shown = (record: EditorRecord) => scope?.records.find(expected => expected.owner === owner && expected.editorId === record.editorId
          && recoveryChoiceFingerprint([expected]) === recoveryChoiceFingerprint([record]));
        if (exactField && scope?.records.some(({ checkpoint }) => hasPrivateServiceOrderPosition(checkpoint))) {
          waiting = waiting.filter(({ record }) => hasPrivateServiceOrderPosition(record.checkpoint) && shown(record));
        }
        if (exactField && (!scope || waiting.length !== 1 || !shown(waiting[0].record))) throw Object.assign(
          new Error('The shown saved copy changed'), { code: 'decision-changed' });
        let taken = 0;
        if (!exactField && (scope?.records ?? waiting.map(({ record }) => record)).some(({ checkpoint }) => waitsForStudyNoteReferenceReview(checkpoint))) {
          throw Object.assign(new Error('Review the note references before deciding'), { code: 'decision-changed' });
        }
        if ((scope?.records ?? waiting.map(({ record }) => record)).some(({ checkpoint }) => waitsForHardQuestionExactReview(checkpoint))) {
          throw Object.assign(new Error('Open the editor to review the exact comparison'), { code: 'decision-changed' });
        }
        // A line is answered through its last copy, whichever version is taken: the later steps on other fields go on by themselves.
        if (scope && choice === 'theirs' && !exactField && !line) {
          // Modern copies settle through the same request-scoped projection as screen drafts.
          taken = reviewedList
            ? await browser.engine.takeStoredVersion(resource, scope.operationIds, publishStoredBody, reviewedList)
            : await browser.engine.takeStoredVersion(resource, scope.operationIds, publishStoredBody);
          // Only directly owned legacy commands still need an editor; never reopen cancelled modern work.
          waiting = waiting.filter(({ record }) => shown(record) && record.prepared
            && isDirectLegacyDocumentIntent(Object.keys(record.checkpoint.pending), record.prepared.operationId)
            && scope.operationIds.includes(record.prepared.operationId));
        }
        if (scope && choice === 'mine' && waiting.some(({ record }) => !shown(record))) throw Object.assign(
          new Error('The shown saved copy changed'), { code: 'decision-changed' });
        if (!waiting.length) return taken;
        if (choice === 'mine' && (waiting.length !== 1 || remoteDeleted(waiting[0].record))) {
          throw Object.assign(new Error('Only the stored version can be taken here'), { code: 'ambiguous-choice' });
        }
        for (const { record } of waiting) {
          const action = readRetirableActionEditor(record.editorId);
          const editor = await openFor(resource, record.editorId, action ? { shownRecovery: record } : undefined).catch(async error => {
            const templateName = resource.collection === 'planTemplates' && action?.opening === 'update';
            const expected = exactField && (action?.opening === 'tag-color' || templateName) && shown(record);
            if (!expected || (error as { code?: string })?.code !== 'commit-editor-lease-unavailable') throw error;
            await browser.engine.chooseClosedFieldVersion(resource, expected, choice, placementTime);
            return null;
          });
          if (!editor) continue;
          try {
            const place = commentPlaceChoiceOpening(record.checkpoint);
            const held = Object.keys(record.checkpoint.pending);
            const capturedByChoice = place && held.length > 0 && !isDirectLegacyDocumentIntent(held, record.prepared?.operationId);
            if (choice === 'mine') {
              const seen = comparedCommentText ? undefined : commentKindChoiceOpening(record.checkpoint);
              if (seen === null) throw Object.assign(new Error('The comment passage changed'), { code: 'comment-kind-place-changed' });
              const time = seen || place ? actionClock.capture(owner) ?? null : null;
              await editor.keepLocal(scope ? shown(record) : undefined, undefined, place ? time : placementTime);
              if (seen) await editor.commit(value => value, { kind: 'comment-kind', commentKind: { time, seen } });
              else if (place && !capturedByChoice) {
                await editor.commit(value => value, { kind: 'comment-place', commentPlace: { time, seen: place, reviewed: true } });
              } else if (!capturedByChoice && !comparedSourceNotes) {
                const { checkpoint } = editor.getState();
                if (checkpoint.dirty && !Object.keys(checkpoint.pending).length) await editor.save();
              }
              continue;
            }
            await editor.acceptRemote(scope ? shown(record) : undefined);
            if (comparedSourceNotes || capturedByChoice) continue;
            const { checkpoint } = editor.getState();
            if (exactField) publishStoredBody?.(checkpoint.confirmed);
            if (Object.keys(checkpoint.pending).length) continue;
            if (exactField && hasPrivateServiceOrderPosition(record.checkpoint)) {
              if (checkpoint.dirty && !checkpoint.conflicts.length && !hasPrivateServiceOrderPosition(checkpoint)) await editor.save();
              continue;
            }
            if (checkpoint.dirty && exactField && (readReturnedCommentText(record.checkpoint) || documentTagComparison(record.checkpoint) || studyNoteReferenceComparison(record.checkpoint) || studyNoteFieldsComparison(record.checkpoint) || commentKindComparison(record.checkpoint) || commentPlaceComparison(record.checkpoint) || ['body', 'title', 'scriptureRefs'].includes(serviceStepConflict(record.checkpoint)?.field ?? '')
              || record.checkpoint.serviceOrderPlacementComparison)) await editor.save();
            else if (checkpoint.dirty) await editor.edit(checkpoint.confirmed.value);
          } finally { editor.close({ flush: false }); }
        }
        return taken + waiting.length;
      };
      const previous = applying.get(key);
      const settling = (previous ?? Promise.resolve(0)).catch(() => undefined).then(applyChoice);
      applying.set(key, settling);
      try {
        const settled = await settling;
        // Only a completed «take the stored version» lets an open page replace its text (useStoredVersionTaken).
        if (choice === 'theirs') announceStoredVersionTaken(browser, owner, resource);
        return settled;
      } finally { if (applying.get(key) === settling) applying.delete(key); }
    },
  }), [browser, owner, withEditor, waitingFor, openFor, readOnlyReason]);
}

/** Capture a whole topic, leaving its visible documents in place while the action is queued. */
export function useOccasionTopicDeletion() {
  const { browser, owner } = useContext(EngineContext) ?? idleEngine;
  const identity = useMemo(() => ({ browser, owner }), [browser, owner]);
  const current = useRef(identity); current.current = identity;
  return useCallback(async (id: string, shownName: string, places: readonly OccasionPlaceDeletionTarget[]) => {
    if (!browser || !owner || current.current !== identity) throw new Error(ENGINE_NOT_READY);
    await browser.engine.removeOccasionTopic(id, shownName, places);
    if (current.current !== identity) throw new Error(EDITOR_CHANGED);
  }, [browser, owner, identity]);
}

/** Capability actions capture through the engine; callers never construct tokens or wire commands. */
export function useShareCapabilityActions() {
  const { browser, owner } = useContext(EngineContext) ?? idleEngine;
  const identity = useMemo(() => ({ browser, owner }), [browser, owner]);
  const current = useRef(identity); current.current = identity;
  const [observed, setObserved] = useState<{ identity: typeof identity; entries: JournalEntry[] } | null>(null);
  useEffect(() => {
    if (!browser || !owner) return;
    let active = true, version = 0;
    const receive = () => {
      version += 1;
      if (active && current.current === identity) setObserved({ identity, entries: browser.engine.getPending() });
    };
    const stop = browser.engine.subscribePending(receive); receive();
    const initial = version;
    void browser.engine.listPending().then(entries => {
      if (active && current.current === identity && version === initial) setObserved({ identity, entries });
    }, error => { if (active && current.current === identity) browser.engine.reportFailure(error, { collection: 'studyNoteShareLinks' }); });
    return () => { active = false; stop(); };
  }, [browser, owner, identity]);
  const actions = useMemo(() => (observed?.identity === identity ? observed.entries : []).flatMap(entry => {
    if (entry.command.owner !== owner || entry.command.resource.collection !== 'studyNoteShareLinks' || entry.command.kind !== 'relation') return [];
    const command = entry.command;
    if (command.relation !== 'share-link-create' && command.relation !== 'share-link-revoke') return [];
    return [{ id: command.operationId, kind: command.relation === 'share-link-create' ? 'create' as const : 'revoke' as const,
      targetId: command.relation === 'share-link-create' ? command.note.id : command.resource.id, state: shownDeliveryState(entry),
      ...(entry.result?.kind === 'refused' ? { code: entry.result.code } : {}) }];
  }), [observed, identity, owner]);
  const run = useCallback(async (action: (engine: BrowserDataEngine['engine']) => Promise<void>) => {
    if (!browser || !owner || current.current !== identity) throw new Error(ENGINE_NOT_READY);
    await action(browser.engine);
    if (current.current !== identity) throw new Error(EDITOR_CHANGED);
  }, [browser, owner, identity]);
  return useMemo(() => ({ ready: Boolean(browser && owner), actions,
    create: (noteId: string, locale: AppLocale, observed?: ResourceSnapshot | null, replaces?: string) => run(engine =>
      observed === undefined ? engine.createShareLink(noteId, locale) : engine.createShareLink(noteId, locale, observed, replaces)),
    revoke: (linkId: string) => run(engine => engine.revokeShareLink(linkId)),
    retry: (operationId: string) => run(engine => engine.retryShareCapability(operationId)),
  }), [browser, owner, actions, run]);
}

/** Owner-scoped recovery for whole passage actions, driven by the shared journal/request signal. */
export function useAnalysisReshapeActions() {
  const { browser, owner } = useContext(EngineContext) ?? idleEngine;
  const { t } = useTranslation();
  const identity = useMemo(() => ({ browser, owner }), [browser, owner]);
  const current = useRef(identity); current.current = identity;
  const [revision, setRevision] = useState(0);
  type Item = Awaited<ReturnType<BrowserDataEngine['engine']['listAnalysisReshapes']>>[number];
  const [state, setState] = useState<{ identity: typeof identity; items: Item[]; error: unknown } | null>(null);
  useEffect(() => {
    if (!browser || !owner) return;
    let active = true, sequence = 0;
    const refresh = () => {
      const request = ++sequence;
      void browser.engine.listAnalysisReshapes().then(items => {
        if (active && current.current === identity && request === sequence) setState({ identity, items, error: null });
      }, error => {
        if (active && current.current === identity && request === sequence) setState(previous => ({ identity,
          items: previous?.identity === identity ? previous.items : [], error }));
      });
    };
    const stop = browser.engine.subscribeSavedWork(refresh, { actionRecovery: true }); refresh();
    return () => { active = false; stop(); };
  }, [browser, owner, identity, revision]);
  const run = async (operation: () => Promise<void>) => {
    if (!browser || !owner || current.current !== identity) throw new Error(EDITOR_CHANGED);
    try { await operation(); }
    catch (error) {
      if (current.current === identity) setState(previous => ({ identity, items: previous?.identity === identity ? previous.items : [], error }));
      throw error;
    }
  };
  const shown = state?.identity === identity ? state : null;
  const error = shown?.error ? sayFailure(refusalWords(shown.error, 'common.saveError'), t) : null;
  const retry = () => run(() => browser!.engine.retry()).finally(() => { if (current.current === identity) setRevision(value => value + 1); });
  return { error, retry, actions: (shown?.items ?? []).map(item => ({ ...item, durable: true, error, phase: 'submitted' as const,
    retry, discard: () => run(() => browser!.engine.discardAnalysisReshape(item.id)),
  })) };
}

/**
 * For readers that exist in both deployments. A document editor keeps the strict boundary — a
 * missing provider there is a mistake — but a collection read from a screen that also runs
 * without the engine is an absence of rows, not a programming error.
 */
const idleEngine: EngineContextValue = { browser: null, owner: null, failures: NO_FAILURES };

/** A page shown without an account (`utils/guestVisit.ts`): its data hooks answer with nothing, and no engine is ever made. */
export function WithoutDataEngine({ children }: { children: ReactNode }) {
  return <EngineContext.Provider value={idleEngine}>{children}</EngineContext.Provider>;
}

/*
 * A BACKGROUND FAILURE EXPLAINS ONLY A WAIT IT HAPPENED DURING
 * (BUG-20260927-engine-background-error-sticks-on-every-screen).
 *
 * The engine reports failures of its background work — a list read, delivery preparation — with no
 * address. Handed to every screen, the last one stood as a red developer sentence over screens it
 * had nothing to do with, and pages read it as "could not load" and hid what they already showed.
 * It may only explain a screen that has nothing to show and began waiting before it happened; a
 * screen with content, or one that started waiting after it, is not told, and the one that is
 * told reads a sentence in words, not the engine's. A list's own failure still reaches that list
 * through its own state.
 */
function useBackgroundFailure(waitIdentity: object | null, address: FailureAddress | null): string | null {
  const { t } = useTranslation();
  const { failures } = useContext(EngineContext) ?? idleEngine;
  // Its own address and failures about nothing in particular; another document's or list's never
  // explain this wait (BUG-20261003-background-failure-without-address).
  const failureCount = address ? (failures[failureKey(address)] ?? 0) + (failures[ANY_ADDRESS] ?? 0) : 0;
  const [since, setSince] = useState<{ identity: object; count: number } | null>(null);
  const latestCount = useRef(failureCount);
  latestCount.current = failureCount;
  useEffect(() => {
    if (waitIdentity) setSince({ identity: waitIdentity, count: latestCount.current });
  }, [waitIdentity]);
  return waitIdentity && since?.identity === waitIdentity && failureCount > since.count
    ? t(BACKGROUND_FAILED)
    : null;
}

/** Explicit semantic actions over an engine-owned pinned stage; no feature queue or ancestry. */
export function useDataMembership() {
  const { browser, owner } = useContext(EngineContext) ?? idleEngine;
  const readOnlyReason = useReadOnlyReason();
  const say = useSayFailure();
  const identity = useMemo(() => ({ browser, owner }), [browser, owner]);
  const latest = useRef<object>(identity); latest.current = identity;
  const current = useRef<{ identity: object; scope: MembershipScope; scopeId: string; stop: () => void } | null>(null);
  const reviewing = useRef<MembershipScope | null>(null);
  const opening = useRef<{ identity: object; promise: Promise<void> } | null>(null);
  const [stored, setStored] = useState<{ identity: object; state: ReturnType<MembershipScope['getState']> } | null>(null);
  const [failure, setFailure] = useState<{ identity: object; words: FailureWords } | null>(null);
  const [delivery, setDelivery] = useState<{ identity: object; scopeId: string; state: MembershipDelivery } | null>(null);
  const refreshVersion = useRef(0);
  const [recoveryVersion, setRecoveryVersion] = useState(0);
  const active = useCallback(() => {
    if (latest.current !== identity || !browser || !owner) throw new Error(EDITOR_CHANGED);
    return browser.engine;
  }, [browser, owner, identity]);
  const refresh = useCallback(() => {
    const held = current.current;
    if (held?.identity !== identity || latest.current !== identity || reviewing.current === held.scope) return;
    const version = ++refreshVersion.current;
    setStored({ identity, state: held.scope.getState() });
    void browser!.engine.membershipDelivery(held.scopeId).then(state => {
      if (latest.current === identity && current.current === held && version === refreshVersion.current) setDelivery({ identity, scopeId: held.scopeId, state });
    }).catch(error => {
      if (latest.current === identity && current.current === held && version === refreshVersion.current) {
        setDelivery(null); setFailure({ identity, words: failureWords(error, DOCUMENT_FAILED) });
      }
    });
  }, [browser, identity]);
  const run = useCallback(async <T,>(action: () => Promise<T>): Promise<T> => {
    active(); setFailure(null);
    try { const result = await action(); active(); refresh(); return result; }
    catch (error) { if (latest.current === identity) setFailure({ identity, words: refusalWords(error, DOCUMENT_FAILED) }); throw error; }
  }, [active, identity, refresh]);
  const begin = useCallback((sourceId?: string, creation?: { collection: 'sermons' | 'groups'; value: DocumentData; requestedSeriesId?: string }): Promise<void> => {
    if (opening.current?.identity === identity) return opening.current.promise;
    if (current.current?.identity === identity) return Promise.reject(new Error('Close the current membership stage first'));
    const engine = active();
    const promise = run(async () => {
      // Opening a stage reads the engine's storage; when it is silent the dialog says so instead of
      // spinning, and a stage that opens later is released at once rather than held behind the
      // person's back (BUG-20260927-engine-open-hangs-on-silent-device-storage). A creation stage
      // keeps waiting: releasing it keeps its record, so an abandoned one would come back later
      // as unfinished work the person was told had been refused.
      let abandoned = false;
      const acquiring = sourceId ? engine.recoverMembership(sourceId, { exclusive: true })
        : creation ? null : engine.beginMembership();
      if (acquiring) void acquiring.then(opened => { if (abandoned) engine.releaseMembership(opened.getState().record.scopeId); }, () => undefined);
      const scope = acquiring ? await untilStorageSilent(acquiring, () => { abandoned = true; }, readOnlyReason(true))
        : await engine.beginMemberCreation(creation!.collection, creation!.value, creation!.requestedSeriesId);
      if (latest.current !== identity) { engine.releaseMembership(scope.getState().record.scopeId); throw new Error(EDITOR_CHANGED); }
      current.current = { identity, scope, scopeId: scope.getState().record.scopeId, stop: scope.subscribe(refresh) }; refresh();
    });
    opening.current = { identity, promise };
    void promise.finally(() => { if (opening.current?.promise === promise) opening.current = null; }).catch(() => undefined);
    return promise;
  }, [active, identity, refresh, run, readOnlyReason]);
  const required = useCallback(() => {
    active(); if (current.current?.identity !== identity) throw new Error('Open membership editing first'); return current.current.scope;
  }, [active, identity]);
  const dismiss = useCallback(() => {
    active(); const held = current.current;
    if (held?.identity === identity) { held.stop(); browser!.engine.releaseMembership(held.scopeId); current.current = null; }
    setStored(null); setFailure(null); setDelivery(null);
  }, [active, browser, identity]);
  useEffect(() => {
    latest.current = identity;
    const stopDelivery = browser && owner ? browser.engine.subscribeMembership(() => {
      if (latest.current !== identity) return;
      setRecoveryVersion(version => version + 1); refresh();
    }) : () => undefined;
    return () => {
      stopDelivery();
      if (latest.current === identity) latest.current = {};
      const held = current.current;
      if (held?.identity === identity) {
        held.stop();
        // The owner may already have changed. The old engine still owns its cleanup.
        try { browser?.engine.releaseMembership(held.scopeId); } catch { /* Owner disposal already closed the stage. */ }
        current.current = null;
      }
    };
  }, [browser, owner, identity, refresh]);
  const review = (open: (engine: ReturnType<typeof active>, scopeId: string) => Promise<MembershipScope>) => run(async () => {
    const engine = active(), previous = required();
    reviewing.current = previous;
    try {
      const scope = await open(engine, previous.getState().record.scopeId);
      if (latest.current !== identity) {
        engine.releaseMembership(scope.getState().record.scopeId);
        throw new Error(EDITOR_CHANGED);
      }
      current.current?.stop();
      current.current = { identity, scope, scopeId: scope.getState().record.scopeId, stop: scope.subscribe(refresh) };
      refresh();
    } finally {
      if (reviewing.current === previous) reviewing.current = null;
    }
  });
  const state = stored?.identity === identity ? stored.state : null;
  const errorWords = failure?.identity === identity ? failure.words : null;
  const currentDelivery = delivery?.identity === identity && delivery.scopeId === state?.record.scopeId ? delivery.state : null;
  return {
    ready: Boolean(browser && owner), error: errorWords ? say(errorWords) : null, errorWords,
    refusalReasonKey: state?.record.action ? seriesMembershipRefusalReason(currentDelivery) : undefined,
    values: state?.values ?? [], phase: state?.record.phase ?? null, durable: state?.durable ?? false,
    action: state?.record.action ?? null, scopeId: state?.record.scopeId ?? null,
    creation: state?.record.creation ?? null,
    recoveryIdentity: identity as object, recoveryVersion,
    delivery: currentDelivery,
    begin: () => begin(), recover: (scopeId: string) => begin(scopeId), dismiss,
    beginCreate: (collection: 'sermons' | 'groups', value: DocumentData, requestedSeriesId?: string) => begin(undefined, { collection, value, requestedSeriesId }),
    openSeries: () => run(() => active().openCreationSeries(required().getState().record.scopeId)),
    updateCreation: (updater: (value: DocumentData) => DocumentData) => run(async () => {
      const scope = required(), creation = scope.getState().record.creation;
      if (!creation) throw new Error('Open a creation stage first');
      await scope.updateCreation(updater(creation.value));
    }),
    update: (action: MembershipAction | null, movedItemId?: string) => run(() => required().update(action, movedItemId)),
    restoreAssignment: (member: MembershipRef, selection: SeriesHistorySelection | null) => run(() => required().restoreAssignment(member, selection)),
    keepAssignment: (compared: readonly SeriesMembershipComparison[]) => run(async () => {
      await active().keepMembership(required().getState().record.scopeId, compared);
      dismiss();
    }),
    reviewAssignment: (compared: readonly SeriesMembershipComparison[]) => review((engine, scopeId) => engine.reviewMembership(scopeId, compared)),
    reviewReorder: (compared: SeriesReorderComparison) => review((engine, scopeId) => engine.reviewSeriesReorder(scopeId, compared)),
    keepReorder: (compared: SeriesReorderComparison) => run(async () => {
      await active().keepSeriesReorder(required().getState().record.scopeId, compared);
      dismiss();
    }),
    save: () => run(() => required().save((owner && actionClock.capture(owner)) || null)), cancel: () => run(async () => { await required().cancel(); dismiss(); }),
    retry: () => run(() => active().retryMembership(required().getState().record.scopeId)),
    discard: () => run(async () => { await active().discardMembership(required().getState().record.scopeId); dismiss(); }),
    listRecoverable: (options?: { closedOnly?: boolean }) => run(() => active().listMembershipRecovery(options)),
    listRecoveryChoices: () => run(() => active().listMembershipRecoveryChoices()),
    discardRecovery: (source: MembershipScopeRecord) => run(() => active().discardMembershipRecovery(source)),
    serverCheckKey: (source: MembershipScopeRecord) => active().membershipServerCheckKey(source),
    /** Whether the server already holds this leftover; a doubt answers no (BUG-20261202-settled-series-action-still-offered). */
    serverHolds: (scopeId: string) => active().membershipServerHolds(scopeId),
    keepServer: (scopeId: string) => run(() => active().keepServerMembership(scopeId)),
  };
}

/** A feature may present its own expected question; storage and lifecycle failures still surface. */
export function captureCouncilTopicPlacement(...args: Parameters<typeof captureCouncilPlacement>) { return captureCouncilPlacement(...args); }
export function projectCapturedCouncilTopic(...args: Parameters<typeof projectCouncilPlacement>) { return projectCouncilPlacement(...args); }
export function captureGroupStepPlacement(...args: Parameters<typeof captureGroupPlacement>) { return captureGroupPlacement(...args); }
export function projectCapturedGroupStep(...args: Parameters<typeof projectGroupPlacement>) { return projectGroupPlacement(...args); }

export interface DocumentUpdateOptions {
  handlesRefusal?: (failure: unknown) => boolean;
  retainSermonOutlineReview?: (failure: unknown) => SermonOutlineReviewInput | undefined;
  storeOutlineAddition?: true;
  storeStructureChange?: true;
  /** A blank creation may be dropped while it still has no captured request. */
  blankBeforeCreation?: (draft: DocumentData) => boolean;
  action?: 'group-title' | 'group-status' | 'group-description' | 'council-title' | 'council-date'
    | ExegeticalPointEdit | { kind: RowFieldActionKind; rowId: string } | { kind: 'thought-lock' | 'thought-placement'; rowIds: readonly string[] }
    | { kind: 'outline-title'; opening: OutlineTitleOpening } | { kind: 'study-note-field'; field: import('./documentFieldAction').StudyNoteTimedField; opening: string; saveImmediately?: true }
    | { kind: 'comment-kind' } | { kind: 'comment-place' }
    | { kind: 'service-order-input'; input: ServiceOrderInput };
}

interface DocumentOptions {
  slot?: string;
  create?: boolean;
  /** A caller can explicitly open a parked document at its original resource address. */
  recoverySourceId?: string;
  autoSave?: boolean;
  /**
   * The screen can show this document for reading only: while device storage is silent it gets a
   * copy in `data` with `readOnly` set, and must offer no edit it could not keep. Screens without
   * a read-only form keep waiting, as they always did — an editable page over a copy that cannot
   * be saved would lose what the person types.
   */
  readOnlyCopy?: boolean;
  /** Only delivery is delayed; editor.edit persists each draft immediately. */
  autoSaveDelayMs?: number;
}
const DocumentContext = createContext<{
  resource: ResourceRef;
  create: boolean;
  value: ReturnType<typeof useIsolatedDataDocument>;
} | null>(null);

/** One document editor for a whole workspace. Child fields share its baseline,
 * draft, journal and recovery state; this provider owns the autosave policy.
 */
export function DataDocumentProvider({ resource, options, children }: {
  resource: ResourceRef;
  options?: DocumentOptions;
  children: ReactNode;
}) {
  const document = useIsolatedDataDocument(resource, options);
  return <SyncOutletProvider><DocumentContext.Provider value={{ resource, create: options?.create ?? false, value: document }}>{children}</DocumentContext.Provider></SyncOutletProvider>;
}

/**
 * The phases of a document's form a change may be laid on (`commit`). Any other — a choice waiting for the person, a failed
 * save, a deleted document — could sweep a new change away with the draft it replaces, or never keep it (Bible marks,
 * 2026-10-16). One set for every screen that commits changes in quick succession.
 */
export const PHASES_TAKING_CHANGES: ReadonlySet<string> = new Set(['saved', 'draft', 'savingLocally', 'queued', 'sending', 'unknown', 'remoteChanged']);

/** Reuse a workspace editor when present; unrelated resources remain independent. */
export function useDataDocument(resource: ResourceRef | null, options: DocumentOptions = {}) {
  const shared = useContext(DocumentContext);
  const matching = Boolean(resource && shared && resource.collection === shared.resource.collection
    && resource.id === shared.resource.id && Boolean(options.create) === shared.create);
  const isolated = useIsolatedDataDocument(matching ? null : resource, options);
  return matching ? shared!.value : isolated;
}
function editorSync(editor: ManagedEditor) {
  const state = editor.getState();
  return { state, status: describeSync(state, editor.getObservation(), editor.getDelivery()) };
}

interface OpenEditor {
  identity: object;
  owner: string;
  browser: BrowserDataEngine;
  key: string;
  editor: ManagedEditor;
  state: EditorState;
  status: SyncStatus;
  presence: RecordPresence;
  actions: ReturnType<ManagedEditor['getActions']>;
}
interface RecoveryRequest {
  base: object;
  sourceId: string;
  shownRecovery?: EditorRecord;
  broughtBackAt: ActionTime | null;
  editorId: string;
  resolve: () => void;
  reject: (error: Error) => void;
}
const aborted = () => Object.assign(new Error('Editor recovery was cancelled'), { name: 'AbortError' });

/** One UI contract: durable draft, observed value, delivery and conflict choices. */
function useIsolatedDataDocument(resource: ResourceRef | null, { slot = 'default', create = false, autoSave = true, autoSaveDelayMs = 750, readOnlyCopy = false, recoverySourceId }: DocumentOptions = {}) {
  // The app-wide banner answers drafts under this slot; a screen editor there would be settled behind its back.
  if (slot === ACTION_SLOT) throw new Error(`The "${ACTION_SLOT}" slot is reserved for one-shot actions`);
  const { browser, owner } = useDataEngine();
  const readOnlyReason = useReadOnlyReason();
  const say = useSayFailure();
  const collection = resource?.collection ?? null, id = resource?.id ?? null;
  const key = JSON.stringify([collection, id, slot, create, recoverySourceId]);
  const [opened, setOpened] = useState<OpenEditor | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [outlineReviewVersion, setOutlineReviewVersion] = useState(0);
  const [discardVersion, setDiscardVersion] = useState(0);
  const base = useMemo(() => ({ owner, key, browser }), [owner, key, browser]);
  const [selection, setSelection] = useState<RecoveryRequest | null>(null);
  const requestedRecovery = useRef<RecoveryRequest | null>(null);
  const recovery = selection?.base === base ? selection : null;
  const identity = useMemo(() => ({ base, attempt, recovery }), [base, attempt, recovery]);
  const [failure, setFailure] = useState<{ identity: object; words: FailureWords; closing?: DocumentData } | null>(null);
  const observedFailure = failure && (failure.identity === identity
    || (failure.identity === base && opened?.identity === identity)) ? failure : null;
  const error = say(observedFailure?.words);
  /** Hold a failure for the screen as words: `read` for a failed read, `refused` for a refused action; null clears it. */
  const setError = useCallback((failure: unknown, kind: 'read' | 'refused' = 'refused') => {
    setFailure(failure === null ? null : { identity, words: (kind === 'read' ? failureWords : refusalWords)(failure, DOCUMENT_FAILED) });
  }, [identity]);
  const mounted = useRef(false);
  // Read when the editor closes, not when it opened: whether leaving may send what was typed.
  const autoSaveRef = useRef(autoSave);
  autoSaveRef.current = autoSave;
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; requestedRecovery.current?.reject(aborted()); }; }, []);
  useEffect(() => () => { if (requestedRecovery.current?.base === base) requestedRecovery.current.reject(aborted()); }, [base]);
  const scope = useRef(identity);
  scope.current = identity;
  useEffect(() => {
    if (!browser || !owner || !collection || !id) return;
    let active = true;
    let editor: ManagedEditor | undefined;
    let stop: (() => void) | undefined, stopWaiting: (() => void) | undefined;
    const ref = { collection, id };
    const editorId = recovery?.editorId ?? browser.editorId(ref, slot);
    const cancellation = new AbortController();
    setFailure(previous => previous?.identity === base && !recovery ? previous : null);
    const editorOptions = { signal: cancellation.signal, autoSaveOnResume: autoSaveRef.current,
      ...(recovery && { broughtBackAt: recovery.broughtBackAt, ...(recovery.shownRecovery && { shownRecovery: recovery.shownRecovery }) }) };
    const sourceId = recovery?.sourceId ?? recoverySourceId;
    const opening = sourceId ? browser.engine.recoverEditor(ref, editorId, sourceId, editorOptions) : create
      ? browser.engine.createEditor(ref, editorId, editorOptions)
      : browser.engine.openEditor(ref, editorId, editorOptions);
    void opening.then(value => {
      if (!active) { value.dispose(); return; }
      editor = value;
      const publish = () => {
        if (!active) return;
        try {
          setOpened({ identity, owner, key, browser, editor: value, ...editorSync(value),
            presence: value.getPresence?.() ?? UNKNOWN_RECORD_PRESENCE, actions: value.getActions?.() ?? [] });
        } catch (failure) { setError(failure, 'read'); }
      };
      stop = value.subscribe(publish);
      publish();
      recovery?.resolve();
    // Recovering a draft is the person's action; its refusal may explain itself ("no longer exists").
    }).catch(failure => {
      recovery?.reject(failure);
      if (!active) return;
      const code = (failure as { code?: unknown } | null)?.code;
      if (recovery && code === 'fresh-read-required') {
        // Keep the explanation with the regular workspace that is about to reopen.
        setFailure({ identity: base, words: refusalWords(failure, DOCUMENT_FAILED) });
        setSelection(null);
        return;
      }
      if (recovery && (code === 'draft-done' || code === 'draft-gone' || (recovery.shownRecovery && code === 'decision-changed'))) {
        setSelection(null);
        return;
      }
      // An ordinary opening remains pending while the tab cannot read. Once it can, try again.
      // Recovering a draft is the person's action and still reports its own refusal.
      if (!sourceId && needsConnection(failure)) {
        stopWaiting = browser.engine.onceReachable(() => { if (active) setAttempt(value => value + 1); });
        return;
      }
      // A refused closing Save keeps this opening behind it. Only that exact screen's frozen
      // draft may appear, for reading only. A retry still goes through the original handoff.
      const closing = !sourceId && !create && readOnlyCopy && browser.engine.peekClosingDraft?.(ref, slot);
      if (closing) setFailure({ identity, closing, words: { key: 'dataSync.readOnly.pending' } });
      else setError(failure, sourceId ? 'refused' : 'read');
    });
    // Leaving the screen is a moment to save, not to forget (BUG-20260919-engine-leaving-strands-last-edit):
    // with autosave, whatever the debounce had not sent yet becomes a durable request as the editor closes.
    return () => { active = false; cancellation.abort(); recovery?.reject(aborted()); stop?.(); stopWaiting?.(); editor?.close({ flush: autoSaveRef.current }); };
  }, [browser, owner, collection, id, slot, create, key, attempt, setError, base, identity, recovery, recoverySourceId, readOnlyCopy]);

  // Owner and resource identity gate rendering before effect cleanup can run.
  const current = opened?.identity === identity ? opened : null;
  const sermonGeneration = scratchGeneration(owner, current?.state.checkpoint.confirmed);
  const additions = useMemo(() => owner && id && sermonGeneration
    ? browser?.engine.scratchAdditions?.(id, sermonGeneration) : undefined, [browser, owner, id, sermonGeneration]);
  const backgroundFailure = useBackgroundFailure(browser && owner && collection && id ? identity : null, collection && id ? { collection, id } : null);

  /*
   * AN OPENING THAT DOES NOT ANSWER IS NOT WAITED ON IN FRONT OF THE PERSON
   * (BUG-20260927-engine-open-hangs-on-silent-device-storage). Opening reads the editor's storage
   * first; when that storage is silent the opening hangs with neither result nor error, and the
   * council stayed a skeleton for half an hour at the meeting it was prepared for. A screen that
   * can show the document read-only (`readOnlyCopy`) gets, while that storage is silent, a copy
   * that needs no editor storage — the server's, or this device's confirmed one when the server
   * cannot be asked. The opening keeps running: when storage answers, the editor replaces the
   * copy and editing comes back by itself. The copy is keyed by the document, not the attempt, so
   * "retry" does not blank the screen, and it is forgotten once an editor opens.
   */
  const [copied, setCopied] = useState<{ base: object; snapshot: ResourceSnapshot; source: 'device' | 'server' } | null>(null);
  // The two looks are independent: the device copy lives in a store that may itself be silent,
  // and a device look that never answers must not stop the server from being asked again.
  // Both are stamped with the document they look for, so moving to another document neither waits
  // behind the previous one's look nor lets its late answer through.
  const lookingDevice = useRef<object | null>(null), lookingServer = useRef<object | null>(null);
  const editorOpen = useRef(false), latestBase = useRef(base);
  editorOpen.current = Boolean(current);
  latestBase.current = base;
  const waitingForEditor = Boolean(readOnlyCopy && browser && owner && collection && id && !create && !current && !error);
  const hasCopy = copied?.base === base;
  const hasServerCopy = hasCopy && copied!.source === 'server';
  useLookWhileSilent(waitingForEditor && !hasServerCopy, OPENING_STORAGE, () => {
    if (!browser || !collection || !id) return;
    const ref = { collection, id }, forBase = base;
    const offer = (snapshot: ResourceSnapshot | undefined, source: 'device' | 'server') => {
      // A look that answers after the editor opened, or for a document no longer on the screen, is old news.
      if (editorOpen.current || latestBase.current !== forBase) return;
      // An empty copy tells a reader nothing true: the document may exist only in this device's
      // silent storage, not yet delivered. Waiting is honest; "not found" would not be.
      if (!snapshot || snapshot.value === null) return;
      // The server's copy is the newest truth; the device's only fills the gap until it answers.
      setCopied(previous => previous?.base === forBase && previous.source === 'server' && source === 'device' ? previous : { base: forBase, snapshot, source });
    };
    // The device copy does not change while its store is silent: once one is on the screen, only the server is asked.
    if (!hasCopy && lookingDevice.current !== forBase) {
      lookingDevice.current = forBase;
      void browser.engine.peekCached(ref).then(snapshot => offer(snapshot, 'device'), () => undefined)
        .finally(() => { if (lookingDevice.current === forBase) lookingDevice.current = null; });
    }
    if (lookingServer.current !== forBase) {
      lookingServer.current = forBase;
      void browser.engine.peekRemote(ref).then(snapshot => offer(snapshot, 'server'), () => undefined)
        .finally(() => { if (lookingServer.current === forBase) lookingServer.current = null; });
    }
  });
  useEffect(() => { if (current) setCopied(null); }, [current]);
  // Only while the screen still asks for it: a view that switches to editing must not inherit it.
  const closing = readOnlyCopy && !current ? observedFailure?.closing : undefined;
  const copy = readOnlyCopy && !current && !closing && copied?.base === base ? copied : null;
  const editorError = current?.state.error ?? null, editorErrorCode = current?.state.errorCode ?? undefined;
  const editorRefusal = editorError === null ? null
    : say(refusalWords(Object.assign(new Error(editorError), { code: editorErrorCode }), DOCUMENT_FAILED));
  const isCurrent = useCallback(() => mounted.current && scope.current === identity, [identity]);
  const run = useCallback(async <T,>(action: (editor: ManagedEditor) => Promise<T>, options?: { allowClosedReceipt?: true; reportsOwnRefusal?: true }): Promise<T> => {
    if (!isCurrent()) throw new Error(EDITOR_CHANGED);
    if (closing) throw readOnlyError('dataSync.readOnly.pending');
    if (!current) throw copy ? readOnlyError(readOnlyReasonKey()) : new Error('The editor is not ready');
    try {
      const result = await action(current.editor);
      if (isCurrent()) setError(null);
      else if (!options?.allowClosedReceipt) throw new Error(EDITOR_CHANGED);
      return result;
    } catch (failure) {
      if (isCurrent() && !options?.reportsOwnRefusal) {
        // The controller already publishes an unwritten edit's refusal. A duplicate in this
        // hook would outlive a successful background retry, leaving Retry over a saved edit.
        const state = current.editor.getState();
        const mirrored = !state.durable && failure instanceof Error && state.error === failure.message;
        setError(mirrored ? null : failure);
      }
      throw failure;
    }
  }, [current, copy, closing, readOnlyReason, isCurrent, setError]);
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const cancelScheduledSave = useCallback(() => {
    if (saveTimer.current !== null) clearTimeout(saveTimer.current);
    saveTimer.current = null;
  }, []);
  const save = useCallback(() => {
    cancelScheduledSave();
    return run(editor => editor.save());
  }, [run, cancelScheduledSave]);
  const recover = useCallback((sourceId: string, shownRecovery?: EditorRecord): Promise<void> => {
    if (!isCurrent() || !browser || !owner || !collection || !id) return Promise.reject(new Error(EDITOR_CHANGED));
    cancelScheduledSave();
    return new Promise((resolve, reject) => {
      requestedRecovery.current?.reject(aborted());
      const request = { base, sourceId, shownRecovery, broughtBackAt: actionClock.capture(owner) ?? null, editorId: recoveryEditorIdentity(browser.editorId({ collection, id }, slot), newClientId()), resolve, reject };
      requestedRecovery.current = request;
      setSelection(request);
    });
  }, [base, browser, owner, collection, id, slot, isCurrent, cancelScheduledSave]);
  useEffect(() => {
    if (!autoSave || !current?.status.canSave) return;
    let active = true;
    const delay = Number.isFinite(autoSaveDelayMs) ? Math.max(0, autoSaveDelayMs) : 750;
    const timer = setTimeout(() => {
      saveTimer.current = null;
      if (!active || !isCurrent()) return;
      void current.editor.save().catch(failure => { if (isCurrent()) setError(failure); });
    }, delay);
    saveTimer.current = timer;
    // Hiding the page — another tab, another app, the iPad's home gesture — may be the last
    // moment this page runs. Save now instead of waiting out the delay.
    const saveNow = () => {
      if (!active || !isCurrent()) return;
      active = false;
      clearTimeout(timer);
      if (saveTimer.current === timer) saveTimer.current = null;
      void current.editor.save().catch(failure => { if (isCurrent()) setError(failure); });
    };
    const onVisibility = () => { if (document.visibilityState === 'hidden') saveNow(); };
    window.addEventListener('pagehide', saveNow);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      active = false;
      clearTimeout(timer);
      if (saveTimer.current === timer) saveTimer.current = null;
      window.removeEventListener('pagehide', saveNow);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [autoSave, autoSaveDelayMs, current?.editor, current?.state.checkpoint.editGeneration, current?.status.canSave, isCurrent, setError]);

  const manualEditor = current?.editor;
  const getManualForm = useCallback((formSlot: string, fields: readonly ManualPath[], recovery?: ManualRecoveryPolicy) => {
    if (closing) throw readOnlyError('dataSync.readOnly.pending');
    if (!manualEditor && copy) throw readOnlyError(readOnlyReasonKey());
    if (!manualEditor || !isCurrent()) throw new Error(EDITOR_CHANGED);
    return manualEditor.form(formSlot, fields, recovery);
  }, [manualEditor, copy, closing, readOnlyReason, isCurrent]);

  const startPlanCellAlternative = (nodeId: string, text: string) => {
    if (!isCurrent()) return;
    return current?.editor.holdPlanCellAlternative?.({ kind: 'plan-cell', nodeId, text });
  };

  return {
    getManualForm,
    ...(additions && { scratchAdditions: additions, discardVersion }),
    // A gesture may arrive after a decision reached this editor but before React painted it.
    ...(current && collection === 'sermons' && { readCurrentSync: () => isCurrent() ? editorSync(current.editor) : null }),
    /** Notification metadata; `error` still reports the read failure to data consumers. */
    ...(observedFailure ? { errorWords: observedFailure.words } : {}),
    recoveryIdentity: identity as object,
    outlineReviewVersion,
    restored: Boolean(recovery && current),
    data: current ? current.state.checkpoint.draft : closing ?? copy?.snapshot.value ?? null,
    presence: current?.presence ?? (copy ? documentRecordPresence(copy.snapshot.resource, { snapshot: copy.snapshot, source: copy.source === 'server' ? 'server' : 'cache', readiness: copy.source === 'server' ? 'server' : 'cache', checking: false, error: false }) : UNKNOWN_RECORD_PRESENCE),
    confirmed: current?.state.checkpoint.confirmed ?? null,
    /** What an edit made now is stamped with, also while the creation of the document is still queued. */
    version: current ? editedVersion(current.state.checkpoint) : null,
    remote: current?.state.checkpoint.remoteCandidate ?? null,
    state: current?.state ?? null,
    status: current?.status ?? null,
    loading: Boolean(resource && owner && !current && !error && !copy),
    /** A copy is on the screen for reading; every change is refused with `readOnlyReason`. */
    readOnly: Boolean(copy || closing),
    copySource: closing ? 'device' as const : copy?.source ?? null,
    readOnlyReason: closing ? error : copy ? readOnlyReason() : null,
    // A background failure elsewhere in the engine never reaches an open document or a copy shown
    // for reading: pages treat `error` as "could not load" (see useBackgroundFailure).
    // The editor's own state error also holds refused actions (controller `enqueue`): a coded one is
    // said in words, an unknown one keeps the engine's sentence, which may be an instruction
    // (BUG-20261003-engine-refusals-speak-english).
    error: error ?? editorRefusal ?? (copy || current ? null : backgroundFailure),
    /*
     * Typing is a change of what this screen shows. When a deletion from another device took the
     * draft away a moment before the screen redrew, the change is made on the copy shown and waits
     * under "deleted on another device" instead of being refused with the words left only in the
     * field (BUG-20261011-refused-edit-words-not-recoverable).
     */
    edit: (value: DocumentData | null) => {
      cancelScheduledSave();
      return run(editor => editor.edit(value, current?.state.checkpoint));
    },
    update: (updater: (current: DocumentData | null) => DocumentData | null, options?: DocumentUpdateOptions) => {
      const action = options?.action;
      const time = action && owner ? actionClock.capture(owner) : undefined;
      const field = action === 'council-date' ? 'date'
        : action === 'group-status' ? 'status' : action === 'group-description' ? 'description' : 'title';
      const observeWithoutClock = owner && (action === 'council-title' || action === 'council-date'
        || action === 'group-title' || action === 'group-description');
      let refused: { error: unknown } | null = null;
      return run(editor => {
        const handleRefusal = (error: unknown) => {
          const review = options?.retainSermonOutlineReview?.(error);
          const retaining = review && editor.retainSermonOutlineReview?.(review);
          if (retaining) {
            if (retaining.location === 'active') cancelScheduledSave();
            return retaining.durable.then(() => {
              if (retaining.location === 'deferred' && isCurrent()) setOutlineReviewVersion(version => version + 1);
            });
          }
          if (!options?.handlesRefusal?.(error)) throw error;
          refused = { error };
          return Promise.resolve();
        };
        if (options?.storeStructureChange) {
          if (!editor.storeStructureEdit) throw new Error(EDITOR_CHANGED);
          const stamp = typeof action === 'object' && action.kind === 'thought-placement' && 'rowIds' in action
            ? { field: action.kind, rowIds: action.rowIds, time: time ?? null } : undefined;
          return editor.storeStructureEdit(updater, current?.state.checkpoint, stamp).catch(handleRefusal);
        }
        if (options?.storeOutlineAddition) {
          if (!editor.storeOutlineAddition) throw new Error(EDITOR_CHANGED);
          return editor.storeOutlineAddition(updater);
        }
        const state = editor.getState(), live = state.checkpoint, shown = current?.state.checkpoint;
        const base = shown && deletedUnder(live, shown) ? shown.draft : live.draft;
        let next: DocumentData | null;
        try {
          next = updater(base);
          const { confirmed, pending } = live;
          if (next && !confirmed.value && !confirmed.metadata && !state.preparing && !Object.keys(pending).length
            && options?.blankBeforeCreation?.(next)) next = null;
        }
        catch (error) { return handleRefusal(error); }
        // An expected question changed no draft and must not cancel an earlier save.
        cancelScheduledSave();
        if (owner && typeof action === 'object') {
          if (action.kind === 'service-order-input') return editor.stageServiceOrderInput(next, shown, action.input);
          if (action.kind === 'exegetical-point') {
            return editor.edit(next, shown, { field: action.kind, nodeId: action.nodeId, intent: action.intent, time: time ?? null });
          }
          if (action.kind === 'comment-kind' || action.kind === 'comment-place') {
            return editor.edit(next, shown, { field: action.kind === 'comment-kind' ? 'paragraph' : 'scriptureRefs', time: time ?? null });
          }
          if (action.kind === 'study-note-field') {
            const { field, opening } = action;
            const displayed = shown?.draft;
            const defaultValue = field === 'type' ? 'note' : '';
            const visible = displayed && (displayed[field] ?? defaultValue) !== opening
              ? { ...shown!, draft: { ...displayed, [field]: opening } } : shown;
            const staged = editor.edit(next, visible, { field, time: time ?? null });
            if (!action.saveImmediately) return staged;
            const generation = editor.getState().checkpoint.editGeneration;
            return staged.then(() => {
              if (!isCurrent()) return;
              const state = editor.getState();
              // A transcript that follows a Save uses the normal successor path, including its receipt.
              if (state.checkpoint.editGeneration === generation && !Object.keys(state.checkpoint.pending).length
                && describeSync(state, editor.getObservation(), editor.getDelivery()).canSave) return editor.save();
            });
          }
          if ('opening' in action) {
            return editor.edit(next, shown, { field: action.kind, rowId: action.opening.target.id, titleOpening: action.opening, time: time ?? null });
          }
          const rows = 'rowIds' in action ? { rowIds: action.rowIds } : { rowId: action.rowId };
          return editor.edit(next, shown, { field: action.kind, ...rows, time: time ?? null });
        }
        return time || observeWithoutClock ? editor.edit(next, shown, { field, time: time ?? null }) : editor.edit(next, shown);
      }, (options?.retainSermonOutlineReview || options?.storeOutlineAddition || options?.storeStructureChange) && {
        allowClosedReceipt: true, ...(options?.storeStructureChange && { reportsOwnRefusal: true }),
      }).then(() => {
        if (refused) throw refused.error;
      }, error => {
        // A question already established for the departed owner must still reach its backup.
        throw refused ? refused.error : error;
      });
    },
    importLegacyStudyNote: (edits: import('./studyNoteLegacyDraft').LegacyStudyNoteImport) => run(editor => {
      const importing = editor.importLegacyStudyNote(edits);
      cancelScheduledSave();
      return importing;
    }),
    capturePlanCellOpening: (nodeId: string, text: string) => planCellOpening(current?.state.checkpoint, nodeId, text),
    editPlanCell: (opening: PlanCellOpening, text: string, previous?: string, isSourceStored?: () => boolean) => {
      const time = owner ? actionClock.capture(owner) ?? null : null;
      return run(editor => {
        const editing = editor.editPlanCell(opening, text, previous, isSourceStored, time);
        cancelScheduledSave();
        return editing;
      });
    },
    /** A plan made anew is one action over all its cells. */
    stagePlanCells: (edits: readonly PlanCellEdit[]) => {
      const time = owner ? actionClock.capture(owner) ?? null : null;
      return run(editor => {
        cancelScheduledSave();
        return editor.stagePlanCells(edits.map(edit => ({ ...edit, time })));
      });
    },
    editUnverifiedPlanCell: (nodeId: string, text: string, previous: string) => run(editor => {
      if (!editor.editUnverifiedPlanCell) throw new Error(EDITOR_CHANGED);
      const editing = editor.editUnverifiedPlanCell(nodeId, text, previous);
      cancelScheduledSave();
      return editing;
    }),
    backsUpPlanCell: (nodeId: string, text: string) => current?.editor.backsUpPlanCell?.(nodeId, text) ?? false,
    bindPlanCellBackups: (cells: Readonly<Record<string, string>>) =>
      isCurrent() ? current?.editor.bindPlanCellBackups?.(cells) ?? [] : [],
    flushServiceOrderInputs: (filter?: ServiceOrderInputFilter) => run(editor => editor.flushServiceOrderInputs(filter)),
    saveServiceOrderInput: (input: ServiceOrderInput, compared?: ServiceOrderInputComparison) => run(editor => editor.saveServiceOrderInput(input, compared)),
    useStoredServiceOrderInput: (input: ServiceOrderInput, compared: ServiceOrderInputComparison) => run(editor => editor.useStoredServiceOrderInput(input, compared)),
    assertPlanCellsStored: (cells: Readonly<Record<string, string>>) => run(editor => editor.assertPlanCellsStored(cells)),
    savePlanCells: (nodeIds: readonly string[], staged?: SessionCheckpoint) => run(editor => {
      cancelScheduledSave();
      return editor.savePlanCells(nodeIds, staged);
    }),
    captureTemplateTitle: (opening: OutlineTitleOpening) => {
      const shown = current?.state.checkpoint;
      return (title: string) => {
        const time = owner ? actionClock.capture(owner) ?? null : null;
        return run(editor => {
          if (!shown) throw new Error(EDITOR_CHANGED);
          return editor.editOutlineTitle(shown, opening, title, time).then(() => undefined);
        });
      };
    },
    editSermonOutlineTitle: (shown: SessionCheckpoint, opening: OutlineTitleOpening, title: string, storeBeforeShowing?: boolean) => {
      const time = owner ? actionClock.capture(owner) ?? null : null;
      return run(editor => editor.editOutlineTitle(shown, opening, title, time, storeBeforeShowing), { allowClosedReceipt: true });
    },
    captureSermonNoteText: (target: SermonNoteTarget, text: string | undefined) => {
      const checkpoint = current?.state.checkpoint;
      const birth = checkpoint?.confirmed.value?.createdAt;
      const captured: SermonNoteOpening | undefined = checkpoint && owner && isCurrent()
        && checkpoint.confirmed.resource.collection === 'sermons'
        && readSermonNoteText(checkpoint.draft, target)?.text === (text ?? null)
        ? { sermonId: checkpoint.confirmed.resource.id, generation: checkpoint.confirmed.metadata?.generation ?? null,
          ...(checkpoint.confirmed.metadata === null && typeof birth === 'string' && birth.length && { legacyBirth: birth }),
          pending: Object.keys(checkpoint.pending), observedRevision: checkpoint.confirmed.metadata?.revision ?? null,
          target, text: text ?? null } : undefined;
      return (next: string | undefined) => {
        cancelScheduledSave();
        const time = owner ? actionClock.capture(owner) ?? null : null;
        return run(editor => {
          if (!captured || !matchesSermonNoteOpening(editor.getState().checkpoint.confirmed, captured)) throw sermonNoteChanged();
          return editor.commit(value => {
            const edited = withSermonNoteText(value, captured.target, next ?? null);
            if (!edited) throw sermonNoteChanged();
            return edited;
          }, { kind: 'sermon-note-text', opening: captured, time });
        });
      };
    },
    captureSermonPlanMode: () => {
      if (!current || !owner || !isCurrent()) throw new Error(EDITOR_CHANGED);
      const seen = current.editor.getSermonPlanModeOpening?.(current.state.checkpoint);
      return seen ? { seen, time: actionClock.capture(owner) ?? null } : undefined;
    },
    /** Freeze the intended save before any asynchronous draft persistence. */
    commit: (updater: (current: DocumentData | null, confirmed?: ResourceSnapshot) => DocumentData | null,
      action?: 'bible-mark-stroke' | 'council-lifecycle' | ExegeticalPointEdit | { kind: 'thought-placement'; rowId: string }
        | Pick<Extract<EditorCommitAction, { kind: 'sermon-preparation-check' }>, 'kind' | 'field'>
        | Pick<Extract<EditorCommitAction, { kind: 'account-preference' }>, 'kind' | 'fields'>
        | Extract<EditorCommitAction, { kind: 'council-assembly' | 'council-topic-kind' | 'sermon-plan-mode' | 'sermon-plan-text' | 'sermon-scratch-add' | 'sermon-scratch-placement' | 'outline-point-placement' | 'outline-subpoint-placement' | 'thought-board-repair' | 'group-flow-step-placement' | 'council-topic-placement' | 'analysis-frame' | 'study-note-references' | 'document-tags' }>,
      onCaptured?: (receipt: DocumentWriteReceipt) => void) => {
      const timed = typeof action === 'string' || action?.kind === 'exegetical-point' || action?.kind === 'thought-placement' || action?.kind === 'thought-board-repair' || action?.kind === 'sermon-preparation-check' || action?.kind === 'account-preference' || action?.kind === 'group-flow-step-placement' || action?.kind === 'council-topic-placement' || action?.kind === 'sermon-plan-text';
      const time = owner && timed ? actionClock.capture(owner) : undefined;
      const checkpoint = current?.state.checkpoint;
      const shown = checkpoint && { confirmed: checkpoint.confirmed, draft: checkpoint.draft, editGeneration: checkpoint.editGeneration };
      const capture = typeof action === 'object' ? (action.kind === 'thought-placement' || action.kind === 'thought-board-repair' || action.kind === 'exegetical-point' ? { ...action, time: time ?? null, shown }
        : action.kind === 'sermon-preparation-check' || action.kind === 'account-preference' || action.kind === 'sermon-plan-text' ? { ...action, time: time ?? null }
          : action.kind === 'group-flow-step-placement' ? { ...action, move: { ...action.move, placement: { ...action.move.placement, time: time ?? null } } }
            : action.kind === 'council-topic-placement' ? { ...action, move: { ...action.move, placement: { ...action.move.placement, time: time ?? null } } } : action)
        : action === 'council-lifecycle' ? { kind: action, time: time ?? null } as const
          : time ? { kind: 'bible-mark-stroke', time } as const
            : !action && collection === 'users' && owner ? { kind: 'account-preference', time: actionClock.capture(owner) ?? null } as const : undefined;
      // A staged gesture can be refused without publishing any new draft. The existing timer
      // still owns the words typed before it. A successful capture invalidates that timer by generation.
      const staged = isStagedBoardAction(capture);
      if (!staged) cancelScheduledSave();
      return run(editor => {
        // A gesture from the previous view cannot update a different record under the same address.
        if (checkpoint && hasStableResourceAddress(checkpoint.confirmed.resource)
          && isStableResourceReplacement(checkpoint.confirmed, editor.getState().checkpoint.confirmed)) {
          throw Object.assign(new Error('The shown record changed'), { code: 'decision-changed' });
        }
        if (onCaptured) return editor.commit(updater, capture, receipt => { if (isCurrent()) onCaptured(receipt); });
        return capture ? editor.commit(updater, capture) : editor.commit(updater);
      }, staged ? { allowClosedReceipt: true, reportsOwnRefusal: true } : undefined);
    },
    retainPlanCellAlternative: async (nodeId: string, text: string) =>
      startPlanCellAlternative(nodeId, text)?.retained ?? false,
    holdPlanCellAlternative: (nodeId: string, text: string) => {
      try {
        const held = startPlanCellAlternative(nodeId, text);
        if (!held) return;
        void held.retained.catch(failure => { if (isCurrent()) setError(failure); });
        return (keep: boolean, chosenWrite?: void | Promise<unknown>) => {
          if (isCurrent()) void held.settle(keep, chosenWrite).catch(failure => { if (isCurrent()) setError(failure); });
        };
      } catch (failure) {
        if (isCurrent()) setError(failure);
        return;
      }
    },
    holdDraftAlternative: (alternative: (confirmed: DocumentData) => DocumentData) => {
      const held = run(editor => editor.holdDraftAlternative(alternative)).catch(() => null);
      return (keep: boolean, chosenWrite?: void | Promise<unknown>) => {
        if (!isCurrent() || (keep && !chosenWrite)) return;
        void Promise.all([held, keep ? chosenWrite : undefined]).then(async ([source]) => {
          if (source && browser && isCurrent() && (!keep || await source.isStaged()) && isCurrent()) {
            await browser.engine.discardRecovery(source);
          }
        }).catch(failure => { if (isCurrent()) setError(failure); });
      };
    },
    actions: current?.actions ?? [],
    carryCouncilTopicToNew: (topicId: string, title: string) => {
      cancelScheduledSave();
      return run(editor => editor.carryCouncilTopicToNew(topicId, title));
    },
    carryCouncilTopicToExisting: (topicId: string, destinationId: string) => {
      cancelScheduledSave();
      return run(editor => editor.carryCouncilTopicToExisting(topicId, destinationId));
    },
    discardAction: (id: string) => run(editor => editor.discardAction(id)),
    save,
    remove: (options?: { allowClosedReceipt: true }) => {
      cancelScheduledSave();
      // A captured deletion can remove its own editor from a list before the projection finishes.
      if (options?.allowClosedReceipt) {
        return run(async editor => { await editor.removeWithReceipt(); }, options);
      }
      return run(editor => editor.remove());
    },
    ...(collection === 'hardQuestionThemes' && {
      applyHardQuestionThemeOrderReview: (compared: SessionCheckpoint, identity: string, choices: HardQuestionThemeOrderChoices) => {
        const time = owner ? actionClock.capture(owner) ?? null : null;
        return run(editor => {
          if (!editor.applyHardQuestionThemeOrderReview) throw new Error('Theme comparison is unavailable');
          return editor.applyHardQuestionThemeOrderReview(compared, identity, choices, time);
        });
      },
    }),
    ...(collection === 'hardQuestions' && {
      applyHardQuestionPlacementReview: (compared: SessionCheckpoint, identity: string, choice: 'local' | 'remote') => {
        const time = owner ? actionClock.capture(owner) ?? null : null;
        return run(editor => {
          if (!editor.applyHardQuestionPlacementReview) throw new Error('Question placement comparison is unavailable');
          return editor.applyHardQuestionPlacementReview(compared, identity, choice, time);
        });
      },
    }),
    applyAccountPreferenceReview: (compared: SessionCheckpoint, choices: AccountPreferenceResolution) => {
      cancelScheduledSave();
      const time = owner ? actionClock.capture(owner) ?? null : null;
      return run(editor => editor.applyAccountPreferenceReview(compared, choices, time));
    },
    // After a refusal this also drops the refused change (EditorController.acceptRemote).
    acceptRemote: (compared?: SessionCheckpoint, titles?: readonly OutlineTitleDecision[]) => run(editor => editor.acceptRemote(undefined, compared, titles)),
    keepLocal: (compared?: SessionCheckpoint, titles?: readonly OutlineTitleDecision[]) => {
      const time = owner && (collection === 'series' || compared && (collection === 'serviceOrders' || compared.conflicts.some(unresolvedPreachDateField) || firstGroupMeetingReview(compared.conflicts) || accountPreferenceComparison(compared) || outlinePointPlacementComparison(compared) || readOutlineTitleComparison(compared)
        || readSermonSettingComparison(compared) || readSermonTextDraftComparison(compared) || readRecoveredSermonChurch(compared) || thoughtPlacementComparison(compared, browser?.engine.getOpenAnswerScopes(), owner)
        || readGroupTextReview(compared) || sermonConflict(compared)?.kind === 'thought-text'
        || (compared.confirmed.resource.collection === 'councils' && compared.conflicts.some(({ path }) => councilTopicTextConflict(path) || councilTopicTitleRow(path)))
        || (['groups', 'councils'].includes(compared.confirmed.resource.collection) && compared.serviceOrderPlacementComparison)))
        ? actionClock.capture(owner) ?? null : undefined;
      return run(editor => editor.keepLocal(undefined, compared, time, titles));
    },
    /*
     * The draft search owns what it finds and how it fails (`useRecoveryDiscovery` says it): its
     * failure is not the document's, and its success does not clear the document's own failure
     * (BUG-20261003-draft-search-failure-shown-twice).
     */
    listRecoverable: async (options?: { omitBorrowedSlots?: readonly string[]; manualChoiceCopies?: 'only' | 'omit'; slot?: string; check?: RecoveryCheck }) => {
      if (!isCurrent() || !browser || !owner || !collection || !id) throw new Error(EDITOR_CHANGED);
      // Listing drafts reads the editor's storage; when it is silent the search says so instead of spinning.
      const resource = { collection, id };
      const listing = options?.manualChoiceCopies === 'only'
        ? browser.engine.listRecoveryChoices(resource, true) : options?.check
          ? browser.engine.listRecoveryChoices(resource, false, options.check) : browser.engine.listRecoveryChoices(resource);
      const records = await untilStorageSilent(listing, () => undefined, readOnlyReason(true));
      if (!isCurrent()) throw new Error(EDITOR_CHANGED);
      if (!options?.slot && !options?.manualChoiceCopies && !options?.omitBorrowedSlots) return records;
      const pending = current?.state.checkpoint.pending ?? {};
      const duplicate = (id: string): boolean => {
        const scope = pending[id]?.borrowedManualScope;
        const slot = scope && readManualScopeIdentity(scope)?.slot;
        return Boolean(slot && options.omitBorrowedSlots?.includes(slot));
      };
      return records.filter(({ record }) => {
        if (options.slot && !isDocumentEditorSlot(record.editorId, resource, options.slot)) return false;
        const preserved = isManualChoiceRecoveryIdentity(record.editorId);
        if (options.manualChoiceCopies === 'only') return preserved;
        if (options.manualChoiceCopies === 'omit' && preserved) return false;
        return !isOnlyBorrowedFormCopy(record, duplicate, current?.state.checkpoint);
      });
    },
    discardRecovery: async (source: RecoveryCheckpoint) => {
      if (!isCurrent() || !browser || !owner || !collection || !id
        || source.record.checkpoint.confirmed.resource.collection !== collection || source.record.checkpoint.confirmed.resource.id !== id) throw new Error(EDITOR_CHANGED);
      await browser.engine.discardRecovery(source);
      if (!isCurrent()) throw new Error(EDITOR_CHANGED);
      if (additions) setDiscardVersion(value => value + 1);
    },
    recover,
    retry: async () => {
      if (!isCurrent()) throw new Error(EDITOR_CHANGED);
      setError(null);
      if (current && browser && collection && id) {
        // Said like any other action's failure (`run`): a retry that fails silently looks like a
        // button that does nothing (BUG-20261003-document-retry-error-hidden).
        try {
          await browser.engine.retry({ collection, id });
        } catch (failure) {
          if (isCurrent()) setError(failure);
          throw failure;
        }
      } else if (recovery) await recover(recovery.sourceId, recovery.shownRecovery);
      else setAttempt(value => value + 1);
    },
  };
}

/** Collection snapshots retain tombstones so a remote deletion is distinguishable from an incomplete list. */
export function useDataCollection(collection: string | null) {
  const { browser, owner } = useContext(EngineContext) ?? idleEngine;
  const [attempt, setAttempt] = useState(0);
  const identity = useMemo(() => ({ owner, browser, collection, attempt }), [owner, browser, collection, attempt]);
  const backgroundFailure = useBackgroundFailure(browser && owner && collection ? identity : null, collection ? { collection } : null);
  const say = useSayFailure();
  const scope = useRef(identity); scope.current = identity;
  const subscription = useRef<{ identity: object; watching: boolean } | null>(null);
  const mounted = useRef(false);
  const [observed, setObserved] = useState<{ identity: object; state: CollectionState } | null>(null);
  const [failure, setFailure] = useState<{ identity: object; words: FailureWords } | null>(null);
  const current = useCallback(() => mounted.current && scope.current === identity, [identity]);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  useEffect(() => {
    if (!browser || !owner || !collection) return;
    let active = true;
    let stop: (() => void) | undefined;
    subscription.current = { identity, watching: false };
    try {
      stop = browser.engine.watchCollection(collection, state => {
        if (active && current()) { setObserved({ identity, state }); setFailure(null); }
      });
      subscription.current = { identity, watching: true };
    } catch (error) { if (current()) setFailure({ identity, words: failureWords(error, BACKGROUND_FAILED) }); }
    return () => { active = false; stop?.(); };
  }, [browser, owner, collection, identity, current]);
  const state = observed?.identity === identity ? observed.state : null;
  const stateError = useStateFailure(state?.error, BACKGROUND_FAILED, state?.errorCode !== COLLECTION_CACHE_UNAVAILABLE);
  const ownError = (failure?.identity === identity ? say(failure.words) : null) ?? stateError;
  const waiting = Boolean(owner && collection && !ownError && (!state || (state.freshness === 'unknown' && !state.documents?.some(document => document.value !== null))));
  /*
   * A LIST WHOSE CACHE DOES NOT ANSWER (BUG-20260927-engine-open-hangs-on-silent-device-storage).
   * The live list reads its rows and cursor from device storage before it asks the server, so a
   * silent store held every list — prayers, notes, councils — on its placeholder. While the list's
   * storage is silent it shows a copy for reading: the server's whole list, or the rows this device
   * confirmed when the server cannot be asked. Rows lead only to documents and to actions that
   * refuse in words while storage is silent, so no list needs to opt in. The live list replaces
   * the copy as soon as it answers.
   */
  const [copied, setCopied] = useState<{ identity: object; state: CollectionState; source: 'device' | 'server' } | null>(null);
  // Independent looks, as for a document: a silent row store must not stop the server being asked.
  const lookingDevice = useRef<object | null>(null), lookingServer = useRef<object | null>(null);
  const latestIdentity = useRef(identity);
  latestIdentity.current = identity;
  const listHasCopy = copied?.identity === identity;
  // A server copy that may miss rows is shown, and asked for again until it is whole.
  useLookWhileSilent(waiting && !(listHasCopy && copied!.source === 'server' && copied!.state.complete), LIST_STORAGE, () => {
    if (!browser || !collection) return;
    const forIdentity = identity;
    const offer = (next: CollectionState, source: 'device' | 'server') => {
      if (latestIdentity.current !== forIdentity) return;
      setCopied(previous => previous?.identity === forIdentity && previous.source === 'server' && source === 'device' ? previous : { identity: forIdentity, state: next, source });
    };
    // A device scan of the whole row store is not repeated once its rows are on the screen.
    if (!listHasCopy && lookingDevice.current !== forIdentity) {
      lookingDevice.current = forIdentity;
      void browser.engine.peekCollectionCached(collection).then(next => offer(next, 'device'), () => undefined)
        .finally(() => { if (lookingDevice.current === forIdentity) lookingDevice.current = null; });
    }
    if (lookingServer.current !== forIdentity) {
      lookingServer.current = forIdentity;
      void browser.engine.peekCollectionRemote(collection).then(next => offer(next, 'server'), () => undefined)
        .finally(() => { if (lookingServer.current === forIdentity) lookingServer.current = null; });
    }
  });
  const copy = waiting && copied?.identity === identity ? copied : null;
  // The engine's background failure explains only a list still waiting (see useBackgroundFailure);
  // it neither stops that list from being offered a copy nor hides one.
  const error = ownError ?? (copy || !waiting ? null : backgroundFailure);
  const refresh = async () => {
  if (!current() || !browser || !owner || !collection) throw new Error('The active collection changed');
  try {
    const next = await browser.engine.refreshCollection(collection);
    if (!current()) throw new Error('The active collection changed');
    setFailure(null);
    if (subscription.current?.identity === identity && !subscription.current.watching) setAttempt(value => value + 1);
    return next;
  } catch (error) {
    if (current()) setFailure({ identity, words: failureWords(error, BACKGROUND_FAILED) });
    throw error;
  }
  };
  const presence = useCallback((id: string, answer: CollectionState | null = copy ? copy.state : state) =>
    collection ? collectionRecordPresence({ collection, id }, answer) : UNKNOWN_RECORD_PRESENCE,
  [collection, copy, state]);
  return {
    state: copy ? copy.state : state,
    presence,
    loading: waiting && !copy && !error,
    /** The rows are a copy for reading while the list's own storage is silent. */
    readOnly: Boolean(copy),
    error,
    refresh,
    /** One identity-fenced refresh classified from that exact answer, without waiting for a React echo. */
    refreshPresence: async (id: string) => presence(id, await refresh()),
  };
}


/** Explicit forms share the document observer and delivery while keeping typing stage-only. */
export function useDataForm(resource: ResourceRef | null, slot: string, selection: readonly ManualPath[],
  recovery: ManualRecoveryPolicy = 'same-slot', { followUntouched }: { followUntouched?: ManualObservedFollow } = {}) {
  const { owner, browser } = useDataEngine();
  const document = useDataDocument(resource, { autoSave: false });
  const fieldsKey = JSON.stringify(selection);
  const fields = useMemo(() => JSON.parse(fieldsKey) as ManualPath[], [fieldsKey]);
  const key = JSON.stringify([resource?.collection, resource?.id, slot, fieldsKey, recovery]);
  const hasResource = Boolean(resource), documentReady = !document.loading && Boolean(document.state);
  const getManualForm = document.getManualForm;
  const identity = useMemo(() => ({ owner, browser, key, editor: document.getManualForm }), [owner, browser, key, document.getManualForm]);
  const currentIdentity = useRef(identity); currentIdentity.current = identity;
  const [opened, setOpened] = useState<{ identity: object; form: ManagedManualForm; state: ReturnType<ManagedManualForm['getState']>; recoveryRevision: number } | null>(null);
  const [failure, setFailure] = useState<{ identity: object; words: FailureWords } | null>(null);
  const say = useSayFailure();
  const [working, setWorking] = useState<{ identity: object; count: number }>({ identity, count: 0 });
  const mounted = useRef(false);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const current = useCallback(() => mounted.current && currentIdentity.current === identity, [identity]);
  useEffect(() => {
    if (!hasResource || !owner || !browser || !documentReady) return;
    let active = true;
    let stop: (() => void) | undefined;
    let stopRecovery: (() => void) | undefined;
    try {
      const form = getManualForm(slot, fields, recovery);
      let recoveryRevision = 0;
      const update = () => { if (active && current()) setOpened({ identity, form, state: form.getState(), recoveryRevision }); };
      stop = form.subscribe(update); update();
      stopRecovery = form.subscribeRecovery?.(() => { recoveryRevision += 1; update(); });
    } catch (error) { if (current()) setFailure({ identity, words: refusalWords(error, DOCUMENT_FAILED) }); }
    return () => { active = false; stop?.(); stopRecovery?.(); };
  }, [identity, owner, browser, hasResource, documentReady, getManualForm, slot, fields, recovery, current]);
  const target = opened?.identity === identity ? opened : null;
  const targetForm = target?.form;
  const readOnly = !targetForm && document.readOnly;
  const run = useCallback(async (action: (form: ManagedManualForm) => Promise<void>, busy = true) => {
    // A form over a copy shown for reading cannot stage anything; say why instead of "not ready".
    if (!current() || !targetForm) throw readOnly ? readOnlyError(readOnlyReasonKey()) : new Error('The manual form is not ready');
    if (busy) setWorking(value => ({ identity, count: value.identity === identity ? value.count + 1 : 1 }));
    try {
      await action(targetForm);
      if (!current()) throw new Error(EDITOR_CHANGED);
      setFailure(null);
    } catch (error) {
      if (current()) setFailure({ identity, words: refusalWords(error, DOCUMENT_FAILED) });
      throw error;
    } finally {
      if (busy && current()) setWorking(value => ({ identity, count: Math.max(0, value.identity === identity ? value.count - 1 : 0) }));
    }
  }, [targetForm, readOnly, document.readOnlyReason, current, identity]);
  const begin = useCallback(() => run(form => form.begin()), [run]);
  const follow = useCallback(() => run(form => form.follow()), [run]);
  const proposals = useMemo(() => ({ identity, pending: new Set<AbortController>() }), [identity]);
  useEffect(() => () => { proposals.pending.forEach(controller => controller.abort()); }, [proposals]);
  const error = failure?.identity === identity ? say(failure.words) : readOnly ? document.readOnlyReason : document.error;
  const errorWords = failure?.identity === identity ? failure.words : readOnly ? undefined : document.errorWords;
  /*
   * A form shows its own stage only while it has one: open for editing, or holding words not yet
   * saved. Closed and clean, it has nothing of its own, and its last Save may no longer be the
   * document's — "take theirs" cancels it — so it shows the document, which carries a Save still
   * on its way as well (BUG-20261003-take-theirs-title-keeps-discarded-text).
   */
  const stage = target?.state;
  const busy = working.identity === identity && working.count > 0;
  const observedOpening = followUntouched && document.state && stage?.durable && !stage.dirty && !stage.capturing && !stage.captureFailed
    ? manualOpeningObservation(stage.record, document.state.checkpoint, followUntouched) : undefined;
  const editOpening = observedOpening ?? (stage?.record.active && !stage.dirty ? { rendered: stage.record } : undefined);
  const shownObservation = observedOpening?.snapshot.value;
  const shownStage = observedOpening && stage ? { ...stage, record: { ...stage.record, baseline: observedOpening.snapshot } } : stage;
  const ownStage = stage && (stage.record.active || stage.dirty) ? stage.value : null;
  // Screens with a separate document notice can omit a form's copy while it has no failure of its own.
  const mirrorsDocumentConflict = Boolean(stage?.documentChoiceRequired && stage.durable
    && !stage.choiceRequired && !stage.captureFailed && !stage.capturing && failure?.identity !== identity);
  return {
    readOnly,
    active: stage?.record.active ?? false,
    ...(stage?.documentChoiceRequired ? { documentChoiceRequired: true as const, mirrorsDocumentConflict } : {}),
    data: shownObservation ?? ownStage ?? document.data,
    ...(ownStage && stage?.requestedRecovery && { requestedRecovery: true as const }),
    ...(shownObservation && { showsObservedOpening: true as const }),
    /** Settled loading can mean an opening failed; only an acquired manual form can list its drafts. */
    recoveryReady: Boolean(targetForm),
    recoveryVersion: JSON.stringify([Boolean(stage?.record.active), Boolean(stage?.documentChoiceRequired), document.status?.phase, target?.recoveryRevision]),
    borrowedRecoveryIds: [...new Set((document.state?.borrowedManualAnswers ?? []).filter(id => readManualScopeIdentity(id)?.slot === slot))],
    exactChoice: target?.state?.exactChoice ?? false,
    // An opening can include submitted predecessors and must not be used as server proof.
    openingData: shownObservation ?? target?.state?.openingValue ?? null,
    openingGeneration: shownStage?.record.baseline.metadata?.generation,
    // This may be a previously saved intent, so it is deliberately not called confirmed.
    initialData: shownObservation ?? (stage ? stage.record.predecessor?.value ?? stage.record.baseline.value : document.data),
    recoveryIdentity: identity as object,
    busy,
    loading: document.loading || Boolean(hasResource && owner && !target && !error),
    durable: target?.state?.durable ?? true,
    capturing: target?.state?.capturing ?? false,
    comparison: target?.state?.comparison ?? null,
    canDiscardStage: Boolean(target?.state?.dirty && target.state.durable && target.state.comparison
      && document.status?.phase === 'conflict' && document.status.canAcceptRemote),
    ...(target?.state?.choiceRequired ? { choiceRequired: true as const } : {}),
    dirty: target?.state?.dirty ?? false,
    status: describeManualSync(shownStage ?? null, document.state, document.status, error, document.presence),
    ...(failure?.identity === identity ? { localError: say(failure.words) } : {}),
    error,
    ...(errorWords ? { errorWords } : {}),
    begin,
    follow,
    propose: (producer: (source: DocumentData) => Promise<DocumentData>) => {
      const controller = new AbortController(); proposals.pending.add(controller);
      return run(form => form.propose(producer, controller.signal)).finally(() => proposals.pending.delete(controller));
    },
    update: (updater: (draft: DocumentData) => DocumentData, fieldInput?: ManualFieldInput, autosaveGroupMeeting?: true) =>
      run(form => editOpening ? form.update(updater, fieldInput, autosaveGroupMeeting, editOpening)
        : autosaveGroupMeeting ? form.update(updater, fieldInput, autosaveGroupMeeting) : form.update(updater, fieldInput), false),
    captureOutlineSubpoint: (subPointId: string) => ({ outlineSubpoint: { subPointId,
      time: owner && current() ? actionClock.capture(owner) ?? null : null } }),
    captureMeetingField: (field: GroupMeetingField, rowId: string): GroupMeetingFieldInput | undefined =>
      owner && current() ? { field, rowId, time: actionClock.capture(owner) ?? null } : undefined,
    captureMeetingDateInput: () => ({ meetingDate: { time: owner && current() ? actionClock.capture(owner) ?? null : null } }),
    captureDateAction: (rowId: string, after: string): DatedRowActionCapture | undefined =>
      owner && current() ? { rowId, after, time: actionClock.capture(owner) ?? null } : undefined,
    captureDocumentMetadataAction: (target?: { rowId: string; after: string } | { thoughtPlacementId?: string; thoughtTagId?: string; thoughtTextId?: string }): ManualDocumentMetadataSave => {
      const time = owner && current() ? actionClock.capture(owner) : undefined;
      const date = target && 'rowId' in target ? target : undefined;
      const thought = target && !('rowId' in target) ? target : undefined;
      return { documentMetadata: { time: time ?? null,
        ...(thought?.thoughtPlacementId && { thoughtPlacementIds: [thought.thoughtPlacementId] }),
        ...(thought?.thoughtTagId && { thoughtTagId: thought.thoughtTagId }),
        ...(thought?.thoughtTextId && { thoughtTextId: thought.thoughtTextId }),
        ...(date && time && { dateAction: { ...date, time } }) } };
    },
    save: (updater?: (draft: DocumentData) => DocumentData, action?: { preachDateId: string } | { preachStatus: PreachStatusIntent } | DatedRowActionCapture | GroupMeetingFieldInput | ManualDocumentMetadataSave) => {
      if (!action || 'time' in action || 'documentMetadata' in action) return run(form => editOpening
        ? form.save(updater, action, undefined, editOpening) : action ? form.save(updater, action) : form.save(updater));
      const time = owner && current() && actionClock.capture(owner);
      if ('preachStatus' in action) return run(form => form.save(updater, { preachStatus: { ...action.preachStatus, time: time || null } }));
      return run(form => time ? form.save(updater, { rowId: action.preachDateId, time }) : form.save(updater));
    },
    cancel: () => run(form => form.cancel()),
    keepLocal: (updater?: (current: DocumentData) => DocumentData, action?: ManualDocumentMetadataSave) =>
      run(form => form.resolve('local', { expectedComparison: target?.state?.comparison, updater,
        ...(action && { metadataTime: action.documentMetadata.time }) })),
    acceptRemote: () => {
      const comparison = target?.state?.comparison;
      const time = (comparison?.hardQuestionListItems || comparison?.basisScripture) && owner && current() ? actionClock.capture(owner) ?? null : undefined;
      return run(form => form.resolve('remote', { expectedComparison: comparison, metadataTime: time }));
    },
    discardStageAndAcceptRemote: () => {
      const comparison = target?.state?.comparison;
      const time = (comparison?.hardQuestionListItems || comparison?.basisScripture) && owner && current() ? actionClock.capture(owner) ?? null : undefined;
      return run(form => form.resolve('remote', { discardStage: true, expectedComparison: comparison, metadataTime: time }));
    },
    resolveOutlineReview: (placement: 'local' | 'remote', titles: readonly OutlineTitleDecision[]) =>
      run(form => form.resolve(placement, { expectedComparison: target?.state?.comparison, titles })),
    retry: () => run(form => form.retry()),
    listRecoverable: async () => {
      // Over a copy for reading there is no form storage to search; the app-wide notice says why.
      if (readOnly) return [];
      if (!target || !current()) throw new Error(EDITOR_CHANGED);
      const records = await target.form.listRecoverable(); if (!current()) throw new Error(EDITOR_CHANGED); return records;
    },
    recover: (scopeId: string) => run(form => form.recover(scopeId)),
    discardRecovery: (source: StoredManualScope) => run(form => form.discardRecovery(source)),
    matchingSavedCopyDetails: (source: StoredManualScope) => current() ? targetForm?.matchingSavedCopyDetails?.(source) : undefined,
    checkMatchingSavedCopy: async (source: StoredManualScope, revision: number) =>
      current() ? await targetForm?.checkMatchingSavedCopy?.(source, revision) ?? null : null,
    keepMatchingSavedCopy: (source: StoredManualScope, revision: number) => run(form => {
      if (!form.keepMatchingSavedCopy) throw new Error('The matching saved copy is unavailable');
      return form.keepMatchingSavedCopy(source, revision);
    }),
  };
}
