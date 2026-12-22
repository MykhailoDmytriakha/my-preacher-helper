'use client';

import { boundedActionTime, compareActionTime } from './actionClock';
import { object } from './fieldValues';
import { readStoredDocument } from './source.client';

import type { ActionTime } from './actionClock';

/**
 * WHEN THE SAVED WORDS OF A PLAN CELL WERE WRITTEN.
 *
 * The server keeps the moment of the last writes beside the document (`planCellProofs`, written by
 * `rowDetailOrder.server.ts`); the page's own snapshot leaves it out. It is read only where a text left on this device
 * was started from other words than the saved ones, to say which of the two is later. The moment is tied to the words by
 * their digest: a time of a value that has been replaced since says nothing about the value that stands.
 */
const digest = async (nodeId: string, text: string): Promise<string | undefined> => {
  if (!globalThis.crypto?.subtle) return undefined;
  const bytes = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify([nodeId, text]))));
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
};

type TimedWords = { rowId: string; digest: string; time: ActionTime };

/** Full proofs first, then the shorter ones kept for rows whose proof made room. */
function timedWords(raw: unknown): TimedWords[] {
  const engine = object(raw) ? raw._dataEngine : undefined;
  const cells = object(engine) ? engine.planCellProofs : undefined;
  const text = object(cells) ? cells.text : undefined;
  if (!object(text)) return [];
  const evicted = object(text.evictions) && Array.isArray(text.evictions.rows) ? text.evictions.rows : [];
  return [...(Array.isArray(text.proofs) ? text.proofs : []), ...evicted].flatMap((item: unknown): TimedWords[] => {
    const time = object(item) ? boundedActionTime(item.time) : undefined;
    return time && object(item) && typeof item.rowId === 'string' && typeof item.digest === 'string'
      ? [{ rowId: item.rowId, digest: item.digest, time }] : [];
  });
}

/** The moment of each given saved text, or null where the server kept none for exactly these words. */
export async function savedPlanCellTimes(sermonId: string, saved: Readonly<Record<string, string>>): Promise<Record<string, ActionTime | null>> {
  const known = timedWords(await readStoredDocument({ collection: 'sermons', id: sermonId }));
  return Object.fromEntries(await Promise.all(Object.entries(saved).map(async ([nodeId, text]) => {
    const words = await digest(nodeId, text);
    return [nodeId, known.find(item => item.rowId === nodeId && item.digest === words)?.time ?? null] as const;
  })));
}

/**
 * Which of two texts of one cell was written later; `undefined` when the clocks do not say. A moment taken from the
 * device's clock before the server's was heard is a guess the server checks at the save: until then it proves nothing.
 */
export function laterPlanWords(written: ActionTime | null | undefined, saved: ActionTime | null | undefined): 'written' | 'saved' | undefined {
  const order = written && saved && written.provisionalOffsetMs === undefined ? compareActionTime(written, saved) : 0;
  return order > 0 ? 'written' : order < 0 ? 'saved' : undefined;
}
