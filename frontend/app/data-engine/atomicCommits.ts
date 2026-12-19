import { explicitPreachedFlag } from '@/utils/preachDateStatus';
import { projectServiceOrderStep } from '@/utils/serviceOrderStepPlacement';

import { addedRowsOf } from './addedRows';
import { ANALYSIS_RESHAPE_FRAME, sameAnalysisFrame } from './analysisReshapeFields';
import { rebaseBibleMarkAncestor } from './bibleMarkStroke';
import { pendingCommitRetirement, retireCommitJournal } from './commitJournal';
import { COUNCIL_ASSEMBLY } from './councilAssemblyAction';
import { COUNCIL_TOPIC_KIND } from './councilTopicKindAction';
import { projectCouncilTopicOnDocument } from './councilTopicPlacement';
import { councilTopicConflictCode, councilTopicTransitionRefusal } from './councilTopicTransition';
import { onCreatedDocument } from './creationFields';
import { datedRowTarget, isCapturedDateConflict } from './datedRowAction';
import { followsStandaloneCreation, initializePendingRemoval, isRemovalAfterStandaloneCreation, provesStandaloneCreation } from './deletionOrdering';
import { capturedDocumentField, documentFieldPath, documentFieldTargets, isLongTextDocumentField, pendingDocumentFieldAncestor } from './documentFieldAction';
import { rebaseOptionalPrayerTags } from './documentTagMembership';
import { prepareAtomicDomainCommand } from './domainPolicy';
import { sharesEditorOpening } from './editorIdentity';
import { rebaseQueuedExegeticalPoint } from './exegeticalPointCapture';
import { own, readField, writeField } from './fieldValues';
import { groupFlowCopySources, groupFlowRetirementSources } from './groupFlowTopology';
import { GROUP_MEETING_FIELDS, meetingFieldTarget, replacedMeetingField } from './groupMeetingFieldAction';
import { mergeGroupFlowRebase, projectGroupStepOnDocument } from './groupStepPlacement';
import { isCapturedHardQuestionBasisConflict } from './hardQuestionBasisFields';
import { appendHardQuestionGroup, HARD_QUESTION_GROUP_CREATE } from './hardQuestionGroupCreation';
import { HARD_QUESTION_GROUP_TITLE } from './hardQuestionGroupTitleAction';
import { hardQuestionPlacementField } from './hardQuestionPlacement';
import { hardQuestionRankOpening, HARD_QUESTION_REORDER, type CapturedHardQuestionRankWitness, type HardQuestionRankScope, type HardQuestionRankWitnessProof } from './hardQuestionRankOrder';
import { isCapturedThemeOrderConflict } from './hardQuestionThemeOrder';
import { isCapturedHomileticConflict } from './homileticPlanCapture';
import { membershipEditorId, projectCapturedMembership, seriesCommandParticipant } from './membershipIntent';
import { membershipStageChanged } from './membershipStageKey';
import { isOccasionPassagesConflict } from './occasionPassagesField';
import { mergeOutlineAfterAcknowledgement } from './outlinePlacementRepair';
import { outlinePlacementField } from './outlinePlacementResource';
import { projectResourceOutlinePoint } from './outlinePointPlacement';
import { showsOutlineSubpoints } from './outlineSubpointMove';
import { dependsOn, shownPredecessor, waitsForOwnWords } from './ownSaveLine';
import { PLAN_CELL, planTextOf, wasAndIsWhole } from './planCellAction';
import { isCapturedPreachDateFieldConflict, preachDateRebaseChoices, retainAuthoredChurch } from './preachDateFieldAction';
import { alignImplicitPreachStatuses, isCapturedPreachStatusConflict, replacedPreachStatusRows, retainPreachStatusIntent } from './preachStatusAction';
import { equalValues, mergeDocumentAfterAcknowledgement, mergeDocumentFields, MAX_RELATION_RESOURCES } from './protocol';
import { isCapturedRowConflict } from './rowFieldAction';
import { captureQueuedCreationRowFields, isCapturedAutosaveRowFieldConflict, retainQueuedRepeats, retainQueuedThoughtPlacements } from './rowFieldAutosave';
import { projectScratchPlacement } from './scratchPlacementAction';
import { rebaseSermonChurchFill } from './sermonChurchFill';
import { planUndoFollowupOpening, SERMON_TEXT_ROOTS, sermonTextLeaves, type SermonTextOpenings } from './sermonTextOpenings';
import { SERVICE_ORDER_FLAG_TARGET, SERVICE_ORDER_STEP_BODY_TARGET, SERVICE_ORDER_STEP_SCRIPTURE_LIST, SERVICE_ORDER_STEP_TITLE_TARGET } from './serviceOrderStepAction';
import { placementSteps } from './serviceOrderStepPlacement';
import { coversCommittedEffect } from './snapshotFreshness';
import { sourceNoteQueueRebase } from './sourceNoteLinkCapture';
import { captureStudyNoteReferenceChange, hasStudyNoteReferenceReview, isTimedStudyNoteReference } from './studyNoteReferenceMerge';

import type { CommitRequest, CommitStore, ExactMembershipChoice, TrackCommitAnswer } from './commits';
import type { DataEngineRuntime } from './runtime';
import type { CommandResult, DocumentData, EngineMetadata, JournalEntry, ResourceRef, ResourceSnapshot } from './types';

export interface AtomicCommitIdentity { id: string; participants: string[]; kind?: 'create-member' | 'council-carry' | 'analysis-reshape' | typeof HARD_QUESTION_GROUP_CREATE | typeof HARD_QUESTION_REORDER;
  hardQuestionRankWitnesses?: CapturedHardQuestionRankWitness[]; hardQuestionRankScope?: HardQuestionRankScope | null;
  hardQuestionRankScopeRequests?: string[] }
const sameResource = (a: ResourceRef, b: ResourceRef) => a.collection === b.collection && a.id === b.id;

/** Actions whose existing document editors can follow the complete saved effect. */
export function isLiveWholeAction(request: CommitRequest): boolean {
  return request.atomic?.kind === 'council-carry' || request.atomic?.kind === 'analysis-reshape';
}

