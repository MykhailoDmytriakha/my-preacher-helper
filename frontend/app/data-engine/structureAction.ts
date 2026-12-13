import { findSubPointParent, placeOutlineSubpoint } from '@/utils/outlineDnd';

import { equalValues } from './fieldValues';
import { replaceResourceOutline } from './outlinePlacementResource';
import { captureOutlinePointPlacement, projectResourceOutlinePoint } from './outlinePointPlacement';
import { captureOutlineSubpointMove } from './outlineSubpointMove';

import type { DocumentData, EditorCommitAction } from './types';
import type { SermonOutline } from '@/models/models';

export type StagedBoardAction = Extract<EditorCommitAction, { kind: 'thought-board-repair' }>
  | { kind: 'sermon-scratch-add'; draftVersion: string }
  | (Extract<EditorCommitAction, { kind: 'outline-point-placement' | 'outline-subpoint-placement' }> & { storeBeforeShowing: true });

/** These boards undo the gesture on device refusal. No other Save should retry it. */
export function isStagedBoardAction(action?: EditorCommitAction): action is StagedBoardAction {
  return action?.kind === 'thought-board-repair'
    || (action?.kind === 'sermon-scratch-add' && !!action.draftVersion)
    || ((action?.kind === 'outline-point-placement' || action?.kind === 'outline-subpoint-placement') && !!action.storeBeforeShowing);
}

/** Two gestures can overlap on screen. If the device refused the first, the next one
 * starts from the document it actually edits. Never advance the observed revision,
 * change the destination chosen on screen or take a later timestamp. */
export function afterEarlierGesture(action: StagedBoardAction, before: DocumentData | null, after: DocumentData | null): StagedBoardAction {
  if (action.kind === 'thought-board-repair' || action.kind === 'sermon-scratch-add' || !before?.outline || !after?.outline) return action;
  if (action.kind === 'outline-subpoint-placement') {
    const { subPointId, observedRevision, time, destination } = action.move;
    const move = captureOutlineSubpointMove(before.outline, after.outline, subPointId, observedRevision, time);
    return move && equalValues(move.destination, destination) ? { ...action, move } : action;
  }
  const { pointId, observedRevision, time, destination } = action.move.placement;
  const move = captureOutlinePointPlacement(before.outline as unknown as SermonOutline, after.outline as unknown as SermonOutline,
    pointId, action.move.generation, observedRevision, time);
  return move && equalValues(move.placement.destination, destination) ? { ...action, move } : action;
}

/** A Save made during a drop has its own frozen words, including any Undo. It cannot
 * take a later draft wholesale, or send the old positions after the device accepted the drop. */
export type PendingBoardPosition = { stored?: (draft: DocumentData) => DocumentData };

export function storedBoardPosition(action: StagedBoardAction, saved: DocumentData | null): PendingBoardPosition['stored'] {
  if (action.kind === 'outline-point-placement') {
    return draft => projectResourceOutlinePoint('sermons', draft, action.move) ?? draft;
  }
  if (action.kind !== 'outline-subpoint-placement' || !saved?.outline) return;
  const { subPointId, destination } = action.move;
  const parent = findSubPointParent(saved.outline as unknown as SermonOutline, subPointId);
  const position = parent?.point.subPoints?.[parent.index].position;
  return draft => {
    // The board preserves the height among thoughts, including the original height on Undo.
    const outline = placeOutlineSubpoint(draft.outline as unknown as SermonOutline, subPointId, destination, position);
    return outline ? replaceResourceOutline('sermons', draft, outline) : draft;
  };
}

export function includeStoredPositions(draft: DocumentData | null, preceding: PendingBoardPosition[]): DocumentData | null {
  let result = draft;
  for (const { stored } of preceding) {
    if (!result?.outline) break;
    if (stored) result = stored(result);
  }
  return result;
}
