import { leadingReferenceValue } from '@/data-engine/react.client';
import { engineNote, storedReferences } from '@/hooks/useStudyNotesEngine';

import type { LegacyStudyCommentEdit } from '@/data-engine/studyNoteLegacyDraft';
import type { DocumentData, FieldValue, Json } from '@/data-engine/types';
import type { StudyNote } from '@/models/models';
import type { AppLocale } from '@/utils/appLocale';
import type { CommentDraft } from '@/utils/commentDrafts';

// Older comment copies may keep both the first editing version and the later version
// accepted as the basis for saving. The engine imports authored fields with that saved basis.
type CommentVersion = Pick<StudyNote, 'content' | 'type' | 'title' | 'paragraph' | 'scriptureRefs' | 'rev'>;

const textOrAbsent = (value: unknown) => value === undefined || value === null || typeof value === 'string';

/** A kept version the window can read: each field a value of its kind or absent; the place a list. */
function readableVersion(kept: unknown): kept is CommentVersion {
  if (!kept || typeof kept !== 'object') return false;
  const version = kept as Record<string, unknown>;
  return textOrAbsent(version.content) && textOrAbsent(version.type) && textOrAbsent(version.title)
    && (version.paragraph === undefined || version.paragraph === null || typeof version.paragraph === 'boolean')
    && Array.isArray(version.scriptureRefs) && version.scriptureRefs.every(item => item !== null && typeof item === 'object')
    && (version.rev === undefined || (version.rev !== null && typeof version.rev === 'object'));
}

/**
 * The window session a restored draft resumes, or null when the copy kept no readable base (written before copies kept
 * one): what its words were built from is then unknown, and the window guards what it sends with an unknown value.
 * Each version is laid over the comment as shown — every field it keeps set, an absent one too — and its stored
 * references are read back as the engine's list reads them (`engineNote`, in the interface's language), so the window
 * resumes with the reading it had: the reader's paragraph rule is asked of the same place, and the check maps the reading
 * back to the stored list it compares.
 */
function resumedCommentSession(kept: unknown, shown: StudyNote, locale: AppLocale): { opened: StudyNote; mine: StudyNote } | null {
  if (!kept || typeof kept !== 'object') return null;
  const { opened, mine = opened } = kept as { opened?: unknown; mine?: unknown };
  if (!readableVersion(opened) || !readableVersion(mine)) return null;
  const resumed = (version: CommentVersion): StudyNote => ({
    ...shown,
    content: version.content, type: version.type, title: version.title, paragraph: version.paragraph, rev: version.rev,
    scriptureRefs: engineNote({ type: version.type ?? undefined, scriptureRefs: version.scriptureRefs } as unknown as DocumentData, shown.id, locale).scriptureRefs,
  });
  return { opened: resumed(opened), mine: resumed(mine) };
}

const retainedField = (value: Json | undefined): FieldValue =>
  value === undefined ? { exists: false } : { exists: true, value };

const retainedPlace = (note: StudyNote): FieldValue =>
  leadingReferenceValue({ scriptureRefs: storedReferences(note.scriptureRefs) as Json });

/** An old copy supplies edited fields and their original openings, independently of the displayed Bible. */
export function legacyCommentEdits(kept: unknown, copy: CommentDraft, shown: StudyNote, locale: AppLocale): LegacyStudyCommentEdit[] {
  const session = resumedCommentSession(kept, shown, locale);
  const authored = session?.mine;
  const opening = session?.opened;
  const edits: LegacyStudyCommentEdit[] = [];
  if (!authored || copy.text.trim() !== (authored.content ?? '').trim()) {
    edits.push({ field: 'content', value: retainedField(copy.text),
      ...(opening && { opening: retainedField(opening.content) }) });
  }
  if (copy.title !== undefined && (!authored || copy.title.trim() !== (authored.title ?? '').trim())) {
    edits.push({ field: 'title', value: retainedField(copy.title),
      ...(opening && { opening: retainedField(opening.title) }) });
  }
  if (copy.paragraph !== undefined && copy.paragraph !== authored?.paragraph) {
    edits.push({ field: 'paragraph', value: retainedField(copy.paragraph),
      ...(opening && { opening: retainedField(opening.paragraph), referenceOpening: retainedPlace(opening) }) });
  }
  if (copy.reference) {
    edits.push({ field: 'place', value: leadingReferenceValue({ scriptureRefs: [{ ...copy.reference }] }),
      ...(opening && { opening: retainedPlace(opening), paragraphOpening: retainedField(opening.paragraph) }) });
  }
  return edits;
}