/** These ordinary Saves lose their queue dependency, but their authored words remain. */
export function isRetiredActionDependent(request: CommitRequest): boolean {
  const collection = request.baseline.resource.collection;
  return Boolean(request.cancelledByAction && !request.atomic && !request.transferredTo
    && (collection === 'councils' || collection === 'studyNotes'));
}

/** Project only whole-action cancellations newest first, while each held predecessor can
 * still supply its authored words. Delivery and other results retain their original order. */
export function orderActionProjections(requests: readonly CommitRequest[]): readonly CommitRequest[] {
  const rollback = (request: CommitRequest) => request.state === 'cancelled' && request.cancelledByAction
    && (isLiveWholeAction(request) || isRetiredActionDependent(request));
  const cancelled = requests.filter(rollback);
  if (cancelled.length < 2) return requests;
  let next = cancelled.length;
  return requests.map(request => rollback(request) ? cancelled[--next] : request);
}

/** The same predecessor rebase is used for ordinary and atomic saved intent. */
/** Rebase words that belong to the same Save after projecting its position on both copies. */
function initializePlacement(record: CommitRequest, snapshot: ResourceSnapshot,
  basis: DocumentData | null, placed: DocumentData | null): CommitRequest {
  const merged = mergeDocumentFields(basis, record.value, placed);
  const common = { ...record, initialized: true, working: snapshot };
  if (merged.conflicts.length) return { ...common, state: 'conflict',
    result: { kind: 'conflict', operationId: record.id, snapshot, conflicts: merged.conflicts } };
  return { ...common, intended: merged.value.exists ? merged.value.value as DocumentData : snapshot.value };
}

function continueAfterRefusedRank(record: CommitRequest, previous: CommitRequest): CommitRequest {
  const shown = previous.value, stored = previous.working, draft = record.value;
  const independent: CommitRequest = { ...record, settledHardQuestionRankPredecessor: true };
  if (shown && stored.value?.userId === record.owner && sameResource(stored.resource, record.baseline.resource)
    && !stored.metadata?.deleted && (!record.baseline.metadata || record.baseline.metadata.generation === stored.metadata?.generation)) {
    if (!draft) return initializePlacement(independent, stored, writeField(shown, ['rank'], readField(stored.value, ['rank'])), stored.value);
    // Rank changes belong to the failed order. A separate Save of the question's words
    // can still apply its own fields against the last proven row.
    if (equalValues(hardQuestionRankOpening(shown), hardQuestionRankOpening(draft))) {
      return initializePlacement(independent, stored, shown, stored.value);
    }
  }
  return { ...independent, initialized: true, state: 'refused',
    result: { kind: 'refused', operationId: record.id, code: 'hard-question-order-changed' } };
}

/**
 * THIS DEVICE'S OWN UNBROKEN RUN OF COMMITS, as it stands after the answer to `predecessor`: every revision in
 * (base, head] is this device's own writing.
 *
 * - The answer's revision is the predecessor's own writing when the head names the operation the server
 *   committed for it. The run reaches further back when the predecessor was itself prepared on the answer right
 *   before (`ownRun` is kept on each prepared command, because an answered command leaves the queue before the
 *   one after next is prepared).
 * - A command that changed nothing is answered with the very copy it was prepared on: no revision was written,
 *   and the run stands as it was.
 * - A write of another device in between starts the run anew; an answer that is somebody else's writing has none.
 */
function ownRunAfter(predecessor: CommitRequest | undefined): { base: number; head: number } | undefined {
  const result = predecessor?.result?.kind === 'acknowledged' ? predecessor.result : undefined;
  const head = result?.snapshot.metadata;
  if (!predecessor || !result || !head) return undefined;
  const earlier = predecessor.ownRun;
  if (earlier && head.revision === earlier.head) return earlier;
  if (head.operationId !== (result.committed?.operationId ?? result.operationId)) return undefined;
  return { base: earlier && earlier.head === head.revision - 1 ? earlier.base : head.revision - 1, head: head.revision };
}

/**
 * Prepares a queued command to be sent, and notes how far this device's own run of commits reaches behind it.
 * What an earlier preparation noted about the answer it stood on (`ownRun`, `outlineSubpointSeen`) is dropped
 * first: a command prepared again stands on another answer. The rows its queue added are carried the same way (`addedRows`).
 */
export function initializeCommit(record: CommitRequest, records: readonly CommitRequest[]): CommitRequest | null {
  if (waitsForOwnWords(record, records)) return null;
  const { ownRun: _run, outlineSubpointSeen: _seen, addedRows: _rows, ...authored } = record;
  const initialized = initializeAfterPredecessor(authored, records);
  if (!initialized) return initialized;
  const predecessor = record.predecessor ? records.find(candidate => candidate.id === record.predecessor) : undefined;
  const run = ownRunAfter(predecessor), addedRows = addedRowsOf(initialized, predecessor), texts = run && textsSeenThrough(run, record, predecessor!);
  return run || addedRows ? { ...initialized, ...(run && { ownRun: run }), ...(addedRows && { addedRows }),
    ...(texts && { sermonTextContinuation: { ...initialized.sermonTextContinuation, ...texts } }) } : initialized;
}

/**
 * WHAT A SAVE KNEW, THE NEXT SAVE OF THE SAME QUEUE KNOWS. A point can be removed, brought back and the sermon edited elsewhere before its text is written.
 * While every revision since is this device's own writing, the person had nobody else's words before him, and the edit names the answer's revision.
 */
function textsSeenThrough({ base, head }: { base: number; head: number }, record: CommitRequest, predecessor: CommitRequest): SermonTextOpenings | undefined {
  const { baseline, value, sermonTextOpenings: openings } = record;
  if (baseline.resource.collection !== 'sermons' || !baseline.metadata) return;
  const plans = [predecessor.value, value, baseline.value].map(planTextOf);
  const texts = SERMON_TEXT_ROOTS.flatMap(root => {
    const shown = sermonTextLeaves(root, predecessor.value?.[root]);
    return [...sermonTextLeaves(root, value?.[root])].flatMap(([key, { path, value: words }]) => {
      const observed = openings && own(openings, key) ? openings[key] : baseline.metadata!.revision, [before, after] = plans.map(plan => plan[path[1]] ?? '');
      return equalValues(shown.get(key)?.value, words) || observed === null || observed < base
        || (root === 'planText' && !wasAndIsWhole(path[1], { before, after }, ...plans)) ? [] : [[key, head] as const];
    });
  });
  return texts.length ? Object.fromEntries(texts) : undefined;
}

