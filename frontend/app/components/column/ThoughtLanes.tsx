"use client";


import { useDroppable } from '@dnd-kit/core';
import { SortableContext, verticalListSortingStrategy } from '@dnd-kit/sortable';
import { ArrowsUpDownIcon, CheckIcon, PencilIcon, PlusIcon, TrashIcon, XMarkIcon } from '@heroicons/react/24/outline';
import React from 'react';

import { ScriptureText } from '@/components/bible/ScriptureLinks';
import { NodeSketches } from '@/components/sermon/scratch/PlacedSketches';
import { useStructureWriter } from '@/components/sermon/structureWriter';
import hoverActions from '@/components/ui/HoverActions.module.css';
import { structureBodyPaddingClass, structureSubPointInsetClass } from '@/utils/structureBoardLayout';
import { buildSubPointRenderableEntries } from '@/utils/subPoints';
import { NEUTRAL_CAPTION } from '@/utils/themeColors';

import { BG_GRAY_LIGHT_DARK } from './constants';
import { getSubPointStyles } from './subPointStyles';
import { useSubPointActions, type SubPointActionHandlers } from './useSubPointActions';

type SubPointActions = ReturnType<typeof useSubPointActions>;
const noop = () => undefined;
const LANE_ICON = 'h-3.5 w-3.5';
const SAVE_KEY = 'common.save';
const CANCEL_KEY = 'common.cancel';
const DELETE_KEY = 'common.delete';

import type { ThoughtItemRenderer, Translate } from './types';
import type { Item, SubPoint } from '@/models/models';

type SubPointRenderableEntry = ReturnType<typeof buildSubPointRenderableEntries<Item>>[number];

const getRenderableEntryPosition = (entry: SubPointRenderableEntry | null | undefined): number | undefined => {
  if (!entry) return undefined;

  if (entry.type === "item") {
    return typeof entry.item.position === "number" ? entry.item.position : undefined;
  }

  return typeof entry.subPoint.position === "number" ? entry.subPoint.position : undefined;
};

const getRenderableEntryFirstItemId = (entry: SubPointRenderableEntry | null | undefined): string | null => {
  if (!entry) return null;
  if (entry.type === "item") return entry.item.id;
  return entry.items[0]?.id ?? null;
};

const getRenderableEntryLastItemId = (entry: SubPointRenderableEntry | null | undefined): string | null => {
  if (!entry) return null;
  if (entry.type === "item") return entry.item.id;
  return entry.items[entry.items.length - 1]?.id ?? null;
};

const findPreviousRenderableItemId = (
  entries: SubPointRenderableEntry[],
  boundaryIndex: number,
): string | null => {
  for (let index = boundaryIndex - 1; index >= 0; index -= 1) {
    const itemId = getRenderableEntryLastItemId(entries[index]);
    if (itemId) return itemId;
  }
  return null;
};

const findNextRenderableItemId = (
  entries: SubPointRenderableEntry[],
  boundaryIndex: number,
): string | null => {
  for (let index = boundaryIndex; index < entries.length; index += 1) {
    const itemId = getRenderableEntryFirstItemId(entries[index]);
    if (itemId) return itemId;
  }
  return null;
};

const OutlinePointDropSlot: React.FC<{
  slotId: string;
  containerId: string;
  outlinePointId: string;
  beforeItemId?: string | null;
  afterItemId?: string | null;
  prevPosition?: number;
  nextPosition?: number;
  activeId?: string | null;
  t: Translate;
}> = ({
  slotId,
  containerId,
  outlinePointId,
  beforeItemId,
  afterItemId,
  prevPosition,
  nextPosition,
  activeId,
}) => {
  const { setNodeRef } = useDroppable({
    id: `outline-gap-${slotId}`,
    data: {
      container: containerId,
      outlinePointId,
      subPointId: null,
      beforeItemId: beforeItemId ?? undefined,
      afterItemId: afterItemId ?? undefined,
      prevPosition,
      nextPosition,
    },
  });
  const hasActiveDrag = Boolean(activeId);

  // Invisible droppable — collision detection only, no visual chrome.
  // Items rearrange in real-time via live preview state updates.
  // Larger hit area during drag so users can target the gap between subpoints.
  return (
    <div
      ref={setNodeRef}
      data-testid={`outline-gap-${slotId}`}
      className={`transition-all duration-150 ${hasActiveDrag ? "min-h-[24px]" : "min-h-[4px]"}`}
    />
  );
};

