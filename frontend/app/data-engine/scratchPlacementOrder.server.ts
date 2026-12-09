import { sameScratchPlace, scratchAfterOutlineChange, scratchPlaceOf } from '@/utils/scratchPlacement';

import { boundedActionTime, boundedProvisionalActionTime, compareActionTime } from './actionClock';
import { documentProofHeadroom } from './documentProofBudget.server';
import { commandFingerprint, equalValues, object, readField } from './fieldValues';
import { projectScratchPlacement, scratchOutline, SCRATCH_PLACEMENT_CONFLICT } from './scratchPlacementAction';
import { sketchRows } from './sermonScratchFrame';

import type { ActionTime } from './actionClock';
import type { ScratchPlacementAction, ScratchPlacementComparison } from './scratchPlacementAction';
import type { ConflictDetail, DataCommand, Json, ResourceSnapshot } from './types';
import type { ScratchNote, SermonOutline } from '@/models/models';

type Proof = {
  id: string;
  born: string;
  revision: number;
  operationId: string | null;
  time: ActionTime | null;
  destination: string | null;
};
type Tracking = { floor: number; moves: Proof[] };
type Proposed = Omit<Proof, 'revision'>;
type MoveDecision = { kind: 'compare' } | { kind: 'ignore' } | { kind: 'apply' | 'agree'; time: ActionTime | null };
const KEY = 'scratchPlacementOrder';
const keyOf = (id: string, born: string) => JSON.stringify([id, born]);
const identity = (row: ScratchNote) => keyOf(row.id, row.createdAt);
const knownRevision = (value: unknown, head: number): value is number => typeof value === 'number'
  && Number.isSafeInteger(value) && value >= 0 && value <= head;

function readTracking(raw: unknown, revision: number): Tracking {
  const state = object(raw) ? raw[KEY] : undefined;
  if (!object(state) || !knownRevision(state.floor, revision) || !Array.isArray(state.moves)) return { floor: revision, moves: [] };
  const moves = state.moves.flatMap((item): Proof[] => {
    if (!object(item) || typeof item.id !== 'string' || typeof item.born !== 'string' || !knownRevision(item.revision, revision)
      || (item.destination !== null && typeof item.destination !== 'string')
      || (item.operationId !== null && typeof item.operationId !== 'string')) return [];
    const time = item.time === null ? null : boundedActionTime(item.time);
    return time === undefined ? [] : [{ id: item.id, born: item.born, revision: item.revision,
      operationId: item.operationId, time, destination: item.destination }];
  });
  if (moves.length !== state.moves.length) return { floor: revision, moves: [] };
  return { floor: state.floor, moves };
}

function decideMove(shown: ScratchPlacementAction['notes'][number], action: ScratchPlacementAction, prior: Proof | undefined,
  placement: string, revision: number, floor: number, serverMs: number | undefined): MoveDecision {
  const opening = shown.original ?? action;
  const follows = prior?.operationId && prior.operationId === shown.predecessorOperationId;
  const seen = follows ? Math.max(opening.observedRevision, prior.revision) : opening.observedRevision;
  if (seen > revision || seen < floor) return { kind: 'compare' };

  const calibrated = !boundedProvisionalActionTime(opening.time) && boundedActionTime(opening.time);
  const time = calibrated && serverMs !== undefined && calibrated.earliestMs <= serverMs + 5 ? calibrated : null;
  if (!prior || prior.revision <= seen) return { kind: 'apply', time };
  const order = time && prior.time ? compareActionTime(time, prior.time) : 0;
  if (order < 0) return { kind: 'ignore' };
  if (order > 0) return { kind: 'apply', time };
  if (prior.destination !== placement) return { kind: 'compare' };
  return { kind: 'agree', time: time && prior.time ? {
    earliestMs: Math.max(prior.time.earliestMs, time.earliestMs),
    latestMs: Math.max(prior.time.latestMs, time.latestMs),
  } : null };
}

