import { laterMoment, settledMarkedAt } from '@/utils/bibleMarkDays';
import { mergeVerseLayer } from '@/utils/bibleMarkLayers';
import { getUtf8ByteLength } from '@/utils/feedbackPayload';
import { outlinePointGap, SECTION_KEYS, type OutlinePointGap, type OutlinePointOrder, type OutlineSubpointGap } from '@/utils/outlineDnd';
import { explicitPreachedFlag } from '@/utils/preachDateStatus';
import { repeatedWordsPath } from '@/utils/preparationFieldValues';
import { isServiceOrderCatalogKey, isServiceOrderSeedTarget, serviceOrderSeedCycle } from '@/utils/serviceOrderSeedIdentity';
import { stepGap } from '@/utils/serviceOrderStepPlacement';
import { isModelPreferenceField } from '@/utils/userModelPreference';

import { boundedActionTime } from './actionClock';
import { ANALYSIS_RESHAPE_FIELDS, ANALYSIS_RESHAPE_FRAME, hasMatchingAnalysisPositionBasis, keepAnalysisPositionFrame, lacksAnalysisFrameProof } from './analysisReshapeFields';
import { competingStringListEdits, isAuthoredStringList } from './authoredStringList';
import { matchesCommentKindPlace } from './commentKindAction';
import { matchesCommentPlaceScope, placeOfCommentChange, validCommentPlaceStamp } from './commentPlaceAction';
import { councilTopicConflictCode, councilTopicTransitionRefusal, mergeCouncilTopicHistory, replaceCouncilOutcomeConflicts, retainCouncilTopicFrame } from './councilTopicTransition';
import { deletionConflicts } from './deletionContent';
import { equalValues, object, own, readField, writeField } from './fieldValues';
import { mergeFirstGroupMeeting, mergeFirstGroupMeetingCommand } from './groupFirstMeeting';
import { groupPlan, groupPlanFields, matchingGroupFlowCopySources, matchingGroupFlowRetirements, mergeGroupPlan } from './groupFlowTopology';
import { readHardQuestionGroup } from './hardQuestionGroupCreation';
import { hardQuestionRankCollection, HARD_QUESTION_REORDER } from './hardQuestionRankOrder';
import { HARD_QUESTION_BASIS_SCRIPTURE, hardQuestionThemeListPath, reviewMergedBasisScripture } from './hardQuestionThemeLists';
import { mergeIdentityTree } from './identityTreeMerge';
import { isItemListPath, mergeItemList } from './itemLists';
import { outlinePlacementField } from './outlinePlacementResource';
import { MAX_OUTLINE_SUBPOINT_MOVES } from './outlineSubpointMove';
import { preferredTopologicalOrder } from './preferredTopologicalOrder';
import { validateResourceDocument } from './resourceSchemas';
import { validScratchPlacement } from './scratchPlacementAction';
import { isSeriesReorderTrace } from './seriesReorder';
import { preservesSermonLinks, recordedPreachDayConflicts, scratchConsumptionConflicts } from './sermonIntegrity';
import { planSubpointTransferConflicts, planTextChangeOverDividedCells, preserveUnorderedPlanText, projectMergedPromotedPlanText, restoreRetiredPlanText, retireObservedPlanText, stalePlanTextDiscards, withoutDerivedPromotedPlanText, withPromotedPlanText } from './sermonPlanText';
import { sameScratchNoteWords } from './sermonScratchFrame';
import { isSermonTextRoot } from './sermonTextOpenings';
import { serviceOrderStepField } from './serviceOrderStepAction';
import { placementSteps } from './serviceOrderStepPlacement';
import { sourceNoteLinkChange, validSourceNoteLinkAction } from './sourceNoteLinkAction';
import { alignStudyNoteReferenceChange, coalesceStudyNoteReferences, isOrdinaryReferenceDocument, reviewedStudyNoteReferences, studyNoteReferenceReview, studyNoteReferencesPath, type StudyNoteReferenceOrder } from './studyNoteReferenceMerge';
import { isExactSermonTagCleanup } from './tagCleanupChange';
import { duplicatesMergedOutlineIdentity, hasAmbiguousOutlineTextMerge, mergeOutlineContent } from './templateOutlineMerge';
import { THOUGHT_BOARD_FIELDS, validThoughtBoardRepair } from './thoughtBoardRepair';

export { commandFingerprint, equalValues, readField } from './fieldValues';
export { ANALYSIS_RESHAPE_FIELDS, ANALYSIS_RESHAPE_FRAME } from './analysisReshapeFields';

import type {
  CommandResult, ConflictDetail, DataCommand, DocumentData, FieldChange,
  FieldValue, Json, OutlinePointPlacement, OutlineSubpointMove, ResourceSnapshot, ServiceOrderPlacementGap, ServiceOrderStepGap, StudyNoteReferenceAlias,
} from './types';
import type { ScriptureReference } from '@/models/models';

/**
 * Where a tombstone names its owner. Deliberately NOT the collection's legacy owner field: every
 * legacy reader — server repository, /api/owner-list, the SDK query inside a bundle already
 * shipped — asks `where(userId == uid)`, and a tombstone that answered it was drawn as a blank,
 * editable document. Shipped bundles cannot be taught to skip it, so it must not match at all.
 */
export const TOMBSTONE_OWNER_FIELD = '_dataEngineOwner';
/** Related effects, command participants and client ownership share this bound. */
export const MAX_RELATION_RESOURCES = 100;
export const MAX_SERIES_TRANSFER_MEMBERS = MAX_RELATION_RESOURCES - 2;

const BAD_KEYS = new Set(['__proto__', 'prototype', 'constructor']);
const fail = (message: string): never => { throw Object.assign(new Error(message), { code: 'invalid-argument' }); };

const fields: Record<string, readonly string[]> = {
  _dataEngineHeads: [],
  studyNoteShareLinks: [],
  sermons: ['title', 'verse', 'date', 'thoughts', 'scratch', 'outline', 'thoughtsBySection', 'structure',
    'insights', 'draft', 'plan', 'planText', 'planMode', 'isPreached', 'preparation', 'seriesId',
    'seriesPosition', 'sourceNoteIds', 'church', 'preachDates', 'audioChunks', 'audioMetadata', 'audioSources'],
  // 'paragraph' — what a comment is in the reader, as the person chose it (case 2026-11-06-comment-paragraph).
  studyNotes: ['title', 'content', 'scriptureRefs', 'tags', 'isDraft', 'materialIds', 'type', 'dictationSourceIds', 'recordingSourceIds', 'analysis', 'paragraph'],
  studyMaterials: ['title', 'description', 'type', 'noteIds', 'sections'],
  groups: ['title', 'description', 'status', 'templates', 'flow', 'meetingDates', 'seriesId', 'seriesPosition'],
  series: ['title', 'description', 'theme', 'bookOrTopic', 'sermonIds', 'items', 'seriesKind',
    'startDate', 'duration', 'color', 'status'],
  prayerRequests: ['title', 'description', 'categoryId', 'tags', 'status', 'updates', 'answeredAt', 'answerText'],
  prayerCategories: ['name', 'color'],
  serviceOrders: ['title', 'summary', 'steps', 'rank', 'catalogKey'],
  councils: ['title', 'date', 'status', 'heldAt', 'topics'],
  planTemplates: ['name', 'structure'],
  // Marks in the Bible text: one document per person, Bible and book (`utils/bibleMarks.ts`); `markedAt` — when each verse
  // was last marked (`utils/bibleMarkDays.ts`).
  bibleMarks: ['bible', 'book', 'verses', 'markedAt'],
  tags: ['name', 'color', 'required'],
  // A place the pastor added to a topic of the word for the occasion (`/care/word`): one document per place, made, removed, and changed only
  // as a whole by his hand — its passages replaced in one write (`replace`, the chain editor).
  // A chain of passages read in order is one place: `refs` holds them all and `ref` is absent — an older app reads `ref` alone
  // (`hooks/useOccasionPlaces.ts`).
  occasionPlaces: ['occasionId', 'ref', 'refs'],
  // What the pastor's search learned (`hooks/useOccasionWords.ts`), as facts only ever added, never edited: an AI answer to a
  // line, his choice of a topic for words, his "not this one". What holds is decided when read — the latest answer to a line,
  // less the topics taken out after it — so no write can be refused and two devices never meet in one document.
  occasionWords: ['words', 'topics', 'source', 'asked', 'askedAt', 'target', 'replaces', 'clears'],
  // A topic of his own in the word for the occasion, beside the Gideons' (its places are `occasionPlaces` with its id).
  occasionTopics: ['name'],
  // A word of his own beside a word of a Bible verse (`useOwnWords`): made and removed, never edited.
  bibleOwnWords: ['bible', 'verse', 'term', 'word', 'removedKey', 'afterRemovals', 'actedAt'],
  // What is known of a phrase searched by its thought (`thoughts.ts`): one document per part, made and never edited.
  bibleThoughts: ['bible', 'phrase', 'part'],
  // A round of his edits over the plan of a point, with the plan it gave (`usePlanEdits`): made and never edited.
  planEdits: ['sermonId', 'pointId', 'text', 'rank', 'parent', 'base', 'cells'],
  // Hard questions (`/care/questions`): a theme with its groups and bases, and one document per question.
  hardQuestionThemes: ['title', 'intro', 'rank', 'groups', 'bases'],
  hardQuestions: ['title', 'themeId', 'groupId', 'rank', 'alternates', 'short', 'detail', 'differ', 'scriptureRefs', 'basisIds'],
  // 'enablePrepMode' and 'enableStructurePreview' — retired beta switches (2026-10-31): nothing writes them now, but a command
  // an older version queued on a device is still delivered, or the settings commands queued after it would stay stuck behind it.
  users: ['lastSeenAt', 'language', 'email', 'displayName', 'firstDayOfWeek', 'enablePrepMode', 'enableAudioGeneration',
    'enableStructurePreview', 'enableGroups', 'showAppVersion', 'preferredProviderId', 'preferredModelId',
    'preferredTranscription', 'preferredText', 'preferredTts',
    // The reader's settings kept in the account (`utils/accountChoice.ts`): the trail, cross references, the person's own marks.
    'reading'],
};

/** One registration determines which user data a command may mutate. */
export function getResourcePolicy(collection: string) {
  if (!own(fields, collection)) return fail('Unregistered DataEngine collection');
  return {
    allowed: true as const,
    allowWrite: collection !== '_dataEngineHeads' && collection !== 'studyNoteShareLinks',
    ownerField: collection === 'users' ? 'id' as const : collection === 'studyNoteShareLinks' ? 'ownerId' as const : 'userId' as const,
    writableFields: [...fields[collection], 'createdAt', 'updatedAt'],
    allowDelete: collection !== 'users' && collection !== '_dataEngineHeads' && collection !== 'studyNoteShareLinks',
  };
}

/**
 * THE FIELDS THE PERSON WRITES, where a document is not wholly theirs.
 *
 * The settings document has two authors: the person chooses language, week start, beta switches
 * and models; the server keeps usage, tier, promotion and referral beside them, and stamps
 * `lastSeenAt` with its own clock through a command. Whatever asks "did the person choose this?"
 * — the settings write route, the comparison of a previous-version copy with the server — reads
 * only these fields. Every other collection is the person's whole document: `null`.
 * A field dropped from `fields.users` stops counting there too, which is right while the app no
 * longer offers that choice; a field renamed instead must keep its old name in the list, or an
 * archived choice stored under it is retired unseen.
 */
export function personFields(collection: string): readonly string[] | null {
  return collection === 'users' ? fields.users.filter(field => field !== 'lastSeenAt') : null;
}

