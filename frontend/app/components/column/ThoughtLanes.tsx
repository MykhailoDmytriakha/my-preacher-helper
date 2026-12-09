"use client";


import { ArrowsUpDownIcon, Bars3Icon, CheckIcon, PencilIcon, PlusIcon, TrashIcon, XMarkIcon } from '@heroicons/react/24/outline';
import React from 'react';

import { OUTLINE_ACCEPTS, OUTLINE_RIGHT_BAND, SUBPOINT_KIND, insideDropPreview } from '@/(pages)/(private)/sermons/[id]/structure/outlineMover';
import { THOUGHT_KIND, thoughtLaneId, useThoughtLane, type ThoughtLaneView } from '@/(pages)/(private)/sermons/[id]/structure/thoughtMover';
import { ScriptureText } from '@/components/bible/ScriptureLinks';
import { NodeSketches } from '@/components/sermon/scratch/PlacedSketches';
import { useStructureWriter } from '@/components/sermon/structureWriter';
import hoverActions from '@/components/ui/HoverActions.module.css';
import { MoverGap, moverContainerProps, moverEntryProps, useMoverItem } from '@/mover/react';
import { structureBodyPaddingClass, structureSubPointInsetClass } from '@/utils/structureBoardLayout';
import { buildSubPointRenderableEntries } from '@/utils/subPoints';
import { NEUTRAL_CAPTION } from '@/utils/themeColors';

import { BG_GRAY_LIGHT_DARK } from './constants';
import { OutlineInsideGap, useOutlineInsideDrop } from './OutlineInsideGap';
import { getSubPointStyles } from './subPointStyles';
import { useSubPointActions, type SubPointActionHandlers } from './useSubPointActions';

type SubPointActions = ReturnType<typeof useSubPointActions>;
const noop = () => undefined;
const LANE_ICON = 'h-3.5 w-3.5';
/** How much of a sub-point box, at its top and bottom, still means «beside this sub-point» to a carried thought. */
const SUB_POINT_EDGE = 16;
const SAVE_KEY = 'common.save';
const CANCEL_KEY = 'common.cancel';
const DELETE_KEY = 'common.delete';

import type { ThoughtItemRenderer, Translate } from './types';
import type { Item, SermonOutline, SubPoint } from '@/models/models';
import type { BoardSection } from '@/utils/thoughtPlace';

/**
 * A lane's entries in the order the lane shows them, with the open gap drawn where the hand chose: right before the
 * entry it names, or after the last one. The carried thought stays among them, hidden by the mover.
 */
export function withGap<T>(
  entries: readonly T[], idOf: (entry: T) => string, gap: ThoughtLaneView['gap'], render: (entry: T) => React.ReactNode,
  renderGap = (height: number): React.ReactNode => <MoverGap key="mover-gap" height={height} />,
): React.ReactNode[] {
  const nodes: React.ReactNode[] = [];
  entries.forEach(entry => {
    if (gap && gap.before === idOf(entry)) nodes.push(renderGap(gap.height));
    nodes.push(render(entry));
  });
  if (gap && gap.before === null) nodes.push(renderGap(gap.height));
  return nodes;
}

