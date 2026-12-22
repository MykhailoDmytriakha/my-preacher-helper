/** The wire contract is shared by browser and server; it imports no transport. */
import type { AccountPreferenceField, AccountPreferenceStamps } from './accountPreference';
import type { ActionTime, ProvisionalActionTime } from './actionClock';
import type { MarkRange } from './bibleMarkStroke';
import type { CommentKindCapture, CommentKindStamp } from './commentKindAction';
import type { CommentPlaceCapture, CommentPlaceStamp } from './commentPlaceAction';
import type { CouncilAssemblyActions, CouncilAssemblyCapture } from './councilAssemblyAction';
import type { CouncilOutcomeWire } from './councilOutcomeAction';
import type { CouncilTopicKindActions, CouncilTopicKindCapture } from './councilTopicKindAction';
import type { DatedRowActionEvidence } from './datedRowAction';
import type { DocumentFieldObservation, DocumentFieldStamp, PlanTemplateNameCapture, PrayerTitleCapture, SermonPlanModeCapture, SermonPlanModeStamp, SermonThesisField, StudyNoteTitleCapture, StudyNoteTypeCapture, ServiceOrderTitleCapture, TagColorCapture } from './documentFieldAction';
import type { DocumentTagIntent } from './documentTagCapture';
import type { ExegeticalPointStamp } from './exegeticalPointAction';
import type { ExegeticalPointEdit } from './exegeticalPointCapture';
import type { GroupMeetingFieldActions } from './groupMeetingFieldAction';
import type { HardQuestionBasisActions, HardQuestionBasisReview, HardQuestionBasisRowActions } from './hardQuestionBasisFields';
import type { HardQuestionFieldReview, HardQuestionFieldStamps } from './hardQuestionFieldAction';
import type { HardQuestionGroupProposal } from './hardQuestionGroupCreation';
import type { HardQuestionGroupTitleActions, HardQuestionGroupTitleCapture } from './hardQuestionGroupTitleAction';
import type { HardQuestionPlacement, HardQuestionPlacementOpening } from './hardQuestionPlacement';
import type { HardQuestionRankChange, HardQuestionRankScope, HardQuestionRankWitnessProof } from './hardQuestionRankOrder';
import type { HardQuestionThemeOrder, HardQuestionThemeRow } from './hardQuestionThemeOrder';
import type { HomileticList, HomileticMoveActions, HomileticPositionReviews, HomileticTitleActions } from './homileticPlan';
import type { SeriesMembershipCapture } from './membershipIntent';
import type { PrayerStatusObservation, PrayerStatusCapture, PrayerStatusStamp } from './prayerStatusAction';
import type { PrayerTextCapture, PrayerTextStamps } from './prayerTextAction';
import type { PreachDateFieldWire } from './preachDateFieldAction';
import type { PreachStatusAction } from './preachStatusAction';
import type { RowTextStamp } from './rowDetailAction';
import type { AutosaveRowFieldActions } from './rowFieldAutosave';
import type { ScratchPlacementAction, ScratchPlacementInput } from './scratchPlacementAction';
import type { SeriesFieldStamps } from './seriesFieldAction';
import type { SeriesMembershipComparison } from './seriesMembershipHistory';
import type { SermonChurchFill } from './sermonChurchFill';
import type { PlanSubpointTransfer } from './sermonPlanText';
import type { SermonTextOpenings } from './sermonTextOpenings';
import type { ServiceOrderFlagActions, ServiceOrderFlagCapture, ServiceOrderStepBodyCapture, ServiceOrderStepScriptureActions, ServiceOrderStepScriptureCapture, ServiceOrderStepTitleActions, ServiceOrderStepTitleCapture } from './serviceOrderStepAction';
import type { ShownCopy } from './session';
import type { SourceNoteLinkAction } from './sourceNoteLinkAction';
import type { SourceNoteLinkCapture } from './sourceNoteLinkCapture';
import type { TagMembershipAction, TagMembershipWire } from './tagMembershipOrder';
import type { ThoughtTagAction } from './thoughtTagAction';
import type { OutlinePointGap, OutlinePointOrder, OutlineSubpointGap } from '@/utils/outlineDnd';
import type { PreparationConfirmation, PreparationTextField } from '@/utils/preparationFieldValues';
import type { SermonNoteOpening } from '@/utils/sermonNoteText';
import type { ThoughtBoardRepairCapture } from '@/utils/thoughtPlace';

