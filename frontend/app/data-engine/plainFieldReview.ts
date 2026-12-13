import { equalValues, object, readField } from './fieldValues';
import { mergeDocumentFields } from './protocol';

import type { SessionCheckpoint } from './session';
import type { ConflictDetail, ResourceSnapshot } from './types';

/**
 * A QUESTION ABOUT PLAIN FIELDS FOLLOWS THE NEWEST SAVED VERSION. While the person is asked which of two versions of a top-level
 * field to keep, another device may save again. The question must then compare against that newer version, because «keep mine»
 * writes over whatever the server holds, and words nobody was shown must not be written over.
 *
 * Applies only to conflicts without a code over top-level fields; rows and coded
 * questions have their own readers. For each field: the saved side becomes the newest words; if they equal mine, that field
 * is settled; if they returned to the opening words, the question stays, now showing those words (the later foreign action
 * is not overruled silently). Any other conflict that appears is left to the general path.
 */
export function refreshPlainFieldConflicts(checkpoint: SessionCheckpoint, saved: ResourceSnapshot):
  { conflicts: ConflictDetail[]; agreedDraft?: NonNullable<SessionCheckpoint['draft']> } | undefined {
  const { confirmed, draft, conflicts } = checkpoint;
  // Groups, councils and services refresh their own questions (field by field, with their own readers); they keep doing so.
  if (['groups', 'councils', 'serviceOrders'].includes(confirmed.resource.collection)) return undefined;
  if (!draft || !saved.value || !conflicts.length || confirmed.metadata?.generation !== saved.metadata?.generation) return undefined;
  if (!conflicts.every(({ code, path }) => !code && path.length === 1)) return undefined;
  const merged = mergeDocumentFields(confirmed.value, draft, saved.value);
  const settledPaths = conflicts.filter(({ path }) => equalValues(readField(saved.value!, path), readField(draft, path))).map(({ path }) => path);
  // A Save of these very words is still in the queue. Its own answer closes the question, not a guess made here.
  if (settledPaths.length && Object.keys(checkpoint.pending).length) return undefined;
  const unexpected = merged.conflicts.filter(({ path }) => !conflicts.some(known => equalValues(known.path, path)));
  if (unexpected.length) return undefined;
  const next = conflicts.filter(({ path }) => !settledPaths.some(settled => equalValues(settled, path)))
    .map(conflict => ({ ...conflict, theirs: readField(saved.value!, conflict.path) }));
  const agreed = !next.length && merged.value.exists && object(merged.value.value) ? merged.value.value : undefined;
  return { conflicts: next, ...(agreed && { agreedDraft: agreed }) };
}
