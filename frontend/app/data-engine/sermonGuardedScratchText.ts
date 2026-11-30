import { matchesSermonNoteOpening, readSermonNoteText, withSermonNoteText } from '@/utils/sermonNoteText';

import { protectedSermonRecoveryKind } from './editorIdentity';
import { equalValues } from './fieldValues';
import { mergeDocumentFields } from './protocol';
import { readSermonConflictField } from './sermonFieldChoice';
import { appendedSketches, exactAmendedScratchAppend, sameSketchFrame, sketchRows, withSketchRows } from './sermonScratchFrame';

import type { CommitRequest } from './commits';
import type { SessionCheckpoint } from './session';
import type { ConflictDetail, DocumentData, EditorCommitAction, ResourceSnapshot } from './types';
import type { SermonNoteOpening } from '@/utils/sermonNoteText';

const REVIEW = 'guarded-scratch-text';
export const isGuardedScratchTextConflict = (conflict: ConflictDetail) => conflict.code === REVIEW;

export type ScratchOpening = SermonNoteOpening & { target: Extract<SermonNoteOpening['target'], { kind: 'scratch' }> };
const changedWords = (copy: DocumentData | null, opening: ScratchOpening) => readSermonNoteText(copy, opening.target)?.text;

function isScratchOpening(opening?: SermonNoteOpening): opening is ScratchOpening {
  return opening?.target.kind === 'scratch' && typeof opening.text === 'string';
}

/** Prove the captured text operation against its immediate predecessor and original document. */
export function capturedGuardedScratchOpening(
  confirmed: ResourceSnapshot, before: DocumentData, request: CommitRequest, predecessor: string,
) {
  const observed = request.sermonNoteText, after = request.value;
  if (!after || !isScratchOpening(observed) || request.sequence !== 0 || !matchesSermonNoteOpening(confirmed, observed)
    || !observed.pending.includes(predecessor) || observed.text !== changedWords(before, observed)) return;
  const words = changedWords(after, observed);
  if (typeof words !== 'string' || words === observed.text) return;
  const exact = withSermonNoteText(before, observed.target, words);
  if (exact && sameSketchFrame(exact, after)) return { opening: observed, words };
}

export function scratchTextRecoveryCopies(
  source: SessionCheckpoint, target: ResourceSnapshot, last: DocumentData, openings: Iterable<ScratchOpening>,
) {
  const { confirmed } = source;
  return Array.from(openings).flatMap(observed => {
    const words = changedWords(last, observed);
    if (typeof words !== 'string' || words === changedWords(target.value, observed)) return [];
    const next = withSermonNoteText(confirmed.value, observed.target, words);
    return next ? [{ key: 'scratch-text:' + JSON.stringify(observed.target), recoveryKind: 'sermon-scratch-text' as const, continuation: {
      confirmed, draft: next, editGeneration: source.editGeneration, dirty: true, pending: {}, conflicts: [], remoteCandidate: target,
      guardedScratchText: { ...observed, pending: [] },
    } satisfies SessionCheckpoint }] : [];
  });
}

export function guardedScratchWords(checkpoint: SessionCheckpoint): string | undefined {
  const opening = checkpoint.guardedScratchText;
  if (!isScratchOpening(opening)) return;
  return changedWords(checkpoint.draft, opening) ?? undefined;
}

function currentWords(checkpoint: SessionCheckpoint, target: ResourceSnapshot) {
  const opening = checkpoint.guardedScratchText, mine = guardedScratchWords(checkpoint);
  if (!isScratchOpening(opening) || mine === undefined) return;
  const stored = matchesSermonNoteOpening(target, opening) ? changedWords(target.value, opening) : undefined;
  const revision = opening.observedRevision;
  const versionKnown = typeof revision === 'number' && revision > 0 && revision <= (target.metadata?.revision ?? 0);
  return { opening, mine, stored, needsChoice: mine !== stored && (stored !== opening.text || !versionKnown) };
}

function exactScratchText(before: DocumentData, after: DocumentData) {
  const next = sketchRows(after), originals = sketchRows(before);
  if (!next || !originals) return;
  const byId = new Map(originals.map(note => [note.id, note]));
  const edits = next.filter(note => {
    const prior = byId.get(note.id);
    return prior?.createdAt === note.createdAt && prior.text !== note.text;
  });
  const [edit] = edits;
  if (edits.length !== 1) return;
  const field = { kind: 'scratch' as const, id: edit.id, createdAt: edit.createdAt };
  if (equalValues(withSermonNoteText(before, field, edit.text), after)) return { field, words: edit.text };
}

/** A successor's prepared command uses the location in its predecessor's acknowledgement. */
export function preparedRecoveredScratchText(request: CommitRequest) {
  const { sermonNoteText, command } = request;
  if (!isScratchOpening(sermonNoteText) || command?.kind !== 'update'
    || !(request.scratchTextRecovery || protectedSermonRecoveryKind(request.editorId) === 'sermon-amended-sketch')) return;
  const [change, extra] = command.changes;
  if (extra || !change || !equalValues(change.path, ['scratch']) || !change.before.exists || !change.after.exists) return;
  const exact = exactScratchText({ scratch: change.before.value! }, { scratch: change.after.value! });
  if (exact && equalValues(exact.field, sermonNoteText.target)) {
    return { id: exact.field.id, createdAt: exact.field.createdAt, words: exact.words };
  }
}