export type Json = null | boolean | number | string | Json[] | { [key: string]: Json };
export type DocumentData = Record<string, Json>;

export interface ResourceRef {
  collection: string;
  id: string;
}

/** What a background failure is about: a document, a whole collection, or — absent — nothing in particular. */
export interface FailureAddress {
  collection: string;
  id?: string;
}

export interface FieldValue {
  exists: boolean;
  value?: Json;
}

export interface FieldChange {
  /** One top-level root; nested edits carry the ancestor baseline and merge inside the engine. */
  path: string[];
  before: FieldValue;
  after: FieldValue;
}

export type ProvisionalCommandActionTime = { path: string[]; stamp: ProvisionalActionTime };

export interface CommandBase {
  protocol: 1;
  provisionalActionTimes?: ProvisionalCommandActionTime[];
  operationId: string;
  owner: string;
  resource: ResourceRef;
  /** Null is permitted only for a first create or an unversioned legacy record. */
  generation: string | null;
  dependsOn: string[];
}

export interface StudyNoteReferenceEvidence {
  shownChange?: FieldChange;
  times?: Record<string, ActionTime>;
  observedRevisions?: Record<string, number>;
  /** Own earlier requests of this queue, newest first: the saved row may be the work of one of them. */
  ancestors?: string[];
}

export interface StudyNoteContentCapture {
  generation: string;
  observedRevision: number;
  opening: string;
  time: ActionTime | null;
  requestId?: string;
  reviewed?: true;
}

export type EditorCommitAction =
  | { kind: 'bible-mark-stroke'; time: ActionTime }
  | (ExegeticalPointEdit & { time: ActionTime | null; shown?: ShownCopy })
  | { kind: 'sermon-plan-mode'; mode: SermonPlanModeCapture }
  | { kind: 'account-preference'; time: ActionTime | null; fields?: readonly AccountPreferenceField[] }
  | { kind: 'document-metadata'; time: ActionTime | null; homileticPositionReview?: HomileticList; sermonMetadataReview?: import('./documentFieldAction').SermonMetadataReviewProofs; seriesFieldReview?: import('./seriesFieldAction').SeriesFieldReview; hardQuestionFieldReview?: HardQuestionFieldReview; hardQuestionBasisReview?: HardQuestionBasisReview; hardQuestionBasisReviews?: readonly HardQuestionBasisReview[]; hardQuestionPlacementReviewed?: true; hardQuestionPlacementOpening?: HardQuestionPlacementOpening; hardQuestionThemeRow?: HardQuestionThemeRow }
  | { kind: 'hard-question-group-title'; groupTitle: HardQuestionGroupTitleCapture }
  | { kind: 'sermon-preparation-check'; field: PreparationConfirmation; time: ActionTime | null; reviewed?: true }
  | { kind: 'thought-placement'; rowId: string; time: ActionTime | null; shown?: ShownCopy }
  | { kind: 'thought-board-repair'; repair: ThoughtBoardRepairCapture; time?: ActionTime | null; shown?: ShownCopy }
  | { kind: 'service-order-placement'; move: ServiceOrderPlacementCapture }
  | { kind: 'service-order-step-placement'; move: ServiceOrderStepPlacementCapture }
  | { kind: 'outline-point-placement'; move: OutlinePointPlacementCapture; storeBeforeShowing?: true }
  | { kind: 'outline-subpoint-placement'; move: OutlineSubpointMove; storeBeforeShowing?: true }
  | { kind: 'group-flow-step-placement'; move: GroupFlowStepPlacementCapture }
  | { kind: 'council-topic-placement'; move: CouncilTopicPlacementCapture }
  | { kind: 'service-order-title'; title: ServiceOrderTitleCapture }
  | { kind: 'service-order-flag'; flag: ServiceOrderFlagCapture }
  | { kind: 'service-order-step-title'; title: ServiceOrderStepTitleCapture }
  | { kind: 'service-order-step-body'; body: ServiceOrderStepBodyCapture }
  | { kind: 'service-order-step-scripture'; scripture: ServiceOrderStepScriptureCapture }
  | { kind: 'service-order-step-scripture-review'; scriptures: readonly ServiceOrderStepScriptureCapture[] }
  | { kind: 'council-lifecycle'; time: ActionTime | null }
  | { kind: 'council-assembly'; flag: CouncilAssemblyCapture }
  | { kind: 'council-topic-kind'; topicKind: CouncilTopicKindCapture }
  | { kind: 'prayer-text'; text: PrayerTextCapture; title?: PrayerTitleCapture; status?: PrayerStatusCapture; tagMembership?: readonly DocumentTagIntent[] }
  | { kind: 'prayer-title'; title: PrayerTitleCapture; tagMembership?: readonly DocumentTagIntent[] }
  | { kind: 'study-note-title'; title: StudyNoteTitleCapture; type?: StudyNoteTypeCapture; tagMembership?: readonly DocumentTagIntent[]; referenceEvidence?: StudyNoteReferenceEvidence }
  | { kind: 'study-note-type'; type: StudyNoteTypeCapture; tagMembership?: readonly DocumentTagIntent[]; referenceEvidence?: StudyNoteReferenceEvidence }
  | { kind: 'analysis-frame'; time: ActionTime | null }
  | { kind: 'study-note-references'; referenceEvidence: StudyNoteReferenceEvidence; tagMembership?: readonly DocumentTagIntent[] }
  | { kind: 'comment-kind'; commentKind: CommentKindCapture }
  | { kind: 'comment-place'; commentPlace: CommentPlaceCapture }
  | { kind: 'document-tags'; tagMembership: readonly DocumentTagIntent[] }
  | { kind: 'sermon-source-note-links'; selection: SourceNoteLinkCapture }
  | { kind: 'sermon-note-text'; opening: SermonNoteOpening; time?: ActionTime | null }
  | { kind: 'sermon-scratch-add'; draftVersion?: string }
  | { kind: 'sermon-scratch-placement'; move: ScratchPlacementInput }
  | { kind: 'sermon-plan-text'; openings: SermonTextOpenings; transfer?: PlanSubpointTransfer; undoWords?: Record<string, string>; draftCaptureScope?: string; time?: ActionTime | null }
  | { kind: 'plan-template-name'; name: PlanTemplateNameCapture }
  | { kind: 'tag-color'; color: TagColorCapture }
  | { kind: 'prayer-status'; status: PrayerStatusCapture };