// A sub-point's box: its heading and its own lane of thoughts. To the point's lane it is one entry among the
// point's own thoughts; to the hand it is a lane of its own across the whole box.
const SubPointDropTarget: React.FC<{
  subPoint: SubPoint;
  items: Item[];
  containerId: string;
  outlinePointId: string;
  renderItem: (item: Item) => React.ReactNode;
  t: Translate;
  renderRecorder?: (subPoint: SubPoint) => React.ReactNode;
  showNotes?: boolean;
  isReadOnly?: boolean;
  onEditNote?: (note?: string) => void;
  /** Rename and remove this sub-point here (the structure page has no list of sub-points above the lanes). */
  manage?: SubPointActions;
  onMove?: (subPointId: string) => void;
  carryHeld: boolean;
  canCarry: boolean;
}> = ({ subPoint, items, containerId, outlinePointId, renderItem, t, renderRecorder, showNotes = false,
  isReadOnly = false, onEditNote, manage, onMove, carryHeld, canCarry }) => {
  const editing = manage?.editingId === subPoint.id;
  const mover = useMoverItem(subPoint.id, SUBPOINT_KIND, { grip: true, disabled: carryHeld || editing });
  const styles = getSubPointStyles(false);
  const { captureNoteEdit } = useStructureWriter();
  const laneId = thoughtLaneId({ section: containerId as BoardSection, pointId: outlinePointId, subPointId: subPoint.id });
  const { gap, empty } = useThoughtLane(laneId, items.map(item => item.id));
  // The box holding the open gap is the lane the thought will land in.
  const isHovered = gap !== null;

  return (
    <div
      {...(canCarry ? mover.props : moverEntryProps(subPoint.id, THOUGHT_KIND))}
      {...moverContainerProps(laneId, THOUGHT_KIND)}
      // The top and bottom strips of the box belong to the point's own lane: a hand there puts a thought BESIDE the
      // sub-point, between two of them — the 12 px between the boxes alone is too little to aim at.
      data-mover-inset={SUB_POINT_EDGE}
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
          {mover.gripProps && (
            <div {...mover.gripProps} data-testid={`subpoint-grip-${subPoint.id}`} className="shrink-0 cursor-grab opacity-50 hover:opacity-90"
              title={t('common.dragToReorder')}>
              <Bars3Icon className={LANE_ICON} />
            </div>
          )}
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
        {withGap(items, item => item.id, gap, renderItem)}
        {empty && !gap && (
          <div className={`min-h-[40px] rounded border border-dashed border-gray-300 px-4 py-2 text-center text-sm ${NEUTRAL_CAPTION} dark:border-gray-600`}>
            {t("structure.dropThoughtsHere")}
          </div>
        )}
      </div>
    </div>
  );
};

/**
 * A point's own lane: its thoughts and the boxes of its sub-points, in the order the plan reads them
 * (`buildSubPointRenderableEntries` — the same order `thoughtLaneEntries` names places by). To the hand the whole
 * area is one lane; each sub-point box in it is an entry of this lane and a lane of its own.
 */
