import { placeOfNode, scratchAfterOutlineChange, scratchNoteAt } from '@/utils/scratchPlacement';

import { isDocumentEditorSlot, protectedSermonRecoveryKind } from './editorIdentity';
import { equalValues, object } from './fieldValues';
import { guardedScratchWords } from './sermonGuardedScratchText';
import { appendedSketches, restoreSketchFrame, sameScratchNoteWords, sketchRows, withSketchRows } from './sermonScratchFrame';
import { sermonScratchRemovalDraft } from './sermonScratchRemovalRecovery';

import type { EditorRecord } from './controller';
import type { SessionCheckpoint } from './session';
import type { ConflictDetail, DocumentData, Json, ResourceSnapshot } from './types';
import type { ScratchNote, SermonOutline } from '@/models/models';

const SKETCH_TEXT_COLLISION = 'recovered-sketch-text';
const SKETCH_ID_COLLISION = 'recovered-sketch-id';
const outline = (value: DocumentData) => value.outline as unknown as SermonOutline | undefined;

export function capturedPlacedSketch(before: DocumentData, after: DocumentData): ScratchNote | undefined {
  const [note, extra] = appendedSketches(before, after) ?? [];
  if (!note?.outlinePointId || extra || note.text !== note.text.trim() || !note.text) return;
  const target = note.subPointId ? { kind: 'subpoint' as const, id: note.subPointId }
    : { kind: 'point' as const, id: note.outlinePointId };
  const place = placeOfNode(outline(before), target);
  if (place && equalValues(note, scratchNoteAt(place, { id: note.id, text: note.text, createdAt: note.createdAt }))) return note;
}

function pureSketchAppend(checkpoint: SessionCheckpoint) {
  const { confirmed, draft } = checkpoint;
  if (confirmed.resource.collection !== 'sermons' || !confirmed.value || !draft) return;
  const notes = appendedSketches(confirmed.value, draft);
  if (notes && equalValues(restoreSketchFrame(draft, confirmed.value), confirmed.value)) return notes;
}

/** Exact words and birth can agree even if the saved sketch has since been moved. */
export function matchesStoredSketchAppend(checkpoint: SessionCheckpoint, snapshot = checkpoint.remoteCandidate): boolean {
  const { confirmed } = checkpoint;
  if (!snapshot?.value || !snapshot.metadata || snapshot.metadata.deleted
    || snapshot.metadata.generation !== confirmed.metadata?.generation || !equalValues(snapshot.resource, confirmed.resource)) return false;
  const appended = pureSketchAppend(checkpoint);
  const stored = appended && sketchRows(snapshot.value);
  if (!appended?.length || !stored) return false;
  const byId = new Map(stored.map(note => [note.id, note]));
  return appended.every(note => sameScratchNoteWords(byId.get(note.id), note));
}

function sketchPlacements(opening: DocumentData, notes: readonly ScratchNote[], saved: DocumentData) {
  const ids = new Set(notes.map(note => note.id));
  const placed = scratchAfterOutlineChange(notes, outline(opening), outline(saved)).filter(note => ids.has(note.id));
  return placed.length === notes.length ? placed : undefined;
}

export function isPlacedSketchConflict(conflict: ConflictDetail): boolean {
  return conflict.code === SKETCH_ID_COLLISION || conflict.code === SKETCH_TEXT_COLLISION;
}

export function observePlacedSketchConflicts(checkpoint: SessionCheckpoint, snapshot: ResourceSnapshot): ConflictDetail[] {
  const { confirmed } = checkpoint;
  if (!confirmed.value || !snapshot.value || !snapshot.metadata || snapshot.metadata.generation !== confirmed.metadata?.generation) return [];
  const appended = pureSketchAppend(checkpoint);
  const notes = appended && sketchPlacements(confirmed.value, appended, snapshot.value);
  const current = notes && sketchRows(snapshot.value);
  if (!notes || !current) return [];
  const byId = new Map(current.map(note => [note.id, note]));
  return notes.flatMap(note => {
    const stored = byId.get(note.id);
    if (!stored || sameScratchNoteWords(stored, note)) return [];
    return [{ path: ['scratch', 'id:' + note.id], base: { exists: false },
      mine: { exists: true, value: note as unknown as Json }, theirs: { exists: true, value: stored as unknown as Json },
      code: stored.createdAt === note.createdAt ? SKETCH_TEXT_COLLISION : SKETCH_ID_COLLISION }];
  });
}

export function hasPlacedSketchIdCollision(conflicts: readonly ConflictDetail[]): boolean {
  return conflicts.some(conflict => conflict.code === SKETCH_ID_COLLISION);
}

export function readPlacedSketchComparison(checkpoint: SessionCheckpoint) {
  const { conflicts, remoteCandidate, editGeneration } = checkpoint;
  if (!remoteCandidate || !conflicts.length || !conflicts.every(isPlacedSketchConflict)) return;
  const words = (side: 'mine' | 'theirs') => conflicts.map(conflict => {
    const note = conflict[side].value;
    return object(note) && typeof note.text === 'string' ? note.text : '';
  }).join('\n');
  return { identity: JSON.stringify([remoteCandidate.metadata, conflicts, editGeneration]), mine: words('mine'), stored: words('theirs'),
    keepMineDisabled: hasPlacedSketchIdCollision(conflicts) };
}

