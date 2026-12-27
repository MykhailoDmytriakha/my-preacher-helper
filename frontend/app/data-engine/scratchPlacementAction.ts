import { SECTION_KEYS } from '@/utils/outlineDnd';
import { lockedOutlinePointIds } from '@/utils/outlineLocks';
import { alternateOutlineNoteTarget, materializedNoteAddress, materializeOutlineNotes, OLD_REMINDER_CREATED_AT, outlineNoteTargetOf, placeOfNode, placeScratchNotes, resolveScratchDestination, resolveStoredScratchCard, sameScratchPlace, scratchNoteAt, scratchPlaceOf } from '@/utils/scratchPlacement';
import { readOutlineNoteText } from '@/utils/sermonNoteText';

import { boundedActionTime } from './actionClock';
import { equalValues, object } from './fieldValues';
import { isValidIdentifier } from './protocol';
import { sketchRows, withSketchRows } from './sermonScratchFrame';

import type { ActionTime } from './actionClock';
import type { SessionCheckpoint } from './session';
import type { DocumentData, EngineMetadata, Json } from './types';
import type { ScratchNote, SermonOutline } from '@/models/models';
import type { ScratchNoteIdentity, ScratchPlace } from '@/utils/scratchPlacement';

type Identity = ScratchNoteIdentity;
type PlacementTime = { observedRevision: number; time: ActionTime | null };
type MovingNote = Identity & { predecessorOperationId?: string; original?: PlacementTime };
type ReminderSource = { id: string; source: string };
type ScratchReminderPreview = { note: ScratchNote; replaces?: string };

export type ScratchPlacementInput = { ids: readonly string[]; place: ScratchPlace; beforeId: string | null; time: ActionTime | null;
  original?: Record<string, PlacementTime>; capturedReminders?: readonly ReminderSource[]; undoOf?: string };
export type ScratchPlacementAction = PlacementTime & {
  notes: MovingNote[];
  place: ScratchPlace;
  anchor: Identity | null;
  leftAnchor?: Identity;
  reminders?: ReminderSource[];
  undoOf?: string;
};

export const SCRATCH_PLACEMENT_CONFLICT = 'scratch-placement';
export type ScratchPlacementComparison = {
  move: ScratchPlacementAction;
  competing: string[];
  independent: string[];
};

/** Malformed legacy fields may remain untouched while the rest of the sermon is saved. */
export function scratchOutline(value: DocumentData): SermonOutline | undefined | null {
  const outline = value.outline;
  if (outline == null) return undefined;
  if (!object(outline) || SECTION_KEYS.some(section => {
    // An old plan can store an empty list as null: every reader of the plan takes it for no rows.
    const lane = outline[section];
    return lane != null && (!Array.isArray(lane) || lane.some(point =>
      !validOutlineRow(point) || (point.subPoints != null
        && (!Array.isArray(point.subPoints) || !point.subPoints.every(validOutlineRow)))));
  })) return null;
  return outline as unknown as SermonOutline;
}
const validOutlineRow = (value: unknown): value is DocumentData =>
  object(value) && typeof value.id === 'string' && (value.note == null || typeof value.note === 'string');
const identityOf = ({ id, createdAt }: Identity): Identity => ({ id, createdAt });
const matches = (row: Identity, shown: Identity) => row.id === shown.id && row.createdAt === shown.createdAt;

function validIdentity(value: unknown): value is Identity {
  return object(value) && isValidIdentifier(value.id) && typeof value.createdAt === 'string'
    && value.createdAt.length > 0 && value.createdAt.length <= 128;
}

function validMovingNote(value: unknown): value is ScratchPlacementAction['notes'][number] {
  return validIdentity(value) && (!('predecessorOperationId' in value) || isValidIdentifier(value.predecessorOperationId))
    && (!('original' in value) || validPlacementTime(value.original));
}

function validPlacementTime(value: unknown): boolean {
  return object(value) && typeof value.observedRevision === 'number' && Number.isSafeInteger(value.observedRevision)
    && value.observedRevision >= 0 && (value.time === null || Boolean(boundedActionTime(value.time)));
}