export type OutlinePointPlacement = {
  pointId: string;
  opening: OutlinePointGap;
  destination: OutlinePointGap;
  observedRevision: number;
  time: ActionTime | null;
  predecessorOperationId?: string;
};

export type OutlineSubpointMove = {
  subPointId: string;
  opening: OutlineSubpointGap;
  destination: OutlineSubpointGap;
  observedRevision: number;
  time: ActionTime | null;
  predecessorOperationId?: string;
};

export type OutlinePointPlacementCapture = {
  generation: string | null;
  before: OutlinePointOrder;
  after: OutlinePointOrder;
  placement: OutlinePointPlacement;
};

export type OutlinePointPlacementHistoryPage = {
  owner: string;
  sermonId: string;
  generation: string;
  entries: ({
    id: string; pointId: string; acceptedAt: string;
  } & ({ subpoint?: false; earlier: OutlinePointGap; kept: OutlinePointGap }
    | { subpoint: true; earlier: OutlineSubpointGap; kept: OutlineSubpointGap }))[];
  nextCursor: string | null;
};

export type ServiceOrderStepGap = { previous: string | null; next: string | null };
export type ServiceOrderStepPlacement = {
  stepId: string;
  opening: ServiceOrderStepGap;
  destination: ServiceOrderStepGap;
  observedRevision: number;
  time: ActionTime | null;
  predecessorOperationId?: string;
};
export type GroupFlowStepPlacement = ServiceOrderStepPlacement & { queueId: string };
export type AnchoredRowPlacementCapture<Row extends { id: string }> = {
  generation: string | null;
  before: Row[];
  after: Row[];
  placement: ServiceOrderStepPlacement & { queueId?: string };
};
export type GroupFlowStepPlacementCapture = AnchoredRowPlacementCapture<{ id: string; templateId: string }>;
export type CouncilTopicPlacementCapture = AnchoredRowPlacementCapture<{ id: string }>;

