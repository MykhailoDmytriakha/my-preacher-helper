import { equalValues, object, writeField } from './fieldValues';
import { manualConflictPath, projectManualSelection } from './manualScope';

import type { ActionTime } from './actionClock';
import type { mergeDocumentFields } from './protocol';
import type { SessionCheckpoint } from './session';
import type { DocumentData, FieldValue } from './types';

/** The words of a field the person typed with the time of that edit: the evidence the server needs to put them in their place. */
export type OrderedEdits = Pick<SessionCheckpoint, 'studyNoteTitleDraft' | 'studyNoteContentDraft' | 'thoughtTextDrafts'>;

/** The id of a Scripture place of a note, when the path names one row of the list. */
const referenceRowId = (path: readonly string[]): string | undefined => path.length === 2 && path[0] === 'scriptureRefs' && path[1].startsWith('id:') ? path[1].slice(3) : undefined;
const thoughtTextId = (path: readonly string[]): string | undefined => path.length === 3 && path[0] === 'thoughts' && path[1].startsWith('id:') && path[2] === 'text' ? path[1].slice(3) : undefined;

/**
 * «Take saved» speaks for the compared fields alone. Another field may have been changed on both devices and not be asked about, because
 * the server knows the order of those two edits. After the compared fields are set aside, what still differs in a merge is such a field:
 * the person's words there go on as they were, with the evidence of their own edit, and the server puts them in their place — current
 * or history, or asks about that field when the order is really unknown. Without that evidence (no recorded edit at all) they would look
 * like a fresh edit over the later words, so the answer is refused. The same rule for a note's title and places, a comment's kind and place
 * and the words of a thought: one place for it, not one copy in each answer.
 * `mineDraft` holds the rows whose words go on, `references` the times of the places: a place has no other record of its edit.
 * Returns the document to keep, or `undefined` when a leftover has no recorded edit (the caller refuses).
 */
export function keepOrderedLeftovers(merged: ReturnType<typeof mergeDocumentFields>, ordered?: OrderedEdits, mineDraft?: DocumentData | null,
  references?: Readonly<Record<string, ActionTime>>): DocumentData | undefined {
  if (!merged.value.exists) return undefined;
  const timed = merged.conflicts.every(({ path, mine }) => {
    const reference = referenceRowId(path), thought = thoughtTextId(path);
    if (reference) return Boolean(references?.[reference]);
    const edit = thought ? ordered?.thoughtTextDrafts?.[thought]
      : path.length === 1 && (path[0] === 'title' ? ordered?.studyNoteTitleDraft : path[0] === 'content' ? ordered?.studyNoteContentDraft : undefined);
    // With or without a time: what makes the words a recorded edit is its action, with the version it was made on and its predecessor. A leftover of
    // unknown order then reaches the server as such and is asked about there; without an action it would look like a fresh edit and overwrite in silence.
    return Boolean(edit && equalValues(typeof edit.action.after === 'string' ? { exists: true, value: edit.action.after } : edit.action.after, mine));
  });
  if (!timed) return undefined;
  return merged.conflicts.reduce((value, { path, mine }) => {
    const reference = referenceRowId(path);
    if (reference) return writeReferenceRow(value, reference, mine);
    // A row's words are put back from the draft that holds them: a path inside a list names the row, not a position.
    return thoughtTextId(path) && mineDraft ? projectManualSelection(value, mineDraft, [manualConflictPath(path)]) : writeField(value, path, mine);
  }, merged.value.value as DocumentData);
}

/** The person's version of one place goes into the list at the place it has there, or at its end when the list does not have it. */
function writeReferenceRow(document: DocumentData, id: string, mine: FieldValue): DocumentData {
  const rows = Array.isArray(document.scriptureRefs) ? document.scriptureRefs : [];
  const at = rows.findIndex(row => object(row) && row.id === id);
  if (!mine.exists) return at < 0 ? document : { ...document, scriptureRefs: rows.filter((_row, index) => index !== at) };
  const next = mine.value ?? null;
  return { ...document, scriptureRefs: at < 0 ? [...rows, next] : rows.map((row, index) => index === at ? next : row) };
}
