import { SECTION_KEYS } from '@/utils/outlineDnd';
import { lockedOutlinePointIds } from '@/utils/outlineLocks';

import { compareActionTime, type ActionTime } from './actionClock';
import { equalValues, object } from './fieldValues';
import { outlineMoveProof } from './outlineMoveProof.server';
import { readRowDetailProofState } from './rowDetailOrder.server';
import { THOUGHT_LOCK_POLICY } from './thoughtLockAction';
import { readThoughtLocation, THOUGHT_PLACEMENT_POLICY, thoughtOutlineDestinations } from './thoughtPlacementAction';

import type { DataCommand, DocumentData, OutlineSubpointMove, ResourceSnapshot } from './types';

const rows = (value: unknown): DocumentData[] => Array.isArray(value) ? value.filter(object) : [];

// Check the original members. Detaching thoughts in the proposed edit cannot open their own point.
// An unlock ordered and accepted together with the edit still belongs to that exact thought.
function pinnedPoints(before: DocumentData, next: DocumentData) {
  const saved = new Map(rows(next.thoughts).map(row => [row.id, row]));
  return lockedOutlinePointIds(rows(before.thoughts).map(row => {
    const kept = saved.get(row.id);
    const unlocked = kept && kept.date === row.date && kept.isLocked === false;
    return { outlinePointId: typeof row.outlinePointId === 'string' ? row.outlinePointId : null,
      isLocked: row.isLocked === true && !unlocked };
  }));
}

// The unlocked neighbours may pass a locked point. Only the order of the locked points relative to
// one another, their sections and their children are fixed, irrespective of changes to the words.
function pinnedLayout(outline: unknown, locked: ReadonlySet<string>, skip: ReadonlySet<string> = new Set()) {
  return SECTION_KEYS.map(section => rows(object(outline) && outline[section])
    .filter(point => typeof point.id === 'string' && locked.has(point.id))
    .map(point => [point.id, rows(point.subPoints).filter(sub => typeof sub.id === 'string' && !skip.has(sub.id)).map(sub => sub.id)]));
}

// The same save may also have explicitly locked a thought. Undo cannot silently undo that decision.
function locksPrecedeMove(thoughts: unknown, points: ReadonlySet<string>, raw: unknown, revision: number): boolean {
  return rows(thoughts).every(row => {
    if (!row.isLocked || typeof row.outlinePointId !== 'string' || !points.has(row.outlinePointId)) return true;
    if (typeof row.id !== 'string' || typeof row.date !== 'string') return false;
    const { proof, floor } = readRowDetailProofState(raw, THOUGHT_LOCK_POLICY, 'isLocked', row.id, row.date, true, undefined, revision);
    return (proof?.revision ?? floor) < revision;
  });
}

// Moving locked thoughts out of a mixed point can itself create a locked point. Allow Undo only
// when the server saw the reverse transition in its last revision and no other nodes moved.
function undoesLastLevelOrParent(saved: DocumentData, after: unknown, raw: unknown, revision: number): boolean {
  const before = saved.outline;
  const from = thoughtOutlineDestinations(before), to = thoughtOutlineDestinations(after);
  if (from.size !== to.size || revision < 2) return false;
  const previous = outlineMoveProof(raw, from, revision);
  const changed = new Set<string>(), fixed = new Set<string>(), touched = new Set<string>();
  for (const [id, old] of from) {
    const next = to.get(id);
    if (!old || !next) return false;
    if (equalValues(old, next)) { fixed.add(id); continue; }
    if ((!old.location.subPointId && !next.location.subPointId)
      || previous(next.location, revision - 1)?.original.section !== next.section) return false;
    changed.add(id);
    if (old.location.outlinePointId) touched.add(old.location.outlinePointId);
    if (next.location.outlinePointId) touched.add(next.location.outlinePointId);
  }
  return changed.size > 0 && locksPrecedeMove(saved.thoughts, touched, raw, revision)
    && equalValues(pinnedLayout(before, fixed, changed), pinnedLayout(after, fixed, changed));
}

