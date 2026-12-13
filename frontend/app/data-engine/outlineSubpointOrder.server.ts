import { createHash } from 'node:crypto';

import { findSubPointParent, outlineSubpointGap, outlineSubpointPlaces, placeOutlineSubpoint, projectOutlineSubpoint, SECTION_KEYS } from '@/utils/outlineDnd';
import { sortSubPointsByPosition } from '@/utils/subPoints';

import { boundedActionTime, compareActionTime } from './actionClock';
import { equalValues, object } from './fieldValues';
import { outlinePlacementField } from './outlinePlacementResource';
import { MAX_OUTLINE_SUBPOINT_MOVES, OUTLINE_SUBPOINT_REVIEW, outlineSubpointTopology as topology } from './outlineSubpointMove';
import { isValidIdentifier, mergeFields, validOutlineSubpointMove } from './protocol';
import { templateOutline } from './templateOutlineMerge';

import type { ActionTime } from './actionClock';
import type { ConflictDetail, DataCommand, FieldValue, Json, OutlineSubpointMove, ResourceSnapshot } from './types';
import type { SermonOutline } from '@/models/models';
import type { OutlineSubpointGap } from '@/utils/outlineDnd';

type Displaced = {
  subpoint: true;
  pointId: string;
  earlier: OutlineSubpointGap;
  kept: OutlineSubpointGap;
  actionTime: ActionTime;
  winnerActionTime: ActionTime;
};
type Proof = { move: OutlineSubpointMove; revision: number; operationId: string | null };
type Tracking = { head: string; floor: number; proofs: Proof[] };
const MAX_PROOFS = MAX_OUTLINE_SUBPOINT_MOVES;
const asOutline = (value: unknown) => templateOutline(value) as unknown as SermonOutline | undefined;
const fieldValue = (outline: SermonOutline): FieldValue => ({ exists: true, value: outline as unknown as Json });

function digest(outline: SermonOutline) {
  return createHash('sha256').update(JSON.stringify(topology(outline))).digest('base64url');
}

function tracking(raw: unknown, outline: SermonOutline, revision: number): Tracking | undefined {
  const state = object(raw) ? raw.outlineSubpointPlacement : undefined;
  if (!object(state) || state.head !== digest(outline) || !Number.isSafeInteger(state.floor)
    || Number(state.floor) < 0 || Number(state.floor) > revision
    || !Array.isArray(state.proofs) || state.proofs.length > MAX_PROOFS
    || !state.proofs.every(proof => object(proof) && Number.isSafeInteger(proof.revision)
      && Number(proof.revision) >= Number(state.floor) && Number(proof.revision) <= revision
      && (proof.operationId === null || isValidIdentifier(proof.operationId)) && validOutlineSubpointMove(proof.move, true))) return;
  return state as unknown as Tracking;
}

function acceptedTime(time: ActionTime | null, serverMs: number): ActionTime | null {
  const measured = boundedActionTime(time);
  return measured && measured.earliestMs <= serverMs + 5 ? measured : null;
}

/** Older queues named the starting neighbours by storage order. Only trust a single
 * such move if replay in displayed order produces the entire submitted outline. */
function matchesStoredOpening(opening: SermonOutline, proposed: SermonOutline, move: OutlineSubpointMove) {
  const home = findSubPointParent(opening, move.subPointId);
  if (!home || home.point.id !== move.opening.parentId) return false;
  const siblings = home.point.subPoints!;
  if ((siblings[home.index - 1]?.id ?? null) !== move.opening.previous
    || (siblings[home.index + 1]?.id ?? null) !== move.opening.next) return false;
  const replayed = placeOutlineSubpoint(opening, move.subPointId, move.destination);
  return replayed !== opening && equalValues(replayed, proposed);
}

