'use client';

import { entries } from 'idb-keyval';

import { watchedStore } from '@/utils/deviceStorage';
import { createStorageTransaction } from '@/utils/storageTransaction';

import { isHardQuestionEvidenceCommand } from './hardQuestionEvidence';
import { commandFingerprint } from './protocol';

import type { JournalEntry, JournalStore } from './types';

const key = (owner: string, operationId: string) => JSON.stringify([owner, operationId]);
const evidenceKey = (owner: string, operationId: string) => JSON.stringify([owner, operationId, 'hard-question-evidence']);

/** Resolves only after the IndexedDB transaction commits, never at request success. */
export function createIndexedDbJournal(): JournalStore {
  let store: ReturnType<typeof watchedStore> | undefined;
  const database = () => (store ??= watchedStore('preacher-data-engine-v1', 'commands', 'engine-journal'));
  const transaction = createStorageTransaction(database);
  return {
    async put(entry) {
      const frozen = JSON.parse(JSON.stringify(entry)) as JournalEntry;
      const { owner, operationId } = frozen.command;
      const ordinary = key(owner, operationId);
      const isolated = evidenceKey(owner, operationId);
      await transaction<void>('readwrite', (records, read, done) => {
        read(records.get(ordinary), (legacy: JournalEntry | undefined) => {
          read(records.get(isolated), (protectedEntry: JournalEntry | undefined) => {
            const current = legacy ?? protectedEntry;
            if ((legacy && protectedEntry) || (current && commandFingerprint(current.command) !== commandFingerprint(frozen.command))) {
              throw new Error('Operation identity cannot be reused for another command');
            }
            // Keep a receipt already written by another tab. A pre-existing delivery keeps its address.
            if (!current || !['acknowledged', 'conflict', 'refused'].includes(current.state)) {
              const address = legacy || (!protectedEntry && !isHardQuestionEvidenceCommand(frozen.command)) ? ordinary : isolated;
              records.put(frozen, address);
            }
            done(undefined);
          });
        });
      });
    },
    async remove(owner, operationId) {
      await transaction<void>('readwrite', (records, _read, done) => {
        records.delete(key(owner, operationId));
        records.delete(evidenceKey(owner, operationId));
        done(undefined);
      });
    },
    async list(owner) {
      const records = await entries<string, JournalEntry>(database());
      return records.filter(([storedKey, { command }]) => command.owner === owner && (
        storedKey === key(owner, command.operationId)
        || (isHardQuestionEvidenceCommand(command) && storedKey === evidenceKey(owner, command.operationId))
      )).map(([, entry]) => entry).sort((a, b) => a.createdAt - b.createdAt);
    },
  };
}
