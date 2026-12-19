'use client';

import { engineOwnerRange, readIndexEntries, validateCommitReferences, type StorageRead } from './storage.client';

// A long offline typing session leaves many references to the same editor. Check only
// keys in the current write transaction. A previous letter's check cannot vouch for this one.
const minimumBatch = 12;
// Old receipts can outlive the queue. Never let them alone grow a small check
// beyond one page of keys, even after thousands of edits in the same editor.
const receiptWindow = 512;

function ordinaryGeneration(key: IDBValidKey, owner: string, editorId: string): number | undefined {
  if (!Array.isArray(key) || key.length !== 4 || key[0] !== 'request' || key[1] !== owner || key[2] !== editorId) return;
  const generation = key[3];
  return typeof generation === 'number' && Number.isSafeInteger(generation) ? generation : undefined;
}

/** The two links are id -> exact request key -> existing row. Mixed editors, special rows
 * and incomplete batches keep the individual checks, including their stale-reference error. */
export function validateCheckpointReferences(store: IDBObjectStore, read: StorageRead, owner: string,
  ids: readonly string[], completedCount: number, proceed: () => void): void {
  const individual = () => validateCommitReferences(store, read, owner, ids, proceed);
  if (ids.length < minimumBatch) return individual();

  // Another editor can pin the answered prefix until the last Save arrives. Size
  // the read for that prefix too. Only the keys read below can prove a reference.
  const limit = Math.max(ids.length * 2, Math.min(receiptWindow, ids.length + completedCount));
  readIndexEntries<IDBValidKey>(store, engineOwnerRange('identity', owner), read, entries => {
    // Reopening a note gives its editor a new id. Its waiting Saves still belong
    // to the original editor. Every identity below must point into that same range.
    const first = entries.find(([identity]) => Array.isArray(identity) && identity[2] === ids[0])?.[1];
    if (!Array.isArray(first) || typeof first[2] !== 'string') return individual();
    const editorId = first[2];
    const targets = new Map<string, number>();
    for (const [identity, key] of entries) {
      if (!Array.isArray(identity) || identity.length !== 3 || identity[0] !== 'identity'
        || identity[1] !== owner || typeof identity[2] !== 'string') continue;
      const generation = ordinaryGeneration(key, owner, editorId);
      if (generation !== undefined) targets.set(identity[2], generation);
    }
    if (!ids.every(id => targets.has(id))) return individual();
    read(store.getAllKeys(engineOwnerRange('request', owner, editorId), limit), keys => {
      const found = new Set<number>();
      for (const key of keys) {
        const generation = ordinaryGeneration(key, owner, editorId);
        if (generation !== undefined) found.add(generation);
      }
      if (ids.every(id => found.has(targets.get(id)!))) proceed();
      else individual();
    });
  }, limit);
}
