import type { SessionCheckpoint } from './session';

/**
 * COPIES OF AN EDITOR'S STATE SHARE THE CONTENT OF ITS UNSENT SAVES. Every pause in typing without a network leaves one more
 * Save waiting, each holding the whole document as it was and what was done to it. That never changes again, so it is
 * frozen once and handed out as it is; written out anew with every copy, it cost each letter the whole queue — a second of a
 * stuttering page after two hundred pauses (BUG-20261213-long-offline-queue-reread-on-every-write). Whoever tries to change
 * it gets an error instead of a changed history. A field of a Save is replaced, never changed inside.
 */
const copy = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;
const kept = new WeakSet<object>();

function freeze(value: unknown): void {
  if (!value || typeof value !== 'object') return;
  Object.values(value).forEach(freeze);
  Object.freeze(value);
}

/** Whether this is already the frozen content of a Save. */
export const isSaved = (value: unknown): value is object => typeof value === 'object' && value !== null && kept.has(value);

/** What a Save holds in one field: a frozen copy of its own, made once. */
export function keepSaved<T>(value: T): T {
  if (!value || typeof value !== 'object' || isSaved(value)) return value;
  const own = copy(value);
  freeze(own);
  kept.add(own as object);
  return own;
}

type Pending = SessionCheckpoint['pending'];

/** IndexedDB's structured clone writes the same object once. In a validated note an edit
 * often starts with the exact words its predecessor ended with. Share just that field in
 * the device copy, leaving both actions, their clocks and the existing disk shape intact. */
export function shareNoteOpenings(checkpoint: SessionCheckpoint): SessionCheckpoint {
  if (checkpoint.confirmed.resource.collection !== 'studyNotes') return checkpoint;
  const { pending } = checkpoint;
  let shared: Pending | undefined;
  for (const [id, intent] of Object.entries(pending)) {
    const action = intent.studyNoteContentAction;
    const prior = action?.predecessorOperationId;
    if (!action || !prior || !Object.hasOwn(pending, prior)) continue;
    const after = pending[prior].studyNoteContentAction?.after;
    if (!after?.exists || !action.before.exists || typeof after.value !== 'string' || after.value !== action.before.value) continue;
    shared ??= { ...pending };
    shared[id] = { ...intent, studyNoteContentAction: { ...action, before: after } };
  }
  return shared ? { ...checkpoint, pending: shared } : checkpoint;
}

/** The editor's own Saves take their frozen content in, so that the next copies only point to it. */
export function keepPending(pending: Pending): void {
  for (const intent of Object.values(pending) as Record<string, unknown>[]) {
    for (const [field, value] of Object.entries(intent)) {
      const own = keepSaved(value);
      if (own !== value) intent[field] = own;
    }
  }
}

const copyIntent = (intent: Pending[string]): Pending[string] => Object.fromEntries(Object.entries(intent)
  // As the written form does: a field without a value is no field.
  .filter(([, value]) => value !== undefined).map(([field, value]) => [field, keepSaved(value)])) as unknown as Pending[string];

/** A copy of the state the caller may change, all but the content of its Saves. */
export function copyCheckpoint(checkpoint: SessionCheckpoint): SessionCheckpoint {
  // The fields keep their order: some readers compare the written form.
  const next = copy({ ...checkpoint, pending: {} } as SessionCheckpoint);
  for (const [id, intent] of Object.entries(checkpoint.pending)) next.pending[id] = copyIntent(intent);
  return next;
}

/** Recovery records contain JSON values. Compare every field, including its order.
 * Shared, frozen Save payloads can be compared by identity, without encoding
 * the full body of every waiting edit on every delivery notification. */
export function sameRecoveryCopy(left: unknown, right: unknown): boolean {
  if (left === right) return true;
  if (!left || !right || typeof left !== 'object' || typeof right !== 'object') return false;
  if (Array.isArray(left) ? !Array.isArray(right) || left.length !== right.length : Array.isArray(right)) return false;
  const keys = Object.keys(left), other = Object.keys(right);
  return keys.length === other.length && keys.every((key, i) => key === other[i]
    && sameRecoveryCopy((left as Record<string, unknown>)[key], (right as Record<string, unknown>)[key]));
}