function validateJson(value: unknown, depth = 0): void {
  if (depth > 64) fail('Document nesting is too deep');
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return;
  if (typeof value === 'number' && Number.isFinite(value)) return;
  if (Array.isArray(value)) { value.forEach(item => validateJson(item, depth + 1)); return; }
  if (!object(value)) fail('Commands must contain JSON values');
  for (const [key, child] of Object.entries(value as DocumentData)) {
    if (BAD_KEYS.has(key)) fail('Unsafe object key');
    validateJson(child, depth + 1);
  }
}

export function isValidIdentifier(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= 1500
    && !value.includes('/') && value !== '.' && value !== '..' && !BAD_KEYS.has(value)
    && !/^__.*__$/.test(value) && getUtf8ByteLength(value) <= 1500;
}

export function validateCommand(input: unknown): DataCommand {
  validateJson(input);
  if (!object(input) || input.protocol !== 1 || !isValidIdentifier(input.operationId)
    || !isValidIdentifier(input.owner) || !object(input.resource)
    || !isValidIdentifier(input.resource.id) || !isValidIdentifier(input.resource.collection)
    || !(input.generation === null || isValidIdentifier(input.generation))
    || !Array.isArray(input.dependsOn) || input.dependsOn.length > 100
    || !input.dependsOn.every(isValidIdentifier) || input.dependsOn.includes(input.operationId)) {
    return fail('Invalid DataEngine command envelope');
  }
  const policy = getResourcePolicy(input.resource.collection);
  const shareLinkRelation = input.resource.collection === 'studyNoteShareLinks' && input.kind === 'relation'
    && (input.relation === 'share-link-create' || input.relation === 'share-link-revoke');
  if (!policy.allowWrite && !shareLinkRelation) fail('The resource is read-only');
  const command = input as unknown as DataCommand;
  // The mark is read by the server only on an update of a sermon's plan; elsewhere it would claim a decision nobody made.
  const restoreMark = (input as { outlineRestore?: unknown }).outlineRestore;
  if (restoreMark !== undefined && (restoreMark !== true || command.kind !== 'update' || command.resource.collection !== 'sermons'
    || !command.changes?.some(change => change.path?.[0] === 'outline'))) {
    fail('Invalid outline restore mark');
  }
  if (policy.ownerField === 'id' && command.resource.id !== command.owner) fail('Owner identity mismatch');
  validatePayload(command, policy);
  if (command.resource.collection === 'tags' && command.kind === 'create' && command.value.required !== false) {
    fail('Custom tags cannot be required');
  }
  if (command.resource.collection === 'tags' && command.kind === 'update'
    && command.changes.some(change => change.path[0] === 'required')) fail('Tag identity is immutable');
  if (command.kind === 'update' && command.changes.some(change => change.path[0] === 'createdAt'
    || (command.resource.collection === 'serviceOrders' && change.path[0] === 'catalogKey'))) fail('Creation identity is immutable');
  return command;
}

function validateCreate(command: Extract<DataCommand, { kind: 'create' }>, policy: ReturnType<typeof getResourcePolicy>): void {
    if (command.generation !== null || !object(command.value)) fail('Invalid create');
    if (command.resource.collection === 'serviceOrders' && isServiceOrderSeedTarget(command.resource.id)
      && (!isServiceOrderCatalogKey(command.value.catalogKey)
        || serviceOrderSeedCycle(command.owner, command.value.catalogKey, command.resource.id) === null)) fail('Reserved service-order seed identity');
    for (const key of Object.keys(command.value)) {
      if (key === 'userId' && policy.ownerField === 'userId' && command.value[key] === command.owner) continue;
      if (!policy.writableFields.includes(key)) fail(`Field is not writable: ${key}`);
    }

}

function validateUpdate(command: Extract<DataCommand, { kind: 'update' }>, policy: ReturnType<typeof getResourcePolicy>): void {
    if (!Array.isArray(command.changes) || command.changes.length === 0 || command.changes.length > 1000) fail('Invalid changes');
    const paths: string[][] = [];
    for (const change of command.changes) {
      if (!object(change) || !Array.isArray(change.path) || change.path.length !== 1
        || !change.path.every(key => typeof key === 'string' && key.length > 0 && !BAD_KEYS.has(key))
        || !policy.writableFields.includes(change.path[0])
        || !validField(change.before) || !validField(change.after)) fail('Invalid field change');
      if (paths.some(path => prefix(path, change.path) || prefix(change.path, path))) fail('Overlapping field changes');
      paths.push(change.path);
    }
    if (command.serviceOrderPlacement !== undefined && !validServiceOrderPlacement(command)) fail('Invalid service order placement');
    if (command.serviceOrderStepPlacement !== undefined && !validServiceOrderStepPlacement(command)) fail('Invalid service step placement');
    if (command.groupFlowStepPlacement !== undefined && !validGroupStepPlacement(command)) fail('Invalid group step placement');
    if (command.groupFlowCopySources !== undefined) {
      const sources = command.groupFlowCopySources;
      const matching = matchingGroupFlowCopySources(command.changes, sources);
      if (command.resource.collection !== 'groups' || command.groupFlowStepPlacement || !matching.length
        || matching.length !== sources.length || !matching.every(source => isValidIdentifier(source.id) && typeof source.createdAt === 'string')) {
        fail('Invalid group copy sources');
      }
    }
    if (command.groupFlowRetirements !== undefined) {
      const sources = command.groupFlowRetirements;
      const matching = matchingGroupFlowRetirements(command.changes, sources);
      if (command.resource.collection !== 'groups' || command.groupFlowStepPlacement || !matching.length
        || matching.length !== sources.length || !matching.every(source => isValidIdentifier(source.id))) fail('Invalid group template retirement');
    }
    if (command.councilTopicPlacement !== undefined && !validCouncilTopicPlacement(command)) fail('Invalid council topic placement');
    if (command.outlinePointPlacement !== undefined && !validOutlinePointPlacement(command)) fail('Invalid outline point placement');
    if (command.outlineSubpointMoves !== undefined && (!outlinePlacementField(command.resource.collection)
      || command.outlinePointPlacement || !paths.some(path => path[0] === outlinePlacementField(command.resource.collection))
      || !Array.isArray(command.outlineSubpointMoves) || !command.outlineSubpointMoves.length
      || command.outlineSubpointMoves.length > MAX_OUTLINE_SUBPOINT_MOVES
      || !command.outlineSubpointMoves.every(move => validOutlineSubpointMove(move)
        && (!move.predecessorOperationId || command.dependsOn.includes(move.predecessorOperationId))))) fail('Invalid outline subpoint placement');
    if (command.thoughtBoardRepair !== undefined && (command.resource.collection !== 'sermons'
      || !paths.some(path => THOUGHT_BOARD_FIELDS.some(field => field === path[0]))
      || !validThoughtBoardRepair(command.thoughtBoardRepair, isValidIdentifier))) fail('Invalid thought board repair');
    if (command.sourceNoteLinkAction !== undefined && (command.resource.collection !== 'sermons'
      || !validSourceNoteLinkAction(command.sourceNoteLinkAction, sourceNoteLinkChange(command.changes), isValidIdentifier))) fail('Invalid source note selection');
    if (command.commentPlaceAction !== undefined && (command.resource.collection !== 'studyNotes'
      || !validCommentPlaceStamp(command.commentPlaceAction, command.changes))) fail('Invalid comment move');
    if (command.analysisFrameObservedRevision !== undefined && (command.resource.collection !== 'studyNotes'
      || !Number.isSafeInteger(command.analysisFrameObservedRevision) || command.analysisFrameObservedRevision < 1
      || !ANALYSIS_RESHAPE_FRAME.every(field => paths.some(path => path[0] === field)))) fail('Invalid analysis frame revision');
    if (command.analysisFrameActionTime !== undefined && (command.analysisFrameObservedRevision === undefined
      || (command.analysisFrameActionTime !== null && !boundedActionTime(command.analysisFrameActionTime)))) fail('Invalid analysis action time');
    const sermonRevision = command.sermonTextObservedRevision;
    const sermonOpenings = command.sermonTextOpenings;
    if ((sermonRevision !== undefined || sermonOpenings !== undefined)
      && (command.resource.collection !== 'sermons' || !paths.some(([root]) => isSermonTextRoot(root))
        || (sermonRevision !== undefined && (!Number.isSafeInteger(sermonRevision) || sermonRevision < 1))
        || (sermonOpenings !== undefined && (!object(sermonOpenings)
          || !Object.values(sermonOpenings).every(revision => revision === null
            || (typeof revision === 'number' && Number.isSafeInteger(revision) && revision > 0)))))) fail('Invalid sermon text opening');
    if (command.scratchPlacement !== undefined && (command.resource.collection !== 'sermons'
      || paths.filter(path => path[0] === 'scratch').length !== 1 || !paths.some(path => path[0] === 'scratch' && path.length === 1)
      || !validScratchPlacement(command.scratchPlacement)
      || (command.scratchPlacement.reminders && paths.some(([root]) => root === 'outline'))
      || command.scratchPlacement.notes.some(row => row.predecessorOperationId === command.operationId))) fail('Invalid scratch placement');
    const removal = command.observedPlanTextRemoval;
    if (removal !== undefined && (command.resource.collection !== 'sermons' || !paths.some(path => path[0] === 'outline')
      || !validPlanTextEvidence(removal))) fail('Invalid plan text removal evidence');
    const restore = command.observedPlanTextRestore;
    if (restore !== undefined && (command.resource.collection !== 'sermons' || !paths.some(path => path[0] === 'outline')
      || !object(restore) || !Number.isSafeInteger(restore.revision) || restore.revision < 0
      || !validPlanTextEvidence(restore.words))) fail('Invalid plan text restore evidence');
    const transfer = command.planSubpointTransfer;
    if (transfer !== undefined && (command.resource.collection !== 'sermons' || !removal || !object(transfer)
      || !isValidIdentifier(transfer.pointId) || !isValidIdentifier(transfer.subPointId) || transfer.pointId === transfer.subPointId
      || typeof transfer.openingText !== 'string' || typeof transfer.parentOpeningText !== 'string' || !own(removal, transfer.subPointId)
      || transfer.openingText !== removal[transfer.subPointId])) fail('Invalid plan subpoint transfer');
    const discard = command.observedPlanTextDiscard;
    if (discard !== undefined) {
      const next = command.changes.find(change => change.path[0] === 'planText')?.after.value;
      if (command.resource.collection !== 'sermons' || !validPlanTextEvidence(discard) || !object(next)
        || !Object.keys(discard).every(id => own(next, id) && next[id] === '')) fail('Invalid plan text discard evidence');
    }
}

export function validOutlinePointGap(value: unknown, pointId: string): value is OutlinePointGap {
  if (!object(value) || Object.keys(value).length !== 3 || !SECTION_KEYS.some(section => section === value.section)) return false;
  const anchor = (id: unknown) => id === null || (isValidIdentifier(id) && id !== pointId);
  return anchor(value.previous) && anchor(value.next) && (value.previous === null || value.previous !== value.next);
}

export function validOutlineSubpointMove(value: unknown, allowUnchanged = false): value is OutlineSubpointMove {
  if (!object(value) || !isValidIdentifier(value.subPointId) || !Number.isSafeInteger(value.observedRevision)
    || Number(value.observedRevision) < 0 || (value.time !== null && !boundedActionTime(value.time))
    || (value.predecessorOperationId !== undefined && !isValidIdentifier(value.predecessorOperationId))) return false;
  const gap = (position: unknown): position is OutlineSubpointGap => {
    if (!object(position) || Object.keys(position).length !== 3 || !isValidIdentifier(position.parentId)
      || position.parentId === value.subPointId) return false;
    const anchor = (id: unknown) => id === null || (isValidIdentifier(id) && id !== value.subPointId && id !== position.parentId);
    return anchor(position.previous) && anchor(position.next) && (position.previous === null || position.previous !== position.next);
  };
  return gap(value.opening) && gap(value.destination) && (allowUnchanged || !equalValues(value.opening, value.destination));
}

