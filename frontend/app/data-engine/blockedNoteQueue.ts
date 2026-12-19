import type { CommitRequest } from './commits';

export type WaitingNoteQueue = {
  editorId: string;
  rows: { id: string; generation: number }[];
};

// Keep the ordinary read for short queues where the key checks can cost more than the payload.
const minimumLength = 32;

/** Only a candidate for the next offline pass. Retain no document bodies across transactions. */
export function waitingNoteQueue(before: readonly CommitRequest[], saved: CommitRequest): WaitingNoteQueue | null {
  if (before.length + 1 < minimumLength || saved.baseline.resource.collection !== 'studyNotes') return null;
  const { owner, editorId, baseline } = saved;
  const chain = [...before, saved].sort((a, b) => a.editGeneration - b.editGeneration);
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
