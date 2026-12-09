"use client";

import { ArrowTopRightOnSquareIcon } from "@heroicons/react/24/outline";
import { CheckIcon, ArrowUturnLeftIcon } from "@heroicons/react/24/outline";
import React from "react";

import { Chip } from '@/components/ui/Chip';
import hoverActions from '@/components/ui/HoverActions.module.css';
import { Item } from "@/models/models";
import { useMoverItem } from "@/mover/react";
import { structureThoughtPaddingClass } from "@/utils/structureBoardLayout";
import { STRUCTURE_SUGGESTION_COLORS } from "@/utils/themeColors";
import { EditIcon, TrashIcon } from "@components/Icons";
import { useTranslation } from "@locales/useTranslation";

import CardContent from "./CardContent";
import { getSectionIconClasses } from "./column/utils";
import { LockToggleButton } from "./LockToggleButton";
import layout from "./SortableItem.module.css";

const ACTION_BUTTON_BASE_CLASS = "flex h-8 w-8 items-center justify-center rounded-full shadow-sm transition-colors";

const hasVisibleRailActions = ({
  canToggleLock,
  canEdit,
  showMoveAction,
  showDeleteAction,
}: {
  canToggleLock: boolean;
  canEdit: boolean;
  showMoveAction: boolean;
  showDeleteAction: boolean;
}) => (
  canToggleLock ||
  canEdit ||
  showMoveAction ||
  showDeleteAction
);

interface SortableItemProps {
  item: Item;
  containerId: string;
  locationContext?: {
    subPointText?: string | null;
  };
  onEdit?: (item: Item) => void;
  showDeleteIcon?: boolean;
  onDelete?: (itemId: string, containerId: string) => void;
  isDeleting?: boolean;
  isHighlighted?: boolean;
  highlightType?: "assigned" | "moved";
  onKeep?: (itemId: string, containerId: string) => void;
  onRevert?: (itemId: string, containerId: string) => void;
  /** Not read: the card in the hand hides itself (`useMoverItem`). Kept so callers that still pass it compile. */
  activeId?: string | null;
  onMoveToAmbiguous?: (itemId: string, fromContainerId: string) => void;
  onToggleLock?: (itemId: string, isLocked: boolean) => void;
  disabled?: boolean;
  isLocked?: boolean;
}

type TranslateFn = (key: string, options?: Record<string, unknown>) => string;

/** What the mover puts on the card's root: its id among the lane's entries and, when it can be lifted, the press. */
type MoverRootProps = ReturnType<typeof useMoverItem>["props"];

type SortableCardProps = Omit<SortableItemProps, "activeId"> & {
  moverProps: MoverRootProps;
};

const stopEvent = (event: React.MouseEvent | React.PointerEvent) => {
  event.stopPropagation();
  event.preventDefault();
  if (event.nativeEvent.stopImmediatePropagation) {
    event.nativeEvent.stopImmediatePropagation();
  }
};

export const getCardClassName = ({
  isHighlighted,
  highlightType,
  hoverShadowClass,
  isDeleting,
  isDragDisabled,
  cursorClass,
  isOverlay,
  isLocked,
}: {
  isHighlighted: boolean;
  highlightType: "assigned" | "moved";
  hoverShadowClass: string;
  isDeleting: boolean;
  isDragDisabled: boolean;
  cursorClass: string;
  isOverlay: boolean;
  isLocked: boolean;
}) => {
  const appearanceClass = isHighlighted
    ? `border-2 shadow-lg ${STRUCTURE_SUGGESTION_COLORS[highlightType]}`
    : `border ${isLocked
      ? "bg-slate-50 dark:bg-slate-900/40 border-slate-300 dark:border-slate-700 shadow-sm"
      : "bg-white dark:bg-gray-800 border-gray-200 dark:border-gray-700 shadow-md"}`;

  const dragStateClass = isDeleting ? "pointer-events-none" : "";
  const dragOpacityClass = isDragDisabled && !isLocked ? `opacity-75 ${cursorClass}` : cursorClass;
  const marginClass = isOverlay ? "" : "mb-6";

  return `relative ${hoverActions.row} min-h-[144px] rounded-lg ${structureThoughtPaddingClass} ${appearanceClass} ${marginClass} ${hoverShadowClass} ${dragStateClass} ${dragOpacityClass}`;
};