export function matchesOutlinePointPlacement(before: OutlinePointOrder, after: OutlinePointOrder, move: OutlinePointPlacement): boolean {
  const id = move.pointId;
  return equalValues(move.opening, outlinePointGap(before, id)) && equalValues(move.destination, outlinePointGap(after, id))
    && SECTION_KEYS.every(section => equalValues(before[section].filter(point => point.id !== id), after[section].filter(point => point.id !== id)));
}

function validOutlinePointPlacement(command: Extract<DataCommand, { kind: 'update' }>): boolean {
  const move: unknown = command.outlinePointPlacement;
  const change = command.changes[0];
  const field = outlinePlacementField(command.resource.collection);
  if (!field || command.changes.length !== 1 || change.path[0] !== field
    || !change.before.exists || !change.after.exists || !object(move) || !isValidIdentifier(move.pointId)
    || !Number.isSafeInteger(move.observedRevision) || Number(move.observedRevision) < 0
    || (move.time !== null && !boundedActionTime(move.time))
    || (move.predecessorOperationId !== undefined && (!isValidIdentifier(move.predecessorOperationId)
      || !command.dependsOn.includes(move.predecessorOperationId)))
    || !validOutlinePointGap(move.opening, move.pointId) || !validOutlinePointGap(move.destination, move.pointId)) return false;
  const compact = (value: unknown) => {
    if (!object(value) || Object.keys(value).length !== SECTION_KEYS.length) return undefined;
    const rows = SECTION_KEYS.map(section => value[section]);
    if (!rows.every(row => Array.isArray(row) && row.every(point => object(point)
      && Object.keys(point).length === 1 && isValidIdentifier(point.id)))) return undefined;
    const outline = value as Record<OutlinePointGap['section'], { id: string }[]>;
    const ids = SECTION_KEYS.flatMap(section => outline[section].map(point => point.id));
    return new Set(ids).size === ids.length ? outline : undefined;
  };
  const before = compact(change.before.value), after = compact(change.after.value);
  return Boolean(before && after && matchesOutlinePointPlacement(before, after, move as OutlinePointPlacement));
}

export function validServiceOrderPlacementGap(value: unknown, movedId: string): value is ServiceOrderPlacementGap {
  if (!object(value)) return false;
  const validAnchor = (anchor: unknown) => object(anchor) && isValidIdentifier(anchor.id)
    && anchor.id !== movedId && (anchor.generation === null || isValidIdentifier(anchor.generation));
  const { previous, next } = value;
  if (previous === null) return validAnchor(next);
  if (next === null) return validAnchor(previous);
  return object(previous) && object(next) && previous.id !== next.id && validAnchor(previous) && validAnchor(next);
}

function validServiceOrderPlacement(command: Extract<DataCommand, { kind: 'update' }>): boolean {
  const placement: unknown = command.serviceOrderPlacement;
  const rank = command.changes.find(change => change.path[0] === 'rank');
  if (command.resource.collection !== 'serviceOrders' || !object(placement) || !rank?.after.exists
    || typeof rank.after.value !== 'number' || !Number.isFinite(rank.after.value)
    || command.changes.some(change => change.path[0] !== 'rank' && change.path[0] !== 'updatedAt')
    || typeof placement.observedRevision !== 'number' || !Number.isSafeInteger(placement.observedRevision) || placement.observedRevision < 0
    || (placement.time !== null && !boundedActionTime(placement.time))
    || (placement.predecessorOperationId !== undefined && (!isValidIdentifier(placement.predecessorOperationId)
      || placement.predecessorOperationId === command.operationId))) return false;
  return validServiceOrderPlacementGap(placement.opening, command.resource.id)
    && validServiceOrderPlacementGap(placement.destination, command.resource.id);
}

export function validServiceOrderStepGap(value: unknown, moved: string): value is ServiceOrderStepGap {
  if (!object(value) || value.previous === value.next) return false;
  return [value.previous, value.next].every(id => id === null || (id !== moved && isValidIdentifier(id)));
}

function validServiceOrderStepPlacement(command: Extract<DataCommand, { kind: 'update' }>): boolean {
  const move: unknown = command.serviceOrderStepPlacement;
  const change = command.changes.find(item => item.path[0] === 'steps');
  if (command.resource.collection !== 'serviceOrders' || command.serviceOrderPlacement
    || command.changes.some(item => item.path[0] !== 'steps' && item.path[0] !== 'updatedAt')
    || !change?.before.exists || !change.after.exists || !object(move) || !isValidIdentifier(move.stepId)
    || typeof move.observedRevision !== 'number' || !Number.isSafeInteger(move.observedRevision) || move.observedRevision < 0
    || (move.time !== null && !boundedActionTime(move.time))
    || (move.predecessorOperationId !== undefined && (!isValidIdentifier(move.predecessorOperationId)
      || move.predecessorOperationId === command.operationId))) return false;
  const before = placementSteps(change.before.value), after = placementSteps(change.after.value);
  const id = move.stepId;
  return Boolean(before && after && validServiceOrderStepGap(move.opening, id) && validServiceOrderStepGap(move.destination, id)
    && equalValues(move.opening, stepGap(before, id)) && equalValues(move.destination, stepGap(after, id))
    && equalValues(before.find(step => step.id === id), after.find(step => step.id === id))
    && equalValues(before.filter(step => step.id !== id), after.filter(step => step.id !== id)));
}

function validGroupStepPlacement(command: Extract<DataCommand, { kind: 'update' }>): boolean {
  return command.resource.collection === 'groups' && isValidIdentifier(command.groupFlowStepPlacement?.queueId)
    && validAnchoredRowPlacement(command, command.groupFlowStepPlacement, 'flow', row =>
      Object.keys(row).length === 2 && isValidIdentifier(row.templateId));
}

function validCouncilTopicPlacement(command: Extract<DataCommand, { kind: 'update' }>): boolean {
  return command.resource.collection === 'councils' && isValidIdentifier(command.councilTopicQueue)
    && validAnchoredRowPlacement(command, command.councilTopicPlacement, 'topics', row => Object.keys(row).length === 1);
}

function validAnchoredRowPlacement(command: Extract<DataCommand, { kind: 'update' }>, move: unknown,
  field: string, isWitness: (row: DocumentData) => boolean): boolean {
  const [change] = command.changes;
  if (command.changes.length !== 1 || change.path[0] !== field
    || !change.before.exists || !change.after.exists || !object(move)
    || !isValidIdentifier(move.stepId)
    || typeof move.observedRevision !== 'number' || !Number.isSafeInteger(move.observedRevision) || move.observedRevision < 0
    || (move.time !== null && !boundedActionTime(move.time))
    || (move.predecessorOperationId !== undefined && (!isValidIdentifier(move.predecessorOperationId)
      || !command.dependsOn.includes(move.predecessorOperationId)))
    || !validServiceOrderStepGap(move.opening, move.stepId) || !validServiceOrderStepGap(move.destination, move.stepId)
    || equalValues(move.opening, move.destination)) return false;
  const compact = (value: unknown) => {
    const rows = placementSteps(value);
    return rows?.every(row => isValidIdentifier(row.id) && isWitness(row)) ? rows : undefined;
  };
  const before = compact(change.before.value), after = compact(change.after.value);
  return Boolean(before && after && equalValues(move.opening, stepGap(before, move.stepId))
    && equalValues(move.destination, stepGap(after, move.stepId))
    && equalValues(before.find(row => row.id === move.stepId), after.find(row => row.id === move.stepId))
    && equalValues(before.filter(row => row.id !== move.stepId), after.filter(row => row.id !== move.stepId)));
}

function validPlanTextEvidence(evidence: unknown): boolean {
  return object(evidence) && Object.entries(evidence).every(([id, text]) => id.length > 0 && typeof text === 'string');
}

function validatePayload(command: DataCommand, policy: ReturnType<typeof getResourcePolicy>): void {
  switch (command.kind) {
    case 'create': validateCreate(command, policy); break;
    case 'update': validateUpdate(command, policy); break;
    case 'relation': validateRelation(command); break;
    case 'delete':
      if (!policy.allowDelete || !object(command.baseline)) fail('Invalid delete');
      break;
    default: fail('Unknown command kind');
  }
}

function validateHardQuestionGroupCreation(command: Extract<DataCommand, { relation: 'hard-question-group-create' }>): void {
  const group = readHardQuestionGroup(command.group);
  if (command.resource.collection !== 'hardQuestions' || command.generation !== null
    || !object(command.theme) || !object(command.theme.resource) || command.theme.resource.collection !== 'hardQuestionThemes'
    || !isValidIdentifier(command.theme.resource.id) || (command.theme.generation !== null && !isValidIdentifier(command.theme.generation))
    || !group || !isValidIdentifier(group.id) || (command.existing !== undefined && command.existing !== true)
    || !object(command.value) || command.value.themeId !== command.theme.resource.id || command.value.groupId !== group.id) {
    return fail('Invalid question group creation');
  }
  validateCreate({ ...command, kind: 'create' }, getResourcePolicy('hardQuestions'));
}

function validateHardQuestionReorder(command: Extract<DataCommand, { relation: typeof HARD_QUESTION_REORDER }>): void {
  if (!hardQuestionRankCollection(command.resource.collection) || !Array.isArray(command.edits) || !Array.isArray(command.witnesses)
    || command.edits.length < 1 || command.witnesses.length > 3
    || (command.edits.length === 1 && !command.witnesses.length)
    || command.edits.length + command.witnesses.length > MAX_RELATION_RESOURCES) fail('Invalid hard question reorder');
  const ids = new Set<string>(), ranks = new Set<number>();
  const validRank = (rank: unknown) => typeof rank === 'number' && Number.isFinite(rank);
  const validLink = (id: unknown) => id === null || isValidIdentifier(id);
  const scope = command.scope;
  if (command.resource.collection === 'hardQuestionThemes' ? scope !== null
    : (!object(scope) || !validLink(scope.themeId) || !validLink(scope.groupId) || (!scope.themeId && scope.groupId))) {
    fail('Invalid hard question reorder scope');
  }
  for (const row of [...command.edits, ...command.witnesses]) {
    if (!object(row) || !isValidIdentifier(row.id) || ids.has(row.id)
      || !(row.generation === null || isValidIdentifier(row.generation)) || !object(row.opening)
      || (row.opening.rank !== null && !validRank(row.opening.rank))
      || !validLink(row.opening.themeId) || !validLink(row.opening.groupId)) fail('Invalid hard question reorder');
    ids.add(row.id);
  }
  for (const edit of command.edits) {
    if (!validRank(edit.rank) || ranks.has(edit.rank) || edit.opening.rank === edit.rank) fail('Invalid replacement rank');
    ranks.add(edit.rank);
  }
  const [primary] = command.edits;
  if (primary.id !== command.resource.id || primary.generation !== command.generation) fail('Invalid hard question reorder primary');
}

