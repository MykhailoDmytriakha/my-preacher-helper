import { isOrdinaryStudyNote, isOrdinaryStudyNoteType, isStudyNoteBodyDocument } from '@/utils/studyNoteType';

import { equalValues, readField, writeField } from './fieldValues';
import { mergeDocumentFields } from './protocol';

import type { SessionCheckpoint } from './session';
import type { ConflictDetail, DocumentData, ResourceSnapshot } from './types';

export const isStudyNoteTypeConflict = (conflict: ConflictDetail) => conflict.path.length === 1 && conflict.path[0] === 'type';

function comparedType(basis: ResourceSnapshot, draft: DocumentData | null, stored: ResourceSnapshot | null,
  conflicts: readonly ConflictDetail[]) {
  if (basis.resource.collection !== 'studyNotes' || !basis.value || !draft || !stored?.value || !basis.metadata
    || basis.metadata.generation !== stored.metadata?.generation || conflicts.length !== 1 || !isStudyNoteTypeConflict(conflicts[0])) return;
  const mine = draft.type ?? 'note', saved = stored.value.type ?? 'note';
  if (!isOrdinaryStudyNoteType(mine) || !isOrdinaryStudyNoteType(saved) || mine === saved) return;
  const shown = conflicts[0];
  if ((shown.mine.exists ? shown.mine.value : 'note') !== mine || (shown.theirs.exists ? shown.theirs.value : 'note') !== saved) return;
  return { mine, stored: saved };
}

function comparedTitle(basis: ResourceSnapshot, draft: DocumentData | null, stored: ResourceSnapshot | null,
  conflicts: readonly ConflictDetail[]) {
  if (basis.resource.collection !== 'studyNotes' || !basis.metadata || !draft || !stored?.value
    || basis.metadata.generation !== stored.metadata?.generation
    || !isOrdinaryStudyNote(basis.value) || !isOrdinaryStudyNote(draft) || !isOrdinaryStudyNote(stored.value)
    || conflicts.length !== 1 || conflicts[0].path.length !== 1 || conflicts[0].path[0] !== 'title') return;
  const mine = draft.title ?? '', saved = stored.value.title ?? '';
  if (typeof mine !== 'string' || typeof saved !== 'string' || mine === saved) return;
  const shown = conflicts[0];
  if ((shown.mine.exists ? shown.mine.value : '') !== mine || (shown.theirs.exists ? shown.theirs.value : '') !== saved) return;
  return { mine, stored: saved };
}

type NoteComparisonField = 'title' | 'type' | 'content';

function comparedStudyNoteFields(basis: ResourceSnapshot, draft: DocumentData | null, stored: ResourceSnapshot | null,
  conflicts: readonly ConflictDetail[]) {
  if (basis.resource.collection !== 'studyNotes' || !basis.metadata || !draft || !stored?.value
    || basis.metadata.generation !== stored.metadata?.generation || !isOrdinaryStudyNote(basis.value)
    || !isOrdinaryStudyNote(draft) || !isOrdinaryStudyNote(stored.value) || !conflicts.length) return;
  const compared: { field: NoteComparisonField; mine: string; stored: string }[] = [];
  for (const conflict of conflicts) {
    const [field] = conflict.path;
    if (conflict.path.length !== 1) return;
    const values = field === 'title' ? comparedTitle(basis, draft, stored, [conflict])
      : field === 'type' ? comparedType(basis, draft, stored, [conflict])
        : field === 'content' && typeof draft.content === 'string' && typeof stored.value.content === 'string'
          && conflict.mine.value === draft.content && conflict.theirs.value === stored.value.content
          && draft.content !== stored.value.content ? { mine: draft.content, stored: stored.value.content } : undefined;
    if (!values || (field !== 'title' && field !== 'type' && field !== 'content')) return;
    compared.push({ field, ...values });
  }
  return compared;
}

/** A reply describes the first Save, while the page already shows what the person wrote after it: saved again, or still being typed.
 * Follow one unbroken chain of Saves of this field. The original receipt stays as it is for the answer. */
