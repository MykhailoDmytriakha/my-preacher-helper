"use client";

import { useIsRestoring } from "@tanstack/react-query";
import { useRouter, useSearchParams } from "next/navigation";
import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";

import { WithoutScriptureLinks } from "@/components/bible/ScriptureLinks";
import { ScriptureLinksInWindow } from "@/components/bible/VerseWindow";
import PlanMarkdown from "@/components/plan/PlanMarkdown";
import { usePlanVolume } from "@/components/plan/planVolume";
import { OutlineWriteRecovery } from '@/components/sermon/OutlineWriteRecovery';
import { structureChoicePending } from '@/components/sermon/structureChoicePending';
import { Button } from "@/components/ui/Button";
import { useEditorValues } from '@/components/ui/useEditorValue';
import { DataDocumentProvider, useDataEngine } from '@/data-engine/react.client';
import { useAiUsage } from "@/hooks/useAiUsage";
import { useOnlineStatus } from "@/hooks/useOnlineStatus";
import { useRouteId } from "@/hooks/useRouteId";
import { useWayInOnce, type WayIn } from "@/hooks/useWayInOnce";
import { SermonPoint, Sermon, Thought } from "@/models/models";
import { TimerPhase } from "@/types/TimerState";
import { sayFailure, type FailureWords } from '@/utils/actionFailureMessage';
import { debugLog } from "@/utils/debugMode";
import { sermonLanguage } from "@/utils/documentLanguage";
import { getExportContent as buildThoughtExportContent } from "@/utils/exportContent";
import { normalizePlanArrows } from "@/utils/markdownUtils";
import { PAGE_SIDE } from '@/utils/phoneWidth';
import { planMarkdownToPlainText } from "@/utils/planHierarchy";
import { liveNodeIds, mergeStoredPlanText, mergeStoredSavedFlags, readPlanText, renderPlanForReading, renderPlanWithFallback } from "@/utils/planText";
import { persistedWrite, refusedWrite, type WriteSubmission } from '@/utils/recoverableWrite';
import { hasPlan } from "@/utils/sermonPlanAccess";
import { getVisualOrderedThoughtsForOutlinePoint } from "@/utils/sermonVisualOrder";
import { SERMON_SECTION_COLORS } from "@/utils/themeColors";
import { preachableThoughts } from "@/utils/thoughtsForPreaching";
import { addressWithout } from "@/utils/urlUtils";
import { writeFailureTranslationKey } from '@/utils/writeRecovery';
import { useTranslation } from "@locales/useTranslation";

import { useEngineSermonSource } from "../hooks/useEngineSermonSource";

import {
  TRANSLATION_KEYS,
  TRANSLATION_SECTIONS_CONCLUSION,
  TRANSLATION_SECTIONS_MAIN,
} from "./constants";
import { copyFormattedFromElement } from "./copyFormattedFromElement";
import { mergeOrphans, OrphanedPlanText, orphanedCells } from "./OrphanedPlanText";
import { PlanCellDocument } from "./PlanCellEditor";
import { savedPlanCells, showDirtyPlanCells, showPlanCellDrafts } from './planDraftCheckpoint';
import PlanImmersiveView from "./PlanImmersiveView";
import PlanMainLayout, { type PlanPointEdits, type PlanPointTexts } from "./PlanMainLayout";
import { PlanModeHistory, PlanModeStatus, usePlanRecovery, type PlanRecovery } from './PlanModeStatus';
import { planNodesForPoint } from "./planNodes";
import { buildPlanOutlineLookup, getPointFromLookup, getPointSectionFromLookup } from "./planOutlineLookup";
import PlanOverlayPortal from "./PlanOverlayPortal";
import PlanPageHeader from "./PlanPageHeader";
import PlanPreachingView from "./PlanPreachingView";
import { assessPlanReadiness, type PlanReadinessIssue } from "./planReadiness";
import { usePlanTextBaseline } from "./planTextBaseline";
import { PlanWriterContext, usePlanWriter } from "./planWriter";
import useCopyFormattedContent from "./useCopyFormattedContent";
import { useEnginePlanWriter } from "./useEnginePlanWriter";
import { useOutlineWrite } from "./useOutlineWrite";
import usePairedPlanCardHeights from "./usePairedPlanCardHeights";
import { usePendingPlanCells } from "./usePendingPlanCells";
import usePlanActions from "./usePlanActions";
import { usePlanDraftSources } from "./usePlanDraftSources";
import { editPlaceKey, newRound, usePlanEdits } from "./usePlanEdits";
import { usePlanPointVersions } from "./usePlanPointVersions";
import usePlanTextDraft from "./usePlanTextDraft";
import usePlanViewMode, { usePlanScreenOnCopy } from "./usePlanViewMode";
import { useSettledPlanCells } from './useSettledPlanCells';

import type {
  PlanTimerState,
  SermonSectionKey,
} from "./types";

type ExportContentOptions = { includeTags?: boolean; type?: "thoughts" | "plan" };


const LoadingSpinner = ({ size = "medium", className = "" }: { size?: "small" | "medium" | "large", className?: string }) => {
  const sizeClasses = {
    small: "w-4 h-4",
    medium: "w-6 h-6",
    large: "w-10 h-10"
  };

  return (
    <div className={`inline-block animate-spin rounded-full border-2 border-solid border-gray-300 border-t-blue-600 ${sizeClasses[size]} ${className}`}></div>
  );
};

/**
 * The engine reads this sermon from its document and writes through the engine plan writer;
 * the screen itself is the same (see planWriter.ts).
 */
export default function PlanPage() {
  const sermonId = useRouteId();
  return sermonId
    ? <DataDocumentProvider resource={{ collection: 'sermons', id: sermonId }} options={{ readOnlyCopy: true }}><EnginePlanPage sermonId={sermonId} /></DataDocumentProvider>
    : null;
}

function EnginePlanPage({ sermonId }: { sermonId: string }) {
  const { owner } = useDataEngine();
  const source = useEngineSermonSource(sermonId);
  const { writer, outlineRecovery } = useEnginePlanWriter(sermonId, owner);
  const { document } = source;
  const recovery = usePlanRecovery(document);
  // The read-only screen stands where the separate reader stood, as its own tree — except while preaching
  // (`usePlanScreenOnCopy`). It offers nothing the copy could not keep; why is said once, for the app, by DeviceStorageNotice.
  const onCopy = usePlanScreenOnCopy(document.readOnly);
  // The address's way in is held here, above the copy and the editor: the copy giving way is not a new arrival.
  const wayIn = useWayInOnce();
  return <OutlineWriteRecovery key={`${owner}:${sermonId}`} owner={owner} sermonId={sermonId} {...outlineRecovery}><PlanWriterContext.Provider value={writer}>
    <PlanModeStatus document={document} recovery={recovery} />
    <PlanCellDocument.Provider value={document}>
      <PlanPageContent key={onCopy ? 'copy' : 'editor'} source={source} recovery={recovery} readOnly={onCopy} wayIn={wayIn} />
    </PlanCellDocument.Provider>
  </PlanWriterContext.Provider></OutlineWriteRecovery>;
}

type SermonSource = ReturnType<typeof useEngineSermonSource>;

