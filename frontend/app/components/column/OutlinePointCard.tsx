"use client";


import { PlusIcon, CheckIcon, XMarkIcon, TrashIcon, Bars3Icon, SparklesIcon, ChevronDownIcon, ArrowsUpDownIcon } from '@heroicons/react/24/outline';
import React from 'react';

import { THOUGHT_KIND, thoughtLaneId } from '@/(pages)/(private)/sermons/[id]/structure/thoughtMover';
import { ScriptureText } from '@/components/bible/ScriptureLinks';
import { FocusRecorderButton } from '@/components/FocusRecorderButton';
import { LockToggleButton } from '@/components/LockToggleButton';
import { useOutlineTitleDraft } from '@/components/plan-editor/OutlineTitleDrafts';
import { noteAddOnHoverClass } from '@/components/PointNote';
import { NodeSketches } from '@/components/sermon/scratch/PlacedSketches';
import { useStructureWriter } from '@/components/sermon/structureWriter';
import { OutlinePointGuidanceTooltip } from '@/components/SermonGuidanceTooltips';
import hoverActions from '@/components/ui/HoverActions.module.css';
import { useRecordingOwner } from '@/hooks/useRecordingOwner';
import { moverContainerProps, useMoverCarried, useMoverGap, type MoverGripProps } from '@/mover/react';
import { getOutlinePointAiSortState } from '@/utils/aiSorting';
import { debugLog } from '@/utils/debugMode';
import { structurePointHeaderPaddingClass } from '@/utils/structureBoardLayout';
import { capitalizeFirstLetter, changedCapitalizedTitle } from '@/utils/textNormalization';

import { recordAudioThought } from './audio';
import { BG_GRAY_LIGHTER_DARK, INLINE_EDIT_ACTION_BUTTON_BASE_CLASS, TRANSLATION_COMMON_CANCEL, TRANSLATION_COMMON_DELETE, TRANSLATION_COMMON_SAVE } from './constants';
import { SubPointList } from './SubPointList';
import { PointThoughtLane } from './ThoughtLanes';
import { getPlaceholderColors, getPointLockToggleLabel, getSectionIconClasses, isPointAudioSection, openPointEditor } from './utils';


import type { OnAudioThoughtCreated, ThoughtItemRenderer, Translate } from './types';
import type { SubPointActionHandlers } from './useSubPointActions';
import type { Item, SermonOutline, SermonPoint, SubPoint } from '@/models/models';
import type { FailureWords } from '@/utils/actionFailureMessage';
import type { OutlineTitleVersion } from '@/utils/sermonNoteText';
import type { BoardSection } from '@/utils/thoughtPlace';