export type ServiceOrderPlacementAnchor = { id: string; generation: string | null };
export type ServiceOrderPlacementGap = { previous: ServiceOrderPlacementAnchor | null; next: ServiceOrderPlacementAnchor | null };
export type ServiceOrderPlacement = {
  observedRevision: number;
  time: ActionTime | null;
  predecessorOperationId?: string;
  opening: ServiceOrderPlacementGap;
  destination: ServiceOrderPlacementGap;
};

export type LabeledServiceOrderPlacement = {
  previous: (ServiceOrderPlacementAnchor & { title?: string }) | null;
  next: (ServiceOrderPlacementAnchor & { title?: string }) | null;
};
export type ServiceOrderPlacementComparison = {
  step?: { id: string; title?: string };
  mine: LabeledServiceOrderPlacement;
  saved: LabeledServiceOrderPlacement | null;
  available: boolean;
};
export type ServiceOrderPlacementHistoryPage = {
  owner: string;
  orderId: string;
  generation: string;
  entries: {
    id: string;
    earlier: LabeledServiceOrderPlacement;
    kept: LabeledServiceOrderPlacement;
    acceptedAt: string;
    stepId?: string;
    stepTitle?: string;
  }[];
  nextCursor: string | null;
};

export type SeriesItemPlacementHistoryPage = {
  owner: string;
  seriesId: string;
  generation: string;
  entries: { id: string; acceptedAt: string; changes: Omit<ServiceOrderPlacementHistoryPage['entries'][number], 'id' | 'acceptedAt'>[] }[];
  nextCursor: string | null;
};

export type GroupFlowStepPlacementHistoryPage = Omit<ServiceOrderPlacementHistoryPage, 'orderId'> & { groupId: string };
export type CouncilTopicPlacementHistoryPage = Omit<ServiceOrderPlacementHistoryPage, 'orderId'> & { councilId: string };

export type ServiceOrderPlacementCapture = {
  generation: string | null;
  before: FieldValue;
  rank: number;
  afterRequests?: string[];
  placement: ServiceOrderPlacement;
};

export type ServiceOrderStepPlacementCapture = {
  generation: string | null;
  shownIds: string[];
  placement: ServiceOrderStepPlacement;
};

export type BibleMarkPredecessor = MarkRange & { operationId: string };
export type BibleMarkStrokeStamp = {
  observedRevision: number; time?: ActionTime; predecessorOperationId?: string; predecessors?: BibleMarkPredecessor[];
};

export type OccasionPlaceDeletionTarget = { id: string; opening: string; generation?: string };

