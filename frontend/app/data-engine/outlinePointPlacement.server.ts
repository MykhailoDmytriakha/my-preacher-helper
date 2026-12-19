import { createHash } from 'node:crypto';

import { hasOutlinePointOrder, outlinePointGap, outlinePointOrder, outlinePointPlaces, projectOutlinePoint, SECTION_KEYS } from '@/utils/outlineDnd';

import { boundedActionTime, compareActionTime } from './actionClock';
import { equalValues, object } from './fieldValues';
import { outlineMoveProof, outlinePointBornOnce } from './outlineMoveProof.server';
import { outlinePlacementField } from './outlinePlacementResource';
import { isValidIdentifier, validOutlinePointGap } from './protocol';
import { proofRevision } from './rowFieldAction';
import { unsignedTemplatePlacementNeedsReview } from './templateOutlineMerge';
import { thoughtOutlineDestinations } from './thoughtPlacementAction';

import type { ActionTime } from './actionClock';
import type { ConflictDetail, DataCommand, FieldValue, ResourceSnapshot } from './types';
import type { SermonOutline } from '@/models/models';
import type { OutlinePointGap } from '@/utils/outlineDnd';

export const OUTLINE_POINT_PLACEMENT_HISTORY = '_outlinePointPlacementHistory';
type Update = Extract<DataCommand, { kind: 'update' }>;
type Proof = {
  pointId: string;
  revision: number;
  operationId: string | null;
  openingHead?: string;
  destination: OutlinePointGap;
  time: ActionTime | null;
};
type Tracking = { floor: number; head: string; moves: Proof[] };
type Displaced = {
  pointId: string;
  earlier: OutlinePointGap;
  kept: OutlinePointGap;
  actionTime: ActionTime;
  winnerActionTime: ActionTime;
};
export type OutlinePointPlacementWrite = { proof?: Omit<Proof, 'revision'>; displaced?: Displaced };

function storedOutline(value: unknown): SermonOutline | undefined {
  if (!object(value)) return undefined;
  const lists = SECTION_KEYS.map(section => value[section] ?? []);
  const pointList = (list: unknown): list is { id: string }[] => Array.isArray(list)
    && list.every(point => object(point) && isValidIdentifier(point.id));
  if (!lists.every(pointList)) return undefined;
  const ids = lists.flat().map(point => point.id);
  if (new Set(ids).size !== ids.length) return undefined;
  return value as unknown as SermonOutline;
}

function placementDigest(outline: SermonOutline, retained?: ReadonlySet<string>): string {
  const sections = SECTION_KEYS.map(section => (outline[section] ?? [])
    .map(point => point.id).filter(id => !retained || retained.has(id)));
  return createHash('sha256').update(JSON.stringify(sections)).digest('base64url');
}

function readTracking(raw: unknown, outline: SermonOutline, revision: number): Tracking | undefined {
  const value = object(raw) ? raw.outlinePointPlacement : undefined;
  const head = placementDigest(outline);
  if (!object(value) || value.head !== head || !proofRevision(value.floor) || value.floor > revision
    || !Array.isArray(value.moves) || value.moves.length > 64) return undefined;
  const moves = value.moves.flatMap((proof): Proof[] => {
    if (!object(proof) || !proofRevision(proof.revision) || proof.revision > revision
      || !isValidIdentifier(proof.pointId) || (proof.operationId !== null && !isValidIdentifier(proof.operationId))
      || !validOutlinePointGap(proof.destination, proof.pointId)) return [];
    const time = proof.time === null ? null : boundedActionTime(proof.time);
    return time === undefined ? [] : [{ pointId: proof.pointId, revision: proof.revision,
      operationId: proof.operationId, destination: proof.destination, time,
      ...(typeof proof.openingHead === 'string' && /^[a-zA-Z0-9_-]{43}$/.test(proof.openingHead) && { openingHead: proof.openingHead }) }];
  });
  if (moves.length !== value.moves.length || new Set(moves.map(move => move.pointId)).size !== moves.length) return undefined;
  return { head, floor: value.floor, moves };
}

type Gesture = Pick<Proof, 'pointId' | 'destination'>;

/** If the first gesture took a neighbor away, the other side of the requested gap stays put.
 * For the same gap, the later point gets the edge or the named "After" position. */
function placeSecond(afterFirst: SermonOutline, first: Gesture, second: Gesture) {
  const { destination: gap, pointId } = second;
  const side = equalValues(gap, first.destination) ? (gap.next === null ? 'next' : 'previous')
    : gap.previous === first.pointId ? 'next' : gap.next === first.pointId ? 'previous' : undefined;
  const destination = side ? outlinePointPlaces(afterFirst, pointId).find(({ gap: target }) =>
    target.section === gap.section && target[side] === gap[side])?.gap : gap;
  return destination && projectOutlinePoint(afterFirst, pointId, destination);
}