function validPlace(place: unknown): boolean {
  return object(place) && (place.section === null || SECTION_KEYS.some(section => section === place.section))
    && (place.pointId === null ? place.subPointId === null : isValidIdentifier(place.pointId) && place.section !== null
      && (place.subPointId === null || isValidIdentifier(place.subPointId)));
}

function validReminderSources(value: unknown, targets: ReadonlySet<string>): boolean {
  if (!Array.isArray(value) || !value.length || value.length > targets.size) return false;
  const ids = new Set<string>(), sources = new Set<string>();
  return value.every(entry => {
    if (!object(entry) || !isValidIdentifier(entry.id) || !targets.has(entry.id) || ids.has(entry.id)
      || !isValidIdentifier(entry.source) || !outlineNoteTargetOf(entry.source) || sources.has(entry.source)) return false;
    ids.add(entry.id);
    sources.add(entry.source);
    return true;
  });
}

export function validScratchPlacement(value: unknown): value is ScratchPlacementAction {
  if (!object(value) || !Array.isArray(value.notes) || value.notes.length === 0
    || !value.notes.every(validMovingNote) || !validPlace(value.place)
    || (value.anchor !== null && !validIdentity(value.anchor))
    || (value.undoOf !== undefined && !isValidIdentifier(value.undoOf))
    || (value.leftAnchor !== undefined && (!value.anchor || !validIdentity(value.leftAnchor))) || !validPlacementTime(value)) return false;
  const ids = new Set(value.notes.map(note => note.id));
  return ids.size === value.notes.length && (!value.anchor || !ids.has(value.anchor.id))
    && (!value.leftAnchor || (!ids.has(value.leftAnchor.id) && value.leftAnchor.id !== value.anchor?.id))
    && (value.reminders === undefined || validReminderSources(value.reminders, new Set(
      [...value.notes, ...(value.anchor ? [value.anchor] : [])].filter(note => note.createdAt === OLD_REMINDER_CREATED_AT).map(note => note.id),
    )));
}

function validComparison(value: unknown): value is ScratchPlacementComparison {
  if (!object(value) || !validScratchPlacement(value.move) || !Array.isArray(value.competing) || !value.competing.length
    || !Array.isArray(value.independent)) return false;
  const ids = new Set(value.move.notes.map(note => note.id));
  return [...value.competing, ...value.independent].every(id => typeof id === 'string' && ids.delete(id));
}

/** Keep the existing card and its move history when an older device names it by the previous outline role. */
export function resolveScratchReminderIds(value: DocumentData, move: ScratchPlacementAction): ScratchPlacementAction {
  const identities = move.notes.concat(move.anchor ? [move.anchor] : [], move.leftAnchor ? [move.leftAnchor] : []);
  const converted = identities.filter(note => note.createdAt === OLD_REMINDER_CREATED_AT);
  if (!converted.length) return move;
  const notes = sketchRows(value), outline = scratchOutline(value);
  if (!notes || outline === null) return move;
  const existing = new Map(notes.map(note => [note.id, note]));
  const addressed = new Set(identities.map(note => note.id));
  const sources = new Map(move.reminders?.map(({ source, id }) => [id, source]));
  const aliases = new Map<string, string>();
  for (const shown of converted) {
    const current = resolveStoredScratchCard(outline, existing, shown, sources.get(shown.id));
    if (!current || addressed.has(current.id)) continue;
    aliases.set(shown.id, current.id);
    addressed.add(current.id);
  }
  if (!aliases.size) return move;
  const resolve = <T extends { id: string }>(entry: T): T => {
    const id = aliases.get(entry.id);
    return id ? { ...entry, id } : entry;
  };
  return { ...move, notes: move.notes.map(resolve), anchor: move.anchor && resolve(move.anchor),
    ...(move.leftAnchor && { leftAnchor: resolve(move.leftAnchor) }), ...(move.reminders && { reminders: move.reminders.map(resolve) }) };
}

