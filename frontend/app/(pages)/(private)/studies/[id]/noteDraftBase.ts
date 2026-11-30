import { engineNote, storedReferences } from '@/hooks/useStudyNotesEngine';
import { changedFields } from '@/utils/changedFields';
import { noteRecordingMetadata } from '@/utils/studyNoteRecordings';

import type { NoteDraftPayload } from './noteDraft';
import type { LegacyStudyNoteEdit } from '@/data-engine/studyNoteLegacyDraft';
import type { DocumentData, FieldValue } from '@/data-engine/types';
import type { AppLocale } from '@/utils/appLocale';

// A legacy backup keeps the words together with the document fields they were written over.
// Restore resumes from that base so the engine can compare only the fields this copy changed.

const isText = (value: unknown) => value === null || typeof value === 'string';
const isList = (value: unknown) => value === null
    || (Array.isArray(value) && value.every(item => typeof item === 'string' || (item !== null && typeof item === 'object')));

/** A kept base the check can read: the fields the editor owns, each a value or null (unknown). */
function readableBase(kept: unknown): kept is NoteDraftPayload {
    if (!kept || typeof kept !== 'object') return false;
    const base = kept as Record<string, unknown>;
    return ['title', 'content', 'tags', 'scriptureRefs', 'type'].every(field => field in base)
        && isText(base.title) && isText(base.content) && isText(base.type) && isList(base.tags) && isList(base.scriptureRefs);
}

/**
 * The baseline a restored draft resumes from.
 *
 * - A kept base: as it was written. Its stored references are read back as the screens read a note (`engineNote`),
 *   so the restored words differ from it only where the person edited, and the check maps that reading back to the
 *   stored list it compares.
 * - No readable base (a copy written before drafts kept one): what these words were built from is unknown. Every field
 *   the copy would change in the note as stored (`stored`: the row the page shows, never the base of a copy restored
 *   before this one) gets an unknown base (null); the existing check reads an unknown base as changed elsewhere unless
 *   the stored value already is the copy's, so the restore is refused before any command and the existing version
 *   question is asked. Fields the copy leaves as stored keep that value as their base and are not sent.
 */
export function resumedNoteBaseline(kept: unknown, restored: NoteDraftPayload, stored: NoteDraftPayload | null,
    noteId: string, locale: AppLocale): NoteDraftPayload {
    if (readableBase(kept)) {
        if (!Array.isArray(kept.scriptureRefs)) return kept;
        const reading = engineNote({ type: kept.type ?? undefined, scriptureRefs: kept.scriptureRefs } as unknown as DocumentData, noteId, locale).scriptureRefs;
        return { ...kept, scriptureRefs: reading };
    }
    const unknown = Object.keys(changedFields(stored, restored));
    return { ...stored, ...Object.fromEntries(unknown.map(field => [field, null])) } as unknown as NoteDraftPayload;
}

/** Move only fields authored in this copy, carrying the distinction between absent and unknown. */
export function legacyStudyNoteEdits(basis: NoteDraftPayload, words: NoteDraftPayload, matchingGeneration = true): LegacyStudyNoteEdit[] {
    const fields = ['title', 'content', 'type', 'tags', 'scriptureRefs', 'dictationSourceIds', 'recordingSourceIds'] as const;
    const changed = changedFields(basis, words);
    const valueAt = (payload: NoteDraftPayload, field: typeof fields[number]): FieldValue =>
        payload[field] === undefined ? { exists: false } : {
            exists: true,
            value: (field === 'scriptureRefs' ? storedReferences(payload[field]) : payload[field]) as FieldValue['value'],
        };
    return fields.flatMap(field => Object.hasOwn(changed, field) ? [{
        field, value: valueAt(words, field), ...(matchingGeneration && basis[field] !== null && { opening: valueAt(basis, field) }),
    }] : []);
}

/** Only authored fields from a backup belong in a newly created document. */
export function legacyStudyNoteCreationFields({ title, content, type, tags, scriptureRefs, dictationSourceIds, recordingSourceIds }: NoteDraftPayload): DocumentData {
    return { title, content, type, tags,
        scriptureRefs: storedReferences(scriptureRefs) as DocumentData['scriptureRefs'],
        ...noteRecordingMetadata(dictationSourceIds, recordingSourceIds) };
}