function initializeAfterPredecessor(record: CommitRequest, records: readonly CommitRequest[]): CommitRequest | null {
  if (record.removalLineage) return initializePendingRemoval(record, records);
  const follows = record.predecessor && records.find(candidate => candidate.id === record.predecessor);
  const predecessor = follows && shownPredecessor(record, follows);
  if (!record.atomic && predecessor && ['refused', 'conflict', 'cancelled'].includes(predecessor.state)) {
    if (predecessor.atomic?.kind === HARD_QUESTION_REORDER) return continueAfterRefusedRank(record, predecessor);
    const resource = record.baseline.resource;
    if (resource.collection === 'series' && record.retentionScope && record.editorId === membershipEditorId(record.retentionScope, resource.id)
      && predecessor.owner === record.owner && sameResource(predecessor.baseline.resource, resource)) {
      // A single-series action waits for the same earlier Save as an atomic move.
      return { ...record, initialized: true, state: 'refused',
        result: { kind: 'refused', operationId: record.id, code: 'atomic-predecessor-conflict' } };
    }
  }
  if (predecessor && isRemovalAfterStandaloneCreation(record)
    && !['queued', 'prepared'].includes(predecessor.state)
    && !(followsStandaloneCreation(record, predecessor) && provesStandaloneCreation(predecessor))) {
    return { ...record, initialized: true, state: 'refused',
      result: { kind: 'refused', operationId: record.id, code: 'decision-changed' } };
  }
  if (record.predecessor && (!predecessor || predecessor.state !== 'acknowledged')) return null;
  if (predecessor && predecessor.result?.kind === 'acknowledged') {
    const snapshot = predecessor.result.snapshot;
    if (record.serviceOrderPlacement && snapshot.value) {
      if ((snapshot.metadata?.generation ?? null) !== record.serviceOrderPlacement.generation) {
        return { ...record, initialized: true, state: 'refused', result: { kind: 'refused', operationId: record.id, code: 'generation-mismatch' } };
      }
      const { rank } = record.serviceOrderPlacement;
      return initializePlacement(record, snapshot,
        predecessor.value && { ...predecessor.value, rank }, { ...snapshot.value, rank });
    }
    if (record.serviceOrderStepPlacement && snapshot.value) {
      const move = record.serviceOrderStepPlacement;
      if (move.generation !== null && snapshot.metadata?.generation !== move.generation) {
        return { ...record, initialized: true, state: 'refused', result: { kind: 'refused', operationId: record.id, code: 'generation-mismatch' } };
      }
      const placeStep = (document: DocumentData | null) => {
        const steps = placementSteps(document?.steps);
        const projected = steps && projectServiceOrderStep(steps, move.placement.stepId, move.placement.destination);
        return projected ? { ...document, steps: projected } : document;
      };
      return initializePlacement(record, snapshot, placeStep(predecessor.value), placeStep(snapshot.value));
    }
    if (record.councilTopicPlacement && snapshot.value) {
      const move = record.councilTopicPlacement;
      if (move.generation !== null && snapshot.metadata?.generation !== move.generation) {
        return { ...record, initialized: true, state: 'refused', result: { kind: 'refused', operationId: record.id, code: 'generation-mismatch' } };
      }
      return { ...record, initialized: true, working: snapshot, intended: projectCouncilTopicOnDocument(snapshot.value, move) };
    }
    if (record.groupFlowStepPlacement && snapshot.value) {
      const move = record.groupFlowStepPlacement;
      if (move.generation !== null && snapshot.metadata?.generation !== move.generation) {
        return { ...record, initialized: true, state: 'refused', result: { kind: 'refused', operationId: record.id, code: 'generation-mismatch' } };
      }
      return { ...record, initialized: true, working: snapshot, intended: projectGroupStepOnDocument(snapshot.value, move) };
    }
    if (record.scratchPlacement && snapshot.value) {
      const generation = record.baseline.metadata?.generation;
      const sameGeneration = !generation || generation === snapshot.metadata?.generation;
      // Let the server classify an unavailable named gap using the captured placement and its latest snapshot.
      // Keep the acknowledged scratch list as the field basis, without projecting a stale copy over it.
      const intended = sameGeneration ? (projectScratchPlacement(snapshot.value, record.scratchPlacement)
        ?? (record.scratchPlacement.anchor ? snapshot.value : null)) : null;
      return intended ? { ...record, initialized: true, working: snapshot, intended }
        : { ...record, initialized: true, state: 'refused',
          result: { kind: 'refused', operationId: record.id, code: 'decision-changed' } };
    }
    if (record.outlinePointPlacement && snapshot.value) {
      const move = record.outlinePointPlacement;
      if (move.generation !== null && snapshot.metadata?.generation !== move.generation) {
        return { ...record, initialized: true, state: 'refused', result: { kind: 'refused', operationId: record.id, code: 'generation-mismatch' } };
      }
      const placePoint = (document: DocumentData | null) =>
        projectResourceOutlinePoint(snapshot.resource.collection, document, move) ?? document;
      return initializePlacement(record, snapshot, placePoint(predecessor.value), placePoint(snapshot.value));
    }
    if (record.seriesMembership && record.value && predecessor.value && snapshot.value) {
      if (record.baseline.metadata && snapshot.metadata?.generation !== record.baseline.metadata.generation) {
        return { ...record, initialized: true, state: 'refused', result: { kind: 'refused', operationId: record.id, code: 'generation-mismatch' } };
      }
      const { items, sermonIds } = predecessor.value;
      const opening: DocumentData = {};
      if (items !== undefined) opening.items = items;
      if (sermonIds !== undefined) opening.sermonIds = sermonIds;
      const operationId = record.seriesMembership.reorder
        ? predecessor.command?.operationId ?? predecessor.id
        : predecessor.result.committed?.operationId ?? snapshot.metadata?.operationId;
      return { ...record, initialized: true, working: snapshot, intended: projectCapturedMembership(snapshot.value, record.value, record.seriesMembership, opening),
        seriesMembershipOpening: opening,
        ...(operationId && { seriesMembershipPredecessor: operationId }) };
    }
    if (record.atomic?.kind === HARD_QUESTION_GROUP_CREATE && record.hardQuestionGroupIntent) {
      const { group, existing } = record.hardQuestionGroupIntent;
      const generation = record.baseline.metadata?.generation;
      const proof = predecessor.result.committed ?? snapshot.metadata;
      if (snapshot.value && !snapshot.metadata?.deleted && snapshot.metadata?.generation === (generation ?? proof?.generation)) {
        const intended = appendHardQuestionGroup(snapshot.value, group, existing);
        if (intended) return { ...record, initialized: true, working: snapshot, intended };
      }
      return { ...record, initialized: true, state: 'refused',
        result: { kind: 'refused', operationId: record.id, code: 'decision-changed' } };
    }
    if (record.atomic?.kind === 'analysis-reshape' && !sameAnalysisFrame(predecessor.value, snapshot.value)) {
      return { ...record, initialized: true, state: 'refused', result: { kind: 'refused', operationId: record.id, code: 'resolve-version-first' } };
    }
    const request = onCreatedDocument(record, snapshot.metadata);
    const markAncestor = rebaseBibleMarkAncestor(predecessor.value, snapshot, record.baseline, record.bibleMarkStroke);
    const projectedAncestor = markAncestor ?? pendingDocumentFieldAncestor(request, predecessor.value, snapshot);
    const sameGeneration = snapshot.metadata?.generation === record.baseline.metadata?.generation;
    // The server orders the fields of a document this queue created as it orders those of a document the device had read.
    const ordered = snapshot.metadata?.generation === request.baseline.metadata?.generation;
    const undoOpening = sameGeneration || record.baseline.metadata === null
      ? planUndoFollowupOpening(projectedAncestor, record, predecessor, snapshot) : undefined;
    const ancestor = record.commentTextOpening && projectedAncestor
      ? writeField(projectedAncestor, ['content'], record.commentTextOpening) : (undoOpening ?? projectedAncestor);
    // A card moved among the cards of its own point changes the section lists and nothing else.
    const reordersCards = record.thoughtPlacementActions?.some(action => equalValues(action.before, action.after))
      && !equalValues(readField(ancestor ?? {}, ['structure']), readField(record.value ?? {}, ['structure']));
    if (sameGeneration && (record.thoughtBoardRepair || reordersCards) && ancestor && record.value && snapshot.value) {
      // The server needs the original section lists to tell an already repaired companion from the card the person moved.
      return { ...record, initialized: true, working: { ...snapshot, value: ancestor }, intended: record.value };
    }
    const field = record.outlineSubpointMoves?.length ? outlinePlacementField(snapshot.resource.collection) : undefined;
    const ownSince = field ? ownRunAfter(predecessor)?.base : undefined;
    const samePlaces = field && showsOutlineSubpoints(snapshot.value?.[field], predecessor.value?.[field],
      field === 'outline' ? 'displayed' : 'stored');
    // An old sermon gets its first generation with its first save. Only this device's entire run
    // from that save can name it. A new document also has to match its queued creation.
    const firstSave = snapshot.resource.collection === 'sermons' && record.baseline.metadata === null
      && (record.baseline.value !== null || ordered) && ownSince === 0 && samePlaces;
    if ((sameGeneration || firstSave) && record.outlineSubpointMoves?.length && field && ancestor && record.value && snapshot.value) {
      // The prior ACK may already show the desired placement through a different
      // gesture. Preserve the actual authored frames for the server's comparison.
      const predecessorId = predecessor.result.committed?.operationId ?? predecessor.result.operationId;
      const last = new Map(predecessor.outlineSubpointMoves?.map(move => [move.subPointId, move.destination]));
      const following = record.outlineSubpointMoves.filter(move => equalValues(last.get(move.subPointId), move.opening))
        .map(move => move.subPointId);
      // THE COPY THESE GESTURES WERE MADE ON NOW HAS A NUMBER. They were made on this device's own earlier
      // command before the server answered it, so they could only name the version before it. The command names
      // the answer's revision (`outlineSubpointSeen`) when two things hold: every revision between the one the
      // gestures named and the answer is this device's own writing (`ownRunAfter`), and the answer holds every
      // sub-point where this device's own plan held it when the gestures were captured (`showsOutlineSubpoints`,
      // the rule a gesture made after the answer uses). So a chain of the person's own steps is taken as made,
      // with no question about a step of their own. The stamps stay as authored. A write of another device in
      // between, or sub-points standing elsewhere, names nothing, and the server compares as before.
      const seen = snapshot.metadata && samePlaces && ownSince !== undefined
        && record.outlineSubpointMoves.every(move => move.observedRevision >= ownSince) ? snapshot.metadata.revision : undefined;
      // A move captured during delivery may already show a newer server revision
      // than its queued predecessor. The gesture owns the rows, never the counters.
      const revision = readField(snapshot.value, ['rev']);
      const working = field === 'outline' ? writeField(ancestor, ['rev'], revision) : ancestor;
      const intended = field === 'outline' ? writeField(record.value, ['rev'], revision) : record.value;
      return { ...record, initialized: true, working: { ...snapshot, value: working }, intended,
        ...(seen !== undefined && { outlineSubpointSeen: seen }),
        ...(following.length && { outlineSubpointPredecessor: { operationId: predecessorId, childIds: following } }) };
    }
    const preachingChoices = ordered ? preachDateRebaseChoices(snapshot, ancestor, request.preachDateFieldActions) : [];
    const replacement = GROUP_MEETING_FIELDS.flatMap(field => {
      const action = record.groupMeetingFieldActions?.[field];
      return (action && replacedMeetingField(snapshot, field, action)) || [];
    });
    const statusChoices = sameGeneration ? replacedPreachStatusRows(snapshot, record.preachStatusActions) : [];
    const scopedChoices = [...replacement, ...preachingChoices, ...statusChoices];
    if (scopedChoices.length) return { ...record, initialized: true, state: 'conflict',
      result: { kind: 'conflict', operationId: record.id, snapshot, conflicts: scopedChoices } };
    const churchFill = sameGeneration ? record.sermonChurchFill : undefined;
    // Keep a new row's original inferred value on the wire. Only the server
    // transaction knows which sermon church is current when the row is saved.
    const authoredDates = churchFill ? rebaseSermonChurchFill(predecessor.value?.preachDates, record.value?.preachDates, snapshot.value?.preachDates,
      { exists: true, value: churchFill.church }, churchFill) : record.value?.preachDates;
    const dates = sameGeneration ? alignImplicitPreachStatuses(ancestor?.preachDates, authoredDates,
      snapshot.value?.preachDates, record.preachStatusActions) : undefined;
    const authored = record.value && dates !== undefined && dates !== record.value.preachDates ? { ...record.value, preachDates: dates } : record.value;
    const outline = sameGeneration && ancestor && authored && record.baseline.resource.collection === 'sermons'
      && !equalValues(ancestor.outline, authored.outline) ? mergeOutlineAfterAcknowledgement({
        protocol: 1, kind: 'update', owner: record.owner, resource: record.baseline.resource, operationId: record.id,
        generation: record.baseline.metadata?.generation ?? null, dependsOn: [],
        thoughtPlacementActions: record.thoughtPlacementActions,
      }, ancestor, authored, snapshot) : undefined;
    const sourceNotes = sourceNoteQueueRebase(snapshot, record.sourceNoteLink);
    const group = record.baseline.resource.collection === 'groups' && sameGeneration;
    const groupCopies = group && ancestor && authored ? groupFlowCopySources(ancestor, authored) : [];
    const groupRetirements = group && ancestor && authored ? groupFlowRetirementSources(ancestor, authored) : [];
    const ordinary = outline ?? (group ? mergeGroupFlowRebase(ancestor, authored, snapshot.value, groupCopies)
      : rebaseOptionalPrayerTags(record.baseline.resource.collection, ancestor, authored, snapshot.value,
        sameGeneration && snapshot.metadata?.studyNoteReferenceAliases?.length
          ? mergeDocumentAfterAcknowledgement(ancestor, authored, snapshot)
          : mergeDocumentFields(sourceNotes ? sourceNotes.align(ancestor) : ancestor, sourceNotes ? sourceNotes.align(authored) : authored, snapshot.value)));
    const exegetical = !outline && sameGeneration && ordinary.conflicts.some(({ path }) =>
      path[0] === 'preparation' && path[1] === 'exegeticalPlan')
      ? rebaseQueuedExegeticalPoint(ancestor, authored, snapshot.value, record.exegeticalPlanActions) : undefined;
    const rebased = exegetical?.rebased ?? ordinary;
    const target = datedRowTarget(record.baseline.resource.collection);
    const action = target && record[target.evidence];
    const isDateConflict = (conflict: typeof rebased.conflicts[number]) => target && action && isCapturedDateConflict(conflict, action, target);
    const combined = rebased.value.exists ? rebased.value.value as DocumentData : null;
    const placed = ordered ? retainQueuedThoughtPlacements(combined, ancestor, authored, snapshot.value, request.thoughtPlacementActions) : combined;
    const merged = ordered ? retainQueuedRepeats(placed, ancestor, authored, snapshot.value, request) : placed;
    if (sameGeneration && record.baseline.resource.collection === 'councils' && !equalValues(predecessor.value?.topics, record.value?.topics)) {
      const code = councilTopicConflictCode(rebased.conflicts)
        ?? councilTopicTransitionRefusal(predecessor.value?.topics, record.value?.topics, snapshot.value?.topics, merged?.topics);
      if (code) return { ...record, initialized: true, state: 'refused', result: { kind: 'refused', operationId: record.id, code } };
    }
    const church = ordered ? retainAuthoredChurch(merged, snapshot, request.preachDateFieldActions) : merged;
    const withPreachStatus = sameGeneration ? retainPreachStatusIntent(church, snapshot, record.preachStatusActions) : church;
    const intended = sourceNotes ? sourceNotes.restore(withPreachStatus) : withPreachStatus;
    const flag = record.preachStatusActions?.length ? explicitPreachedFlag(intended?.preachDates, false) : undefined;
    const stepFlag = record.serviceOrderFlagActions?.flagged;
    const stepTitle = record.serviceOrderStepTitleActions?.title;
    const stepBody = record.serviceOrderStepBodyActions?.body;
    const stepScripture = record.serviceOrderStepScriptureActions?.scriptureRefs;
    const assembly = request.councilAssemblyActions?.forAssembly;
    const topicKind = request.councilTopicKindActions?.kind;
    const questionGroupTitle = record.hardQuestionGroupTitleActions?.title;
    const timedReference = sameGeneration && Boolean(record.studyNoteReferenceEvidence) && hasStudyNoteReferenceReview(rebased.conflicts);
    const longTextFields = documentFieldTargets(record.baseline.resource.collection).filter(isLongTextDocumentField);
    const canOrderLongText = (conflict: typeof rebased.conflicts[number]) => longTextFields.some(target => {
      const action = equalValues(conflict.path, documentFieldPath(target)) && capturedDocumentField(request, target);
      return action && equalValues(conflict.mine, action.after);
    });
    // The analysis is ordered as a whole, so the server needs the frame this edit was made on and the one it left.
    const isFrame = ({ path }: typeof rebased.conflicts[number]) => ANALYSIS_RESHAPE_FRAME.some(field => field === path[0]);
    const frame = sameGeneration && record.analysisFrameActionTime && ancestor && record.value && rebased.conflicts.some(isFrame)
      ? { before: ancestor, after: record.value } : undefined;
    const canOrder = ordered && rebased.conflicts.every(conflict => isDateConflict(conflict)
      || (frame && isFrame(conflict))
      || (timedReference && conflict.path[0] === 'scriptureRefs')
      || isTimedStudyNoteReference(conflict, record.studyNoteReferenceEvidence?.times)
      || canOrderLongText(conflict)
      || (record.groupFirstMeetingChange && conflict.path[0] === 'meetingDates')
      || isCapturedPreachStatusConflict(conflict, record.preachStatusActions)
      || (flag !== undefined && conflict.path.length === 1 && conflict.path[0] === 'isPreached')
      || isCapturedPreachDateFieldConflict(conflict, request.preachDateFieldActions)
      || (stepFlag && isCapturedRowConflict(conflict, stepFlag, SERVICE_ORDER_FLAG_TARGET))
      || (stepTitle && isCapturedRowConflict(conflict, stepTitle, SERVICE_ORDER_STEP_TITLE_TARGET))
      || (stepBody && isCapturedRowConflict(conflict, stepBody, SERVICE_ORDER_STEP_BODY_TARGET))
      || (assembly && isCapturedRowConflict(conflict, assembly, COUNCIL_ASSEMBLY))
      || (topicKind && isCapturedRowConflict(conflict, topicKind, COUNCIL_TOPIC_KIND))
      || (stepScripture && isCapturedRowConflict(conflict, stepScripture, SERVICE_ORDER_STEP_SCRIPTURE_LIST))
      || (questionGroupTitle && isCapturedRowConflict(conflict, questionGroupTitle, HARD_QUESTION_GROUP_TITLE))
      || isCapturedHardQuestionBasisConflict(conflict, request)
      || (record.hardQuestionPlacement && hardQuestionPlacementField(conflict.path))
      || isCapturedHomileticConflict(conflict, request)
      || isCapturedThemeOrderConflict(conflict, request)
      || (record.occasionPassagesAction && isOccasionPassagesConflict(conflict))
      || record.planCellActions?.some(action => isCapturedRowConflict(conflict, action, PLAN_CELL))
      || isCapturedAutosaveRowFieldConflict(conflict, request)
      || GROUP_MEETING_FIELDS.some(field => {
        const meeting = record.groupMeetingFieldActions?.[field];
        return meeting && isCapturedRowConflict(conflict, meeting, meetingFieldTarget(field));
      }));
    const deferDate = sameGeneration && rebased.conflicts.some(isDateConflict);
    // The question is about the copy this Save was made on: the own Save accepted before it is part of that copy, never another device's change.
    if (rebased.conflicts.length && !canOrder) return { ...record, initialized: true, state: 'conflict', working: { ...record.working, value: predecessor.value },
      result: { kind: 'conflict', operationId: record.id, snapshot, conflicts: rebased.conflicts } };
    // The preceding ACK can carry another device's references or date. The server
    // needs the actual opening for the exact field the person touched.
    const studyNoteReferenceChange = sameGeneration && snapshot.resource.collection === 'studyNotes'
      ? record.studyNoteReferenceChange ?? captureStudyNoteReferenceChange(ancestor, authored) : undefined;
    const committed = predecessor.result.committed;
    const responseOperation = snapshot.metadata?.operationId;
    const exactOperation = predecessor.command?.operationId ?? predecessor.result.operationId;
    // An older ACK can pair the same frame with a newer head but omit its original receipt revision.
    const earlierRevision = committed?.generation === snapshot.metadata?.generation ? committed?.revision
      : !committed && responseOperation !== exactOperation && sameGeneration ? record.baseline.metadata?.revision : undefined;
    const analysisFramePredecessorRevision = snapshot.resource.collection === 'studyNotes' && snapshot.value?.type === 'analysis'
      && authored?.type === 'analysis' && predecessor.value?.type === 'analysis' && earlierRevision !== undefined
      && snapshot.metadata && snapshot.metadata.revision > earlierRevision
      && sameAnalysisFrame(predecessor.value, snapshot.value) ? earlierRevision : undefined;
    // An ACK can return the newer head. Start from what this editor actually observed.
    const sermonTextRebase = snapshot.resource.collection === 'sermons' && sameGeneration;
    const sermonTextPredecessorRevision = sermonTextRebase ? record.baseline.metadata?.revision : undefined;
    const ownPriorText = (sermonTextRebase || undoOpening) && predecessor.committedSermonText
      && committed && committed.operationId === predecessor.committedSermonText.operationId
      && committed.generation === snapshot.metadata?.generation && record.editorId === predecessor.editorId
      && (sermonTextPredecessorRevision ?? 0) < committed.revision;
    const sermonTextContinuation = ownPriorText ? Object.fromEntries(SERMON_TEXT_ROOTS.flatMap(root => {
      const opening = root === 'planText' && undoOpening ? undoOpening : predecessor.value;
      const shown = sermonTextLeaves(root, opening?.[root]), live = sermonTextLeaves(root, snapshot.value?.[root]);
      return predecessor.committedSermonText!.changes.filter(({ key, path, after }) => path[0] === root
        && equalValues(shown.get(key)?.value ?? { exists: false }, after)
        && equalValues(live.get(key)?.value ?? { exists: false }, after))
        .map(({ key }) => [key, committed.revision]);
    })) : undefined;
    // Older captures have no saved row lineage. Recover it only inside the same editor's known queue.
    const creationRowOpening = record.baseline.value === null && !record.creationRowOpening && predecessor.owner === record.owner
      && sharesEditorOpening(record.editorId, predecessor.editorId)
      ? captureQueuedCreationRowFields(record.baseline, record.value, predecessor, records) : undefined;
    if (frame && snapshot.value && intended) {
      const withFrame = (document: DocumentData, side: DocumentData) =>
        ANALYSIS_RESHAPE_FRAME.reduce((value, field) => writeField(value, [field], readField(side, [field])), document);
      return { ...record, initialized: true, working: { ...snapshot, value: withFrame(snapshot.value, frame.before) }, intended: withFrame(intended, frame.after),
        analysisFrameOpeningMatches: true, analysisFramePredecessorRevision: record.baseline.metadata!.revision };
    }
    return { ...record, initialized: true, working: snapshot,
      ...(creationRowOpening && Object.keys(creationRowOpening).length && { creationRowOpening }),
      ...(sermonTextPredecessorRevision !== undefined && { sermonTextPredecessorRevision }),
      ...(sermonTextContinuation && Object.keys(sermonTextContinuation).length && { sermonTextContinuation }),
      ...(studyNoteReferenceChange && { studyNoteReferenceChange }),
      ...(analysisFramePredecessorRevision !== undefined && { analysisFramePredecessorRevision }),
      ...(record.analysisFrameActionTime && { analysisFrameOpeningMatches: sameGeneration && sameAnalysisFrame(ancestor, snapshot.value) }),
      intended: intended && flag !== undefined ? { ...intended, isPreached: flag } : intended,
      ...(exegetical && { exegeticalQueueBasis: exegetical.basis }),
      ...(groupCopies.length && { rebasedGroupCopySources: groupCopies }),
      ...(groupRetirements.length && { rebasedGroupRetirements: groupRetirements }),
      ...(deferDate && { deferPreachDateRebase: true }), ...(markAncestor && { deferBibleMarkRebase: true }) };
  }
  return { ...record, initialized: true };
}