/** Resolve the same card if it is still inline. The submitted action never provides the words to recreate it. */
export function scratchPlacementOpening(value: DocumentData, move: ScratchPlacementAction): DocumentData {
  if (!move.reminders?.length) return value;
  const requested = new Set(move.notes.map(note => note.id));
  if (move.anchor) requested.add(move.anchor.id);
  const outline = scratchOutline(value), notes = sketchRows(value);
  if (!outline || !notes) return value;
  const place = resolveScratchDestination(outline, move.place);
  const candidates = new Map(move.reminders.filter(({ id }) => requested.has(id) && !notes.some(note => note.id === id))
    .map(({ source, id }) => [source, id]));
  const converted = materializeOutlineNotes(outline, notes, [...candidates.keys()], (source, id, origin) => {
    return candidates.get(source) === id && (id !== move.anchor?.id || Boolean(place && sameScratchPlace(origin, place)));
  });
  if (!converted.ids.size) return value;
  return withSketchRows({ ...value, outline: converted.outline as unknown as Json }, converted.notes);
}

/** Preview a unique reminder in its new role when the queued move cannot prove it refers to those words. */
export function scratchRelocatedReminder(value: DocumentData, shown: Identity): ScratchReminderPreview | undefined {
  const { id, createdAt } = shown;
  if (createdAt !== OLD_REMINDER_CREATED_AT) return;
  const address = materializedNoteAddress(id), outline = scratchOutline(value);
  if (!outline || !address || placeOfNode(outline, address.target)) return;
  const { target } = address;
  const current = alternateOutlineNoteTarget(target);
  const place = placeOfNode(outline, current);
  const live = place && readOutlineNoteText(outline, current);
  if (!place || !live) return;
  if (live.text?.trim()) return { note: scratchNoteAt(place, { id, text: live.text, createdAt }) };
  const converted = sketchRows(value)?.filter(note => {
    if (note.createdAt !== createdAt) return false;
    const other = materializedNoteAddress(note.id)?.target;
    return other?.kind === current.kind && other.id === current.id;
  });
  if (converted?.length === 1 && converted[0].id !== address.alternateId) {
    return { note: { ...converted[0], id }, replaces: converted[0].id };
  }
}

/** Replay a drop against the current cards. Their words and the order of untouched cards are independent. */
export function projectScratchPlacement(value: DocumentData | null, requested: ScratchPlacementAction): DocumentData | null {
  if (!value) return null;
  const move = resolveScratchReminderIds(value, requested);
  const opening = scratchPlacementOpening(value, move);
  const outline = scratchOutline(opening), notes = sketchRows(opening);
  if (outline === null || !notes) return null;
  const drop = resolveScratchDrop(notes, outline, move);
  return drop ? withSketchRows(opening, placeScratchNotes(notes, move.notes.map(note => note.id), drop.place, drop.anchor?.id)) : null;
}

/** Identify the actual gap, including the fallback to a surviving neighbour, for both placement and history. */
export function resolveScratchDrop(notes: readonly ScratchNote[], outline: SermonOutline | undefined, move: ScratchPlacementAction) {
  const place = resolveScratchDestination(outline, move.place);
  const saved = new Map(notes.map(note => [note.id, note]));
  if (!place || move.notes.some(identity => {
    const note = saved.get(identity.id);
    return !note || !matches(note, identity);
  })) return null;
  const anchor = move.anchor;
  const inLane = (note: ScratchNote) => sameScratchPlace(scratchPlaceOf(note, outline), place);
  const sameAnchor = (shown: Identity | null | undefined) => {
    const note = shown && saved.get(shown.id);
    return note && matches(note, shown) && inLane(note) ? note : undefined;
  };
  const right = sameAnchor(anchor), left = right ? undefined : sameAnchor(move.leftAnchor);
  // A named gap can follow a surviving neighbour. Only an explicit end-of-lane drop can omit both.
  if (anchor && !right && !left) return null;
  const moving = new Set(move.notes.map(note => note.id));
  const before = right ?? (left && notes.slice(notes.indexOf(left) + 1).find(note => !moving.has(note.id) && inLane(note)));
  return { place, anchor: before ? identityOf(before) : null };
}

