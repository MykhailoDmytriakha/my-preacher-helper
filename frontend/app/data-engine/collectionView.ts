import { submittedCommentKind, type CommentKindSeen } from './commentKindAction';
import { submittedCommentPlace, type CommentPlaceSeen } from './commentPlaceAction';
import { onCreatedDocument } from './creationFields';
import { followsStandaloneCreation, isRemovalAfterStandaloneCreation, pendingRemovalGeneration } from './deletionOrdering';
import { submittedDocumentTitle, submittedPrayerStatus, submittedPrayerText, submittedStudyNoteType, submittedTagColor } from './documentFieldAction';
import { submittedTagBasis } from './documentTagCapture';
import { editedDocument } from './editedVersion';
import { HARD_QUESTION_GROUP_CREATE } from './hardQuestionGroupCreation';
import { hardQuestionGroupTitleOpenings } from './hardQuestionGroupTitleAction';
import { HARD_QUESTION_REORDER } from './hardQuestionRankOrder';
import { projectManualSelection } from './manualScope';
import { isSeriesMembershipRequest, SERIES_MEMBERSHIP_FIELDS } from './membershipIntent';
import { isOccasionTopicDeletion, occasionDeletionSnapshots, occasionDeletionState } from './occasionTopicDeletion';
import { replaySavedChoiceDelta } from './savedDelta';
import { DataSession } from './session';
import { canReplaceSnapshot } from './snapshotFreshness';
import { submittedWorkCheckpoint } from './submittedWork';

import type { CommitRequest } from './commits';
import type { DocumentTitleSeen, StudyNoteTypeSeen, TagColorSeen } from './documentFieldAction';
import type { DocumentTagOpening } from './documentTagCapture';
import type { HardQuestionGroupTitleOpening } from './hardQuestionGroupTitleAction';
import type { OccasionTopicDeletionState } from './occasionTopicDeletion';
import type { PrayerStatusOpening } from './prayerStatusAction';
import type { PrayerTextOpenings } from './prayerTextAction';
import type { DocumentData, JournalEntry, ResourceRef, ResourceSnapshot, ServiceOrderPlacementCapture, ServiceOrderStepPlacementCapture } from './types';

/** Read-only presentation; its value must never be used as an editor's confirmed baseline. */
export interface CollectionDocumentView {
  resource: ResourceRef;
  value: DocumentData | null;
  pending: boolean;
  needsAttention: boolean;
  /** Requests behind the series attention message. A matching dedicated panel can handle them. */
  attentionRequestIds?: readonly string[];
  deleting: boolean;
  /** Proven submitted first creation, kept separate from server existence. */
  creating?: true;
  pendingGroupCreation?: true;
  pendingRankOrder?: true;
  groupTitleOpenings?: Record<string, HardQuestionGroupTitleOpening>;
  occasionTopicDeletion?: OccasionTopicDeletionState;
  /** A confirmed ACK that the list has not caught up with yet; never a projected draft. */
  acknowledged?: ResourceSnapshot;
  /** Exact pending request that supplied the displayed title, never a confirmed snapshot. */
  submittedTitle?: DocumentTitleSeen;
  submittedServiceOrderPlacement?: { requestId: string; move: ServiceOrderPlacementCapture; index: number };
  submittedServiceOrderStepPlacements?: { requestId: string; move: ServiceOrderStepPlacementCapture }[];
  submittedNoteType?: StudyNoteTypeSeen;
  submittedCommentKind?: CommentKindSeen;
  submittedCommentPlace?: CommentPlaceSeen;
  submittedColor?: TagColorSeen;
  submittedPrayerStatus?: PrayerStatusOpening;
  submittedPrayerText?: PrayerTextOpenings;
  submittedTagBasis?: DocumentTagOpening;
}

/** A kind checked at another passage belongs in recovery, separate from the readable comment. */
function refusedCommentView(requests: readonly CommitRequest[], confirmed: ResourceSnapshot | undefined): ResourceSnapshot | undefined {
  let readable = confirmed;
  let refused = false;
  for (const request of requests) {
    if (request.result?.kind !== 'refused' || request.result.code !== 'comment-kind-place-changed') continue;
    refused = true;
    if (canReplaceSnapshot(readable, request.working)) readable = request.working;
  }
  return refused ? readable : undefined;
}

/** Only membership returns to the confirmed copy. Dependent text remains the author's work. */
function refusedSeriesView(requests: readonly CommitRequest[], confirmed: ResourceSnapshot | undefined,
  opening: ResourceSnapshot | undefined, draft: DocumentData | null): DocumentData | null | undefined {
  const refused = requests.filter(request => isSeriesMembershipRequest(request) && ['refused', 'conflict'].includes(request.state));
  if (!refused.length) return undefined;
  let stored = confirmed;
  for (const request of refused) {
    if (canReplaceSnapshot(stored, request.working)) stored = request.working;
    if (request.result?.kind === 'conflict' && canReplaceSnapshot(stored, request.result.snapshot)) stored = request.result.snapshot;
  }
  if (!stored?.value) return null;
  if (!draft || stored.metadata?.generation !== opening?.metadata?.generation) return stored.value;
  return projectManualSelection(draft, stored.value, SERIES_MEMBERSHIP_FIELDS.map(field => [field]));
}

