import { hasOutlinePointOrder, inOutlinePointOrder, movePoint, outlinePointGap, outlinePointOrder, projectOutlinePoint } from '@/utils/outlineDnd';

import { equalValues, object } from './fieldValues';
import { outlinePlacementField, replaceResourceOutline } from './outlinePlacementResource';
import { isValidIdentifier, matchesOutlinePointPlacement, validOutlinePointGap } from './protocol';

import type { ActionTime } from './actionClock';
import type { SessionCheckpoint } from './session';
import type { DocumentData, OutlinePointPlacementCapture, ResourceSnapshot } from './types';
import type { SermonOutline } from '@/models/models';
import type { OutlinePointGap } from '@/utils/outlineDnd';

const asOutline = (value: unknown) => object(value) ? value as unknown as SermonOutline : undefined;

export function readOutlinePointPlacementComparison(checkpoint: SessionCheckpoint) {
  const { confirmed, conflicts, remoteCandidate } = checkpoint;
  const field = outlinePlacementField(confirmed.resource.collection);
  if (!field || conflicts.length !== 1) return undefined;
  const { path, mine } = conflicts[0];
  const pointId = path[1]?.startsWith('id:') ? path[1].slice(3) : undefined;
  if (path.length !== 3 || path[0] !== field || path[2] !== 'position' || !isValidIdentifier(pointId)
    || !validOutlinePointGap(mine.value, pointId)) return undefined;
  const outline = asOutline(remoteCandidate?.value?.[field]);
  const shown = outline ?? asOutline(confirmed.value?.[field]);
  if (!shown) return undefined;
  const saved = outline && outlinePointGap(outline, pointId);
  return { pointId, mine: mine.value, saved, outline: shown,
    available: Boolean(saved && outline && projectOutlinePoint(outline, pointId, mine.value)) };
}

export function captureOutlinePointPlacement(before: SermonOutline, after: SermonOutline, pointId: string,
  generation: string | null, observedRevision: number, time: ActionTime | null): OutlinePointPlacementCapture | undefined {
  const opening = outlinePointGap(before, pointId), destination = outlinePointGap(after, pointId);
  if (!opening || !destination) return undefined;
  return { generation, before: outlinePointOrder(before), after: outlinePointOrder(after),
    placement: { pointId, opening, destination, observedRevision, time } };
}

/** The queue may attach a predecessor after the editor has captured this gesture. */
export function sameOutlinePointGesture(a: OutlinePointPlacementCapture, b: OutlinePointPlacementCapture): boolean {
  return equalValues({ ...a, placement: { ...a.placement, predecessorOperationId: null } },
    { ...b, placement: { ...b.placement, predecessorOperationId: null } });
}

export function projectResourceOutlinePoint(collection: string, value: DocumentData | null, move: OutlinePointPlacementCapture,
  exactOpening = false): DocumentData | null {
  const field = outlinePlacementField(collection);
  const outline = field && asOutline(value?.[field]);
  if (!value || !outline || (exactOpening && !hasOutlinePointOrder(outline, move.before))) return null;
  const { pointId, destination } = move.placement;
  const next = projectOutlinePoint(outline, pointId, destination);
  return next && (!exactOpening || hasOutlinePointOrder(next, move.after)) ? replaceResourceOutline(collection, value, next) : null;
}

export function retryOutlinePointPlacement(accepted: ResourceSnapshot, pointId: string, destination: OutlinePointGap,
  expectedOpening: OutlinePointGap | undefined, time: ActionTime | null) {
  const { collection } = accepted.resource;
  const field = outlinePlacementField(collection);
  const before = field && asOutline(accepted.value?.[field]);
  const opening = before && outlinePointGap(before, pointId);
  const next = before && projectOutlinePoint(before, pointId, destination);
  if (!before || !next || !opening || !accepted.value || !equalValues(opening, expectedOpening)) return undefined;
  const move = captureOutlinePointPlacement(before, next, pointId, accepted.metadata?.generation ?? null,
    accepted.metadata?.revision ?? 0, time);
  return move && { move, draft: replaceResourceOutline(collection, accepted.value, next) };
}

/** An earlier rejected move supplied the first or last neighbour on screen. Keep the chosen edge
 * on the accepted list. A missing anchor, an interior gap and an invalid capture retain their normal checks. */
export function retargetRefusedPointEdge(value: DocumentData | null, original: OutlinePointPlacementCapture, refused: ReadonlySet<string>) {
  const { pointId, destination, observedRevision, time } = original.placement;
  const { previous, next, section } = destination;
  const first = previous === null && next !== null && refused.has(next);
  const last = next === null && previous !== null && refused.has(previous);
  if (!first && !last) return original;
  const before = asOutline(value?.outline);
  if (!before || !projectOutlinePoint(before, pointId, destination)
    || !matchesOutlinePointPlacement(original.before, original.after, original.placement)) return original;
  const after = movePoint(before, pointId, section, first ? 0 : before[section].length);
  return captureOutlinePointPlacement(before, after, pointId, original.generation, observedRevision, time) ?? original;
}

/** Retry only the named move over the chosen outline, retaining its own clock and observed version. */
export function retryRetainedSermonPoint(accepted: ResourceSnapshot, original: OutlinePointPlacementCapture) {
  const { metadata, value } = accepted;
  const before = asOutline(value?.outline);
  const { pointId, destination, time, observedRevision } = original.placement;
  if (accepted.resource.collection !== 'sermons' || !value || !before || !metadata || metadata.deleted || metadata.generation !== original.generation
    || observedRevision > metadata.revision || !matchesOutlinePointPlacement(original.before, original.after, original.placement)) return;
  const after = projectOutlinePoint(before, pointId, destination);
  if (!after) return;
  const move = captureOutlinePointPlacement(before, after, pointId, metadata.generation, observedRevision, time);
  return move && { move, draft: replaceResourceOutline('sermons', value, after) };
}

/** Keep the queued gesture in the draft while an earlier, independent Save settles. */
export function alignPendingOutlinePointPlacements(collection: string, accepted: DocumentData | null, draft: DocumentData | null,
  moves: readonly OutlinePointPlacementCapture[]): DocumentData | null {
  const field = outlinePlacementField(collection);
  const shown = field && asOutline(draft?.[field]);
  if (!accepted || !shown || !moves.length) return accepted;
  const latest = new Map(moves.map(move => [move.placement.pointId, move]));
  let projected = accepted, unplaced = false;
  for (const move of moves) {
    const { pointId, destination } = move.placement;
    if (latest.get(pointId) !== move || projectOutlinePoint(shown, pointId, destination) !== shown) continue;
    const next = projectResourceOutlinePoint(collection, projected, move);
    if (field && next && next[field] !== projected[field]) projected = next;
    const reached = field && next && asOutline(next[field]);
    if (!reached || !equalValues(outlinePointGap(reached, pointId), destination)) unplaced = true;
  }
  // The other device changed the neighbours, so the chosen gap is gone or holds another point. Only the server sees both gestures: its
  // answer to this move is on the way, and until then the screen keeps the order the person made instead of asking about it.
  const outline = unplaced && field ? asOutline(projected[field]) : undefined;
  const waiting = outline && inOutlinePointOrder(outline, outlinePointOrder(shown));
  return waiting ? replaceResourceOutline(collection, projected, waiting) : projected;
}