/** A placement must account for the list change before it gets the move policy. */
export function captureScratchPlacement(before: DocumentData | null, after: DocumentData | null,
  metadata: EngineMetadata | null, input: ScratchPlacementInput): ScratchPlacementAction | undefined {
  if (!before || !after) return;
  const stored = sketchRows(before), outline = scratchOutline(before);
  if (!stored || outline === null) return;
  const sources = [...input.ids, ...(input.beforeId ? [input.beforeId] : [])].filter(outlineNoteTargetOf);
  const captured = input.capturedReminders && new Map(input.capturedReminders.map(({ source, id }) => [source, id]));
  const converted = sources.length ? materializeOutlineNotes(outline, stored, sources,
    captured && ((source, id) => captured.get(source) === id)) : undefined;
  const notes = converted?.notes ?? stored;
  const ids = input.ids.map(id => converted?.ids.get(id) ?? id);
  const selected = ids.flatMap(id => {
    const note = notes.find(row => row.id === id);
    const original = input.original && Object.hasOwn(input.original, id) ? input.original[id] : undefined;
    return note ? [{ ...identityOf(note), ...(original && { original }) }] : [];
  });
  const beforeId = input.beforeId && (converted?.ids.get(input.beforeId) ?? input.beforeId);
  const neighbour = beforeId && notes.find(note => note.id === beforeId);
  const place = resolveScratchDestination(outline, input.place);
  if (!place || (beforeId && (!neighbour || !sameScratchPlace(scratchPlaceOf(neighbour, outline), place)))) return;
  const left = neighbour && notes.slice(0, notes.indexOf(neighbour)).findLast(note => !ids.includes(note.id)
    && sameScratchPlace(scratchPlaceOf(note, outline), place));
  const reminders = converted && Array.from(converted.ids, ([source, id]) => ({ id, source }));
  const action = { notes: selected, place: input.place, anchor: neighbour ? identityOf(neighbour) : null,
    ...(left && { leftAnchor: identityOf(left) }), ...(reminders?.length && { reminders }),
    ...(input.undoOf !== undefined && { undoOf: input.undoOf }), time: input.time, observedRevision: metadata?.revision ?? 0 };
  if (selected.length !== input.ids.length || !validScratchPlacement(action)) return;
  const projected = projectScratchPlacement(before, action);
  if (projected && equalValues(projected.scratch, after.scratch)
    && (!reminders?.length || equalValues(projected.outline, after.outline))) return action;
}

export function readScratchPlacementReview(checkpoint: Pick<SessionCheckpoint, 'conflicts' | 'remoteCandidate' | 'editGeneration'>) {
  const { conflicts, remoteCandidate, editGeneration } = checkpoint;
  const comparison = conflicts[0]?.mine.value;
  if (!remoteCandidate?.value || !validComparison(comparison)
    || !conflicts.every(conflict => conflict.code === SCRATCH_PLACEMENT_CONFLICT)) return;
  const move = resolveScratchReminderIds(remoteCandidate.value, comparison.move);
  const liveIds = new Map(comparison.move.notes.map((note, index) => [note.id, move.notes[index].id]));
  const liveId = (id: string) => liveIds.get(id) ?? id;
  const competing = comparison.competing.map(liveId), independent = comparison.independent.map(liveId);
  const current = sketchRows(scratchPlacementOpening(remoteCandidate.value, move));
  const stored = move.notes.filter(note => independent.includes(note.id) && current?.some(row => matches(row, note)));
  const retained = new Set(stored.map(note => note.id));
  const local = move.notes.filter(note => competing.includes(note.id) || retained.has(note.id));
  return { identity: JSON.stringify([editGeneration, remoteCandidate.metadata?.revision, conflicts]),
    move, competing, stored: remoteCandidate.value, local, independent: stored };
}