export type DataCommand = CommandBase & (
  | { kind: 'create'; value: DocumentData; bibleMarkStroke?: BibleMarkStrokeStamp; councilTopicQueue?: string }
  | { kind: 'relation'; relation: 'service-order-seed'; value: DocumentData }
  | { kind: 'update'; changes: FieldChange[];
      preachDateAction?: DatedRowActionEvidence;
      meetingDateAction?: DatedRowActionEvidence;
      groupMeetingFieldActions?: GroupMeetingFieldActions;
      preachDateFieldActions?: PreachDateFieldWire;
      preachStatusActions?: PreachStatusAction[];
      bibleMarkStroke?: BibleMarkStrokeStamp;
      serviceOrderTitleAction?: DocumentFieldObservation;
      serviceOrderFlagActions?: ServiceOrderFlagActions;
      serviceOrderStepTitleActions?: ServiceOrderStepTitleActions;
      serviceOrderStepBodyActions?: RowTextStamp[];
      serviceOrderStepScriptureActions?: ServiceOrderStepScriptureActions;
      councilAssemblyActions?: CouncilAssemblyActions;
      councilTopicKindActions?: CouncilTopicKindActions;
      councilTopicQueue?: string;
      councilOutcomeActions?: CouncilOutcomeWire[];
      prayerTextActions?: PrayerTextStamps;
      prayerTitleAction?: DocumentFieldObservation;
      studyNoteTitleAction?: DocumentFieldStamp;
      studyNoteContentAction?: DocumentFieldStamp & { reviewed?: true };
      analysisFrameObservedRevision?: number;
      analysisFrameActionTime?: ActionTime | null;
      studyNoteTypeAction?: DocumentFieldStamp;
      studyNoteReferenceTimes?: Record<string, ActionTime>;
      studyNoteReferenceObservedRevisions?: Record<string, number>;
      studyNoteReferencePredecessors?: string[];
      commentKindAction?: CommentKindStamp;
      commentPlaceAction?: CommentPlaceStamp;
      planTemplateNameAction?: DocumentFieldStamp;
      occasionPassagesAction?: DocumentFieldStamp;
      occasionTopicNameAction?: DocumentFieldStamp;
      tagColorAction?: DocumentFieldStamp;
      prayerStatusAction?: PrayerStatusObservation;
      prayerAnsweredAtAction?: PrayerStatusStamp;
      sermonTitleAction?: DocumentFieldObservation;
      sermonVerseAction?: import('./documentFieldAction').ReviewedSermonFieldStamp;
      sermonChurchAction?: import('./documentFieldAction').ReviewedSermonFieldStamp;
      sermonGoalTypeAction?: import('./documentFieldAction').ReviewedSermonFieldStamp;
      sermonThesisFieldActions?: Partial<Record<SermonThesisField, import('./documentFieldAction').ReviewedSermonFieldStamp>>;
      sermonPreparationTextActions?: Partial<Record<PreparationTextField, DocumentFieldStamp>>;
      sermonRepeatedWordsAction?: DocumentFieldStamp;
      sermonPlanModeAction?: SermonPlanModeStamp;
      accountPreferenceActions?: AccountPreferenceStamps;
      serviceOrderPlacement?: ServiceOrderPlacement;
      serviceOrderStepPlacement?: ServiceOrderStepPlacement;
      groupFlowStepPlacement?: GroupFlowStepPlacement;
      /** Shown content for newly copied steps, usable only with matching group retirement proof. */
      groupFlowCopySources?: DocumentData[];
      /** Exact templates to retire only if no merged steps still use them. */
      groupFlowRetirements?: DocumentData[];
      councilTopicPlacement?: ServiceOrderStepPlacement;
      outlinePointPlacement?: OutlinePointPlacement;
      outlineSubpointMoves?: OutlineSubpointMove[];
      thoughtBoardRepair?: ThoughtBoardRepairCapture;
      sermonPreparationCheckActions?: Partial<Record<PreparationConfirmation, import('./documentFieldAction').ReviewedSermonFieldStamp>>;
      sermonChurchFill?: SermonChurchFill;
      exegeticalPlanActions?: ExegeticalPointStamp[];
      homileticTitleActions?: HomileticTitleActions;
      homileticMoveActions?: HomileticMoveActions;
      homileticPositionReviews?: HomileticPositionReviews;
      thoughtTagActions?: TagMembershipWire<ThoughtTagAction>[];
      tagMembershipActions?: TagMembershipWire<TagMembershipAction>[];
      sourceNoteLinkAction?: SourceNoteLinkAction;
      seriesFieldActions?: SeriesFieldStamps;
      hardQuestionFieldActions?: HardQuestionFieldStamps;
      hardQuestionGroupTitleActions?: HardQuestionGroupTitleActions;
      hardQuestionBasisFieldActions?: HardQuestionBasisActions;
      hardQuestionBasisRowActions?: HardQuestionBasisRowActions;
      hardQuestionPlacement?: HardQuestionPlacement;
      hardQuestionThemeMoves?: HardQuestionThemeOrder['hardQuestionThemeMoves'];
      hardQuestionThemeOrderSeen?: HardQuestionThemeOrder['hardQuestionThemeOrderSeen'];
      groupTitleAction?: DocumentFieldObservation;
      groupStatusAction?: DocumentFieldObservation;
      groupDescriptionAction?: DocumentFieldStamp;
      councilTopicSummaryActions?: RowTextStamp[];
      councilTopicTextActions?: RowTextStamp[];
      groupBlockContentActions?: RowTextStamp[];
      groupStepNotesActions?: RowTextStamp[];
      thoughtTextActions?: RowTextStamp[];
      /** When each changed cell of the plan was written; its words are in the change of `planText`. */
      planCellActions?: RowTextStamp[];
      councilTitleAction?: DocumentFieldObservation;
      councilDateAction?: DocumentFieldStamp;
      councilLifecycleAction?: DocumentFieldStamp;
      /** Revision of the shown sermon and explicit openings for cells edited over a refresh. */
      sermonTextObservedRevision?: number;
      sermonTextOpenings?: SermonTextOpenings;
      /** Exact plan cells observed before an explicit outline removal. */
      observedPlanTextRemoval?: Record<string, string>;
      observedPlanTextRestore?: { words: Record<string, string>; revision: number };
      /** «Undo» of a plan removal: a thought is put back under its point only while it still stands where the removal left it (`outlinePlacementRepair`). */
      outlineRestore?: true;
      scratchPlacement?: ScratchPlacementAction;
      /** Transfer and removal are one decision over this exact child and its original parent. */
      planSubpointTransfer?: PlanSubpointTransfer;
      /** Exact orphaned text explicitly cleared while its point was absent. */
      observedPlanTextDiscard?: Record<string, string> } & Omit<AutosaveRowFieldActions, 'councilOutcomeActions' | 'councilTopicSummaryActions' | 'councilTopicTextActions' | 'groupBlockContentActions' | 'groupStepNotesActions' | 'thoughtTextActions'>
  | { kind: 'delete'; baseline: DocumentData }
  /** One confirmed topic deletion, including exactly the saved place IDs named by its confirmation. */
  | { kind: 'relation'; relation: 'occasion-topic-delete'; baseline: DocumentData; places: OccasionPlaceDeletionTarget[] }
  | { kind: 'relation'; relation: 'material-notes'; beforeNoteIds: string[]; afterNoteIds: string[];
      targets: Array<{ id: string; generation: string | null }> }
  | { kind: 'relation'; relation: 'series-membership'; edits: Array<{
      resource: ResourceRef; generation: string | null; beforeItems: DocumentData[]; afterItems: DocumentData[];
      membership?: SeriesMembershipCapture & { predecessorOperationId?: string };
    }> }
  /** Creating a member in a series is one effect, including when the response is lost. */
  | { kind: 'relation'; relation: 'series-member-create'; value: DocumentData; edit: {
      resource: ResourceRef; generation: string | null; beforeItems: DocumentData[]; afterItems: DocumentData[];
      membership?: SeriesMembershipCapture & { predecessorOperationId?: string };
    } }
  | { kind: 'relation'; relation: 'hard-question-group-create'; value: DocumentData; group: HardQuestionGroupProposal; existing?: true;
      theme: { resource: ResourceRef; generation: string | null } }
  | { kind: 'relation'; relation: 'hard-question-reorder'; edits: Array<HardQuestionRankChange & { generation: string | null }>;
      witnesses: HardQuestionRankWitnessProof[]; scope: HardQuestionRankScope | null }
  /** Server-owned share-link capability creation, tied to the note version the person saw. */
  | { kind: 'relation'; relation: 'share-link-create'; note: { id: string; generation: string | null; shareRevocation?: string | null };
      authorLanguage: 'en' | 'ru' | 'uk' }
  /** Revoke exactly the capability addressed by the unversioned resource ID. */
  | { kind: 'relation'; relation: 'share-link-revoke' }
  /** Carrying a section between two councils: the source is marked carried only because it landed. */
  | { kind: 'relation'; relation: 'council-carry'; edits: Array<{
      resource: ResourceRef; generation: string | null; beforeTopics: DocumentData[]; afterTopics: DocumentData[];
      /** Only the absent destination can be created by this same action. */
      create?: DocumentData;
    }> }
  /** A source analysis changes extent with its removed authored words landed in adjacent analyses. */
  | { kind: 'relation'; relation: 'analysis-reshape'; edits: Array<{
      resource: ResourceRef; generation: string | null; changes: FieldChange[]; create?: DocumentData;
      analysisFrameObservedRevision?: number;
    }> }
);

