"use client";

import { ArrowRightIcon } from '@heroicons/react/24/outline';
import Link from "next/link";
import { useSearchParams, useRouter } from "next/navigation";
import React, { useState, useEffect, Suspense, useRef, useCallback, useMemo } from "react";
import { toast } from 'sonner';

import { ScriptureText } from '@/components/bible/ScriptureLinks';
import { ScriptureLinksInWindow } from '@/components/bible/VerseWindow';
import Column from "@/components/Column";
import { TechnicalDetailsButton } from '@/components/diagnostics/TechnicalDetailsButton';
import { OutlineTitleDraftNotices, outlineTitleDraftResource, OutlineTitleDraftScope } from "@/components/plan-editor/OutlineTitleDrafts";
import { OutlineWriteRecovery } from '@/components/sermon/OutlineWriteRecovery';
import MoveSketchDialog from '@/components/sermon/scratch/MoveSketchDialog';
import { PlacedSketchesProvider } from '@/components/sermon/scratch/PlacedSketches';
import { sermonConflictComparison } from '@/components/sermon/sermonConflictComparison';
import { structureChoicePending } from '@/components/sermon/structureChoicePending';
import { useStructureWriter } from "@/components/sermon/structureWriter";
import { UNDO_OFFER_MS, useOutlineMoves } from '@/components/sermon/useOutlineMoves';
import { useStructureMoveNotices } from '@/components/sermon/useStructureMoveNotices';
import { StructurePageSkeleton } from "@/components/skeletons/StructurePageSkeleton";
import { EngineThoughtModal } from '@/components/thought/EngineThoughtModal';
import { useThoughtTagComparison } from '@/components/thought/useThoughtTagComparison';
import { DataSyncStatus } from '@/data-engine/DataSyncStatus';
import { DataDocumentProvider, answersShownWords, PHASES_TAKING_CHANGES, equalValues, hasPrivateSermonPointMove, isWorkspaceRecoveryCopy, readSermonOutlineReview, readThoughtLockComparison, sermonSketchRecovery, sermonThoughtLockDraft, sermonThoughtRemovalDraft, useDataEngine, useOpenDocumentAnswerScopes, useRecoveryDiscovery } from '@/data-engine/react.client';
import { useAiUsage } from "@/hooks/useAiUsage";
import { useConfirm } from '@/hooks/useConfirm';
import { useRouteId } from "@/hooks/useRouteId";
import { useSermonStructureData, type StructureEngineSource } from "@/hooks/useSermonStructureData";
import { Item, Sermon, SermonPoint, Thought, SermonOutline } from "@/models/models";
import { MoverBoard, type MoverCarried, type MoverPlace } from '@/mover/react';
import "@locales/i18n";
import { newClientId } from "@/utils/clientId";
import { sermonLanguage } from '@/utils/documentLanguage';
import { getExportContent } from "@/utils/exportContent";
import { markdownPreviewText, thoughtShortWords } from '@/utils/markdownPlainText';
import { findPointSection, outlinePointText } from '@/utils/outlineDnd';
import { canMoveOutlinePoint, canMoveOutlineSketch, lockedOutlinePointIds } from '@/utils/outlineLocks';
import { captureOutlinePointRemoval, type RemovedOutlinePoint } from '@/utils/outlinePointRemoval';
import { PAGE_SIDE } from '@/utils/phoneWidth';
import { writtenSections } from '@/utils/planText';
import { readPlanText } from '@/utils/planTextStorage';
import { awaitWriteOperation, type WriteOperation } from "@/utils/recoverableWrite";
import { captureOutlineSketchLanding, resolveOutlineSketchLanding, scratchMoveKey, type ScratchMoveReceipt } from '@/utils/scratchMoveUndo';
import { outlineOrEmpty, outlineWithoutPoint, placeScratchNotesWithReminders, resolveOutlineSketchMove, type OutlineSketchGap } from '@/utils/scratchPlacement';
import { replaceSermonOutline } from '@/utils/sermonThoughtEdits';
import { normalizeVisualSectionKey } from '@/utils/sermonVisualOrder';
import { normalizeStructureTag } from "@/utils/tagUtils";
import { NEUTRAL_CAPTION } from '@/utils/themeColors';
import { getSectionLabel } from "@lib/sections";
import { useTranslation } from '@locales/useTranslation';
import { getSermonPlanData, planEditorRoute } from "@utils/sermonPlanAccess";
import { insertThoughtIdInStructure, resolveSectionFromOutline } from "@utils/thoughtOrdering";

import { useScratchDataDocument } from '../hooks/useScratchDataDocument';

import { AmbiguousSection } from "./components/AmbiguousSection";
import { PlanCommands } from "./components/PlanCommands";
import { SectionVisibilityPills } from "./components/SectionVisibilityPills";
import { StructureEditorPause } from "./components/StructureEditorPause";
import { StructureReadOnlyBoard } from "./components/StructureReadOnlyBoard";
import { useAiSortingDiff } from "./hooks/useAiSortingDiff";
import { useFocusMode } from "./hooks/useFocusMode";
import { useOutlineRecording } from './hooks/useOutlineRecording';
import { useOutlineStats } from "./hooks/useOutlineStats";
import { useSermonActions } from "./hooks/useSermonActions";
import { useThoughtMover } from "./hooks/useThoughtMover";
import { OUTLINE_KINDS, isOutlineKind } from "./outlineMover";
import { SKETCH_KIND, carriedSketchId, sketchGapFromMover } from "./sketchMover";
import { ThoughtLockHistory, ThoughtPlacementHistory, useThoughtPlacementComparison } from "./ThoughtLockHistory";
import { useEngineStructureWriter, type ShownThoughtIdentity } from "./useEngineStructureWriter";
import { boardLayoutClass, layoutToggleClass, layoutToggleDividerClass, showLayoutToggle, structureBoardEdgeClass, structurePageMarginClass } from "./utils/sectionLayout";
import { findOutlinePoint } from "./utils/structure";


const KINDS_REQUIRING_GAP = [...OUTLINE_KINDS, SKETCH_KIND];

// Translation key constants
const TRANSLATION_KEYS = {
  POINT_LOCKED: 'structure.pointLocked',
  ERRORS: {
    SAVING_ERROR: 'errors.savingError',
    SAVE_OUTLINE_ERROR: 'errors.saveOutlineError',
  },
} as const;

interface UseSermonStructureDataReturn {
  sermon: Sermon | null;
  setSermon: React.Dispatch<React.SetStateAction<Sermon | null>>;
  containers: Record<string, Item[]>;
  setContainers: React.Dispatch<React.SetStateAction<Record<string, Item[]>>>;
  outlinePoints: { introduction: SermonPoint[]; main: SermonPoint[]; conclusion: SermonPoint[] };
  requiredTagColors: { introduction?: string; main?: string; conclusion?: string };
  allowedTags: { name: string; color: string }[];
  loading: boolean;
  error: string | null;
  retry: () => void;
  setLoading: React.Dispatch<React.SetStateAction<boolean>>;
  isAmbiguousVisible: boolean;
  setIsAmbiguousVisible: React.Dispatch<React.SetStateAction<boolean>>;
  /** Catches the board up with the document once a held card is let go. */
  syncFromEngine: () => void;
  projectBoard: (sermon: Sermon) => Record<string, Item[]>;
  /** Shows a move made by hand at once; `showDocument` returns the board to the document when its write is refused. */
  showSermon: (sermon: Sermon) => void;
  showDocument: () => void;
}

export default function StructurePage() {
  return (
    <Suspense fallback={<div>Loading...</div>}>
      <StructurePageContent />
    </Suspense>
  );
}

function StructurePageContent() {
  const searchParams = useSearchParams();
  const sermonIdFromPath = useRouteId();
  const sermonIdFromQuery = searchParams?.get("sermonId");
  const sermonId = sermonIdFromPath || sermonIdFromQuery || null;
  return sermonId
    ? <DataDocumentProvider resource={{ collection: 'sermons', id: sermonId }} options={{ readOnlyCopy: true }}><EngineStructureBoard sermonId={sermonId} /></DataDocumentProvider>
    : null;
}

/**
 * The same board on the engine: the document is the only store, every write goes through the
 * engine writer, and the board follows the document except while a card is in the person's hand.
 */