function validateSeriesMemberCreation(command: Extract<DataCommand, { relation: 'series-member-create' }>): void {
  if (!['sermons', 'groups'].includes(command.resource.collection) || command.generation !== null
    || !object(command.edit) || !object(command.edit.resource)) fail('Invalid series member creation');
  validateCreate({ ...command, kind: 'create' }, getResourcePolicy(command.resource.collection));
  validateRelation({ ...command, relation: 'series-membership', resource: command.edit.resource,
    generation: command.edit.generation, edits: [command.edit] });
  if ('membership' in command.edit && object(command.edit.membership) && command.edit.membership.reorder !== undefined) {
    fail('Member creation cannot reorder the series');
  }
  const type = command.resource.collection === 'sermons' ? 'sermon' : 'group';
  const matches = (item: DocumentData) => item.type === type && item.refId === command.resource.id;
  const orderedContent = (items: DocumentData[]) => [...items].sort((left, right) => Number(left.position) - Number(right.position))
    .map(item => Object.fromEntries(Object.entries(item).filter(([field]) => field !== 'position')));
  const added = command.edit.afterItems.filter(matches);
  if (command.edit.beforeItems.some(matches) || added.length !== 1
    || !equalValues(orderedContent(command.edit.beforeItems), orderedContent(command.edit.afterItems.filter(item => !matches(item))))) fail('Creation must only add its new member');
}

function validateCouncilCreation(command: Extract<DataCommand, { relation: 'council-carry' }>, edit: Extract<DataCommand, { relation: 'council-carry' }>['edits'][number]): void {
  if (edit.create === undefined) return;
  if (edit !== command.edits[1] || !object(edit.create) || edit.generation !== null || edit.beforeTopics.length !== 0
    || edit.create.userId !== command.owner || edit.create.status !== 'preparing'
    || !equalValues(edit.create.topics, edit.afterTopics)) fail('Invalid council creation');
}

function validateServiceOrderSeed(command: Extract<DataCommand, { relation: 'service-order-seed' }>): void {
  if (command.resource.collection !== 'serviceOrders' || !object(command.value) || command.value.userId !== command.owner
    || !isServiceOrderCatalogKey(command.value.catalogKey)
    || serviceOrderSeedCycle(command.owner, command.value.catalogKey, command.resource.id) === null) fail('Invalid service-order seed');
  validateCreate({ ...command, kind: 'create' }, getResourcePolicy('serviceOrders'));
}

const exactKeys = (value: Record<string, unknown>, keys: readonly string[]): boolean =>
  Object.keys(value).length === keys.length && keys.every(key => Object.prototype.hasOwnProperty.call(value, key));
const COMMAND_BASE_KEYS = ['protocol', 'operationId', 'owner', 'resource', 'generation', 'dependsOn'] as const;

function validateShareLinkCreate(command: Extract<DataCommand, { relation: 'share-link-create' }>): void {
  const commandKeys = [...COMMAND_BASE_KEYS, 'kind', 'relation', 'note', 'authorLanguage'];
  if (!exactKeys(command as unknown as Record<string, unknown>, commandKeys)) fail('Unexpected share-link command field');
  if (command.resource.collection !== 'studyNoteShareLinks' || command.generation !== null
    || !exactKeys(command.resource as unknown as Record<string, unknown>, ['collection', 'id'])
    || !object(command.note)
    || !exactKeys(command.note, own(command.note, 'shareRevocation') ? ['id', 'generation', 'shareRevocation'] : ['id', 'generation'])
    || (own(command.note, 'shareRevocation') && command.note.shareRevocation !== null && !isValidIdentifier(command.note.shareRevocation))
    || !isValidIdentifier(command.note.id)
    || !(command.note.generation === null || isValidIdentifier(command.note.generation))
    || !['en', 'ru', 'uk'].includes(command.authorLanguage)) fail('Invalid share-link creation');
}

function validateShareLinkRevoke(command: Extract<DataCommand, { relation: 'share-link-revoke' }>): void {
  const commandKeys = [...COMMAND_BASE_KEYS, 'kind', 'relation'];
  if (!exactKeys(command as unknown as Record<string, unknown>, commandKeys)) fail('Unexpected share-link command field');
  if (command.resource.collection !== 'studyNoteShareLinks'
    || !exactKeys(command.resource as unknown as Record<string, unknown>, ['collection', 'id'])) fail('Invalid share-link revocation');
}

function validateAnalysisReshape(command: Extract<DataCommand, { relation: 'analysis-reshape' }>): void {
  const invalidFrame = 'Invalid analysis reshape frame';
  if (command.resource.collection !== 'studyNotes' || !Array.isArray(command.edits) || command.edits.length < 2 || command.edits.length > 3) {
    fail('Invalid analysis reshape');
  }
  const named = new Set<string>();
  for (const [index, edit] of command.edits.entries()) {
    if (!object(edit) || !object(edit.resource) || edit.resource.collection !== 'studyNotes'
      || !isValidIdentifier(edit.resource.id) || edit.generation !== null && !isValidIdentifier(edit.generation)
      || named.has(edit.resource.id) || !Array.isArray(edit.changes)) fail('Invalid analysis reshape');
    named.add(edit.resource.id);
    if (edit.create !== undefined) {
      if (index === 0 || edit.generation !== null || edit.analysisFrameObservedRevision !== undefined || edit.changes.length !== 0 || !object(edit.create)
        || edit.create.userId !== command.owner || edit.create.type !== 'analysis' || !object(edit.create.analysis)
        || typeof edit.create.content !== 'string' || !Array.isArray(edit.create.scriptureRefs)
        || edit.create.materialIds !== undefined && (!Array.isArray(edit.create.materialIds) || edit.create.materialIds.length > 0)) fail('Invalid analysis reshape creation');
      validateCreate({ ...command, resource: edit.resource, generation: null, kind: 'create', value: edit.create } as Extract<DataCommand, { kind: 'create' }>, getResourcePolicy('studyNotes'));
      continue;
    }
    if (edit.changes.length < 3 || edit.changes.length > 4
      || (edit.analysisFrameObservedRevision !== undefined && (!Number.isSafeInteger(edit.analysisFrameObservedRevision)
        || edit.analysisFrameObservedRevision < 1 || edit.generation === null))) fail(invalidFrame);
    const seen = new Set<string>();
    for (const change of edit.changes) {
      if (!object(change) || !Array.isArray(change.path) || change.path.length !== 1
        || !ANALYSIS_RESHAPE_FIELDS.includes(change.path[0] as (typeof ANALYSIS_RESHAPE_FIELDS)[number])
        || !validField(change.before) || !validField(change.after) || seen.has(change.path[0])) fail(invalidFrame);
      seen.add(change.path[0]);
      if (change.path[0] !== 'title' && (!change.before.exists || !change.after.exists)) fail(invalidFrame);
    }
    if (!ANALYSIS_RESHAPE_FRAME.every(field => seen.has(field))) fail(invalidFrame);
    if (index === 0 && !edit.changes.some(change => change.path[0] !== 'title' && !equalValues(change.before, change.after))) {
      fail('Analysis reshape source frame must change');
    }
  }
  if (command.edits[0].create !== undefined || command.edits[0].resource.id !== command.resource.id
    || command.edits[0].generation !== command.generation) fail('Analysis reshape source identity mismatch');
}

function validSeriesMembershipCapture(value: unknown): boolean {
  if (!object(value) || (value.time !== null && !boundedActionTime(value.time)) || !Number.isSafeInteger(value.observedRevision)
    || (value.observedRevision as number) < 0
    || (value.observedCatalogVersion !== undefined && (!Number.isSafeInteger(value.observedCatalogVersion) || (value.observedCatalogVersion as number) < 0))
    || (value.predecessorOperationId !== undefined && !isValidIdentifier(value.predecessorOperationId))
    || !Array.isArray(value.added) || !Array.isArray(value.removed)
    || (value.reorder === undefined ? value.reorderQueueId !== undefined : !isValidIdentifier(value.reorderQueueId)
      || value.added.length || value.removed.length || !isSeriesReorderTrace(value.reorder, isValidIdentifier))) return false;
  const seen = new Set<string>();
  for (const ref of [...value.added, ...value.removed]) {
    if (!object(ref) || (ref.type !== 'sermon' && ref.type !== 'group') || !isValidIdentifier(ref.refId)) return false;
    const identity = `${ref.type}:${ref.refId}`;
    if (seen.has(identity)) return false;
    seen.add(identity);
  }
  return true;
}

function validateRelation(command: Extract<DataCommand, { kind: 'relation' }>): void {
  switch (command.relation) {
    case 'service-order-seed': return validateServiceOrderSeed(command);
    case 'series-member-create': return validateSeriesMemberCreation(command);
    case 'hard-question-group-create': return validateHardQuestionGroupCreation(command);
    case HARD_QUESTION_REORDER: return validateHardQuestionReorder(command);
    case 'analysis-reshape': return validateAnalysisReshape(command);
    case 'occasion-topic-delete':
      if (command.resource.collection !== 'occasionTopics' || !object(command.baseline) || !Array.isArray(command.places)
        || command.places.some(place => !object(place)
          || !isValidIdentifier(place.id) || typeof place.opening !== 'string' || !place.opening.length
          || (place.generation !== undefined && !isValidIdentifier(place.generation)))
        || new Set(command.places.map(place => place.id)).size !== command.places.length) fail('Invalid occasion topic deletion');
      return;
    case 'share-link-create': return validateShareLinkCreate(command);
    case 'share-link-revoke': return validateShareLinkRevoke(command);
  }
  const ids = (value: unknown) => Array.isArray(value) && value.length <= 100
    && value.every(isValidIdentifier) && new Set(value).size === value.length;
  const generation = (value: unknown) => value === null || isValidIdentifier(value);
  if (command.relation === 'material-notes') {
    if (command.resource.collection !== 'studyMaterials' || !ids(command.beforeNoteIds) || !ids(command.afterNoteIds)
      || !Array.isArray(command.targets) || command.targets.length > 100
      || command.targets.some(target => !object(target) || !isValidIdentifier(target.id) || !generation(target.generation))
      || new Set(command.targets.map(target => target.id)).size !== command.targets.length) fail('Invalid material membership');
    return;
  }
  if (command.relation === 'council-carry') {
    // Exactly two councils: the section leaves one and lands in the other. One edit would be an
    // ordinary change; three would be an operation nobody has described.
    if (command.resource.collection !== 'councils' || !Array.isArray(command.edits) || command.edits.length !== 2) fail('Invalid council carry');
    const named = new Set<string>();
    for (const edit of command.edits) {
      if (!object(edit) || !object(edit.resource) || edit.resource.collection !== 'councils'
        || !isValidIdentifier(edit.resource.id) || !generation(edit.generation)
        || named.has(edit.resource.id) || !Array.isArray(edit.beforeTopics) || !Array.isArray(edit.afterTopics)
        || !edit.beforeTopics.every(object) || !edit.afterTopics.every(object)) fail('Invalid council carry');
      validateCouncilCreation(command, edit);
      named.add(edit.resource.id);
    }
    if (!equalValues(command.edits[0].resource, command.resource) || command.edits[0].generation !== command.generation) fail('Primary council identity mismatch');
    return;
  }
  if (command.relation !== 'series-membership' || command.resource.collection !== 'series'
    || !Array.isArray(command.edits) || command.edits.length < 1 || command.edits.length > MAX_RELATION_RESOURCES) fail('Invalid series membership');
  const seen = new Set<string>();
  for (const edit of command.edits) {
    if (!object(edit) || !object(edit.resource) || edit.resource.collection !== 'series'
      || !isValidIdentifier(edit.resource.id) || !generation(edit.generation)
      || seen.has(edit.resource.id) || !Array.isArray(edit.beforeItems) || !Array.isArray(edit.afterItems)
      || !edit.beforeItems.every(object) || !edit.afterItems.every(object)) fail('Invalid series membership');
    if (edit.membership !== undefined && !validSeriesMembershipCapture(edit.membership)) fail('Invalid series membership capture');
    seen.add(edit.resource.id);
  }
  const firstMembership = command.edits[0].membership;
  if (command.edits.length !== 1 && command.edits.some(edit => edit.membership?.reorder)) fail('A reorder belongs to one series');
  if (command.edits.some(({ membership }) => Boolean(membership) !== Boolean(firstMembership)
    || !equalValues(membership?.time, firstMembership?.time)
    || membership?.observedCatalogVersion !== firstMembership?.observedCatalogVersion)) fail('Series participants must share a Save and opening catalog');
  if (!equalValues(command.edits[0].resource, command.resource) || command.edits[0].generation !== command.generation) fail('Primary series identity mismatch');
}