export const HighlightBadge = ({
  isHighlighted,
  highlightType,
  t,
}: {
  isHighlighted: boolean;
  highlightType: "assigned" | "moved";
  t: TranslateFn;
}) => {
  if (!isHighlighted) return null;
  const icon = highlightType === "assigned"
    ? <span className="ml-1 text-yellow-500">✨</span>
    : <span className="ml-1 text-blue-500">➡️</span>;

  return (
    <Chip tone={highlightType === "assigned" ? "amber" : "blue"} size="sm" className="max-w-full shadow-sm">
      {highlightType === "assigned"
        ? t("structure.aiAssigned", { defaultValue: "AI assigned to structure point" })
        : t("structure.aiMoved", { defaultValue: "AI moved this item" })}
      {icon}
    </Chip>
  );
};

export const SortableItemActions = ({
  item,
  containerId,
  isHighlighted,
  isDragging,
  isDeleting,
  canEdit,
  isLocked,
  mutationDisabled,
  canToggleLock,
  showDeleteIcon,
  onDelete,
  onEdit,
  onMoveToAmbiguous,
  onToggleLock,
  sectionIconColorClasses,
  t,
  isOverlay,
  className,
}: {
  item: Item;
  containerId: string;
  isHighlighted: boolean;
  isDragging: boolean;
  isDeleting: boolean;
  canEdit: boolean;
  isLocked: boolean;
  mutationDisabled: boolean;
  canToggleLock: boolean;
  showDeleteIcon: boolean;
  onDelete?: (itemId: string, containerId: string) => void;
  onEdit?: (item: Item) => void;
  onMoveToAmbiguous?: (itemId: string, fromContainerId: string) => void;
  onToggleLock?: (itemId: string, isLocked: boolean) => void;
  sectionIconColorClasses: string;
  t: TranslateFn;
  isOverlay: boolean;
  className?: string;
}) => {
  const hoverActionsClass = isHighlighted || isOverlay ? "opacity-100 pointer-events-auto" : hoverActions.actions;
  const lockLabel = isLocked
    ? t("structure.unlockThought", { defaultValue: "Unlock thought" })
    : t("structure.lockThought", { defaultValue: "Lock thought" });
  const showMoveAction = Boolean(onMoveToAmbiguous && containerId !== "ambiguous" && !mutationDisabled);
  const showDeleteAction = Boolean(showDeleteIcon && onDelete && !mutationDisabled);
  const hasAnyVisibleAction = hasVisibleRailActions({
    canToggleLock,
    canEdit,
    showMoveAction,
    showDeleteAction,
  });

  if (!hasAnyVisibleAction) {
    return null;
  }

  return (
    <div
      data-testid={`sortable-item-actions-${item.id}`}
      className={`flex items-center gap-1.5 ${layout.actions} ${isDragging || isDeleting ? "invisible" : ""} ${className ?? ""}`}
    >
      {canToggleLock && (
        <LockToggleButton
          isLocked={isLocked}
          label={lockLabel}
          unlockedIconClassName={sectionIconColorClasses}
          onPointerDown={stopEvent}
          onMouseDown={stopEvent}
          onClick={(event) => {
            stopEvent(event);
            onToggleLock?.(item.id, !isLocked);
          }}
          disabled={isDeleting || isOverlay}
        />
      )}

      <div className={`flex items-center gap-1.5 transition-opacity ${layout.secondaryActions} ${hoverActionsClass}`}>
        {canEdit && (
          <button
            onPointerDown={stopEvent}
            onMouseDown={stopEvent}
            onClick={(event) => {
              stopEvent(event);
              onEdit?.(item);
            }}
            className={`focus:outline-none border border-transparent bg-white hover:border-gray-200 hover:shadow-md dark:bg-gray-700 dark:hover:border-gray-600 ${ACTION_BUTTON_BASE_CLASS}`}
            title={t("structure.editThought", { defaultValue: "Edit Thought" })}
            disabled={isDeleting || isOverlay}
          >
            <EditIcon className={`h-5 w-5 ${sectionIconColorClasses} hover:opacity-90`} />
          </button>
        )}
        {showMoveAction && (
          <button
            onPointerDown={stopEvent}
            onMouseDown={stopEvent}
            onClick={(event) => {
              stopEvent(event);
              onMoveToAmbiguous?.(item.id, containerId);
            }}
            className={`focus:outline-none border border-transparent bg-white transition-colors hover:border-gray-200 hover:shadow-md dark:bg-gray-700 dark:hover:border-gray-600 ${ACTION_BUTTON_BASE_CLASS}`}
            title={t("structure.moveToUnderConsideration", { defaultValue: "Move to Under Consideration" })}
            disabled={isDeleting || isOverlay}
          >
            <ArrowTopRightOnSquareIcon className={`h-5 w-5 ${sectionIconColorClasses}`} />
          </button>
        )}
        {showDeleteAction && (
          <button
            onPointerDown={stopEvent}
            onMouseDown={stopEvent}
            onClick={(event) => {
              stopEvent(event);
              onDelete?.(item.id, containerId);
            }}
            className={`focus:outline-none border border-transparent bg-white hover:border-gray-200 hover:shadow-md dark:bg-gray-700 dark:hover:border-gray-600 ${ACTION_BUTTON_BASE_CLASS}`}
            title={t("structure.removeFromStructure", { defaultValue: "Remove from structure" })}
            disabled={isDeleting || isOverlay}
          >
            <TrashIcon className="h-5 w-5 text-red-500 hover:text-red-600" />
          </button>
        )}
      </div>
    </div>
  );
};