const withoutPoint = (outline: SermonOutline, id: string): SermonOutline => ({ ...outline, ...Object.fromEntries(
  SECTION_KEYS.map(section => [section, (outline[section] ?? []).filter(point => point.id !== id)])) });

/**
 * The current order as the other device's one gesture left it. The plan this move was made in may already hold the moved point
 * as a new one, added on this device and unknown to the other: then both orders are compared without it.
 */
function orderAfterNeighbor(original: SermonOutline, live: SermonOutline, prior: Proof, pointId: string): SermonOutline | undefined {
  const added = placementDigest(original) !== prior.openingHead;
  const [opening, reached] = added ? [withoutPoint(original, pointId), withoutPoint(live, pointId)] : [original, live];
  if (placementDigest(opening) !== prior.openingHead) return undefined;
  const placed = projectOutlinePoint(opening, prior.pointId, prior.destination);
  return placed && equalValues(outlinePointGap(placed, prior.pointId), prior.destination)
    && hasOutlinePointOrder(reached, outlinePointOrder(placed)) ? live : undefined;
}

/**
 * Several points were rearranged on the other device, as a person does with a whole plan. Every change of order since the version this
 * move has seen is a known move (the caller checked the floor), so a neighbour without one stands where it stood: the point stays beside
 * it. An edge of a section is such a neighbour too. With nothing settled on either side there is no answer here.
 * Points put at the same side meanwhile share the place by time: the later one is nearer to the neighbour, as between two single moves.
 */
function placeBesideSettledNeighbor(live: SermonOutline, move: Gesture, others: readonly Proof[], time: ActionTime | null):
  { outline?: SermonOutline; choice?: OutlinePointGap } | undefined {
  const { section, previous, next } = move.destination;
  const moved = new Map(others.map(proof => [proof.pointId, proof]));
  const list = (live[section] ?? []).map(point => point.id).filter(id => id !== move.pointId);
  const stands = (id: string) => list.includes(id) && !moved.has(id);
  const named = previous !== null && stands(previous) ? 'previous' : next !== null && stands(next) ? 'next' : undefined;
  const side = previous === null ? 'previous' : next === null ? 'next' : named;
  if (!side || moved.has(move.pointId)) return undefined;
  const step = side === 'previous' ? 1 : -1;
  let index = side === 'previous' ? (previous === null ? 0 : list.indexOf(previous) + 1) : (next === null ? list.length : list.indexOf(next));
  const gapAt = (at: number): OutlinePointGap => ({ section, previous: list[at - 1] ?? null, next: list[at] ?? null });
  // Only a point put to this very neighbour or edge, or to one that was, takes a share of the place. Others merely stand there now.
  const beside = new Set([move.destination[side]]);
  for (;;) {
    const rival = moved.get(list[side === 'previous' ? index : index - 1]);
    const shares = rival && rival.destination.section === section && beside.has(rival.destination[side]);
    const order = !shares ? 1 : time && rival.time ? compareActionTime(time, rival.time) : 0;
    if (!order) return { choice: gapAt(index) };
    if (order > 0) return { outline: projectOutlinePoint(live, move.pointId, gapAt(index)) };
    beside.add(rival!.pointId);
    index += step;
  }
}

/** Replay two gestures only when the first delivery explains the whole current order.
 * The replay uses IDs alone. Only this command's one point may move on the live document. */
function placeAlongsideNeighbor(command: Update, live: SermonOutline, moves: readonly Proof[], time: ActionTime | null, ownLast?: Proof):
  { outline?: SermonOutline; choice?: OutlinePointGap } {
  const move = command.outlinePointPlacement!;
  const ordinary = { outline: projectOutlinePoint(live, move.pointId, move.destination) };
  if (command.resource.collection !== 'sermons') return ordinary;
  // The move this one continues is the person's own: only the other device's gestures stand between.
  const intervening = moves.filter(proof => proof.revision > move.observedRevision && proof !== ownLast);
  const [prior] = intervening;
  if (intervening.length > 1) return placeBesideSettledNeighbor(live, move, intervening, time) ?? ordinary;
  // One gesture that cannot be replayed exactly (made over own moves still on their way, for one) still says which neighbour stood still.
  const unexplained = () => ordinary.outline || !prior ? ordinary : placeBesideSettledNeighbor(live, move, intervening, time) ?? ordinary;
  if (intervening.length !== 1 || prior.pointId === move.pointId || !prior.openingHead
    || prior.revision !== move.observedRevision + 1) return unexplained();
  const touches = (gap: OutlinePointGap, id: string) => gap.previous === id || gap.next === id;
  if (!equalValues(move.destination, prior.destination)
    && !touches(move.destination, prior.pointId) && !touches(prior.destination, move.pointId)) return ordinary;
  const change = command.changes[0];
  const original = storedOutline(change.before.value), proposed = storedOutline(change.after.value);
  const placed = original && orderAfterNeighbor(original, live, prior, move.pointId);
  if (!placed || !proposed) return unexplained();

  // Neither original gap still exists after the other gesture. Choosing a side for both is ambiguous.
  if (!ordinary.outline && prior.destination.section === move.destination.section
    && !projectOutlinePoint(proposed, prior.pointId, prior.destination)) return ordinary;

  const order = time && prior.time && prior.operationId ? compareActionTime(time, prior.time) : 0;
  const last = placeSecond(placed, prior, move);
  const earlier = order <= 0 ? placeSecond(proposed, move, prior) : undefined;
  const expected = order < 0 ? earlier : last;
  const destination = expected && outlinePointGap(expected, move.pointId);
  // Only the places are compared: the words of a point may have changed on the way, and they follow their own rules.
  const samePlaces = last && earlier ? hasOutlinePointOrder(last, outlinePointOrder(earlier)) : last === earlier;
  if (!order && !samePlaces) return { choice: destination };
  const result = destination && projectOutlinePoint(live, move.pointId, destination);
  return result && expected && hasOutlinePointOrder(result, outlinePointOrder(expected)) ? { outline: result } : {};
}