function prefix(a: string[], b: string[]): boolean {
  return a.length <= b.length && a.every((key, i) => key === b[i]);
}

function validField(value: unknown): value is FieldValue {
  return object(value) && typeof value.exists === 'boolean'
    && (value.exists ? own(value, 'value') : !own(value, 'value'));
}

function putField(data: DocumentData, path: string[], field: FieldValue): void {
  const key = path[0];
  if (field.exists) data[key] = field.value as Json;
  else delete data[key];
}

export function diffFields(base: DocumentData, next: DocumentData): FieldChange[] {
  return [...new Set([...Object.keys(base), ...Object.keys(next)])]
    .filter(key => !equalValues(readField(base, [key]), readField(next, [key])))
    .map(key => ({ path: [key], before: readField(base, [key]), after: readField(next, [key]) }));
}

const clone = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;

function itemKey(value: Json): string | null {
  if (typeof value === 'string') return `string:${value}`;
  if (object(value) && typeof value.id === 'string') return `id:${value.id}`;
  return null;
}

function indexed(values: Json[]): Map<string, Json> | null {
  const map = new Map<string, Json>();
  for (const item of values) {
    const key = itemKey(item);
    if (key === null || map.has(key)) return null;
    map.set(key, item);
  }
  return map;
}

function mergedOrder(base: Map<string, Json>, mine: Map<string, Json>, theirs: Map<string, Json>, keys: string[], mineMoved: boolean): string[] | null {
  const surviving = new Set(keys);
  const mineKeys = [...mine.keys()], theirKeys = [...theirs.keys()];
  const preferred = (mineMoved ? mineKeys : theirKeys).filter(key => surviving.has(key));
  // The same ID sequence already satisfies both sides; no ordering graph is needed.
  if (equalValues(mineKeys, theirKeys)) return preferred;
  const preferredKeys = new Set(preferred);
  for (const key of keys) if (!preferredKeys.has(key)) { preferred.push(key); preferredKeys.add(key); }
  const edges = new Map(preferred.map(key => [key, new Set<string>()]));
  const constrain = (sequence: string[], insertionsOnly: boolean) => {
    const kept = sequence.filter(key => surviving.has(key));
    for (let i = 1; i < kept.length; i += 1) {
      if (!insertionsOnly || !base.has(kept[i - 1]) || !base.has(kept[i])) edges.get(kept[i - 1])!.add(kept[i]);
    }
  };
  constrain(preferred.filter(key => base.has(key)), false);
  constrain(mineKeys, true);
  constrain(theirKeys, true);
  return preferredTopologicalOrder(preferred, edges);
}

// A reference's Bible, location and quote describe one authored meaning.
// Separate reference IDs still merge; two edits of one must not invent a third.
/**
 * A scripture reference is one value: its book, chapter and verses never merge piece by piece. Two devices that each made
 * one place of the word for the occasion out of its chain — one kept John 3–4, the other John 3:16 — would otherwise
 * merge into a place with both a chapter run and a verse that neither wrote (`occasionPlaces.ref`; Codex review,
 * 2026-11-29). Only that collection keeps a top-level `ref`.
 */
const isAtomicScriptureReference = (path: readonly string[]): boolean => (path.length === 2
  && path[0] === 'scriptureRefs' && path[1].startsWith('id:')) || (path.length === 1 && path[0] === 'ref');

/** Shared three-way merge: an untouched sibling always belongs to the remote copy. */
export function mergeFields(base: FieldValue, mine: FieldValue, theirs: FieldValue, path: string[] = []): {
  value: FieldValue; conflicts: ConflictDetail[];
} {
  if (equalValues(mine, base)) return { value: theirs, conflicts: [] };
  if (equalValues(theirs, base) || equalValues(mine, theirs)) return { value: mine, conflicts: [] };
  if (!base.exists && hardQuestionThemeListPath(path) && Array.isArray(mine.value) && Array.isArray(theirs.value)) {
    const merged = mergeArrayFields({ exists: true, value: [] }, mine, theirs, path);
    if (merged) return merged;
  }
  if (!base.exists && path[0] === 'scratch') {
    // Missing scratch lists have no rows. An already written row with the exact
    // intended words keeps its stored placement, regardless of where it first opened.
    if (path.length === 1 && Array.isArray(mine.value) && Array.isArray(theirs.value)) {
      const merged = mergeArrayFields({ exists: true, value: [] }, mine, theirs, path);
      if (merged) return merged;
    }
    if (path.length === 2 && path[1].startsWith('id:') && sameScratchNoteWords(theirs.value, mine.value)) {
      return { value: theirs, conflicts: [] };
    }
  }
  if (path.length === 1 && (path[0] === 'structure' || path[0] === 'outline')) {
    const outline = mergeOutlineContent(base, mine, theirs, path, mergeFields);
    if (outline) return outline;
  }
  // Group block editors refresh this stamp for any edit. It must not veto independent authored fields.
  if (path.length === 3 && path[0] === 'templates' && path[1].startsWith('id:') && path[2] === 'updatedAt'
    && base.exists && mine.exists && theirs.exists) return { value: theirs, conflicts: [] };
  // When a verse was marked, on two devices: the later moment is the answer, never a question (`utils/bibleMarkDays.ts`).
  // A copy with no moments at all is a copy with none of them.
  if (path.length === 1 && path[0] === 'markedAt') {
    const [was, here, there] = [base, mine, theirs].map(side => (side.exists && object(side.value) ? side.value : {}));
    return mergeObjects(was, here, there, path);
  }
  if (path.length === 2 && path[0] === 'markedAt') {
    return { value: mine.exists && theirs.exists ? { exists: true, value: laterMoment(theirs.value!, mine.value!) } : mine.exists ? mine : theirs, conflicts: [] };
  }
  const marks = verseMarksAt(path);
  if (marks) return mergeVerseMarks(marks, base, mine, theirs, path);
  if (mergedWhole(path, base.value, mine.value, theirs.value)) return { value: mine, conflicts: [{ path, base, mine, theirs }] };
  if (serviceOrderStepField(path)?.field === 'scriptureRefs' || equalValues(path, repeatedWordsPath)) {
    if (competingStringListEdits(base.value, mine.exists ? mine.value : [], theirs.exists ? theirs.value : [])) {
      return { value: mine, conflicts: [{ path, base, mine, theirs }] };
    }
    if (!base.exists && isAuthoredStringList(mine.value) && isAuthoredStringList(theirs.value)) {
      const merged = mergeArrayFields({ exists: true, value: [] }, mine, theirs, path);
      if (merged) return merged;
    }
  }
  if (path.length === 3 && path[0] === 'thoughts' && path[2] === 'keyFragments') {
    // A thought without fragments has an empty list of them: the first one marked on each device is kept, and so is a removal of the last one.
    const lists = [base, mine, theirs].map(side => side.exists ? side : { exists: true, value: [] });
    const merged = lists.every(list => isAuthoredStringList(list.value)) ? mergeArrayFields(lists[0], lists[1], lists[2], path) : null;
    if (merged) return merged;
  }
  if (path.length === 1 && path[0] === 'meetingDates') {
    const initial = mergeFirstGroupMeeting(base, mine, theirs, path, mergeFields);
    if (initial) return initial;
  }
  const newMap = !base.exists && path.length > 0 && !path[path.length - 1].startsWith('id:');
  if (mine.exists && theirs.exists && object(mine.value) && object(theirs.value)
    && !isAtomicScriptureReference(path) && (newMap || (base.exists && object(base.value)))) {
    // Independently added map fields share an empty ancestor; deletion and keyed identity stay whole.
    const merged = mergeObjects(base.exists ? base.value as DocumentData : {}, mine.value, theirs.value, path);
    if (path.length === 1 && ((path[0] === 'outline' && hasAmbiguousOutlineTextMerge(merged))
      || ((path[0] === 'structure' || path[0] === 'outline') && duplicatesMergedOutlineIdentity(merged.value, base, mine, theirs)))) {
      return { value: mine, conflicts: [{ path, base, mine, theirs }] };
    }
    return merged;
  }
  if (base.exists && mine.exists && theirs.exists) {
    if (Array.isArray(base.value) && Array.isArray(mine.value) && Array.isArray(theirs.value)) {
      const merged = mergeArrayFields(base, mine, theirs, path);
      if (merged) return merged;
    }
  }
  return { value: mine, conflicts: [{ path, base, mine, theirs }] };
}

/**
 * A verse of Bible marks (`bibleMarks`, the only document with a `verses` map of `v<chapter>_<verse>` fields) and its marker and
 * pencil layers. A layer is one string of word runs, and merged as one value strokes on different words of one verse collided —
 * the owner's iPad, 2026-11-07 (BUG-20261107-marks-same-verse-offline-conflict): it merges word by word (`mergeVerseLayer`).
 */
function verseMarksAt(path: readonly string[]): 'verse' | 'm' | 'p' | null {
  if (path[0] !== 'verses' || !/^v\d+_\d+$/.test(path[1] ?? '')) return null;
  if (path.length === 2) return 'verse';
  return path.length === 3 && (path[2] === 'm' || path[2] === 'p') ? path[2] : null;
}

/** A verse absent on one side is a verse without marks there; a merged verse left without marks is absent, as a book keeps it. */
function mergeVerseMarks(at: 'verse' | 'm' | 'p', base: FieldValue, mine: FieldValue, theirs: FieldValue, path: string[]): ReturnType<typeof mergeFields> {
  const question = { value: mine, conflicts: [{ path, base, mine, theirs }] };
  const sides = [base, mine, theirs];
  if (at !== 'verse') {
    const merged = mergeVerseLayer(at, ...sides.map(side => (side.exists ? side.value : undefined)) as [unknown, unknown, unknown]);
    if (!merged) return question;
    return { value: merged.value === undefined ? { exists: false } : { exists: true, value: merged.value }, conflicts: [] };
  }
  if (!sides.every(side => !side.exists || object(side.value))) return question;
  const verse = (side: FieldValue) => (side.exists ? side.value : {}) as DocumentData;
  const merged = mergeObjects(verse(base), verse(mine), verse(theirs), path);
  const value = merged.value.exists ? merged.value.value : null;
  return { value: object(value) && Object.keys(value).length ? merged.value : { exists: false }, conflicts: merged.conflicts };
}

/** Tree identity spans sibling lists; ambiguous historical inputs retain their established fallback. */
function mergeArrayFields(base: FieldValue, mine: FieldValue, theirs: FieldValue, path: string[]): ReturnType<typeof mergeFields> | null {
  const children = identityTreeChildren(path);
  const tree = children && mergeIdentityTree(base.value as Json[], mine.value as Json[], theirs.value as Json[], path, children, mergeFields);
  if (tree) return tree;
  const merged = mergeArrays(base.value as Json[], mine.value as Json[], theirs.value as Json[], path) ?? (isItemListPath(path) ? mergeItemList(base, mine, theirs) : null);
  if (!merged && hardQuestionThemeListPath(path)) {
    const preview = mergeArrays(base.value as Json[], mine.value as Json[], theirs.value as Json[], path, 'local');
    if (preview) return { value: preview.value, conflicts: [{ path, base, mine, theirs }, ...preview.conflicts] };
  }
  if (merged && reviewMergedBasisScripture(path, mine, theirs, merged.value)) {
    return { value: mine, conflicts: [{ path, code: HARD_QUESTION_BASIS_SCRIPTURE, base, mine, theirs }] };
  }
  return merged && children ? settleTreeTwins(base, mine, theirs, merged, path, children) : merged;
}