function PlanPageContent({ source, recovery, readOnly = false, wayIn }: {
  source: SermonSource; recovery: PlanRecovery; readOnly?: boolean; wayIn: WayIn;
}) {
  const { t } = useTranslation();
  const planWriter = usePlanWriter();
  const noContentText = t(TRANSLATION_KEYS.NO_CONTENT);
  const sermonId = useRouteId();
  const router = useRouter();
  const searchParams = useSearchParams();

  const {
    mode: planViewMode,
    openOverlay: handleOpenPlanOverlay,
    overlayReturnFocus,
    openImmersive: handleOpenPlanImmersive,
    openPreaching: handleOpenPlanPreaching,
    openPreachingByThoughts: handleOpenPreachingByThoughts,
    close: handleClosePlanView,
    isOverlay: isPlanOverlay,
    isImmersive: isPlanImmersive,
    isPreaching: isPlanPreaching,
    isByThoughts: isPreachingByThoughts,
  } = usePlanViewMode();

  // Handle switching to structure view
  const handleSwitchToStructure = useCallback(() => {
    router.push(`/sermons/${encodeURIComponent(sermonId)}/structure`);
  }, [sermonId, router]);

  const isOnline = useOnlineStatus();
  const { aiBlocked, refresh: refreshAiUsage } = useAiUsage();
  const { sermon, loading: isLoadingRaw, error: sermonError } = source;
  /** What the server held for each plan cell when this screen took it — see `planTextBaseline.ts`. */
  const planTextBaseline = usePlanTextBaseline(sermon?.id);
  const confirmedRevision = source.document.confirmed?.metadata?.revision;

  const sermonRef = useRef<Sermon | null>(sermon);
  const thoughtSaveVersionRef = useRef<Record<string, number>>({});
  const latestThoughtDraftsRef = useRef<Record<string, Thought>>({});
  /** Per thought: the value this screen opened with, then whatever a save confirmed. */
  const thoughtBaselinesRef = useRef<Record<string, Thought>>({});
  const isRestoring = useIsRestoring();
  const isLoading = isLoadingRaw || isRestoring;
  const [error, setError] = useState<FailureWords | null>(null);

  // Generated content by outline point ID
  const { value: bufferedCells, act: setGeneratedContent, observe: observeGeneratedContent, userActionValues, foreignValuesBeforeAction } = useEditorValues();
  const ownedCells = source.document.state?.checkpoint.planCellDrafts;
  const generatedContent = useMemo(() => showPlanCellDrafts(bufferedCells, ownedCells), [bufferedCells, ownedCells]);

  /**
   * The text as it is RIGHT NOW.
   *
   * `handlePlanPointSaved` is a callback: it closes over `generatedContent` as it was when
   * the callback was built. Comparing against that closure compared the sent text with
   * ITSELF, so a cell typed into while the request was in flight was still declared saved —
   * and the seeding effect then replaced what was on screen with the older, saved value.
   * A ref is the only thing here that can answer "what does it say now".
   */
  const generatedContentRef = useRef<Record<string, string>>({});
  useEffect(() => {
    generatedContentRef.current = generatedContent;
  }, [generatedContent]);
  // Currently generating outline point IDs. Multiple point generations can run in parallel.
  const [generatingIds, setGeneratingIds] = useState<Record<string, boolean>>({});

  // Style for plan generation
  const planVolume = usePlanVolume();

  // The names of the points are written here too, and wait while a question about the structure is open.
  const { renamePoint, renameSubPoint } = useOutlineWrite(sermon?.id, sermonRef, t);
  const pointNames = { held: structureChoicePending(source.document), renamePoint, renameSubPoint };

  // State to hold the combined generated content for each section
  /**
   * The document, DERIVED from the structure and whatever text is on screen right now.
   *
   * It used to be its own state, updated by hand after every edit and seeded from a stored
   * string — three copies of one truth that had to be marched in step. Deriving it means
   * "what is shown" and "what is stored" cannot disagree, because there is only one of them.
   */

  const planOverlayContentRef = useRef<HTMLDivElement | null>(null);
  const immersiveContentRef = useRef<HTMLDivElement | null>(null);
  const {
    status: overlayCopyStatus,
    runCopy: runOverlayCopy,
    resetToIdle: resetOverlayCopyStatus,
  } = useCopyFormattedContent({ t });
  const {
    status: immersiveCopyStatus,
    runCopy: runImmersiveCopy,
    resetToIdle: resetImmersiveCopyStatus,
  } = useCopyFormattedContent({ t });

  // Track saved outline points
  const [savedSermonPoints, setSavedSermonPoints] = useState<Record<string, boolean>>({});

  // Track which content has been modified since last save
  const [bufferedEdits, setModifiedContent] = useState<Record<string, boolean>>({});
  const checkpoint = source.document.state?.checkpoint;
  const modifiedContent = useMemo(() => showDirtyPlanCells(bufferedEdits, checkpoint), [bufferedEdits, checkpoint]);
  const showSettled = useCallback((cells: Record<string, string>) => {
    observeGeneratedContent(previous => ({ ...previous, ...cells }));
    setModifiedContent(previous => ({ ...previous, ...Object.fromEntries(Object.keys(cells).map(id => [id, false])) }));
  }, [observeGeneratedContent]);
  useSettledPlanCells(source.document.state, showSettled);

  /** Cells whose write sits in the offline queue — see `usePendingPlanCells`. */
  const pendingPlanCells = usePendingPlanCells(sermon);
  /** Nodes the outline still has — a recovered draft for anything else has nowhere to show. */
  const livePlanNodes = useMemo(() => liveNodeIds(sermon?.outline), [sermon?.outline]);

  // Present retained copies without adding a writer beside the document session.
  const planDraft = usePlanTextDraft({
    uid: sermon?.userId,
    sermonId: sermon?.id,
    liveNodeIds: livePlanNodes,
    frozen: readOnly,
    backupAuthority: source.document,
  });
  /** Unsaved cells the person let go after seeing them (their node was removed elsewhere). */
  const discardPlanCells = useCallback((nodeIds: string[]) => {
    const dropped = new Set(nodeIds);
    const keep = <T,>(previous: Record<string, T>) => Object.fromEntries(Object.entries(previous).filter(([nodeId]) => !dropped.has(nodeId)));
    setGeneratedContent(keep);
    setModifiedContent(keep);
    void planWriter.discardPlanText?.(nodeIds).catch(() => toast.error(t('errors.failedToSavePoint')));
  }, [planWriter, setGeneratedContent, t]);
  // Add state to track which outline points are in edit mode
  const [editModePoints, setEditModePoints] = useState<Record<string, boolean>>({});
  const cellsOfPoint = (outlinePointId: string) => {
    const point = getPointFromLookup(outlineLookup, outlinePointId);
    return point ? planNodesForPoint(point).map((node) => node.id) : [];
  };
  const isWritingPoint = (outlinePointId: string) => cellsOfPoint(outlinePointId).some((nodeId) => editModePoints[nodeId]);

  // A reference in the plan, or its verse, opens over the plan. The window offers the Bible page only
  // while no point is open for editing: its words are not saved anywhere yet, and leaving would lose them.
  // Only cells the outline still has: a sub-point removed while open has no words left to lose.
  const editingPoint = Object.entries(editModePoints).some(([nodeId, open]) => open && livePlanNodes.has(nodeId));

  const [modalSermonPointId, setModalSermonPointId] = useState<string | null>(null);


  // Refs for section auto-scroll - unique for main layout
  const introductionSectionRef = useRef<HTMLDivElement>(null);
  const mainSectionRef = useRef<HTMLDivElement>(null);
  const conclusionSectionRef = useRef<HTMLDivElement>(null);

  // Preaching timer state
  const [preachingDuration, setPreachingDuration] = useState<number | null>(null);

  const [preachingTimerState, setPreachingTimerState] = useState<PlanTimerState | null>(null);
  const outlineLookup = useMemo(
    () => buildPlanOutlineLookup(sermon),
    [sermon]
  );
  const getSectionByPointId = useCallback((outlinePointId: string): SermonSectionKey | null => {
    return getPointSectionFromLookup(outlineLookup, outlinePointId);
  }, [outlineLookup]);

  /**
   * THOUGHTS THAT WILL NOT APPEAR ON THIS SCREEN.
   *
   * A thought with no outline point belongs to no card here, so writing the plan while
   * some are still loose means quietly leaving them behind. That is a real hazard and it
   * is what the old guard was protecting — but the guard protected it by refusing to open
   * the screen at all, which also blocked the case it was never about: building a plan BY
   * HAND, with few thoughts or none.
   *
   * So the wall became a notice. The loose thoughts are counted out loud with one way to
   * go sort them, and the plan itself stays open and editable.
   */
  const unassignedThoughts = useMemo(
    () => (sermon?.thoughts ?? []).filter((thought) => !thought.outlinePointId),
    [sermon]
  );
  const [unassignedNoticeDismissed, setUnassignedNoticeDismissed] = useState(false);
  /**
   * A dismissal belongs to the sermon it was made on AND to the count it was made at.
   * Sorting some thoughts and leaving others behind must not stay hidden under an old
   * "got it" — the number on screen would then describe a state nobody acknowledged.
   */
  useEffect(() => {
    setUnassignedNoticeDismissed(false);
  }, [sermonId, unassignedThoughts.length]);

  useEffect(() => {
    sermonRef.current = sermon;
  }, [sermon]);

  useEffect(() => {
    thoughtSaveVersionRef.current = {};
    latestThoughtDraftsRef.current = {};
    // A baseline belongs to ONE sermon: carried across, it would describe a thought
    // this screen never opened.
    thoughtBaselinesRef.current = {};
  }, [sermonId]);

  const {
    registerPairRef,
    syncPairHeights,
    syncPairHeightsByPointId,
  } = usePairedPlanCardHeights({
    outline: sermon?.outline,
    getSectionByPointId,
  });

  const handleTimerStateChange = useCallback((timerState: PlanTimerState) => {
    // Helper function to format time
    const formatTime = (seconds: number): string => {
      const mins = Math.floor(Math.abs(seconds) / 60);
      const secs = Math.abs(seconds) % 60;
      const sign = seconds < 0 ? '-' : '';
      return `${sign}${mins.toString().padStart(2, '0')}:${secs.toString().padStart(2, '0')}`;
    };

    // Calculate progress for all phases in one place for consolidated logging
    const totalProgress = timerState.totalProgress;

    // Calculate progress percentages for each phase using per-phase progress
    const getPhaseProgressPercent = (phase: TimerPhase): number => {
      const byPhase = timerState.phaseProgressByPhase;
      const value = phase === 'introduction'
        ? byPhase.introduction
        : phase === 'main'
          ? byPhase.main
          : byPhase.conclusion;
      return Math.min(Math.max(value, 0), 1) * 100;
    };

    const introProgress = getPhaseProgressPercent('introduction');
    const mainProgress = getPhaseProgressPercent('main');
    const conclusionProgress = getPhaseProgressPercent('conclusion');

    // Consolidated log showing all phases progress and current timer time
    debugLog(`[TIMER] Phase:${timerState.currentPhase} | Intro:${introProgress.toFixed(1)}% | Main:${mainProgress.toFixed(1)}% | Conclusion:${conclusionProgress.toFixed(1)}% | Time:${formatTime(timerState.timeRemaining)} | Total:${(totalProgress * 100).toFixed(1)}%`);

    // Only update state if values actually changed to prevent infinite re-renders
    setPreachingTimerState(prevState => {
      // If this is the first state update (prevState is null), always set the new state
      if (prevState === null) {
        return timerState;
      }

      // Compare values to prevent unnecessary updates
      if (
        prevState.currentPhase === timerState.currentPhase &&
        prevState.phaseProgress === timerState.phaseProgress &&
        prevState.totalProgress === timerState.totalProgress &&
        prevState.phaseProgressByPhase.introduction === timerState.phaseProgressByPhase.introduction &&
        prevState.phaseProgressByPhase.main === timerState.phaseProgressByPhase.main &&
        prevState.phaseProgressByPhase.conclusion === timerState.phaseProgressByPhase.conclusion &&
        prevState.timeRemaining === timerState.timeRemaining &&
        prevState.isFinished === timerState.isFinished &&
        prevState.phaseDurations?.introduction === timerState.phaseDurations?.introduction &&
        prevState.phaseDurations?.main === timerState.phaseDurations?.main &&
        prevState.phaseDurations?.conclusion === timerState.phaseDurations?.conclusion
      ) {
        return prevState; // No change, return previous state
      }
      return timerState; // Values changed, update state
    });
  }, []);

  useEffect(() => {
    if (!isPlanOverlay) {
      resetOverlayCopyStatus();
    }
  }, [isPlanOverlay, resetOverlayCopyStatus]);

  useEffect(() => {
    if (!isPlanImmersive) {
      resetImmersiveCopyStatus();
    }
  }, [isPlanImmersive, resetImmersiveCopyStatus]);

  // Auto-scroll to section based on URL parameter — once on arrival: the sermon changing under it (a save, the server's
  // answer) never sends the person back (BUG-20261027-plan-scrolls-back-to-section).
  useLayoutEffect(() => {
    const sectionParam = searchParams.get('section');
    const wayInKey = sectionParam ? `${sermonId}:${sectionParam}` : null;

    if (wayIn.arriving(wayInKey) && sectionParam && wayInKey && sermon) {
      const scrollToSection = () => {
        if (wayIn.isTaken(wayInKey)) return;
        // Try refs first (for main layout)
        let targetElement = (() => {
          switch (sectionParam) {
            case 'introduction':
              return introductionSectionRef.current;
            case 'main':
              return mainSectionRef.current;
            case 'conclusion':
              return conclusionSectionRef.current;
            default:
              return null;
          }
        })();

        // Fallback to data attributes (works for all layouts)
        if (!targetElement && typeof document !== 'undefined') {
          targetElement = document.querySelector(`[data-section="${sectionParam}"]`) as HTMLDivElement;
        }

        if (targetElement) {
          wayIn.take(wayInKey);
          targetElement.scrollIntoView({
            behavior: 'smooth',
            block: 'start'
          });
        }
      };

      // Wait for DOM to be fully rendered — and let it go when the address or the page moves on first: Back within
      // the wait went to the section left (Codex review, 2026-10-27).
      let timer: ReturnType<typeof setTimeout> | undefined;
      const frame = requestAnimationFrame(() => {
        timer = setTimeout(scrollToSection, 150);
      });
      return () => {
        cancelAnimationFrame(frame);
        if (timer !== undefined) clearTimeout(timer);
      };
    }
    return undefined;
  }, [searchParams, sermon, sermonId, wayIn, introductionSectionRef, mainSectionRef, conclusionSectionRef]);

  useEffect(() => {
    if (isLoading) return;

    if (sermonError && isOnline) {
      setError({ key: "errors.failedToLoadSermon" });
      return;
    }

    if (!sermon && isOnline) {
      setError({ key: "errors.sermonNotFound" });
      return;
    }

    setError(null);
  }, [isLoading, sermon, sermonError, isOnline]);

  /**
   * Seed the editor from stored text — understanding BOTH shapes.
   *
   * `readPlanText` returns the new `planText` map when it is there and falls back to the
   * old per-section cells otherwise, which is what lets this code ship while production and
   * local still share one database and sermons are still in the old shape.
   *
   * The assembled document is no longer seeded from storage: it is rebuilt below from
   * structure plus text, so it cannot be a stale copy of anything.
   */
  useEffect(() => {
    if (!sermon) return;

    // Storage has spoken, so record what it holds for every cell nobody is typing into —
    // that is what the next save is judged against (`planTextBaseline.ts`). A cell whose write
    // is still QUEUED is skipped too: its text is mirrored into the sermon so the screen keeps
    // showing it, and adopting that mirror would vouch for words no server has seen.
    const queuedCells = pendingPlanCells.refresh();
    planTextBaseline.adopt(
      sermon,
      (nodeId) => Boolean(modifiedContent[nodeId]) || queuedCells.has(nodeId),
      confirmedRevision,
    );

    const storedText = readPlanText(sermon);

    /**
     * STORAGE WINS EXCEPT WHERE SOMETHING IS BEING TYPED.
     *
     * Laying the screen's value over storage unconditionally (`{...stored, ...prev}`) meant
     * a refresh could never bring anything in: text saved on the phone arrived in `sermon`
     * and was immediately covered by the laptop's older copy, including for cards nobody
     * had touched. Only a cell with unsaved edits may outrank what storage holds, and a cell
     * storage no longer holds leaves the screen — the rule both plan editors share
     * (`mergeStoredPlanText`). A queued cell needs no keeping here: its text is mirrored into the
     * sermon, and keeping the screen's copy instead would hold a copy for reading over it.
     */
    const keepScreen = (nodeId: string) => Boolean(modifiedContent[nodeId]);
    observeGeneratedContent((prev) => mergeStoredPlanText(prev, storedText, keepScreen));
    setSavedSermonPoints((prev) => mergeStoredSavedFlags(prev, storedText, keepScreen));
  }, [confirmedRevision, sermon, modifiedContent, pendingPlanCells, planTextBaseline, observeGeneratedContent]);

  // Get thoughts for a specific outline point
  const getThoughtsForSermonPoint = useCallback((outlinePointId: string): Thought[] => {
    if (!sermon) return [];
    return getVisualOrderedThoughtsForOutlinePoint(sermon, outlinePointId);
  }, [sermon]);

  /**
   * On a copy for reading the text comes straight from the document, as the reader drew it: the
   * editor's cells are merged over time and would keep text a newer copy no longer has.
   */
  const storedText = useMemo(() => readPlanText(sermon), [sermon]);
  const savedText = useMemo(() => savedPlanCells(storedText, checkpoint), [storedText, checkpoint]);
  /**
   * What the server holds for each cell, read as the screen reads it: a cell never moved to `planText` still shows its
   * older stored text, so an answer that empties it is not confirmed until the server holds the empty cell.
   */
  const confirmedSermon = source.document.confirmed?.value as unknown as Sermon | undefined;
  const confirmedPlanText = useMemo(() => confirmedSermon && readPlanText(confirmedSermon), [confirmedSermon]);
  const shownContent = readOnly ? storedText : generatedContent;

  // Update section outline deterministically from ordered points + point-content map.
  const combinedPlan = useMemo(
    () => renderPlanForReading(sermon, shownContent),
    [sermon, shownContent]
  );

  /**
   * Kept as a no-op seam: the layout still announces an edit so heights can re-sync, but
   * the document itself needs no updating — it is derived above.
   */
  const updateCombinedPlan = useCallback((
    _outlinePointId: string,
    _content: string,
    _section: SermonSectionKey
  ) => undefined, []);

  /** The answer arrives laid into the point's own cell and its sub-points' cells; each one is now unsaved. */
  const handlePlanPointGenerated = (params: {
    outlinePointId: string;
    cells: Record<string, string>;
    section: SermonSectionKey;
  }) => {
    const { outlinePointId, cells, section } = params;

    setGeneratedContent((prev) => ({ ...prev, ...cells }));
    // Their save may be answered before the next render: what it compares with is what the point holds from now on.
    generatedContentRef.current = { ...generatedContentRef.current, ...cells };
    setModifiedContent((prev) => ({
      ...prev,
      ...Object.fromEntries(Object.keys(cells).map((nodeId) => [nodeId, true])),
    }));
    Object.entries(cells).forEach(([nodeId, text]) => updateCombinedPlan(nodeId, text, section));
    syncPairHeights(section, outlinePointId);
  };

  const handlePlanPointSaved = useCallback(async (params: {
    outlinePointId: string;
    savedNodeIds: string[];
    section: SermonSectionKey;
    /** Exactly what was written, so text typed mid-flight is not declared saved. */
    sentText?: Record<string, string>;
  }) => {
    const { savedNodeIds, section: _section, sentText } = params;

    /**
     * Only the cells whose text still matches what was SENT are settled.
     *
     * A save takes a moment and people keep typing while it flies. Marking a node saved on
     * the answer alone declared text that never left the browser — and the next departure
     * then left without it, because nothing looked unsaved. The hand-written screen already
     * guards this in `settle`; this is the same guard on the generated path.
     */
    const settled = savedNodeIds.filter(
      (nodeId) => (generatedContentRef.current[nodeId] ?? "") === (sentText?.[nodeId] ?? "")
    );

    setSavedSermonPoints((prev) => ({
      ...prev,
      ...Object.fromEntries(settled.map((nodeId) => [nodeId, true])),
    }));
    setModifiedContent((prev) => ({
      ...prev,
      ...Object.fromEntries(settled.map((nodeId) => [nodeId, false])),
    }));

    // The engine writer laid the saved text into the document, which is what the screen renders;
    // cells whose write is still queued keep their baseline (`usePendingPlanCells`).
    pendingPlanCells.refresh();
  }, [pendingPlanCells]);

  const {
    generateSermonPointContent,
    answeredEdits,
    answerOffers,
    detachedAnswers,
    laidAnswers,
    unfinishedResults,
    waitingPointIds,
    recoverPointResult,
    dismissFailure,
    takeText,
    layText,
    saveSermonPoint,
  } = usePlanActions({
    sermon,
    planVolume,
    outlineLookup,
    generatedContent,
    confirmedPlanText,
    t,
    setGeneratingIds,
    cellAuthoringVersion: planDraft.cellAuthoringVersion,
    isWriting: isWritingPoint,
    onGenerated: handlePlanPointGenerated,
    onSaved: handlePlanPointSaved,
    onAiSuccess: refreshAiUsage,
    aiBlocked,
    planTextBaseline,
  });

  /**
   * EVERY TEXT THAT IS NOT IN THE PLAN STANDS IN ITS OWN POINT — an answer of the AI nobody has taken and words left on
   * this device alike are versions of the point's text, turned over in the order they were made (`planVersions.ts`). On a
   * copy for reading they wait where they are: taking one would mark cells unsaved that cannot be saved.
   */
  const deviceTexts = usePlanDraftSources({
    owner: sermon?.userId, sermonId, outline: sermon?.outline, confirmed: confirmedPlanText, recovery, legacy: planDraft, enabled: !readOnly,
  });
  const [editsPointId, setEditsPointId] = useState<string | null>(null);
  const planEdits = usePlanEdits({ userId: sermon?.userId, sermonId, answered: answeredEdits, active: !readOnly });
  const { versions, actions: versionActions, question: versionQuestion } = usePlanPointVersions({
    sermonId, revision: confirmedRevision, sources: readOnly ? [] : [...answerOffers, ...deviceTexts.sources, ...planEdits.sources], laid: readOnly ? undefined : laidAnswers,
    saved: savedText, visible: generatedContent, cellsOf: cellsOfPoint, isWriting: isWritingPoint,
    isUnsaved: (nodeId) => Boolean(modifiedContent[nodeId]),
    take: (outlinePointId, cells) => takeText(outlinePointId, cells, "plan.pointSaved"), lay: layText,
    setWriting: (nodeIds, writing) => setEditModePoints((previous) => ({ ...previous, ...Object.fromEntries(nodeIds.map((nodeId) => [nodeId, writing])) })),
  });
  const pointTexts: PlanPointTexts = {
    versions, actions: versionActions, requests: unfinishedResults, waiting: waitingPointIds,
    checkRequest: recoverPointResult, dismissRequest: dismissFailure, refit: syncPairHeightsByPointId,
  };
  /** The round whose plan he went back to, by point, until the next one. */
  const [chosenRounds, setChosenRounds] = useState<Record<string, string | undefined>>({});
  const [unsentEdits, setUnsentEdits] = useState<Record<string, string>>({});
  const unsentTaken = useCallback((pointId: string) => {
    setUnsentEdits(({ [pointId]: _taken, ...others }) => others);
    dismissFailureRef.current(pointId);
  }, []);
  const dismissFailureRef = useRef(dismissFailure);
  dismissFailureRef.current = dismissFailure;
  const pointEdits: PlanPointEdits = {
    openId: editsPointId, all: planEdits.edits, unsent: {
      // Left by a request that failed after he had gone: its words wait in the record of the request.
      ...Object.fromEntries(Object.entries(unfinishedResults).flatMap(([pointId, result]) => (result.kind === 'failed' && result.edit ? [[pointId, result.edit.round.text]] : []))),
      ...unsentEdits,
    }, unsentTaken,
    open: (pointId) => {
      // The window shows the text as it reads; words typed in an open cell stay in it, unsaved.
      setEditModePoints((previous) => ({ ...previous, ...Object.fromEntries(cellsOfPoint(pointId).map((nodeId) => [nodeId, false])) }));
      setEditsPointId(pointId);
    },
    close: () => setEditsPointId(null),
    ready: planEdits.ready,
    send: async (pointId, shown, said, taken) => {
      let kept = false;
      setChosenRounds((previous) => ({ ...previous, [pointId]: undefined }));
      const answered = await generateSermonPointContent(pointId, newRound(planEdits.edits, pointId, shown, said, chosenRounds[pointId]), () => { kept = true; taken(); });
      // Not taken, the words never left the field.
      if (!answered && kept) setUnsentEdits((previous) => ({ ...previous, [pointId]: said }));
      return answered;
    },
    chosen: chosenRounds,
    goTo: (pointId, place) => {
      setChosenRounds((previous) => ({ ...previous, [pointId]: place.which === 'after' ? place.id : undefined }));
      const offered = place.which === 'after' && answerOffers.some(({ id }) => id === place.id);
      if (!offered) planEdits.revive(pointId, place);
      versionActions.goToSource(pointId, offered ? place.id : editPlaceKey(place));
    },
  };
  /** Unsaved text whose card is gone — typed here, left by an earlier session or answered by the AI — kept in sight. */
  const planOrphans = mergeOrphans(orphanedCells(generatedContent, modifiedContent, livePlanNodes),
    [...(readOnly ? planDraft.orphaned : deviceTexts.orphaned), ...detachedAnswers]);

  // «Сохранить» settles the person where they are: `?section=` — the way in, taken — leaves the address with no
  // navigation, so nothing moves or blinks (the owner, 2026-10-27).
  const saveSermonPointHere = useCallback((...args: Parameters<typeof saveSermonPoint>) => {
    const settled = addressWithout(window.location.href, 'section');
    // No state of our own: Next keeps its router's and reads the new address into useSearchParams — its own state passed
    // back made it skip the sync, and the next view change brought `section` back (Codex review, 2026-10-27).
    if (settled) window.history.replaceState(null, '', settled);
    return saveSermonPoint(...args);
  }, [saveSermonPoint]);

  // One cell (a point's own text or a sub-point's) between reading and writing
  const toggleEditMode = (nodeId: string, outlinePointId: string) => {
    setEditModePoints(prev => ({
      ...prev,
      [nodeId]: !prev[nodeId]
    }));

    // After toggling, equalize only this pair to avoid page-wide jumps
    syncPairHeightsByPointId(outlinePointId);
  };

  const handleThoughtSave = useCallback((updatedThought: Thought): WriteSubmission => {
    const currentSermon = sermonRef.current;
    // Reporting `persisted` here announced a save that never happened — and with no
    // sermon loaded there is nothing holding the edit either. Refuse, so the editor
    // keeps the text instead of closing over it.
    if (!currentSermon) {
      return refusedWrite('not-found', 'This sermon is no longer available', t('writeRecovery.refused'));
    }

    const thoughtId = updatedThought.id;
    const previousThought = currentSermon.thoughts.find((thought) => thought.id === thoughtId);

    // Version guard: rapid successive edits to the same thought must not let an
    // older in-flight save clobber a newer draft (kept from the old mechanism).
    const saveVersion = (thoughtSaveVersionRef.current[thoughtId] ?? 0) + 1;
    thoughtSaveVersionRef.current[thoughtId] = saveVersion;
    latestThoughtDraftsRef.current[thoughtId] = updatedThought;

    /**
     * WHAT THIS SCREEN BELIEVED TO BE STORED before the person started editing.
     *
     * Recorded ONCE per thought and only advanced by a confirmed save, so the write
     * below states just the fields the person actually touched. Taken from the live
     * cache on every save instead, an untouched field would be re-sent from whatever
     * this tab happens to hold and would revert an edit made on another device —
     * the trap spelled out in `utils/changedFields.ts`.
     */
    if (previousThought && !thoughtBaselinesRef.current[thoughtId]) {
      thoughtBaselinesRef.current[thoughtId] = previousThought;
    }

    const executeSave = async (requestVersion: number) => {
      const latestThought = latestThoughtDraftsRef.current[thoughtId];
      const latestSermon = sermonRef.current;
      if (!latestThought || !latestSermon) {
        return updatedThought;
      }

      try {
        const savedThought = await planWriter.updateThought(
          latestSermon.id,
          latestThought,
          thoughtBaselinesRef.current[thoughtId] ?? null
        );
        if (thoughtSaveVersionRef.current[thoughtId] !== requestVersion) {
          return savedThought;
        }
        // CONFIRMED: this is now what the screen knows to be stored.
        thoughtBaselinesRef.current[thoughtId] = savedThought;

        delete latestThoughtDraftsRef.current[thoughtId];
        delete thoughtSaveVersionRef.current[thoughtId];
        return savedThought;
      } catch (error) {
        if (thoughtSaveVersionRef.current[thoughtId] !== requestVersion) {
          throw error;
        }
        // The engine keeps the document; the failure is said here.
        toast.error(t(writeFailureTranslationKey(error, "errors.failedToSaveThought")));
        throw error;
      }
    };

    return persistedWrite(executeSave(saveVersion));
  }, [planWriter, t]);

  // Find outline point by id
  const findSermonPointById = useCallback((outlinePointId: string): SermonPoint | undefined => {
    return getPointFromLookup(outlineLookup, outlinePointId);
  }, [outlineLookup]);


  const handleSetTimerDuration = useCallback((durationSeconds: number) => {
    setPreachingDuration(durationSeconds);
  }, []);


  const handleStartPreachingMode = useCallback(() => {
    // Start preaching mode - timer starts at 0:00 (idle state)
    setPreachingDuration(null); // Start with no duration (timer will be idle)
    // Use push so that router.back() from preaching returns to this plan page, not to sermon/dashboard
    handleOpenPlanPreaching();
  }, [handleOpenPlanPreaching]);
  // Counted once per sermon: the preaching timer redraws this page every second.
  const thoughtsToPreach = useMemo(() => (sermon ? preachableThoughts(sermon) : { shown: 0, leftOut: 0 }), [sermon]);
  const handlePreachByThoughts = useCallback(() => {
    setPreachingDuration(null);
    handleOpenPreachingByThoughts();
  }, [handleOpenPreachingByThoughts]);


  // Generate content for export as text
  const getExportContent = async (
    format: 'plain' | 'markdown',
    options: ExportContentOptions = {},
  ): Promise<string> => {
    if (!sermon) return '';
    const exportType = options.type ?? 'plan';

    if (exportType === 'thoughts') {
      return buildThoughtExportContent(sermon, undefined, {
        format,
        includeTags: Boolean(options.includeTags),
        type: 'thoughts',
      });
    }

    const titleSection = `# ${sermon.title}\n\n`;
    const verseSection = sermon.verse ? `> ${sermon.verse}\n\n` : '';

    const exportPlan = format === 'plain' ? combinedPlan : renderPlanWithFallback(sermon, shownContent);
    const introSection = `## ${t(TRANSLATION_KEYS.SECTIONS.INTRODUCTION)}\n\n${exportPlan.introduction || noContentText}\n\n`;
    const mainSection = `## ${t(TRANSLATION_SECTIONS_MAIN)}\n\n${exportPlan.main || noContentText}\n\n`;
    const conclusionSection = `## ${t(TRANSLATION_SECTIONS_CONCLUSION)}\n\n${exportPlan.conclusion || noContentText}\n\n`;

    // Combine all sections. Normalize arrows / decode HTML entities so copy + TXT export
    // match the plan UI and the Word export (no stray "->", "-&gt;").
    const markdown = normalizePlanArrows(`${titleSection}${verseSection}${introSection}${mainSection}${conclusionSection}`);

    // For plain text, we need to strip markdown formatting
    if (format === 'plain') {
      return planMarkdownToPlainText(markdown);
    }

    return markdown;
  };

  // Generate content for PDF export
  const getPdfContent = async (): Promise<React.ReactNode> => {
    if (!sermon) return null;

    // A document carries the references as words: the page's links stop at its edge.
    return (
      <WithoutScriptureLinks>
      <div className="p-6 bg-white text-black" style={{ fontFamily: 'Arial, sans-serif' }}>
        <h1 className="text-3xl font-bold mb-4">{sermon.title}</h1>

        {sermon.verse && (
          <div className="mb-8 p-4 bg-gray-50 rounded-md border-l-4 border-blue-500">
            <p className="text-gray-700 italic text-lg whitespace-pre-line">
              {sermon.verse}
            </p>
            <p className="text-sm text-gray-500 mt-2">
              {t(TRANSLATION_KEYS.COMMON.SCRIPTURE)}
            </p>
          </div>
        )}

        <div className={`mb-8 pb-6 border-b-2 ${SERMON_SECTION_COLORS.introduction.border.split(' ')[0]}`}>
          <h2 className={`text-2xl font-bold ${SERMON_SECTION_COLORS.introduction.text} mb-4`}>
            {t(TRANSLATION_KEYS.SECTIONS.INTRODUCTION)}
          </h2>
          <div className={`pl-2 border-l-4 ${SERMON_SECTION_COLORS.introduction.border.split(' ')[0]}`}>
            <div className="prose max-w-none">
              <PlanMarkdown markdown={combinedPlan.introduction || noContentText} />
            </div>
          </div>
        </div>

        <div className={`mb-8 pb-6 border-b-2 ${SERMON_SECTION_COLORS.mainPart.border.split(' ')[0]}`}>
          <h2 className={`text-2xl font-bold ${SERMON_SECTION_COLORS.mainPart.text} mb-4`}>
            {t(TRANSLATION_SECTIONS_MAIN)}
          </h2>
          <div className={`pl-2 border-l-4 ${SERMON_SECTION_COLORS.mainPart.border.split(' ')[0]}`}>
            <div className="prose max-w-none">
              <PlanMarkdown markdown={combinedPlan.main || noContentText} />
            </div>
          </div>
        </div>

        <div className="mb-4">
          <h2 className={`text-2xl font-bold ${SERMON_SECTION_COLORS.conclusion.text} mb-4`}>
            {t(TRANSLATION_SECTIONS_CONCLUSION)}
          </h2>
          <div className={`pl-2 border-l-4 ${SERMON_SECTION_COLORS.conclusion.border.split(' ')[0]}`}>
            <div className="prose max-w-none">
              <PlanMarkdown markdown={combinedPlan.conclusion || noContentText} />
            </div>
          </div>
        </div>
      </div>
      </WithoutScriptureLinks>
    );
  };

  if (isLoading) {
    return (
      <div className="flex items-center justify-center py-12">
        <LoadingSpinner size="large" />
      </div>
    );
  }

  if (error || !sermon) {
    return (
      <div className={`py-6 ${PAGE_SIDE[6]} text-center`}>
        <h1 className="text-2xl font-bold text-red-600 mb-4">{error && sayFailure(error, t)}</h1>
        <Button
          onClick={() => router.push(`/sermons/${sermonId}`)}
          variant="default"
          className="px-6 py-3 text-base"
        >
          {t("actions.backToSermon")}
        </Button>
      </div>
    );
  }

  // Guard: no outline points defined at all — user must create structure first
  /**
   * NO THOUGHTS — A FORK, NOT A WALL.
   *
   * Two wrong answers were tried here. The original screen REFUSED to open, which also
   * blocked the person who never intended to use thoughts. Removing the refusal outright
   * went too far the other way: someone who simply had not recorded their thoughts yet
   * landed in an empty writing surface with no hint that dictation exists.
   *
   * So the screen states what is missing and offers all three real continuations —
   * go record thoughts, go sort them, or write the conspectus by hand.
   *
   * "Write by hand" leads to a SCREEN OF ITS OWN (`plan/manual`), not to a flag on this
   * one. A query parameter only skipped this gate while the layout still decided its shape
   * from whether thoughts existed — so someone with one loose thought asked to write by
   * hand and got the paired view anyway.
   *
   * Started text is deliberately NOT treated as an answer either. Whether the sermon is
   * whole is the question; whether something was typed earlier does not answer it.
   */

  /**
   * WHOLE ENOUGH TO GENERATE FROM — the four conditions live in `planReadiness.ts`, with
   * the reasons, so this screen only has to render them. The gate is not a refusal: it is
   * the door into writing by hand, walked through knowingly and with the missing pieces
   * named, because "not ready" with no explanation is a wall.
   */
  const readiness = assessPlanReadiness(sermon);

  const describeIssue = (issue: PlanReadinessIssue): string => {
    switch (issue.kind) {
      case "noThoughts":
        return t("plan.missingThoughts");
      case "noPoints":
        return t("plan.missingPoints");
      case "unassignedThoughts":
        return t("plan.missingUnassigned", { amount: issue.count });
      case "orphanThoughts":
        return t("plan.missingOrphans", { amount: issue.count });
      case "emptyPoints": {
        // "Intro Point, Intro Point" named two different points identically and helped
        // nobody. Section and position are what actually find them on screen.
        const named = (issue.points ?? [])
          .map((point) => {
            const where = `${t(`sections.${point.section}`)} ${point.position}`;
            return point.title ? `${where} · ${point.title}` : where;
          })
          .join("; ");
        const hidden = (issue.count ?? 0) - (issue.points?.length ?? 0);
        return hidden > 0
          ? t("plan.missingEmptyPointsMore", { names: named, amount: hidden })
          : t("plan.missingEmptyPoints", { names: named });
      }
      default:
        return "";
    }
  };

  /**
   * THE WARNING SCREEN STANDS WHERE THERE IS NOTHING TO SHOW, NEVER IN FRONT OF A WRITTEN PLAN.
   *
   * Readiness answers "is this whole enough to GENERATE from" — it was never meant to answer
   * "may this person read what they already wrote". Gating the render on it alone meant one
   * new thought, dropped in after the plan was finished, hid the document someone was about
   * to preach from. That is the very failure `getSermonAccessType` stopped committing: it no
   * longer routes people away over a loose thought, on the promise that this screen reports
   * it in words. The unsorted banner below is that promise — and it is unreachable from here.
   *
   * So the gate applies only while the plan is still empty. Once there is text, the text wins
   * and the banner does the telling.
   */
  // Rendered on BOTH screens below: removing the last written point turns this page into the
  // readiness screen, and text that has no point left must not vanish with it.
  const orphanArea = (
    <OrphanedPlanText
      subject={JSON.stringify([sermon?.userId, sermonId])}
      cells={planOrphans}
      storedSermon={source.confirmedSermon}
        storedRevision={confirmedRevision}
      liveIds={livePlanNodes}
      readOnly={readOnly}
      onDiscard={(cells) => {
        planDraft.forget(cells);
        discardPlanCells(cells.filter(cell => !cell.copyKey).map(cell => cell.id));
      }}
    />
  );

  // Preaching from the thoughts needs the thoughts, not a plan: an unwritten one never stands in its way. And nothing
  // that arrives from another device swaps the pulpit for this screen, its timer running.
  if (!readiness.ready && !hasPlan(sermon) && !isPreachingByThoughts) {
    return (
      <div className={`py-8 ${PAGE_SIDE[8]} text-center max-w-2xl mx-auto`}>
        {orphanArea}
        <div className="mb-8">
          <div className="w-16 h-16 mx-auto mb-4 bg-amber-100 dark:bg-amber-900/30 rounded-full flex items-center justify-center">
            <svg className="w-8 h-8 text-amber-600 dark:text-amber-400" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9.663 17h4.673M12 3v1m6.364 1.636l-.707.707M21 12h-1M4 12H3m3.343-5.657l-.707-.707m2.828 9.9a5 5 0 117.072 0l-.548.547A3.374 3.374 0 0014 18.469V19a2 2 0 11-4 0v-.531c0-.895-.356-1.754-.988-2.386l-.548-.547z" />
            </svg>
          </div>
          <h1 className="text-2xl font-bold text-gray-900 dark:text-white mb-3">{t(sermon.sourceNoteIds?.length ? "plan.fromNote.readyTitle" : "plan.notReadyTitle")}</h1>
          {!sermon.sourceNoteIds?.length && <ul className="mb-3 inline-block text-left text-gray-700 dark:text-gray-200">
            {readiness.issues.map((issue) => (
              <li key={issue.kind} className="flex items-start gap-2">
                <span className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-amber-500" />
                {describeIssue(issue)}
              </li>
            ))}
          </ul>}
          <p className="text-gray-600 dark:text-gray-300 text-lg">{t(sermon.sourceNoteIds?.length ? "plan.fromNote.readyDescription" : "plan.notReadyDescription")}</p>
        </div>
        <div className="flex flex-col sm:flex-row gap-3 justify-center">
          {!!sermon.sourceNoteIds?.length && !readOnly && <Button
            onClick={async () => {
              try {
                await planWriter.savePlanMode(sermonId, 'note');
                router.push(`/sermons/${sermonId}/plan/manual?source=note`);
              } catch {
                toast.error(t('plan.modeSwitchFailed'));
              }
            }} variant="plan"
            className="px-6 py-3 text-base">{t('plan.fromNote.entry')}</Button>}
          <Button
            onClick={() => router.push(`/sermons/${sermonId}`)}
            variant="plan"
            className="px-6 py-3 text-base"
          >
            {t("plan.workOnSermon")}
          </Button>
          <Button
            onClick={handleSwitchToStructure}
            variant="structure"
            className="px-6 py-3 text-base"
          >
            {t("plan.workOnStructure")}
          </Button>
          <Button
            onClick={() => router.push(`/sermons/${sermonId}/plan/manual`)}
            variant="secondary"
            className="px-6 py-3 text-base"
          >
            {t("plan.writeByHand")}
          </Button>
          {thoughtsToPreach.shown > 0 && <Button onClick={handlePreachByThoughts} variant="secondary" className="px-6 py-3 text-base">
            {t("plan.preachByThoughts")}
            {thoughtsToPreach.leftOut > 0 && <span className="block text-xs font-normal opacity-90">
              {t("plan.preachThoughtsLeftOut", { count: thoughtsToPreach.leftOut })}
            </span>}
          </Button>}
        </div>
      </div>
    );
  }

  /**
   * NO OUTLINE POINTS IS NOT A DEAD END ANY MORE.
   *
   * This used to send people to the structure screen, because points could only be
   * created there. They can be created right here now, so the redirect became a detour:
   * a sermon with a thought but no points landed on "no plan structure" with no way to
   * make one, which is exactly where the owner got stuck.
   *
   * An empty plan simply renders its three sections, each offering to add the first point.
   */

  if (isPlanImmersive) {
    return (
      <PlanImmersiveView
        sermon={sermon}
        combinedPlan={combinedPlan}
        t={t}
        timerState={preachingTimerState}
        isPreachingMode={isPlanPreaching}
        noContentText={noContentText}
        copyStatus={immersiveCopyStatus}
        immersiveContentRef={immersiveContentRef}
        onCopy={() => runImmersiveCopy(() => copyFormattedFromElement(immersiveContentRef.current))}
        onOpenPlanOverlay={handleOpenPlanOverlay}
        onClosePlanView={handleClosePlanView}
      />
    );
  }

  if (isPlanPreaching && sermon) {
    return (
      <PlanPreachingView
        sermon={sermon}
        combinedPlan={combinedPlan}
        t={t}
        timerState={preachingTimerState}
        isPlanPreaching={isPlanPreaching}
        byThoughts={isPreachingByThoughts}
        planViewMode={planViewMode}
        noContentText={noContentText}
        preachingDuration={preachingDuration}
        onTimerStateChange={handleTimerStateChange}
        onTimerFinished={() => {
          debugLog('Timer finished naturally, showing negative countdown');
        }}
        onSetDuration={handleSetTimerDuration}
      />
    );
  }

  return (
    <ScriptureLinksInWindow writtenIn={sermonLanguage(sermon)} toBible={!editingPoint}>
    <div className={`space-y-6 py-4 ${PAGE_SIDE[4]}`}>
      {/* THE HEADER GOES FIRST, NOTICES UNDER IT.
          Banners come and go — a stale copy appears, a draft is recovered, a point has no
          thoughts — and while any of them sat ABOVE this block the header moved down with
          them. Measured live: dismissing one notice only revealed another and shifted the
          whole header by 90px. A header that moves is not a header. */}
      <PlanPageHeader
        modeHistory={<PlanModeHistory document={source.document} sermonId={sermonId} />}
        sermon={sermon}
        sermonId={sermonId as string}
        mode="ai"
        combinedPlan={combinedPlan}
        shownPlanText={shownContent}
        t={t}
        onRequestPlanOverlay={handleOpenPlanOverlay}
        onStartPreachingMode={handleStartPreachingMode}
        onPreachByThoughts={handlePreachByThoughts}
        getExportContent={getExportContent}
        getPdfContent={getPdfContent}
        readOnly={readOnly}
      />

      {orphanArea}

      {/* EVERYTHING THE DOOR WOULD HAVE SAID, SAID BESIDE THE PLAN INSTEAD.
          Once there is text, the warning screen steps aside — but the findings must not go
          with it. Loose thoughts were only one of them; a thought left pointing at a deleted
          point, or a point with nothing under it, are exactly the things nobody notices on
          their own. Listing them here keeps the report without blocking the read.
          Like the freshness banner above, it is absent from the preaching and immersive
          views: those returned earlier, and nobody facing a congregation needs a chore. */}
      {!readiness.ready && !unassignedNoticeDismissed && (
        <div
          role="status"
          className="mb-3 flex flex-col gap-3 rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-sm dark:border-amber-500/40 dark:bg-amber-500/10 sm:flex-row sm:items-center sm:justify-between"
        >
          <div className="min-w-0">
            <p className="font-medium text-amber-900 dark:text-amber-200">
              {/* `amount`, not `count`: `count` would send i18next hunting for plural
                  keys that do not exist. The wording carries any number as it is. */}
              {unassignedThoughts.length > 0
                ? t("plan.unassignedNotice.title", { amount: unassignedThoughts.length })
                : t("plan.issuesNoticeTitle")}
            </p>
            <ul className="mt-0.5 text-amber-800/80 dark:text-amber-200/70">
              {readiness.issues.map((issue) => (
                <li key={issue.kind}>{describeIssue(issue)}</li>
              ))}
            </ul>
          </div>
          <div className="flex shrink-0 gap-2">
            <button
              type="button"
              onClick={handleSwitchToStructure}
              className="rounded-lg bg-amber-700 px-3 py-1.5 font-medium text-white transition-colors hover:bg-amber-800"
            >
              {t("plan.unassignedNotice.sortAction")}
            </button>
            <button
              type="button"
              onClick={() => setUnassignedNoticeDismissed(true)}
              className="rounded-lg border border-amber-300 px-3 py-1.5 font-medium text-amber-900 transition-colors hover:bg-amber-100 dark:border-amber-500/40 dark:text-amber-200 dark:hover:bg-amber-500/20"
            >
              {t("plan.unassignedNotice.dismissAction")}
            </button>
          </div>
        </div>
      )}
      <PlanOverlayPortal
        returnFocusTo={overlayReturnFocus}
        isPlanOverlay={isPlanOverlay}
        sermon={sermon}
        combinedPlan={combinedPlan}
        t={t}
        timerState={preachingTimerState}
        isPreachingMode={isPlanPreaching}
        noContentText={noContentText}
        copyStatus={overlayCopyStatus}
        planOverlayContentRef={planOverlayContentRef}
        onCopy={() => runOverlayCopy(() => copyFormattedFromElement(planOverlayContentRef.current))}
        onOpenPlanImmersive={handleOpenPlanImmersive}
        onClosePlanView={handleClosePlanView}
      />
      <PlanMainLayout
        sermon={sermon}
        sermonId={sermonId}
        t={t}
        noContentText={noContentText}
        isLoading={isLoading}
        generatingIds={generatingIds}
        texts={pointTexts}
        edits={pointEdits}
        names={pointNames}
        aiBlocked={aiBlocked}
        registerPairRef={registerPairRef}
        introductionSectionRef={introductionSectionRef}
        mainSectionRef={mainSectionRef}
        conclusionSectionRef={conclusionSectionRef}
        generatedContent={shownContent}
        userActionValues={userActionValues}
        foreignValuesBeforeAction={foreignValuesBeforeAction}
        modifiedContent={modifiedContent}
        savedSermonPoints={savedSermonPoints}
        editModePoints={editModePoints}
        modalSermonPointId={modalSermonPointId}
        setModalSermonPointId={setModalSermonPointId}
        findSermonPointById={findSermonPointById}
        onThoughtSave={handleThoughtSave}
        getThoughtsForSermonPoint={getThoughtsForSermonPoint}
        onGenerate={generateSermonPointContent}
        onSaveSermonPoint={saveSermonPointHere}
        onToggleEditMode={toggleEditMode}
        onSyncPairHeights={syncPairHeights}
        onUpdateCombinedPlan={updateCombinedPlan}
        onAuthorCell={planDraft.markCellAuthored}
        setGeneratedContent={setGeneratedContent}
        setModifiedContent={setModifiedContent}
        onSwitchToStructure={handleSwitchToStructure}
        readOnly={readOnly}
      />
      {versionQuestion}
    </div>
    </ScriptureLinksInWindow>
  );
}
