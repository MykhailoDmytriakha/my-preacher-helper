"use client";


import { PlusIcon, PencilIcon, CheckIcon, XMarkIcon, TrashIcon, Bars3Icon, ArrowUturnLeftIcon, ArrowsUpDownIcon, SparklesIcon, ChevronLeftIcon, ChevronRightIcon } from "@heroicons/react/24/outline";
import React, { useCallback, useEffect, useRef, useState } from "react";

import "@locales/i18n";

import {
  OUTLINE_ACCEPTS, OUTLINE_KINDS, OUTLINE_RIGHT_BAND, POINT_KIND, isOutlineKind, pointListId, subPointListId,
} from '@/(pages)/(private)/sermons/[id]/structure/outlineMover';
import { THOUGHT_KIND, thoughtLaneId, useThoughtLane } from '@/(pages)/(private)/sermons/[id]/structure/thoughtMover';
import RecordingDraftBanner from '@/components/audio-recorder/RecordingDraftBanner';
import { ScriptureText } from '@/components/bible/ScriptureLinks';
import { MicrophoneIcon, SwitchViewIcon } from "@/components/Icons";
import hoverActions from "@/components/ui/HoverActions.module.css";
import { useAiUsage } from "@/hooks/useAiUsage";
import { usePanelPosition } from '@/hooks/usePanelPosition';
import { useRecordingOwner } from '@/hooks/useRecordingOwner';
import { getSectionLabel } from "@/lib/sections";
import { Item, SermonPoint } from "@/models/models";
import { MoverGap, MoverGripItem, moverContainerProps, useMoverCarried, useMoverGap, useMoverList } from "@/mover/react";
import { debugLog } from "@/utils/debugMode";
import { WORDS_IN_OUTER_FRAME } from '@/utils/phoneWidth';
import { outlineOrEmpty } from '@/utils/scratchPlacement';
import { structureBodyPaddingClass } from "@/utils/structureBoardLayout";
import { sortSubPointsByPosition } from "@/utils/subPoints";
import { UI_COLORS } from "@/utils/themeColors";
import { useTranslation } from "@locales/useTranslation";

import { AudioRecorder } from "./AudioRecorder";
import { recordAudioThought, outlineRecordingContextId } from "./column/audio";
import { buildColumnItemIndex } from "./column/columnItemModel";
import {
  DEFAULT_ALL_POINTS_BLOCKED_TEXT,
  DEFAULT_RECORD_AUDIO_TEXT,
  DEFAULT_UNASSIGNED_THOUGHTS_TEXT,
  TRANSLATION_COMMON_CANCEL,
  TRANSLATION_COMMON_SAVE,
  TRANSLATION_STRUCTURE_ALL_POINTS_BLOCKED,
  TRANSLATION_STRUCTURE_RECORD_AUDIO,
  TRANSLATION_STRUCTURE_UNASSIGNED_THOUGHTS,
} from "./column/constants";
import { DeletePointConfirmModal } from "./column/DeletePointConfirmModal";
import { OutlinePointCard } from "./column/OutlinePointCard";
import { SubPointList } from "./column/SubPointList";
import { UnassignedThoughtLane, withGap } from "./column/ThoughtLanes";
import { useColumnOutlineState } from "./column/useColumnOutlineState";
import {
  getAdjacentSectionIds,
  getOutlineInsertAccent,
  getSectionBorderColor,
  getSectionHeaderBgStyle,
  isPointAudioSection,
} from "./column/utils";
import ExportButtons from "./ExportButtons";
import FocusModeLayout from "./FocusModeLayout";
import FocusSidebar from "./FocusSidebar";
import { SectionSketches, useLooseSketchCount } from "./sermon/scratch/PlacedSketches";
import { SermonSectionGuidanceTooltip } from "./SermonGuidanceTooltips";
import SortableItem from "./SortableItem";

import type { ColumnProps, ThoughtItemRenderer } from "./column/types";
import type { SermonOutline } from '@/models/models';
import type { FailureWords } from "@/utils/actionFailureMessage";
import type { SectionKey } from "@/utils/outlineDnd";
import type { BoardSection } from "@/utils/thoughtPlace";

/**
 * ONE array for a caller that passes no points. A fresh `[]` per render is a new list every time: the column's state
 * adopts its points before paint (`useColumnOutlineState`), so it would adopt, draw and adopt again without end.
 */
const NO_POINTS: SermonPoint[] = [];

/** Room kept clear at the right of a side-panel row's title for what stands over it: the count of thoughts and the row's actions. */
const sidebarTitleRoom = (hasThoughtCount: boolean, hasMove: boolean): string => {
  if (hasMove) return hasThoughtCount ? 'pr-[6.5rem]' : 'pr-[4.5rem]';
  return hasThoughtCount ? 'pr-20' : 'pr-12';
};

type ColumnComponentProps = ColumnProps & { showNotes?: boolean; handOutline?: SermonOutline };