/**
 * Values that merge only as a whole: changed on both sides they are a conflict, never mixed key by key. A passage analysis
 * keeps its parts as word numbers from the passage start, so a key from one side means other words on the other once the
 * start has moved (BUG-20261030-analysis-merge-across-reshape): an offline «link 2 → 5» merged into an analysis whose
 * verses moved stood on other words, acknowledged.
 */
const WHOLE_VALUES: readonly (readonly string[])[] = [['analysis']];

function mergedWhole(path: readonly string[], base: Json | undefined, mine: Json | undefined, theirs: Json | undefined): boolean {
  // The selected provider and model form a single choice, even for an older queued write.
  if (path.length === 1 && (path[0] === 'church' || isModelPreferenceField(path[0]))) return true;
  if (path[0] === 'scratch' && path.length === 2 && path[1].startsWith('id:')
    && object(base) && object(mine) && object(theirs)) {
    return base.createdAt !== mine.createdAt || base.createdAt !== theirs.createdAt;
  }
  if (path[0] === 'preachDates' && path[1]?.startsWith('id:') && object(base) && object(mine) && object(theirs)) {
    // An edit of the original row cannot be carried onto a replacement using the same ID.
    if (path.length === 2) return base.createdAt !== mine.createdAt || base.createdAt !== theirs.createdAt;
    // A changed congregation cannot inherit individual properties from a competing church.
    if (path.length === 3 && path[2] === 'church') {
      return base.id !== mine.id || base.id !== theirs.id || base.name !== mine.name || base.name !== theirs.name;
    }
  }
  return WHOLE_VALUES.some(whole => equalValues([...whole], [...path]));
}

/** Trees whose points move between lists, by where they live and the key of a point's own list. */
const IDENTITY_TREES: readonly { path: readonly string[]; children: string }[] = [
  { path: ['preparation', 'exegeticalPlan'], children: 'children' },
];

function identityTreeChildren(path: readonly string[]): string | null {
  return IDENTITY_TREES.find(tree => equalValues([...tree.path], [...path]))?.children ?? null;
}

type Occurrence = { node: DocumentData; parent: string | null; ancestors: readonly DocumentData[] };

/** Every point of a tree by id, in document order: a point and its own children, nothing else. */
function occurrences(nodes: Json | undefined, children: string, parent: string | null = null,
  ancestors: readonly DocumentData[] = [], found = new Map<string, Occurrence[]>()): Map<string, Occurrence[]> {
  if (!Array.isArray(nodes)) return found;
  for (const node of nodes) {
    if (!object(node) || typeof node.id !== 'string') continue;
    const entry = { node, parent, ancestors }, list = found.get(node.id);
    if (list) list.push(entry); else found.set(node.id, [entry]);
    occurrences(node[children], children, node.id, [...ancestors, node], found);
  }
  return found;
}

/**
 * Lists of a tree merge one by one, so a point moved to one place here and to another place there
 * would land in both (BUG-20261011-plan-tree-move-merge-duplicates). A point the merge holds more often
 * than either side did is a twin the merge made. When its copies differ only in the point's own fields,
 * dropping all but one loses nothing but a place: the plan is a conflict, and its candidate keeps the
 * point once, where this side put it, its own fields merged from the three versions, with every other
 * merged change. Copies that differ below the point could carry words a dropped copy would take with it:
 * then the merge stays as it was. Twins both sides already held are old and stay as they were.
 */
function settleTreeTwins(base: FieldValue, mine: FieldValue, theirs: FieldValue,
  merged: ReturnType<typeof mergeFields>, path: string[], children: string): ReturnType<typeof mergeFields> {
  const tree = merged.value.value as Json;
  const [baseAt, mineAt, theirAt, mergedAt] = [base.value, mine.value, theirs.value, tree].map(value => occurrences(value, children));
  const madeTwin = (id: string, count: number) => count > Math.max(1, mineAt.get(id)?.length ?? 0, theirAt.get(id)?.length ?? 0);
  const twins = [...mergedAt].filter(([id, found]) => madeTwin(id, found.length));
  if (!twins.length) return merged;
  const own = ({ [children]: _, ...fields }: DocumentData): DocumentData => fields;
  const below = (node: DocumentData): Json => node[children] ?? [];
  const dropped = new Set<DocumentData>(), replaced = new Map<DocumentData, DocumentData>();
  for (const [id, found] of twins) {
    // Copies inside a dropped copy of an ancestor went with it; the kept ancestor holds the same points.
    const live = found.filter(entry => !dropped.has(entry.node) && !entry.ancestors.some(node => dropped.has(node)));
    if (live.length < 2) continue;
    const home = mineAt.get(id)?.length === 1 ? mineAt.get(id)![0].parent : undefined;
    const kept = live.filter(entry => entry.parent === home);
    if (kept.length !== 1 || live.some(entry => !equalValues(below(entry.node), below(kept[0].node)))) return merged;
    const sides = [baseAt, mineAt, theirAt].map(side => side.get(id)?.length === 1 ? side.get(id)![0].node : null);
    if (sides.every(Boolean)) {
      const [b, m, t] = sides.map(node => ({ exists: true, value: own(node!) }) as FieldValue);
      replaced.set(kept[0].node, mergeFields(b, m, t, [...path, `id:${id}`]).value.value as DocumentData);
    } else if (live.some(entry => !equalValues(entry.node, kept[0].node))) return merged;
    live.forEach(entry => { if (entry !== kept[0]) dropped.add(entry.node); });
  }
  const rebuild = (nodes: Json[]): Json[] => nodes.filter(node => !(object(node) && dropped.has(node))).map(node => {
    if (!object(node)) return node;
    const fields = replaced.get(node) ?? node;
    return Array.isArray(node[children]) ? { ...fields, [children]: rebuild(node[children] as Json[]) } : fields;
  });
  const settled = rebuild(tree as Json[]), settledAt = occurrences(settled, children);
  // Every point is still there, none twice anew, and each settled one sits where this side put it.
  const intact = [...mergedAt.keys()].every(id => settledAt.has(id))
    && [...settledAt].every(([id, found]) => !madeTwin(id, found.length))
    && twins.every(([id]) => settledAt.get(id)!.length === 1 && settledAt.get(id)![0].parent === mineAt.get(id)?.[0]?.parent);
  return intact ? { value: { exists: true, value: settled }, conflicts: [...merged.conflicts, { path, base, mine, theirs }] } : merged;
}

/** A promotion may have moved the words an edit saw into neighbouring cells. Only then is the edit restated over them. */
function mergePlanText(change: Pick<FieldChange, 'before' | 'after'>, stored: DocumentData): ReturnType<typeof mergeFields> {
  const path = ['planText'], theirs = readField(stored, path);
  const merged = mergeFields(change.before, change.after, theirs, path);
  const restated = merged.conflicts.length ? planTextChangeOverDividedCells(change, stored) : undefined;
  const carried = restated && mergeFields(restated.before, restated.after, theirs, path);
  return carried && !carried.conflicts.length ? carried : merged;
}

/** Resource revisions and accepted recency are metadata, never authored intent. */
export function mergeDocumentFields(base: DocumentData | null, mine: DocumentData | null, theirs: DocumentData | null): ReturnType<typeof mergeFields> {
  const field = (value: DocumentData | null): FieldValue => value === null ? { exists: false }
    : { exists: true, value: Object.fromEntries(Object.entries(value).filter(([key]) => key !== 'rev' && key !== 'updatedAt')) };
  const merged = mergeFields(field(base), field(mine), field(theirs));
  keepAnalysisPositionFrame(base, mine, theirs, merged);
  if (base && mine && theirs && merged.value.exists && merged.conflicts.some(({ path }) => path[0] === 'planText')) {
    const plan = mergePlanText({ before: readField(base, ['planText']), after: readField(mine, ['planText']) }, theirs);
    if (!plan.conflicts.length) {
      putField(merged.value.value as DocumentData, ['planText'], plan.value);
      merged.conflicts = merged.conflicts.filter(({ path }) => path[0] !== 'planText');
    }
  }
  if (merged.value.exists) {
    const value = merged.value.value as DocumentData;
    if (theirs && Object.prototype.hasOwnProperty.call(theirs, 'rev')) value.rev = clone(theirs.rev);
    // A pending creation has no server copy yet; keep its valid creation payload.
    const recency = theirs ?? mine;
    if (recency && Object.prototype.hasOwnProperty.call(recency, 'updatedAt')) value.updatedAt = clone(recency.updatedAt);
  }
  return merged;
}

/** Rebase held work through the server's confirmed derived fields. */
export function mergeDocumentAfterAcknowledgement(base: DocumentData | null, mine: DocumentData | null,
  stored: ResourceSnapshot, priorConfirmed?: DocumentData | null): ReturnType<typeof mergeFields> {
  const { value, metadata } = stored;
  if (stored.resource.collection === 'sermons' && base && mine && value) {
    let authored = withoutDerivedPromotedPlanText(base, mine);
    // An earlier receipt may have refreshed the split while this save still held the old opening.
    if (authored === mine && priorConfirmed) authored = withoutDerivedPromotedPlanText(base, mine, priorConfirmed);
    if (authored !== mine) return projectMergedPromotedPlanText(mergeDocumentFields(base, authored, value), value);
  }
  const aliases = metadata?.studyNoteReferenceAliases;
  if (stored.resource.collection !== 'studyNotes' || !aliases?.length
    || !isOrdinaryReferenceDocument(base) || !isOrdinaryReferenceDocument(mine) || !isOrdinaryReferenceDocument(value)) {
    return mergeDocumentFields(base, mine, value);
  }
  return mergeStudyNoteWithAliases(base, mine, value, aliases);
}

function mergeStudyNoteWithAliases(base: DocumentData, mine: DocumentData, value: DocumentData,
  aliases: readonly StudyNoteReferenceAlias[], order?: StudyNoteReferenceOrder): ReturnType<typeof mergeFields> {
  const before = readField(base, studyNoteReferencesPath), after = readField(mine, studyNoteReferencesPath);
  const theirs = readField(value, studyNoteReferencesPath);
  const aligned = alignStudyNoteReferenceChange(before, after, theirs, aliases, order);
  if (!aligned) {
    const result = mergeDocumentFields(base, mine, value);
    if (result.value.exists && object(result.value.value)) putField(result.value.value, studyNoteReferencesPath, after);
    return { value: result.value, conflicts: [...result.conflicts.filter(conflict => conflict.path[0] !== studyNoteReferencesPath[0]),
      { path: studyNoteReferencesPath, base: before, mine: after, theirs }] };
  }
  const opening = writeField(base, studyNoteReferencesPath, aligned.before);
  const local = writeField(mine, studyNoteReferencesPath, aligned.after);
  const result = mergeDocumentFields(opening, local, value);
  if (result.value.exists && object(result.value.value)) {
    const referenceConflicts = result.conflicts.filter(conflict => conflict.path[0] === studyNoteReferencesPath[0]);
    result.conflicts = [...result.conflicts.filter(conflict => conflict.path[0] !== studyNoteReferencesPath[0]),
      ...studyNoteReferenceReview(aligned.before, readField(result.value.value, studyNoteReferencesPath), theirs, aligned.review ?? [], referenceConflicts, after)];
  }
  return result;
}

