'use client';

import { recordDiagnostic, setEditQueueReader } from '@/utils/appDiagnostics';

import type { JournalEntry } from './types';

interface PendingSource {
  getPending(): JournalEntry[];
  subscribePending(listener: () => void): () => void;
}

/** States worth a line in the path; `sending` follows every edit and only fills the log. */
const REPORTED = new Set<JournalEntry['state']>(['unknown', 'conflict', 'refused', 'blocked']);
/** The engine shows queued → acknowledged → gone: only the acknowledgement proves delivery. */
const SETTLED = new Set<JournalEntry['state']>(['acknowledged', 'refused', 'conflict']);

/** Fields a relation command owns; its conflict paths may lead with a document id or end with a step id. */
const RELATION_FIELDS = ['items', 'sermonIds', 'topics', 'noteIds', 'materialIds', 'rank', 'steps'];

/** The schema fields a command itself changes: the only names a conflict line may carry. */
function commandFields(command: JournalEntry['command']): Set<string> {
  const fields = new Set<string>(command.kind === 'relation' ? RELATION_FIELDS : []);
  const collect = (changes: unknown) => {
    if (!Array.isArray(changes)) return;
    for (const change of changes) {
      const field = (change as { path?: unknown[] } | null)?.path?.[0];
      if (typeof field === 'string') fields.add(field);
    }
  };
  const raw = command as unknown as { changes?: unknown; edits?: unknown; value?: unknown };
  collect(raw.changes);
  if (Array.isArray(raw.edits)) for (const edit of raw.edits) collect((edit as { changes?: unknown } | null)?.changes);
  if (command.kind === 'create' && raw.value && typeof raw.value === 'object') Object.keys(raw.value).forEach(field => fields.add(field));
  return fields;
}

/**
 * The fields a conflict is about, joined by a hyphen («outline-verse»): only names of fields the command
 * itself changes, so a document id — even one made of letters only — or the words never reach the report.
 * A conflict on one iPad said only «conflict», and the field could not be told afterwards
 * (BUG-20261201-own-edit-conflict-one-device).
 */
function conflictFields(entry: JournalEntry): string | undefined {
  const result = entry.result as { kind?: string; conflicts?: unknown } | undefined;
  if (result?.kind !== 'conflict' || !Array.isArray(result.conflicts)) return undefined;
  const known = commandFields(entry.command);
  const fields = [...new Set(result.conflicts.flatMap(conflict => {
    const path = (conflict as { path?: unknown } | null)?.path;
    // An update's field is the first step. A relation's path may lead with a participant's id, which
    // could even spell a field name («topics»), so its field is the last known step.
    const steps = Array.isArray(path) ? (entry.command.kind === 'relation' ? [...path].reverse() : path.slice(0, 1)) : [];
    const field = steps.find(step => typeof step === 'string' && known.has(step));
    return typeof field === 'string' && /^[a-zA-Z]{1,40}$/.test(field) ? [field] : [];
  }))];
  const joined = fields.join('-');
  return joined.length <= 40 ? joined || undefined : fields[0];
}

/**
 * WHAT THE PERSON DID, AS THE QUEUE SAW IT (owner, 2026-10-10: a report must let us reproduce a bug).
 * Each edit leaves a short trail in the diagnostics — queued, then delivered or what stopped it — with
 * its collection and the time it took, never its document or its words. The report also reads the
 * queue as it stands at the moment it is taken.
 */
export function watchEditQueue(engine: PendingSource, ownerOf: () => string | null = () => null): () => void {
  const collection = (entry: JournalEntry) => entry.command.resource.collection;
  const age = (entry: JournalEntry) => Math.max(0, Date.now() - entry.createdAt);
  let previous = new Map(engine.getPending().map(entry => [entry.command.operationId, entry]));
  let previousOwner = ownerOf();

  const stopListening = engine.subscribePending(() => {
    const next = new Map(engine.getPending().map(entry => [entry.command.operationId, entry]));
    const owner = ownerOf();
    if (owner !== previousOwner) {
      // Another account, or none: the old owner's queue left the view, it was not delivered.
      previous = next;
      previousOwner = owner;
      return;
    }
    for (const [id, entry] of next) {
      const before = previous.get(id);
      if (!before) recordDiagnostic('edit', { collection: collection(entry), result: 'queued' });
      if (before?.state === entry.state) continue;
      if (entry.state === 'acknowledged') recordDiagnostic('edit', { collection: collection(entry), result: 'delivered', elapsedMs: age(entry) });
      else if (REPORTED.has(entry.state)) {
        // A refusal keeps the server's code — a protocol word such as `decision-required`, never content:
        // without it the report said "refused" eight times and not why (BUG-20261107-outdated-tab-refusal-unexplained).
        const code = entry.result?.kind === 'refused' ? entry.result.code : undefined;
        const fields = conflictFields(entry);
        recordDiagnostic('edit', { collection: collection(entry), result: entry.state, ...(code ? { code } : {}),
          ...(fields ? { source: fields } : {}), elapsedMs: age(entry) });
      }
    }
    for (const [id, entry] of previous) {
      if (next.has(id) || SETTLED.has(entry.state)) continue;
      // Gone without an outcome seen here — cancelled or finished by another tab: say only that it left.
      recordDiagnostic('edit', { collection: collection(entry), result: 'left', elapsedMs: age(entry) });
    }
    previous = next;
  });

  const reader = () => engine.getPending().map(entry => ({ collection: collection(entry), state: entry.state, createdAt: entry.createdAt }));
  setEditQueueReader(reader);
  return () => {
    stopListening();
    setEditQueueReader(null);
  };
}