function EngineStructureBoard({ sermonId }: { sermonId: string }) {
  const { owner } = useDataEngine();
  const { t, language } = useTranslation();
  const outline = useEngineStructureWriter(sermonId, owner);
  const { document } = outline;
  const holdingRef = useRef(false);
  const generation = document.confirmed?.metadata?.generation;
  const sermon = useMemo(() => document.data
    ? ({ ...document.data, id: sermonId, thoughts: document.data.thoughts ?? [] } as unknown as Sermon)
    : null, [document.data, sermonId]);
  const checkpoint = document.state?.checkpoint;
  const answers = useOpenDocumentAnswerScopes();
  const [operationId] = Object.keys(checkpoint?.pending ?? {});
  const owned = answers.filter(answer => answer.owner === owner && answer.resource.collection === 'sermons'
    && answer.resource.id === sermonId && answer.operationIds.includes(operationId));
  const conflict = checkpoint && owned.length && owned.every(answer => answersShownWords(answer, checkpoint))
    ? readThoughtLockComparison(checkpoint) : undefined;
  const lockText = (locked: boolean) => t(locked ? 'structure.locked' : 'structure.unlocked');
  const canRecover = Boolean(owner && document.state?.durable && !document.readOnly && document.status?.phase === 'saved');
  const recovery = useRecoveryDiscovery({
    identity: document.recoveryIdentity,
    enabled: canRecover,
    version: JSON.stringify([generation, document.confirmed?.metadata?.revision, document.status?.phase]),
    // Include only retained choices and independent sketches left on the previous structure screen.
    list: async () => (await document.listRecoverable())
      // Point moves already have a named entry and a preview in OutlineEditReview.
      .filter(({ record }) => !hasPrivateSermonPointMove(record.checkpoint) && (isWorkspaceRecoveryCopy(record, []) || sermonSketchRecovery(record)))
      .map(source => {
      const lock = sermonThoughtLockDraft(source.record.checkpoint);
      if (lock) return { id: source.id, title: t('structure.thoughtLockState'), preview: lock.text + ' · ' + lockText(lock.checked),
        discard: () => document.discardRecovery(source) };
      const sketch = sermonSketchRecovery(source.record);
      if (sketch) return { id: source.id, title: t(sketch.titleKey), preview: sketch.text,
        discard: () => document.discardRecovery(source) };
      const removal = sermonThoughtRemovalDraft(source.record.checkpoint);
      if (removal !== undefined) return { id: source.id, title: t('dataSync.thoughtRemovalTitle'), preview: removal,
        discard: () => document.discardRecovery(source) };
      const { draft, confirmed } = source.record.checkpoint;
      const value = draft as unknown as Sermon | null;
      const base = (source.record.retainedManualChoice?.base ?? confirmed.value) as unknown as Sermon | null;
      const original = new Map(base?.thoughts?.map(thought => [thought.id, thought]));
      const locks = value?.thoughts?.flatMap(thought => {
        const before = original.get(thought.id);
        return before && before.date === thought.date && Boolean(before.isLocked) !== Boolean(thought.isLocked)
          ? [markdownPreviewText(thought.text) + ' · ' + lockText(Boolean(thought.isLocked))] : [];
      });
      const preview = locks?.length ? [t('structure.thoughtLockState'), ...locks].join('\n') : undefined;
      return { id: source.id, title: value?.title ?? base?.title ?? sermonId, preview,
        discard: () => document.discardRecovery(source) };
    }),
    recover: document.recover,
  });
  const placementComparison = useThoughtPlacementComparison(checkpoint, owner, sermon);
  const tagComparison = useThoughtTagComparison(checkpoint, owner, sermonId);
  const comparison = conflict ? {
    identity: conflict.identity, title: t('structure.thoughtLockState'), valueKind: 'field' as const, scopedChoice: true as const,
    mine: conflict.locks.map(lock => lock.text + ' · ' + lockText(lock.mine)).join('\n'),
    stored: conflict.locks.map(lock => lock.text + ' · ' + lockText(lock.stored)).join('\n'),
  } : placementComparison ?? tagComparison ?? (checkpoint && sermonConflictComparison(checkpoint, t, language, (side, titles) =>
    side === 'local' ? document.keepLocal(checkpoint, titles) : document.acceptRemote(checkpoint, titles)));
  const canChangeThoughtHistory = document.state?.durable && PHASES_TAKING_CHANGES.has(document.status?.phase ?? '');
  // A document comparison holds every later edit. Keep the choice and navigation
  // reachable without offering edits that would reopen as a detached draft.
  const awaitingChoice = structureChoicePending(document);
  const readOnlyBoard = document.readOnly || awaitingChoice;
  const choiceNotice = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    // On a phone a drop can leave both choices several screens above the visible rows.
    const notice = choiceNotice.current;
    if (awaitingChoice && notice && !notice.ownerDocument.querySelector('[data-active-recorder]')) {
      notice.scrollIntoView?.({ block: 'center' });
    }
  }, [awaitingChoice]);
  const engine = useMemo<StructureEngineSource>(() => ({
    sermon, loading: document.loading, error: document.error, durable: document.state?.durable, isHolding: () => holdingRef.current,
    retry: () => { void document.retry().catch(() => undefined); },
  }), [sermon, document]);
  // A copy for reading keeps this page and its toolbar; only the board is drawn without controls.
  // It is its own tree, standing exactly where the separate reader stood, so every switch mounts
  // the other one fresh, as the swap did.
  return <OutlineWriteRecovery key={`${owner}:${sermonId}`} owner={owner} sermonId={sermonId} {...outline}>
    <OutlineTitleDraftScope owner={owner} resource={outlineTitleDraftResource('sermons', sermonId)}>
      <div className={`${PAGE_SIDE[4]} mb-4 empty:hidden`}><OutlineTitleDraftNotices /></div>
      {awaitingChoice && (
        <p ref={choiceNotice} role="status" className="mx-4 mb-2 text-sm font-medium">{t('structure.answerBeforeEditing')}</p>
      )}
      <StructureBoard key={document.readOnly ? 'copy' : 'editor'} sermonId={sermonId} engine={engine} holdingRef={holdingRef}
        readOnly={document.readOnly} awaitingChoice={awaitingChoice}
        outlineRefused={document.status?.phase === 'refused' && document.status.refusalCode === 'outline-point-locked'}
        setThoughtLocks={outline.writer.setThoughtLocks}
        thoughtHistory={owner && generation && sermon && !readOnlyBoard && <>
          <ThoughtLockHistory key={'lock:' + generation} owner={owner} sermonId={sermonId} generation={generation} thoughts={sermon.thoughts}
            disabled={!canChangeThoughtHistory} onRestore={outline.writer.setThoughtLocks} />
          <ThoughtPlacementHistory key={'placement:' + generation} owner={owner} sermonId={sermonId} generation={generation} thoughts={sermon.thoughts}
            disabled={!canChangeThoughtHistory} outline={sermon.outline} onRestore={outline.writer.setThoughtPlacement} />
        </>}
        syncStatus={document.readOnly || (checkpoint && (hasPrivateSermonPointMove(checkpoint) || readSermonOutlineReview(checkpoint))) ? null : <DataSyncStatus
          subject={document.recoveryIdentity} status={document.status} error={document.error} errorWords={document.errorWords} onRetry={document.retry}
          comparison={comparison} onKeepLocal={() => document.keepLocal(comparison ? checkpoint : undefined)}
          onAcceptRemote={() => document.acceptRemote(comparison ? checkpoint : undefined)}
          recoveryChoices={canRecover ? recovery.choices : []} recoveryLoading={recovery.loading}
          recoveryError={canRecover ? recovery.error : null} onRecover={recovery.recover} onDiscardRecovery={recovery.discard} />} />
    </OutlineTitleDraftScope>
  </OutlineWriteRecovery>;
}

