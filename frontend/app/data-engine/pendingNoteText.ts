import { isSaved } from './checkpointCopy';

import type { EditorRecord } from './controller';
import type { DocumentData } from './types';

type Change = [prefix: number, suffix: number, inserted: string];
const changes = new WeakMap<object, WeakMap<object, Change>>();
const format = 'note-text-v1';

/** A frozen pair is shared by all subsequent keystrokes. Never retain a chain of old drafts. */
function difference(from: DocumentData, to: DocumentData, before: string, after: string): Change {
  const cached = changes.get(to)?.get(from);
  if (cached) return cached;
  let start = 0, end = 0;
  const length = Math.min(before.length, after.length);
  while (start < length && before.charCodeAt(start) === after.charCodeAt(start)) start++;
  while (end < length - start && before.charCodeAt(before.length - 1 - end) === after.charCodeAt(after.length - 1 - end)) end++;
  const change: Change = [start, end, after.slice(start, after.length - end)];
  if (isSaved(from) && isSaved(to)) changes.set(to, new WeakMap([[from, change]]));
  return change;
}

/** One self-contained record. The live draft, operation keys and clocks stay in place.
 * An older reader rejects an array as a document instead of applying a partial edit.
 * Older collectors still recognize every pending key. No second file can go missing. */
export function packPendingNoteText(record: EditorRecord): unknown {
  const { checkpoint } = record;
  // A previous tab may need to reconcile a recovered source in its release
  // transaction. It must be able to validate that copy without this decoder.
  if (checkpoint.confirmed.resource.collection !== 'studyNotes' || record.recoveryOrigins?.length) return record;
  const entries = Object.entries(checkpoint.pending);
  if (entries.length < 32) return record;
  let packed: Record<string, unknown> | undefined;
  for (let i = 1; i < entries.length; i++) {
    const [id, intent] = entries[i], [previous, prior] = entries[i - 1];
    const from = prior.value, to = intent.value;
    if (!from || !to || typeof from.content !== 'string' || typeof to.content !== 'string') continue;
    if (from.content.length < 1024) continue;
    const [prefix, suffix, inserted] = difference(from, to, from.content, to.content);
    if (prefix + suffix < 512) continue;
    const action = intent.studyNoteContentAction;
    const same = !!action && action.before.exists && action.before.value === from.content
      && action.after.exists && action.after.value === to.content;
    // Keep the position of content as well as every other document field.
    const value = [format, previous, prefix, suffix, inserted, { ...to, content: null }, same];
    packed ??= { ...checkpoint.pending };
    packed[id] = { ...intent, value, ...(same && { studyNoteContentAction: { ...action, before: null, after: null } }) };
  }
  return packed ? { ...record, checkpoint: { ...checkpoint, pending: packed } } : record;
}

const fields = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** Restore before validating the normal recovery schema. A broken link must never
 * turn into a different document or an action without its original observation. */
export function unpackPendingNoteText(record: unknown): unknown {
  if (!fields(record) || !fields(record.checkpoint) || !fields(record.checkpoint.pending)) return record;
  const { checkpoint } = record;
  const pending = record.checkpoint.pending;
  if (!fields(checkpoint.confirmed) || !fields(checkpoint.confirmed.resource)
    || checkpoint.confirmed.resource.collection !== 'studyNotes') return record;
  let restored: Record<string, unknown> | undefined, previous: string | undefined;
  for (const [id, intent] of Object.entries(pending)) {
    if (fields(intent) && Array.isArray(intent.value) && intent.value[0] === format) {
      const [, source, prefix, suffix, inserted, document, same] = intent.value;
      const prior = previous && (restored ?? pending)[previous];
      const before = fields(prior) && fields(prior.value) && prior.value.content;
      const action = intent.studyNoteContentAction;
      if (intent.value.length !== 7 || source !== previous || typeof before !== 'string'
        || !Number.isSafeInteger(prefix) || !Number.isSafeInteger(suffix) || prefix < 0 || suffix < 0
        || prefix + suffix > before.length || typeof inserted !== 'string' || !fields(document) || document.content !== null
        || typeof same !== 'boolean' || (same && (!fields(action) || action.before !== null || action.after !== null))) {
        throw new Error('Unreadable pending note change');
      }
      const content = before.slice(0, prefix) + inserted + before.slice(before.length - suffix);
      restored ??= { ...pending };
      restored[id] = { ...intent, value: { ...document, content }, ...(same && fields(action) && {
        studyNoteContentAction: { ...action, before: { exists: true, value: before }, after: { exists: true, value: content } },
      }) };
    }
    previous = id;
  }
  return restored ? { ...record, checkpoint: { ...checkpoint, pending: restored } } : record;
}
