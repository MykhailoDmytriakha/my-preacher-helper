import type { CommitRequest } from './commits';

export type WaitingNoteQueue = {
  editorId: string;
  rows: { id: string; generation: number }[];
};

export type WaitingNoteCapture = { hint: WaitingNoteQueue; successors: readonly CommitRequest[] };

// Keep the ordinary read for short queues where the key checks can cost more than the payload.
const minimumLength = 32;

/** Only a candidate for the next offline pass. Retain no document bodies across transactions. */
export function waitingNoteQueue(before: readonly CommitRequest[], saved: CommitRequest): WaitingNoteQueue | null {
  if (before.length + 1 < minimumLength || saved.baseline.resource.collection !== 'studyNotes') return null;
  const own = before.filter(row => row.editorId === saved.editorId);
  return own.length + 1 < minimumLength ? null : describeChain([...own, saved]);
}

/** Borrow only this editor's already remembered revisions for one read. The storage
 * transaction must confirm every identity and revision before using the history. */
export function waitingNoteCapture(owner: string, editorId: string, noteId: string, ids: readonly string[],
  known: ReadonlyMap<string, CommitRequest>): WaitingNoteCapture | null {
  if (ids.length < minimumLength) return null;
  const chain: CommitRequest[] = [];
  for (const id of ids) {
    const row = known.get(id);
    if (!row || row.id !== id || row.owner !== owner || row.editorId !== editorId || row.baseline.resource.id !== noteId) return null;
    chain.push(row);
  }
  const hint = describeChain(chain);
  return hint && { hint, successors: chain.slice(1) };
}

function describeChain(chain: CommitRequest[]): WaitingNoteQueue | null {
  chain.sort((a, b) => a.editGeneration - b.editGeneration);
  const { owner, editorId, baseline } = chain[0];
  for (const [i, row] of chain.entries()) {
    if (row.owner !== owner || row.editorId !== editorId || !row.baseline.value || !row.value || row.atomic
      || row.removalLineage || row.deleteAfter || row.serviceOrderPlacement || row.unfinalized.length
      || row.baseline.resource.collection !== 'studyNotes' || row.baseline.resource.id !== baseline.resource.id) return null;
    if (i === 0) {
      if (!isPreparedHead(row)) return null;
    } else if (row.state !== 'queued' || row.initialized || row.command || row.revision !== 0
      || row.predecessor !== chain[i - 1].id || row.editGeneration <= chain[i - 1].editGeneration) return null;
  }
  return { editorId, rows: chain.map(row => ({ id: row.id, generation: row.editGeneration })) };
}

export function isPreparedHead(row: CommitRequest): boolean {
  return row.state === 'prepared' && !!row.command && row.initialized && !row.predecessor && !row.unfinalized.length
    && row.baseline.resource.collection === 'studyNotes' && !row.atomic && !row.removalLineage && !row.deleteAfter;
}