const SortableItemReviewFooter = ({
  item,
  containerId,
  isHighlighted,
  highlightType,
  onKeep,
  onRevert,
  t,
  disabled,
}: {
  item: Item;
  containerId: string;
  isHighlighted: boolean;
  highlightType: "assigned" | "moved";
  onKeep?: (itemId: string, containerId: string) => void;
  onRevert?: (itemId: string, containerId: string) => void;
  t: TranslateFn;
  disabled: boolean;
}) => {
  if (!isHighlighted) {
    return null;
  }

  return (
    <div
      data-testid={`sortable-item-footer-${item.id}`}
      className="mt-3 flex flex-wrap items-center gap-3"
    >
      <div className="min-w-0 flex-1">
        <HighlightBadge isHighlighted={isHighlighted} highlightType={highlightType} t={t} />
      </div>
      <div className="ml-auto inline-flex max-w-full items-center justify-end gap-1.5 rounded-full border border-slate-200/80 bg-white/90 p-1 shadow-sm backdrop-blur-sm dark:border-slate-700/70 dark:bg-slate-800/90">
        {onKeep && (
          <button
            onPointerDown={stopEvent}
            onMouseDown={stopEvent}
            onClick={(event) => {
              stopEvent(event);
              onKeep(item.id, containerId);
            }}
            className={`focus:outline-none border ${STRUCTURE_SUGGESTION_COLORS.keep} ${ACTION_BUTTON_BASE_CLASS}`}
            title={t("structure.keepChanges", { defaultValue: "Keep this change" })}
            disabled={disabled}
          >
            <CheckIcon className="h-5 w-5" />
          </button>
        )}
        {onRevert && (
          <button
            onPointerDown={stopEvent}
            onMouseDown={stopEvent}
            onClick={(event) => {
              stopEvent(event);
              onRevert(item.id, containerId);
            }}
            className={`focus:outline-none border ${STRUCTURE_SUGGESTION_COLORS.revert} ${ACTION_BUTTON_BASE_CLASS}`}
            title={t("structure.revertChanges", { defaultValue: "Revert to original" })}
            disabled={disabled}
          >
            <ArrowUturnLeftIcon className="h-5 w-5" />
          </button>
        )}
      </div>
    </div>
  );
};