export function collectionDocumentViews(owner: string, collection: string, snapshots: readonly ResourceSnapshot[], requests: readonly CommitRequest[], journal: readonly JournalEntry[] = []): CollectionDocumentView[] {
  const listed = new Map(snapshots.map(snapshot => [snapshot.resource.id, snapshot]));
  const confirmed = new Map(listed);
  const acknowledged = new Map<string, ResourceSnapshot>();
  const related = requests.filter(request => request.owner === owner && request.baseline.resource.collection === collection);
  // ACK may arrive before the feed read. Keep its proven content visible throughout
  // that interval, without upgrading collection completeness or server freshness.
  const accepted = related.flatMap(request => request.result?.kind === 'acknowledged' ? [request.result.snapshot] : []);
  // Server-owned actions leave the readable documents in place until their acknowledged effects.
  for (const entry of journal) {
    if (entry.command.owner !== owner || entry.result?.kind !== 'acknowledged') continue;
    if (collection === 'studyNoteShareLinks' && entry.command.resource.collection === collection) {
      accepted.push(entry.result.snapshot, ...(entry.result.relatedSnapshots ?? []).filter(snapshot => snapshot.resource.collection === collection));
    } else {
      accepted.push(...occasionDeletionSnapshots(entry, collection));
    }
  }
  for (const snapshot of accepted) {
    if (canReplaceSnapshot(confirmed.get(snapshot.resource.id), snapshot)) {
      confirmed.set(snapshot.resource.id, snapshot);
      const previous = listed.get(snapshot.resource.id);
      if (!previous || !canReplaceSnapshot(snapshot, previous)) acknowledged.set(snapshot.resource.id, snapshot);
    }
  }
  const views = new Map<string, CollectionDocumentView>([...confirmed].map(([id, snapshot]) => [id, {
    resource: snapshot.resource, value: snapshot.value, pending: false, needsAttention: false, deleting: false,
    ...(acknowledged.has(id) ? { acknowledged: acknowledged.get(id)! } : {}),
    ...(collection === 'hardQuestionThemes' && { groupTitleOpenings: hardQuestionGroupTitleOpenings(snapshot.value, snapshot) }),
  }]));
  const ids = new Set(related.filter(request => !['acknowledged', 'cancelled'].includes(request.state)).map(request => request.baseline.resource.id));
  for (const id of ids) {
    const resource = { collection, id };
    let checkpoint = submittedWorkCheckpoint(owner, resource, related);
    if (checkpoint) {
      const session = DataSession.restore(checkpoint);
      // Use the editor's acceptance rule for already-acknowledged ancestors too:
      // their independently merged fields belong in every presentation of the chain.
      for (const requestId of Object.keys(checkpoint.pending)) {
        const request = related.find(item => item.id === requestId)!;
        session.applyCommit(request);
      }
      checkpoint = session.checkpoint();
    }
    const documentRequests = related.filter(request => request.baseline.resource.id === id);
    const unsettled = documentRequests.filter(request => !['acknowledged', 'cancelled'].includes(request.state));
    const needsAttention = !checkpoint || checkpoint.conflicts.length > 0 || unsettled.some(request => ['conflict', 'refused'].includes(request.state));
    // A field changed in the list before the creation is answered is an edit of the document that creation will make.
    const edited = checkpoint ? { ...checkpoint, confirmed: editedDocument(checkpoint) } : checkpoint;
    const queued = edited === checkpoint ? unsettled : unsettled.map(request => onCreatedDocument(request, edited?.confirmed.metadata));
    const submittedTitle = submittedDocumentTitle(edited, queued, needsAttention);
    const placement = collection === 'serviceOrders'
      ? unsettled.findLast(request => request.serviceOrderPlacement && request.state !== 'cancelled') : undefined;
    const submittedServiceOrderPlacement = placement?.serviceOrderPlacement
      ? { requestId: placement.id, move: placement.serviceOrderPlacement, index: related.indexOf(placement) } : undefined;
    const submittedServiceOrderStepPlacements = collection === 'serviceOrders' && !needsAttention
      ? unsettled.flatMap(request => request.serviceOrderStepPlacement ? [{ requestId: request.id, move: request.serviceOrderStepPlacement }] : [])
      : [];
    const commentKind = !needsAttention && collection === 'studyNotes' && submittedCommentKind(owner, edited, queued);
    const commentPlace = !needsAttention && collection === 'studyNotes' && submittedCommentPlace(owner, edited, queued);
    const submittedNoteType = submittedStudyNoteType(edited, queued, needsAttention);
    const prayerStatus = submittedPrayerStatus(checkpoint, unsettled, needsAttention);
    const prayerText = submittedPrayerText(edited, queued, needsAttention);
    const tagBasis = !needsAttention && submittedTagBasis(edited, queued);
    const submittedColor = submittedTagColor(edited, queued, needsAttention);
    // An initialized removal retains its creation ID even after the queue compacts that creation.
    const pendingRemoval = unsettled.find(request => request.removalLineage || (isRemovalAfterStandaloneCreation(request)
      && (request.initialized || related.some(prior => followsStandaloneCreation(request, prior)))));
    const saved = confirmed.get(id);
    const refusedComment = collection === 'studyNotes' ? refusedCommentView(unsettled, saved) : undefined;
    const groupCreation = unsettled.some(request => request.atomic?.kind === HARD_QUESTION_GROUP_CREATE);
    const rankOrder = unsettled.some(request => request.atomic?.kind === HARD_QUESTION_REORDER);
    const rejectedAction = unsettled.find(request => (request.atomic?.kind === HARD_QUESTION_GROUP_CREATE
      || request.atomic?.kind === HARD_QUESTION_REORDER) && ['refused', 'conflict'].includes(request.state));
    const showSavedDocument = refusedComment || rejectedAction || (pendingRemoval && (needsAttention || (saved?.value
      && (saved.metadata?.generation ?? null) !== pendingRemovalGeneration(pendingRemoval))));
    // Keep a pending deletion addressable until its acknowledgement.
    const readable = refusedComment ?? saved ?? rejectedAction?.working;
    // A question keeps the copy its Save was made on. The list shows his words over the newest one: his other Saves are in it.
    const asked = checkpoint?.draft && checkpoint.confirmed.value && saved?.value && unsettled.some(request => request.state === 'conflict')
      && saved.metadata?.generation === checkpoint.confirmed.metadata?.generation && canReplaceSnapshot(checkpoint.confirmed, saved)
      ? replaySavedChoiceDelta(resource, checkpoint.confirmed.value, checkpoint.draft, saved.value) : undefined;
    const projected = showSavedDocument ? readable?.value ?? null : asked ?? checkpoint?.draft ?? saved?.value ?? checkpoint?.confirmed.value ?? null;
    const storedMembership = collection === 'series' ? refusedSeriesView(unsettled, saved, checkpoint?.confirmed, projected) : undefined;
    const value = storedMembership === undefined ? projected : storedMembership;
    const groupTitleOpenings = collection === 'hardQuestionThemes'
      ? hardQuestionGroupTitleOpenings(value, saved ?? checkpoint?.confirmed, needsAttention ? undefined : checkpoint ?? undefined, documentRequests) : undefined;
    views.set(id, { resource, value, ...(groupTitleOpenings && { groupTitleOpenings }),
      pending: true, needsAttention, deleting: Boolean(!showSavedDocument && checkpoint && checkpoint.draft === null),
      ...(collection === 'series' && needsAttention && { attentionRequestIds: unsettled.map(request => request.id) }),
      ...(groupCreation && !rejectedAction && collection === 'hardQuestions' && { pendingGroupCreation: true }),
      ...(rankOrder && !rejectedAction && { pendingRankOrder: true }),
      ...(submittedTitle && { submittedTitle }),
      ...(submittedServiceOrderPlacement && { submittedServiceOrderPlacement }),
      ...(submittedServiceOrderStepPlacements.length > 0 && { submittedServiceOrderStepPlacements }),
      ...(submittedNoteType && { submittedNoteType }),
      ...(commentKind && { submittedCommentKind: commentKind }),
      ...(commentPlace && { submittedCommentPlace: commentPlace }),
      ...(submittedColor && { submittedColor }),
      ...(prayerStatus && { submittedPrayerStatus: prayerStatus }),
      ...(prayerText && { submittedPrayerText: prayerText }),
      ...(tagBasis && { submittedTagBasis: tagBasis }),
      ...(acknowledged.has(id) ? { acknowledged: acknowledged.get(id)! } : {}),
      ...(checkpoint && checkpoint.confirmed.value === null && !checkpoint.confirmed.metadata && checkpoint.draft !== null
        ? { creating: true as const } : {}) });
  }
  if (collection === 'occasionTopics') for (const entry of journal) {
    if (entry.command.owner !== owner || !isOccasionTopicDeletion(entry.command) || entry.state === 'acknowledged') continue;
    const row = views.get(entry.command.resource.id);
    if (row?.value) row.occasionTopicDeletion = occasionDeletionState(entry);
  }
  return JSON.parse(JSON.stringify([...views.values()]));
}