// Drop zone with sub-point grouping (visual headers only, no nested drop targets)
const SubPointDropTarget: React.FC<{
  subPoint: SubPoint;
  items: Item[];
  containerId: string;
  outlinePointId: string;
  renderItem: (item: Item) => React.ReactNode;
  activeId?: string | null;
  t: Translate;
  renderRecorder?: (subPoint: SubPoint) => React.ReactNode;
  showNotes?: boolean;
  isReadOnly?: boolean;
  onEditNote?: (note?: string) => void;
  /** Rename and remove this sub-point here (the structure page has no list of sub-points above the lanes). */
  manage?: SubPointActions;
  onMove?: (subPointId: string) => void;
}> = ({ subPoint, items, containerId, outlinePointId, renderItem, activeId, t, renderRecorder, showNotes = false, isReadOnly = false, onEditNote, manage, onMove}) => {
  const editing = manage?.editingId === subPoint.id;
  const styles = getSubPointStyles(false);
  const { captureNoteEdit } = useStructureWriter();
  const { setNodeRef, isOver } = useDroppable({
    id: `sub-point-${subPoint.id}`,
    data: {
      container: containerId,
      outlinePointId,
      subPointId: subPoint.id,
    },
  });
  const hasActiveDrag = Boolean(activeId);
  const isHovered = isOver && hasActiveDrag;

  return (
    <div
      ref={setNodeRef}
      data-testid={`sub-point-drop-${subPoint.id}`}
      className={`${hoverActions.row} relative ${structureSubPointInsetClass} rounded-2xl border py-3 shadow-sm transition-all duration-200 ${
        isHovered
          ? "border-blue-300 bg-blue-50/50 ring-1 ring-blue-200/50 dark:border-blue-600 dark:bg-blue-900/15 dark:ring-blue-700/30"
          : "border-slate-200/90 bg-slate-50/90 dark:border-slate-700/70 dark:bg-slate-900/30"
      }`}
    >
      <div
        aria-hidden="true"
        className={`pointer-events-none absolute bottom-3 left-3 top-3 w-px rounded-full ${
          isHovered ? "bg-blue-300 dark:bg-blue-500" : "bg-slate-300/90 dark:bg-slate-600/90"
        }`}
      />
      <div
        aria-hidden="true"
        className={`pointer-events-none absolute bottom-3 left-3 h-1.5 w-1.5 -translate-x-1/2 rounded-full ${
          isHovered ? "bg-blue-400 dark:bg-blue-400" : "bg-slate-400 dark:bg-slate-500"
        }`}
      />
      <div className="relative flex flex-wrap items-center justify-between gap-2 pl-4 pr-1">
        <div className="flex min-w-0 flex-1 basis-24 items-center gap-2">
          <span
            aria-hidden="true"
            className={`h-1.5 w-1.5 flex-shrink-0 rounded-full ${
              isHovered ? "bg-blue-400 dark:bg-blue-400" : "bg-slate-400 dark:bg-slate-500"
            }`}
          />
          {editing && manage ? (
            <div className="flex min-w-0 flex-1 items-center gap-1">
              <input ref={manage.editInputRef} type="text" value={manage.editText} aria-label={t('structure.subPointPlaceholder', { defaultValue: 'Sub-point name...' })}
                onChange={(event) => manage.changeEditText(event.target.value)}
                onKeyDown={(event) => { if (event.key === 'Enter') manage.handleEditSave(); if (event.key === 'Escape') manage.cancelEdit(); }}
                className={styles.inputClass} />
              <button type="button" onClick={manage.handleEditSave} className={styles.saveBtnClass} aria-label={t(SAVE_KEY)}><CheckIcon className={LANE_ICON} /></button>
              <button type="button" onClick={manage.cancelEdit} className={styles.cancelBtnClass} aria-label={t(CANCEL_KEY)}><XMarkIcon className={LANE_ICON} /></button>
            </div>
          ) : (
            <>
              <span className="min-w-0 truncate text-xs font-semibold text-slate-600 dark:text-slate-300" title={subPoint.text}>
                <ScriptureText text={subPoint.text} />
              </span>
              {manage && !isReadOnly && (
                <span className={`flex shrink-0 items-center gap-0.5 transition-opacity ${hoverActions.actions}`}>
                  <button type="button" onClick={() => manage.startEditing(subPoint)} className={styles.editButtonClass} aria-label={t('common.edit')} title={t('common.edit')}>
                    <PencilIcon className={LANE_ICON} />
                  </button>
                  {onMove && (
                    <button type="button" onClick={() => onMove(subPoint.id)} className={styles.editButtonClass} aria-label={t('structure.movePoint')} title={t('structure.movePoint')}>
                      <ArrowsUpDownIcon className={LANE_ICON} />
                    </button>
                  )}
                  <button type="button" onClick={() => manage.requestDelete(subPoint.id)} className={styles.deleteButtonClass} aria-label={t(DELETE_KEY)} title={t(DELETE_KEY)}>
                    <TrashIcon className={LANE_ICON} />
                  </button>
                </span>
              )}
            </>
          )}
        </div>
        {renderRecorder ? (
          <div className="shrink-0">
            {renderRecorder(subPoint)}
          </div>
        ) : null}
      </div>
      {manage?.confirmDeleteId === subPoint.id && (
        <div className={`mx-4 ${styles.confirmDeleteWrapperClass}`} role="alertdialog" aria-label={t(DELETE_KEY)}>
          <span className={styles.confirmDeleteMessageClass}>
            {manage.confirmThoughtCount > 0
              ? t('structure.subPointDeleteConfirm', { defaultValue: '{{count}} thought(s) will be ungrouped', count: manage.confirmThoughtCount })
              : t('structure.subPointDeleteTextConfirm')}
          </span>
          <div className={styles.confirmDeleteRowClass}>
            <button type="button" onClick={manage.confirmDelete} className={styles.confirmDeleteBtnClass}>{t(DELETE_KEY)}</button>
            <button type="button" onClick={manage.cancelDelete} className={styles.confirmDeleteCancelBtnClass} aria-label={t(CANCEL_KEY)}><XMarkIcon className={LANE_ICON} /></button>
          </div>
        </div>
      )}
      {showNotes && (
        <div className="mt-1 pl-4 pr-1">
          <NodeSketches node={{ kind: 'subpoint', id: subPoint.id }} isReadOnly={isReadOnly} addRevealClass="opacity-100"
            outlineNote={{ text: subPoint.note, onChange: (note) => onEditNote?.(note),
              captureSave: captureNoteEdit && (() => captureNoteEdit({ kind: 'subpoint', id: subPoint.id }, subPoint.note)) }} />
        </div>
      )}
      <div
        data-testid={`sub-point-lane-${subPoint.id}`}
        className="relative mt-3 space-y-4 pl-0 pr-0 sm:pl-4 sm:pr-1"
      >
        {items.length > 0 && items.map(renderItem)}
        {items.length === 0 && (
          <div className={`min-h-[40px] rounded border border-dashed px-4 py-2 text-center text-sm ${
            isHovered
              ? "border-blue-300 text-blue-400 dark:border-blue-600 dark:text-blue-400"
              : `border-gray-300 ${NEUTRAL_CAPTION} dark:border-gray-600`
          }`}>
            {t("structure.dropThoughtsHere")}
          </div>
        )}
      </div>
    </div>
  );
};