export class IncompleteAtomicOwnershipError extends Error {
  constructor() {
    super('Incomplete atomic commit ownership');
    this.name = 'IncompleteAtomicOwnershipError';
  }
}

/** Atomic participants share ownership, never a second transport or journal. */
export function atomicParticipants(record: CommitRequest, records: readonly CommitRequest[]): CommitRequest[] {
  const identity = record.atomic;
  if (!identity) return [record];
  const participants = identity.participants.map(id => records.find(candidate => candidate.id === id));
  const minimum = identity.kind === HARD_QUESTION_REORDER ? 1 : 2;
  if (identity.participants.length < minimum || identity.participants.length > MAX_RELATION_RESOURCES || identity.id !== identity.participants[0]
    || new Set(identity.participants).size !== identity.participants.length || !identity.participants.includes(record.id)
    || participants.some(candidate => !candidate || candidate.owner !== record.owner || !equalValues(candidate.atomic, identity))) {
    throw new IncompleteAtomicOwnershipError();
  }
  return participants as CommitRequest[];
}

function failureFor(record: CommitRequest, result: CommandResult): CommandResult {
  if (result.kind === 'refused') return { ...result, operationId: record.id };
  // A relation conflict describes the primary resource, with participant-prefixed
  // paths. Never attach that snapshot or those paths to an unrelated editor.
  if (result.kind === 'conflict' && sameResource(result.snapshot.resource, record.baseline.resource)) {
    const conflicts = result.conflicts.filter(conflict => conflict.path[0] === record.baseline.resource.id)
      .map(conflict => ({ ...conflict, path: conflict.path.slice(1) }));
    if (conflicts.length) return { ...result, operationId: record.id, conflicts };
  }
  return { kind: 'refused', operationId: record.id, code: result.kind === 'deleted' ? 'referenced-document-deleted' : 'atomic-operation-conflict' };
}