export function scratchPlacementReviewVersions(checkpoint: SessionCheckpoint) {
  const review = readScratchPlacementReview(checkpoint);
  if (!review) return;
  const local = projectScratchPlacement(review.stored, { ...review.move, notes: review.local });
  const describe = (value: DocumentData | null, preview: readonly ScratchReminderPreview[] = []) => {
    const notes = value && sketchRows(value), outline = value && scratchOutline(value);
    if (!notes || outline === null) return [];
    const replacements = new Map(preview.flatMap(({ note, replaces }) => replaces ? [[replaces, note] as const] : []));
    const inline = preview.filter(({ replaces }) => !replaces).map(({ note }) => note);
    const shown = [...inline, ...notes.map(note => replacements.get(note.id) ?? note)];
    return shown.flatMap((note, index) => {
      if (!review.competing.includes(note.id)) return [];
      const place = scratchPlaceOf(note, outline);
      const point = place.section && outline?.[place.section]?.find(row => row.id === place.pointId);
      const child = point && point.subPoints?.find(row => row.id === place.subPointId);
      const next = shown.slice(index + 1).find(row => sameScratchPlace(scratchPlaceOf(row, outline), place));
      return [{ text: note.text, place, point: point ? point.text : undefined, child: child ? child.text : undefined, next: next?.text }];
    });
  };
  const stored = scratchPlacementOpening(review.stored, review.move);
  const notes = sketchRows(stored);
  const changed = review.move.notes.flatMap(shown => {
    const reminder = review.competing.includes(shown.id) && !notes?.some(note => note.id === shown.id) && scratchRelocatedReminder(stored, shown);
    return reminder ? [reminder] : [];
  });
  // The question is another one when the point was locked meanwhile: nobody moved the sketch a second time.
  const locked = lockedOutlinePointIds((Array.isArray(review.stored.thoughts) ? review.stored.thoughts : []).filter(object));
  const lockedPoint = [...describe(local), ...describe(stored)].some(({ place }) => place.pointId !== null && locked.has(place.pointId));
  return { identity: review.identity, mine: describe(local), stored: describe(stored, changed), keepMineDisabled: !local, ...(lockedPoint && { lockedPoint }),
    ...(changed.length && { sourceChanged: true }) };
}

/** A version choice must reapply the reviewed move only, even if unrelated cards were moved meanwhile. */
export function resolveScratchPlacementReview(checkpoint: SessionCheckpoint, captured: ScratchPlacementAction | undefined,
  side: 'local' | 'remote', time: ActionTime | null) {
  const review = readScratchPlacementReview(checkpoint);
  if (!review) return;
  const { confirmed, remoteCandidate } = checkpoint;
  const notes = side === 'local' ? review.local : review.independent;
  const value = notes.length ? projectScratchPlacement(review.stored, { ...review.move, notes }) : review.stored;
  const changed = () => Object.assign(new Error('The compared scratch placement changed'), { code: 'decision-changed' });
  if (!value || !confirmed.value || confirmed.metadata?.generation !== remoteCandidate?.metadata?.generation) throw changed();
  const submitted = captured && resolveScratchReminderIds(review.stored, captured);
  if (!submitted || !equalValues(submitted.place, review.move.place) || !equalValues(submitted.anchor, review.move.anchor)
    || !equalValues(submitted.leftAnchor ?? null, review.move.leftAnchor ?? null)
    || !equalValues(submitted.notes.map(identityOf), review.move.notes.map(identityOf))) throw changed();
  const rows = sketchRows(value);
  const outline = scratchOutline(value);
  const place = outline !== null && resolveScratchDestination(outline, review.move.place);
  const ids = notes.map(note => note.id);
  // A surviving left anchor can resolve to a different right neighbour on the reviewed copy.
  const last = rows?.findLastIndex(note => ids.includes(note.id)) ?? -1;
  const next = nextCardInPlacement(rows, last, outline, place);
  const storedIds = new Set(sketchRows(review.stored)?.map(note => note.id));
  const openingId = (id: string) => storedIds.has(id) ? id : review.move.reminders?.find(origin => origin.id === id)?.source ?? id;
  const retry = place && !equalValues(review.stored.scratch, value.scratch) ? {
    ids: ids.map(openingId), place, beforeId: next ? openingId(next.id) : null, time, capturedReminders: review.move.reminders,
    original: Object.fromEntries(review.independent.map(note => [note.id,
      note.original ?? { observedRevision: review.move.observedRevision, time: review.move.time }])),
  } : undefined;
  return { draft: value, retry };
}

function nextCardInPlacement(rows: readonly ScratchNote[] | undefined, last: number,
  outline: SermonOutline | null | undefined, place: ScratchPlace | null | false) {
  if (!rows || last < 0 || !place || outline === null) return;
  return rows.slice(last + 1).find(note => sameScratchPlace(scratchPlaceOf(note, outline), place));
}
