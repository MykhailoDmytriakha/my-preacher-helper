"use client";



import Link from "next/link";
import { useSearchParams, useRouter } from "next/navigation";
import React, { useState, useEffect, Suspense, useRef, useCallback, useMemo } from "react";
import { toast } from 'sonner';

import { ScriptureText } from '@/components/bible/ScriptureLinks';
import { ScriptureLinksInWindow } from '@/components/bible/VerseWindow';
import Column from "@/components/Column";
import MovePointDialog from '@/components/column/MovePointDialog';
import MoveSubPointDialog from '@/components/column/MoveSubPointDialog';
import { TechnicalDetailsButton } from '@/components/diagnostics/TechnicalDetailsButton';
import { OutlineTitleDraftNotices, outlineTitleDraftResource, OutlineTitleDraftScope } from "@/components/plan-editor/OutlineTitleDrafts";
import { OutlineWriteRecovery } from '@/components/sermon/OutlineWriteRecovery';
import MoveSketchDialog from '@/components/sermon/scratch/MoveSketchDialog';
import { PlacedSketchesProvider } from '@/components/sermon/scratch/PlacedSketches';
import { sermonConflictComparison } from '@/components/sermon/sermonConflictComparison';
import { useStructureWriter } from "@/components/sermon/structureWriter";
import { StructurePageSkeleton } from "@/components/skeletons/StructurePageSkeleton";
import { EngineThoughtModal } from '@/components/thought/EngineThoughtModal';
import { useThoughtTagComparison } from '@/components/thought/useThoughtTagComparison';
import { DataSyncStatus } from '@/data-engine/DataSyncStatus';
import { DataDocumentProvider, PHASES_TAKING_CHANGES, equalValues, hasPrivateSermonPointMove, readThoughtLockComparison, sermonSketchRecovery, sermonThoughtLockDraft, sermonThoughtRemovalDraft, useDataEngine, useOpenDocumentAnswerScopes, useRecoveryDiscovery } from '@/data-engine/react.client';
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
import { findPointSection, findSubPointParent, hasOutlinePointOrder, outlinePointGap, outlinePointOrder, outlinePointText, outlineSubpointGap, placeNestedPoint, placeOutlineSubpoint, placePromotedSubpoint, projectOutlinePoint, projectOutlineSubpoint,
  type OutlinePointGap, type OutlineSubpointGap } from '@/utils/outlineDnd';
import { canMoveOutlinePoint, canMoveOutlineSketch, canMoveOutlineSubPoint, canNestOutlinePoint, canPromoteOutlineSubPoint, canTakeOutlineSubPointBack, lockedOutlinePointIds, lockedThoughtsMark } from '@/utils/outlineLocks';
import { captureOutlinePointRemoval, type RemovedOutlinePoint } from '@/utils/outlinePointRemoval';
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
import { StructureReadOnlyBoard } from "./components/StructureReadOnlyBoard";
import { useAiSortingDiff } from "./hooks/useAiSortingDiff";
import { useFocusMode } from "./hooks/useFocusMode";
import { useOutlineRecording } from './hooks/useOutlineRecording';
import { useOutlineStats } from "./hooks/useOutlineStats";
import { useSermonActions } from "./hooks/useSermonActions";
import { useThoughtMover } from "./hooks/useThoughtMover";
import { OUTLINE_KINDS, insideDropFromMover, isOutlineKind, outlineHandSource, pointGapFromMover, subPointGapFromMover } from "./outlineMover";
import { SKETCH_KIND, carriedSketchId, sketchGapFromMover } from "./sketchMover";
import { ThoughtLockHistory, ThoughtPlacementHistory, useThoughtPlacementComparison } from "./ThoughtLockHistory";
import { useEngineStructureWriter, type ShownThoughtIdentity } from "./useEngineStructureWriter";
import { useSubPointMoveNotices } from './useSubPointMoveNotices';
import { boardLayoutClass, showLayoutToggle } from "./utils/sectionLayout";
import { findOutlinePoint } from "./utils/structure";