/** The page has a separate draft lifetime and rebases only its references on a write ACK. */
export function rebaseAcceptedStudyNoteReferences(submitted: ScriptureReference[], draft: ScriptureReference[],
  accepted: ScriptureReference[], aliases: readonly StudyNoteReferenceAlias[], pendingAliases: ReadonlyMap<string, string> = new Map()) {
  if (equalValues(submitted, draft)) return { references: accepted, storedChoice: accepted, needsReview: false };
  const value = (references: ScriptureReference[]): DocumentData => ({ scriptureRefs: references as unknown as Json[] });
  // These rows have the exact same opening under the new identity. Pass their
  // pending action to the server, which still decides the order using its proof.
  const order: StudyNoteReferenceOrder | undefined = pendingAliases.size ? {
    change: (authoredId, stored) => pendingAliases.get(authoredId) === stored.id ? 1 : 0,
    addition: () => 'keep',
  } : undefined;
  const merged = mergeStudyNoteWithAliases(value(submitted), value(draft), value(accepted), aliases, order);
  const references = object(merged.value.value) && Array.isArray(merged.value.value.scriptureRefs)
    ? merged.value.value.scriptureRefs as unknown as ScriptureReference[] : draft;
  const reviewed = reviewedStudyNoteReferences(merged.conflicts, readField(value(accepted), studyNoteReferencesPath));
  const storedChoice = reviewed && Array.isArray(reviewed.stored.value) ? reviewed.stored.value as unknown as ScriptureReference[] : accepted;
  return { references: equalValues(references, accepted) ? accepted : references, storedChoice, needsReview: Boolean(merged.conflicts.length) };
}

function mergeObjects(base: DocumentData, mine: DocumentData, theirs: DocumentData, path: string[]): ReturnType<typeof mergeFields> {
  const result: DocumentData = {}, conflicts: ConflictDetail[] = [];
  for (const key of new Set([...Object.keys(base), ...Object.keys(mine), ...Object.keys(theirs)])) {
    // A complete document can prove matching word origins; bare analysis values cannot.
    const samePosition = path.length === 0 && key === 'analysis' && hasMatchingAnalysisPositionBasis(base, mine, theirs)
      && object(base.analysis) && object(mine.analysis) && object(theirs.analysis);
    const outcomeHistory = key === 'changes' ? mergeCouncilTopicHistory(base, mine, theirs, path) : undefined;
    if (outcomeHistory?.exists) {
      result[key] = outcomeHistory.value as Json;
      continue;
    }
    const merged = samePosition
      ? mergeObjects(base.analysis as DocumentData, mine.analysis as DocumentData, theirs.analysis as DocumentData, [key])
      : mergeFields(readField(base, [key]), readField(mine, [key]), readField(theirs, [key]), [...path, key]);
    if (merged.value.exists) result[key] = merged.value.value as Json;
    conflicts.push(...merged.conflicts);
  }
  const topicConflict = retainCouncilTopicFrame(base, mine, theirs, result, path, conflicts);
  return { value: { exists: true, value: result }, conflicts: topicConflict ? replaceCouncilOutcomeConflicts(conflicts, topicConflict) : conflicts };
}

function mergeArrays(base: Json[], mine: Json[], theirs: Json[], path: string[],
  preferred?: 'local' | 'remote'): ReturnType<typeof mergeFields> | null {
  const b = indexed(base), m = indexed(mine), t = indexed(theirs);
  if (!b || !m || !t) return null;
  const retained = [...b.keys()].filter(key => m.has(key) && t.has(key));
  const retainedKeys = new Set(retained);
  const mineOrder = [...m.keys()].filter(key => retainedKeys.has(key));
  const theirOrder = [...t.keys()].filter(key => retainedKeys.has(key));
  const mineMoved = !equalValues(mineOrder, retained), theirsMoved = !equalValues(theirOrder, retained);
  if (!preferred && mineMoved && theirsMoved && !equalValues(mineOrder, theirOrder)) return null;
  const preferMine = preferred ? preferred === 'local' : mineMoved;
  const order = [...new Set([...(preferMine ? m.keys() : t.keys()), ...m.keys(), ...t.keys()])];
  const result: Json[] = [], conflicts: ConflictDetail[] = [];
  const field = (map: Map<string, Json>, key: string): FieldValue => map.has(key)
    ? { exists: true, value: map.get(key) as Json } : { exists: false };
  for (const key of order) {
    const local = field(m, key), stored = field(t, key);
    const merged = mergeFields(field(b, key), preferred === 'remote' ? stored : local,
      preferred === 'remote' ? local : stored, [...path, key]);
    if (merged.value.exists) result.push(merged.value.value as Json);
    conflicts.push(...merged.conflicts);
  }
  const values = new Map(result.map(item => [itemKey(item)!, item]));
  const mergedKeys = mergedOrder(b, m, t, [...values.keys()], preferMine);
  // An addition may name incompatible neighbors after two different reorderings.
  // Keep every merged row in the selected order, with the other additions still present.
  const keys = mergedKeys ?? (preferred ? [...values.keys()] : null);
  return keys ? { value: { exists: true, value: keys.map(key => values.get(key)!) }, conflicts } : null;
}

/** Explicit theme-list choice changes the disputed order while merging the rows by identity. */
export function projectHardQuestionThemeOrders(opening: ResourceSnapshot, draft: DocumentData | null, stored: ResourceSnapshot | null,
  conflicts: readonly ConflictDetail[], side: 'local' | 'remote', candidate = stored?.value): DocumentData | undefined {
  if (opening.resource.collection !== 'hardQuestionThemes' || !opening.value || !draft || !stored?.value || !candidate
    || opening.metadata?.generation !== stored.metadata?.generation) return;
  let selected: DocumentData | undefined;
  for (const { path } of conflicts) {
    if (!hardQuestionThemeListPath(path)) continue;
    const base = readField(opening.value, path), mine = readField(draft, path), theirs = readField(stored.value, path);
    const original = base.exists ? base.value : [];
    if (!Array.isArray(original) || !Array.isArray(mine.value) || !Array.isArray(theirs.value)) continue;
    const result = mergeArrays(original, mine.value, theirs.value, path, side);
    if (result?.conflicts.length) throw Object.assign(new Error('Review the changed basis or group contents first'), { code: 'other-changes-first' });
    if (result) selected = writeField(selected ?? candidate, path, result.value);
  }
  return selected;
}


const sermonAggregate: Record<string, string> = {
  thoughts: 'thoughts', scratch: 'scratch', outline: 'outline', structure: 'thoughts',
  thoughtsBySection: 'thoughts', preparation: 'preparation', preachDates: 'preachDates',
  planText: 'plan', planMode: 'plan', draft: 'plan', plan: 'plan',
};

function bumpLegacy(value: DocumentData, collection: string, changed: readonly string[]): void {
  if (collection === 'users' || collection === 'tags' || collection === 'studyNoteShareLinks') return;
  if (collection === 'councils') { value.rev = typeof value.rev === 'number' ? value.rev + 1 : 1; return; }
  const aggregate = (key: string): string => {
    if (collection === 'sermons') return sermonAggregate[key] ?? 'core';
    if (collection === 'planTemplates') return 'template';
    if (collection === 'serviceOrders') return key === 'steps' ? 'steps' : 'meta';
    if (collection === 'studyNotes') return 'note';
    if (collection === 'series') return ['items', 'sermonIds', 'seriesKind'].includes(key) ? 'items' : 'meta';
    if (collection === 'groups') return key === 'meetingDates' ? 'meetingDates' : 'content';
    if (collection === 'prayerRequests') {
      if (key === 'updates') return 'updates';
      return ['status', 'answerText', 'answeredAt'].includes(key) ? 'status' : 'core';
    }
    return 'content';
  };
  const revision: DocumentData = object(value.rev) ? { ...value.rev } : {};
  for (const name of new Set(changed.filter(key => key !== 'updatedAt' && key !== 'createdAt').map(aggregate))) {
    revision[name] = typeof revision[name] === 'number' ? revision[name] + 1 : 1;
  }
  value.rev = revision;
}

/** All transaction effects use this revision policy, including related documents. */
export function advanceResourceSnapshot(current: ResourceSnapshot, value: DocumentData | null, operationId: string, changedFields: readonly string[]): ResourceSnapshot {
  const next = value === null ? null : clone(value);
  if (next) bumpLegacy(next, current.resource.collection, changedFields);
  return {
    resource: { ...current.resource }, value: next,
    metadata: { protocol: 1, generation: current.metadata?.generation ?? operationId,
      revision: (current.metadata?.revision ?? 0) + 1, deleted: next === null, operationId,
      ...(current.metadata?.shareRevocation ? { shareRevocation: current.metadata.shareRevocation } : {}),
      ...(next && current.metadata?.studyNoteReferenceAliases?.length ? { studyNoteReferenceAliases: current.metadata.studyNoteReferenceAliases } : {}) },
  };
}

/** Mutates only the cloned candidate; a conflict prevents the entire candidate from committing. */
function applyExistingFields(command: Extract<DataCommand, { kind: 'update' | 'delete' }>, value: DocumentData, previous: DocumentData,
  verifyGroupCopy?: (source: DocumentData) => boolean, referenceChange?: FieldChange): ConflictDetail[] {
  if (command.kind === 'delete') return deletionConflicts(command.resource.collection, command.baseline, value);
  const conflicts: ConflictDetail[] = command.resource.collection === 'sermons' ? scratchConsumptionConflicts(command.changes, value) : [];
  const frameChanges = command.resource.collection === 'studyNotes' && value.type === 'analysis'
    ? command.changes.filter(change => ANALYSIS_RESHAPE_FRAME.some(field => change.path[0] === field)) : [];
  if (frameChanges.length) {
    const before = clone(value), mine = clone(value);
    for (const change of frameChanges) { putField(before, change.path, change.before); putField(mine, change.path, change.after); }
    const merged = mergeDocumentFields(before, mine, value);
    for (const field of ANALYSIS_RESHAPE_FRAME) putField(value, [field], readField(merged.value.value as DocumentData, [field]));
    conflicts.push(...merged.conflicts);
  }
  const groupChanges = command.resource.collection === 'groups'
    ? command.changes.filter(change => groupPlanFields.some(field => change.path[0] === field)) : [];
  if (groupChanges.length) {
    const opening = groupPlan(previous), mine = groupPlan(previous);
    for (const change of groupChanges) {
      const key = change.path[0] as typeof groupPlanFields[number];
      opening[key] = change.before;
      mine[key] = change.after;
    }
    const merged = mergeGroupPlan(opening, mine, groupPlan(previous), mergeFields, command.groupFlowCopySources, verifyGroupCopy, command.groupFlowRetirements);
    for (const field of groupPlanFields) putField(value, [field], merged[field]);
    conflicts.push(...merged.conflicts);
  }
  const sermon = command.resource.collection === 'sermons';
  const planText = sermon && command.changes.find(change => change.path[0] === 'planText');
  const datesChanged = sermon && command.changes.find(change => change.path[0] === 'preachDates');
  const preachedFlag = datesChanged ? command.changes.find(change => change.path[0] === 'isPreached') : undefined;
  for (const change of command.changes) {
    if (frameChanges.includes(change) || groupChanges.includes(change) || change === planText || change === preachedFlag || change === referenceChange) continue;
    // Keep the wire candidate valid for legacy documents missing metadata. The accepted
    // write replaces this provisional value; a client clock never arbitrates content.
    const initialMeeting = command.resource.collection === 'groups' && change.path[0] === 'meetingDates'
      ? mergeFirstGroupMeetingCommand(change, previous, mergeFields) : undefined;
    const merged = initialMeeting ?? (change.path[0] === 'updatedAt' ? { value: change.after, conflicts: [] }
      : mergeFields(change.before, change.after, readField(value, change.path), change.path));
    putField(value, change.path, merged.value);
    conflicts.push(...merged.conflicts);
  }
  if (datesChanged) conflicts.push(...recordedPreachDayConflicts(datesChanged, value, previous), ...applyPreachedFlag(preachedFlag, value));
  conflicts.push(...applyPlanTextUpdate(command, planText || undefined, previous, value));
  if (command.resource.collection === 'bibleMarks') {
    settleMarkMoments(command, command.changes.find(change => change.path[0] === 'markedAt')?.after.value, previous, value);
  }
  return conflicts;
}

