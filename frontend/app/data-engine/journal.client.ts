'use client';

import { entries } from 'idb-keyval';

import { watchedStore } from '@/utils/deviceStorage';
import { createStorageTransaction } from '@/utils/storageTransaction';

import { HARD_QUESTION_GROUP_TITLE_CAPABILITY, hardQuestionCommandCapability } from './hardQuestionEvidence';
import { commandFingerprint } from './protocol';
import { readIndexEntries } from './storage.client';

import type { JournalEntry, JournalStore } from './types';

const key = (owner: string, operationId: string, capability?: string) =>
  JSON.stringify(capability ? [owner, operationId, capability] : [owner, operationId]);
const keys = (owner: string, operationId: string) =>
  [key(owner, operationId), key(owner, operationId, 'hard-question-evidence'), key(owner, operationId, HARD_QUESTION_GROUP_TITLE_CAPABILITY)];

function visible(owner: string, records: Array<[IDBValidKey, JournalEntry]>) {
  return records.filter(([storedKey, { command }]) => command.owner === owner && (
    storedKey === key(owner, command.operationId)
    || storedKey === key(owner, command.operationId, hardQuestionCommandCapability(command))
  )).map(([, entry]) => entry).sort((a, b) => a.createdAt - b.createdAt);
}

/** Resolves only after the IndexedDB transaction commits, never at request success. */
export function createIndexedDbJournal(): JournalStore {
  let store: ReturnType<typeof watchedStore> | undefined;
  const database = () => (store ??= watchedStore('preacher-data-engine-v1', 'commands', 'engine-journal'));
  const transaction = createStorageTransaction(database);
  return {
    enqueue(entry) {
      const frozen = JSON.parse(JSON.stringify(entry)) as JournalEntry;
      const { owner, operationId } = frozen.command;
      const addresses = keys(owner, operationId);
      return transaction('readwrite', (store, read, done) => {
        readIndexEntries<JournalEntry>(store, undefined, read, rows => {
          const existing = rows.filter(([address]) => typeof address === 'string' && addresses.includes(address));
          if (existing.length > 1 || (existing.length && commandFingerprint(existing[0][1].command) !== commandFingerprint(frozen.command))) {
            throw new Error('Operation identity cannot be reused for another command');
          }
          if (!existing.length) {
            const address = key(owner, operationId, hardQuestionCommandCapability(frozen.command));
            store.put(frozen, address);
            rows.push([address, frozen]);
          }
          done({ entries: visible(owner, rows), inserted: !existing.length });
        });
      });
    },
    retire(owner, operationId, check) {
      return transaction<void>('readwrite', (store, read, done) => {
        for (const address of keys(owner, operationId)) read(store.get(address), (entry: JournalEntry | undefined) => {
          if (!entry) return;
          check(entry);
          store.delete(address);
        });
        done(undefined);
      });
    },
    async put(entry) {
      const frozen = JSON.parse(JSON.stringify(entry)) as JournalEntry;
      const { owner, operationId } = frozen.command;
      const addresses = keys(owner, operationId);
      await transaction<void>('readwrite', (records, read, done) => {
        let remaining = addresses.length;
        let stored: { entry: JournalEntry; address: string } | undefined;
        for (const address of addresses) read(records.get(address), (entry: JournalEntry | undefined) => {
          if (entry) {
            if (stored || commandFingerprint(entry.command) !== commandFingerprint(frozen.command)) {
              throw new Error('Operation identity cannot be reused for another command');
            }
            stored = { entry, address };
          }
          if (--remaining) return;
          // Keep a receipt already written by another tab at the address of the original delivery.
          if (!stored || !['acknowledged', 'conflict', 'refused'].includes(stored.entry.state)) {
            records.put(frozen, stored?.address ?? key(owner, operationId, hardQuestionCommandCapability(frozen.command)));
          }
          done(undefined);
        });
      });
    },
    async remove(owner, operationId) {
      await transaction<void>('readwrite', (records, _read, done) => {
        for (const address of keys(owner, operationId)) records.delete(address);
        done(undefined);
      });
    },
    async list(owner) {
      const records = await entries<string, JournalEntry>(database());
      return visible(owner, records);
    },
  };
}