export const PointThoughtLane: React.FC<{
  setNodeRef: (node: HTMLElement | null) => void;
  isOver: boolean;
  pointItems: Item[];
  subPoints: SubPoint[];
  containerId: string;
  outlinePointId: string;
  hasItems: boolean;
  renderItem: ThoughtItemRenderer;
  activeId?: string | null;
  renderSubPointRecorder?: (subPoint: SubPoint) => React.ReactNode;
  showNotes?: boolean;
  isPointLocked?: boolean;
  onSetSubPointNote?: (outlinePointId: string, subPointId: string, note?: string) => void;
  onAddSubPoint?: SubPointActionHandlers['onAdd'];
  onEditSubPoint?: SubPointActionHandlers['onEdit'];
  onDeleteSubPoint?: SubPointActionHandlers['onDelete'];
  getAffectedThoughtCount?: (subPointId: string) => number;
  /** Opens «Переместить…» for a sub-point; the page owns the window and the write, because a move may leave this column. */
  onMoveSubPoint?: (subPointId: string) => void;
  t: Translate;
}> = ({
  setNodeRef, isOver, pointItems, subPoints, containerId, outlinePointId, hasItems,
  renderItem, activeId, renderSubPointRecorder, showNotes = false, isPointLocked = false, onSetSubPointNote,
  onAddSubPoint, onEditSubPoint, onDeleteSubPoint, getAffectedThoughtCount, onMoveSubPoint, t
}) => {
  const hasSubPoints = subPoints.length > 0;
  const canManage = Boolean(onAddSubPoint && onEditSubPoint && onDeleteSubPoint);
  const manage = useSubPointActions({
    subPoints, outlinePointId, isPointLocked,
    onAdd: onAddSubPoint ?? noop, onEdit: onEditSubPoint ?? noop, onDelete: onDeleteSubPoint ?? noop, getAffectedThoughtCount,
  }, canManage);
  const styles = getSubPointStyles(false);

  // Interleave items and sub-point headers sorted by position
  const renderOrder = buildSubPointRenderableEntries(pointItems, subPoints);

  return (
    <div
      ref={setNodeRef}
      className={`min-h-[80px] ${structureBodyPaddingClass} transition-all ${isOver ? 'ring-1 ring-blue-300/40 dark:ring-blue-500/30' : ''}`}
    >
      {!hasItems && !hasSubPoints ? (
        <div className={`text-center ${NEUTRAL_CAPTION} text-sm py-6 px-4 border-2 border-dashed border-gray-300 dark:border-gray-600 rounded transition-all`}>
          {t('structure.dropThoughtsHere')}
        </div>
      ) : (
        <SortableContext items={pointItems} strategy={verticalListSortingStrategy}>
          <div className="space-y-3">
            {renderOrder.map((entry, entryIndex) => {
              const nextEntry = entryIndex < renderOrder.length - 1 ? renderOrder[entryIndex + 1] : null;
              const gapSlot = hasSubPoints && nextEntry ? (
                <OutlinePointDropSlot
                  key={`gap-${outlinePointId}-${entryIndex + 1}`}
                  slotId={`${outlinePointId}-${entryIndex + 1}`}
                  containerId={containerId}
                  outlinePointId={outlinePointId}
                  afterItemId={findPreviousRenderableItemId(renderOrder, entryIndex + 1)}
                  beforeItemId={findNextRenderableItemId(renderOrder, entryIndex + 1)}
                  prevPosition={getRenderableEntryPosition(entry)}
                  nextPosition={getRenderableEntryPosition(nextEntry)}
                  activeId={activeId}
                  t={t}
                />
              ) : null;

              if (entry.type === 'item') {
                return (
                  <React.Fragment key={`item-${entry.item.id}`}>
                    {renderItem(entry.item, null)}
                    {gapSlot}
                  </React.Fragment>
                );
              }
              const { subPoint: sp, items: spItems } = entry;
              return (
                <React.Fragment key={`spg-${sp.id}`}>
                  <SubPointDropTarget
                    subPoint={sp}
                    items={spItems}
                    containerId={containerId}
                    outlinePointId={outlinePointId}
                    renderItem={(item) => renderItem(item, sp.text)}
                    activeId={activeId}
                    t={t}
                    renderRecorder={renderSubPointRecorder}
                    showNotes={showNotes}
                    isReadOnly={isPointLocked}
                    onEditNote={(note) => onSetSubPointNote?.(outlinePointId, sp.id, note)}
                    manage={canManage ? manage : undefined}
                    onMove={onMoveSubPoint}
                  />
                  {gapSlot}
                </React.Fragment>
              );
            })}

            {/* Minimal spacer at bottom for collision detection */}
          </div>
        </SortableContext>
      )}
      {/* A sub-point is added the way a point is: a button under the last one, then a field. */}
      {canManage && !isPointLocked && (
        <div className="mt-3">
          {manage.isAdding ? (
            <div className="flex items-center gap-1 pl-1.5">
              <span className="h-1 w-1 flex-shrink-0 rounded-full bg-blue-300 dark:bg-blue-500" />
              <input ref={manage.addInputRef} type="text" value={manage.addText}
                onChange={(event) => manage.setAddText(event.target.value)}
                onKeyDown={(event) => { if (event.key === 'Enter') manage.handleAdd(); if (event.key === 'Escape') manage.cancelAdd(); }}
                placeholder={t('structure.subPointPlaceholder', { defaultValue: 'Sub-point name...' })} className={styles.inputClass} />
              <button type="button" onClick={manage.handleAdd} className={styles.saveBtnClass} aria-label={t(SAVE_KEY)}><CheckIcon className={LANE_ICON} /></button>
              <button type="button" onClick={manage.cancelAdd} className={styles.cancelBtnClass} aria-label={t(CANCEL_KEY)}><XMarkIcon className={LANE_ICON} /></button>
            </div>
          ) : (
            <button type="button" onClick={manage.startAdding} className={styles.addButtonClass}>
              <PlusIcon className="mr-0.5 h-3.5 w-3.5" />
              <span>{t('structure.addSubPoint', { defaultValue: 'Add sub-point' })}</span>
            </button>
          )}
        </div>
      )}
    </div>
  );
};