/**
 * A point born after the version the move was signed with breaks the identity proof: its number is new to the history. This
 * happens when the person adds a point without the network, moves it at once, and another device changes the plan meanwhile.
 * The point is the person's own when the plan the move was made in already held it, the history shows exactly one change to it
 * since — its birth — and nothing has moved or removed it. (The person's own add had to be accepted first, and the server
 * takes no duplicate number.) A number born, removed and born again, or moved by another device, still asks. Moving carries no words.
 */
function bornOnceInShownPlan(command: Update, live: SermonOutline, raw: unknown, revision: number, observedRevision: number, pointId: string): boolean {
  const shown = storedOutline(command.changes[0]?.before.value);
  const holds = (outline: SermonOutline | undefined) => Boolean(outline && SECTION_KEYS.some(section => (outline[section] ?? []).some(point => point.id === pointId)));
  return holds(shown) && outlinePointBornOnce(raw, thoughtOutlineDestinations(live), revision, pointId, observedRevision);
}

export function planOutlinePointPlacement(command: Update, current: ResourceSnapshot, field: 'outline' | 'structure', raw: unknown, serverMs?: number):
  { outline: SermonOutline; write: OutlinePointPlacementWrite } | { conflict: ConflictDetail } {
  const move = command.outlinePointPlacement!;
  const outline = storedOutline(current.value?.[field]);
  const saved = outline && outlinePointGap(outline, move.pointId);
  const gapField = (gap: OutlinePointGap | undefined): FieldValue => gap ? { exists: true, value: gap } : { exists: false };
  const comparison = { conflict: { path: [field, 'id:' + move.pointId, 'position'],
    base: gapField(move.opening), mine: gapField(move.destination), theirs: gapField(saved) } };
  const revision = current.metadata?.revision ?? 0;
  if (!outline || !saved || move.observedRevision > revision) return comparison;
  const state = readTracking(raw, outline, revision);
  const previous = state?.moves.find(proof => proof.pointId === move.pointId);
  const follows = previous !== undefined && previous.operationId === move.predecessorOperationId;
  const continuityRevision = follows && previous ? Math.max(move.observedRevision, previous.revision) : move.observedRevision;
  if (continuityRevision < (state?.floor ?? revision)) return comparison;
  if (continuityRevision < revision && (field === 'structure' || object(raw) && raw.outlineMoveProof !== undefined)) {
    const continuity = outlineMoveProof(raw, thoughtOutlineDestinations(outline), revision);
    const known = (id: string) => continuity({ outlinePointId: id, subPointId: null }, continuityRevision);
    if (!known(move.pointId) && !bornOnceInShownPlan(command, outline, raw, revision, continuityRevision, move.pointId)) return comparison;
    const anchors = [move.destination.previous, move.destination.next].filter(id => id !== null);
    const kept = anchors.filter(known);
    if (kept.length !== anchors.length) {
      // One original neighbor still pins the exact interior gap. A reused ID alone cannot prove it.
      const placed = field === 'outline' && kept.length === 1 && projectOutlinePoint(outline, move.pointId, move.destination);
      if (!placed || !equalValues(outlinePointGap(placed, move.pointId), move.destination)) return comparison;
    }
  }

  const measured = boundedActionTime(move.time);
  const time = measured && serverMs !== undefined && measured.earliestMs <= serverMs + 5 ? measured : null;
  // A queued outline can already contain earlier local moves. Only remember an exact server opening.
  const opening = field === 'outline' && move.observedRevision === revision && storedOutline(command.changes[0].before.value);
  const proof = { pointId: move.pointId, operationId: command.operationId, destination: move.destination, time,
    ...(opening && hasOutlinePointOrder(opening, outlinePointOrder(outline)) && { openingHead: placementDigest(outline) }) };
  const competing = previous && previous.revision > move.observedRevision && !follows;
  const samePlace = equalValues(previous?.destination, move.destination);
  const order = competing && time && previous.time ? compareActionTime(time, previous.time) : 0;
  if (competing && !order) {
    if (!samePlace) return comparison;
    // Both actions chose the same position. Keep it while carrying the full range
    // of the later action, whose identity cannot be assigned to either receipt.
    const latest = time && previous.time ? {
      earliestMs: Math.max(time.earliestMs, previous.time.earliestMs),
      latestMs: Math.max(time.latestMs, previous.time.latestMs),
    } : null;
    return { outline, write: { proof: { ...proof, operationId: null, time: latest } } };
  }
  const keepPrevious = order < 0;
  const { outline: projected, choice } = keepPrevious ? { outline } : placeAlongsideNeighbor(command, outline, state?.moves ?? [], time, follows ? previous : undefined);
  if (choice) return { conflict: { ...comparison.conflict, mine: gapField(choice) } };
  if (!projected) return comparison;
  const displaced = competing && !samePlace && time && previous.time ? {
    pointId: move.pointId,
    earlier: order > 0 ? previous.destination : move.destination,
    kept: order > 0 ? move.destination : previous.destination,
    actionTime: order > 0 ? previous.time : time,
    winnerActionTime: order > 0 ? time : previous.time,
  } : undefined;
  return { outline: projected, write: { ...(!keepPrevious && { proof }), ...(displaced && { displaced }) } };
}