export function capturedGuardedScratchTextPath(request: CommitRequest): string[] | undefined {
  const { value, baseline } = request;
  if (request.amendedScratchAppend) {
    const note = exactAmendedScratchAppend(baseline.value, value);
    if (note) return ['scratch', 'id:' + note.id];
  }
  const prepared = preparedRecoveredScratchText(request);
  if (prepared) return ['scratch', 'id:' + prepared.id, 'text'];
  if (!request.scratchTextRecovery || !value || !baseline.value) return;
  const captured = exactScratchText(baseline.value, value);
  if (captured) return ['scratch', 'id:' + captured.field.id, 'text'];
}

function guardedOpening(target: ResourceSnapshot, field: ScratchOpening['target'], stored: string): ScratchOpening {
  return { sermonId: target.resource.id, target: field, text: stored, pending: [],
    generation: target.metadata?.generation ?? null, observedRevision: target.metadata?.revision ?? null };
}

/** An earlier Save may return the appended row with newer words and a separately confirmed place. */
export function guardAppendedScratchWordsAfterReceipt(
  ancestor: DocumentData | null, privateDraft: DocumentData | null, saved: ResourceSnapshot,
  merged: DocumentData | null, conflicts: readonly ConflictDetail[],
) {
  if (!ancestor || !privateDraft || !saved.value || !merged) return;
  const [appended, extra] = appendedSketches(ancestor, privateDraft) ?? [];
  if (!appended || extra) return;
  const row = ['scratch', 'id:' + appended.id];
  if (!conflicts.some(({ path }) => equalValues(path, row))) return;
  const current = sketchRows(saved.value)?.find(note => note.id === appended.id && note.createdAt === appended.createdAt);
  const rows = sketchRows(merged);
  if (!current || !rows || !rows.some(note => note.id === appended.id) || current.text === appended.text) return;
  const target = { kind: 'scratch' as const, id: appended.id, createdAt: appended.createdAt };
  return {
    draft: withSketchRows(merged, rows.map(note => note.id === appended.id ? { ...current, text: appended.text } : note)),
    opening: { ...guardedOpening(saved, target, current.text), observedRevision: null },
    conflicts: conflicts.filter(({ path }) => !equalValues(path, row)),
  };
}

/** A click on a single placed-sketch conflict owns the observed words, never its saved location. */
export function reviewedPlacedSketchOpening(target: ResourceSnapshot, draft: DocumentData): ScratchOpening | undefined {
  const captured = target.value && exactScratchText(target.value, draft);
  const stored = captured && readSermonNoteText(target.value, captured.field)?.text;
  if (captured && typeof stored === 'string') return guardedOpening(target, captured.field, stored);
}

export function blocksIndependentActionDuringScratchRecovery(checkpoint: SessionCheckpoint, action?: EditorCommitAction): boolean {
  const opening = checkpoint.guardedScratchText;
  return Boolean(opening && action && (action.kind !== 'sermon-note-text' || !equalValues(action.opening.target, opening.target)));
}

export function waitsForGuardedScratchTextObservation(checkpoint: SessionCheckpoint): boolean {
  const candidate = checkpoint.remoteCandidate;
  const review = candidate && currentWords(checkpoint, candidate);
  return Boolean(review && review.mine === review.stored);
}

export function guardedScratchTextSubmission(checkpoint: SessionCheckpoint): DocumentData | undefined {
  const { guardedScratchText: opening, confirmed } = checkpoint, words = guardedScratchWords(checkpoint);
  if (!isScratchOpening(opening) || words === undefined || !matchesSermonNoteOpening(confirmed, opening) || waitsForGuardedScratchTextObservation(checkpoint)) return;
  return withSermonNoteText(confirmed.value, opening.target, words);
}

export function pendingGuardedScratchTextReview(checkpoint: SessionCheckpoint) {
  const [request] = Object.entries(checkpoint.pending).sort(([, left], [, right]) => left.generation - right.generation);
  const { confirmed, remoteCandidate: target, conflicts } = checkpoint;
  if (!request?.[1].value || !confirmed.value || !target || confirmed.resource.collection !== 'sermons') return;
  // A newer observation can supersede the conflict response's details. Its
  // terminal request still owns the question, using the current saved copy.
  const append = request[1].amendedScratchAppend === 'conflict' && exactAmendedScratchAppend(confirmed.value, request[1].value);
  const reviewed = request[1].scratchTextConflict;
  const recorded = reviewed ?? (append ? { id: append.id, createdAt: append.createdAt, words: append.text } : undefined);
  const captured = recorded ? { field: { kind: 'scratch' as const, id: recorded.id, createdAt: recorded.createdAt }, words: recorded.words }
    : exactScratchText(confirmed.value, request[1].value);
  if (!captured) return;
  const { field, words } = captured;
  const row = 'id:' + field.id;
  if (!recorded && !conflicts.some(({ path }) => path[0] === 'scratch' && path[1] === row && (path.length === 2 || path[2] === 'text'))) return;
  const sameGeneration = target.metadata?.generation === confirmed.metadata?.generation && !target.metadata?.deleted;
  const stored = sameGeneration ? readSermonNoteText(target.value, field)?.text : undefined;
  const proposed = typeof stored === 'string' ? withSermonNoteText(target.value, field, words) : undefined;
  if (stored === words && !recorded) return;
  const opening = proposed && typeof stored === 'string' ? guardedOpening(target, field, stored) : undefined;
  const displayed = stored ?? (recorded && sameGeneration && target.value
    ? sketchRows(target.value)?.find(note => note.id === field.id)?.text : undefined);
  return { requestId: request[0], mine: words, stored: displayed, keepMineDisabled: !proposed || stored === words, proposed, opening,
    identity: JSON.stringify([request[0], target.metadata, field, words, displayed ?? null, checkpoint.editGeneration]) };
}