export interface StudyNoteReferenceAlias { from: string; to: string }

export interface EngineMetadata {
  protocol: 1;
  generation: string;
  revision: number;
  deleted: boolean;
  /** Identifies our own server-confirmed change before its HTTP acknowledgement arrives. */
  operationId?: string;
  /** Latest committed revocation for this note, independent of its authored content. */
  shareRevocation?: string;
  /** Stable identities absorbed by another reference in this note generation. */
  studyNoteReferenceAliases?: StudyNoteReferenceAlias[];
}

export interface ResourceSnapshot {
  resource: ResourceRef;
  /** Deleted and absent documents never masquerade as live data. */
  value: DocumentData | null;
  metadata: EngineMetadata | null;
}

export interface ConflictDetail {
  path: string[];
  code?: string;
  /** Exact subpoints whose competing positions need a decision. */
  outlineSubpointIds?: string[];
  /** Placement decisions already proved while another part of this save needs review. */
  orderedOutlineSubpoints?: { id: string; side: 'local' | 'remote' }[];
  /** Exact list submitted by the editor before the server remapped reference identities. */
  studyNoteReferenceOpening?: FieldValue;
  /** Both versions retain the independently authored list items. */
  hardQuestionListVersions?: { local: FieldValue; remote: FieldValue; undecided: string[] };
  base: FieldValue;
  mine: FieldValue;
  theirs: FieldValue;
}

