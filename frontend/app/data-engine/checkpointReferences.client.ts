'use client';

import { engineOwnerRange, readIndexEntries, validateCommitReferences, type StorageRead } from './storage.client';

// A long offline typing session leaves many references to the same editor. Check only
// keys in the current write transaction. A previous letter's check cannot vouch for this one.
const minimumBatch = 12;
// Old receipts can outlive the queue. Never let them alone grow a small check
// beyond one page of keys, even after thousands of edits in the same editor.
const receiptWindow = 512;

/** A restored editor keeps all its receipts. Read just the live projection keys in
 * this transaction, since another tab may have reinstated a previously released hold. */
export function readAnsweredProjections(store: IDBObjectStore, read: StorageRead, owner: string,
  completed: readonly string[], proceed: (ids: readonly string[]) => void): void {
  if (completed.length < 2) return proceed(completed);
  read(store.getAllKeys(engineOwnerRange('reference', owner, 'projection'), receiptWindow), keys => {
    // A full page can't rule out another matching key. Keep the exact individual deletes.
    if (keys.length === receiptWindow) return proceed(completed);
    const remaining = new Set<string>();
    for (const key of keys) {
      if (Array.isArray(key) && key.length === 4 && typeof key[3] === 'string') remaining.add(key[3]);
    }
    proceed(completed.filter(id => remaining.has(id)));
  });
}

function ordinaryGeneration(key: IDBValidKey, owner: string, editorId: string): number | undefined {
  if (!Array.isArray(key) || key.length !== 4 || key[0] !== 'request' || key[1] !== owner || key[2] !== editorId) return;
  const generation = key[3];
  return typeof generation === 'number' && Number.isSafeInteger(generation) ? generation : undefined;
}

/** A closed editor can hold every Save throughout a delivery pass. Only skip
 * collection if the checkpoint ids cover the exact primary keys in this transaction.
 * The identity table alone cannot rule out an older, unindexed request. */
export function checkpointsHoldQueue(store: IDBObjectStore, read: StorageRead, owner: string,
  ids: ReadonlySet<string>, kinds: readonly ['request', ...string[]], done: (held: boolean) => void): void {
  if (ids.size < minimumBatch) return done(false);
  const limit = ids.size + 1;
  readIndexEntries<IDBValidKey>(store, engineOwnerRange('identity', owner), read, entries => {
    if (entries.length !== ids.size) return done(false);
    const first = entries[0][1];
    if (!Array.isArray(first) || typeof first[2] !== 'string') return done(false);
    const editorId = first[2];
    const targets = new Set<number>();
    for (const [identity, primary] of entries) {
      if (!Array.isArray(identity) || identity.length !== 3 || identity[0] !== 'identity'
        || identity[1] !== owner || typeof identity[2] !== 'string' || !ids.has(identity[2])) return done(false);
      const generation = ordinaryGeneration(primary, owner, editorId);
      if (generation === undefined || targets.has(generation)) return done(false);
      targets.add(generation);
    }
    // All ordinary keys must be present exactly once. One row in any other
    // range is enough to require the usual dependency and participant checks.
    let remaining = kinds.length, covered = true;
    for (const kind of kinds) {
      read(store.getAllKeys(engineOwnerRange(kind, owner), kind === 'request' ? limit : 1), keys => {
        const matches = kind !== 'request' ? !keys.length : keys.length === targets.size && keys.every(key => {
          const generation = ordinaryGeneration(key, owner, editorId);
          return generation !== undefined && targets.has(generation);
        });
        if (!matches) covered = false;
        if (!--remaining) done(covered);
      });
    }
  }, limit);
}

/** The two links are id -> exact request key -> existing row. Mixed editors, special rows
 * and incomplete batches keep the individual checks, including their stale-reference error. */
export function validateCheckpointReferences(store: IDBObjectStore, read: StorageRead, owner: string,
  ids: readonly string[], completedCount: number, proceed: (coversOwner: boolean) => void): void {
  const individual = () => validateCommitReferences(store, read, owner, ids, () => proceed(false));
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
      if (!ids.every(id => found.has(targets.get(id)!))) return individual();
      // These ids are the unique keys of checkpoint.pending. The limit is at least
      // twice their count, so an equal number of identities is a complete page.
      proceed(entries.length === ids.length && keys.length === ids.length && found.size === ids.length);
    });
  }, limit);
}
