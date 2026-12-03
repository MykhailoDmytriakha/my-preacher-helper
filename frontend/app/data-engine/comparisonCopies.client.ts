'use client';

import { newClientId } from '@/utils/clientId';
import { serializeContent } from '@/utils/contentFingerprint';
import { readDraftAddress } from '@/utils/draftAddress';
import {
  clearDraftIfMatches, clearDraftStorageRefusal, compareDraftCopies, draftKey, findDraftCopies,
  findDraftDocIds, nextDraftEditTime, readDraft, readDraftsStrict, saveDraft,
} from '@/utils/durableDraft';

import { LocalWriteback } from './localWriteback';
import { createEngineStorageTransaction, engineOwnerRange, type StorageRead } from './storage.client';

export interface ComparisonCopy<Value> {
  key: string;
  documentId: string;
  value: Value;
}

type StoredCopy<Value> = ComparisonCopy<Value> & {
  savedAt: number;
  /** Exact copies retained for older clients until this comparison is resolved or stored synchronously. */
  previousReserves?: ComparisonCopy<Value>[];
};
const RECORD = 'comparison-copy';

/** Retain exact device-only versions while an edit is waiting for a choice. */
export function createComparisonCopyStore<Value>(owner: string, aggregate: string,
  validate: (value: unknown, documentId: string) => boolean) {
  const slot = `conflict:${aggregate}`;
  const retirementSlot = `comparison-retirement:${aggregate}`;
  const prefix = [RECORD, owner, aggregate];
  const transaction = createEngineStorageTransaction();
  const writes = new LocalWriteback();
  let stored = new Map<string, StoredCopy<Value>>();
  const pending = new Set<string>();
  const retiring = new Set<string>();
  let revision = 0;
  let load = 0;

  const keyFor = (documentId: string, key: string) => [...prefix, documentId, key];
  const writeAddress = (id: string) => ({ owner, kind: RECORD, id } as const);
  const inScope = (key: string, documentId: string) => {
    const address = readDraftAddress(key);
    return address?.owner === owner && address.documentId === documentId && address.aggregate === slot;
  };
  const matches = (current: ComparisonCopy<Value> | undefined, expected: ComparisonCopy<Value>) =>
    current?.key === expected.key && serializeContent(current.value) === serializeContent(expected.value);

  function removeNative(store: IDBObjectStore, read: StorageRead, documentId: string, key: string, expected?: ComparisonCopy<Value>) {
    const address = keyFor(documentId, key);
    read(store.get(address), (current: StoredCopy<Value> | undefined) => {
      if (!current || (expected && !matches(current, expected))) return;
      // The native row is still the durable proof for retiring any older reserve.
      // Keep that proof if its predecessor cannot yet be read and removed.
      const older = previousReserves(current).filter(copy => inScope(copy.key, documentId));
      if (older.length) {
        older.forEach(forgetReserve);
        const reserves = readDraftsStrict(older.map(copy => copy.key));
        if (!reserves || older.some(copy => {
          const reserve = reserves.get(copy.key);
          return reserve && serializeContent(reserve.value) === serializeContent(copy.value);
        })) throw new Error('Previous comparison reserve could not be retired');
      }
      store.delete(address);
    });
  }

  function retireStored(copies: readonly ComparisonCopy<Value>[]) {
    revision += 1;
    for (const copy of copies) {
      if (matches(stored.get(copy.key), copy)) stored.delete(copy.key);
    }
  }

  const forgetReserve = (copy: ComparisonCopy<Value>) => {
    if (inScope(copy.key, copy.documentId)) clearDraftIfMatches(copy.key, copy.value);
  };
  const previousReserves = (copy: StoredCopy<Value>) =>
    Array.isArray(copy.previousReserves) ? copy.previousReserves.filter(previous => previous?.documentId === copy.documentId && typeof previous.key === 'string') : [];


  // Native rows are immutable and use a new physical key for every edit. A reserve
  // can therefore name its replaced native row by key, without duplicating the words.
  function retiredNativeKeys(copy: ComparisonCopy<Value>): string[] {
    const reserve = readDraft<Value>(copy.key);
    if (!reserve || serializeContent(reserve.value) !== serializeContent(copy.value)) return [];
    const proof = (reserve.base as { comparisonRetires?: unknown } | undefined)?.comparisonRetires;
    return Array.isArray(proof)
      ? proof.filter(key => typeof key === 'string' && key !== copy.key && inScope(key, copy.documentId)) : [];
  }

  const receiptsFor = (documentId: string) => findDraftCopies<string[]>(owner, documentId, retirementSlot)
    .filter(({ value }) => Array.isArray(value) && value.every(key => typeof key === 'string' && inScope(key, documentId)));

  function retire(documentId: string, copies: readonly ComparisonCopy<Value>[], recordDecision = true): Promise<void> | undefined {
    const durable = copies.filter(copy => stored.has(copy.key) || pending.has(copy.key));
    const replaced = new Set(copies.flatMap(retiredNativeKeys));
    if (!durable.length && !replaced.size) {
      copies.forEach(forgetReserve);
      return undefined;
    }
    const nativeKeys = [...new Set([...durable.map(copy => copy.key), ...replaced])];
    const receipt = recordDecision ? draftKey(owner, documentId, retirementSlot, newClientId()) : null;
    // A synchronously stored successor already holds the native retirement proof.
    // Retire its exact previous reserve before waiting for IndexedDB completion.
    if (!recordDecision || (receipt && saveDraft(receipt, nativeKeys))) copies.forEach(forgetReserve);
    const hidden = [...copies.map(copy => copy.key), ...replaced];
    hidden.forEach(key => retiring.add(key));
    return writes.write(writeAddress(documentId), async () => {
      try {
        await transaction<void>('readwrite', (store, read, done) => {
          durable.filter(copy => !replaced.has(copy.key)).forEach(copy => removeNative(store, read, documentId, copy.key, copy));
          replaced.forEach(key => removeNative(store, read, documentId, key));
          done(undefined);
        });
        retireStored(durable);
        replaced.forEach(key => stored.delete(key));
        copies.forEach(forgetReserve);
        if (receipt) clearDraftIfMatches(receipt, nativeKeys);
      } finally {
        hidden.forEach(key => retiring.delete(key));
      }
    });
  }

  function remember(copy: ComparisonCopy<Value>, superseded: readonly ComparisonCopy<Value>[], readable: boolean) {
    // The synchronous reserve is also readable by previous app versions. If it cannot land,
    // preserve the same comparison in the engine's device store, with no server command.
    const savedAt = nextDraftEditTime();
    const retired = new Set(superseded.flatMap(retiredNativeKeys));
    for (const earlier of superseded) {
      if (stored.has(earlier.key) || pending.has(earlier.key)) retired.add(earlier.key);
    }
    const base = retired.size ? { comparisonRetires: [...retired] } : undefined;
    const reserved = saveDraft(copy.key, copy.value, undefined, false, savedAt, base, { requireBase: Boolean(base) });
    if (!readable) return { reserved };
    if (reserved) {
      const settled = retire(copy.documentId, superseded, false);
      return { reserved, settled };
    }

    if (typeof IDBKeyRange === 'undefined') return { reserved };
    pending.add(copy.key);
    const settled = writes.write(writeAddress(copy.documentId), async () => {
      try {
        const reserves = new Map(superseded.filter(older => !retired.has(older.key)).map(older => [older.key, older]));
        for (const key of retired) {
          const previous = stored.get(key);
          if (previous) previousReserves(previous).forEach(older => reserves.set(older.key, older));
        }
        const record = { ...copy, savedAt, ...(reserves.size && { previousReserves: [...reserves.values()] }) };
        await transaction<void>('readwrite', (store, read, done) => {
          store.put(record, keyFor(copy.documentId, copy.key));
          // All replaced native rows use unique immutable keys. The newer record
          // keeps any absorbed reserve proof even if the older reserve is unreadable.
          retired.forEach(key => store.delete(keyFor(copy.documentId, key)));
          done(undefined);
        });
        retireStored(superseded);
        retired.forEach(key => stored.delete(key));
        stored.set(copy.key, record);
        // The current reader hides covered reserves. Older readers still need them while
        // the replacement can only be read from IndexedDB.
        clearDraftStorageRefusal(copy.key, copy.value);
      } finally {
        pending.delete(copy.key);
      }
    });
    return { reserved, settled };
  }

  function read(documentId: string): ComparisonCopy<Value>[] {
    const native = [...stored.values()].filter(copy => copy.documentId === documentId);
    const covered = new Map(native.flatMap(previousReserves).map(copy => [copy.key, copy]));
    const local = findDraftCopies<Value>(owner, documentId, slot)
      .filter(copy => !retiring.has(copy.key) && !matches(covered.get(copy.key), { ...copy, documentId }))
      .map(copy => ({ ...copy, documentId }));
    const replaced = new Set([
      ...local.filter(copy => validate(copy.value, documentId)).flatMap(retiredNativeKeys),
      ...receiptsFor(documentId).flatMap(receipt => receipt.value),
    ]);
    const byKey = new Map(local.map(copy => [copy.key, copy]));
    for (const copy of native) {
      if (!retiring.has(copy.key) && !replaced.has(copy.key) && !byKey.has(copy.key)) {
        byKey.set(copy.key, copy);
      }
    }
    return [...byKey.values()].sort(compareDraftCopies);
  }

  function documents(): string[] {
    return [...new Set([
      ...findDraftDocIds(owner, slot),
      ...[...stored.values()].filter(copy => !retiring.has(copy.key)).map(copy => copy.documentId),
    ])];
  }

  function replayRetirements() {
    for (const documentId of findDraftDocIds(owner, retirementSlot)) {
      const receipts = receiptsFor(documentId);
      if (!receipts.length) continue;
      void writes.write(writeAddress(documentId), async () => {
        const keys = new Set(receipts.flatMap(receipt => receipt.value));
        await transaction<void>('readwrite', (store, read, done) => {
          keys.forEach(key => removeNative(store, read, documentId, key));
          done(undefined);
        });
        revision += 1;
        keys.forEach(key => stored.delete(key));
        receipts.forEach(receipt => clearDraftIfMatches(receipt.key, receipt.value, receipt.sourceRecord));
      }).catch(() => undefined);
    }
  }

  async function reload() {
    const request = ++load;
    const before = revision;
    const records = await transaction<StoredCopy<Value>[]>('readonly', (store, read, done) =>
      read(store.getAll(engineOwnerRange(RECORD, owner, aggregate)), done));
    // A read that began before a local completion cannot undo that completion.
    if (request !== load || before !== revision) return false;
    const next = new Map(records.filter(copy => copy && typeof copy.key === 'string'
      && inScope(copy.key, copy.documentId) && validate(copy.value, copy.documentId))
      .map(copy => [copy.key, copy]));
    const changed = stored.size !== next.size || [...next].some(([key, copy]) => !matches(stored.get(key), copy));
    stored = next;
    replayRetirements();
    return changed;
  }

  return {
    newKey: (documentId: string) => draftKey(owner, documentId, slot, newClientId()),
    read, documents, reload, remember, retire,
  };
}