function verifiedMoves(opening: SermonOutline, proposed: SermonOutline, gestures: readonly OutlineSubpointMove[]) {
  // Replaying the authored gesture chain distinguishes an explicit return from
  // a sibling whose neighbors changed because another child moved.
  const latest = new Map<string, OutlineSubpointMove>();
  let witnessed = opening;
  for (const move of gestures) {
    if (!equalValues(move.opening, outlineSubpointGap(witnessed, move.subPointId))
      && (gestures.length !== 1 || !matchesStoredOpening(opening, proposed, move))) return undefined;
    const next = projectOutlineSubpoint(witnessed, move.subPointId, move.destination);
    if (!next || !equalValues(move.destination, outlineSubpointGap(next, move.subPointId))) return undefined;
    witnessed = next;
    const first = latest.get(move.subPointId);
    latest.set(move.subPointId, first ? { ...move, opening: first.opening, observedRevision: first.observedRevision } : move);
  }
  const moves = [...latest.values()].flatMap(move => {
    const source = outlineSubpointGap(opening, move.subPointId);
    const destination = outlineSubpointGap(witnessed, move.subPointId);
    return source && destination && equalValues(destination, outlineSubpointGap(proposed, move.subPointId))
      ? [{ ...move, opening: source, destination }] : [];
  });
  return moves.length === latest.size ? moves : undefined;
}

/** A neighbour can leave the chosen gap: a signed move took it to another point, or somebody removed it.
 * Resolve against the remaining side only when that side stayed put. An edge of the list always does. */
function remainingNeighbour(move: OutlineSubpointMove, live: SermonOutline, state: Tracking | undefined, since = move.observedRevision): OutlineSubpointMove {
  const { parentId, previous, next } = move.destination;
  const stays = (id: string | null) => id === null || findSubPointParent(live, id)?.point.id === parentId;
  if (!state || since < state.floor || stays(previous) === stays(next)) return move;
  const side = stays(previous) ? 'previous' : 'next';
  const kept = move.destination[side];
  const departed = side === 'previous' ? next! : previous!;
  const newer = state.proofs.filter(proof => proof.revision > since);
  if (newer.some(proof => proof.move.subPointId === kept) || !newer.some(proof => proof.move.subPointId === departed
    && (proof.move.destination.parentId !== parentId || !findSubPointParent(live, departed)))) return move;
  const point = outlineSubpointPlaces(live, move.subPointId).find(item => item.point.id === parentId);
  const destination = point?.places.find(place => place.gap[side] === kept)?.gap;
  return destination ? { ...move, destination } : move;
}

function replayPlan(moves: OutlineSubpointMove[], gestures: readonly OutlineSubpointMove[], live: SermonOutline, state: Tracking | undefined) {
  // verifiedMoves has replayed every original gesture. Only an independent destination
  // can be updated both here and in the command replay, without guessing an intermediate gap.
  if (!state || moves.length !== gestures.length) return { moves, gestures };
  const moving = new Set(moves.map(move => move.subPointId));
  const touches = ({ previous, next }: OutlineSubpointGap) => Boolean((previous && moving.has(previous)) || (next && moving.has(next)));
  const adjusted = moves.map((move, index) => {
    if (touches(move.destination) || !equalValues(move.destination, gestures[index].destination)) return move;
    const placement = remainingNeighbour(move, live, state);
    return touches(placement.destination) ? move : placement;
  });
  return { moves: adjusted, gestures: gestures.map((gesture, index) =>
    adjusted[index] === moves[index] ? gesture : { ...gesture, destination: adjusted[index].destination }) };
}