function latestNoteWords(checkpoint: SessionCheckpoint, conflict: ConflictDetail) {
  const { confirmed, pending, draft } = checkpoint;
  const [field] = conflict.path;
  if (!draft || !confirmed.metadata || conflict.code || conflict.path.length !== 1
    || (field !== 'title' && field !== 'content')) return conflict;
  const key = field === 'title' ? 'studyNoteTitleAction' : 'studyNoteContentAction';
  const queue = Object.entries(pending).filter(([, item]) => item[key]).sort(([, a], [, b]) => a.generation - b.generation);
  if (!queue.length || !equalValues(queue[0][1][key]?.after, conflict.mine)) return conflict;
  const first = queue[0][1][key];
  // An earlier Save of another field may have been accepted since: the whole chain was still written over one version.
  if (!first || first.observedRevision > confirmed.metadata.revision) return conflict;
  let previous = first.predecessorOperationId;
  let words = conflict.base;
  for (const [id, item] of queue) {
    const action = item[key];
    if (!action || action.predecessorOperationId !== previous || action.observedRevision !== first.observedRevision
      || !equalValues(action.before, words) || !item.value || !equalValues(action.after, readField(item.value, [field]))) return conflict;
    previous = id;
    words = action.after;
  }
  return { ...conflict, mine: readField(draft, [field]) };
}

export function readStudyNoteFieldsComparison(checkpoint: SessionCheckpoint) {
  const { confirmed, draft, remoteCandidate, conflicts } = checkpoint;
  // A checkpoint stored by an older version may have no list of conflicts at all.
  return comparedStudyNoteFields(confirmed, draft, remoteCandidate, conflicts)
    ?? comparedStudyNoteFields(confirmed, draft, remoteCandidate, (conflicts ?? []).map(item => latestNoteWords(checkpoint, item)));
}

export function readStudyNoteReturnComparison(checkpoint: SessionCheckpoint) {
  return comparedStudyNoteFields(checkpoint.confirmed, checkpoint.draft, checkpoint.remoteCandidate, checkpoint.conflicts)?.find(({ field, mine }) => field === 'content'
    && (checkpoint.studyNoteContentDraft?.noteReturn || mine === checkpoint.confirmed.value?.content));
}

/**
 * «Take saved» speaks for the compared fields alone. Another field may have been changed on both devices and not be asked about, because the server knows the order
 * of those two edits. The person's words there go on with the evidence of their own edit (`timed`), and the server puts them in their place: current or history.
 * Without that evidence they would look like a fresh edit over the later words, so the answer is refused as before.
 */
export function keepUncontestedStudyNoteFields(basis: ResourceSnapshot, draft: DocumentData | null, stored: ResourceSnapshot | null,
  conflicts: readonly ConflictDetail[], timed?: Pick<SessionCheckpoint, 'studyNoteTitleDraft' | 'studyNoteContentDraft'>): DocumentData | undefined {
  const compared = comparedStudyNoteFields(basis, draft, stored, conflicts);
  if (!compared || !basis.value || !draft || !stored?.value) return;
  const opening = basis.value;
  const paths: string[][] = compared.map(({ field }) => [field]);
  // The source is still recoverable; only the chosen body can confirm that it used this transcript.
  if (compared.some(({ field }) => field === 'content')) paths.push(['dictationSourceIds']);
  const retained = paths.reduce((value, field) => writeField(value, field, readField(opening, field)), draft);
  const merged = mergeDocumentFields(opening, retained, stored.value);
  const ordered = merged.conflicts.every(({ path, mine }) => {
    const edit = path.length === 1 && (path[0] === 'title' ? timed?.studyNoteTitleDraft : path[0] === 'content' ? timed?.studyNoteContentDraft : undefined);
    return edit && edit.action.time && equalValues(edit.action.after, mine);
  });
  if (!ordered || !merged.value.exists) throw Object.assign(new Error('The shown study note choice changed'), { code: 'decision-changed' });
  return merged.conflicts.reduce((value, { path, mine }) => writeField(value, path, mine), merged.value.value as DocumentData);
}

/** A choice about an already submitted body does not answer for words typed after that submission. */
export function studyNoteBodyAfterStoredChoice(submitted: DocumentData | null, latest: DocumentData | null,
  stored: ResourceSnapshot, conflicts: readonly ConflictDetail[]) {
  if (stored.resource.collection !== 'studyNotes' || !submitted || !latest || !stored.value
    || !isStudyNoteBodyDocument(submitted) || !isStudyNoteBodyDocument(latest) || !isStudyNoteBodyDocument(stored.value)
    || conflicts.length !== 1 || conflicts[0].path.length !== 1
    || conflicts[0].path[0] !== 'content') return;
  const path = ['content'];
  const base = readField(submitted, path), mine = readField(latest, path), theirs = readField(stored.value, path);
  if (base.value === mine.value || mine.value === theirs.value) return;
  return { conflict: { path, base, mine, theirs }, dictationIds: readField(latest, ['dictationSourceIds']) };
}