export function guardedScratchTextReview(checkpoint: SessionCheckpoint) {
  if (Object.keys(checkpoint.pending).length) return pendingGuardedScratchTextReview(checkpoint);
  const target = checkpoint.remoteCandidate;
  if (!target || !checkpoint.conflicts.some(isGuardedScratchTextConflict)) return;
  const review = currentWords(checkpoint, target);
  if (!review?.needsChoice) return;
  return { identity: JSON.stringify([target.metadata, review.opening.target, review.mine, review.stored ?? null, checkpoint.editGeneration]),
    mine: review.mine, stored: review.stored, keepMineDisabled: typeof review.stored !== 'string' };
}

/** Refresh the text without changing the historical opening. Explicit choice may establish a new opening. */
export function projectGuardedScratchText(checkpoint: SessionCheckpoint, target: ResourceSnapshot, side?: 'local' | 'remote') {
  const data = currentWords(checkpoint, target);
  if (!data || !checkpoint.draft || !equalValues(target.resource, checkpoint.confirmed.resource)) return;
  const { opening, mine, stored, needsChoice } = data;
  const others = checkpoint.conflicts.filter(conflict => !isGuardedScratchTextConflict(conflict));
  if (!side && needsChoice) {
    const conflict: ConflictDetail = { path: ['scratch', 'id:' + opening.target.id, 'text'],
      base: { exists: true, value: opening.text }, mine: { exists: true, value: mine },
      theirs: typeof stored === 'string' ? { exists: true, value: stored } : { exists: false }, code: REVIEW };
    return { ...checkpoint, remoteCandidate: target, conflicts: [...others, conflict], dirty: true };
  }
  if (side === 'local' && typeof stored !== 'string') return;
  const wanted = side === 'remote' ? target.value : withSermonNoteText(target.value, opening.target, mine);
  if (wanted === undefined) return;
  const confirmed = checkpoint.confirmed.value;
  let baseline = withSermonNoteText(confirmed, opening.target, mine);
  let privateDraft = checkpoint.draft;
  if (!baseline && side === 'remote' && confirmed && target.value && matchesSermonNoteOpening(target, opening)) {
    // An earlier receipt can already have removed or replaced this exact row in the saved opening.
    // Subtract its ID from both merge inputs so this choice never deletes the replacement.
    const storedRows = sketchRows(confirmed), privateRows = sketchRows(privateDraft);
    const isAnotherSketch = ({ id }: { id: string }) => id !== opening.target.id;
    if (storedRows && privateRows) {
      baseline = withSketchRows(confirmed, storedRows.filter(isAnotherSketch));
      privateDraft = withSketchRows(privateDraft, privateRows.filter(isAnotherSketch));
    }
  }
  if (!baseline) return;
  const merged = mergeDocumentFields(baseline, privateDraft, wanted);
  const draft = merged.value.exists ? merged.value.value as DocumentData : null;
  const guard = side === 'remote' || mine === stored ? undefined : side === 'local'
    ? { ...opening, text: stored!, generation: target.metadata?.generation ?? null, observedRevision: target.metadata?.revision ?? null }
    : opening;
  // Rebasing an acknowledgement can already have found sibling conflicts against this exact copy.
  // Resolving one sketch must not interpret that saved version as the opening of those edits.
  const retained = equalValues(target, checkpoint.confirmed) ? others.flatMap(issue => {
    const { path } = issue;
    if ((path[0] === 'scratch' && path[1] === 'id:' + opening.target.id)
      || merged.conflicts.some(conflict => equalValues(conflict.path, path))) return [];
    if (!draft || !target.value || (path[0] !== 'scratch' && path.some(segment => segment.startsWith('id:')))) return [issue];
    const mine = readSermonConflictField(draft, path), theirs = readSermonConflictField(target.value, path);
    return equalValues(mine, theirs) ? [] : [{ ...issue, mine, theirs }];
  }) : [];
  const conflicts = [...merged.conflicts, ...retained];
  return { ...checkpoint, confirmed: target, draft, dirty: !equalValues(draft, target.value), guardedScratchText: guard,
    conflicts, remoteCandidate: conflicts.length ? target : null };
}