export const PointThoughtLane: React.FC<{
  pointItems: Item[];
  subPoints: SubPoint[];
  containerId: string;
  outlinePointId: string;
  renderItem: ThoughtItemRenderer;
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
  handOutline?: SermonOutline;
  carryHeld?: boolean;
  onTitleDraftChange?: SubPointActionHandlers['onTitleDraftChange'];
  t: Translate;
}> = ({
  pointItems, subPoints, containerId, outlinePointId,
  renderItem, renderSubPointRecorder, showNotes = false, isPointLocked = false, onSetSubPointNote,
  onAddSubPoint, onEditSubPoint, onDeleteSubPoint, getAffectedThoughtCount, onMoveSubPoint,
  handOutline, carryHeld, onTitleDraftChange, t
}) => {
  const canManage = Boolean(onAddSubPoint && onEditSubPoint && onDeleteSubPoint);
  const manage = useSubPointActions({
    subPoints, outlinePointId, isPointLocked, onTitleDraftChange,
    onAdd: onAddSubPoint ?? noop, onEdit: onEditSubPoint ?? noop, onDelete: onDeleteSubPoint ?? noop, getAffectedThoughtCount,
  }, canManage);
  const styles = getSubPointStyles(false);

  // Interleave items and sub-point headers sorted by position
  const renderOrder = buildSubPointRenderableEntries(pointItems, subPoints);
  const entryId = (entry: (typeof renderOrder)[number]) => entry.type === 'item' ? entry.item.id : entry.subPoint.id;
  const laneId = thoughtLaneId({ section: containerId as BoardSection, pointId: outlinePointId, subPointId: null });
  const { gap, empty } = useThoughtLane(laneId, renderOrder.map(entryId));
  const outlineHeld = !handOutline || Boolean(carryHeld || isPointLocked || manage.isAdding || manage.editingId);
  const drop = useOutlineInsideDrop(laneId, handOutline, outlineHeld);
  const preview = drop && insideDropPreview(drop, drop.id, pointItems, renderOrder.map(entryId));
  // A repair of non-increasing sibling positions can also move existing boxes relative to thoughts.
  const entriesById = preview && new Map(renderOrder.map(entry => [entryId(entry), entry]));
  const entries = preview && entriesById ? preview.order.map(id => entriesById.get(id)!) : renderOrder;
  const visibleGap = drop && preview ? { before: preview.before, height: drop.height } : gap;

  return (
    <div
      {...moverContainerProps(laneId, handOutline ? `${THOUGHT_KIND} ${OUTLINE_ACCEPTS}` : THOUGHT_KIND, 'list',
        handOutline ? OUTLINE_RIGHT_BAND : undefined)}
      className={`min-h-[80px] py-2 sm:py-4 px-[var(--point-lane-padding)] [--point-lane-padding:0.5rem] sm:[--point-lane-padding:1rem] transition-all ${gap ? 'ring-1 ring-blue-300/40 dark:ring-blue-500/30' : ''}`}
    >
      {(entries.length > 0 || visibleGap) && (
        <div className="space-y-3">
          {withGap(entries, entryId, visibleGap, entry => {
            if (entry.type === 'item') {
              return <React.Fragment key={`item-${entry.item.id}`}>{renderItem(entry.item, null)}</React.Fragment>;
            }
            const { subPoint: sp, items: spItems } = entry;
            return (
              <SubPointDropTarget
                key={`spg-${sp.id}`}
                subPoint={sp}
                items={spItems}
                containerId={containerId}
                outlinePointId={outlinePointId}
                renderItem={(item) => renderItem(item, sp.text)}
                t={t}
                renderRecorder={renderSubPointRecorder}
                showNotes={showNotes}
                isReadOnly={isPointLocked}
                onEditNote={(note) => onSetSubPointNote?.(outlinePointId, sp.id, note)}
                manage={canManage ? manage : undefined}
                onMove={onMoveSubPoint}
                carryHeld={outlineHeld}
                canCarry={Boolean(handOutline)}
              />
            );
          }, drop && preview ? height => <OutlineInsideGap key="mover-gap" height={height} movesChildren={drop.movesChildren}
            laneInset="(2px + var(--point-lane-padding))" t={t} /> : undefined)}
        </div>
      )}
      {empty && !visibleGap && (
        <div className={`text-center ${NEUTRAL_CAPTION} text-sm py-6 px-4 border-2 border-dashed border-gray-300 dark:border-gray-600 rounded transition-all`}>
          {t('structure.dropThoughtsHere')}
        </div>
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

// A section's lane of thoughts that belong to no point of it.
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
    const laneId = thoughtLaneId({ section: containerId as BoardSection, pointId: null, subPointId: null });
    const { gap, empty } = useThoughtLane(laneId, items.map(item => item.id));

    return (
      <div
        {...moverContainerProps(laneId, THOUGHT_KIND)}
        className={`min-h-[80px] ${structureBodyPaddingClass} transition-all rounded-lg ${gap ? 'bg-blue-50 dark:bg-blue-900/20 ring-2 ring-blue-400 dark:ring-blue-500' : BG_GRAY_LIGHT_DARK
          }`}
      >
        {(items.length > 0 || gap) && (
          <div className="space-y-4">
            {withGap(items, item => item.id, gap, item => renderItem(item))}

            {/* The invitation stays at the end of a lane that has thoughts: the hand finds the lane by it. */}
            {!empty && (
              <div className={`text-center ${NEUTRAL_CAPTION} text-sm py-4 mt-2 px-4 border-2 border-dashed border-gray-300 dark:border-gray-600 rounded transition-all`}>
                {t('structure.dropToUnassign')}
              </div>
            )}
          </div>
        )}
        {empty && !gap && (
          <div className={`text-center ${NEUTRAL_CAPTION} text-sm py-6 px-4 border-2 border-dashed border-gray-300 dark:border-gray-600 rounded transition-all`}>
            {t('structure.dropToUnassign', { defaultValue: 'Drop thoughts here to unassign them from structure points' })}
          </div>
        )}
      </div>
    );
  };