/** When verses were marked follows from the marks that came of the merge, never from the order of delivery. */
function settleMarkMoments(command: Extract<DataCommand, { kind: 'create' | 'update' }>, claimed: Json | undefined, previous: DocumentData, value: DocumentData): void {
  if (!object(value.verses)) return;
  const stroke = boundedActionTime(command.bibleMarkStroke?.time);
  const verses = (stored: Json | undefined) => (object(stored) ? stored : {}) as Record<string, { m?: unknown; p?: unknown }>;
  const markedAt = settledMarkedAt(previous.markedAt, claimed,
    // The clock knows the stroke's time to within an interval: its middle.
    stroke && new Date((stroke.earliestMs + stroke.latestMs) / 2).toISOString(), verses(previous.verses), verses(value.verses));
  if (Object.keys(markedAt).length || previous.markedAt !== undefined) value.markedAt = markedAt;
  else delete value.markedAt;
}

/** With explicit row statuses the sermon flag is a projection of the merged dates. */
function applyPreachedFlag(change: FieldChange | undefined, value: DocumentData): ConflictDetail[] {
  const flag = explicitPreachedFlag(value.preachDates, Boolean(change));
  if (flag !== undefined) {
    value.isPreached = flag;
    return [];
  }
  if (!change) return [];
  const merged = mergeFields(change.before, change.after, readField(value, change.path), change.path);
  putField(value, change.path, merged.value);
  return merged.conflicts;
}

function applyPlanTextUpdate(command: Extract<DataCommand, { kind: 'update' }>, planText: FieldChange | undefined,
  previous: DocumentData, candidate: DocumentData): ConflictDetail[] {
  const transferConflicts = planSubpointTransferConflicts(command, previous, candidate);
  if (transferConflicts.length) return transferConflicts;
  if (planText) {
    const stale = command.observedPlanTextDiscard
      ? stalePlanTextDiscards(previous, candidate, command.observedPlanTextDiscard) : [];
    if (stale.length) return stale;
    const change = preserveUnorderedPlanText(planText, previous, candidate, command.observedPlanTextRemoval);
    const merged = mergePlanText(change, candidate);
    if (merged.conflicts.length) return merged.conflicts;
    putField(candidate, change.path, merged.value);
  }
  if (command.observedPlanTextRemoval) retireObservedPlanText(previous, candidate, command.observedPlanTextRemoval);
  if (command.observedPlanTextRestore) restoreRetiredPlanText(previous, candidate, command.observedPlanTextRestore.words);
  return [];
}

function commandFields(command: Exclude<DataCommand, { kind: 'relation' }>, value: DocumentData, previous: DocumentData | null): string[] {
  if (command.kind !== 'update') {
    const fields = Object.keys(value);
    // An empty group has the same first-meeting opening before and after its create ACK.
    return command.kind === 'create' && command.resource.collection === 'groups' && Array.isArray(value.meetingDates) && value.meetingDates.length === 0
      ? fields.filter(field => field !== 'meetingDates') : fields;
  }
  const fields = command.changes.map(change => change.path[0]);
  if ((command.groupFlowCopySources?.length || command.groupFlowRetirements?.length) && !fields.includes('templates')
    && !equalValues(previous?.templates, value.templates)) fields.push('templates');
  if ((command.observedPlanTextRemoval || command.observedPlanTextRestore) && !equalValues(previous?.planText, value.planText)
    && !fields.includes('planText')) fields.push('planText');
  if (command.resource.collection === 'bibleMarks' && !equalValues(previous?.markedAt, value.markedAt) && !fields.includes('markedAt')) fields.push('markedAt');
  return fields;
}

/** This exact delete already holds on the server, for the same incarnation of the record. */
export function confirmedExistingDeletion(command: DataCommand, result: CommandResult):
  Extract<CommandResult, { kind: 'acknowledged' }> | null {
  if (command.kind !== 'delete' || command.generation === null || result.kind !== 'deleted'
    || result.operationId !== command.operationId || !equalValues(result.snapshot.resource, command.resource)
    || result.snapshot.value !== null || !result.snapshot.metadata?.deleted
    || result.snapshot.metadata.generation !== command.generation) return null;
  return { kind: 'acknowledged', operationId: result.operationId, snapshot: result.snapshot };
}

export function applyCommand(command: DataCommand, current: ResourceSnapshot,
  verifyGroupCopy?: (source: DocumentData) => boolean, orderStudyNoteReference?: StudyNoteReferenceOrder,
  guardedTagCleanupName?: string): CommandResult {
  validateCommand(command);
  const refused = (code: string): CommandResult => ({ kind: 'refused', operationId: command.operationId, code });
  if (command.kind === 'relation') return refused('relation-requires-transaction');
  if (!equalValues(command.resource, current.resource)) return refused('resource-mismatch');
  if (current.metadata?.deleted) return { kind: 'deleted', operationId: command.operationId, snapshot: current };
  if (command.generation !== (current.metadata?.generation ?? null)) return refused('generation-mismatch');
  const policy = getResourcePolicy(command.resource.collection);
  if (current.value && (policy.ownerField === 'id' ? current.resource.id !== command.owner : current.value.userId !== command.owner)) {
    return refused('permission-denied');
  }
  let value: DocumentData;
  let addedReferenceAliases: StudyNoteReferenceAlias[] = [];
  if (command.kind === 'create') {
    if (current.value) return refused('already-exists');
    value = clone(command.value);
    if (policy.ownerField === 'userId') value.userId = command.owner;
    if (command.resource.collection === 'bibleMarks') settleMarkMoments(command, value.markedAt, {}, value);
  } else {
    if (!current.value) return { kind: 'deleted', operationId: command.operationId, snapshot: current };
    value = clone(current.value);
    if (command.kind === 'update' && command.resource.collection === 'studyNotes' && command.commentKindAction
      && !matchesCommentKindPlace(current.value, command.commentKindAction.reference)) return refused('comment-kind-place-changed');
    if (command.kind === 'update' && command.commentPlaceAction) {
      const place = placeOfCommentChange(command.changes);
      if (!place || !matchesCommentPlaceScope(current.value, place.before, command.commentPlaceAction.paragraph)) return refused('decision-changed');
    }
    if (command.kind === 'update' && command.resource.collection === 'studyNotes'
      && lacksAnalysisFrameProof(value, command.changes)) {
      // Older persisted commands lack the original passage. Keep their raw intent for
      // an explicit decision; never infer an ancestor from delivery time or word count.
      return refused('decision-required');
    }
    const referenceChange = ordinaryStudyNoteReferenceChange(command, current.value);
    const conflicts = applyExistingFields(command, value, current.value, verifyGroupCopy, referenceChange);
    if (referenceChange) {
      const merged = reconcileStudyNoteReferenceChange(referenceChange, current.value, current.metadata?.studyNoteReferenceAliases ?? [], orderStudyNoteReference);
      putField(value, studyNoteReferencesPath, merged.value);
      conflicts.push(...merged.conflicts);
      addedReferenceAliases = merged.aliases;
    }
    const topics = command.kind === 'update' && command.resource.collection === 'councils'
      ? command.changes.find(change => change.path[0] === 'topics') : undefined;
    if (topics) {
      const reason = councilTopicConflictCode(conflicts)
        ?? councilTopicTransitionRefusal(topics.before.value, topics.after.value, current.value.topics, value.topics);
      if (reason) return refused(reason);
    }
    if (conflicts.length) return { kind: 'conflict', operationId: command.operationId, snapshot: current, conflicts };
  }
  const changedFields = commandFields(command, value, current.value);
  const exactTagCleanup = guardedTagCleanupName !== undefined && command.kind === 'update' && command.resource.collection === 'sermons'
    && changedFields.length === 1 && changedFields[0] === 'thoughts'
    && isExactSermonTagCleanup(current.value, value, guardedTagCleanupName);
  if (!exactTagCleanup && !validCandidate(command, value, current.value, changedFields)) return refused('invalid-document');
  const promoted = acceptedPromotedPlanText(command, current.value, value, changedFields);
  const snapshot = advanceResourceSnapshot(current, command.kind === 'delete' ? null : promoted?.value ?? value,
    command.operationId, promoted?.fields ?? changedFields);
  if (addedReferenceAliases.length) {
    snapshot.metadata!.studyNoteReferenceAliases = [...(snapshot.metadata!.studyNoteReferenceAliases ?? []), ...addedReferenceAliases];
  }
  return { kind: 'acknowledged', operationId: command.operationId, snapshot };
}

function acceptedPromotedPlanText(command: Exclude<DataCommand, { kind: 'relation' }>, previous: DocumentData | null,
  candidate: DocumentData, changedFields: string[]) {
  if (!previous || command.kind !== 'update' || command.resource.collection !== 'sermons' || !changedFields.includes('outline')) return;
  const value = withPromotedPlanText(previous, candidate);
  if (!value) return;
  const fields = changedFields.includes('planText') ? changedFields : [...changedFields, 'planText'];
  // The outline may contain a historical ID that cannot be stored as a Firestore map key.
  if (validCandidate(command, value, previous, fields)) return { value, fields };
}

function ordinaryStudyNoteReferenceChange(command: Extract<DataCommand, { kind: 'update' | 'delete' }>, previous: DocumentData): FieldChange | undefined {
  if (command.kind !== 'update' || command.resource.collection !== 'studyNotes' || !isOrdinaryReferenceDocument(previous)) return undefined;
  const changedType = command.changes.find(change => equalValues(change.path, ['type']));
  if (changedType?.after.exists && changedType.after.value !== 'note' && changedType.after.value !== 'question') return undefined;
  return command.changes.find(change => equalValues(change.path, studyNoteReferencesPath));
}

function reconcileStudyNoteReferenceChange(change: FieldChange, previous: DocumentData, known: readonly StudyNoteReferenceAlias[],
  order?: StudyNoteReferenceOrder) {
  const theirs = readField(previous, studyNoteReferencesPath);
  const aligned = alignStudyNoteReferenceChange(change.before, change.after, theirs, known, order);
  if (!aligned) return { value: change.after, conflicts: [{ path: change.path, base: change.before, mine: change.after, theirs }], aliases: [] };
  const merged = mergeFields(aligned.before, aligned.after, theirs, change.path);
  if (aligned.review) {
    const conflicts = studyNoteReferenceReview(aligned.before, merged.value, theirs, aligned.review, merged.conflicts, change.after);
    if (conflicts.length) return { value: merged.value, conflicts, aliases: [] };
  }
  if (merged.conflicts.length) return { ...merged, aliases: [] };
  const coalesced = coalesceStudyNoteReferences(aligned.before, aligned.after, theirs, merged.value, known, isValidIdentifier);
  return { value: coalesced.value, conflicts: merged.conflicts, aliases: [...(aligned.additions ?? []), ...coalesced.aliases] };
}

function validCandidate(command: Exclude<DataCommand, { kind: 'relation' }>, value: DocumentData, previous: DocumentData | null,
  changedFields: string[]): boolean {
  if (command.kind === 'delete') return true;
  try {
    validateResourceDocument(command.resource.collection, value, {
      kind: command.kind,
      previous,
      changedFields: command.kind === 'update' ? changedFields : undefined,
    });
    return command.resource.collection !== 'sermons' || preservesSermonLinks(previous, value);
  } catch { return false; }
}
