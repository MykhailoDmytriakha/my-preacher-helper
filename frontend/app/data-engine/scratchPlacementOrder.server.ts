import { resolveScratchDestination, sameScratchPlace, scratchAfterOutlineChange, scratchPlaceOf } from '@/utils/scratchPlacement';

import { boundedActionTime, boundedProvisionalActionTime, compareActionTime } from './actionClock';
import { displacedPlacement, type DisplacedPlacement } from './displacedPlacement';
import { documentProofHeadroom } from './documentProofBudget.server';
import { commandFingerprint, equalValues, object, readField } from './fieldValues';
import { lockedUnseenByMove } from './outlineLocks.server';
import { projectScratchPlacement, resolveScratchDrop, resolveScratchReminderIds, scratchOutline, scratchPlacementOpening, scratchRelocatedReminder, SCRATCH_PLACEMENT_CONFLICT } from './scratchPlacementAction';
import { sketchRows } from './sermonScratchFrame';

import type { ActionTime } from './actionClock';
import type { ScratchPlacementAction, ScratchPlacementComparison } from './scratchPlacementAction';
import type { ConflictDetail, DataCommand, DocumentData, FieldChange, Json, ResourceSnapshot } from './types';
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
type MoveDecision = { kind: 'compare' } | { kind: 'ignore'; earlier?: ActionTime }
  | { kind: 'apply' | 'agree'; time: ActionTime | null; supersedes?: boolean };
type Destination = Pick<ScratchPlacementAction, 'place' | 'anchor' | 'leftAnchor'>;
type DisplacedNote = DisplacedPlacement<Destination> & { id: string; createdAt: string };
export const SCRATCH_PLACEMENT_HISTORY = '_scratchPlacementHistory';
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
  if (order < 0 && time) return { kind: 'ignore', earlier: time };
  if (order > 0) return { kind: 'apply', time, supersedes: true };
  if (prior.destination !== placement) return { kind: 'compare' };
  return { kind: 'agree', time: time && prior.time ? {
    earliestMs: Math.max(prior.time.earliestMs, time.earliestMs),
    latestMs: Math.max(prior.time.latestMs, time.latestMs),
  } : null };
}

function decideUntrackedConversion(value: DocumentData, action: ScratchPlacementAction, shown: ScratchPlacementAction['notes'][number], revision: number): MoveDecision | undefined {
  if ((shown.original ?? action).observedRevision >= revision) return;
  // An older writer already converted this reminder without a move proof. An identical placement needs no decision.
  const chosen = projectScratchPlacement(value, { ...action, notes: [shown] });
  const outline = scratchOutline(value), before = sketchRows(value), after = chosen && sketchRows(chosen);
  if (outline === null || !before || !after || !equalValues(chosen?.outline, value.outline)) return { kind: 'compare' };
  const retained = new Set(before.map(identity));
  return equalValues(orderInLanes(before, outline, retained), orderInLanes(after, outline, retained)) ? { kind: 'ignore' } : { kind: 'compare' };
}

function untrackedConversions(value: DocumentData, action: ScratchPlacementAction, requested: ScratchPlacementAction,
  tracked: ReadonlyMap<string, Proof>, revision: number) {
  const decisions = new Map<string, MoveDecision>();
  if (!action.reminders && action === requested) return decisions;
  const existing = new Set(sketchRows(value)?.map(identity));
  const reminders = new Set(action.reminders?.map(reminder => reminder.id));
  for (const [index, shown] of action.notes.entries()) {
    const id = keyOf(shown.id, shown.createdAt);
    if ((!reminders.has(shown.id) && shown.id === requested.notes[index].id) || !existing.has(id) || tracked.has(id)) continue;
    const decision = decideUntrackedConversion(value, action, shown, revision);
    if (decision) decisions.set(id, decision);
  }
  return decisions;
}

function orderedScratchChanges(changes: readonly FieldChange[], before: DocumentData, after: DocumentData): FieldChange[] {
  const ordered = changes.map(change => change.path[0] === 'scratch' ? {
    ...change, before: readField(before, ['scratch']), after: readField(after, ['scratch']),
  } : change);
  if (!equalValues(before.outline, after.outline)) {
    ordered.push({ path: ['outline'], before: readField(before, ['outline']), after: readField(after, ['outline']) });
  }
  return ordered;
}

