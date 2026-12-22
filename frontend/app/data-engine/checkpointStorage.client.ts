'use client';

import { isPreparationTextField } from '@/utils/preparationFieldValues';

import { shareNoteOpenings } from './checkpointCopy';
import { checkpointKey, protectedCheckpointReference } from './checkpointKeys';
import { readAnsweredProjections, validateCheckpointReferences } from './checkpointReferences.client';
import { orderCommitRequests } from './commits';
import { packPendingNoteText } from './pendingNoteText';
import { equalValues } from './protocol';
import { isResumableStudyNoteReturn, reconcileRecoveryRecord, recoveryCheckpointEditorId, shouldRetainCheckpoint, validateRecoveryRecord } from './recovery.client';
import { recoveryChoiceFingerprint } from './recoveryChoice';
import { recoveryOrigins } from './recoverySource';
import { retireRecoveryVersions, versionRecoveryRecord } from './recoverySource.client';
import { activeOrdinaryEditorKey, checkpointCommitReferences, collectCommitRows, commitProjectionKey, commitSnapshotKey, type CommitCollector } from './retention.client';
import { storeDraftActionTimes } from './storedActionTimes';

import type { CommitRequest } from './commits';
import type { EditorRecord, SettledCheckpoint } from './controller';
import type { StorageRead } from './storage.client';

export { checkpointKey } from './checkpointKeys';

export function deleteCheckpointRecord(store: IDBObjectStore, owner: string, editorId: string): void {
  store.delete(checkpointKey(owner, editorId));
  const reference = protectedCheckpointReference(owner, editorId);
  if (reference) store.delete(reference);
}

export const STUDY_NOTE_RETURN_ROW = 'study-note-content-return';
export const studyNoteReturnKey = (owner: string, noteId: string, editorId: string) => [STUDY_NOTE_RETURN_ROW, owner, noteId, editorId];

function deviceCheckpointRecord(record: EditorRecord) {
  const stored = shareNoteOpenings(record.checkpoint);
  const { sermonTextRetry, ...checkpoint } = stored;
  // Preserve the field name already understood by older readers of preparation drafts.
  return sermonTextRetry && isPreparationTextField(sermonTextRetry.field)
    ? { ...record, checkpoint: { ...checkpoint, preparationTextRetry: sermonTextRetry } } : { ...record, checkpoint: stored };
}

/** Reuse the same validation and retention rules inside an existing native transaction. */
export function writeCheckpointRecord(store: IDBObjectStore, read: StorageRead, record: EditorRecord,
  creating: boolean, done: () => void, collect: CommitCollector = collectCommitRows, mode: 'collect' | 'defer' | 'quiet' = 'collect'): void {
  placeCheckpointRecord(store, read, record, creating, versionRecoveryRecord, (released, uncertain) => {
    // A letter remains a local write. If it dropped the last reference, the next maintenance pass must know.
    if (mode === 'defer') {
      // A collector with bounded quiet passes rechecks unknown releases on its
      // regular sweep, just like releases by other tabs. Known releases stay eager.
      if (released || (uncertain && !collect.quiet)) collect.released?.(record.owner);
      done();
      return;
    }
    const run = !released && mode === 'quiet' ? collect.quiet ?? collect : collect;
    run(store, read, record.owner, done);
  }, mode !== 'collect');
}

/** Store the deciding copy and any later work it leaves for recovery in the same transaction. */
export function writeChoiceCheckpoints(store: IDBObjectStore, read: StorageRead, owner: string, records: EditorRecord[],
  done: () => void, collect = collectCommitRows): void {
  if (!records.length || records.some(record => record.owner !== owner)) throw new Error('Checkpoint projection owner differs from changed commits');
  const next = (index: number): void => {
    if (index === records.length) { collect(store, read, owner, done); return; }
    placeCheckpointRecord(store, read, records[index], index > 0, versionRecoveryRecord, () => next(index + 1));
  };
  next(0);
}