export interface AtomicCommitContext {
  store: CommitStore;
  runtime: DataEngineRuntime;
  readConfirmed: (resource: ResourceRef) => Promise<ResourceSnapshot>;
  readCommitted?: (resource: ResourceRef, proof: EngineMetadata) => Promise<ResourceSnapshot>;
  assertCurrent: () => void;
  emit: (request: CommitRequest) => void;
  trackAnswer?: TrackCommitAnswer;
}

/** A read-only neighbor can come from a still-pending Save. Only its proven rank goes on the wire. */
function resolveRankWitnesses(primary: CommitRequest, records: readonly CommitRequest[]): HardQuestionRankWitnessProof[] | null | false {
  for (const id of primary.atomic?.hardQuestionRankScopeRequests ?? []) {
    const request = records.find(item => item.id === id);
    if (request && ['queued', 'prepared'].includes(request.state)) return null;
    if (request?.state !== 'acknowledged') return false;
  }
  const resolved: HardQuestionRankWitnessProof[] = [];
  for (const { predecessor, ...witness } of primary.atomic?.hardQuestionRankWitnesses ?? []) {
    if (!predecessor) { resolved.push(witness); continue; }
    const request = records.find(item => item.id === predecessor);
    if (request && ['queued', 'prepared'].includes(request.state)) return null;
    const resource = { collection: primary.baseline.resource.collection, id: witness.id };
    const snapshot = request?.result?.kind === 'acknowledged' ? request.result.snapshot : null;
    const generation = snapshot?.metadata?.generation ?? null;
    if (!snapshot?.value || !sameResource(snapshot.resource, resource) || snapshot.value.userId !== primary.owner
      || snapshot.metadata?.deleted || !equalValues(hardQuestionRankOpening(snapshot.value), witness.opening)
      || (witness.generation !== null && generation !== witness.generation)) {
      return false;
    }
    resolved.push({ ...witness, generation });
  }
  return resolved;
}

