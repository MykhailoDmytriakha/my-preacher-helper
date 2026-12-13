'use client';

import { readDraftAddress } from '@/utils/draftAddress';
import { draftKey, findDraftCopies, findDraftDocIds, readDraft, retireDraftCapture, saveDraft } from '@/utils/durableDraft';

import { CHECKPOINT_RESERVE_SLOT, type CheckpointReserveCopy, type CheckpointReserveStorage } from './checkpointReserve';
import { validateRecoveryRecord } from './recovery.client';
import { storeDraftActionTimes } from './storedActionTimes';

import type { EditorRecord } from './controller';

const keyOf = (owner: string, resourceId: string, editorId: string) => draftKey(owner, resourceId, CHECKPOINT_RESERVE_SLOT, editorId);

function copyFor(owner: string, resourceId: string, key: string, value: unknown, token?: string): CheckpointReserveCopy | undefined {
  const editorId = readDraftAddress(key)?.writerId;
  if (!token || !editorId || key !== keyOf(owner, resourceId, editorId)) return;
  let record: EditorRecord;
  try { record = validateRecoveryRecord(value, owner, editorId); } catch { return; }
  if (record.checkpoint.confirmed.resource.id !== resourceId) return;
  return { editorId, token, record, retire: () => retireDraftCapture(key, token, value) };
}

export const localCheckpointReserveStorage: CheckpointReserveStorage = {
  write: (owner, resourceId, editorId, record) => {
    const key = keyOf(owner, resourceId, editorId);
    if (!saveDraft(key, storeDraftActionTimes(record, 'checkpoint'), undefined, 'renew')) return;
    const stored = readDraft<EditorRecord>(key);
    return stored ? copyFor(owner, resourceId, key, stored.value, stored.captureToken) : undefined;
  },
  list: (owner, resourceId) => findDraftCopies(owner, resourceId, CHECKPOINT_RESERVE_SLOT).flatMap(entry =>
    copyFor(owner, resourceId, entry.key, entry.value, entry.captureToken) ?? []),
  documents: owner => findDraftDocIds(owner, CHECKPOINT_RESERVE_SLOT),
};
