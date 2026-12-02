'use client';

import { useState } from 'react';

import FormDialog, { DeleteConfirmationActions } from '@/components/ui/FormDialog';
import { DataSyncStatus } from '@/data-engine/DataSyncStatus';
import { useGroupDataDocument } from '@/hooks/useGroupDataDocument';
import { useTranslation } from '@locales/useTranslation';

/** The delete confirmation opens the same protected document editor as the detail screen. */
export function EngineDeleteGroupModal({ groupId, onClose, onDeleted }: {
  groupId: string; onClose: () => void; onDeleted: () => void;
}) {
  const { t } = useTranslation();
  const data = useGroupDataDocument(groupId);
  const [busy, setBusy] = useState(false);
  const remove = async () => {
    if (busy || data.loading) return;
    setBusy(true);
    try { await data.deleteGroupDetail(); onDeleted(); }
    catch { setBusy(false); }
  };
  return <FormDialog title={t('workspaces.groups.actions.deleteConfirmTitle')} onClose={onClose} tone="emerald">
    <div className="space-y-4">
      <p>{t('workspaces.groups.actions.deleteConfirm')} {data.group?.title}</p>
      <DataSyncStatus subject={data.document.recoveryIdentity} status={data.status} error={data.error} errorWords={data.errorWords} onRetry={data.refresh}
        onAcceptRemote={data.acceptRemote} onKeepLocal={data.keepLocal} />
      <DeleteConfirmationActions
        onCancel={onClose}
        cancelLabel={t('common.cancel')}
        onConfirm={() => { void remove(); }}
        confirmLabel={t('workspaces.groups.actions.delete')}
        confirmDisabled={busy || data.loading || !data.status?.canRemove}
      />
    </div>
  </FormDialog>;
}