// Component for rendering outline point placeholder with thoughts
export const OutlinePointCard: React.FC<{
  point: SermonPoint;
  pointItems: Item[];
  renderItem: ThoughtItemRenderer;
  containerId: string;
  onTogglePointLock?: (outlinePointId: string, isLocked: boolean) => Promise<void> | void;
  onToggleReviewed?: (outlinePointId: string, isReviewed: boolean) => Promise<void> | void;
  headerColor?: string;
  t: Translate;
  sermonId?: string;
  onAudioThoughtCreated?: OnAudioThoughtCreated;
  isFocusMode?: boolean;
  onAddThought?: (sectionId: string, outlinePointId?: string) => void;
  audioError?: FailureWords | null;
  setAudioError: (error: FailureWords | null) => void;
  onClearAudioError: () => void;
  onAiSortPoint?: (outlinePointId: string) => void;
  aiBlocked?: boolean;
  transcriptionBlocked?: boolean;
  transcriptionUnavailableLabel?: string;
  isSorting?: boolean;
  isSortReviewPending?: boolean;
  sortingOutlinePointId?: string | null;
  /**
   * For the grip that lifts the whole block (`MoverGripItem` around it); `null` or absent — the block is not lifted
   * here (it is locked, an AI review owns the board, one section is in focus).
   */
  gripProps?: MoverGripProps | null;
  onEditPoint?: (point: SermonPoint) => void;
  onDeletePoint?: (pointId: string) => void;
  /** Opens «Переместить…»: another place in the section or another section, without dragging. */
  onMovePoint?: (pointId: string) => void;
  onMoveSubPoint?: (subPointId: string) => void;
  // For inline edit in normal mode
  onSaveEdit?: (pointId: string, newText: string, openingText: string, version?: OutlineTitleVersion) => Promise<unknown> | void;
  // Sub-point operations
  onAddSubPoint?: SubPointActionHandlers['onAdd'];
  onEditSubPoint?: (outlinePointId: string, subPointId: string, newText: string, openingText: string, version?: OutlineTitleVersion) => void;
  onSetPointNote?: (pointId: string, note?: string) => void;
  onSetSubPointNote?: (pointId: string, subPointId: string, note?: string) => void;
  onDeleteSubPoint?: (outlinePointId: string, subPointId: string) => void;
  /** Told when the block starts and stops recording or sending a take (its own microphone or a sub-point's). */
  onRecordingChange?: (pointId: string, busy: boolean) => void;
  onRecordingFailure?: (pointId: string) => void;
  onTitleDraftChange?: (pointId: string, active: boolean) => void;
  handOutline?: SermonOutline;
  carryHeld?: boolean;
  showNotes?: boolean;
}> = ({
  point,
  pointItems,
  renderItem,
  containerId,
  onTogglePointLock,
  onToggleReviewed,
  headerColor,
  t,
  sermonId,
  onAudioThoughtCreated,
  isFocusMode,
  onAddThought,
  audioError,
  setAudioError,
  onClearAudioError,
  onAiSortPoint,
  aiBlocked = false,
  transcriptionBlocked = false,
  transcriptionUnavailableLabel,
  isSorting = false,
  isSortReviewPending = false,
  sortingOutlinePointId,
  gripProps,
  onEditPoint,
  onDeletePoint,
  onMovePoint,
  onMoveSubPoint,
  onSaveEdit,
  onAddSubPoint,
  onEditSubPoint,
  onSetPointNote,
  onSetSubPointNote,
  onDeleteSubPoint,
  onRecordingChange,
  onRecordingFailure,
  onTitleDraftChange,
  handOutline,
  carryHeld,
  showNotes = false,
  // eslint-disable-next-line sonarjs/cognitive-complexity -- dense UI component with multiple conditional controls
}) => {
  const { captureNoteEdit } = useStructureWriter();
  const recordingOwner = useRecordingOwner(JSON.stringify([sermonId, containerId, point.id]));
  const hasItems = pointItems.length > 0;
  const isPointLocked = hasItems && pointItems.every((item) => item.isLocked);
  const aiSortState = getOutlinePointAiSortState({
    items: pointItems,
    outlinePointId: point.id,
    aiBlocked,
    isSorting,
    isDiffModeActive: isSortReviewPending,
  });
  const isSortingThisPoint = isSorting && sortingOutlinePointId === point.id;

  const colors = getPlaceholderColors(containerId, headerColor);

  const [isCollapsed, setIsCollapsed] = React.useState<boolean>(false);
  // A collapsed point still takes a thought: its shell stands for its own lane and shows none of its cards, so the
  // thought goes to the end of that lane (`thoughtPlaceFromMover`). Open, the lane below is the place.
  const ownLaneId = thoughtLaneId({ section: containerId as BoardSection, pointId: point.id, subPointId: null });
  const shellGap = useMoverGap(ownLaneId);
  const carried = useMoverCarried();
  const isShellTarget = isCollapsed && carried?.kind === THOUGHT_KIND && shellGap !== null;

  // The microphones that are on in this block: the point's own ('') and each sub-point's. A block put into another
  // section is drawn anew there, and a take in progress would be lost with the old one — so the block is not lifted,
  // and not sent away by «Переместить…», while it records or sends a take.
  const [openMicrophones, setOpenMicrophones] = React.useState<ReadonlySet<string>>(() => new Set());
  const reportMicrophone = React.useCallback((owner: string, on: boolean) => {
    setOpenMicrophones(current => {
      if (current.has(owner) === on) return current;
      const next = new Set(current);
      if (on) next.add(owner); else next.delete(owner);
      return next;
    });
  }, []);
  const sending = React.useRef(new Set<string>());
  const [submittingRecordings, setSubmittingRecordings] = React.useState<ReadonlySet<string>>(() => new Set());
  const [subPointAudioErrors, setSubPointAudioErrors] = React.useState<Record<string, FailureWords>>({});

  const sendRecording = (slot: string, input: Omit<Parameters<typeof recordAudioThought>[0], 'setIsRecordingAudio'>) => {
    if (sending.current.has(slot)) return;
    // The recorder can release the microphone before the durable audio claim answers.
    sending.current.add(slot);
    setSubmittingRecordings(new Set(sending.current));
    const finish = (kept: boolean) => {
      sending.current.delete(slot);
      if (!recordingOwner.isCurrent()) return;
      if (!kept) onRecordingFailure?.(point.id);
      setSubmittingRecordings(new Set(sending.current));
    };
    void recordAudioThought({ ...input, setIsRecordingAudio: () => undefined }).then(thought => finish(Boolean(thought)), () => finish(false));
  };

  const isRecordingBusy = openMicrophones.size > 0 || submittingRecordings.size > 0;
  React.useLayoutEffect(() => {
    onRecordingChange?.(point.id, isRecordingBusy);
  }, [onRecordingChange, point.id, isRecordingBusy]);
  // The block is gone (the point was removed): it records nothing any more.
  React.useLayoutEffect(() => () => onRecordingChange?.(point.id, false), [onRecordingChange, point.id]);

  const setSubPointAudioError = React.useCallback((subPointId: string, error: FailureWords | null) => {
    setSubPointAudioErrors((previous) => {
      if (!error) {
        const next = { ...previous };
        delete next[subPointId];
        return next;
      }

      return { ...previous, [subPointId]: error };
    });
  }, []);

  // Local inline edit state (normal mode)
  const [isEditingLocally, setIsEditingLocally] = React.useState(false);
  React.useLayoutEffect(() => {
    if (!isEditingLocally || !onTitleDraftChange) return;
    onTitleDraftChange(point.id, true);
    return () => onTitleDraftChange(point.id, false);
  }, [isEditingLocally, onTitleDraftChange, point.id]);
  const [localEditText, setLocalEditText] = React.useState(point.text);
  const openingTitle = React.useRef(point.text);
  const localEditRef = React.useRef<HTMLInputElement>(null);
  const titleDraft = useOutlineTitleDraft(isEditingLocally && !isFocusMode ? point.id : null);
  React.useEffect(() => {
    if (isEditingLocally && localEditRef.current) {
      localEditRef.current.focus();
      localEditRef.current.select();
    }
  }, [isEditingLocally]);

  const closeLocalEdit = () => {
    setIsEditingLocally(false);
    setLocalEditText(point.text);
  };

  const handleLocalCancel = () => {
    titleDraft.cancel();
    closeLocalEdit();
  };

  const handleLocalSave = () => {
    const textToSave = changedCapitalizedTitle(localEditText, openingTitle.current);
    if (textToSave) {
      const version = titleDraft.opening()?.version;
      titleDraft.handoff(onSaveEdit?.(point.id, textToSave, openingTitle.current, ...(version ? [version] : [])));
    }
    closeLocalEdit();
  };

  const pointLockToggleLabel = getPointLockToggleLabel(isPointLocked, t);
  // The point's own "+" names the point: the column header has a "+" for the whole section.
  const addThoughtLabel = isPointLocked
    ? t('structure.pointLocked', { defaultValue: 'All thoughts in this structure point are locked' })
    : t('structure.addThoughtToPoint', { point: point.text });
  const pointToggleHandler = onTogglePointLock ?? onToggleReviewed;
  const canUseInlineRecorder = Boolean(sermonId && isPointAudioSection(containerId));
  const renderSubPointRecorder = canUseInlineRecorder
    ? (subPoint: SubPoint) => (
      // The point's own round recorder: a lane header has room for a button, not a bar.
      <FocusRecorderButton
        size="small"
        key={JSON.stringify([recordingOwner.key, subPoint.id])}
        onDiscardRecording={() => recordingOwner.discard(`sub:${subPoint.id}`)}
        disabled={isPointLocked || transcriptionBlocked}
        title={transcriptionBlocked ? transcriptionUnavailableLabel : undefined}
        transcriptionError={subPointAudioErrors[subPoint.id] ?? null}
        onClearError={() => setSubPointAudioError(subPoint.id, null)}
        onRecordingComplete={(audioBlob) => {
          if (transcriptionBlocked) return;
          if (!sermonId) return;
          sendRecording(subPoint.id, {
            audioBlob,
            sectionId: containerId,
            sermonId,
                ownerId: recordingOwner.ownerId,
                isCurrent: recordingOwner.isCurrent,
                onDraftCaptured: draftId => recordingOwner.remember('sub:' + subPoint.id, draftId),
            pointId: point.id,
            subPointId: subPoint.id,
            setAudioError: (error) => setSubPointAudioError(subPoint.id, error),
            onAudioThoughtCreated,
            t,
            errorContext: "Error recording audio for sub-point:",
          });
        }}
        isProcessing={submittingRecordings.has(subPoint.id)}
        onRecordingStateChange={(on) => reportMicrophone(subPoint.id, on)}
        onError={(error) => {
          onRecordingFailure?.(point.id);
          setSubPointAudioError(subPoint.id, error);
        }}
      />
    )
    : undefined;
  const aiSortTooltip = (() => {
    if (isSortingThisPoint) {
      return t("structure.sorting", { defaultValue: "Sorting..." });
    }
    switch (aiSortState.disabledReason) {
      case "quotaExhausted":
        return t("structure.aiSortPointDisabledQuotaExhausted", {
          defaultValue: "Not enough AI usage remaining.",
        });
      case "sorting":
        return t("structure.aiSortPointDisabledSorting", {
          defaultValue: "AI sorting is already running.",
        });
      case "review":
        return t("structure.aiSortPointDisabledReview", {
          defaultValue: "Review or revert current AI suggestions first.",
        });
      case "tooMany":
        return t("structure.aiSortPointDisabledTooMany", {
          defaultValue: "AI sorting supports up to 25 thoughts in one structure point.",
        });
      case "insufficientUnlocked":
        return t("structure.aiSortPointDisabledTooFewUnlocked", {
          defaultValue: "Need at least 2 unlocked thoughts in this structure point.",
        });
      default:
        return t("structure.aiSortPoint", {
          defaultValue: "Sort this structure point with AI. Locked thoughts stay fixed.",
        });
    }
  })();

  const titleControl = (
    isEditingLocally ? (
      <div className="flex-1 flex items-center gap-1 min-w-[9rem]">
        <input
          ref={localEditRef}
          type="text"
          value={localEditText}
          onChange={event => {
            titleDraft.change(event.target.value);
            setLocalEditText(capitalizeFirstLetter(event.target.value));
          }}
          onKeyDown={(e) => { if (e.key === 'Enter') handleLocalSave(); if (e.key === 'Escape') handleLocalCancel(); }}
          className="flex-1 px-2 py-0.5 text-sm bg-white dark:bg-gray-700 text-gray-800 dark:text-gray-100 rounded border border-gray-300 dark:border-gray-500 focus:outline-none focus:ring-1 focus:ring-blue-400 min-w-0"
        />
        <button aria-label={t(TRANSLATION_COMMON_SAVE)} onClick={handleLocalSave} className={`${INLINE_EDIT_ACTION_BUTTON_BASE_CLASS} text-green-600 hover:text-green-700 dark:text-green-400`}>
          <CheckIcon className="h-4 w-4" />
        </button>
        <button aria-label={t(TRANSLATION_COMMON_CANCEL)} onClick={handleLocalCancel} className={`${INLINE_EDIT_ACTION_BUTTON_BASE_CLASS} text-gray-500 hover:text-gray-700 dark:text-gray-400 dark:hover:text-gray-200`}>
          <XMarkIcon className="h-4 w-4" />
        </button>
      </div>
    ) : (
      <div className={`flex items-center gap-1.5 grow min-w-0 ${hoverActions.row}`}>
        {point.subPoints && point.subPoints.length > 0 && (
          <button
            onClick={(e) => {
              e.stopPropagation();
              setIsCollapsed(prev => !prev);
            }}
            disabled={isRecordingBusy}
            className="p-0.5 rounded hover:bg-black/5 dark:hover:bg-white/10 text-gray-500 dark:text-gray-400 transition-colors flex-shrink-0"
            title={isCollapsed ? t('common.expand') : t('common.collapse')}
            aria-label={isCollapsed ? t('common.expand') : t('common.collapse')}
          aria-expanded={!isCollapsed}
          >
            <ChevronDownIcon
              className={`h-3.5 w-3.5 transform transition-transform duration-200 ${
                isCollapsed ? '-rotate-90' : ''
              }`}
            />
          </button>
        )}
        <h4
          onClick={() => openPointEditor({
            point,
            isLocked: isPointLocked,
            isFocusMode,
            setLocalEditText: text => {
              openingTitle.current = text;
              titleDraft.open({ target: { kind: 'point', id: point.id }, text: point.text }, text);
              setLocalEditText(text);
            },
            setIsEditingLocally,
            onEditPoint,
          })}
          className={`font-medium text-sm min-w-0 truncate select-none ${isPointLocked ? 'cursor-default' : 'cursor-text hover:bg-black/5 dark:hover:bg-white/10 rounded px-1 -mx-1 transition-colors'} ${headerColor ? 'text-gray-800 dark:text-gray-200' : colors.headerText}`}
          title={!isPointLocked ? t('common.clickToEdit', { defaultValue: 'Click to edit' }) : undefined}
        >
          <ScriptureText text={point.text} />
        </h4>
        {isFocusMode && onAiSortPoint && (
          <button
            type="button"
            onClick={() => onAiSortPoint(point.id)}
            disabled={aiSortState.disabledReason !== null}
            title={aiSortTooltip}
            aria-label={aiSortTooltip}
            data-testid={`outline-point-ai-sort-${point.id}`}
            className={`p-1 rounded-full border transition-colors flex-shrink-0 focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-400 dark:focus-visible:ring-amber-300 ${
              isSortingThisPoint
                ? "bg-amber-100 dark:bg-amber-900/50 text-amber-700 dark:text-amber-200 border-amber-300 dark:border-amber-700"
                : aiSortState.disabledReason
                  ? "bg-white/10 text-gray-400 dark:text-gray-500 border-white/10 cursor-not-allowed opacity-60"
                  : "bg-amber-50 hover:bg-amber-100 dark:bg-amber-900/30 dark:hover:bg-amber-900/50 text-amber-700 dark:text-amber-200 border-amber-200 dark:border-amber-700"
            }`}
          >
            {isSortingThisPoint ? (
              <svg className="animate-spin h-4 w-4" xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24">
                <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4"></circle>
                <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"></path>
              </svg>
            ) : (
              <SparklesIcon className="h-4 w-4" />
            )}
          </button>
        )}
        {!isFocusMode && onMovePoint && !isPointLocked && (
          <button
            aria-label={t('structure.movePoint')}
            onClick={() => onMovePoint(point.id)}
            className={`p-1 text-gray-400 hover:text-blue-600 dark:text-gray-500 dark:hover:text-blue-400 rounded transition-colors flex-shrink-0 ${hoverActions.actions}`}
            title={t('structure.movePoint')}
          >
            <ArrowsUpDownIcon className="h-4 w-4" />
          </button>
        )}
        {/* Delete button (only if not reviewed, not focus mode) - Moved next to text */}
        {!isFocusMode && onDeletePoint && !isPointLocked && (
          <button
            aria-label={t(TRANSLATION_COMMON_DELETE)}
            onClick={() => onDeletePoint(point.id)}
            className={`p-1 text-gray-400 hover:text-red-500 dark:text-gray-500 dark:hover:text-red-400 rounded transition-colors flex-shrink-0 ${hoverActions.actions}`}
            title={t(TRANSLATION_COMMON_DELETE)}
          >
            <TrashIcon className="h-4 w-4" />
          </button>
        )}
      </div>
    )
  );


  return (
    <>
      {/* `data-mover-body`: carried, the block flies as this card, without the spacing kept around it. */}
      <div
        data-mover-body=""
        data-mover-band-frame={!isCollapsed && !isFocusMode && handOutline ? '' : undefined}
        {...(isCollapsed ? moverContainerProps(ownLaneId, THOUGHT_KIND) : {})}
        className={`group ${hoverActions.row} ${colors.border} ${colors.bg} rounded-lg transition duration-200 ${isShellTarget ? 'ring-2 ring-blue-400 shadow-lg' : 'shadow-sm hover:shadow-md'
          }`}
        style={headerColor ? { borderColor: headerColor } : {}}
      >
        <SubPointList
          subPoints={point.subPoints ?? []}
          outlinePointId={point.id}
          isPointLocked={isPointLocked}
          onAdd={onAddSubPoint ?? (() => undefined)}
          onEdit={onEditSubPoint ?? (() => undefined)}
          onDelete={onDeleteSubPoint ?? (() => undefined)}
          getAffectedThoughtCount={(spId) => pointItems.filter((it) => it.subPointId === spId).length}
          t={t}
          // Sub-points live in the lanes below (rename, delete, «+ Добавить подпункт»); the list above repeated them.
          hideList
          renderHeader={(addSubPointButton) => (
            <div
              className={`${structurePointHeaderPaddingClass} py-2 rounded-t-lg border-b border-opacity-20 dark:border-opacity-30 ${headerColor ? BG_GRAY_LIGHTER_DARK : colors.header}`}
              style={headerColor ? { backgroundColor: `${headerColor}20` } : {}}
            >
              {/* The title group starts at its full width (grow, not flex-1), so when a narrow column
                  cannot hold the whole title beside the actions, the actions move to a second line
                  instead of squeezing the title to a few letters. */}
              <div className="flex flex-wrap items-center justify-between gap-x-1.5 gap-y-1 w-full">
                {/* The grip: the one part of the block that lifts it. The column gives none for a block that stays
                    put (locked, held); the block itself offers none while its title is typed or it records or
                    sends a take — it knows that a moment before the column does. */}
                {gripProps && !isEditingLocally && !isRecordingBusy && (
                  <div
                    {...gripProps}
                    data-testid={`point-grip-${point.id}`}
                    className={`cursor-grab opacity-50 hover:opacity-90 flex-shrink-0 transition-opacity ${colors.headerText}`}
                    title={t('common.dragToReorder', { defaultValue: 'Drag to reorder' })}
                  >
                    <Bars3Icon className="h-4 w-4" />
                  </div>
                )}

                {titleControl}

                {/* Right-side actions and info */}
                <div className="ml-auto flex items-center gap-1 sm:gap-1.5 flex-shrink-0 select-none">
                  {addSubPointButton}

                  {/* Locks every thought of the point: the same toggle a thought card draws for one thought */}
                  {pointToggleHandler && hasItems && (
                    <LockToggleButton
                      isLocked={isPointLocked}
                      label={pointLockToggleLabel}
                      unlockedIconClassName={getSectionIconClasses(containerId)}
                      onClick={() => void pointToggleHandler?.(point.id, !isPointLocked)}
                    />
                  )}

                  {/* Quick help for outline point */}
                  {containerId === 'main' && (
                    <div className="flex-shrink-0">
                      <OutlinePointGuidanceTooltip t={t} popoverAlignment="right" />
                    </div>
                  )}

                  <span className={`text-xs whitespace-nowrap flex-shrink-0 ${headerColor ? 'text-gray-600 dark:text-gray-400' : colors.headerText} opacity-70`}>
                    {pointItems.length} {t('structure.thoughts', { count: pointItems.length })}
                  </span>

                  {/* Manual entry of a thought into this point, on any board (one column or several) */}
                  {onAddThought && (
                    <button
                      onClick={() => {
                        debugLog('Structure: focus outline add clicked', {
                          sectionId: containerId,
                          outlinePointId: point.id,
                          isFocusMode,
                          sermonId,
                        });
                      onAddThought?.(containerId, point.id);
                    }}
                      disabled={isPointLocked}
                      className={`w-[30px] h-[30px] flex-shrink-0 rounded-full transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-green-400 dark:focus-visible:ring-green-300 flex items-center justify-center ${isPointLocked ? 'bg-gray-300 dark:bg-gray-600 cursor-not-allowed opacity-50' : 'bg-gray-400 hover:bg-green-500'}`}
                      title={addThoughtLabel}
                      aria-label={addThoughtLabel}
                    >
                      <PlusIcon className="h-4 w-4 text-white" />
                    </button>
                  )}

                  {canUseInlineRecorder && (
                    <>
                      <FocusRecorderButton
                        key={recordingOwner.key}
                        onDiscardRecording={() => recordingOwner.discard('point')}
                        size="small"
                        disabled={isPointLocked || transcriptionBlocked}
                        title={transcriptionBlocked ? transcriptionUnavailableLabel : undefined}
                        transcriptionError={audioError ?? null}
                        onClearError={onClearAudioError}
                        onRecordingStateChange={(on) => reportMicrophone('', on)}
                        onRecordingComplete={(audioBlob) => {
                          if (transcriptionBlocked) return;
                          if (!sermonId) return;
                          sendRecording('', {
                            audioBlob,
                            sectionId: containerId,
                            sermonId,
                    ownerId: recordingOwner.ownerId,
                    isCurrent: recordingOwner.isCurrent,
                    onDraftCaptured: draftId => recordingOwner.remember('point', draftId),
                            pointId: point.id,
                            setAudioError,
                            onAudioThoughtCreated,
                            t,
                            errorContext: "Error recording audio for outline point:",
                          });
                        }}
                        isProcessing={submittingRecordings.has('')}
                        onError={(error) => {
                          onRecordingFailure?.(point.id);
                          setAudioError(error);
                        }}
                      />
                    </>
                  )}
                </div>
              </div>

              {/* The sketches stay in sight while the title is edited (the owner, 2026-12-05). */}
              {showNotes && (
                <NodeSketches node={{ kind: 'point', id: point.id }} isReadOnly={isPointLocked} indentClass="ml-6"
                  addRevealClass={noteAddOnHoverClass}
                  outlineNote={{ text: point.note, onChange: (note) => onSetPointNote?.(point.id, note),
                    captureSave: captureNoteEdit && (() => captureNoteEdit({ kind: 'point', id: point.id }, point.note)) }} />
              )}
            </div>
          )}
        />

        {/* The point's own lane of thoughts, its sub-points' lanes inside it */}
        {!isCollapsed && <PointThoughtLane
          pointItems={pointItems}
          subPoints={point.subPoints ?? []}
          containerId={containerId}
          outlinePointId={point.id}
          renderItem={renderItem}
          renderSubPointRecorder={renderSubPointRecorder}
          showNotes={showNotes}
          isPointLocked={isPointLocked}
          onSetSubPointNote={onSetSubPointNote}
          onAddSubPoint={onAddSubPoint}
          onEditSubPoint={onEditSubPoint}
          onDeleteSubPoint={onDeleteSubPoint}
          getAffectedThoughtCount={(spId) => pointItems.filter((it) => it.subPointId === spId).length}
          // Sent under another point, a sub-point's lane is drawn anew there: not while the block records or sends a take.
          onMoveSubPoint={isFocusMode || isRecordingBusy ? undefined : onMoveSubPoint}
          handOutline={isFocusMode ? undefined : handOutline}
          carryHeld={carryHeld || isRecordingBusy || isEditingLocally}
          onTitleDraftChange={onTitleDraftChange}
          t={t}
        />}
      </div>
    </>
  );
};