/** Called only by CommitQueue. Every state transition wins CAS for all participants. */
export async function advanceAtomicCommit(participants: CommitRequest[], records: readonly CommitRequest[], context: AtomicCommitContext): Promise<boolean> {
  const primary = participants[0];
  const commit = async (next: CommitRequest[]) => {
    context.assertCurrent();
    if (!context.store.compareAndSetBatch) throw new Error('Atomic commit storage is required');
    const saved = await context.store.compareAndSetBatch(next.map((record, index) => ({ previous: participants[index], next: record })));
    context.assertCurrent(); saved.forEach(context.emit); return true;
  };
  if (participants.some(record => record.unfinalized.length)) {
    await retireCommitJournal(participants, context.runtime, context.assertCurrent);
    return commit(participants.map(record => ({ ...record, unfinalized: [] })));
  }
  if (participants.some(record => !record.initialized)) {
    if (participants.some(record => !record.initialized && record.predecessor && records.some(previous => previous.id === record.predecessor
      && ['conflict', 'refused', 'cancelled'].includes(previous.state)))) {
      return commit(participants.map(record => ({ ...record, state: 'refused', result: { kind: 'refused', operationId: record.id, code: 'atomic-predecessor-conflict' } })));
    }
    const initialized = participants.map(record => record.initialized ? record : initializeCommit(record, records));
    if (initialized.some(record => !record)) return false;
    const ready = initialized as CommitRequest[];
    const failed = ready.find(record => ['conflict', 'refused'].includes(record.state));
    return commit(failed ? ready.map(record => record === failed ? record : { ...record, state: 'refused',
      result: { kind: 'refused', operationId: record.id, code: 'atomic-predecessor-conflict' } }) : ready);
  }
  if (!primary.command) {
    let command;
    const witnesses = resolveRankWitnesses(primary, records);
    if (witnesses === null) return false;
    if (witnesses === false) return commit(participants.map(record => ({ ...record, state: 'refused',
      result: { kind: 'refused', operationId: record.id, code: 'hard-question-order-changed' } })));
    try {
      command = prepareAtomicDomainCommand(primary.owner, primary.id, participants.map(seriesCommandParticipant),
        participants[1]?.hardQuestionGroupIntent, witnesses, primary.atomic?.hardQuestionRankScope);
    } catch (error) {
      const code = (error as { code?: unknown }).code;
      if (typeof code !== 'string') throw error;
      return commit(participants.map(record => ({ ...record, state: 'refused', result: { kind: 'refused', operationId: record.id, code } })));
    }
    return commit(participants.map(record => ({ ...record, command: record.id === primary.id ? command : null, submitted: record.intended, state: 'prepared' })));
  }
  const journal = await context.runtime.list(); context.assertCurrent();
  const entry = journal.find(item => item.command.operationId === primary.command!.operationId);
  const apply = (result: CommandResult) => applyAtomicAnswer(participants, result, context, commit);
  if (!entry?.result || !['acknowledged', 'conflict', 'refused'].includes(entry.state)) {
    await context.runtime.submit(primary.command); context.assertCurrent();
    context.trackAnswer?.(primary, apply);
    return false;
  }
  return apply(entry.result);
}