function placementConflict(requested: ScratchPlacementAction, action: ScratchPlacementAction, unresolved: readonly ScratchNote[],
  independent: ScratchPlacementAction['notes'], outline: SermonOutline | undefined, lockedPoint: boolean): ConflictDetail[] {
  if (!unresolved.length) return [];
  // The conflict still names the submitted request. The live card ID is only needed to project its result.
  const requestedIds = new Map(action.notes.map((note, index) => [note.id, requested.notes[index].id]));
  const submittedId = ({ id }: Pick<ScratchNote, 'id'>) => requestedIds.get(id) ?? id;
  return [{
    path: ['scratch', 'placement'], code: SCRATCH_PLACEMENT_CONFLICT,
    base: { exists: false },
    mine: { exists: true, value: { move: requested, competing: unresolved.map(submittedId),
      independent: independent.map(submittedId), ...(lockedPoint && { lockedPoint }) } satisfies ScratchPlacementComparison as unknown as Json },
    theirs: { exists: true, value: scratchPlaceOf(unresolved[0], outline) as unknown as Json },
  }];
}

function historyDestination({ place: { section, pointId, subPointId }, anchor, leftAnchor }: Destination): Destination {
  return {
    place: { section, pointId, subPointId },
    anchor: anchor && { id: anchor.id, createdAt: anchor.createdAt },
    ...(leftAnchor && { leftAnchor: { id: leftAnchor.id, createdAt: leftAnchor.createdAt } }),
  };
}

/** Read the saved gaps only for competing moves. Keep identities, never the text of this card or its neighbours. */
function compareScratchGaps(notes: readonly ScratchNote[], outline: SermonOutline | undefined, action: ScratchPlacementAction) {
  const gaps = new Map<string, Destination>(), right = new Map<string, Destination['anchor']>();
  const moving = new Set(action.notes.map(row => keyOf(row.id, row.createdAt)));
  for (let index = notes.length - 1; index >= 0; index--) {
    const note = notes[index], place = scratchPlaceOf(note, outline);
    const lane = commandFingerprint(place), key = identity(note);
    if (moving.has(key)) gaps.set(key, { place, anchor: right.get(lane) ?? null });
    else right.set(lane, { id: note.id, createdAt: note.createdAt });
  }
  const resolved = resolveScratchDrop(notes, outline, action);
  const drop = resolved && historyDestination(resolved);
  const requested = historyDestination(action);
  return (key: string, storedTime: ActionTime, incomingTime: ActionTime, incomingWins: boolean) => {
    const stored = gaps.get(key);
    if (!stored || (drop && equalValues(stored, drop))) return;
    return displacedPlacement(stored, incomingWins && drop ? drop : requested, storedTime, incomingTime, incomingWins);
  };
}

function scratchMoveHistory(notes: readonly ScratchNote[], outline: SermonOutline | undefined, action: ScratchPlacementAction, placement: string) {
  const displaced: DisplacedNote[] = [];
  let compareGaps: ReturnType<typeof compareScratchGaps> | undefined;
  const retain = (note: ScratchNote, prior: Proof | undefined, decision: MoveDecision) => {
    const competing = decision.kind === 'ignore' ? decision.earlier : decision.kind === 'apply' && decision.supersedes && decision.time;
    if (competing && prior?.time && prior.destination !== placement) {
      compareGaps ??= compareScratchGaps(notes, outline, action);
      const entry = compareGaps(identity(note), prior.time, competing, decision.kind === 'apply');
      if (entry) displaced.push({ id: note.id, createdAt: note.createdAt, ...entry });
    }
  };
  return { displaced, retain };
}