import type { DocumentWriteReceipt } from '@/data-engine/react.client';
import type { OutlineInputSequence } from '@/utils/outlineCapture';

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
  // A document choice keeps queued descendants. A field choice is valid only for one shown Save.
  const conflict = checkpoint && owned.length && owned.every(answer => answer.operationIds.length === 1 && !answer.laterSaves?.length)
    ? readThoughtLockComparison(checkpoint) : undefined;
  const lockText = (locked: boolean) => t(locked ? 'structure.locked' : 'structure.unlocked');
  const canRecover = Boolean(owner && document.state?.durable && !document.readOnly && document.status?.phase === 'saved');
  const recovery = useRecoveryDiscovery({
    identity: document.recoveryIdentity,
    enabled: canRecover,
    version: JSON.stringify([generation, document.confirmed?.metadata?.revision, document.status?.phase]),
    list: async () => (await document.listRecoverable({ manualChoiceCopies: 'only' })).map(source => {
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
          ? [thought.text + ' · ' + lockText(Boolean(thought.isLocked))] : [];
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
  const engine = useMemo<StructureEngineSource>(() => ({
    sermon, loading: document.loading, error: document.error, durable: document.state?.durable, isHolding: () => holdingRef.current,
    retry: () => { void document.retry().catch(() => undefined); },
  }), [sermon, document]);
  // A copy for reading keeps this page and its toolbar; only the board is drawn without controls.
  // It is its own tree, standing exactly where the separate reader stood, so every switch mounts
  // the other one fresh, as the swap did.
  return <OutlineWriteRecovery key={`${owner}:${sermonId}`} owner={owner} sermonId={sermonId} {...outline}>
    <OutlineTitleDraftScope owner={owner} resource={outlineTitleDraftResource('sermons', sermonId)}>
      <div className="mx-4 mb-4 empty:hidden"><OutlineTitleDraftNotices /></div>
      <StructureBoard key={document.readOnly ? 'copy' : 'editor'} sermonId={sermonId} engine={engine} holdingRef={holdingRef} readOnly={document.readOnly}
        setThoughtLocks={outline.writer.setThoughtLocks}
        thoughtHistory={owner && generation && sermon && !document.readOnly && <>
          <ThoughtLockHistory key={'lock:' + generation} owner={owner} sermonId={sermonId} generation={generation} thoughts={sermon.thoughts}
            disabled={!canChangeThoughtHistory} onRestore={outline.writer.setThoughtLocks} />
          <ThoughtPlacementHistory key={'placement:' + generation} owner={owner} sermonId={sermonId} generation={generation} thoughts={sermon.thoughts}
            disabled={!canChangeThoughtHistory} outline={sermon.outline} onRestore={outline.writer.setThoughtPlacement} />
        </>}
        syncStatus={document.readOnly || (checkpoint && hasPrivateSermonPointMove(checkpoint)) ? null : <DataSyncStatus
          subject={document.recoveryIdentity} status={document.status} error={document.error} errorWords={document.errorWords} onRetry={document.retry}
          comparison={comparison} onKeepLocal={() => document.keepLocal(comparison ? checkpoint : undefined)}
          onAcceptRemote={() => document.acceptRemote(comparison ? checkpoint : undefined)}
          recoveryChoices={canRecover ? recovery.choices : []} recoveryLoading={recovery.loading}
          recoveryError={canRecover ? recovery.error : null} onRecover={recovery.recover} onDiscardRecovery={recovery.discard} />} />
    </OutlineTitleDraftScope>
  </OutlineWriteRecovery>;
}

function StructureBoard({ sermonId, engine, holdingRef, syncStatus, thoughtHistory, setThoughtLocks, readOnly = false }: {
  sermonId: string;
  engine: StructureEngineSource;
  holdingRef: React.MutableRefObject<boolean>;
  syncStatus?: React.ReactNode;
  thoughtHistory?: React.ReactNode;
  setThoughtLocks: (thoughts: readonly ShownThoughtIdentity[], isLocked: boolean) => Promise<void>;
  /** A copy for reading (device storage silent): see `StructureReadOnlyBoard`. */
  readOnly?: boolean;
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

  // Handle switching to plan view
  const handleSwitchToPlan = useCallback((sectionId?: string) => {
    if (sermonId) {
      // The section shortcut belongs to the paired screen (it scrolls to a section there);
      // without one, open whichever editor this plan is actually kept in.
      const url = sectionId
        ? `/sermons/${encodeURIComponent(sermonId)}/plan?section=${sectionId}`
        : planEditorRoute(encodeURIComponent(sermonId), sermon);
      router.push(url);
    }
  }, [sermonId, router, sermon]);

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

  const getExportContentForFocusedColumn = async (format: 'plain' | 'markdown', options?: { includeTags?: boolean }) => {
    if (!focusedColumn || !sermon) {
      return '';
    }

    // Pass format and includeTags parameters to getExportContent
    return getExportContent(sermon, focusedColumn, {
      format,
      includeTags: options?.includeTags
    });
  };

  const planData = useMemo(() => {
    return getSermonPlanData(sermon);
  }, [sermon]);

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

    const question = { key: 'sermon.deleteThoughtConfirm', values: { text: thoughtToDelete.text } };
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

  // «Переместить…»: the window stands on the page, because a point may leave its column for another section.
  const [movingPointId, setMovingPointId] = useState<string | null>(null);
  // Read at the moment of writing: a window opened, or an «Отменить» offered, before an AI review began.
  const boardHeld = useRef(isDiffModeActive);
  boardHeld.current = isDiffModeActive;
  // With one section in focus the commands stand in the rows of the side panel: nothing but the pointer carries there.
  const showMoveCommands = !readOnly && !isDiffModeActive;
  // The saved version this board last drew its plan from. A move names it as the version the person saw; a newer
  // saved copy the board has not drawn yet (it waits while an AI review holds the board) must not be claimed.
  const shownOutline = sermon?.outline;
  const handOutline = useMemo(() => shownOutline && outlineOrEmpty(shownOutline), [shownOutline]);
  const shownPlacementVersion = useRef(structureWriter.outlinePlacementVersion?.());
  // A move made by hand shows a plan the document does not hold yet: the version stays the one of the last plan the
  // board drew from the document, or the move after it would claim to have seen a copy that was never on the screen.
  const handShownOutline = useRef<SermonOutline | undefined>(undefined);
  // A level gesture can follow an Add or another level gesture before local capture of that exact input.
  const pendingHandOrigins = useRef(new Map<string, { outline: SermonOutline; capture: Promise<SermonOutline | null> }>());
  const trackHandOrigin = (id: string, outline: SermonOutline, capture: Promise<SermonOutline | null>) => {
    const entry = { outline, capture };
    const pending = pendingHandOrigins.current;
    pending.set(id, entry);
    const clear = () => { if (pending.get(id) === entry) pending.delete(id); };
    void capture.then(clear, clear);
  };
  useEffect(() => {
    if (shownOutline !== handShownOutline.current) shownPlacementVersion.current = structureWriter.outlinePlacementVersion?.();
  }, [shownOutline, structureWriter]);
  /**
   * The saved version a POINT's move names as the one the person saw — or none, and the move is then written as an
   * ordinary change of the plan.
   *
   * A signature names a saved copy that showed the plan the move starts from. When the saved copy shows another plan
   * because the board is AHEAD of it — what the board shows is the person's own work still waiting to be sent (a
   * point just added without the network, a move just made) — there is no such copy to name: the move is the next
   * step of that work and is written after it, unsigned. Signed with the older version it would reach the server as
   * the move of a point that version never held, and the server would ask the person about their own edits.
   * When the board is BEHIND (it stood still for the hand while another device's change arrived), the move keeps the
   * version the board last drew: the writer and the server then refuse it or put it in order.
   */
  const versionSeenBy = (before: SermonOutline) => {
    const saved = structureWriter.outlinePlacementVersion?.(before);
    if (saved) return saved;
    const ahead = hasOutlinePointOrder(engine.sermon?.outline, outlinePointOrder(before));
    return ahead ? undefined : shownPlacementVersion.current;
  };
  /** Shows what a move made by hand leaves, at once, and holds the board until the document has kept the move. */
  const showHandMove = (current: Sermon, after: SermonOutline) => {
    handShownOutline.current = after;
    showSermon(replaceSermonOutline(current, after));
    setHandWrites(count => count + 1);
  };
  /** The write of a move made by hand settled: `kept` — the document holds it; otherwise the board returns to the document. */
  const settleHandMove = (kept: boolean) => {
    if (!kept) showDocument();
    setHandWrites(count => count - 1);
  };
  // A lock pins the place: a locked point gets no window, whoever asks for it.
  const openMovePoint = (pointId: string) => { if (sermon && canMoveOutlinePoint(pointId, sermon.thoughts)) setMovingPointId(pointId); };
  // The sermon as the board shows it now, for an «Отменить» pressed some seconds after the action it undoes.
  const shownSermon = useRef(sermon);
  shownSermon.current = sermon;
  const UNDO_OFFER_MS = 10_000;
  // The offers to undo belong to this open board: they leave the screen with it.
  const undoOffers = useRef(new Set<string | number>());
  // …and none appears after it: a write that settles once the board is left says nothing on the next screen.
  const boardOpen = useRef(true);
  useEffect(() => {
    boardOpen.current = true;
    const offers = undoOffers.current;
    return () => { boardOpen.current = false; offers.forEach(id => toast.dismiss(id)); };
  }, []);
  /** A review holds the board on an older picture, so its plan and locks may be out of date. */
  const heldByReview = () => {
    if (!boardHeld.current) return false;
    if (boardOpen.current) toast.info(t('structure.planCommands.boardHeld'));
    return true;
  };
  const offerUndo = (id: string | number) => { undoOffers.current.add(id); };
  const waitToUndo = (id: string, pointIds: Parameters<typeof deferUndo>[1], undo: Parameters<typeof deferUndo>[2]) => {
    deferUndo(id, pointIds, undo);
    toast.info(t('structure.undoAfterRecording'));
  };
  const recordingKeepsPoint = (...pointIds: string[]) => pointIds.some(id => activeRecordings.current.has(id));
  const sayRecordingKeepsPoint = () => { toast.info(t('structure.moveAfterRecording')); };
  // The nodes with plan text written under them: removing a point says that its text leaves with it.
  const writtenPlanNodeIds = useMemo(() => new Set(Object.entries(readPlanText(sermon)).filter(([, text]) => text.trim()).map(([id]) => id)), [sermon]);
  const showSaveFailure = () => boardOpen.current
    ? toast.error(t(TRANSLATION_KEYS.ERRORS.SAVE_OUTLINE_ERROR, { defaultValue: 'Failed to save the outline' })) : undefined;
  const saveFailed = () => { showSaveFailure(); };
  /**
   * Puts a point into a gap of the plan the board shows; `undoable` offers the way back.
   *
   * `byHand`: the point was carried there. The board shows it at once — the hand has just shown where, and the mover
   * reads the page right after the release — and says nothing when the write went well; a refused write returns the
   * board to the document.
   */
  const writePointMove = (pointId: string, gap: OutlinePointGap, undoable: boolean, byHand = false): Promise<void> | undefined => {
    if (!boardOpen.current || heldByReview()) return;
    const current = shownSermon.current, before = current?.outline;
    if (!current || !before) return;
    // A lock that arrived in the meantime is honoured, and said.
    if (!canMoveOutlinePoint(pointId, current.thoughts)) { toast.info(t(TRANSLATION_KEYS.POINT_LOCKED)); return; }
    const opening = outlinePointGap(before, pointId);
    const after = projectOutlinePoint(before, pointId, gap);
    // The way back of an earlier move may be gone: a neighbour it named was removed since.
    if (!after && !undoable && !byHand) toast.info(t('structure.movePointNoWayBack'));
    if (!opening || !after || after === before) return;
    if (recordingKeepsPoint(pointId)) {
      if (undoable || byHand) sayRecordingKeepsPoint();
      else waitToUndo(`point:${pointId}`, [pointId], () => {
        const recent = shownSermon.current?.outline;
        if (!recent || projectOutlinePoint(recent, pointId, opening) !== recent) {
          toast.info(t('structure.movePointNoWayBack'));
          return;
        }
        return writePointMove(pointId, gap, false);
      });
      return;
    }
    // One write carries the point and, with it, its thoughts and sketches to the new section (`replaceSermonOutline`).
    // After a command the board follows the document, so it redraws from the answer.
    if (byHand) showHandMove(current, after);
    const version = versionSeenBy(before);
    return structureWriter.updateSermonOutline(sermonId, after, before, undefined, undefined, version ? { pointId, before, version } : undefined)
      .then(() => {
        if (byHand) settleHandMove(true);
        if (!boardOpen.current || byHand) return;
        // The point may have left for a column that is not on the screen (one section in focus): say where it went.
        const words = opening.section !== gap.section ? t('structure.movePointMoved', { section: getSectionLabel(t, gap.section) }) : t('structure.movePointMovedHere');
        // The way back is the same command to the gap the point left.
        const offered = toast.success(words, undoable ? { duration: UNDO_OFFER_MS, action: { label: t('structure.undo'), onClick: () => { void writePointMove(pointId, opening, false); } } } : undefined);
        if (undoable) offerUndo(offered);
      }, () => { saveFailed(); if (byHand) settleHandMove(false); });
  };
  const movePoint = (gap: OutlinePointGap) => {
    const pointId = movingPointId;
    setMovingPointId(null);
    if (pointId) writePointMove(pointId, gap, true);
  };

  // «Переместить…» for a sub-point: under any point of any section. The window stands on the page for the same
  // reason as the point's. A sub-point has the lock of the point it stands under (`outlineLocks.ts`).
  const [movingSubPointId, setMovingSubPointId] = useState<string | null>(null);
  const beginSubPointNotice = useSubPointMoveNotices(UNDO_OFFER_MS);
  // Receipt snapshots describe one action. The engine's saved device copy may already contain a later one,
  // even when the board is held during a drag or a review.
  const durableOutline = useRef<SermonOutline | null | undefined>(undefined);
  if (engine.durable) durableOutline.current = engine.sermon?.outline ?? null;
  const openMoveSubPoint = (subPointId: string) => {
    const home = sermon?.outline && findSubPointParent(sermon.outline, subPointId);
    if (sermon && home && canMoveOutlinePoint(home.point.id, sermon.thoughts)) setMovingSubPointId(subPointId);
  };
  /**
   * Puts a sub-point into a gap of the plan the board shows. `back` marks the way back of an earlier move: the
   * height the sub-point had among the point's own thoughts (it returns there, not merely between the same two)
   * and which thoughts were locked when it was moved. Without `back` the move offers its own way back.
   */
  const writeSubPointMove = (subPointId: string, gap: OutlineSubpointGap, back?: { position: number; locks: string; lockEdits: number }, byHand = false): Promise<void> | undefined => {
    const undoable = !back;
    if (!boardOpen.current || heldByReview()) return;
    const current = shownSermon.current, before = current?.outline && outlineOrEmpty(current.outline);
    const home = before && findSubPointParent(before, subPointId);
    if (!current || !before) return;
    // The way back of an earlier move may be gone: the sub-point itself, a neighbour it named or its point was removed since.
    if (!home) { if (!undoable) toast.info(t('structure.moveSubPointNoWayBack')); return; }
    // A lock that arrived in the meantime — on the point it leaves or on the point it goes to — is honoured, and said.
    // The way back is refused only for a lock set or lifted since the move: the move itself may have locked a point.
    // A lock taken off and put on again here leaves the same thoughts locked, so the page counts its own lock edits too.
    const free = back && back.lockEdits === lockEdits.current ? canTakeOutlineSubPointBack(home.point.id, gap.parentId, current.thoughts, back.locks)
      : canMoveOutlineSubPoint(home.point.id, gap.parentId, current.thoughts);
    if (!free) { toast.info(t(TRANSLATION_KEYS.POINT_LOCKED)); return; }
    const opening = outlineSubpointGap(before, subPointId);
    // The page's own way of putting it there: the other sub-points keep their positions (`placeOutlineSubpoint`).
    const after = placeOutlineSubpoint(before, subPointId, gap, back?.position);
    const here = { position: home.point.subPoints![home.index].position, locks: lockedThoughtsMark(current.thoughts), lockEdits: lockEdits.current };
    if (!after && !undoable) toast.info(t('structure.moveSubPointNoWayBack'));
    if (!opening || !after || after === before) return;
    if (recordingKeepsPoint(home.point.id, gap.parentId)) {
      if (!back) sayRecordingKeepsPoint();
      else waitToUndo(`subpoint:${subPointId}`, [home.point.id, gap.parentId], () => {
        const recent = shownSermon.current?.outline;
        if (!recent || projectOutlineSubpoint(recent, subPointId, opening) !== recent) {
          toast.info(t('structure.moveSubPointNoWayBack'));
          return;
        }
        return writeSubPointMove(subPointId, gap, back);
      });
      return;
    }
    // One write carries the sub-point and, with it, its thoughts and sketches to the new point (`replaceSermonOutline`).
    // It names the sub-point, the plan it left and the version the board drew: a move the server can order.
    // Carried by hand, it stands on the board at once and says nothing when the write went well (see `writePointMove`).
    if (byHand) showHandMove(current, after);
    // A sub-point's move is always signed with the version the board last drew: for a chain of the person's own
    // moves the engine itself names the answer of the earlier one (`atomicCommits.ts`, `outlineSubpointSeen`).
    const version = shownPlacementVersion.current;
    const durableBeforeMove = durableOutline.current;
    const notice = beginSubPointNotice(subPointId, byHand ? undefined : {
      pending: t('structure.moveSubPointPending'),
      undo: undoable ? { label: t('structure.undo'), run: () => { void writeSubPointMove(subPointId, opening, here); } } : undefined,
      confirmation: snapshot => {
        const saved = snapshot.value?.outline as unknown as SermonOutline | undefined;
        if (!saved || projectOutlineSubpoint(saved, subPointId, gap) !== saved) return;
        // The last durable view may still be the one the user moved from if a quick ACK beats React's redraw.
        const latest = durableOutline.current;
        const live = latest === durableBeforeMove ? undefined : latest;
        if (live !== undefined && (!live || projectOutlineSubpoint(live, subPointId, gap) !== live)) return;
        return home.point.id !== gap.parentId
          ? t('structure.moveSubPointMoved', { point: outlinePointText(live ?? saved, gap.parentId) })
          : t('structure.moveSubPointMovedHere');
      },
    });
    let captured = false;
    const onCaptured = notice && ((receipt: DocumentWriteReceipt) => {
      captured = true;
      notice.show(receipt);
    });
    return structureWriter.updateSermonOutline(sermonId, after, before, undefined,
      { apply: (base, _input, edit) => edit(base), subPointMove: { pointId: subPointId, before, version, ...(onCaptured && { onCaptured }) } })
      .then(() => {
        if (byHand) settleHandMove(true);
        if (!captured) notice?.show();
      }, () => {
        if (!captured) { notice?.dismiss(); saveFailed(); }
        if (byHand) settleHandMove(false);
      });
  };
  const moveSubPoint = (gap: OutlineSubpointGap) => {
    const subPointId = movingSubPointId;
    setMovingSubPointId(null);
    if (subPointId) writeSubPointMove(subPointId, gap);
  };

  const [movingSketchId, setMovingSketchId] = useState<string | null>(null);
  const sketchMoveAttempts = useRef(new Map<string, symbol>());
  const { placeScratchNotes } = useScratchDataDocument(sermonId);
  const writeSketchMove = (sketchId: string, chosen: OutlineSketchGap, mode: 'command' | 'undo' | 'hand', undoOf?: string) => {
    const byHand = mode === 'hand';
    if ((byHand ? boardHeld.current : heldByReview()) || !boardOpen.current) return;
    const current = byHand ? engine.sermon : shownSermon.current;
    const outline = current?.outline;
    const move = outline && resolveOutlineSketchMove(current?.scratch ?? [], outline, sketchId, chosen);
    if (!current || !outline || !move) {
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
      const place = outlinePointText(outline, gap.place.subPointId ?? gap.place.pointId);
      if (!landing) { toast.success(t('structure.moveSketchMoved', { place })); return; }
      offerUndo(toast.success(t('structure.moveSketchMoved', { place }), { duration: UNDO_OFFER_MS, action: {
        label: t('structure.undo'), onClick: () => {
          if (!boardOpen.current || heldByReview()) return;
          const live = shownSermon.current;
          const currentAttempt = sketchMoveAttempts.current.get(key) === attempt;
          const id = currentAttempt && live?.outline && resolveOutlineSketchLanding(live.scratch ?? [], live.outline, landing);
          if (id) writeSketchMove(id, opening, 'undo', receipt.operationId);
          else toast.info(t('structure.moveSketchNoWayBack'));
        },
      } }));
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

  const undoLevelChange = (before: SermonOutline, after: SermonOutline,
    locksAtChange: { mark: string; edits: number }, canGoBack: (locked: ReadonlySet<string>) => boolean): Promise<void> | undefined => {
    if (heldByReview() || !boardOpen.current) return;
    const current = shownSermon.current, shown = current?.outline;
    // The whole plan goes back, so every part must still be as the command left it.
    if (!current || !shown || !equalValues(shown, after)) { toast.info(t('structure.levelChangeNoWayBack')); return; }
    // A promotion can carry only locked thoughts out of an open point. The lock it created allows the way back;
    // locks explicitly changed since the command are checked against the reverse move.
    const locksChanged = lockEdits.current !== locksAtChange.edits || lockedThoughtsMark(current.thoughts) !== locksAtChange.mark;
    if (locksChanged && !canGoBack(lockedOutlinePointIds(current.thoughts))) { toast.info(t(TRANSLATION_KEYS.POINT_LOCKED)); return; }
    if (activeRecordings.current.size) {
      // Undo replaces the outline and can affect a recording that starts after this request.
      waitToUndo('level', null, () => undoLevelChange(before, after, locksAtChange, canGoBack));
      return;
    }
    return structureWriter.updateSermonOutline(sermonId, before, shown).then(() => {
      if (boardOpen.current) toast.success(t('structure.levelChangeUndone'));
    }, saveFailed);
  };
  const writeLevelChange = (
    change: { pointId: string; gap: OutlineSubpointGap } | { subPointId: string; gap: OutlinePointGap },
    hand?: { after: SermonOutline; projectLive: NonNullable<OutlineInputSequence['projectLive']>; opening?: Promise<SermonOutline | null> },
  ) => {
    if (heldByReview() || !boardOpen.current) return;
    const current = shownSermon.current, before = current?.outline;
    if (!current || !before) return;
    const recordingBlocks = 'pointId' in change
      ? recordingKeepsPoint(change.pointId, change.gap.parentId)
      : recordingKeepsPoint(findSubPointParent(before, change.subPointId)?.point.id ?? '');
    if (recordingBlocks) { sayRecordingKeepsPoint(); return; }
    if (hand) {
      // A change of level made by hand says what it did and offers the way back, as its command does (a move on
      // the same level stays silent). A hand that comes to rest a little too far right nests a point without meaning
      // to, and a point that had sub-points of its own does not come back by one carry: they stand beside it now.
      const after = hand.after, home = 'subPointId' in change ? findSubPointParent(before, change.subPointId) : null;
      const said = 'pointId' in change
        ? { words: t('structure.movePointNested', { point: outlinePointText(after, change.gap.parentId) }),
          canGoBack: (now: ReadonlySet<string>) => canPromoteOutlineSubPoint(change.gap.parentId, now) }
        : { words: t('structure.moveSubPointPromoted', { section: getSectionLabel(t, change.gap.section) }),
          canGoBack: (now: ReadonlySet<string>) => Boolean(home) && canNestOutlinePoint(change.subPointId, home!.point.id, now) };
      const locksAtHandChange = { mark: lockedThoughtsMark(current.thoughts), edits: lockEdits.current };
      showHandMove(current, after);
      const capture = () => structureWriter.updateSermonOutline(sermonId, after, before, undefined,
        { apply: (base, _input, edit) => edit(base), projectLive: hand.projectLive });
      const writing = hand.opening ? hand.opening.then(capture) : capture();
      trackHandOrigin('pointId' in change ? change.pointId : change.subPointId, after, writing);
      void writing.then(() => {
        settleHandMove(true);
        if (!boardOpen.current) return;
        offerUndo(toast.success(said.words, { duration: UNDO_OFFER_MS,
          action: { label: t('structure.undo'), onClick: () => { void undoLevelChange(before, after, locksAtHandChange, said.canGoBack); } } }));
      }, () => { saveFailed(); settleHandMove(false); });
      return;
    }
    const locked = lockedOutlinePointIds(current.thoughts);
    let after: SermonOutline | undefined;
    let words: string;
    let canGoBack: (locked: ReadonlySet<string>) => boolean;
    if ('pointId' in change) {
      if (!canNestOutlinePoint(change.pointId, change.gap.parentId, locked)) { toast.info(t(TRANSLATION_KEYS.POINT_LOCKED)); return; }
      after = placeNestedPoint(before, change.pointId, change.gap);
      if (!after) return;
      words = t('structure.movePointNested', { point: outlinePointText(after, change.gap.parentId) });
      canGoBack = locked => canPromoteOutlineSubPoint(change.gap.parentId, locked);
    } else {
      const home = findSubPointParent(before, change.subPointId);
      if (!home) return;
      if (!canPromoteOutlineSubPoint(home.point.id, locked)) { toast.info(t(TRANSLATION_KEYS.POINT_LOCKED)); return; }
      after = placePromotedSubpoint(before, change.subPointId, change.gap);
      if (!after) return;
      words = t('structure.moveSubPointPromoted', { section: getSectionLabel(t, change.gap.section) });
      canGoBack = locked => canNestOutlinePoint(change.subPointId, home.point.id, locked);
    }
    const locksAtChange = { mark: lockedThoughtsMark(current.thoughts), edits: lockEdits.current };
    // An ordinary plan write carries the thoughts and sketches through the shared outline rule.
    void structureWriter.updateSermonOutline(sermonId, after, before).then(() => {
      if (!boardOpen.current) return;
      offerUndo(toast.success(words, { duration: UNDO_OFFER_MS,
        action: { label: t('structure.undo'), onClick: () => { void undoLevelChange(before, after, locksAtChange, canGoBack); } } }));
    }, saveFailed);
  };
  const nestPoint = (gap: OutlineSubpointGap) => {
    setMovingPointId(null);
    if (movingPointId) writeLevelChange({ pointId: movingPointId, gap });
  };
  const promoteSubPoint = (gap: OutlinePointGap) => {
    setMovingSubPointId(null);
    if (movingSubPointId) writeLevelChange({ subPointId: movingSubPointId, gap });
  };
  // A window chosen for a plan that is gone does not come back when a plan appears again.
  const planShown = Boolean(sermon?.outline);
  useEffect(() => { if (!planShown) { setMovingPointId(null); setMovingSubPointId(null); setMovingSketchId(null); } }, [planShown]);

  // A removed point can be put back whole — with the thoughts and sketches it held — while the page is open.
  const offerPointBack = (removed: RemovedOutlinePoint) => {
    if (!structureWriter.restoreOutlinePoint) return;
    offerUndo(toast.message(t('structure.pointDeleted', { point: removed.point.text }), { duration: UNDO_OFFER_MS, action: { label: t('structure.undo'), onClick: () => {
      if (heldByReview()) return;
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
    if (!removalsUnderWay.current.length || !shownOutline) return;
    const written = removalsUnderWay.current.filter(removed => !findPointSection(shownOutline, removed.point.id));
    if (!written.length) return;
    removalsUnderWay.current = removalsUnderWay.current.filter(removed => !written.includes(removed));
    written.forEach(offerPointBack);
  // eslint-disable-next-line react-hooks/exhaustive-deps -- the offer reads only refs and the writer
  }, [shownOutline]);
  const removePointAgain = (pointId: string) => {
    const current = shownSermon.current;
    if (!current || !structureWriter.changeOutlinePlan || heldByReview()) return;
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
      const gap = id && live?.outline && sketchGapFromMover(live.outline, live.scratch ?? [], id, place);
      if (id && gap) writeSketchMove(id, gap, 'hand');
      return;
    }
    if (!isOutlineKind(carried.kind)) { placeCarriedThought(carried, place); return; }
    if (heldByReview()) return;
    // The board stood still while the node was in the hand. Validate the opening level, locks and destination
    // against the current document before dispatching to the writers.
    const live = engine.sermon;
    if (!handOutline || !live) return;
    const shown = handOutline, now = outlineOrEmpty(live.outline);
    const source = outlineHandSource(shown, carried);
    const sameSource = (outline: SermonOutline) => equalValues(source, outlineHandSource(outline, carried));
    if (!source) return;
    const present = sameSource(now);
    const prior = pendingHandOrigins.current.get(carried.id);
    const opening = prior && sameSource(prior.outline) ? prior.capture : undefined;
    const pointLocked = () => toast.info(t(TRANSLATION_KEYS.POINT_LOCKED));
    const locked = lockedOutlinePointIds(live.thoughts);
    const wide = pointGapFromMover(shown, place, carried.id);

    if (wide && !source.parentId) {
      // Root-to-root carrying keeps the existing signed path, including its ordering against unseen root moves.
      if (!findPointSection(now, carried.id) || !isSectionVisible(wide.section)) return;
      if (!canMoveOutlinePoint(carried.id, live.thoughts)) { pointLocked(); return; }
      writePointMove(carried.id, wide, true, true);
      return;
    }
    if (!isSectionVisible(source.section) || (!present && !opening)) return;
    if (wide && source.parentId) {
      const parentId = source.parentId;
      const sameGap = (outline: SermonOutline) => equalValues(wide, pointGapFromMover(outline, place, carried.id));
      if (!isSectionVisible(wide.section) || !sameGap(now)) return;
      if (!canPromoteOutlineSubPoint(parentId, locked)) { pointLocked(); return; }
      const after = placePromotedSubpoint(shown, carried.id, wide);
      if (!after || (present && !placePromotedSubpoint(now, carried.id, wide))) return;
      writeLevelChange({ subPointId: carried.id, gap: wide }, {
        after, opening, projectLive: current => {
          const outline = outlineOrEmpty(current.outline);
          if (!sameSource(outline) || !sameGap(outline) || !canPromoteOutlineSubPoint(parentId, lockedOutlinePointIds(current.thoughts))) return;
          return placePromotedSubpoint(outline, carried.id, wide);
        },
      });
      return;
    }

    const inside = insideDropFromMover(shown, place, carried);
    if (!inside) return;
    const { gap, after } = inside;
    const section = findPointSection(shown, gap.parentId);
    const sameGap = (outline: SermonOutline) => findPointSection(outline, gap.parentId) === section
      && equalValues(gap, subPointGapFromMover(outline, place, carried.id));
    if (!section || !isSectionVisible(section)) return;
    if (source.parentId && !present) { saveFailed(); return; }
    if (!sameGap(now)) return;
    if (source.parentId) {
      if (!canMoveOutlineSubPoint(source.parentId, gap.parentId, live.thoughts)) { pointLocked(); return; }
      if (insideDropFromMover(now, place, carried)) writeSubPointMove(carried.id, gap, undefined, true);
      return;
    }
    if (!canNestOutlinePoint(carried.id, gap.parentId, locked)) { pointLocked(); return; }
    if (present && !insideDropFromMover(now, place, carried)) return;
    writeLevelChange({ pointId: carried.id, gap }, {
      after, opening, projectLive: current => {
        const outline = outlineOrEmpty(current.outline);
        if (!sameSource(outline) || !sameGap(outline) || !canNestOutlinePoint(carried.id, gap.parentId, lockedOutlinePointIds(current.thoughts))) return;
        return insideDropFromMover(outline, place, carried)?.after;
      },
    });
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
    return <div role="alert" className="space-y-3 p-4">
      <p className="text-red-500">{t('errors.fetchSermonStructureError')}</p>
      <div className="flex flex-wrap gap-2">
        <button type="button" onClick={retry} className="rounded-lg bg-blue-600 px-4 py-2 text-white">{t('buttons.retry')}</button>
        <TechnicalDetailsButton />
      </div>
    </div>;
  }

  if (!sermon) {
    return <div className="p-4">{isClient ? t('structure.sermonNotFound') : "Sermon not found"}</div>;
  }

  return (
    <ScriptureLinksInWindow writtenIn={sermonLanguage(sermon)} toBible={false}>
    {/* The notes filed on the «Наброски» board show under their points. */}
    <PlacedSketchesProvider notes={sermon.scratch} outline={sermon.outline} holdWhileEditing={holdBoardForSketch}
      onMoveSketch={showMoveCommands ? setMovingSketchId : undefined}>
    <div className="px-4 pb-4">
      {/* `empty:hidden`: a silent status leaves no margin behind. */}
      <div className="mb-4 empty:hidden">{syncStatus}</div>
      <div className={`w-full`}>
        {/* One calm toolbar: back + quiet title (left), section toggles + layout (right).
            The big gradient title was dropped — breadcrumbs already carry the sermon path. */}
        <div className="mb-6 flex flex-wrap items-center justify-between gap-x-4 gap-y-3">
          <div className="flex min-w-0 items-center gap-3">
            <Link
              href={`/sermons/${sermon.id}`}
              className="whitespace-nowrap text-sm text-gray-500 transition-colors hover:text-gray-700 dark:text-gray-400 dark:hover:text-gray-200"
            >
              {t('structure.backToSermon')}
            </Link>
            <span className="hidden h-4 w-px bg-gray-200 dark:bg-gray-700 sm:block" aria-hidden="true" />
            <h1 className="min-w-0 truncate text-base font-semibold text-gray-800 dark:text-gray-100 md:text-lg">
              <span className={`font-normal ${NEUTRAL_CAPTION}`}>{t('structure.title')} </span>
              <ScriptureText text={sermon.title} />
            </h1>
          </div>

          <div className="flex items-center gap-2">
            <SectionVisibilityPills visibleSections={visibleSections} onToggle={section => changeBoardView(() => toggleSection(section))} />
            {/* Layout toggle (vertical/horizontal) — for 2+ columns (a pair can stack too); hidden on mobile */}
            {showLayoutToggle(visibleSections.length) && (
              <>
                <span className="mx-1 hidden h-5 w-px bg-gray-200 dark:bg-gray-700 md:block" aria-hidden="true" />
                <button
                  onClick={handleToggleLayout}
                  title={isVerticalLayout ? t('structure.switchToHorizontalLayout', { defaultValue: 'Switch to horizontal layout' }) : t('structure.switchToVerticalLayout', { defaultValue: 'Switch to vertical layout' })}
                  className="hidden items-center gap-1.5 rounded-full border border-gray-200 px-3 py-1 text-sm font-medium text-gray-500 transition-colors hover:bg-gray-50 hover:text-gray-700 dark:border-gray-700 dark:text-gray-400 dark:hover:bg-gray-800/40 dark:hover:text-gray-200 md:inline-flex"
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
            {!readOnly && <PlanCommands sermon={sermon} disabled={isDiffModeActive} />}
          </div>
        </div>

        {thoughtHistory}
        {readOnly ? <StructureReadOnlyBoard
          containers={containers}
          outlinePoints={outlinePoints}
          sections={visibleSections}
          titles={columnTitles}
          headerColors={requiredTagColors}
          isVerticalLayout={isVerticalLayout}
        /> : <MoverBoard onPlace={placeCarried} onLift={liftCarried} onEnd={endCarried}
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
        {editingItem && !readOnly && (
          <EngineThoughtModal key={editingItem.id} sermonId={sermonId}
            thoughtId={addingThoughtToSection ? undefined : editingItem.id}
            initialOutlinePointId={addingThoughtToSection ? editingItem.outlinePointId ?? undefined : undefined}
            boardSection={normalizeVisualSectionKey(addingThoughtToSection ?? Object.keys(containers).find(section =>
              containers[section].some(item => item.id === editingItem.id))) ?? 'ambiguous'}
            allowedTags={allowedTags} onClose={handleCloseEdit} />
        )}
      </div>
      {confirmDialog}
      {movingPointId && sermon?.outline && (
        <MovePointDialog outline={sermon.outline} pointId={movingPointId} lockedPointIds={lockedOutlinePointIds(sermon.thoughts)}
          onMove={movePoint} onNest={nestPoint} onClose={() => setMovingPointId(null)} />
      )}
      {movingSubPointId && sermon?.outline && (
        <MoveSubPointDialog outline={sermon.outline} subPointId={movingSubPointId} lockedPointIds={lockedOutlinePointIds(sermon.thoughts)}
          onMove={moveSubPoint} onPromote={promoteSubPoint} onClose={() => setMovingSubPointId(null)} />
      )}
      {movingSketchId && sermon.outline && (
        <MoveSketchDialog outline={sermon.outline} notes={sermon.scratch ?? []} sketchId={movingSketchId}
          lockedPointIds={lockedOutlinePointIds(sermon.thoughts)} onMove={moveSketch} onClose={() => setMovingSketchId(null)} />
      )}
    </div>
    </PlacedSketchesProvider>
    </ScriptureLinksInWindow>
  );
}