export type CommandResult =
  | { kind: 'acknowledged'; operationId: string; snapshot: ResourceSnapshot;
      /** Original committed effect; replay may return a newer current snapshot. */
      committed?: EngineMetadata;
      affected?: Array<{ resource: ResourceRef; metadata: EngineMetadata }>;
      /** Current proven copies of secondary effects; never retained in compact ACK history. */
      relatedSnapshots?: ResourceSnapshot[] }
  | { kind: 'conflict'; operationId: string; snapshot: ResourceSnapshot; conflicts: ConflictDetail[]; serviceOrderPlacementComparison?: ServiceOrderPlacementComparison }
  | { kind: 'deleted'; operationId: string; snapshot: ResourceSnapshot }
  | { kind: 'refused'; operationId: string; code: string; seriesMembershipComparisons?: SeriesMembershipComparison[] }
  | { kind: 'blocked'; operationId: string; dependencies: string[] };

export interface CommandReceipt {
  owner: string;
  operationId: string;
  commandHash: string;
  result: CommandResult;
}

export type DeliveryState = 'queued' | 'sending' | 'unknown' | 'acknowledged' | 'conflict' | 'refused' | 'blocked';
export interface JournalEntry {
  command: DataCommand;
  state: DeliveryState;
  createdAt: number;
  attempts: number;
  result?: CommandResult;
}

export interface JournalStore {
  /** Publish the committed view from the same transaction that checked and changed the entry. */
  enqueue?(entry: JournalEntry): Promise<{ entries: JournalEntry[]; inserted: boolean }>;
  retire?(owner: string, operationId: string, check: (entry: JournalEntry) => void): Promise<void>;
  put(entry: JournalEntry): Promise<void>;
  remove(owner: string, operationId: string): Promise<void>;
  list(owner: string): Promise<JournalEntry[]>;
}

export interface EngineReadOptions {
  /** Require a new URL so an older worker cannot answer from its API cache. */
  fresh?: boolean;
}

export interface SeriesRemovalProof {
  stored: ResourceSnapshot;
  destination?: ResourceSnapshot;
  member: ResourceRef;
  catalogVersion: number;
}

export type SeriesCatalogProof = Omit<SeriesRemovalProof, 'member' | 'stored'> & {
  sources: readonly ResourceSnapshot[];
  members: readonly ResourceRef[];
};

export interface EngineTransport {
  send(command: DataCommand): Promise<CommandResult>;
  read(owner: string, resource: ResourceRef, options?: EngineReadOptions): Promise<ResourceSnapshot>;
  readSeriesRemovalProof?(owner: string, source: ResourceRef, member: ResourceRef, destination?: ResourceRef): Promise<SeriesRemovalProof | null>;
  readSeriesCatalogProof?(owner: string, sources: readonly ResourceRef[], members: readonly ResourceRef[], destination: ResourceRef): Promise<SeriesCatalogProof | null>;
}

export interface CollectionPage {
  snapshots: ResourceSnapshot[];
  nextCursor: string | null;
  version: number;
  /** Legacy writers may still change this collection without a feed event (activation.ts). */
  legacyOpen?: boolean;
}

export interface CollectionChanges {
  snapshots: ResourceSnapshot[];
  cursor: number;
  version: number;
  hasMore: boolean;
  resetRequired?: boolean;
  /** Legacy writers may still change this collection without a feed event (activation.ts). */
  legacyOpen?: boolean;
}

export interface CollectionTransport {
  list(owner: string, collection: string, options?: { limit?: number; cursor?: string }): Promise<CollectionPage>;
  changes(owner: string, collection: string, after: number, options?: { limit?: number }): Promise<CollectionChanges>;
}