export function orderScratchPlacement(command: DataCommand, current: ResourceSnapshot, raw: unknown, serverMs?: number) {
  const unchanged = { command, conflicts: [] as ConflictDetail[], proofs: [] as Proposed[], displaced: [] as DisplacedNote[] };
  if (command.kind !== 'update' || !command.scratchPlacement || !current.value
    || command.generation !== (current.metadata?.generation ?? null)) return unchanged;
  const value = current.value;
  const requested = command.scratchPlacement;
  const action = resolveScratchReminderIds(value, requested);
  const revision = current.metadata?.revision ?? 0;
  const tracked = readTracking(raw, revision);
  const opening = scratchPlacementOpening(value, action);
  const notes = sketchRows(opening), outline = scratchOutline(opening);
  if (!notes || outline === null) return {
    ...unchanged, conflicts: [{ path: ['scratch'], base: { exists: false }, mine: { exists: false }, theirs: { exists: false } }],
  };
  const saved = new Map(notes.map(note => [identity(note), note]));
  const previous = new Map(tracked.moves.map(proof => [keyOf(proof.id, proof.born), proof]));
  const { scratchPlacement: _placement, ...orderedCommand } = command;
  if (action.undoOf && !action.notes.every(note => {
    const key = keyOf(note.id, note.createdAt);
    return saved.has(key) && previous.get(key)?.operationId === action.undoOf;
  })) {
    // Undo backs out one earlier move. The card may still be in that gap after a different move.
    return { ...unchanged, command: { ...orderedCommand, changes: orderedScratchChanges(command.changes, value, value) } };
  }
  const untracked = untrackedConversions(value, action, requested, previous, revision);
  const placement = commandFingerprint([action.place, action.anchor, action.leftAnchor ?? null]);
  const unresolved: ScratchNote[] = action.notes.flatMap(shown => {
    if (saved.has(keyOf(shown.id, shown.createdAt))) return [];
    const changed = scratchRelocatedReminder(value, shown);
    return changed ? [changed.note] : [];
  });
  const { displaced, retain } = scratchMoveHistory(notes, outline, action, placement);
  const proofs: Proposed[] = [], moving: ScratchPlacementAction['notes'] = [];
  // The point as it stands now: a sub-point may have gone to another point since, and lies in that one.
  const destination = resolveScratchDestination(outline, action.place) ?? action.place;
  let lockedPoint = false;
  // Nothing is put into a locked point or taken out of it. The device checks that on its own copy, so a lock set
  // meanwhile on another device is met here, and the person decides.
  const meetsUnseenLock = (note: ScratchNote, shown: ScratchPlacementAction['notes'][number]) => {
    const { observedRevision, time } = shown.original ?? action;
    return [scratchPlaceOf(note, outline).pointId, destination.pointId]
      .some(id => id !== null && lockedUnseenByMove(current, raw, id, observedRevision, time && boundedActionTime(time)));
  };

  for (const shown of action.notes) {
    const id = keyOf(shown.id, shown.createdAt);
    const note = saved.get(id);
    if (!note) continue;
    const prior = previous.get(id);
    const decision = untracked.get(id) ?? decideMove(shown, action, prior, placement, revision, tracked.floor, serverMs);
    retain(note, prior, decision);
    if (decision.kind === 'compare') {
      unresolved.push(note);
    } else if (decision.kind === 'apply' && meetsUnseenLock(note, shown)) {
      lockedPoint = true;
      unresolved.push(note);
    } else if (decision.kind !== 'ignore') {
      if (decision.kind === 'apply') moving.push(shown);
      proofs.push({ id: note.id, born: note.createdAt, destination: placement, time: decision.time,
        operationId: decision.kind === 'agree' ? null : command.operationId });
    }
  }
  const projected = moving.length ? projectScratchPlacement(value, { ...action, notes: moving }) : value;
  if (!projected) unresolved.push(...moving.flatMap(row => {
    const note = saved.get(keyOf(row.id, row.createdAt));
    return note ? [note] : [];
  }));
  const conflicts = placementConflict(requested, action, unresolved, projected ? moving : [], outline, lockedPoint);
  const changes = orderedScratchChanges(command.changes, value, projected ?? value);
  return { command: { ...orderedCommand, changes }, conflicts, proofs, displaced };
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