function StructureBoard({ sermonId, engine, holdingRef, syncStatus, thoughtHistory, setThoughtLocks, readOnly = false, awaitingChoice = false, outlineRefused = false }: {
  sermonId: string;
  engine: StructureEngineSource;
  holdingRef: React.MutableRefObject<boolean>;
  syncStatus?: React.ReactNode;
  thoughtHistory?: React.ReactNode;
  setThoughtLocks: (thoughts: readonly ShownThoughtIdentity[], isLocked: boolean) => Promise<void>;
  /** A copy for reading (device storage silent): see `StructureReadOnlyBoard`. */
  readOnly?: boolean;
  awaitingChoice?: boolean;
  outlineRefused?: boolean;
}) {
  const searchParams = useSearchParams();
  const router = useRouter();
  const { t } = useTranslation();
  const structureWriter = useStructureWriter();
  const { confirm, confirmDialog } = useConfirm();
  const { refresh: refreshAiUsage } = useAiUsage();
  const [isClient, setIsClient] = useState(false);
  const [isVerticalLayout, setIsVerticalLayout] = useState<boolean>(() => {
    if (typeof window !== 'undefined') {
      return localStorage.getItem('structureLayoutVertical') === 'true';
    }
    return false;
  });

  const handleToggleLayout = useCallback(() => {
    setIsVerticalLayout(prev => {
      const next = !prev;
      localStorage.setItem('structureLayoutVertical', String(next));
      return next;
    });
  }, []);

  // Use effect to mark when component is mounted on client
  useEffect(() => {
    setIsClient(true);
  }, []);

  // Use the hook to manage data fetching and related state
  const {
    sermon,
    setSermon,
    containers,
    setContainers,
    outlinePoints,
    requiredTagColors,
    allowedTags,
    loading,
    error,
    retry,
    isAmbiguousVisible,
    setIsAmbiguousVisible,
    syncFromEngine,
    projectBoard,
    showSermon,
    showDocument,
  }: UseSermonStructureDataReturn = useSermonStructureData(t, engine);

  // Ref to hold the latest containers state
  const containersRef = useRef(containers);
  const pendingThoughtPlacements = useRef(new Set<Promise<unknown>>()).current;
  /**
   * The plan this page last saw CONFIRMED — not the one merely on screen.
   *
   * A new point appears immediately, before the server answers. That is right; what
   * is wrong is judging the NEXT save against it. If the first save failed, the held
   * plan holds a point the server never received, and the merge would read its
   * absence there as a deletion made on another device — dropping it for good.
   */
  const outlineSaveStateRef = useRef<{
    sermonId: string;
    nextSequence: number;
    confirmedSequence: number;
    confirmedOutline: SermonOutline;
  } | null>(null);
  useEffect(() => {
    containersRef.current = containers;
  }, [containers]);

  const columnTitles = useMemo((): Record<string, string> => ({
    introduction: getSectionLabel(t, 'introduction'),
    main: getSectionLabel(t, 'main'),
    conclusion: getSectionLabel(t, 'conclusion'),
    ambiguous: getSectionLabel(t, 'ambiguous'),
  }), [t]);

  const { active: activeRecordings, recordingPoints, reportPointRecording: setPointRecording, deferUndo, cancelUndoForPoint, runNextUndo } = useOutlineRecording();
  const reportPointRecording = useCallback((pointId: string, busy: boolean) => {
    if (busy) holdingRef.current = true;
    setPointRecording(pointId, busy);
  }, [holdingRef, setPointRecording]);
  const reportPointRecordingFailure = useCallback((pointId: string) => {
    if (cancelUndoForPoint(pointId)) toast.info(t('structure.undoStoppedByFailedRecording'));
  }, [cancelUndoForPoint, t]);

  // Section visibility (subsumes focus mode: 1 visible = focus, 2 = pair, 3 = all)
  const {
    focusedColumn,
    isFocusMode,
    visibleSections,
    isSectionVisible,
    toggleSection,
    handleToggleFocusMode,
    navigateToSection,
  } = useFocusMode({ searchParams, sermonId, holdView: recordingPoints.size > 0 });
  const changeBoardView = (change: () => void) => {
    if (activeRecordings.current.size) toast.info(t('structure.changeViewAfterRecording'));
    else change();
  };

  // Every way from this page to the plan — the toolbar's link and the ⇄ of a section — opens the screen this plan is
  // kept in (`planEditorRoute`). The ⇄ used to open the paired AI screen always, where a plan written by hand looks
  // half empty (BUG-20260816-manual-plan-opens-in-ai-editor, the door it left out).
  const handleSwitchToPlan = useCallback((sectionId?: string) => {
    if (!sermonId) return;
    if (activeRecordings.current.size) toast.info(t('structure.leaveAfterRecording'));
    else router.push(planEditorRoute(encodeURIComponent(sermonId), sermon, sectionId));
  }, [activeRecordings, sermonId, router, sermon, t]);
  /** A step away unmounts the recorder and its sound is gone, so the toolbar's links wait for a live recording too. */
  const holdWhileRecording = (event: React.MouseEvent) => {
    if (!activeRecordings.current.size) return;
    event.preventDefault();
    toast.info(t('structure.leaveAfterRecording'));
  };

  // SermonOutline stats hook
  const { thoughtsPerSermonPoint } = useOutlineStats({ sermon, containers });

  // A thought carried by hand (`<MoverBoard>` below): which one is in the hand, and what its release stores.
  const thoughtMover = useThoughtMover({
    setContainers,
    containersRef,
    pendingThoughtPlacements,
    sermon,
    setSermon,
  });
  const { carriedThoughtId } = thoughtMover;
  // A point or a sub-point carried by hand: its release is written by the «Переместить…» writers below.
  const [carriedPlanNode, setCarriedPlanNode] = useState<string | null>(null);
  const [carryingSketch, setCarryingSketch] = useState(false);
  // Such a move stands on the board before the document holds it. Until the document has kept it (on this device,
  // within a moment) the board waits, so an older copy of the document cannot repaint the move away and back.
  const [handWrites, setHandWrites] = useState(0);
  const [openSketchEditors, setOpenSketchEditors] = useState(0);
  const holdBoardForSketch = useCallback(() => {
    setOpenSketchEditors(count => count + 1);
    return () => setOpenSketchEditors(count => count - 1);
  }, []);
  const holdingBoardForAction = carriedThoughtId !== null || carriedPlanNode !== null || carryingSketch || handWrites > 0
    || openSketchEditors > 0 || recordingPoints.size > 0;

  // AI sorting diff hook
  const {
    highlightedItems,
    isDiffModeActive,
    isApplyingSort,
    isSorting,
    sortingTarget,
    handleAiSort,
    handleKeepItem,
    handleRevertItem,
    handleKeepAll,
    handleRevertAll,
    handlePlacementCaptured,
  } = useAiSortingDiff({
    containers,
    containersRef,
    setContainers,
    outlinePoints,
    sermon,
    capturedSermon: engine.durable ? engine.sermon : null,
    holdCapturedReview: carriedThoughtId !== null,
    holdBoardBeforeReview: holdingBoardForAction,
    pendingThoughtPlacements,
    projectBoard,
    setSermon,
    sermonId,
  });

  // Sermon actions hook
  const {
    editingItem,
    addingThoughtToSection,
    handleEdit,
    handleCloseEdit,
    handleAddThoughtToSection,
    handleDeleteThought,
  } = useSermonActions({
    sermon,
    setSermon,
    setContainers,
    containersRef,
    pendingThoughtPlacements,
    onPlacementCaptured: handlePlacementCaptured,
  });

  const requestAiSortForOutlinePoint = useCallback(async (columnId: "introduction" | "main" | "conclusion", outlinePointId: string) => {
    await handleAiSort({ columnId, outlinePointId });
    await refreshAiUsage();
  }, [handleAiSort, refreshAiUsage]);

  // A gesture, open sketch or AI review owns the board; the engine's rebuild waits and then catches up.
  const holdingBoard = holdingBoardForAction || isDiffModeActive;
  holdingRef.current = holdingBoard;
  useEffect(() => {
    if (!holdingBoard) syncFromEngine();
  }, [holdingBoard, syncFromEngine]);
  useEffect(() => {
    if (!holdingBoard) runNextUndo(() => !engine.sermon || sermon === engine.sermon || equalValues(sermon, engine.sermon));
  }, [holdingBoard, runNextUndo, sermon, engine.sermon]);

  // Handle a newly created audio thought: append to data model and UI, and persist structure
  const handleAudioThoughtCreated = useCallback(async (thought: Thought, sectionId: 'introduction' | 'main' | 'conclusion') => {
    if (!sermon) return;

    try {
      const outlineSection = resolveSectionFromOutline(sermon, thought.outlinePointId ?? null);
      const finalSection = outlineSection && outlineSection !== 'ambiguous' ? outlineSection : sectionId;

      // Compute custom tags (exclude structural tag), preserving original order
      const customTags = (thought.tags || []).filter((tag) => normalizeStructureTag(tag) === null);

      // Build UI item - find outline point if available
      const outlinePoint = findOutlinePoint(thought.outlinePointId ?? undefined, sermon);

      const newItem: Item = {
        id: thought.id,
        content: thought.text,
        requiredTags: [],
        customTagNames: customTags.map((name) => ({
          name,
          color: allowedTags.find((t) => t.name === name)?.color || '#4c51bf',
        })),
        outlinePointId: thought.outlinePointId,
        subPointId: thought.subPointId ?? null,
        outlinePoint,
        isLocked: Boolean(thought.isLocked),
      };

      // 1) Update containers UI (append to end of the target section)
      setContainers((prev) => {
        const next = { ...prev };
        const items = prev[finalSection] || [];
        const insertAtOutlineGroupEnd = (list: Item[], item: Item): Item[] => {
          if (!item.outlinePointId) return [...list, item];
          let lastIndex = -1;
          list.forEach((existing, index) => {
            if (existing.outlinePointId === item.outlinePointId) {
              lastIndex = index;
            }
          });
          if (lastIndex === -1) return [...list, item];
          const nextList = [...list];
          nextList.splice(lastIndex + 1, 0, item);
          return nextList;
        };
        next[finalSection] = insertAtOutlineGroupEnd(items, newItem);
        return next;
      });

      // 2) Persist updated structure (append id to the section)
      const insertAtOutlineGroupEnd = (list: Item[], item: Item): Item[] => {
        if (!item.outlinePointId) return [...list, item];
        let lastIndex = -1;
        list.forEach((existing, index) => {
          if (existing.outlinePointId === item.outlinePointId) {
            lastIndex = index;
          }
        });
        if (lastIndex === -1) return [...list, item];
        const nextList = [...list];
        nextList.splice(lastIndex + 1, 0, item);
        return nextList;
      };
      const updatedContainers = {
        ...containersRef.current,
        [finalSection]: insertAtOutlineGroupEnd(containersRef.current[finalSection] || [], newItem),
      } as Record<string, Item[]>;

      containersRef.current = updatedContainers;

      const thoughtsById = new Map(
        [...(sermon.thoughts || []), thought].map((t) => [t.id, t])
      );
      const newStructure = insertThoughtIdInStructure({
        structure: {
          introduction: (updatedContainers.introduction || []).map((it) => it.id),
          main: (updatedContainers.main || []).map((it) => it.id),
          conclusion: (updatedContainers.conclusion || []).map((it) => it.id),
          ambiguous: (updatedContainers.ambiguous || []).map((it) => it.id),
        },
        section: finalSection,
        thoughtId: thought.id,
        outlinePointId: thought.outlinePointId,
        thoughtsById,
        thoughts: [...(sermon.thoughts || []), thought],
        outline: sermon.outline,
      });

      // 3) Update sermon state (thoughts + structure)
      setSermon((prev) => prev ? { ...prev, thoughts: [...prev.thoughts, thought], structure: newStructure, thoughtsBySection: newStructure } : prev);

      // Third argument: the arrangement as this screen holds it stored, so a move
      // made on another device is not reverted by this save.
      await structureWriter.updateStructure(sermon.id, newStructure, sermon.structure, { thoughtIds: [thought.id] });
      handlePlacementCaptured(thought.id, containersRef.current);
    } catch (e) {
      console.error('Error handling audio thought creation:', e);
      toast.error(t(TRANSLATION_KEYS.ERRORS.SAVING_ERROR));
    }
  }, [allowedTags, structureWriter, handlePlacementCaptured, containersRef, sermon, t, setContainers, setSermon]);

  const getExportContentForFocusedColumn = async (format: 'plain' | 'markdown', options?: { includeTags?: boolean; type?: 'thoughts' | 'plan' }) => {
    if (!focusedColumn || !sermon) {
      return '';
    }

    return getExportContent(sermon, focusedColumn, {
      format,
      includeTags: options?.includeTags,
      type: options?.type,
    });
  };

  const planData = useMemo(() => {
    return getSermonPlanData(sermon);
  }, [sermon]);
  // The export of a column offers the plan only where that column has one written.
  const sectionsWithPlan = useMemo(() => writtenSections(sermon), [sermon]);

  const handleRemoveFromStructure = async (itemId: string, containerId: string) => {
    if (!sermon || containerId !== 'ambiguous') {
      toast.error(t('errors.removingError') || "Error removing item.");
      return;
    }

    // Find thought first to use its text in confirmation
    const thoughtToDelete = sermon.thoughts.find(t => t.id === itemId);
    if (!thoughtToDelete) {
      toast.error(t('errors.deletingError') || "Failed to find thought to delete.");
      return;
    }

    const question = { key: 'sermon.deleteThoughtConfirm', values: { text: thoughtShortWords(thoughtToDelete.text) } };
    if (!(await confirm({ title: question, confirmText: { key: 'common.delete' } }))) {
      return;
    }
    const submission = handleDeleteThought(sermon.id, thoughtToDelete);
    let failureReported = false;
    const reportFailure = () => {
      if (failureReported) return;
      failureReported = true;
      toast.error(t('errors.deletingError') || "Failed to delete thought.");
    };
    // Explicit deletion has no editor; its actual capture refusal is reported here.
    void awaitWriteOperation(submission, reportFailure).catch(reportFailure);
  };

  // Function to handle outline updates from Column components
  const handleOutlineUpdate = (updatedOutline: SermonOutline) => {
    setSermon((prevSermon: Sermon | null) => {
      if (!prevSermon) return null;

      // Merge the updated outline sections with existing ones
      const mergedOutline: SermonOutline = {
        introduction: updatedOutline.introduction.length > 0 ? updatedOutline.introduction : (prevSermon.outline?.introduction || []),
        main: updatedOutline.main.length > 0 ? updatedOutline.main : (prevSermon.outline?.main || []),
        conclusion: updatedOutline.conclusion.length > 0 ? updatedOutline.conclusion : (prevSermon.outline?.conclusion || [])
      };

      return {
        ...prevSermon,
        outline: mergedOutline
      };
    });
  };

  // Counts the locks and unlocks made on this page: the way back of a sub-point's move asks whether one was made since.
  const lockEdits = useRef(0);
  const submitThoughtLocks = useCallback((select: (thought: Thought) => boolean, isLocked: boolean): void => {
    const selected = sermon?.thoughts.filter(select);
    if (!selected?.length) return;
    lockEdits.current += 1;
    void setThoughtLocks(selected, isLocked).catch(() => {
      toast.error(t("errors.failedToSaveThought", { defaultValue: "Failed to save thought." }));
    });
  }, [sermon, setThoughtLocks, t]);

  const submitThoughtLockToggle = useCallback((thoughtId: string, isLocked: boolean): void => {
    submitThoughtLocks(thought => thought.id === thoughtId, isLocked);
  }, [submitThoughtLocks]);

  const submitPointLockToggle = useCallback((outlinePointId: string, isLocked: boolean): void => {
    submitThoughtLocks(thought => thought.outlinePointId === outlinePointId, isLocked);
  }, [submitThoughtLocks]);

  const boardHeld = useRef(isDiffModeActive);
  boardHeld.current = isDiffModeActive || readOnly || awaitingChoice;
  // With one section in focus the commands stand in the rows of the side panel: nothing but the pointer carries there.
  const showMoveCommands = !readOnly && !isDiffModeActive;
  /** The write of a move made by hand settled: `kept` — the document holds it; otherwise the board returns to the document. */
  const settleHandMove = (kept: boolean) => {
    if (!kept) showDocument();
    setHandWrites(count => count - 1);
  };
  // Moving a point or a sub-point, by hand or by «Переместить…»: one place for every board of the plan.
  const { handOutline, placeCarriedNode, trackHandOrigin, openMovePoint, openMoveSubPoint, dialogs: planMoveDialogs,
    shownSermon, boardOpen, offerUndo, heldByReview, saveFailed, showSaveFailure } = useOutlineMoves({
    sermonId, sermon, live: () => engine.sermon, held: () => boardHeld.current, isSectionVisible, lockEdits: () => lockEdits.current,
    showHand: (current, after) => { showSermon(replaceSermonOutline(current, after)); setHandWrites(count => count + 1); },
    settleHand: settleHandMove,
    recording: { active: activeRecordings, deferUndo }, durable: engine.durable,
    // The draft still shows the local removal. Once refused, that draft cannot justify a success or Undo.
    suspended: awaitingChoice || outlineRefused,
  });
  const shownOutline = sermon?.outline;
  // The nodes with plan text written under them: removing a point says that its text leaves with it.
  const writtenPlanNodeIds = useMemo(() => new Set(Object.entries(readPlanText(sermon)).filter(([, text]) => text.trim()).map(([id]) => id)), [sermon]);
  const [movingSketchId, setMovingSketchId] = useState<string | null>(null);
  const beginSketchNotice = useStructureMoveNotices(UNDO_OFFER_MS, awaitingChoice);
  const sketchMoveAttempts = useRef(new Map<string, symbol>());
  const { placeScratchNotes } = useScratchDataDocument(sermonId);
  const writeSketchMove = (sketchId: string, chosen: OutlineSketchGap, mode: 'command' | 'undo' | 'hand', undoOf?: string) => {
    const byHand = mode === 'hand';
    if ((byHand ? boardHeld.current : heldByReview()) || !boardOpen.current) return;
    const current = byHand ? engine.sermon : shownSermon.current;
    // A sermon without a plan still has its three parts, and sketches lie in them.
    const outline = outlineOrEmpty(current?.outline);
    const move = resolveOutlineSketchMove(current?.scratch ?? [], outline, sketchId, chosen);
    if (!current || !move) {
      if (mode === 'undo') toast.info(t('structure.moveSketchNoWayBack'));
      return;
    }
    const { gap, opening, movedId } = move;
    if (!canMoveOutlineSketch(opening.place.pointId, gap.place.pointId, lockedOutlinePointIds(current.thoughts))) {
      // A hand that let go where the document has locked a point meanwhile hears why nothing moved, as the command does.
      if (mode === 'undo') toast.info(t('structure.moveSketchNoWayBack'), { description: t(TRANSLATION_KEYS.POINT_LOCKED) });
      else toast.info(t(TRANSLATION_KEYS.POINT_LOCKED));
      return;
    }

    if (byHand) {
      if (!isSectionVisible(gap.place.section)) return;
      const placed = placeScratchNotesWithReminders(outline, current.scratch ?? [], [sketchId], gap.place, gap.beforeId);
      const projected = placed.outline && placed.outline !== outline ? replaceSermonOutline(current, placed.outline) : current;
      // The mover reads the landing row as soon as this call returns. Keep it on the board until capture.
      showSermon({ ...projected, scratch: placed.notes });
      setHandWrites(count => count + 1);
    }

    const key = scratchMoveKey(movedId);
    beginSketchNotice(key);
    const attempt = Symbol();
    sketchMoveAttempts.current.set(key, attempt);
    const landing = mode === 'command' ? captureOutlineSketchLanding(current.scratch ?? [], outline, sketchId, gap) : undefined;
    let captured = false;
    let refusalToast: ReturnType<typeof toast.error> | undefined;
    const onPlaced = (receipt: ScratchMoveReceipt) => {
      if (captured) return;
      captured = true;
      if (!boardOpen.current) return;
      if (refusalToast !== undefined) toast.dismiss(refusalToast);
      if (sketchMoveAttempts.current.get(key) !== attempt) return;
      if (mode === 'undo') {
        void receipt.acceptedUndo?.then(accepted => {
          if (!boardOpen.current || sketchMoveAttempts.current.get(key) !== attempt) return;
          if (accepted === true) toast.success(t('structure.moveSketchUndone'));
          if (accepted === false) toast.info(t('structure.moveSketchNoWayBack'));
        });
        return;
      }
      const notice = beginSketchNotice(key, {
        pending: t('structure.movePending'),
        shown: () => {
          const live = shownSermon.current;
          return Boolean(!landing || (live && resolveOutlineSketchLanding(live.scratch ?? [], outlineOrEmpty(live.outline), landing)));
        },
        confirmation: snapshot => {
          const saved = snapshot.value as unknown as Sermon | null;
          const savedOutline = outlineOrEmpty(saved?.outline);
          if (!landing || !saved || !resolveOutlineSketchLanding(saved.scratch ?? [], savedOutline, landing)) return;
          const nodeId = gap.place.subPointId ?? gap.place.pointId;
          const place = nodeId ? outlinePointText(savedOutline, nodeId)
            : t('scratch.sort.partWithoutPoint', { part: getSectionLabel(t, gap.place.section) });
          return t('structure.moveSketchMoved', { place });
        },
        undo: landing && { label: t('structure.undo'), run: () => {
          if (!boardOpen.current || heldByReview()) return;
          const live = shownSermon.current;
          const currentAttempt = sketchMoveAttempts.current.get(key) === attempt;
          const id = currentAttempt && live && resolveOutlineSketchLanding(live.scratch ?? [], outlineOrEmpty(live.outline), landing);
          if (id) writeSketchMove(id, opening, 'undo', receipt.operationId);
          else toast.info(t('structure.moveSketchNoWayBack'));
        }, expired: () => {
          if (boardOpen.current && sketchMoveAttempts.current.get(key) !== attempt) toast.info(t('structure.moveSketchNoWayBack'));
        } },
      });
      notice?.show(receipt.persistence && { persistence: receipt.persistence });
    };
    // Command feedback follows local capture of this exact move, including a header Retry.
    const undoArguments: [string?] = undoOf ? [undoOf] : [];
    const writing = byHand ? placeScratchNotes([sketchId], gap.place, gap.beforeId)
      : placeScratchNotes([sketchId], gap.place, gap.beforeId, onPlaced, ...undoArguments);
    void writing.then(() => {
      if (boardOpen.current && byHand) settleHandMove(true);
    }, () => {
      if (!boardOpen.current || captured) return;
      if (byHand) settleHandMove(false);
      refusalToast = showSaveFailure();
    });
  };
  const moveSketch = (gap: OutlineSketchGap) => {
    setMovingSketchId(null);
    if (movingSketchId) writeSketchMove(movingSketchId, gap, 'command');
  };

  // A window chosen for a plan that is gone does not come back when a plan appears again.
  const planShown = Boolean(sermon?.outline);
  useEffect(() => { if (!planShown) setMovingSketchId(null); }, [planShown]);

  // A removed point can be put back whole — with the thoughts and sketches it held — while the page is open.
  const offerPointBack = (removed: RemovedOutlinePoint) => {
    if (!boardOpen.current || !structureWriter.restoreOutlinePoint) return;
    offerUndo(toast.message(t('structure.pointDeleted', { point: removed.point.text }), { duration: UNDO_OFFER_MS, action: { label: t('structure.undo'), onClick: () => {
      if (!boardOpen.current || heldByReview()) return;
      void structureWriter.restoreOutlinePoint!(removed).then(restored => {
        if (!boardOpen.current) return;
        if (!restored) { toast.info(t('structure.pointAlreadyBack')); return; }
        offerUndo(toast.message(t('structure.pointRestored', { point: removed.point.text }), { duration: UNDO_OFFER_MS,
          action: { label: t('structure.deletePointAgain'), onClick: () => removePointAgain(removed.point.id) } }));
      }, saveFailed);
    } } }));
  };
  // A removal the column has just asked for. «Отменить» is offered once the board has redrawn without the point:
  // a removal the writer held back (the plan changed elsewhere) never gets that far, and nothing is announced.
  // Kept beside the render, not in it: the column may tell of a removal more than once, and noting it redraws nothing.
  const removalsUnderWay = useRef<RemovedOutlinePoint[]>([]);
  useEffect(() => {
    if (outlineRefused) { removalsUnderWay.current = []; return; }
    if (!removalsUnderWay.current.length || !shownOutline) return;
    const written = removalsUnderWay.current.filter(removed => !findPointSection(shownOutline, removed.point.id));
    if (!written.length) return;
    removalsUnderWay.current = removalsUnderWay.current.filter(removed => !written.includes(removed));
    written.forEach(offerPointBack);
  // eslint-disable-next-line react-hooks/exhaustive-deps -- the offer reads only refs and the writer
  }, [shownOutline, outlineRefused]);
  const removePointAgain = (pointId: string) => {
    const current = shownSermon.current;
    if (!boardOpen.current || !current || !structureWriter.changeOutlinePlan || heldByReview()) return;
    if (!canMoveOutlinePoint(pointId, current.thoughts)) { toast.info(t(TRANSLATION_KEYS.POINT_LOCKED)); return; }
    // One edit of the sermon as it is when written: a lock that arrived in the meantime keeps the point, and what
    // the removal took is read off that same edit — so the next «Отменить» returns exactly it.
    void structureWriter.changeOutlinePlan(live => canMoveOutlinePoint(pointId, live.thoughts ?? [])
      ? outlineWithoutPoint(live.outline, pointId) : outlineOrEmpty(live.outline))
      .then(change => {
        const removed = change?.removed.find(taken => taken.point.id === pointId);
        if (removed && boardOpen.current) offerPointBack(removed);
      }, saveFailed);
  };

  const handleOutlinePointDeleted = (pointId: string, sectionId: string) => {
    if (!sermon) return;
    // The column has just written the removal; the sermon here is still the one that holds the point.
    const removed = captureOutlinePointRemoval(sermon, pointId);
    if (removed) removalsUnderWay.current = [...removalsUnderWay.current.filter(earlier => earlier.point.id !== pointId), removed];

    const thoughtsToUpdate = sermon.thoughts.filter(t => t.outlinePointId === pointId);
    if (thoughtsToUpdate.length === 0) return;

    try {
      // 1. Update local sermon state
      setSermon(prevSermon => {
        if (!prevSermon) return null;
        return {
          ...prevSermon,
          thoughts: prevSermon.thoughts.map(thought =>
            thought.outlinePointId === pointId
              ? { ...thought, outlinePointId: undefined, subPointId: null }
              : thought
          )
        };
      });

      // 2. Update local containers state so UI updates
      setContainers(prevContainers => {
        const nextContainers = { ...prevContainers };
        if (nextContainers[sectionId]) {
          nextContainers[sectionId] = nextContainers[sectionId].map(item =>
            item.outlinePointId === pointId
              ? { ...item, outlinePointId: undefined, outlinePoint: undefined, subPointId: null }
              : item
          );
        }
        containersRef.current = nextContainers;
        return nextContainers;
      });
    } catch (error) {
      console.error('Error updating thoughts after outline point deletion:', error);
      toast.error(t(TRANSLATION_KEYS.ERRORS.SAVE_OUTLINE_ERROR, { defaultValue: 'Error updating thoughts' }));
    }
  };

  const handleSubPointDeleted = (outlinePointId: string, subPointId: string, sectionId: string) => {
    if (!sermon) return;

    const thoughtsToUpdate = sermon.thoughts.filter((thought) => thought.subPointId === subPointId);
    if (thoughtsToUpdate.length === 0) return;

    try {
      setSermon((prevSermon) => {
        if (!prevSermon) return null;
        return {
          ...prevSermon,
          thoughts: prevSermon.thoughts.map((thought) => (
            thought.subPointId === subPointId
              ? { ...thought, subPointId: null }
              : thought
          )),
        };
      });

      setContainers((prevContainers) => {
        const nextContainers = { ...prevContainers };
        if (nextContainers[sectionId]) {
          nextContainers[sectionId] = nextContainers[sectionId].map((item) => (
            item.subPointId === subPointId && item.outlinePointId === outlinePointId
              ? { ...item, subPointId: null }
              : item
          ));
        }
        containersRef.current = nextContainers;
        return nextContainers;
      });
    } catch (error) {
      console.error('Error updating thoughts after sub-point deletion:', error);
      toast.error(t(TRANSLATION_KEYS.ERRORS.SAVE_OUTLINE_ERROR, { defaultValue: 'Error updating thoughts' }));
    }
  };

  const handleAddOutlinePoint = async (sectionId: string, index: number, text: string, newPointId = newClientId()) => {
    if (!sermon || !text.trim()) return;

    try {
      const newPoint: SermonPoint = {
        id: newPointId,
        text: text.trim(),
      };

      // 2. clone existing outline
      const updatedOutline: SermonOutline = {
        introduction: [...(sermon.outline?.introduction || [])],
        main: [...(sermon.outline?.main || [])],
        conclusion: [...(sermon.outline?.conclusion || [])]
      };

      /**
       * The plan THIS PAGE LOADED WITH — the base the write merges against.
       *
       * Taken before the insertion below, and deliberately from the loaded sermon
       * rather than a fresh read: a base read moments before the write compares the
       * server with itself and always agrees, so nothing is ever detected. Without a
       * base at all the save replaced the whole field, erasing every point stored
       * since this page loaded.
       */
      // Initialize once. Re-reading the optimistic screen after a failed overlapping
      // save would certify an uncommitted point as stored, so the next merge could
      // interpret its server-side absence as a deletion and discard it.
      let saveState = outlineSaveStateRef.current;
      if (!saveState || saveState.sermonId !== sermon.id) {
        saveState = {
          sermonId: sermon.id,
          nextSequence: 0,
          confirmedSequence: 0,
          confirmedOutline: {
            introduction: [...(sermon.outline?.introduction || [])],
            main: [...(sermon.outline?.main || [])],
            conclusion: [...(sermon.outline?.conclusion || [])]
          },
        };
        outlineSaveStateRef.current = saveState;
      }
      const baseOutline = saveState.confirmedOutline;
      const saveSequence = ++saveState.nextSequence;

      // 3. insert new point at specified index
      const sectionPoints = updatedOutline[sectionId as keyof SermonOutline] || [];
      const previousIndex = sectionPoints.findIndex(point => point.id === newPointId);
      if (previousIndex >= 0) sectionPoints[previousIndex] = { ...sectionPoints[previousIndex], text: newPoint.text };
      else sectionPoints.splice(index, 0, newPoint);
      updatedOutline[sectionId as keyof SermonOutline] = sectionPoints;

      // 4. Update local sermon state
      setSermon(prev => prev ? { ...prev, outline: updatedOutline } : null);

      // 5. Save to backend

      // The legacy flag routes a refused automatic edit to the shared recovery surface.
      const capture = structureWriter.updateSermonOutline(sermon.id, updatedOutline, baseOutline, 'preferMine');
      trackHandOrigin(newPointId, updatedOutline, capture);
      const savedOutline = await capture;
      // Only a newer SUCCESS may advance the base. A newer request that failed does
      // not block this late answer, while an older delayed answer cannot roll back a
      // baseline already confirmed by a newer successful save.
      const currentSaveState = outlineSaveStateRef.current;
      if (
        currentSaveState?.sermonId === sermon.id
        && saveSequence > currentSaveState.confirmedSequence
      ) {
        currentSaveState.confirmedOutline = savedOutline ?? updatedOutline;
        currentSaveState.confirmedSequence = saveSequence;
      }
      return savedOutline;
    } catch (error) {
      console.error('Error adding outline point:', error);
      throw error;
    }
  };

  const finishThoughtPlacement = (thoughtId: string, operation: WriteOperation) => {
    // The move owns rollback/refusal. The AI review changes only after its actual capture succeeds.
    void awaitWriteOperation(operation, () => undefined).then(acceptance => {
      if (acceptance?.kind !== 'skipped') handlePlacementCaptured(thoughtId, containersRef.current);
    }).catch(() => undefined);
  };
  const placeCarriedThought = (carried: MoverCarried, place: MoverPlace) =>
    finishThoughtPlacement(carried.id, thoughtMover.onPlace(carried, place, isDiffModeActive));
  const handleMoveToAmbiguous = (id: string, source: string) =>
    finishThoughtPlacement(id, thoughtMover.moveToAmbiguous(id, source, isDiffModeActive));

  /**
   * A thing was let go at another place. A point and a sub-point go where the «Переместить…» commands would put
   * them: the place the hand names becomes the same gap of the plan (`outlineMover.ts`), and the same writer stores it.
   */
  const placeCarried = (carried: MoverCarried, place: MoverPlace) => {
    if (carried.kind === SKETCH_KIND) {
      // The list on screen stood still for the hand. Read its neighbours against the live document.
      const id = carriedSketchId(carried.id);
      const live = engine.sermon;
      const gap = id && live && sketchGapFromMover(outlineOrEmpty(live.outline), live.scratch ?? [], id, place);
      if (id && gap) writeSketchMove(id, gap, 'hand');
      return;
    }
    if (!isOutlineKind(carried.kind)) { placeCarriedThought(carried, place); return; }
    placeCarriedNode(carried, place);
  };
  const liftCarried = (carried: MoverCarried) => {
    if (carried.kind === SKETCH_KIND) setCarryingSketch(true);
    else {
      thoughtMover.onLift(carried);
      if (isOutlineKind(carried.kind)) setCarriedPlanNode(carried.id);
    }
  };
  const endCarried = (carried: MoverCarried) => {
    if (carried.kind === SKETCH_KIND) setCarryingSketch(false);
    else {
      thoughtMover.onEnd(carried);
      if (isOutlineKind(carried.kind)) setCarriedPlanNode(null);
    }
  };

  // Add loading and error handling based on the hook's state
  if (loading) {
    return <StructurePageSkeleton isFocusMode={!!focusedColumn} />;
  }

  if (error) {
    return <div role="alert" className={`space-y-3 py-4 ${PAGE_SIDE[4]}`}>
      <p className="text-red-500">{t('errors.fetchSermonStructureError')}</p>
      <div className="flex flex-wrap gap-2">
        <button type="button" onClick={retry} className="rounded-lg bg-blue-600 px-4 py-2 text-white">{t('buttons.retry')}</button>
        <TechnicalDetailsButton />
      </div>
    </div>;
  }

  if (!sermon) {
    return <div className={`py-4 ${PAGE_SIDE[4]}`}>{isClient ? t('structure.sermonNotFound') : "Sermon not found"}</div>;
  }

  return (
    <ScriptureLinksInWindow writtenIn={sermonLanguage(sermon)} toBible={false}>
    {/* The notes filed on the «Наброски» board show under their points. */}
    <PlacedSketchesProvider notes={sermon.scratch} outline={sermon.outline} holdWhileEditing={holdBoardForSketch}
      onMoveSketch={showMoveCommands ? setMovingSketchId : undefined}>
    <div className={`${structurePageMarginClass} pb-4`}>
      {/* `empty:hidden`: a silent status leaves no margin behind. */}
      <div className="mb-4 empty:hidden">{syncStatus}</div>
      <div className={`w-full`}>
        {/* One calm toolbar: back + quiet title (left), section toggles + layout (right).
            The big gradient title was dropped — breadcrumbs already carry the sermon path. */}
        <div className="mb-6 flex flex-wrap items-center justify-between gap-x-4 gap-y-3">
          {/* The steps of the work stand on one line: back to the sermon, on to the plan. A phone gives the title
              a line of its own below them. The link stays while a question of versions holds the board. */}
          <div className="flex min-w-0 grow flex-wrap items-center gap-x-2 gap-y-2 sm:flex-nowrap sm:gap-x-3">
            <Link
              href={`/sermons/${sermon.id}`}
              onClick={holdWhileRecording}
              className="whitespace-nowrap text-sm text-gray-500 transition-colors hover:text-gray-700 dark:text-gray-400 dark:hover:text-gray-200"
            >
              {t('structure.backToSermon')}
            </Link>
            <span className="hidden h-4 w-px shrink-0 bg-gray-200 dark:bg-gray-700 sm:block" aria-hidden="true" />
            <h1 className="order-last min-w-0 basis-full truncate text-base font-semibold text-gray-800 dark:text-gray-100 sm:order-none sm:basis-auto md:text-lg">
              <span className={`font-normal ${NEUTRAL_CAPTION}`}>{t('structure.title')} </span>
              <ScriptureText text={sermon.title} />
            </h1>
            <Link
              href={planEditorRoute(encodeURIComponent(sermon.id), sermon, focusedColumn)}
              onClick={holdWhileRecording}
              data-testid="open-plan-link"
              className="ml-auto inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full border border-violet-300 bg-violet-50 px-2.5 py-1 text-sm font-medium text-violet-700 transition-colors hover:bg-violet-100 focus:outline-none focus-visible:ring-2 focus-visible:ring-violet-400 dark:border-violet-700 dark:bg-violet-900/30 dark:text-violet-200 dark:hover:bg-violet-900/50"
            >
              {t('plan.pageTitle')}
              <ArrowRightIcon className="h-4 w-4" aria-hidden="true" />
            </Link>
          </div>

          <div className="flex items-center gap-2" inert={awaitingChoice} hidden={awaitingChoice}>
            <SectionVisibilityPills visibleSections={visibleSections} onToggle={section => changeBoardView(() => toggleSection(section))} />
            {/* Layout toggle (vertical/horizontal) — for 2+ columns (a pair can stack too), where the window holds both arrangements */}
            {showLayoutToggle(visibleSections.length) && (
              <>
                <span className={`mx-1 h-5 w-px bg-gray-200 dark:bg-gray-700 ${layoutToggleDividerClass}`} aria-hidden="true" />
                <button
                  onClick={handleToggleLayout}
                  title={isVerticalLayout ? t('structure.switchToHorizontalLayout', { defaultValue: 'Switch to horizontal layout' }) : t('structure.switchToVerticalLayout', { defaultValue: 'Switch to vertical layout' })}
                  className={`items-center gap-1.5 rounded-full border border-gray-200 px-3 py-1 text-sm font-medium text-gray-500 transition-colors hover:bg-gray-50 hover:text-gray-700 dark:border-gray-700 dark:text-gray-400 dark:hover:bg-gray-800/40 dark:hover:text-gray-200 ${layoutToggleClass}`}
                  data-testid="layout-toggle-button"
                >
                  {isVerticalLayout ? (
                    // Horizontal layout icon (3 columns)
                    <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                      <rect x="3" y="3" width="5" height="18" rx="1" />
                      <rect x="10" y="3" width="5" height="18" rx="1" />
                      <rect x="17" y="3" width="5" height="18" rx="1" />
                    </svg>
                  ) : (
                    // Vertical layout icon (stacked rows)
                    <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                      <rect x="3" y="3" width="18" height="5" rx="1" />
                      <rect x="3" y="10" width="18" height="5" rx="1" />
                      <rect x="3" y="17" width="18" height="5" rx="1" />
                    </svg>
                  )}
                  <span>{isVerticalLayout ? t('structure.horizontalLayout', { defaultValue: 'Horizontal' }) : t('structure.verticalLayout', { defaultValue: 'Vertical' })}</span>
                </button>
              </>
            )}
            {/* The commands of the whole plan: templates and «Очистить». Off while an AI review holds the board. */}
            {!readOnly && !awaitingChoice && <PlanCommands sermon={sermon} disabled={isDiffModeActive} />}
          </div>
        </div>

        {thoughtHistory}
        <div className={structureBoardEdgeClass}>
        <StructureEditorPause paused={readOnly || awaitingChoice} reading={<StructureReadOnlyBoard
          containers={containers}
          outlinePoints={outlinePoints}
          sections={visibleSections}
          titles={columnTitles}
          headerColors={requiredTagColors}
          isVerticalLayout={isVerticalLayout}
        />}>
        {!readOnly && <MoverBoard onPlace={placeCarried} onLift={liftCarried} onEnd={endCarried}
          requireGapFor={KINDS_REQUIRING_GAP} heldKinds={isDiffModeActive ? KINDS_REQUIRING_GAP : undefined}
          // The shell's sticky bar: the page starts rolling below it.
          topInset={64}>
          <AmbiguousSection
            items={containers.ambiguous}
            isVisible={isAmbiguousVisible}
            onToggleVisibility={() => setIsAmbiguousVisible(!isAmbiguousVisible)}
            onEdit={handleEdit}
            onDelete={handleRemoveFromStructure}
            deletingItemId={null}
            focusedColumn={focusedColumn}
            columnTitle={columnTitles["ambiguous"]}
          />

          <div className={`${boardLayoutClass(visibleSections.length, isVerticalLayout)} w-full mt-8`}>
            {/* Introduction column — shown if its section is visible */}
            {isSectionVisible("introduction") && (
              <Column
                key="introduction"
                id="introduction"
                title={getSectionLabel(t, 'introduction')}
                items={containers.introduction || []}
                headerColor={requiredTagColors.introduction}
                onEdit={handleEdit}
                outlinePoints={outlinePoints.introduction}
                handOutline={handOutline}
                showFocusButton={true}
                isFocusMode={isFocusMode}
                onToggleFocusMode={section => changeBoardView(() => handleToggleFocusMode(section))}
                onAiSortPoint={(outlinePointId) => requestAiSortForOutlinePoint("introduction", outlinePointId)}
                isLoading={isSorting}
                sortingOutlinePointId={sortingTarget?.columnId === "introduction" ? sortingTarget.outlinePointId ?? null : null}
                getExportContent={getExportContentForFocusedColumn}
                sermonId={sermonId || undefined}
                onAddThought={handleAddThoughtToSection}
                onAudioThoughtCreated={handleAudioThoughtCreated}
                onOutlineUpdate={handleOutlineUpdate}
                thoughtsPerSermonPoint={thoughtsPerSermonPoint}
                isDiffModeActive={isDiffModeActive}
                isApplyingSort={isApplyingSort}
                highlightedItems={highlightedItems}
                onKeepItem={handleKeepItem}
                onRevertItem={handleRevertItem}
                onKeepAll={handleKeepAll}
                onRevertAll={() => handleRevertAll("introduction")}
                onMoveToAmbiguous={handleMoveToAmbiguous}
                onTogglePointLock={submitPointLockToggle}
                onToggleThoughtLock={submitThoughtLockToggle}
                onSwitchPage={handleSwitchToPlan}
                onNavigateToSection={section => changeBoardView(() => navigateToSection(section))}
                onPointRecordingChange={reportPointRecording}
                onPointRecordingFailure={reportPointRecordingFailure}
                planData={planData}
                hasPlan={sectionsWithPlan.introduction}
                onOutlinePointDeleted={handleOutlinePointDeleted}
                onMovePoint={showMoveCommands ? openMovePoint : undefined}
                onMoveSubPoint={showMoveCommands ? openMoveSubPoint : undefined}
                writtenPlanNodeIds={writtenPlanNodeIds}
                onSubPointDeleted={handleSubPointDeleted}
                onAddOutlinePoint={handleAddOutlinePoint}
                showNotes
              />
            )}

            {/* Main column — shown if its section is visible */}
            {isSectionVisible("main") && (
              <Column
                key="main"
                id="main"
                title={getSectionLabel(t, 'main')}
                items={containers.main || []}
                headerColor={requiredTagColors.main}
                onEdit={handleEdit}
                outlinePoints={outlinePoints.main}
                handOutline={handOutline}
                showFocusButton={true}
                isFocusMode={isFocusMode}
                onToggleFocusMode={section => changeBoardView(() => handleToggleFocusMode(section))}
                onAiSortPoint={(outlinePointId) => requestAiSortForOutlinePoint("main", outlinePointId)}
                isLoading={isSorting}
                sortingOutlinePointId={sortingTarget?.columnId === "main" ? sortingTarget.outlinePointId ?? null : null}
                getExportContent={getExportContentForFocusedColumn}
                sermonId={sermonId || undefined}
                onAddThought={handleAddThoughtToSection}
                onAudioThoughtCreated={handleAudioThoughtCreated}
                onOutlineUpdate={handleOutlineUpdate}
                thoughtsPerSermonPoint={thoughtsPerSermonPoint}
                isDiffModeActive={isDiffModeActive}
                isApplyingSort={isApplyingSort}
                highlightedItems={highlightedItems}
                onKeepItem={handleKeepItem}
                onRevertItem={handleRevertItem}
                onKeepAll={handleKeepAll}
                onRevertAll={() => handleRevertAll("main")}
                onMoveToAmbiguous={handleMoveToAmbiguous}
                onTogglePointLock={submitPointLockToggle}
                onToggleThoughtLock={submitThoughtLockToggle}
                onSwitchPage={handleSwitchToPlan}
                onNavigateToSection={section => changeBoardView(() => navigateToSection(section))}
                onPointRecordingChange={reportPointRecording}
                onPointRecordingFailure={reportPointRecordingFailure}
                planData={planData}
                hasPlan={sectionsWithPlan.main}
                onOutlinePointDeleted={handleOutlinePointDeleted}
                onMovePoint={showMoveCommands ? openMovePoint : undefined}
                onMoveSubPoint={showMoveCommands ? openMoveSubPoint : undefined}
                writtenPlanNodeIds={writtenPlanNodeIds}
                onSubPointDeleted={handleSubPointDeleted}
                onAddOutlinePoint={handleAddOutlinePoint}
                showNotes
              />
            )}
            {isSectionVisible("conclusion") && (
              <Column
                key="conclusion"
                id="conclusion"
                title={getSectionLabel(t, 'conclusion')}
                items={containers.conclusion || []}
                headerColor={requiredTagColors.conclusion}
                onEdit={handleEdit}
                outlinePoints={outlinePoints.conclusion}
                handOutline={handOutline}
                showFocusButton={true}
                isFocusMode={isFocusMode}
                onToggleFocusMode={section => changeBoardView(() => handleToggleFocusMode(section))}
                onAiSortPoint={(outlinePointId) => requestAiSortForOutlinePoint("conclusion", outlinePointId)}
                isLoading={isSorting}
                sortingOutlinePointId={sortingTarget?.columnId === "conclusion" ? sortingTarget.outlinePointId ?? null : null}
                getExportContent={getExportContentForFocusedColumn}
                sermonId={sermonId || undefined}
                onAddThought={handleAddThoughtToSection}
                onAudioThoughtCreated={handleAudioThoughtCreated}
                onOutlineUpdate={handleOutlineUpdate}
                thoughtsPerSermonPoint={thoughtsPerSermonPoint}
                isDiffModeActive={isDiffModeActive}
                isApplyingSort={isApplyingSort}
                highlightedItems={highlightedItems}
                onKeepItem={handleKeepItem}
                onRevertItem={handleRevertItem}
                onKeepAll={handleKeepAll}
                onRevertAll={() => handleRevertAll("conclusion")}
                onMoveToAmbiguous={handleMoveToAmbiguous}
                onTogglePointLock={submitPointLockToggle}
                onToggleThoughtLock={submitThoughtLockToggle}
                onSwitchPage={handleSwitchToPlan}
                onNavigateToSection={section => changeBoardView(() => navigateToSection(section))}
                onPointRecordingChange={reportPointRecording}
                onPointRecordingFailure={reportPointRecordingFailure}
                planData={planData}
                hasPlan={sectionsWithPlan.conclusion}
                onOutlinePointDeleted={handleOutlinePointDeleted}
                onMovePoint={showMoveCommands ? openMovePoint : undefined}
                onMoveSubPoint={showMoveCommands ? openMoveSubPoint : undefined}
                writtenPlanNodeIds={writtenPlanNodeIds}
                onSubPointDeleted={handleSubPointDeleted}
                onAddOutlinePoint={handleAddOutlinePoint}
                showNotes
              />
            )}
          </div>
        </MoverBoard>}
        </StructureEditorPause>
        </div>
        {editingItem && !readOnly && (
          <EngineThoughtModal key={editingItem.id} sermonId={sermonId} away={awaitingChoice}
            thoughtId={addingThoughtToSection ? undefined : editingItem.id}
            initialOutlinePointId={addingThoughtToSection ? editingItem.outlinePointId ?? undefined : undefined}
            boardSection={normalizeVisualSectionKey(addingThoughtToSection ?? Object.keys(containers).find(section =>
              containers[section].some(item => item.id === editingItem.id))) ?? 'ambiguous'}
            allowedTags={allowedTags} onClose={handleCloseEdit} />
        )}
      </div>
      {!awaitingChoice && confirmDialog}
      {!awaitingChoice && planMoveDialogs}
      {!awaitingChoice && movingSketchId && (
        <MoveSketchDialog outline={outlineOrEmpty(sermon.outline)} notes={sermon.scratch ?? []} sketchId={movingSketchId}
          lockedPointIds={lockedOutlinePointIds(sermon.thoughts)} onMove={moveSketch} onClose={() => setMovingSketchId(null)} />
      )}
    </div>
    </PlacedSketchesProvider>
    </ScriptureLinksInWindow>
  );
}