export function legacyTemplatePlacementNeedsReview(command: DataCommand, current: ResourceSnapshot, raw: unknown): boolean {
  if (command.resource.collection !== 'planTemplates' || command.kind !== 'update' || command.outlinePointPlacement
    || !current.value || current.metadata?.deleted || command.generation !== (current.metadata?.generation ?? null)) return false;
  const change = command.changes.find(item => item.path[0] === 'structure');
  const tracking = object(raw) && object(raw.outlinePointPlacement) ? raw.outlinePointPlacement : undefined;
  const guarded = tracking?.guarded === true || Array.isArray(tracking?.moves) && tracking.moves.length > 0;
  return !!change && unsignedTemplatePlacementNeedsReview(change.before.value, change.after.value, current.value.structure, guarded);
}

/** Older clients can rearrange the outline without identifying which point moved. */
export function metadataAfterOutlinePointPlacement(snapshot: ResourceSnapshot, raw: Record<string, unknown> | undefined,
  write?: OutlinePointPlacementWrite) {
  const { metadata, resource, value } = snapshot;
  const field = outlinePlacementField(resource.collection);
  if (!metadata || !field || !value) return metadata;
  const outline = storedOutline(value[field]);
  if (!outline) return metadata;
  const stored = raw?._dataEngine;
  const before = storedOutline(raw?.[field]);
  const sameGeneration = object(stored) && stored.generation === metadata.generation
    && proofRevision(stored.revision) && stored.revision + 1 === metadata.revision;
  const state = sameGeneration && before ? readTracking(stored, before, metadata.revision - 1) : undefined;
  const liveIds = new Set(SECTION_KEYS.flatMap(section => (outline[section] ?? []).map(point => point.id)));
  const openingIds = new Set(before && SECTION_KEYS.flatMap(section => (before[section] ?? []).map(point => point.id)));
  const retained = new Set([...liveIds].filter(id => openingIds.has(id)));
  const unstamped = !write && before && placementDigest(before, retained) !== placementDigest(outline, retained);
  const untracked = !sameGeneration || !before || (object(stored) && stored.outlinePointPlacement !== undefined && !state);
  let floor = unstamped || untracked ? metadata.revision : state?.floor ?? metadata.revision - 1;
  const moves = (state?.moves ?? []).filter(proof => proof.revision >= floor
    && liveIds.has(proof.pointId) && proof.pointId !== write?.proof?.pointId);
  if (write?.proof) moves.push({ ...write.proof, revision: metadata.revision });
  if (moves.length > 64) floor = Math.max(floor, moves.shift()!.revision);
  const prior = sameGeneration && object(stored.outlinePointPlacement) ? stored.outlinePointPlacement : undefined;
  const guarded = resource.collection === 'planTemplates' && (write?.proof || prior?.guarded === true
    || Array.isArray(prior?.moves) && prior.moves.length > 0);
  return { ...metadata, outlinePointPlacement: { floor, head: placementDigest(outline), moves, ...(guarded && { guarded: true }) } };
}
