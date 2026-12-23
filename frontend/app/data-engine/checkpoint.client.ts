'use client';

import { CHECKPOINT_ROW, checkpointKey, PROTECTED_CHECKPOINT_ROW_KINDS } from './checkpointKeys';
import { deleteCheckpointRecord, settleCheckpointRecords, writeCheckpointRecord, studyNoteReturnKey, STUDY_NOTE_RETURN_ROW, withClosedActionComparison } from './checkpointStorage.client';
import { editorResourceFromIdentity, MANUAL_CHOICE_RECOVERY_PREFIX } from './editorIdentity';
import { equalValues } from './fieldValues';
import { examineRecoveryCheckpoints, isResumableStudyNoteReturn, recoveryCheckpointId, recoveryCheckpointEditorId, unreadableCheckpointDraft, validateRecoveryRecord } from './recovery.client';
import { discardRecoveryRecord } from './recoveryDiscard.client';
import { pinRecoveryVersion } from './recoverySource.client';
import { checkpointCommitReferences, collectCommitRows, commitProjectionKey, readCommitRows, type CommitCollector } from './retention.client';
import { scratchAdditionEditor } from './scratchAdditionDraft';
import { createEngineStorageTransaction, engineOwnerRange, readMatchingStoreEntries } from './storage.client';

import type { CheckpointRecoveryStore, EditorRecord, UnreadableCheckpoint } from './controller';
import type { RecoveryOrigin } from './recoverySource';
import type { ResourceRef } from './types';

const clone = <T,>(value: T): T => JSON.parse(JSON.stringify(value)) as T;

