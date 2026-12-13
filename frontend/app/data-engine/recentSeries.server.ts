import { createHash } from 'node:crypto';

import { object } from './fieldValues';
import { isValidIdentifier } from './protocol';

import type { DocumentData } from './types';

// A short check already reads up to four change pointers and four series.
// For a longer interval spend at most the same eight reads, all on distinct series.
export const SERIES_POINTER_LIMIT = 4;
const readLimit = SERIES_POINTER_LIMIT * 2;
// The removal source has already been read in the same transaction. Its rename
// may occupy one history entry without costing another document read.
const limit = readLimit + 1;

type Entry = { id: string; version: number };
type RecentSeries = { floor: number; changes: Entry[] };

function digest(owner: string, floor: number, changes: Entry[]) {
  return createHash('sha256').update(JSON.stringify([owner, floor, changes.map(row => [row.id, row.version])])).digest('base64url');
}

function read(owner: string, version: number, raw: unknown): RecentSeries | undefined {
  if (!object(raw) || !Array.isArray(raw.changes) || !raw.changes.length || raw.changes.length > limit
    || typeof raw.floor !== 'number' || !Number.isSafeInteger(raw.floor) || raw.floor < 0) return;
  const changes: Entry[] = [];
  let previous = raw.floor;
  for (const row of raw.changes) {
    if (!object(row) || !isValidIdentifier(row.id) || changes.some(entry => entry.id === row.id)
      || typeof row.version !== 'number' || !Number.isSafeInteger(row.version) || row.version <= previous) return;
    changes.push({ id: row.id, version: row.version });
    previous = row.version;
  }
  if (previous === version && raw.digest === digest(owner, raw.floor, changes)) return { floor: raw.floor, changes };
}

/** Only the last change to each series matters when checking its current contents. */
export function recordRecentSeries(owner: string, version: number, head: DocumentData | undefined, ids: readonly string[]) {
  const recent = read(owner, version, head?.recentSeries);
  const changes = new Map(recent?.changes.map(row => [row.id, row.version]));
  for (const id of ids) {
    changes.delete(id);
    changes.set(id, ++version);
  }
  const entries = Array.from(changes, ([id, version]) => ({ id, version }));
  // Once a series falls out, no earlier interval can be checked with this summary.
  const floor = entries.at(-limit - 1)?.version ?? recent?.floor ?? version - ids.length;
  const kept = entries.slice(-limit);
  return { floor, changes: kept, digest: digest(owner, floor, kept) };
}

export function seriesChangedSince(owner: string, after: number, version: number, raw: unknown,
  covered?: ReadonlySet<string>): string[] | undefined {
  const recent = read(owner, version, raw);
  if (!recent || after < recent.floor) return;
  const ids = recent.changes.filter(row => row.version > after && !covered?.has(row.id)).map(row => row.id);
  return ids.length <= readLimit ? ids : undefined;
}
