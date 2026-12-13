import { equalValues, writeField } from './fieldValues';

import type { mergeDocumentFields } from './protocol';
import type { SessionCheckpoint } from './session';
import type { DocumentData } from './types';

/** The words of a field the person typed with the time of that edit: the evidence the server needs to put them in their place. */
export type OrderedEdits = Pick<SessionCheckpoint, 'studyNoteTitleDraft' | 'studyNoteContentDraft'>;

/**
 * «Take saved» speaks for the compared fields alone. Another field may have been changed on both devices and not be asked about, because
 * the server knows the order of those two edits. After the compared fields are set aside, what still differs in a merge is such a field:
 * the person's words there go on as they were, with the evidence of their own edit, and the server puts them in their place — current
 * or history. Without that evidence they would look like a fresh edit over the later words, so the answer is refused. The same rule for a
 * note's title, a comment's kind and a comment's place: one place for it, not one copy in each answer.
 * Returns the document to keep, or `undefined` when a leftover has no such evidence (the caller refuses).
 */
export function keepOrderedLeftovers(merged: ReturnType<typeof mergeDocumentFields>, ordered?: OrderedEdits): DocumentData | undefined {
  if (!merged.value.exists) return undefined;
  const timed = merged.conflicts.every(({ path, mine }) => {
    const edit = path.length === 1 && (path[0] === 'title' ? ordered?.studyNoteTitleDraft : path[0] === 'content' ? ordered?.studyNoteContentDraft : undefined);
    return Boolean(edit && edit.action.time && equalValues(edit.action.after, mine));
  });
  if (!timed) return undefined;
  return merged.conflicts.reduce((value, { path, mine }) => writeField(value, path, mine), merged.value.value as DocumentData);
}