async function applyAtomicAnswer(participants: CommitRequest[], result: CommandResult, context: AtomicCommitContext,
  commit: (next: CommitRequest[]) => Promise<boolean>): Promise<boolean> {
  const primary = participants[0];
  if (result.kind !== 'acknowledged') return commit(participants.map(record => {
    const projected = failureFor(record, result);
    return { ...record, state: projected.kind === 'conflict' ? 'conflict' : 'refused', result: projected };
  }));
  // A proved series move can discover an old destination in the transaction.
  // Retain its acknowledgement on the root until the engine caches that effect.
  const additional = primary.seriesMembership ? result.affected?.filter(effect =>
    !participants.some(record => sameResource(effect.resource, record.baseline.resource))) : undefined;
  const related = additional?.length ? result.relatedSnapshots?.filter(snapshot => additional.some(effect => sameResource(effect.resource, snapshot.resource))) : undefined;
  const accepted = await Promise.all(participants.map(async record => {
    const resource = record.baseline.resource;
    const main = sameResource(resource, result.snapshot.resource);
    const proof = main ? result.committed ?? result.snapshot.metadata : result.affected?.find(effect => sameResource(effect.resource, resource))?.metadata;
    let snapshot = main ? result.snapshot : result.relatedSnapshots?.find(candidate => sameResource(candidate.resource, resource));
    if (!proof || proof.operationId !== primary.command!.operationId) throw new Error('Atomic acknowledgement is missing participant proof');
    if (!snapshot) snapshot = await (context.readCommitted ? context.readCommitted(resource, proof) : context.readConfirmed(resource));
    context.assertCurrent();
    if (!coversCommittedEffect(snapshot, resource, proof) || (snapshot.value && snapshot.value.userId !== primary.owner)) {
      throw new Error('Atomic acknowledgement does not prove participant content');
    }
    // Atomic captures own only their action fields. Server merge output,
    // including fields changed by another device, is the confirmed participant.
    return { ...record, working: snapshot, intended: snapshot.value, command: null, submitted: null,
      sequence: record.sequence + 1, state: 'acknowledged' as const,
      result: { kind: 'acknowledged' as const, operationId: record.id, snapshot, committed: proof,
        ...(main && additional?.length && { affected: additional, ...(related?.length && { relatedSnapshots: related }) }) },
      unfinalized: [primary.command!.operationId] };
  }));
  return commit(accepted);
}