function SortableItemCard({
  item,
  containerId,
  locationContext,
  onEdit,
  showDeleteIcon = false,
  onDelete,
  isDeleting = false,
  isHighlighted = false,
  highlightType = "moved",
  onKeep,
  onRevert,
  onMoveToAmbiguous,
  onToggleLock,
  disabled = false,
  isLocked = false,
  moverProps,
}: SortableCardProps) {
  const effectiveDeleting = isDeleting;
  const mutationDisabled = disabled || isLocked;
  const isDragDisabled = effectiveDeleting || mutationDisabled;
  const { t } = useTranslation();

  const hoverShadowClass = isDragDisabled ? "" : "hover:shadow-xl";
  const cursorClass = isDragDisabled ? "cursor-default" : "cursor-grab";
  const sectionIconColorClasses = getSectionIconClasses(containerId);
  const canEdit = Boolean(onEdit) && !mutationDisabled;
  const canToggleLock = Boolean(onToggleLock);
  const showMoveAction = Boolean(onMoveToAmbiguous && containerId !== "ambiguous" && !mutationDisabled);
  const showDeleteAction = Boolean(showDeleteIcon && onDelete && !mutationDisabled);
  const isSemanticallyDisabled = effectiveDeleting || disabled;
  const cardClassName = getCardClassName({
    isHighlighted,
    highlightType,
    hoverShadowClass,
    isDeleting: effectiveDeleting,
    isDragDisabled,
    cursorClass,
    isOverlay: false,
    isLocked,
  });

  // No `touch-action` here: a finger that moves at once scrolls the page; the card lifts only after a resting hold.
  // The card in the hand is `hidden` by the mover, and the gap stands for it.
  const { style: moverStyle, ...moverRoot } = moverProps;
  // A finger on a card that lifts belongs to the card: the page's swipe-back never starts there
  // (`navigation/gestures/touchTargets.ts`), or one sideways move would drop the thought and leave the page.
  const liftable = "onPointerDown" in moverRoot;
  return (
    <div
      {...moverRoot}
      data-gesture-ignore={liftable || undefined}
      style={{ opacity: effectiveDeleting ? 0.5 : 1, ...moverStyle }}
      aria-disabled={isSemanticallyDisabled || undefined}
      className={`${cardClassName} ${layout.card}`}
    >
      <div className={`grid grid-cols-1 items-start gap-x-4 gap-y-3 ${hasVisibleRailActions({
        canToggleLock,
        canEdit,
        showMoveAction,
        showDeleteAction,
      }) ? layout.withActions : ""}`}>
        <div className="min-w-0">
          <CardContent item={item} locationContext={locationContext} />
          <SortableItemReviewFooter
            item={item}
            containerId={containerId}
            isHighlighted={isHighlighted}
            highlightType={highlightType}
            onKeep={onKeep}
            onRevert={onRevert}
            t={t}
            disabled={isSemanticallyDisabled}
          />
        </div>
        <SortableItemActions
          item={item}
          containerId={containerId}
          isHighlighted={isHighlighted}
          isDragging={false}
          isDeleting={effectiveDeleting}
          canEdit={canEdit}
          isLocked={isLocked}
          mutationDisabled={mutationDisabled}
          canToggleLock={canToggleLock}
          showDeleteIcon={showDeleteIcon}
          onDelete={onDelete}
          onEdit={onEdit}
          onMoveToAmbiguous={onMoveToAmbiguous}
          onToggleLock={onToggleLock}
          sectionIconColorClasses={sectionIconColorClasses}
          t={t}
          isOverlay={false}
          className="justify-self-end self-start"
        />
      </div>
    </div>
  );
}

/**
 * A thought card the hand can carry on a board wrapped in `<MoverBoard>` (the structure page). A locked, disabled or
 * deleting card stays one of its lane's entries — the others are placed beside it — but does not lift.
 */
export default function SortableItem({
  item,
  containerId,
  locationContext,
  onEdit,
  showDeleteIcon = false,
  onDelete,
  isDeleting = false,
  isHighlighted = false,
  highlightType = "moved",
  onKeep,
  onRevert,
  onMoveToAmbiguous,
  onToggleLock,
  disabled = false,
  isLocked = false,
}: SortableItemProps) {
  const isDragDisabled = isDeleting || disabled || isLocked;
  const mover = useMoverItem(item.id, "thought", { disabled: isDragDisabled, cardKinds: "thought" });

  return (
    <SortableItemCard
      item={item}
      containerId={containerId}
      locationContext={locationContext}
      onEdit={onEdit}
      showDeleteIcon={showDeleteIcon}
      onDelete={onDelete}
      isDeleting={isDeleting}
      isHighlighted={isHighlighted}
      highlightType={highlightType}
      onKeep={onKeep}
      onRevert={onRevert}
      onMoveToAmbiguous={onMoveToAmbiguous}
      onToggleLock={onToggleLock}
      disabled={disabled}
      isLocked={isLocked}
      moverProps={mover.props}
    />
  );
}
