import { equalValues, firstCommentReference, isValidRecoveryPatch } from '@/data-engine/react.client';
import { readDraftAddress } from '@/utils/draftAddress';
import { compareDraftCopies, draftKey, findDraftCopies, readDraft, type DurableDraftCopy } from '@/utils/durableDraft';

import type { DocumentData } from '@/data-engine/types';
import type { ScriptureReference } from '@/models/models';

export type CommentDraftTarget = { kind: 'new'; reference: ScriptureReference | null } | { kind: 'edit'; id: string };
export type CommentDraft = { text: string; reference: ScriptureReference | null; title?: string; paragraph?: boolean };
export const COMMENT_DRAFT_AGGREGATE = 'comment';

/** Compare the body and every field the older copy explicitly carries. */
export function matchesSavedCommentDraft(copy: CommentDraft, saved: DocumentData): boolean {
  return copy.text === saved.content && (copy.title === undefined || copy.title === (saved.title ?? ''))
    && (copy.paragraph === undefined || copy.paragraph === saved.paragraph)
    && (copy.reference === null || equalValues(copy.reference, firstCommentReference(saved.scriptureRefs)));
}

/** A logical door is stable across reloads; each mounted writer has its own physical address. */
export function commentDraftDocument(target: CommentDraftTarget, choosesPlace: boolean): string {
  if (target.kind === 'edit') return target.id;
  const reference = target.reference;
  if (choosesPlace || !reference?.chapter) return 'new';
  return `new:${reference.bible ?? ''}:${reference.book}:${reference.chapter}:${reference.fromVerse ?? ''}`;
}

function validDraft(value: unknown, documentId: string, referenceDefinesDoor = false): value is CommentDraft {
  if (!value || typeof value !== 'object') return false;
  const draft = value as CommentDraft;
  if (typeof draft.text !== 'string' || (draft.title !== undefined && typeof draft.title !== 'string')) return false;
  if (draft.paragraph !== undefined && typeof draft.paragraph !== 'boolean') return false;
  if (draft.reference === null) return !documentId.startsWith('new:');
  if (!isValidRecoveryPatch('studyNotes', { scriptureRefs: [{ ...draft.reference }] })) return false;
  // Exact decoded addresses already identify scoped sources. Only ambiguous old
  // Bible doors need their retained place to prove which opening they belong to.
  return !referenceDefinesDoor || commentDraftDocument({ kind: 'new', reference: draft.reference }, false) === documentId;
}

/** Read old comment keys narrowly; never reinterpret the shared legacy address grammar. */
export function findCommentDraftCopies(uid: string, documentId: string, aggregate: string): DurableDraftCopy<CommentDraft>[] {
  if (aggregate !== COMMENT_DRAFT_AGGREGATE) return [];
  const copies = findDraftCopies<unknown>(uid, documentId, aggregate)
    .flatMap(copy => validDraft(copy.value, documentId) ? [{ ...copy, value: copy.value }] : []);
  if (documentId.startsWith('new:')) {
    const key = draftKey(uid, documentId, aggregate);
    const legacy = readDraft<unknown>(key);
    // Older Bible doors put colons in a v1 document ID. Its exact physical key,
    // owner and retained reference together establish this one historical source.
    if (readDraftAddress(key)?.owner === uid && legacy && validDraft(legacy.value, documentId, true)) {
      copies.push({ ...legacy, value: legacy.value, key, sourceRecord: legacy });
    }
  }
  return [...new Map(copies.map(copy => [copy.key, copy])).values()]
    .sort(compareDraftCopies);
}