/** Replacing failed intent retires its whole relation and dependent local chain. */
export function cancellationScope(records: readonly CommitRequest[], editorId: string, additionalIds: readonly string[], includeCancelled = false): CommitRequest[] {
  const selected = new Set(records.filter(record => record.editorId === editorId || additionalIds.includes(record.id)).map(record => record.id));
  let added: boolean;
  do {
    added = false;
    for (const record of records) if (selected.has(record.id) || dependsOn(record).some(id => selected.has(id))) {
      for (const participant of atomicParticipants(record, records)) if (!selected.has(participant.id)) { selected.add(participant.id); added = true; }
    }
  } while (added);
  return records.filter(record => selected.has(record.id) && record.state !== 'acknowledged' && (includeCancelled || record.state !== 'cancelled'));
}

/** Shared by the authoritative queue guard and the action's presentation. */
export function canCancelSavedIntent(records: readonly CommitRequest[], journal: readonly JournalEntry[]): boolean {
  const unsafe = records.some(record => record.command && !['conflict', 'refused'].includes(record.state)
    && !journal.some(entry => entry.command.operationId === record.command!.operationId && ['conflict', 'refused'].includes(entry.state)));
  return !unsafe && records.some(record => ['conflict', 'refused'].includes(record.state));
}

export async function cancelActionCommits(records: readonly CommitRequest[], roots: readonly string[], context: AtomicCommitContext,
  exact?: ExactMembershipChoice): Promise<void> {
  if (exact) {
    const revisions = new Map(exact.requestRevisions.map(({ id, revision }) => [id, revision]));
    if (records.length !== revisions.size || records.some(record => revisions.get(record.id) !== record.revision
      || (record.state !== 'refused' && record.state !== 'conflict'))) throw membershipStageChanged();
  }
  if (!records.length) return;
  const changes = records.map(previous => ({
    previous, next: { ...previous, state: 'cancelled' as const, cancelledByAction: true as const, unfinalized: pendingCommitRetirement(previous) },
  }));
  // Recheck the full dependency scope in the transaction before retiring the action and its dependents.
  const saved = exact ? await cancelProvedMembership(changes, roots, context, exact)
    : await context.store.compareAndSetBatch?.(changes, roots);
  if (!saved) throw new Error('Atomic commit storage is required');
  context.assertCurrent(); orderActionProjections(saved).forEach(context.emit);
}

function cancelProvedMembership(changes: readonly { previous: CommitRequest; next: CommitRequest }[], roots: readonly string[],
  context: AtomicCommitContext, exact: ExactMembershipChoice): Promise<CommitRequest[]> {
  if (!context.store.validatesMembershipChoiceSource || !context.store.compareAndSetWithCheckpoint) throw membershipStageChanged();
  return exact.withConfirmedCopy((stored, signal) => context.store.compareAndSetWithCheckpoint!(changes, () => {
    context.assertCurrent();
    exact.assertStillShown();
    return { editorRecords: [], manualRecoveries: [], membershipSource: { source: exact.source, stored, proof: exact.proof } };
  }, roots, signal));
}