function decidePlacements(moves: readonly OutlineSubpointMove[], live: SermonOutline, state: Tracking | undefined,
  revision: number, operationId: string, serverMs: number) {
  const proofs: Omit<Proof, 'revision'>[] = [];
  const displaced: Displaced[] = [];
  const destinations: OutlineSubpointMove[] = [];
  const disputed: string[] = [];
  const align: OutlineSubpointMove[] = [];
  for (const move of moves) {
    const { subPointId, observedRevision } = move;
    const saved = outlineSubpointGap(live, subPointId);
    if (!saved || observedRevision < (state?.floor ?? revision)) {
      disputed.push(subPointId);
      continue;
    }
    const time = acceptedTime(move.time, serverMs);
    const previous = state?.proofs.find(proof => proof.move.subPointId === subPointId);
    const follows = previous?.operationId && previous.operationId === move.predecessorOperationId;
    const competing = previous && previous.revision > observedRevision && !follows;
    if (competing) {
      const storedTime = acceptedTime(previous.move.time, serverMs);
      const order = time && storedTime ? compareActionTime(time, storedTime) : 0;
      const samePlace = equalValues(saved, move.destination);
      // A later move of a neighbour may have changed the exact gap since this receipt.
      const accepted = remainingNeighbour(previous.move, live, state, previous.revision);
      // Rows added beside it since do not take it out of that gap.
      if (projectOutlineSubpoint(live, subPointId, accepted.destination) !== live || (!order && !samePlace)) {
        disputed.push(subPointId);
        continue;
      }
      if (!order || !time || !storedTime) {
        const possibleLatest = time && storedTime ? {
          earliestMs: Math.max(time.earliestMs, storedTime.earliestMs),
          latestMs: Math.max(time.latestMs, storedTime.latestMs),
        } : null;
        proofs.push({ move: { ...move, time: possibleLatest }, operationId: null });
        continue;
      }
      if (!samePlace) displaced.push({ subpoint: true, pointId: subPointId,
        earlier: order > 0 ? saved : move.destination, kept: order > 0 ? move.destination : saved,
        actionTime: order > 0 ? storedTime : time, winnerActionTime: order > 0 ? time : storedTime });
      if (order > 0) {
        proofs.push({ move: { ...move, time }, operationId });
        destinations.push(move);
      }
    } else {
      if (saved.parentId !== move.opening.parentId || (!equalValues(saved, move.opening) && !state)) {
        disputed.push(subPointId);
        continue;
      }
      proofs.push({ move: { ...move, time }, operationId });
      destinations.push(move);
    }
    align.push(move);
  }
  return { proofs, displaced, destinations, disputed, align };
}

/**
 * Aligning a gesture can number one copy's remaining siblings 0, 1, … and leave
 * the other at 1000, 2000, … . Those are not edits. Otherwise a late losing
 * move can push a new first row (position 500) behind its older neighbours.
 * Match the whole displayed list and keep local words for the ordinary merge.
 */
function withoutAlignmentNumbers(base: SermonOutline, mine: SermonOutline, parents: Set<string>): SermonOutline {
  const before = new Map(SECTION_KEYS.flatMap(section => base[section].map(point => [point.id, point.subPoints] as const)));
  const restore = (point: SermonOutline['main'][number]) => {
    const prior = before.get(point.id), rows = point.subPoints;
    if (!parents.has(point.id) || !prior?.length || !rows || prior.length !== rows.length) return point;
    const opening = sortSubPointsByPosition(prior);
    const authored = sortSubPointsByPosition(rows);
    if (authored.some((row, i) => row.id !== opening[i].id || !Number.isFinite(opening[i].position))) return point;
    const byId = new Map(authored.map(row => [row.id, row]));
    return { ...point, subPoints: prior.map(row => ({ ...byId.get(row.id)!, position: row.position })) };
  };
  return { ...mine, introduction: mine.introduction.map(restore), main: mine.main.map(restore), conclusion: mine.conclusion.map(restore) };
}