/** Checkpoint projection and request reference release are one durable transaction. */
export function createIndexedDbCheckpoints(collect: CommitCollector = collectCommitRows): CheckpointRecoveryStore {
  const transaction = createEngineStorageTransaction();
  const write = (record: EditorRecord, creating: boolean, origin?: RecoveryOrigin) => {
    const address = editorResourceFromIdentity(record.editorId);
    const frozen = validateRecoveryRecord(record, record.owner, record.editorId, address);
    return transaction<void>('readwrite', (store, read, done) => {
      const persist = () => writeCheckpointRecord(store, read, frozen, creating, () => done(undefined), collect,
        creating ? (origin ? 'collect' : 'quiet') : 'defer');
      if (!origin) { persist(); return; }
      const source = recoveryCheckpointEditorId(frozen.owner, origin.id);
      if (!source || source === frozen.editorId) throw new Error('Invalid checkpoint recovery identity');
      read(store.get(checkpointKey(frozen.owner, source)), current => {
        if (current?.recoveryVersion !== origin.version) {
          throw Object.assign(new Error('Recovery source changed before capture'), { code: 'decision-changed' });
        }
        validateRecoveryRecord(current, frozen.owner, source, frozen.checkpoint.confirmed.resource);
        persist();
      });
    });
  };
  const list = (owner: string, range: IDBKeyRange, resource?: ResourceRef, omitEditors?: ReadonlySet<string>) =>
    transaction<Array<[string, unknown]>>('readonly', (store, read, done) => {
      const ranges = [range, ...PROTECTED_CHECKPOINT_ROW_KINDS.map(kind => engineOwnerRange(kind, owner))];
      const batches: Array<Array<[string, unknown]>> = [];
      let remaining = ranges.length;
      const editorFromKey = (key: IDBValidKey): string | undefined => Array.isArray(key) && key[1] === owner
        && typeof key[2] === 'string' && equalValues(checkpointKey(owner, key[2]), key) ? key[2] : undefined;
      const matches = resource || omitEditors?.size ? (key: IDBValidKey) => {
        const editorId = editorFromKey(key);
        if (editorId === undefined || omitEditors?.has(editorId)) return false;
        if (!resource) return true;
        const address = editorResourceFromIdentity(editorId);
        return !address || (address.collection === resource.collection && address.id === resource.id);
      } : undefined;
      ranges.forEach((range, position) => {
        readMatchingStoreEntries<unknown>(store, range, read, entries => {
          batches[position] = entries.flatMap(([key, value]) => {
            const editorId = editorFromKey(key);
            return editorId === undefined ? [] : [[recoveryCheckpointId(owner, editorId), value]];
          });
          if (!--remaining) done(batches.flat());
        }, matches);
      });
    });
  const all = (owner: string, resource?: ResourceRef, omitEditors?: ReadonlySet<string>) =>
    list(owner, engineOwnerRange(CHECKPOINT_ROW, owner), resource, omitEditors);
  const select = (records: Array<[string, unknown]>, owner: string, resource?: ResourceRef) =>
    examineRecoveryCheckpoints(records, owner, resource).selected;
  return {
    listRecoverable: async (owner, resource, omitEditors) => select(await all(owner, resource, omitEditors), owner, resource),
    listResumableStudyNoteReturns: (owner, resource) => transaction<EditorRecord[]>('readonly', (store, read, done) => {
      if (resource.collection !== 'studyNotes') { done([]); return; }
      read(store.getAllKeys(engineOwnerRange(STUDY_NOTE_RETURN_ROW, owner, resource.id)), keys => {
        const editorIds = keys.flatMap(key => Array.isArray(key) && typeof key[3] === 'string' ? [key[3]] : []);
        if (!editorIds.length) { done([]); return; }
        const records: EditorRecord[] = [];
        let remaining = editorIds.length;
        for (const editorId of editorIds) read(store.get(checkpointKey(owner, editorId)), (stored: unknown) => {
          if (stored !== undefined) try {
            const record = validateRecoveryRecord(stored, owner, editorId, resource);
            if (isResumableStudyNoteReturn(record)) records.push(record);
          } catch { /* An invalid optional witness cannot authorize a save. */ }
          if (--remaining === 0) done(records);
        });
      });
    }),
    resumeStudyNoteReturn: (expected, editorId) => transaction<void>('readwrite', (store, read, done) => {
      const { owner, checkpoint } = expected;
      const resource = checkpoint.confirmed.resource;
      if (!isResumableStudyNoteReturn(expected) || resource.collection !== 'studyNotes' || expected.editorId === editorId) { done(undefined); return; }
      read(store.get(checkpointKey(owner, editorId)), existing => {
        if (existing !== undefined) { done(undefined); return; }
        read(store.get(checkpointKey(owner, expected.editorId)), (stored: unknown) => {
          let source: EditorRecord;
          try { source = validateRecoveryRecord(stored, owner, expected.editorId, resource); }
          catch { done(undefined); return; }
          if (!isResumableStudyNoteReturn(source) || !equalValues(source, expected)) { done(undefined); return; }
          const resumed: EditorRecord = { owner, editorId, checkpoint: source.checkpoint, prepared: null, unfinalized: [] };
          writeCheckpointRecord(store, read, resumed, true, () => {
            store.delete(studyNoteReturnKey(owner, resource.id, expected.editorId));
            deleteCheckpointRecord(store, owner, expected.editorId);
            done(undefined);
          }, collect, 'defer');
        });
      });
    }),
    resumeClosedPage: (expected, editorId, resumedQuestionId) => transaction<boolean>('readwrite', (store, read, done) => {
      const { owner, checkpoint: { confirmed: { resource } } } = expected;
      read(store.get(checkpointKey(owner, editorId)), existing => {
        if (existing !== undefined || expected.editorId === editorId) { done(false); return; }
        read(store.get(checkpointKey(owner, expected.editorId)), (stored: unknown) => {
          let source: EditorRecord;
          try { source = validateRecoveryRecord(stored, owner, expected.editorId, resource); }
          catch { done(false); return; }
          if (!equalValues(source, expected)) { done(false); return; }
          const { recoveryVersion: _version, resumedQuestionId: _previous, ...page } = source;
          writeCheckpointRecord(store, read, { ...page, editorId, ...(resumedQuestionId && { resumedQuestionId }) }, true, () => {
            deleteCheckpointRecord(store, owner, expected.editorId);
            done(true);
          }, collect, 'defer');
        });
      });
    }),
    listManualChoiceCopies: async (owner, resource) => select(await list(owner, IDBKeyRange.bound(
      ['checkpoint', owner, MANUAL_CHOICE_RECOVERY_PREFIX], ['checkpoint', owner, MANUAL_CHOICE_RECOVERY_PREFIX + '\uffff']), resource), owner, resource),
    listUnreadable: async owner => {
      const records = await all(owner);
      const values = new Map(records);
      return examineRecoveryCheckpoints(records, owner).unreadable.map((id): UnreadableCheckpoint => {
        const editorId = recoveryCheckpointEditorId(owner, id);
        const draft = editorId && unreadableCheckpointDraft(values.get(id), owner, editorId);
        if (!draft) return { id };
        const title = typeof draft.title === 'string' ? draft.title.slice(0, 120) : undefined;
        return { id, title, text: JSON.stringify(draft, null, 2) };
      });
    },

    discardRecovery: (record, isCurrent) => discardRecoveryRecord<EditorRecord>(transaction, {
      owner: record.owner, key: checkpointKey(record.owner, record.editorId), expected: record,
      validate: value => validateRecoveryRecord(value, record.owner, record.editorId, record.checkpoint.confirmed.resource),
      version: value => value.recoveryVersion, references: checkpointCommitReferences, scopeId: record.editorId,
      canRemove: value => value.prepared === null && value.unfinalized.length === 0, isCurrent,
      remove: (store, current, _read, done) => {
        deleteCheckpointRecord(store, current.owner, current.editorId);
        for (const id of current.completedCommits ?? []) store.delete(commitProjectionKey(current.owner, id));
        done();
      },
    }),
    replaceClosedDraft: (expected, next) => {
      const { owner, editorId, checkpoint } = expected;
      const resource = checkpoint.confirmed.resource;
      const generation = checkpoint.confirmed.metadata?.generation;
      if (resource.collection !== 'serviceOrders'
        && !(resource.collection === 'sermons' && generation && editorId === scratchAdditionEditor(resource.id, generation))) {
        throw new Error('Unsupported checkpoint');
      }
      const frozen = validateRecoveryRecord(next, owner, editorId, resource);
      return transaction<boolean>('readwrite', (store, read, done) => {
        read(store.get(checkpointKey(owner, editorId)), raw => {
          if (!raw || !equalValues(validateRecoveryRecord(raw, owner, editorId, resource), expected)) { done(false); return; }
          writeCheckpointRecord(store, read, frozen, false, () => done(true), collect, 'defer');
        });
      });
    },
    refreshClosedActionComparison: (shown, next) => {
      const { owner, editorId, checkpoint } = shown;
      const frozen = validateRecoveryRecord(next, owner, editorId, checkpoint.confirmed.resource);
      return transaction<void>('readwrite', (store, read, done) => {
        readCommitRows(store, read, owner, requests => withClosedActionComparison(store, read, shown, requests, () => {
          writeCheckpointRecord(store, read, frozen, false, () => done(undefined), collect, 'defer');
        }));
      });
    },
    create: (record, origin) => write(record, true, origin),
    pinRecovery: record => pinRecoveryVersion(transaction, checkpointKey(record.owner, record.editorId), record,
      value => validateRecoveryRecord(value, record.owner, record.editorId, record.checkpoint.confirmed.resource)),
    read: (owner, editorId) => transaction('readonly', (store, read, done) => {
      read(store.get(checkpointKey(owner, editorId)), (record: unknown) => done(record === undefined ? undefined
        : validateRecoveryRecord(record, owner, editorId, editorResourceFromIdentity(editorId))));
    }),
    // Typing persists immediately; existing delivery/maintenance passes collect released payloads.
    put: record => write(record, false),
    settleClosed: (owner, entries) => {
      const frozen = clone(entries);
      return transaction<void>('readwrite', (store, read, done) => {
        settleCheckpointRecords(store, read, owner, frozen, () => done(undefined), collect);
      });
    },
  };
}
