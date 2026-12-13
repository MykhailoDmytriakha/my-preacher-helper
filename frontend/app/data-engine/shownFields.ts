import { captureCommentKind, matchesCommentKindRequest } from './commentKindAction';
import { commentOpeningPredecessor } from './commentOpening';
import { captureCommentPlace, matchesCommentPlaceRequest } from './commentPlaceAction';
import { capturePlanTemplateName, capturePrayerStatusFields, capturePrayerText, capturePrayerTitle, captureSermonPlanMode, captureStudyNoteTitle, captureStudyNoteType, captureTagColor, matchesPlanTemplateNameRequest, matchesPrayerTitleRequest, matchesStudyNoteTitleRequest, matchesStudyNoteTypeRequest, matchesTagColorRequest, permitsSermonPlanModePredecessor } from './documentFieldAction';
import { captureDocumentTags } from './documentTagCapture';

import type { CommitRequest } from './commits';
import type { DocumentData, EditorCommitAction, ResourceSnapshot } from './types';

export type ShownFieldActions = Pick<CommitRequest, 'prayerTitleAction' | 'prayerTextActions' | 'prayerStatusAction' | 'prayerAnsweredAtAction' | 'studyNoteTitleAction'
  | 'studyNoteTypeAction' | 'planTemplateNameAction' | 'tagColorAction' | 'sermonPlanModeAction' | 'commentKindAction' | 'commentPlaceAction' | 'tagMembershipActions'>;

type Queue = { predecessor: CommitRequest | undefined; records: readonly CommitRequest[] };

/**
 * A field saved from a list, a window or a switch brings the opening the person saw: the version and, if a Save was still
 * queued, that Save. The same capture serves a saved document and the one a queued creation will make.
 */
export function captureShownFields(document: ResourceSnapshot, draft: DocumentData | null, action: EditorCommitAction | undefined,
  queue: Queue, owner: string): ShownFieldActions {
  if (!action) return {};
  const tagMembershipActions = 'tagMembership' in action ? captureDocumentTags(document, queue.predecessor, draft, action.tagMembership, queue.records) : undefined;
  return { ...captureShownField(document, draft, action, queue, owner), ...(tagMembershipActions && { tagMembershipActions }) };
}

function captureShownField(document: ResourceSnapshot, draft: DocumentData | null, action: EditorCommitAction,
  { predecessor, records }: Queue, owner: string): ShownFieldActions {
  const { resource } = document;
  const shownBy = ({ requestId }: { requestId?: string }) => requestId ? records.find(request => request.id === requestId) : undefined;
  if (action.kind === 'plan-template-name') {
    const planTemplateNameAction = capturePlanTemplateName(document, draft, action.name, matchesPlanTemplateNameRequest(shownBy(action.name.seen), owner, resource, action.name.seen));
    return { ...(planTemplateNameAction && { planTemplateNameAction }) };
  }
  if (action.kind === 'tag-color') {
    const tagColorAction = captureTagColor(document, draft, action.color, matchesTagColorRequest(shownBy(action.color.seen), owner, resource, action.color.seen));
    return { ...(tagColorAction && { tagColorAction }) };
  }
  if (action.kind === 'sermon-plan-mode') {
    const { seen } = action.mode;
    const sermonPlanModeAction = captureSermonPlanMode(document, draft, action.mode, permitsSermonPlanModePredecessor(shownBy(seen), owner, resource, seen));
    return { ...(sermonPlanModeAction && { sermonPlanModeAction }) };
  }
  if (action.kind === 'comment-kind') {
    const { seen } = action.commentKind;
    const commentKindAction = captureCommentKind(document, draft, action.commentKind,
      matchesCommentKindRequest(commentOpeningPredecessor(records, predecessor, seen.requestId), owner, resource, seen));
    return { ...(commentKindAction && { commentKindAction }) };
  }
  if (action.kind === 'comment-place') {
    const { seen } = action.commentPlace;
    const commentPlaceAction = captureCommentPlace(document, draft, action.commentPlace,
      matchesCommentPlaceRequest(commentOpeningPredecessor(records, predecessor, seen.requestId), owner, resource, seen));
    return { ...(commentPlaceAction && { commentPlaceAction }) };
  }
  if (action.kind === 'study-note-title' || action.kind === 'study-note-type') {
    const title = action.kind === 'study-note-title' ? action.title : undefined, { type } = action;
    const studyNoteTitleAction = title && captureStudyNoteTitle(document, draft, title, matchesStudyNoteTitleRequest(shownBy(title.seen), owner, resource, title.seen));
    const studyNoteTypeAction = type && captureStudyNoteType(document, draft, type, matchesStudyNoteTypeRequest(shownBy(type.seen), owner, resource, type.seen));
    return { ...(studyNoteTitleAction && { studyNoteTitleAction }), ...(studyNoteTypeAction && { studyNoteTypeAction }) };
  }
  if (action.kind !== 'prayer-title' && action.kind !== 'prayer-text' && action.kind !== 'prayer-status') return {};
  const title = action.kind === 'prayer-status' ? undefined : action.title;
  const prayerTitleAction = title && capturePrayerTitle(document, draft, title, matchesPrayerTitleRequest(shownBy(title.seen), owner, resource, title.seen));
  const prayerTextActions = action.kind === 'prayer-text' ? capturePrayerText(document, draft, action.text, records, owner) : undefined;
  return { ...(prayerTitleAction && { prayerTitleAction }), ...(prayerTextActions && { prayerTextActions }),
    ...capturePrayerStatusFields(document, predecessor, draft, action.kind === 'prayer-title' ? undefined : action.status, records, owner) };
}

/** A choice about a comment or the words of a prayer is made about what was shown. Without that opening it is asked again, never guessed. */
export function requireShownOpening(action: EditorCommitAction | undefined, captured: ShownFieldActions): void {
  if (action?.kind === 'comment-kind' && !captured.commentKindAction) {
    throw Object.assign(new Error('The comment kind opening changed'), { code: 'comment-kind-basis-changed' });
  }
  if (action?.kind === 'comment-place' && !captured.commentPlaceAction) {
    throw Object.assign(new Error('The comment move opening changed'), { code: 'comment-place-basis-changed' });
  }
  if (action?.kind === 'prayer-text' && !captured.prayerTextActions
    && (Object.keys(action.text.openings).length > 0 || (!captured.prayerStatusAction && !captured.prayerAnsweredAtAction))) {
    throw Object.assign(new Error('The prayer text opening changed'), { code: 'prayer-text-basis-changed' });
  }
}