export default function Column({
  id,
  title,
  items,
  headerColor,
  onEdit,
  outlinePoints: initialSermonPoints = NO_POINTS,
  showFocusButton = false,
  isFocusMode = false,
  onToggleFocusMode,
  onAiSortPoint,
  isLoading = false,
  sortingOutlinePointId,
  className = "",
  getExportContent,
  sermonId,
  onAddThought,
  onOutlineUpdate, // Destructure the new callback
  thoughtsPerSermonPoint = {}, // Destructure the new prop with a default value
  // New props for AI sort with interactive confirmation
  isDiffModeActive = false,
  isApplyingSort = false,
  highlightedItems = {},
  onKeepItem,
  onRevertItem,
  onKeepAll,
  onRevertAll,
  onMoveToAmbiguous,
  onAudioThoughtCreated,
  onTogglePointLock,
  onToggleThoughtLock,
  onToggleReviewed,
  onSwitchPage,
  onNavigateToSection,
  onPointRecordingChange,
  onPointRecordingFailure,
  planData,
  hasPlan,
  onOutlinePointDeleted,
  onMovePoint,
  onMoveSubPoint,
  writtenPlanNodeIds,
  onSubPointDeleted,
  onAddOutlinePoint,
  showNotes = false,
  handOutline,
}: ColumnComponentProps) {
  const { t } = useTranslation();
  const recordingOwner = useRecordingOwner(JSON.stringify([sermonId, id]));
  const { aiBlocked, blocked, blockedLabelKey, refresh: refreshAiUsage } = useAiUsage();
  // Dictation spends transcription AND ai (`/api/thoughts` admits both), so asking only about
  // transcription left the microphone bright on an account whose AI allowance was spent.
  const transcriptionBlocked = blocked('dictation');
  const dictationBlockedKey = blockedLabelKey('dictation');
  const transcriptionUnavailableLabel = dictationBlockedKey ? t(dictationBlockedKey) : undefined;
  const [showTooltip, setShowTooltip] = useState<boolean>(false);

  // State for responsive sidebar visibility on small screens
  const [isSidebarVisible, setIsSidebarVisible] = useState(false);

  // Calculate if this column has any highlighted items
  const hasHighlightedItems = items.some(item => item.id in highlightedItems);

  const {
    localSermonPoints,
    editingPointId,
    editingText,
    setEditingText,
    addingNewPoint,
    newPointText,
    setNewPointText,
    insertPointIndex,
    insertPointText,
    setInsertPointText,
    isGeneratingSermonPoints,
    deletePointId,
    setDeletePointId,
    pointToDeleteDetail,
    editInputRef,
    addInputRef,
    insertInputRef,
    startAddingNewPoint,
    cancelAddingNewPoint,
    handleAddPoint,
    handleStartEdit,
    handleCancelEdit,
    handleSaveEdit,
    handleSaveEditDirect,
    handleSetPointNote,
    confirmDeletePoint,
    openInsertPointForm,
    closeInsertPointForm,
    handleInsertSave,
    handleGenerateSermonPoints,
    // Sub-point operations
    handleAddSubPoint,
    handleEditSubPoint,
    handleSetSubPointNote,
    handleDeleteSubPoint,
  } = useColumnOutlineState({
    id,
    sermonId,
    initialSermonPoints,
    onOutlineUpdate,
    onOutlinePointDeleted,
    onSubPointDeleted,
    onAddOutlinePoint,
    onAiSuccess: refreshAiUsage,
    aiBlocked,
    t,
  });

  const itemIndex = React.useMemo(() => buildColumnItemIndex(items, localSermonPoints), [items, localSermonPoints]);
  const looseSketchCount = useLooseSketchCount(id);
  const unassignedItems = itemIndex.unassigned.length;
  const assignedItems = items.length - unassignedItems;
  const isPointLocked = (pointId: string) => itemIndex.byPoint.get(pointId)?.isLocked ?? false;
  const resolvedPointToggleHandler = onTogglePointLock ?? onToggleReviewed;

  const allPointsBlocked = localSermonPoints.length > 0 && localSermonPoints.every(point => isPointLocked(point.id));

  // --- State for Audio Recording ---
  const [isRecordingAudio, setIsRecordingAudio] = useState<boolean>(false);
  const [showAudioPopover, setShowAudioPopover] = useState<boolean>(false);
  // Kept as words: the recorder says them in the language on screen.
  const [sectionAudioError, setSectionAudioError] = useState<FailureWords | null>(null);
  const [normalAudioError, setNormalAudioError] = useState<FailureWords | null>(null);
  const [pointAudioErrors, setPointAudioErrors] = useState<Record<string, FailureWords>>({});
  // One flag for the whole column: the monthly allowance is an account-wide fact, not a
  // property of the recording that happened to meet it.
  const [audioLimitReached, setAudioLimitReached] = useState(false);
  const normalModePopoverRef = useRef<HTMLDivElement | null>(null);
  const normalAudioPanelRef = useRef<HTMLDivElement | null>(null);
  usePanelPosition(normalAudioPanelRef, showAudioPopover);
  const normalAudioErrorRef = useRef<FailureWords | null>(null);

  const setNormalAudioErrorSafely = useCallback((error: FailureWords | null) => {
    normalAudioErrorRef.current = error;
    setNormalAudioError(error);
  }, []);

  const setPointAudioError = useCallback((pointId: string, error: FailureWords | null) => {
    setPointAudioErrors((previous) => {
      if (!error) {
        const next = { ...previous };
        delete next[pointId];
        return next;
      }

      return { ...previous, [pointId]: error };
    });
  }, []);

  // Close normal-mode recorder popover on outside click
  useEffect(() => {
    if (!showAudioPopover) return;
    const handleOutside = (e: MouseEvent | TouchEvent) => {
      if (normalAudioErrorRef.current || normalAudioPanelRef.current?.querySelector('[data-active-recorder]')) return;
      if (!normalModePopoverRef.current) return;
      const target = e.target as Node | null;
      if (target && !normalModePopoverRef.current.contains(target)) {
        setShowAudioPopover(false);
      }
    };
    document.addEventListener('mousedown', handleOutside, true);
    document.addEventListener('touchstart', handleOutside, true);
    return () => {
      document.removeEventListener('mousedown', handleOutside, true);
      document.removeEventListener('touchstart', handleOutside, true);
    };
  }, [showAudioPopover]);

  const headerBgStyle = getSectionHeaderBgStyle(id, headerColor);
  const borderColor = getSectionBorderColor(id, headerColor);
  const outlineInsertAccent = getOutlineInsertAccent(id);

  const unassignedItemsForDisplay = itemIndex.unassigned;

  // A section without points is one lane of thoughts across the whole column body; with points, the lanes are the
  // points' and the one of unassigned thoughts below them.
  const hasPoints = localSermonPoints.length > 0;
  const sectionLaneId = thoughtLaneId({ section: id as BoardSection, pointId: null, subPointId: null });
  const sectionLane = useThoughtLane(sectionLaneId, hasPoints ? [] : items.map(item => item.id));
  const sectionLaneProps = hasPoints ? {} : moverContainerProps(sectionLaneId, THOUGHT_KIND);
  const sectionLaneHeld = !hasPoints && sectionLane.gap !== null;

  // The section's points carried by hand (`structure/outlineMover.ts`). In the ordinary view the list is the whole
  // body of the column, so a point let go below the last one still comes to this section; with one section in
  // focus it is the list of the side panel, and the full cards beside it follow at the release.
  const pointsListId = pointListId(id as SectionKey);
  const pointList = useMoverList(pointsListId, OUTLINE_KINDS, localSermonPoints.map(point => point.id));
  // The form of a new point stands between two points by their order, and an AI review owns the board: the
  // points of this section stay where they are meanwhile — none is lifted, none is taken in. The form is on the
  // screen only while the point it stands before is: an index left behind by a point that went away holds nothing.
  // (It is drawn in the ordinary view only: with one section in focus it is off the screen, and holds nothing.)
  const insertFormShown = !isFocusMode && insertPointIndex !== null && insertPointIndex < localSermonPoints.length;
  const pointsHeld = isDiffModeActive || insertFormShown;
  const wideGap = pointsHeld ? null : pointList.gap;
  const planForHand = handOutline ?? { ...outlineOrEmpty(undefined), [id]: localSermonPoints };
  // The points whose block records or sends a take right now. A block put into another section — by hand or by
  // «Переместить…» — is drawn anew there, and the take would be lost with the old one: such a point stays put.
  const [recordingPoints, setRecordingPoints] = useState<ReadonlySet<string>>(() => new Set());
  const reportPointRecording = useCallback((pointId: string, busy: boolean) => {
    onPointRecordingChange?.(pointId, busy);
    setRecordingPoints(current => {
      if (current.has(pointId) === busy) return current;
      const next = new Set(current);
      if (busy) next.add(pointId); else next.delete(pointId);
      return next;
    });
  }, [onPointRecordingChange]);
  // The focus row and its detail pane can each have a draft. Closing one must not release the other's hold.
  const [titleDrafts, setTitleDrafts] = useState<ReadonlyMap<string, number>>(() => new Map());
  const reportTitleDraft = useCallback((pointId: string, active: boolean) => {
    setTitleDrafts(current => {
      const next = new Map(current);
      const count = (current.get(pointId) ?? 0) + (active ? 1 : -1);
      if (count > 0) next.set(pointId, count); else next.delete(pointId);
      return next;
    });
  }, []);
  const pointStaysPut = (pointId: string) => pointsHeld || isPointLocked(pointId) || recordingPoints.has(pointId)
    || (isFocusMode && editingPointId === pointId) || titleDrafts.has(pointId);
  const carried = useMoverCarried();
  // A section without points takes its first one across the same body that is its one lane of thoughts.
  const firstPointTarget = useMoverGap(sectionLaneId);
  const firstPointGap = !hasPoints && !pointsHeld && carried && isOutlineKind(carried.kind) && firstPointTarget ? firstPointTarget.height : null;
  const bodyMoverProps = (() => {
    if (!hasPoints) return moverContainerProps(sectionLaneId, pointsHeld ? THOUGHT_KIND : `${THOUGHT_KIND} ${OUTLINE_ACCEPTS}`);
    return pointsHeld ? {} : moverContainerProps(pointsListId, OUTLINE_ACCEPTS);
  })();
  /** The room a carried point's neighbours make; a point block keeps its 16px of spacing inside itself. */
  const pointGap = (height: number, inset = 16) => <MoverGap key="mover-gap" height={height} inset={inset} />;

  const renderThoughtItem: ThoughtItemRenderer = (item, subPointText) => (
    <SortableItem
      key={item.id}
      item={item}
      {...(subPointText !== undefined ? { locationContext: { subPointText } } : {})}
      containerId={id}
      onEdit={onEdit}
      disabled={isApplyingSort}
      isHighlighted={item.id in highlightedItems}
      highlightType={highlightedItems[item.id]?.type}
      onKeep={onKeepItem}
      onRevert={onRevertItem}
      onMoveToAmbiguous={onMoveToAmbiguous}
      onToggleLock={onToggleThoughtLock}
      isLocked={Boolean(item.isLocked)}
    />
  );

  // Plan text written under the point about to be deleted, or under one of its sub-points, leaves with it.

  const deletePointHasPlanText = Boolean(pointToDeleteDetail && writtenPlanNodeIds

    && [pointToDeleteDetail.id, ...(pointToDeleteDetail.subPoints ?? []).map(sub => sub.id)].some(id => writtenPlanNodeIds.has(id)));


  // Sketches filed in this part without a point stand above its points, as on the scratch board.
  const looseSketches = showNotes && isPointAudioSection(id) && <SectionSketches section={id as SectionKey} />;

  const renderPoint = (point: SermonPoint, normalActions?: Pick<React.ComponentProps<typeof OutlinePointCard>, "gripProps" | "onEditPoint" | "onDeletePoint" | "onMovePoint" | "onMoveSubPoint" | "onSaveEdit">) => (
    <OutlinePointCard
      point={point}
      pointItems={itemIndex.byPoint.get(point.id)?.items ?? []}
      renderItem={renderThoughtItem}
      containerId={id}
      onTogglePointLock={resolvedPointToggleHandler}
      headerColor={headerColor}
      t={t}
      sermonId={sermonId}
      onAudioThoughtCreated={onAudioThoughtCreated}
      isFocusMode={isFocusMode}
      aiBlocked={aiBlocked}
      transcriptionBlocked={transcriptionBlocked}
      transcriptionUnavailableLabel={transcriptionUnavailableLabel}
      onAddThought={onAddThought}
      audioError={pointAudioErrors[point.id] ?? null}
      setAudioError={(error) => setPointAudioError(point.id, error)}
      onClearAudioError={() => setPointAudioError(point.id, null)}
      onAiSortPoint={onAiSortPoint}
      isSorting={isLoading}
      isSortReviewPending={isDiffModeActive}
      sortingOutlinePointId={sortingOutlinePointId}
      onAddSubPoint={handleAddSubPoint}
      onEditSubPoint={handleEditSubPoint}
      onSetPointNote={handleSetPointNote}
      onSetSubPointNote={handleSetSubPointNote}
      onDeleteSubPoint={handleDeleteSubPoint}
      onRecordingChange={reportPointRecording}
      onRecordingFailure={onPointRecordingFailure}
      onTitleDraftChange={reportTitleDraft}
      handOutline={planForHand}
      carryHeld={pointStaysPut(point.id)}
      {...normalActions}
      showNotes={showNotes}
    />
  );

  const renderUnassignedThoughtsSection = (sectionItems: Item[]) => (
    <div className="mt-8">
      <div className={`border-t ${UI_COLORS.neutral.border} dark:${UI_COLORS.neutral.darkBorder} pt-6`}>
        <h4 className={`${WORDS_IN_OUTER_FRAME} text-sm font-medium ${UI_COLORS.muted.text} dark:${UI_COLORS.muted.darkText} mb-4`}>
          {t(TRANSLATION_STRUCTURE_UNASSIGNED_THOUGHTS, { defaultValue: DEFAULT_UNASSIGNED_THOUGHTS_TEXT })} ({sectionItems.length})
        </h4>
        <UnassignedThoughtLane items={sectionItems} containerId={id} renderItem={renderThoughtItem} t={t} />
      </div>
    </div>
  );

  const renderFocusSidebarHeader = () => {
    const { previousSectionId, nextSectionId } = getAdjacentSectionIds(id);

    return (
      <div className="flex items-center justify-between w-full">
        {previousSectionId && onNavigateToSection ? (
          <button
            onClick={() => onNavigateToSection(previousSectionId)}
            className="p-1.5 rounded-full bg-white/10 hover:bg-white/20 text-white transition-all duration-200 hover:scale-110 active:scale-95 group shrink-0"
            title={t('common.previous')}
          >
            <ChevronLeftIcon className="h-5 w-5 opacity-70 group-hover:opacity-100" />
          </button>
        ) : <div className="w-8 shrink-0" />}

        <div className="flex-1 flex items-center justify-center gap-2 min-w-0">
          <h2 className="text-xl font-bold text-white dark:text-gray-100 truncate">
            {title}
          </h2>
          <div className="shrink-0">
            {id === 'introduction' && (
              <SermonSectionGuidanceTooltip t={t} section="introduction" popoverAlignment="left" />
            )}
            {id === 'conclusion' && (
              <SermonSectionGuidanceTooltip t={t} section="conclusion" popoverAlignment="left" />
            )}
          </div>
        </div>

        {nextSectionId && onNavigateToSection ? (
          <button
            onClick={() => onNavigateToSection(nextSectionId)}
            className="p-1.5 rounded-full bg-white/10 hover:bg-white/20 text-white transition-all duration-200 hover:scale-110 active:scale-95 group shrink-0"
            title={t('common.next')}
          >
            <ChevronRightIcon className="h-5 w-5 opacity-70 group-hover:opacity-100" />
          </button>
        ) : <div className="w-8 shrink-0" />}
      </div>
    );
  };

  const renderFocusSidebarActions = () => (
    <div className="space-y-3">
      {showFocusButton && (
        <button
          onClick={() => onToggleFocusMode?.(id)}
          className="relative w-full px-4 py-2.5 text-sm font-medium rounded-md hover:bg-gray-50 dark:hover:bg-gray-700 transition-colors shadow-sm flex items-center justify-center overflow-hidden isolation-auto"
        >
          <div className={`absolute inset-0 ${UI_COLORS.neutral.bg} dark:${UI_COLORS.neutral.darkBg}`}></div>
          <div className={`relative flex items-center justify-center ${UI_COLORS.neutral.text} dark:${UI_COLORS.neutral.darkText} z-10`}>
            <svg xmlns="http://www.w3.org/2000/svg" className="h-4 w-4 mr-2" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 19l-7-7 7-7" />
            </svg>
            {t('structure.normalMode')}
          </div>
        </button>
      )}

      {/* Audio Recorder for Focus Mode */}
      {isFocusMode && sermonId && (
        <div className="mt-3">
          <AudioRecorder
            key={recordingOwner.key}
            onDiscardRecording={() => recordingOwner.discard('section')}
            variant="mini"
            hideKeyboardShortcuts={true}
            disabled={allPointsBlocked || transcriptionBlocked}
            title={transcriptionBlocked ? transcriptionUnavailableLabel : undefined}
            transcriptionError={sectionAudioError}
            transcriptionLimitReached={audioLimitReached}
            onClearError={() => setSectionAudioError(null)}
            onRecordingComplete={(audioBlob) => {
              if (transcriptionBlocked) return;
              const sectionLabel = isPointAudioSection(id) ? getSectionLabel(t, id) : undefined;
              void recordAudioThought({
                audioBlob,
                sectionId: id,
                sermonId,
                ownerId: recordingOwner.ownerId,
                isCurrent: recordingOwner.isCurrent,
                onDraftCaptured: draftId => recordingOwner.remember('section', draftId),
                setIsRecordingAudio,
                setAudioError: setSectionAudioError,
                setLimitReached: setAudioLimitReached,
                onAudioThoughtCreated,
                t,
                successMessage: sectionLabel
                  ? t('manualThought.addedToSection', { section: sectionLabel })
                  : undefined,
                errorContext: "Error recording audio thought:",
              });
            }}
            isProcessing={isRecordingAudio}
            onError={(error) => {
              setSectionAudioError(error);
              setIsRecordingAudio(false);
            }}
          />
        </div>
      )}

      {/* Global accept/reject buttons for AI sort - only show when in diff mode and there are highlighted items */}
      {
        isDiffModeActive && hasHighlightedItems && (
          <div className="space-y-2 mt-3 pt-3 border-t border-white dark:border-gray-600 border-opacity-30 dark:border-opacity-30">
            <h3 className="text-sm font-medium text-white dark:text-gray-100 mb-2">
              {t('structure.aiSuggestions', { defaultValue: 'AI Suggestions' })}
            </h3>

            {/* Accept all button */}
            <button
              onClick={() => onKeepAll?.(id)}
              disabled={isApplyingSort}
              className="w-full px-4 py-2 text-sm font-medium rounded-md bg-green-700 dark:bg-green-700 text-white hover:bg-green-800 dark:hover:bg-green-800 transition-colors shadow-sm flex items-center justify-center"
            >
              <CheckIcon className="h-4 w-4 mr-2" />
              {t('structure.acceptAllChanges', { defaultValue: 'Accept all remaining' })}
            </button>

            {/* Reject all button */}
            <button
              onClick={() => onRevertAll?.(id)}
              disabled={isApplyingSort}
              className="w-full px-4 py-2 text-sm font-medium rounded-md bg-orange-700 dark:bg-orange-700 text-white hover:bg-orange-800 dark:hover:bg-orange-800 transition-colors shadow-sm flex items-center justify-center"
            >
              <ArrowUturnLeftIcon className="h-4 w-4 mr-2" />
              {t('structure.rejectAllChanges', { defaultValue: 'Reject all suggestions' })}
            </button>
          </div>
        )
      }

      {
        getExportContent && sermonId && (
          <div className="mt-4 flex justify-center">
            <ExportButtons
              getExportContent={getExportContent}
              sermonId={sermonId}
              className="inline-flex"
              orientation="horizontal"
              planData={planData}
              hasPlan={hasPlan}
              focusedSection={isFocusMode ? id : undefined}
              sermonTitle={planData?.sermonTitle ?? title}
            />
          </div>
        )
      }
    </div >
  );

  const renderFocusSidebarPoints = () => (
    <div className="p-5 flex-grow overflow-y-auto flex flex-col">
      <div className="flex justify-between items-center mb-3">
        <h3 className="text-lg font-semibold text-white dark:text-gray-100">{t('structure.outlinePoints')}</h3>

        {/* Generate outline points button */}
        {sermonId && (
          <button
            onClick={handleGenerateSermonPoints}
            disabled={isGeneratingSermonPoints || localSermonPoints.length > 0 || aiBlocked}
            className={`flex items-center text-xs font-medium px-2 py-1 bg-white dark:bg-gray-200 bg-opacity-20 dark:bg-opacity-20 rounded transition-colors ${localSermonPoints.length > 0 ? 'opacity-50 cursor-not-allowed' : 'hover:bg-opacity-30 dark:hover:bg-opacity-30'} text-white dark:text-gray-800`}
            title={localSermonPoints.length > 0
              ? t('structure.outlinePointsExist', { defaultValue: 'Structure points already exist' })
              : aiBlocked
                ? t('settings.usage.aiUsageExhausted')
              : t('structure.generateSermonPoints', { defaultValue: 'Generate structure points' })}
          >
            {isGeneratingSermonPoints ? (
              <svg className="animate-spin h-3 w-3 mr-1" xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24">
                <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4"></circle>
                <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"></path>
              </svg>
            ) : (
              <SparklesIcon className="h-3 w-3 mr-1" />
            )}
            {isGeneratingSermonPoints ? t('common.generating', { defaultValue: 'Generating...' }) : t('structure.generate', { defaultValue: 'Generate' })}
          </button>
        )}
      </div>
            {/* The list a point is carried in while one section is in focus: rows are put among the rows here. Each
                row keeps its 8px of spacing outside its box, and the gap a carried row leaves has the same. */}
            <ul
              {...(pointsHeld ? {} : moverContainerProps(pointsListId, OUTLINE_ACCEPTS))}
              className="min-h-8 flex-grow"
            >
              {localSermonPoints.map((point) => {
                const pointLocked = isPointLocked(point.id);
                const thoughtCount = thoughtsPerSermonPoint[point.id] ?? 0;
                const hasThoughtCount = thoughtCount > 0;
                return (
                <React.Fragment key={point.id}>
                {wideGap?.before === point.id && <li key="mover-gap" role="presentation" className="mb-2">{pointGap(wideGap.height, 0)}</li>}
                {/* A row is not lifted while its title is edited: the hand that types is not the hand that carries. */}
                <MoverGripItem as="li" id={point.id} kind={POINT_KIND} disabled={pointStaysPut(point.id)}
                  {...moverContainerProps(subPointListId(point.id), pointsHeld ? '' : OUTLINE_ACCEPTS, 'list', OUTLINE_RIGHT_BAND)}
                  data-mover-copy-class="bg-slate-700 text-white"
                  className="relative rounded p-2 mb-2 hover:bg-white/15 dark:hover:bg-gray-200/15">
                  {(gripProps) => (
                    <>
                      <div className={`relative flex min-h-[28px] items-start ${hoverActions.row}`}>
                        {/* The grip: the one part of the row that lifts it */}
                        <div
                          {...(gripProps ?? {})}
                          data-testid={gripProps ? `point-grip-${point.id}` : undefined}
                          title={gripProps ? t('common.dragToReorder', { defaultValue: 'Drag to reorder' }) : undefined}
                          className={`mr-2 mt-0.5 h-5 w-5 shrink-0 text-white dark:text-gray-100 ${
                            gripProps ? 'cursor-grab' : 'cursor-default opacity-50'
                          }`}
                        >
                          {!pointLocked && <Bars3Icon className="h-5 w-5" />}
                        </div>

                        {/* Edit form or display */}
                        {editingPointId === point.id ? (
                          <div className="flex-grow flex items-center space-x-1">
                            <input
                              ref={editInputRef}
                              type="text"
                              value={editingText}
                              onChange={(e) => setEditingText(e.target.value)}
                              onKeyDown={(e) => { if (e.key === 'Enter') handleSaveEdit(); if (e.key === 'Escape') handleCancelEdit(); }}
                              className="flex-grow p-1 text-sm bg-white/90 dark:bg-gray-100/90 text-gray-800 dark:text-gray-800 rounded border border-white/30 dark:border-gray-300 focus:outline-none focus:border-white dark:focus:border-gray-400"
                              placeholder={t('structure.editPointPlaceholder')}
                              autoFocus
                            />
                            <button aria-label={t(TRANSLATION_COMMON_SAVE)} onClick={handleSaveEdit} className="p-1 text-green-400 hover:text-green-300">
                              <CheckIcon className="h-5 w-5" />
                            </button>
                            <button aria-label={t(TRANSLATION_COMMON_CANCEL)} onClick={handleCancelEdit} className="p-1 text-red-400 hover:text-red-300">
                              <XMarkIcon className="h-5 w-5" />
                            </button>
                          </div>
                        ) : (
                          <>
                            <div
                              className={`min-w-0 flex-1 ${sidebarTitleRoom(hasThoughtCount, Boolean(onMovePoint))}`}
                            >
                              <span
                                className="block min-w-0 whitespace-normal break-words text-sm leading-snug text-white dark:text-gray-100"
                                title={point.text}
                                onDoubleClick={() => {
                                  if (!pointLocked) handleStartEdit(point);
                                }}
                              >
                                <ScriptureText text={point.text} tone="inherit" />
                              </span>
                            </div>
                            {!pointLocked && (
                              <div
                                className={`absolute top-1/2 flex -translate-y-1/2 items-center space-x-1 rounded bg-black/10 backdrop-blur-[1px] transition-opacity duration-100 ${hoverActions.actions} ${
                                  hasThoughtCount ? 'right-7' : 'right-0'
                                }`}
                              >
                                {/* Another place or another section without carrying: the keyboard's way to move a point. */}
                                {onMovePoint && !recordingPoints.has(point.id) && (
                                  <button aria-label={t('structure.movePoint')} title={t('structure.movePoint')} onClick={() => onMovePoint(point.id)} className="p-1 text-white/70 dark:text-gray-400 hover:text-white dark:hover:text-gray-200">
                                    <ArrowsUpDownIcon className="h-4 w-4" />
                                  </button>
                                )}
                                <button aria-label={t('common.edit')} onClick={() => handleStartEdit(point)} className="p-1 text-white/70 dark:text-gray-400 hover:text-white dark:hover:text-gray-200">
                                  <PencilIcon className="h-4 w-4" />
                                </button>
                                <button aria-label={t('common.delete')} onClick={() => setDeletePointId(point.id)} className="p-1 text-white/70 dark:text-gray-400 hover:text-white dark:hover:text-gray-200">
                                  <TrashIcon className="h-4 w-4" />
                                </button>
                              </div>
                            )}
                            {hasThoughtCount && (
                              <span className="absolute right-0 top-1/2 inline-flex h-5 min-w-[20px] -translate-y-1/2 shrink-0 items-center justify-center rounded-full bg-white px-1.5 text-xs leading-none align-middle tabular-nums text-gray-700 dark:bg-gray-200 dark:text-gray-700">
                                {thoughtCount}
                              </span>
                            )}
                          </>
                        )}
                      </div>
                      {/* Sub-points in sidebar */}
                      {((point.subPoints?.length ?? 0) > 0 || !pointLocked) && (
                        <SubPointList
                          subPoints={point.subPoints ?? []}
                          outlinePointId={point.id}
                          isPointLocked={pointLocked}
                          onAdd={handleAddSubPoint}
                          onEdit={handleEditSubPoint}
                          onDelete={handleDeleteSubPoint}
                          onTitleDraftChange={reportTitleDraft}
                          carry={{ outline: planForHand, inPointRow: true, held: pointStaysPut(point.id) }}
                          onMove={recordingPoints.has(point.id) ? undefined : onMoveSubPoint}
                          getAffectedThoughtCount={(spId) => items.filter((it) => it.subPointId === spId).length}
                          t={t}
                          isSidebar={true}
                        />
                      )}
                    </>
                  )}
                </MoverGripItem>
                </React.Fragment>
              )})}
              {wideGap && wideGap.before === null && <li role="presentation" className="mb-2">{pointGap(wideGap.height, 0)}</li>}

	              {addingNewPoint ? (
	                <div className="mt-2 flex items-center space-x-1">
	                  <input
	                    ref={addInputRef}
	                    type="text"
	                    value={newPointText}
	                    onChange={(e) => setNewPointText(e.target.value)}
	                    onKeyDown={(e) => { if (e.key === 'Enter') handleAddPoint(); if (e.key === 'Escape') cancelAddingNewPoint(); }}
	                    placeholder={t('structure.addPointPlaceholder')}
	                    className="flex-grow p-2 text-sm bg-white/90 dark:bg-gray-100/90 text-gray-800 dark:text-gray-800 rounded border border-white/30 dark:border-gray-300 focus:outline-none focus:border-white dark:focus:border-gray-400"
	                    autoFocus
                  />
                  <button aria-label={t(TRANSLATION_COMMON_SAVE)} onClick={handleAddPoint} className="p-1 text-green-400 hover:text-green-300">
                    <CheckIcon className="h-5 w-5" />
                  </button>
	                  <button aria-label={t(TRANSLATION_COMMON_CANCEL)} onClick={cancelAddingNewPoint} className="p-1 text-red-400 hover:text-red-300">
	                    <XMarkIcon className="h-5 w-5" />
	                  </button>
	                </div>
	              ) : (
	                <button
	                  onClick={startAddingNewPoint}
	                  className="mt-2 flex items-center justify-center w-full p-2 bg-white/10 dark:bg-gray-200/10 rounded text-white/80 dark:text-gray-600 hover:bg-white/20 dark:hover:bg-gray-200/20 hover:text-white dark:hover:text-gray-800 transition-colors"
	                >
                  <PlusIcon className="h-4 w-4 mr-1" />
                  <span>{t('structure.addPointButton')}</span>
                </button>
              )}
            </ul>
    </div>
  );

  const renderRecordingRecovery = () => sermonId ? (
    <RecordingDraftBanner context="outline" contextId={outlineRecordingContextId(sermonId, id)}
      isProcessing={isRecordingAudio} resendDisabled={transcriptionBlocked || allPointsBlocked}
      onResend={async (blob, source) => {
        const destination = source.destination;
        if (!destination || destination.sectionId !== id) throw new Error('The original recording section is not available');
        if (destination.pointId) {
          const point = localSermonPoints.find(item => item.id === destination.pointId);
          if (!point || isPointLocked(point.id) || (destination.subPointId && !point.subPoints?.some(item => item.id === destination.subPointId))) {
            throw new Error('The original recording point is not available');
          }
        }
        return Boolean(await recordAudioThought({ audioBlob: blob, source, sermonId, sectionId: id,
          ownerId: recordingOwner.ownerId, isCurrent: recordingOwner.isCurrent,
          pointId: destination.pointId, subPointId: destination.subPointId,
          setIsRecordingAudio, setAudioError: setSectionAudioError, setLimitReached: setAudioLimitReached,
          onAudioThoughtCreated, t, errorContext: 'Restoring structure recording:' }));
      }} />
  ) : null;

  const renderFocusContent = () => (
      <div
        {...sectionLaneProps}
        className={`flex-grow w-full min-w-0 md:min-w-[500px] lg:min-w-[700px] xl:min-w-[900px] min-h-[600px] overflow-y-auto px-1 sm:px-6 pb-6 pt-20 md:p-6 ${UI_COLORS.neutral.bg} dark:${UI_COLORS.neutral.darkBg} rounded-lg border-2 shadow-lg transition-all ${borderColor} dark:${UI_COLORS.neutral.darkBorder} ${sectionLaneHeld ? "ring-2 ring-blue-400 dark:ring-blue-500" : ""} relative`}
        style={headerColor ? { borderColor: headerColor } : {}}
      >
        {renderRecordingRecovery()}
        {/* Sidebar toggle button for small screens */}
        <button
          onClick={() => setIsSidebarVisible(!isSidebarVisible)}
          className="md:hidden absolute top-4 left-4 z-10 p-2 bg-white dark:bg-gray-800 rounded-full shadow-lg border border-gray-200 dark:border-gray-700 hover:bg-gray-50 dark:hover:bg-gray-700 transition-colors"
          title={isSidebarVisible ? t('structure.hideSidebar') : t('structure.showSidebar')}
        >
          <svg
            className={`w-5 h-5 text-gray-600 dark:text-gray-400 transition-transform ${isSidebarVisible ? 'rotate-180' : ''}`}
            fill="none"
            stroke="currentColor"
            viewBox="0 0 24 24"
          >
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5l7 7-7 7" />
          </svg>
        </button>

        <div className="space-y-6 md:space-y-6 space-y-8">
          {looseSketches}
          {/* In focus mode, show outline points and unassigned thoughts */}
          {localSermonPoints && localSermonPoints.length > 0 ? (
            <>
              {localSermonPoints.map((point) => (
                <div key={point.id} className="pb-4">
                  {renderPoint(point)}
                </div>
              ))}
              {/* Unassigned thoughts section */}
              {renderUnassignedThoughtsSection(unassignedItemsForDisplay)}
            </>
          ) : (
            /* When no outline points exist, show all items including unassigned ones */
            sectionLane.empty && !sectionLane.gap && !looseSketchCount ? (
              <div className={`p-4 text-center ${UI_COLORS.muted.text} dark:${UI_COLORS.muted.darkText} border-dashed border-2 border-blue-300 dark:border-blue-600`}>
                {t('structure.noEntries')}
              </div>
            ) : null
          )}
          {!hasPoints && (items.length > 0 || sectionLane.gap) && (
            <div className="space-y-4">
              {withGap(items, item => item.id, sectionLane.gap, item => renderThoughtItem(item))}
            </div>
          )}
        </div>
      </div>
  );

  const renderNormalHeader = () => (
    <div className="relative mb-2 rounded-t-md">
      <div
        className="flex flex-wrap items-center justify-between gap-2 p-3"
        style={headerBgStyle}
      >
        <h2 className="flex min-w-0 max-w-full flex-wrap items-center gap-y-1 text-lg font-bold text-white">
          <span className="flex items-center gap-2">
            {title}
            {id === 'introduction' && (
              <SermonSectionGuidanceTooltip t={t} section="introduction" popoverAlignment="left" />
            )}
            {id === 'conclusion' && (
              <SermonSectionGuidanceTooltip t={t} section="conclusion" popoverAlignment="left" />
            )}
          </span>
          <div
            className="ml-2 flex overflow-hidden rounded-full text-xs relative select-none cursor-default hover:ring-2 hover:ring-white"
            onMouseEnter={() => setShowTooltip(true)}
            onMouseLeave={() => setShowTooltip(false)}
            title={t('structure.assignedUnassignedTooltip', {
              assigned: assignedItems,
              unassigned: unassignedItems
            })}
          >
            <span className="bg-green-500 bg-opacity-40 px-2 py-0.5 text-white">
              {assignedItems}
            </span>
            <span className="bg-gray-500 px-2 py-0.5 text-white">
              {unassignedItems}
            </span>
            {showTooltip && (
              <div className="absolute bottom-full left-1/2 -translate-x-1/2 mb-2 p-2 bg-gray-800 dark:bg-gray-900 text-white dark:text-gray-100 text-xs rounded shadow-lg w-48 z-10 whitespace-normal">
                {t('structure.assignedUnassignedTooltip', {
                  assigned: assignedItems,
                  unassigned: unassignedItems
                })}
              </div>
            )}
          </div>
        </h2>
        <div className="flex shrink-0 items-center gap-2">
          {/* Mic button (normal mode) */}
	          {sermonId && onAudioThoughtCreated && isPointAudioSection(id) && (
	            <div className="relative" ref={normalModePopoverRef}>
              <button
                onClick={() => {
                  if (transcriptionBlocked) return;
                  debugLog('Column: mic button clicked', { sectionId: id });
                  setShowAudioPopover((v) => !v);
                }}
                disabled={allPointsBlocked || transcriptionBlocked}
                className={`p-1 rounded-full transition-colors ${(allPointsBlocked || transcriptionBlocked) ? 'bg-white bg-opacity-10 cursor-not-allowed opacity-50' : 'bg-white bg-opacity-20 hover:bg-opacity-30'}`}
                title={transcriptionBlocked ? transcriptionUnavailableLabel : allPointsBlocked ? t(TRANSLATION_STRUCTURE_ALL_POINTS_BLOCKED, { defaultValue: DEFAULT_ALL_POINTS_BLOCKED_TEXT }) : t(TRANSLATION_STRUCTURE_RECORD_AUDIO, { defaultValue: DEFAULT_RECORD_AUDIO_TEXT })}
                aria-label={transcriptionBlocked ? transcriptionUnavailableLabel : allPointsBlocked ? t(TRANSLATION_STRUCTURE_ALL_POINTS_BLOCKED, { defaultValue: DEFAULT_ALL_POINTS_BLOCKED_TEXT }) : t(TRANSLATION_STRUCTURE_RECORD_AUDIO, { defaultValue: DEFAULT_RECORD_AUDIO_TEXT })}
              >
                <MicrophoneIcon className="h-4 w-4 text-white" />
              </button>
              {showAudioPopover && (
                <div ref={normalAudioPanelRef} className="absolute right-0 mt-2 z-50 w-[320px]">
                  <div className="w-full p-3 bg-white dark:bg-gray-800 rounded-lg shadow-lg border border-gray-200 dark:border-gray-700">
	                    <AudioRecorder
	                      key={recordingOwner.key}
	                      onDiscardRecording={() => recordingOwner.discard('section')}
	                      variant="mini"
	                      hideKeyboardShortcuts={true}
	                      autoStart={true}
                        disabled={allPointsBlocked || transcriptionBlocked}
                        title={transcriptionBlocked ? transcriptionUnavailableLabel : undefined}
                        transcriptionError={normalAudioError}
                        transcriptionLimitReached={audioLimitReached}
                        onClearError={() => setNormalAudioErrorSafely(null)}
	                      onRecordingComplete={(audioBlob) => {
                          if (transcriptionBlocked) return;
	                        void recordAudioThought({
	                          audioBlob,
	                          sectionId: id,
	                          sermonId,
                ownerId: recordingOwner.ownerId,
                isCurrent: recordingOwner.isCurrent,
                onDraftCaptured: draftId => recordingOwner.remember('section', draftId),
	                          setIsRecordingAudio,
	                          setAudioError: setNormalAudioErrorSafely,
	                          setLimitReached: setAudioLimitReached,
	                          onAudioThoughtCreated,
	                          t,
	                          onSuccess: () => setShowAudioPopover(false),
	                          errorContext: 'Error recording audio thought (normal mode):',
	                        });
	                      }}
	                      isProcessing={isRecordingAudio}
                      onError={(error) => {
                        setNormalAudioErrorSafely(error);
                        setIsRecordingAudio(false);
                      }}
                    />
                  </div>
                </div>
              )}
            </div>
          )}
          {onAddThought && (
            <button
              onClick={() => {
                debugLog('Structure: add thought clicked', { sectionId: id, isFocusMode, sermonId });
                onAddThought(id);
              }}
              disabled={allPointsBlocked}
              className={`p-1 rounded-full transition-colors ${allPointsBlocked ? 'bg-white bg-opacity-10 cursor-not-allowed opacity-50' : 'bg-white bg-opacity-20 hover:bg-opacity-30'}`}
              title={allPointsBlocked ? t(TRANSLATION_STRUCTURE_ALL_POINTS_BLOCKED, { defaultValue: DEFAULT_ALL_POINTS_BLOCKED_TEXT }) : t('structure.addThoughtToSection', { section: title })}
            >
              <PlusIcon className="h-4 w-4 text-white" />
            </button>
          )}
          {showFocusButton && onToggleFocusMode && (
            <button
              onClick={() => onToggleFocusMode(id)}
              className="p-1 bg-white bg-opacity-20 rounded-full hover:bg-opacity-30 transition-colors"
              title={t('structure.focusMode')}
            >
              <svg xmlns="http://www.w3.org/2000/svg" className="h-4 w-4 text-white" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M3.75 3.75v4.5m0-4.5h4.5m-4.5 0L9 9M3.75 20.25v-4.5m0 4.5h4.5m-4.5 0L9 15M20.25 3.75h-4.5m4.5 0v4.5m0-4.5L15 9m5.25 11.25h-4.5m4.5 0v-4.5m0 4.5L15 15" />
              </svg>
            </button>
          )}
          {onSwitchPage && (
            <button
              onClick={() => onSwitchPage?.(id)}
              className="p-1 bg-white bg-opacity-20 rounded-full hover:bg-opacity-30 transition-colors"
              title={t('structure.switchToPlan', { defaultValue: 'Switch to Plan view' })}
              aria-label={t('structure.switchToPlan', { defaultValue: 'Switch to Plan view' })}
            >
              <SwitchViewIcon className="h-4 w-4 text-white" />
            </button>
          )}
        </div>
      </div>

      {/* Global accept/reject buttons for AI sort - only show when in diff mode and there are highlighted items */}
      {isDiffModeActive && hasHighlightedItems && (
        <div className={`px-3 py-2 ${UI_COLORS.neutral.bg} dark:${UI_COLORS.neutral.darkBg} border-t ${UI_COLORS.neutral.border} dark:${UI_COLORS.neutral.darkBorder} flex justify-between items-center`}>
          <span className={`text-xs font-medium ${UI_COLORS.muted.text} dark:${UI_COLORS.muted.darkText}`}>
            {t('structure.aiSuggestions', { defaultValue: 'AI Suggestions' })}
          </span>
          <div className="flex space-x-2">
            {/* Accept all button */}
            <button
              onClick={() => onKeepAll?.(id)}
              disabled={isApplyingSort}
              className={`px-2 py-1 text-xs font-medium rounded ${UI_COLORS.success.bg} dark:${UI_COLORS.success.darkBg} ${UI_COLORS.success.text} dark:${UI_COLORS.success.darkText} hover:bg-green-500 dark:hover:bg-green-600 transition-colors shadow-sm flex items-center`}
            >
              <CheckIcon className="h-3 w-3 mr-1" />
              {t('structure.acceptAll', { defaultValue: 'Accept all' })}
            </button>

            {/* Reject all button */}
            <button
              onClick={() => onRevertAll?.(id)}
              disabled={isApplyingSort}
              className="px-2 py-1 text-xs font-medium rounded bg-orange-700 dark:bg-orange-700 text-white hover:bg-orange-800 dark:hover:bg-orange-800 transition-colors shadow-sm flex items-center"
            >
              <ArrowUturnLeftIcon className="h-3 w-3 mr-1" />
              {t('structure.rejectAll', { defaultValue: 'Reject all' })}
            </button>
          </div>
        </div>
      )}

      {/* SermonOutline points display */}
      {localSermonPoints && localSermonPoints.length > 0 && (
        <div className={`bg-opacity-80 p-2 text-sm font-normal text-white border-t border-white`}
          style={headerBgStyle ? { ...headerBgStyle, opacity: 0.8 } : {}}>
          <ul className="list-disc pl-4 space-y-1">
            {localSermonPoints.map((point: SermonPoint) => (
              <li key={point.id}>
                <div className="flex items-center">
                  <span><ScriptureText text={point.text} tone="inherit" /></span>
                  {thoughtsPerSermonPoint[point.id] > 0 && (
                    <span className="ml-2 inline-flex h-5 min-w-[20px] items-center justify-center rounded-full bg-white px-1.5 text-xs leading-none align-middle tabular-nums text-gray-700">
                      {thoughtsPerSermonPoint[point.id]}
                    </span>
                  )}
                </div>
                {point.subPoints && point.subPoints.length > 0 && (
                  <ul className="ml-2 mt-0.5 space-y-0.5">
                    {sortSubPointsByPosition(point.subPoints).map((sp) => (
                      <li key={sp.id} className="text-xs text-white/70 flex items-center gap-1.5">
                        <span className="w-1 h-1 rounded-full bg-white/50 flex-shrink-0" />
                        <ScriptureText text={sp.text} tone="inherit" />
                      </li>
                    ))}
                  </ul>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
  const renderAddPointButton = () => {
    if (isFocusMode || !onAddOutlinePoint) return null;
    return (
      <div className="flex justify-center mt-2 mb-6">
	        {!addingNewPoint ? (
	          <button
	            onClick={startAddingNewPoint}
	            className="flex items-center justify-center gap-1.5 px-3 py-1.5 text-sm font-medium text-gray-500 hover:text-gray-700 dark:text-gray-400 dark:hover:text-gray-200 bg-gray-50 hover:bg-gray-100 dark:bg-gray-800/50 dark:hover:bg-gray-800 border border-dashed border-gray-300 dark:border-gray-700/50 hover:border-gray-400 dark:hover:border-gray-600 rounded-lg transition-colors min-w-[160px]"
	          >
            <PlusIcon className="h-4 w-4" />
            <span>{t('structure.addOutlinePoint', { defaultValue: 'Add structure point' })}</span>
          </button>
        ) : (
          <div className={`w-full max-w-md p-4 rounded-lg border-2 border-dashed border-blue-400 bg-blue-50 dark:bg-blue-900/20 shadow-sm animate-in fade-in zoom-in duration-200`}>
	            <div className="flex items-center gap-2">
	              <input
	                ref={addInputRef}
	                type="text"
	                value={newPointText}
	                onChange={(e) => setNewPointText(e.target.value)}
                placeholder={t('structure.newOutlinePointName', { defaultValue: 'New point name...' })}
                className="flex-1 px-3 py-2 text-sm bg-white dark:bg-gray-800 text-gray-900 dark:text-gray-100 rounded-md border border-gray-300 dark:border-gray-600 focus:outline-none focus:ring-2 focus:ring-blue-500 min-w-0"
	                onKeyDown={(e) => {
	                  if (e.key === 'Enter') handleInsertSave(localSermonPoints.length, newPointText);
	                  if (e.key === 'Escape') {
	                    cancelAddingNewPoint();
	                  }
	                }}
	              />
              <button
                onClick={() => handleInsertSave(localSermonPoints.length, newPointText)}
                disabled={!newPointText.trim()}
                className="px-3 py-2 bg-blue-600 hover:bg-blue-700 disabled:bg-blue-400 dark:bg-blue-600 dark:hover:bg-blue-700 text-white rounded-md text-sm font-medium transition-colors"
              >
                {t(TRANSLATION_COMMON_SAVE, { defaultValue: 'Save' })}
              </button>
	              <button
	                onClick={cancelAddingNewPoint}
	                className="px-3 py-2 bg-gray-200 hover:bg-gray-300 dark:bg-gray-700 dark:hover:bg-gray-600 text-gray-700 dark:text-gray-200 rounded-md text-sm font-medium transition-colors"
	              >
                {t(TRANSLATION_COMMON_CANCEL, { defaultValue: 'Cancel' })}
              </button>
            </div>
          </div>
        )}
      </div>
    );
  };

  const renderNormalBody = () => (
      <div
        {...bodyMoverProps}
        className={`min-h-[300px] ${structureBodyPaddingClass} ${UI_COLORS.neutral.bg} dark:${UI_COLORS.neutral.darkBg} rounded-b-md border-2 shadow-lg transition-all ${borderColor} dark:${UI_COLORS.neutral.darkBorder} ${sectionLaneHeld ? "ring-2 ring-blue-400 dark:ring-blue-500" : ""}`}
        style={headerColor ? { borderColor: headerColor } : {}}
      >
        {renderRecordingRecovery()}
        {looseSketches}
        {/* Show outline points with grouped thoughts */}
        {localSermonPoints && localSermonPoints.length > 0 ? (
          <div className="space-y-6">
            {/* The points of the section; each is lifted by its grip and put between the points of any section. */}
                  <div>
                    {localSermonPoints.map((point, index) => (
                      <React.Fragment key={`frag-${point.id}`}>
                        {wideGap?.before === point.id && pointGap(wideGap.height)}

                        {/* Inline input for inserting a new point */}
                        {insertPointIndex === index && (
                          <div className={`min-h-[84px] rounded-lg border-2 border-dashed border-blue-400 bg-blue-50 dark:bg-blue-900/20 shadow-sm animate-in fade-in slide-in-from-top-2 duration-200 flex items-center`}>
                            <div className="flex w-full items-center gap-2 px-4">
                              <input
                                ref={insertInputRef}
                                type="text"
                                value={insertPointText}
                                onChange={(e) => setInsertPointText(e.target.value)}
                                placeholder={t('structure.newOutlinePointName', { defaultValue: 'New point name...' })}
                                className="flex-1 px-3 py-2 text-sm bg-white dark:bg-gray-800 text-gray-900 dark:text-gray-100 rounded-md border border-gray-300 dark:border-gray-600 focus:outline-none focus:ring-2 focus:ring-blue-500 min-w-0"
	                                onKeyDown={(e) => {
	                                  if (e.key === 'Enter') handleInsertSave(index);
	                                  if (e.key === 'Escape') {
	                                    closeInsertPointForm();
	                                  }
	                                }}
	                              />
                              <button
                                onClick={() => handleInsertSave(index)}
                                disabled={!insertPointText.trim()}
                                className="px-3 py-2 bg-blue-600 hover:bg-blue-700 disabled:bg-blue-400 dark:bg-blue-600 dark:hover:bg-blue-700 text-white rounded-md text-sm font-medium transition-colors"
                              >
                                {t(TRANSLATION_COMMON_SAVE, { defaultValue: 'Save' })}
                              </button>
	                              <button
	                                onClick={closeInsertPointForm}
	                                className="px-3 py-2 bg-gray-200 hover:bg-gray-300 dark:bg-gray-700 dark:hover:bg-gray-600 text-gray-700 dark:text-gray-200 rounded-md text-sm font-medium transition-colors"
	                              >
                                {t(TRANSLATION_COMMON_CANCEL, { defaultValue: 'Cancel' })}
                              </button>
                            </div>
                          </div>
                        )}

                        {/* The spacing to the next point is inside the block (`pb-4`): the gap a carried point leaves
                            is as tall as the block, so lifting moves nothing. */}
                        <MoverGripItem key={point.id} id={point.id} kind={POINT_KIND} disabled={pointStaysPut(point.id)}
                          className="relative group/container pb-4">
                          {(gripProps) => (
                            <>
                              {/* The divider that offers a new point here hides while anything is carried. */}
                              {!isFocusMode && onAddOutlinePoint && index > 0 && insertPointIndex !== index && (
                                <div
                                  className={`absolute left-0 right-0 h-4 -top-4 flex items-center justify-center cursor-pointer group/divider transition-opacity z-10 ${carried ? 'opacity-0 pointer-events-none' : 'opacity-0 hover:opacity-100'}`}
	                                  onClick={(e) => {
	                                    e.preventDefault();
	                                    e.stopPropagation();
	                                    openInsertPointForm(index);
	                                  }}
	                                >
                                  <div
                                    className="h-0.5 w-full rounded flex items-center justify-center relative"
                                    style={outlineInsertAccent.lineStyle}
                                  >
                                    <span
                                      className={`absolute inline-flex items-center justify-center rounded-full p-1 ring-1 ring-white/70 dark:ring-slate-800/80 transition-transform duration-150 group-hover/divider:scale-105 ${outlineInsertAccent.badgeClassName}`}
                                      style={outlineInsertAccent.badgeShadowStyle}
                                    >
                                      <PlusIcon className="h-4 w-4" />
                                    </span>
                                  </div>
                                </div>
                              )}
                              {renderPoint(point, {
                                gripProps,
                                onEditPoint: handleStartEdit,
                                onDeletePoint: setDeletePointId,
                                onMovePoint: recordingPoints.has(point.id) ? undefined : onMovePoint,
                                onMoveSubPoint,
                                onSaveEdit: handleSaveEditDirect,
                              })}
                            </>
                          )}
                        </MoverGripItem>
                      </React.Fragment>
                    ))}
                    {wideGap && wideGap.before === null && pointGap(wideGap.height)}
                  </div>

            {/* Bottom Add Point Button for normal mode */}
            {localSermonPoints.length > 0 && renderAddPointButton()}

            {renderUnassignedThoughtsSection(unassignedItemsForDisplay)}
          </div>
        ) : (
          /* Fallback: show all items in simple list if no outline points exist. The thought in the hand stays
             rendered (hidden) even when the list looks empty without it. */
          <div className={sectionLane.empty && !sectionLane.gap ? "space-y-6" : "space-y-4"}>
            {/* The first point of the section arrives at its top; the thoughts here stay as they are, unassigned. */}
            {firstPointGap !== null && pointGap(firstPointGap, 0)}
            {renderAddPointButton()}
            {withGap(items, item => item.id, sectionLane.gap, item => renderThoughtItem(item))}
            {sectionLane.empty && !sectionLane.gap && !looseSketchCount && (
              <div className={`p-4 text-center ${UI_COLORS.muted.text} dark:${UI_COLORS.muted.darkText} border-dashed border-2 border-blue-300 dark:border-blue-600`}>
                {t('structure.noEntries')}
              </div>
            )}
          </div>
        )}
        {/* Room below the last card: the column body reaches past it */}
        <div id="dummy-drop-zone" className="h-8" />
      </div>
  );

  // Render in focus mode (vertical layout with sidebar)
  if (isFocusMode) {
    return (
      <>
        <FocusModeLayout
          className={className}
          sidebar={(
            <FocusSidebar
              visible={isSidebarVisible}
              style={headerBgStyle}
              header={renderFocusSidebarHeader()}
              actions={renderFocusSidebarActions()}
              points={renderFocusSidebarPoints()}
            />
          )}
          content={renderFocusContent()}
        />
        <DeletePointConfirmModal
          isOpen={!!deletePointId}
          onClose={() => setDeletePointId(null)}
          onConfirm={confirmDeletePoint}
          pointName={pointToDeleteDetail?.text || ''}
          thoughtCount={deletePointId ? itemIndex.byPoint.get(deletePointId)?.items.length ?? 0 : 0}
          hasPlanText={deletePointHasPlanText}
        />
      </>
    );
  }

  // Normal mode UI (non-focused)
  return (
    <div className={`flex flex-col ${className}`}>
      {renderNormalHeader()}
      {renderNormalBody()}
      <DeletePointConfirmModal
        isOpen={!!deletePointId}
        onClose={() => setDeletePointId(null)}
        onConfirm={confirmDeletePoint}
        pointName={pointToDeleteDetail?.text || ''}
        thoughtCount={deletePointId ? itemIndex.byPoint.get(deletePointId)?.items.length ?? 0 : 0}
        hasPlanText={deletePointHasPlanText}
      />
    </div>
  );
}