export function orderScratchPlacement(command: DataCommand, current: ResourceSnapshot, raw: unknown, serverMs?: number) {
  const unchanged = { command, conflicts: [] as ConflictDetail[], proofs: [] as Proposed[] };
  if (command.kind !== 'update' || !command.scratchPlacement || !current.value
    || command.generation !== (current.metadata?.generation ?? null)) return unchanged;
  const action = command.scratchPlacement;
  const revision = current.metadata?.revision ?? 0;
  const tracked = readTracking(raw, revision);
  const notes = sketchRows(current.value), outline = scratchOutline(current.value);
  if (!notes || outline === null) return {
    ...unchanged, conflicts: [{ path: ['scratch'], base: { exists: false }, mine: { exists: false }, theirs: { exists: false } }],
  };
  const saved = new Map(notes.map(note => [identity(note), note]));
  const previous = new Map(tracked.moves.map(proof => [keyOf(proof.id, proof.born), proof]));
  const placement = commandFingerprint([action.place, action.anchor, action.leftAnchor ?? null]);
  const unresolved: ScratchNote[] = [], proofs: Proposed[] = [], moving: ScratchPlacementAction['notes'] = [];

  for (const shown of action.notes) {
    const id = keyOf(shown.id, shown.createdAt);
    const note = saved.get(id);
    if (!note) continue;
    const decision = decideMove(shown, action, previous.get(id), placement, revision, tracked.floor, serverMs);
    if (decision.kind === 'compare') {
      unresolved.push(note);
    } else if (decision.kind !== 'ignore') {
      if (decision.kind === 'apply') moving.push(shown);
      proofs.push({ id: note.id, born: note.createdAt, destination: placement, time: decision.time,
        operationId: decision.kind === 'agree' ? null : command.operationId });
    }
  }
  const projected = moving.length ? projectScratchPlacement(current.value, { ...action, notes: moving }) : current.value;
  if (!projected) unresolved.push(...moving.flatMap(row => {
    const note = saved.get(keyOf(row.id, row.createdAt));
    return note ? [note] : [];
  }));
  const conflicts: ConflictDetail[] = unresolved.length ? [{
    path: ['scratch', 'placement'], code: SCRATCH_PLACEMENT_CONFLICT,
    base: { exists: false },
    mine: { exists: true, value: { move: action, competing: unresolved.map(note => note.id),
      independent: projected ? moving.map(note => note.id) : [] } satisfies ScratchPlacementComparison as unknown as Json },
    theirs: { exists: true, value: scratchPlaceOf(unresolved[0], outline) as unknown as Json },
  }] : [];
  const changes = command.changes.map(change => change.path[0] === 'scratch' ? {
    ...change, before: readField(current.value!, ['scratch']), after: readField(projected ?? current.value!, ['scratch']),
  } : change);
  return { command: { ...command, changes }, conflicts, proofs };
}

/** Compare the relative order only within each lane, so absolute list movement elsewhere is immaterial. */
function orderInLanes(notes: readonly ScratchNote[], outline: SermonOutline | undefined, retained: ReadonlySet<string>) {
  const lanes = new Map<string, string[]>();
  for (const note of notes) {
    if (!retained.has(identity(note))) continue;
    const key = commandFingerprint(scratchPlaceOf(note, outline));
    const lane = lanes.get(key) ?? [];
    lane.push(identity(note));
    lanes.set(key, lane);
  }
  return Object.fromEntries(lanes);
}

export function metadataAfterScratchPlacement(snapshot: ResourceSnapshot, previous: ResourceSnapshot, raw: unknown,
  authored: readonly Proposed[] = []) {
  const { metadata, value } = snapshot;
  if (!metadata || !value || snapshot.resource.collection !== 'sermons') return metadata;
  const sameGeneration = metadata.generation === previous.metadata?.generation;
  const tracked = sameGeneration ? readTracking(raw, previous.metadata!.revision) : { floor: metadata.revision, moves: [] };
  const notes = sketchRows(value), oldNotes = previous.value ? sketchRows(previous.value) : [];
  const outline = scratchOutline(value), oldOutline = previous.value ? scratchOutline(previous.value) : undefined;
  const withoutProofs = { ...metadata, [KEY]: { floor: metadata.revision, moves: [] } };
  if (!notes || !oldNotes || outline === null || oldOutline === null) return withoutProofs;
  // A card following its outline point when the point changes parts is not a move of the card.
  const carried = equalValues(outline, oldOutline) ? oldNotes : scratchAfterOutlineChange(oldNotes, oldOutline, outline);
  const before = new Map(carried.map(note => [identity(note), note]));
  const stable = new Set<string>();
  const updates = new Map(authored.map(proof => [keyOf(proof.id, proof.born), proof]));
  for (const note of notes) {
    const id = identity(note), prior = before.get(id);
    if (!prior || updates.has(id)) continue;
    if (sameScratchPlace(scratchPlaceOf(note, outline), scratchPlaceOf(prior, outline))) stable.add(id);
    else updates.set(id, { id: note.id, born: note.createdAt, destination: null, time: null, operationId: null });
  }
  const beforeOrder = orderInLanes(carried, outline, stable), afterOrder = orderInLanes(notes, outline, stable);
  const orderUnknown = new Set(Object.entries(afterOrder).flatMap(([lane, ids]) =>
    equalValues(beforeOrder[lane], ids) ? [] : ids));
  for (const note of notes) {
    const id = identity(note);
    if (orderUnknown.has(id)) updates.set(id, { id: note.id, born: note.createdAt, destination: null, time: null, operationId: null });
  }
  const { floor } = tracked;
  const moves = tracked.moves.filter(proof => {
    const key = keyOf(proof.id, proof.born);
    // Undo can restore the same card birth. Remember its latest move while it is absent.
    return proof.revision >= floor && !updates.has(key);
  });
  for (const update of updates.values()) moves.push({ ...update, revision: metadata.revision });
  const result = { ...metadata, [KEY]: { floor, moves } };
  return documentProofHeadroom(value, result) >= 0 ? result : withoutProofs;
}