// Component for rendering unassigned thoughts drop target
export const UnassignedThoughtLane: React.FC<{
  items: Item[];
  renderItem: ThoughtItemRenderer;
  containerId: string;
  t: Translate;
}> = ({
  items,
  renderItem,
  containerId,
  t,
}) => {
    const { setNodeRef, isOver } = useDroppable({
      id: `unassigned-${containerId}`,
      data: { container: containerId, outlinePointId: null } // null means unassigned
    });

    return (
      <div
        ref={setNodeRef}
        className={`min-h-[80px] ${structureBodyPaddingClass} transition-all rounded-lg ${isOver ? 'bg-blue-50 dark:bg-blue-900/20 ring-2 ring-blue-400 dark:ring-blue-500' : BG_GRAY_LIGHT_DARK
          }`}
      >
        {items.length === 0 ? (
          <div className={`text-center ${NEUTRAL_CAPTION} text-sm py-6 px-4 border-2 border-dashed border-gray-300 dark:border-gray-600 rounded transition-all`}>
            {t('structure.dropToUnassign', { defaultValue: 'Drop thoughts here to unassign them from structure points' })}
          </div>
        ) : (
          <SortableContext items={items} strategy={verticalListSortingStrategy}>
            <div className="space-y-4">
              {items.map(item => renderItem(item))}

              {/* Additional drop area at the end for consistency */}
              <div className={`text-center ${NEUTRAL_CAPTION} text-sm py-4 mt-2 px-4 border-2 border-dashed border-gray-300 dark:border-gray-600 rounded transition-all ${isOver ? 'border-blue-400 dark:border-blue-500 bg-blue-50 dark:bg-blue-900/20' : ''
                }`}>
                {t('structure.dropToUnassign')}
              </div>
            </div>
          </SortableContext>
        )}
      </div>
    );
  };