export function orderOutlineSubpoints(command: DataCommand, current: ResourceSnapshot, raw: unknown, serverMs: number) {
  const unchanged = { command, proofs: [] as Omit<Proof, 'revision'>[], displaced: [] as Displaced[], uncertain: [] as ConflictDetail[], settled: [] as ConflictDetail[] };
  const field = outlinePlacementField(command.resource.collection);
  const metadata = current.metadata;
  if (!field || !metadata || metadata.deleted || command.generation !== metadata.generation
    || command.kind !== 'update' || !command.outlineSubpointMoves?.length) return unchanged;
  const root = command.changes.find(change => change.path.length === 1 && change.path[0] === field);
  const opening = asOutline(root?.before.value), proposed = asOutline(root?.after.value), live = asOutline(current.value?.[field]);
  if (!root || !opening || !proposed || !live) return unchanged;
  const state = tracking(raw, live, metadata.revision);
  const comparison = (outlineSubpointIds: string[], orderedOutlineSubpoints?: ConflictDetail['orderedOutlineSubpoints']) => ({ ...unchanged, uncertain: [{
    path: [field], code: OUTLINE_SUBPOINT_REVIEW, outlineSubpointIds, ...(orderedOutlineSubpoints?.length && { orderedOutlineSubpoints }), base: fieldValue(opening), mine: fieldValue(proposed), theirs: fieldValue(live),
  }] });
  const moves = verifiedMoves(opening, proposed, command.outlineSubpointMoves);
  if (!moves || moves.some(move => move.observedRevision > metadata.revision)) return unchanged;
  if (equalValues(opening, live)) {
    const proofs = moves.map(move => ({ move: { ...move, time: acceptedTime(move.time, serverMs) }, operationId: command.operationId }));
    if (moves.every(move => move.observedRevision === metadata.revision)) return { ...unchanged, proofs };
  }
  const replay = replayPlan(moves, command.outlineSubpointMoves, live, state);
  let mine = proposed;
  const { proofs, displaced, destinations, disputed, align } =
    decidePlacements(replay.moves, live, state, metadata.revision, command.operationId, serverMs);
  // Undo the gesture in the author's copy before merging its words. Its original
  // gap belongs to that copy. A gap from the other device can name different
  // neighbours and make a second, unintended change to the list.
  for (const { subPointId, opening: gap } of align) {
    const alignedMine = projectOutlineSubpoint(mine, subPointId, gap);
    if (!alignedMine) {
      disputed.push(subPointId);
      continue;
    }
    mine = alignedMine;
  }
  const orderedPositions = displaced.map(({ pointId }) => ({ id: pointId,
    side: destinations.some(move => move.subPointId === pointId) ? 'local' as const : 'remote' as const }));
  const resolvedComparison = (ids: string[]) => comparison([...new Set([...ids, ...orderedPositions.map(item => item.id)])], orderedPositions);
  if (disputed.length) return resolvedComparison(disputed);
  if (align.length) {
    const parents = new Set(command.outlineSubpointMoves.flatMap(move => [move.opening.parentId, move.destination.parentId]));
    mine = withoutAlignmentNumbers(opening, mine, parents);
  }
  const merged = mergeFields(fieldValue(opening), fieldValue(mine), fieldValue(live), [field]);
  let result = asOutline(merged.value.value);
  if (merged.conflicts.length || !result) {
    const competingIds = displaced.map(({ pointId }) => pointId);
    return competingIds.length ? resolvedComparison([]) : unchanged;
  }
  const winning = new Set(destinations.map(move => move.subPointId));
  for (const move of replay.gestures) {
    if (!winning.has(move.subPointId)) continue;
    // Use the displayed order, retaining each sibling's place among the sermon's thoughts.
    // Honour the authored position only if it still fits between the two neighbours.
    const home = findSubPointParent(proposed, move.subPointId);
    const position = home?.point.subPoints?.[home.index].position;
    const next = placeOutlineSubpoint(result, move.subPointId, move.destination, position);
    if (!next) return comparison([move.subPointId]);
    result = next;
  }
  for (const move of destinations) {
    // The intended anchors need not remain immediately adjacent after independent
    // insertions, but the child must be within the exact authored gap.
    if (projectOutlineSubpoint(result, move.subPointId, move.destination) !== result) return comparison([move.subPointId]);
  }
  const { outlineSubpointMoves: _moves, ...ordered } = command;
  return { ...unchanged, proofs, displaced, settled: orderedPositions.length ? resolvedComparison([]).uncertain : [],
    command: { ...ordered, changes: command.changes.map(change =>
    change === root ? { ...root, before: fieldValue(live), after: fieldValue(result) } : change) } };
}