/** Compare the actual closed source and the durable answers used to render its on-screen versions. */
export function withClosedActionComparison(store: IDBObjectStore, read: StorageRead, shown: EditorRecord,
  requests: readonly CommitRequest[], apply: () => void): void {
  const { owner, editorId, recoveryVersion, checkpoint } = shown;
  const changed = () => Object.assign(new Error('The shown action draft changed'), { code: 'commit-changed' });
  read(store.get(activeOrdinaryEditorKey(owner, editorId)), active => {
    if (active !== undefined) throw changed();
    read(store.get(checkpointKey(owner, editorId)), raw => {
      if (!recoveryVersion || raw?.recoveryVersion !== recoveryVersion) throw changed();
      const stored = validateRecoveryRecord(raw, owner, editorId, checkpoint.confirmed.resource);
      const comparison = reconcileRecoveryRecord(stored, orderCommitRequests([...requests]));
      if (recoveryChoiceFingerprint([comparison]) !== recoveryChoiceFingerprint([shown])) throw changed();
      apply();
    });
  });
}

/**
 * What a closed editor's copy may become once its Saves were answered — what the editor itself would have written on
 * those answers while open, and nothing more: removed when nothing of the person's is left; or, when every Save in it
 * was answered and words remain, the answered Saves dropped, its words and the version a recovery may name kept.
 * A copy with a Save still on its way stays as it is.
 */
export function closedCopySettlement(stored: EditorRecord, settled: EditorRecord): 'remove' | 'clear-answered' | null {
  if (!shouldRetainCheckpoint(settled)) return 'remove';
  const answered = Object.keys(stored.checkpoint.pending).length > 0 && !Object.keys(settled.checkpoint.pending).length;
  return answered && settled.prepared === null && !settled.unfinalized.length && Boolean(stored.recoveryVersion)
    && settled.recoveryVersion === stored.recoveryVersion ? 'clear-answered' : null;
}

/**
 * Settle closed editors' copies in one native transaction with one row collection. Only the exact copy each decision
 * was read from — a copy changed since belongs to whoever changed it — and only after the accepted copies its answered
 * Saves carry were cached and released: until then an answered row is the device's only accepted copy, and an older
 * row has no separate cache hold of its own.
 */
export function settleCheckpointRecords(store: IDBObjectStore, read: StorageRead, owner: string,
  entries: readonly SettledCheckpoint[], done: () => void, collect = collectCommitRows): void {
  const next = (index: number): void => {
    if (index === entries.length) { collect(store, read, owner, done); return; }
    const skip = () => next(index + 1);
    let expected: EditorRecord, frozen: EditorRecord;
    try {
      expected = validateRecoveryRecord(entries[index].stored, owner, entries[index].stored.editorId);
      frozen = validateRecoveryRecord(entries[index].settled, owner, expected.editorId, expected.checkpoint.confirmed.resource);
    } catch { skip(); return; }
    const settlement = closedCopySettlement(expected, frozen);
    if (!settlement) { skip(); return; }
    read(store.get(checkpointKey(owner, expected.editorId)), current => {
      let unchanged = false;
      try { unchanged = current !== undefined && equalValues(validateRecoveryRecord(current, owner, expected.editorId), expected); }
      catch { /* An unreadable copy stays for its owner to see. */ }
      if (!unchanged) { skip(); return; }
      whenAcceptedCopiesReleased(store, read, owner, frozen.completedCommits ?? [], released => {
        if (!released) { skip(); return; }
        placeCheckpointRecord(store, read, frozen, false, settlement === 'remove' ? versionRecoveryRecord : record => record, skip);
      });
    });
  };
  next(0);
}

/** A row carrying an accepted copy, or one side of a transfer or a whole action, waits for its holds to be released;
 * a plain cancelled Save carries nothing to cache, and its hold is the editor's to drop. */
function whenAcceptedCopiesReleased(store: IDBObjectStore, read: StorageRead, owner: string, ids: readonly string[],
  done: (released: boolean) => void): void {
  const unique = [...new Set(ids)];
  if (!unique.length) { done(true); return; }
  let remaining = unique.length, released = true;
  const settle = () => { if (!--remaining) done(released); };
  for (const id of unique) read(store.get(['identity', owner, id]), (rowKey: IDBValidKey | undefined) => {
    if (!rowKey) { settle(); return; }
    read(store.get(rowKey), (row: CommitRequest | undefined) => {
      if (!row || (row.result?.kind !== 'acknowledged' && !row.transferredTo && !row.transferredFrom && !row.atomic)) { settle(); return; }
      let holds = 2;
      for (const key of [commitProjectionKey(owner, id), commitSnapshotKey(owner, id)]) read(store.get(key), value => {
        if (value !== undefined) released = false;
        if (!--holds) settle();
      });
    });
  });
}

