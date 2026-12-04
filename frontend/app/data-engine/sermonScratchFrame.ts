import { equalValues, object, readField, restoreStoredField } from './fieldValues';

import type { SessionCheckpoint } from './session';
import type { DocumentData, Json } from './types';
import type { ScratchNote } from '@/models/models';

export const scratchPath = ['scratch'] as const;

export function sketchRows(value: DocumentData): readonly ScratchNote[] | undefined {
  const field = readField(value, scratchPath);
  if (!field.exists) return [];
  const rows = field.value;
  if (!Array.isArray(rows) || !rows.every(row => object(row) && typeof row.id === 'string' && row.id
    && typeof row.text === 'string' && typeof row.createdAt === 'string' && row.createdAt)
    || new Set(rows.map(row => (row as DocumentData).id)).size !== rows.length) return;
  return rows as unknown as ScratchNote[];
}

export function withSketchRows(value: DocumentData, rows: readonly ScratchNote[]): DocumentData {
  return { ...value, scratch: rows as unknown as Json };
}

export const sameSketchFrame = (left: DocumentData, right: DocumentData): boolean =>
  equalValues(readField(left, scratchPath), readField(right, scratchPath));

export const restoreSketchFrame = (value: DocumentData, saved: DocumentData): DocumentData =>
  restoreStoredField(value, saved, scratchPath);

/** Placing and editing words of the same note are separate actions. */
export function sameScratchNoteWords(stored: Json | ScratchNote | undefined, note: Json | ScratchNote | undefined): boolean {
  return object(stored) && object(note) && typeof stored.createdAt === 'string' && stored.createdAt.length > 0
    && stored.createdAt === note.createdAt && typeof stored.text === 'string' && stored.text === note.text;
}

export function appendedSketches(before: DocumentData, after: DocumentData) {
  const opening = sketchRows(before), result = sketchRows(after);
  if (!opening || !result || result.length <= opening.length
    || !equalValues(result.slice(0, opening.length), opening)) return;
  return result.slice(opening.length);
}

export function exactAmendedScratchAppend(before: DocumentData | null, after: DocumentData | null): ScratchNote | undefined {
  if (!before || !after || !equalValues(restoreSketchFrame(after, before), before)) return;
  const [note, extra] = appendedSketches(before, after) ?? [];
  if (!extra) return note;
}

function submittedScratchIds(checkpoint: SessionCheckpoint): Set<string> | undefined {
  const values = [checkpoint.confirmed.value, checkpoint.remoteCandidate?.value, ...Object.values(checkpoint.pending).map(intent => intent.value)];
  const ids = new Set<string>();
  for (const value of values) {
    if (!value) continue;
    const rows = sketchRows(value);
    if (!rows) return;
    rows.forEach(row => ids.add(row.id));
  }
  return ids;
}

function comparesWholeScratch(checkpoint: SessionCheckpoint): boolean {
  return checkpoint.conflicts.some(({ path }) => !path.length || (path.length === 1 && path[0] === 'scratch'));
}

function independentScratchRows(checkpoint: SessionCheckpoint): readonly ScratchNote[] | undefined {
  if (checkpoint.confirmed.resource.collection !== 'sermons' || !checkpoint.draft || comparesWholeScratch(checkpoint)) return;
  const local = sketchRows(checkpoint.draft), submitted = submittedScratchIds(checkpoint);
  if (local && submitted) return local.filter(note => !submitted.has(note.id));
}

/** The whole draft still matches the form's captured work except for separately added notes. */
export function onlyIndependentScratchAdds(checkpoint: SessionCheckpoint, opening: DocumentData | null): boolean {
  if (!opening) return false;
  const notes = independentScratchRows(checkpoint);
  const previous = sketchRows(opening);
  return Boolean(notes?.length && previous && equalValues(withSketchRows(opening, [...notes, ...previous]), checkpoint.draft));
}

/** While another version is being reviewed, admit only the new note or a retry of its own draft. */
export function separateScratchAdd(checkpoint: SessionCheckpoint, next: DocumentData | null, noteId: string, noteCreatedAt: string): ScratchNote | undefined {
  const { confirmed, draft, remoteCandidate, guardedScratchText } = checkpoint;
  if (!draft || !next || !confirmed.value || !confirmed.metadata || confirmed.metadata.deleted || comparesWholeScratch(checkpoint)
    || (remoteCandidate && (!remoteCandidate.value || remoteCandidate.metadata?.deleted
      || remoteCandidate.metadata?.generation !== confirmed.metadata?.generation))
    || (guardedScratchText?.target.kind === 'scratch' && guardedScratchText.target.id === noteId)
    || !equalValues(restoreSketchFrame(next, draft), draft)) return;
  const submitted = submittedScratchIds(checkpoint), current = sketchRows(draft), proposed = sketchRows(next);
  if (!submitted || !current || !proposed || submitted.has(noteId)) return;
  const added = proposed.find(note => note.id === noteId);
  if (!added?.text.trim() || added.createdAt !== noteCreatedAt) return;
  const prior = current.find(note => note.id === noteId);
  const expected = prior ? current.map(note => note === prior ? { ...prior, text: added.text } : note) : [added, ...current];
  if ((!prior || prior.createdAt === noteCreatedAt) && equalValues(proposed, expected)) return added;
}

/** A choice about already submitted words does not discard separately added rows on the same sermon. */
export function keepIndependentScratchAdds(source: SessionCheckpoint, chosen: SessionCheckpoint): DocumentData | undefined {
  const { confirmed, draft } = chosen;
  if (!draft || !confirmed.value || !confirmed.metadata || confirmed.metadata.deleted
    || source.confirmed.metadata?.generation !== confirmed.metadata.generation) return;
  const local = independentScratchRows(source), result = sketchRows(draft), stored = submittedScratchIds(chosen);
  if (!local || !result || !stored) return;
  const present = new Set(result.map(note => note.id));
  const independent = local.filter(note => !stored.has(note.id) && !present.has(note.id));
  if (independent.length) return withSketchRows(draft, [...independent, ...result]);
}

/** Capture the chosen document fields while separately added notes stay in the checkpoint. */
export function choiceWithoutIndependentScratchAdds(source: SessionCheckpoint, chosen: SessionCheckpoint): DocumentData | undefined {
  const { confirmed, draft } = chosen;
  if (!draft || !confirmed.value || !confirmed.metadata || confirmed.metadata.deleted
    || source.confirmed.metadata?.generation !== confirmed.metadata.generation) return;
  const added = independentScratchRows(source), rows = sketchRows(draft);
  if (!added?.length || !rows) return;
  const addedIds = new Set(added.map(note => note.id));
  const remaining = rows.filter(note => !addedIds.has(note.id));
  if (remaining.length === rows.length) return;
  return remaining.length || readField(confirmed.value, scratchPath).exists
    ? withSketchRows(draft, remaining) : restoreSketchFrame(draft, confirmed.value);
}