const subpointIds = (outline: SermonOutline) => new Set(topology(outline).flatMap(([, children]) => children));

/** Whether a sub-point both plans hold changed its place without a signed move. A row that was only added or removed moved nobody. */
function movedUnsigned(before: SermonOutline, after: SermonOutline, signed: ReadonlySet<string>, order: 'stored' | 'displayed') {
  const earlier = subpointIds(before), later = subpointIds(after);
  const skip = new Set([...signed, ...[...earlier, ...later].filter(id => !earlier.has(id) || !later.has(id))]);
  // Moving a row can sort its neighbours in storage without moving them on the sermon board.
  // Keep the stored order for the existing tracking digest and for template editors.
  const places = (outline: SermonOutline) => topology(outline, skip, order).filter(([, children]) => children.length);
  return !equalValues(places(before), places(after));
}

/** A removed sub-point can come back. An untimed record keeps a move that never saw the removal from passing in silence. */
function removals(before: SermonOutline, after: SermonOutline, revision: number): Proof[] {
  const later = subpointIds(after);
  return [...subpointIds(before)].filter(id => !later.has(id)).map(subPointId => {
    const place = outlineSubpointGap(before, subPointId)!;
    return { move: { subPointId, opening: place, destination: place, observedRevision: revision - 1, time: null }, operationId: null, revision };
  });
}

export function metadataAfterOutlineSubpointOrder(snapshot: ResourceSnapshot, raw: Record<string, unknown> | undefined,
  proofs: readonly Omit<Proof, 'revision'>[] = []) {
  const { metadata, resource, value } = snapshot;
  const field = outlinePlacementField(resource.collection);
  const outline = field && asOutline(value?.[field]);
  if (!metadata || !field || !outline) return metadata;
  const before = asOutline(raw?.[field]);
  const prior = raw?._dataEngine;
  const sameGeneration = object(prior) && prior.generation === metadata.generation && prior.revision === metadata.revision - 1;
  const state = sameGeneration && before ? tracking(prior, before, metadata.revision - 1) : undefined;
  const accepted = proofs.filter(({ move }) => equalValues(outlineSubpointGap(outline, move.subPointId), move.destination));
  const moved = new Set(accepted.map(({ move }) => move.subPointId));
  const unsigned = !before || movedUnsigned(before, outline, moved, field === 'outline' ? 'displayed' : 'stored');
  const brokenHead = object(prior) && prior.outlineSubpointPlacement !== undefined && !state;
  let floor = unsigned || !sameGeneration || brokenHead ? metadata.revision : state?.floor ?? metadata.revision - 1;
  const removed = before && !unsigned ? removals(before, outline, metadata.revision) : [];
  const replaced = new Set([...moved, ...removed.map(proof => proof.move.subPointId)]);
  const retained = (state?.proofs ?? []).filter(proof => proof.revision >= floor && !replaced.has(proof.move.subPointId));
  retained.push(...removed);
  retained.push(...accepted.map(({ move, operationId }) => {
    const { predecessorOperationId: _predecessorOperationId, ...stamp } = move;
    return { move: stamp, operationId, revision: metadata.revision };
  }));
  if (retained.length > MAX_PROOFS) floor = Math.max(floor, retained.at(-MAX_PROOFS - 1)!.revision);
  return { ...metadata, outlineSubpointPlacement: { head: digest(outline), floor, proofs: retained.slice(-MAX_PROOFS) } };
}