/** The editor's rule for its own copy — kept while it holds the person's work, otherwise removed — without collecting rows. */
function placeCheckpointRecord(store: IDBObjectStore, read: StorageRead, record: EditorRecord,
  creating: boolean, version: (record: EditorRecord) => EditorRecord, done: (released: boolean, uncertain?: boolean) => void,
  allowQuiet = false): void {
  const frozen = validateRecoveryRecord(record, record.owner, record.editorId);
  const completed = frozen.completedCommits ?? [];
  const { resource } = frozen.checkpoint.confirmed;
  const witness = resource.collection === 'studyNotes' ? studyNoteReturnKey(frozen.owner, resource.id, frozen.editorId) : undefined;
  const references = checkpointCommitReferences(frozen);
  const key = checkpointKey(record.owner, record.editorId);
  const place = (current: EditorRecord | undefined, projections: readonly string[], refreshMarker = false, mayRelease = false) => {
    if (witness) {
      const refresh = refreshMarker || current?.checkpoint?.studyNoteContentReturn || current?.checkpoint?.studyNoteContentDraft?.noteReturn;
      if (refresh || frozen.checkpoint.studyNoteContentReturn || frozen.checkpoint.studyNoteContentDraft?.noteReturn) {
        if (isResumableStudyNoteReturn(frozen)) store.put(true, witness);
        else if (refresh) store.delete(witness);
      }
    }
    const keeps = shouldRetainCheckpoint(frozen);
    const retained = current && new Set(references);
    const released = completed.length > 0 || (!keeps && Boolean(frozen.recoveryOrigins?.length))
      || (retained !== undefined && checkpointCommitReferences(current).some(id => !retained.has(id)));
    if (keeps) {
      store.put(packPendingNoteText(storeDraftActionTimes(deviceCheckpointRecord(version(frozen)), 'checkpoint')), key);
      // An older tab can deliver a request without being able to read the protected checkpoint.
      const reference = protectedCheckpointReference(record.owner, record.editorId);
      if (reference) {
        if (references.length) store.put({ commitReferences: references }, reference);
        else store.delete(reference);
      }
    } else deleteCheckpointRecord(store, record.owner, record.editorId);
    for (const id of projections) store.delete(commitProjectionKey(record.owner, id));
    retireRecoveryVersions(store, read, keeps ? [] : recoveryOrigins(frozen.recoveryOrigins), id => {
      const editorId = recoveryCheckpointEditorId(frozen.owner, id);
      if (editorId === null || editorId === frozen.editorId) return null;
      return { key: checkpointKey(frozen.owner, editorId), remove: () => deleteCheckpointRecord(store, frozen.owner, editorId), owns: value => Boolean(validateRecoveryRecord(value,
        frozen.owner, editorId, frozen.checkpoint.confirmed.resource)) };
    }, () => done(released, mayRelease));
  };
  const validate = () => validateCheckpointReferences(store, read, record.owner, references, completed.length, coversOwner => {
    if (creating) return place(undefined, completed);
    // Receipts already trigger collection. If every live Save is still referenced,
    // there is nothing to release. Neither case needs a copy of the previous draft.
    if (witness && completed.length) return readAnsweredProjections(store, read, frozen.owner, completed, ids => place(undefined, ids, true));
    if (witness && coversOwner) return read(store.getKey(witness), existing => place(undefined, completed, existing !== undefined));
    // A mixed queue cannot prove that no hold was dropped. A later sweep can
    // check this without cloning the previous note on every letter and pause.
    if (witness && allowQuiet && references.length >= 12) return read(store.getKey(witness), existing =>
      place(undefined, completed, existing !== undefined, true));
    read(store.get(key), current => place(current, completed));
  });
  if (!creating) return validate();
  read(store.get(key), current => {
    if (current !== undefined) throw new Error('Recovery target already exists');
    validate();
  });
}