// One unlocked thought kept the point movable. Prove that it belonged here, was already open
// on the version seen, and stayed open until a later lock. A relock alone proves none of that.
function movedBeforePointLocked(stored: ResourceSnapshot, raw: unknown, pointId: string, seen: number, time?: ActionTime | null) {
  const revision = stored.metadata?.revision;
  if (!revision || !time) return false;
  return rows(stored.value?.thoughts).some(row => {
    if (row.outlinePointId !== pointId || typeof row.id !== 'string' || typeof row.date !== 'string') return false;
    const { proof } = readRowDetailProofState(raw, THOUGHT_LOCK_POLICY, 'isLocked', row.id, row.date, true, undefined, revision);
    if (!proof?.causal || proof.revision <= seen || !proof.time || compareActionTime(time, proof.time) >= 0) return false;
    // Without an older frame only the immediately preceding revision is certain.
    if ((proof.previousRevision ?? proof.revision - 1) > seen) return false;
    const location = readThoughtLocation(row);
    if (!location) return false;
    const placed = readRowDetailProofState(raw, THOUGHT_PLACEMENT_POLICY, 'outlineLocation', row.id, row.date, location, undefined, revision);
    // Moving a subpoint carries its thoughts. Their last deliberate assignment keeps its
    // original time, but a later repair changed which point they belonged to. A compact
    // record has lost that trail and cannot establish membership at the earlier gesture.
    if (placed.evictedOperationId !== undefined || !placed.proof) return placed.floor === 0;
    return placed.proof.revision <= seen && !placed.proof.repairs?.some(repair => repair.revision > seen);
  });
}

/**
 * Whether this point was locked behind the back of a sketch's move: the lock stands now, the device had not seen it,
 * and no lock of its thoughts is known to be the later of the two. The device saw the point open, so one thought locked
 * only after the move kept it open until then, and the move is carried out as it was made.
 */
export function lockedUnseenByMove(stored: ResourceSnapshot, raw: unknown, pointId: string, seen: number, time?: ActionTime | null): boolean {
  const revision = stored.metadata?.revision ?? 0;
  const held = rows(stored.value?.thoughts).filter(row => row.outlinePointId === pointId);
  if (!held.length || !held.every(row => row.isLocked === true)) return false;
  const unseen = held.flatMap(row => {
    if (typeof row.id !== 'string' || typeof row.date !== 'string') return [];
    const { proof, floor } = readRowDetailProofState(raw, THOUGHT_LOCK_POLICY, 'isLocked', row.id, row.date, true, undefined, revision);
    return (proof?.revision ?? floor) > seen ? [proof] : [];
  });
  // A thought locked twice since hides whether it was already locked at the moment of the move.
  return unseen.length > 0 && !unseen.some(proof => time && proof?.causal && proof.time
    && (proof.previousRevision ?? 0) <= seen && compareActionTime(time, proof.time) < 0);
}

// Ignore only the children whose non-destructive moves the server verified. A different node's
// removal, promotion or change of parent in the same Save still needs its own permission.
function earlierChildren(stored: ResourceSnapshot, next: DocumentData, raw: unknown,
  locked: ReadonlySet<string>, moves: readonly OutlineSubpointMove[]) {
  const skip = new Set<string>();
  if (!moves.length) return skip;
  const from = thoughtOutlineDestinations(stored.value?.outline), to = thoughtOutlineDestinations(next.outline);
  for (const { subPointId, observedRevision, time } of moves) {
    const old = from.get(subPointId)?.location, placed = to.get(subPointId)?.location;
    if (!old?.subPointId || !placed?.subPointId) continue;
    const parents = [old.outlinePointId, placed.outlinePointId];
    if (parents.some(id => id && locked.has(id) && !movedBeforePointLocked(stored, raw, id, observedRevision, time))) return new Set<string>();
    skip.add(subPointId);
  }
  return skip;
}

export function breaksOutlineLock(command: DataCommand, stored: ResourceSnapshot, next: DocumentData | null,
  raw: unknown, pointTime?: ActionTime | null, children: readonly OutlineSubpointMove[] = []): boolean {
  const before = stored.value;
  if (command.kind !== 'update' || command.resource.collection !== 'sermons' || !before || !next
    || !command.changes.some(change => change.path[0] === 'outline') || equalValues(before.outline, next.outline)) return false;
  const locked = pinnedPoints(before, next);
  if (!locked.size) return false;
  // A named placement tells us which side of a swap the person actually moved.
  if (command.outlinePointPlacement) {
    const { pointId, observedRevision } = command.outlinePointPlacement;
    return locked.has(pointId) && !movedBeforePointLocked(stored, raw, pointId, observedRevision, pointTime);
  }
  const skip = earlierChildren(stored, next, raw, locked, children);
  return !equalValues(pinnedLayout(before.outline, locked, skip), pinnedLayout(next.outline, locked, skip))
    && !undoesLastLevelOrParent(before, next.outline, raw, stored.metadata?.revision ?? 0);
}