export function resolvePlacedSketchComparison(checkpoint: SessionCheckpoint, side: 'local' | 'remote'): DocumentData | undefined {
  const { confirmed, remoteCandidate, conflicts } = checkpoint;
  if (!readPlacedSketchComparison(checkpoint) || !confirmed.value || !remoteCandidate?.value) return;
  const notes = pureSketchAppend(checkpoint);
  if (!notes || !equalValues(observePlacedSketchConflicts(checkpoint, remoteCandidate), conflicts)) {
    throw Object.assign(new Error('The compared scratch notes changed'), { code: 'decision-changed' });
  }
  if (side === 'local' && hasPlacedSketchIdCollision(conflicts)) {
    throw Object.assign(new Error('The saved scratch note is a different note'), { code: 'decision-changed' });
  }
  const compared = new Set(conflicts.map(conflict => conflict.path[1]));
  const projected = projectSketches(confirmed.value, notes.filter(note => !compared.has('id:' + note.id)), remoteCandidate.value, false);
  const stored = projected && sketchRows(projected);
  if (!stored) throw Object.assign(new Error('The compared scratch notes changed'), { code: 'decision-changed' });
  if (side === 'remote') return projected;
  const words = new Map(notes.filter(note => compared.has('id:' + note.id)).map(note => [note.id, note.text]));
  return { ...projected, scratch: stored.map(note => words.has(note.id) ? { ...note, text: words.get(note.id)! } : note) as unknown as Json };
}

function projectSketches(opening: DocumentData, notes: readonly ScratchNote[], saved: DocumentData,
  retainNewerStoredText: boolean): DocumentData | undefined {
  const current = sketchRows(saved);
  if (!current) return;
  const byId = new Map(current.map(note => [note.id, note]));
  const placed = sketchPlacements(opening, notes, saved);
  if (!placed) return;
  // The original append is satisfied by a later version of that same note. A reopened draft may contain later typing.
  for (const note of placed) {
    const current = byId.get(note.id);
    if (!current || sameScratchNoteWords(current, note)) continue;
    if (!retainNewerStoredText || current.createdAt !== note.createdAt) return;
  }
  const additions = placed.filter(note => !byId.has(note.id));
  return additions.length ? { ...saved, scratch: [...current, ...additions] as unknown as Json } : saved;
}

export function placedSketchRecovery(
  source: SessionCheckpoint, target: ResourceSnapshot, notes: readonly ScratchNote[], authored: 'addition' | 'amended',
) {
  const { confirmed } = source;
  if (!confirmed.value || !target.value) return;
  const originals = sketchRows(confirmed.value);
  if (!originals) return;

  const append: SessionCheckpoint = {
    confirmed, draft: withSketchRows(confirmed.value, [...originals, ...notes]),
    editGeneration: source.editGeneration, dirty: true, pending: {}, conflicts: [], remoteCandidate: null,
  };
  const rebased = projectSketches(confirmed.value, notes, target.value, authored === 'addition');
  const conflicts = rebased ? [] : observePlacedSketchConflicts(append, target);
  if (!rebased && !conflicts.length) return;
  const continuation = rebased === target.value ? undefined : rebased
    ? { ...append, confirmed: target, draft: rebased }
    : { ...append, conflicts, remoteCandidate: target };
  return { continuation };
}

/** Reproject only an append onto a fresh opening just before restoring its saved copy. */
export function rebaseRecoveredPlacedSketches(checkpoint: SessionCheckpoint, saved: ResourceSnapshot,
  original: boolean): SessionCheckpoint | undefined {
  const { confirmed, draft } = checkpoint;
  if (!confirmed.value || !draft || !saved.value || !saved.metadata || saved.metadata.deleted
    || confirmed.metadata?.generation !== saved.metadata.generation) return;
  const notes = pureSketchAppend(checkpoint);
  const rebased = notes && projectSketches(confirmed.value, notes, saved.value, original);
  if (!rebased) return;
  return { ...checkpoint, confirmed: saved, draft: rebased, dirty: rebased !== saved.value, conflicts: [], remoteCandidate: null };
}

export function sermonSketchRecovery({ editorId, checkpoint }: EditorRecord) {
  const kind = protectedSermonRecoveryKind(editorId);
  if (kind === 'sermon-scratch-text') {
    const text = guardedScratchWords(checkpoint);
    return text === undefined ? undefined : { titleKey: 'scratch.card.recoveryEdit' as const, text: text.slice(0, 500) };
  }
  if (kind === 'sermon-scratch-removal') {
    const text = sermonScratchRemovalDraft(checkpoint);
    return text === undefined ? undefined : { titleKey: 'scratch.card.delete' as const, text: text.slice(0, 500) };
  }
  // A reopened editor answers the queued move. Words typed before autosave can remain on
  // the previous screen's ordinary checkpoint, now rebased onto the stored point.
  const boardCopy = !kind && checkpoint.dirty && !checkpoint.remoteCandidate && !checkpoint.conflicts.length
    && !Object.keys(checkpoint.pending).length && isDocumentEditorSlot(editorId, checkpoint.confirmed.resource, 'default');
  if (boardCopy || kind === 'sermon-placed-sketch' || kind === 'sermon-amended-sketch') {
    const notes = pureSketchAppend(checkpoint);
    if (notes && (!boardCopy || notes.every(note => note.outlinePointId))) return { titleKey: 'scratch.card.recoveryAdd' as const, text: notes.map(note => note.text).join('\n').slice(0, 500) };
  }
}
