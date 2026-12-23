'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';

import { usePublishShellTitle } from '@/components/navigation/shellTitles';
import { RecordUnavailable } from '@/components/RecordUnavailable';
import { EngineCreateSermonModal } from '@/components/sermon/EngineCreateSermonModal';
import { SeriesDetailSkeleton } from '@/components/skeletons/SeriesDetailSkeleton';
import FormDialog, { DeleteConfirmationActions } from '@/components/ui/FormDialog';
import { DataCollectionStatus } from '@/data-engine/DataCollectionStatus';
import { DataSyncStatus } from '@/data-engine/DataSyncStatus';
import { DataDocumentProvider, knownCollectionRemovals, readDocumentTextComparison, submittedRecoveryRequestIds, useDataDocument, useDataForm, useMatchingSavedManualCopy, useRecoveryDiscovery } from '@/data-engine/react.client';
import { useDashboardSermons } from '@/hooks/useDashboardSermons';
import { useGroupsRead } from '@/hooks/useGroupsRead';
import { useRefusedRefresh } from '@/hooks/useRefusedRefresh';
import { useSeriesDataCollection } from '@/hooks/useSeriesDataCollection';
import { useAuth } from '@/providers/AuthProvider';
import { listReadState } from '@/utils/listReadState';
import { hydrateSeries } from '@/utils/seriesDocument';
import { useTranslation } from '@locales/useTranslation';

import { EngineEditSeriesModal, SERIES_METADATA_SELECTION } from './EngineEditSeriesModal';
import { RetainedSeriesMetadata } from './RetainedSeriesMetadata';
import { SeriesDetailView } from './SeriesDetailView';
import SeriesItemCard from './SeriesItemCard';
import { useSeriesMembershipCoverage } from './SeriesMembershipCoverage';
import { SeriesMembershipDialog, type SeriesMembershipDialogMode } from './SeriesMembershipDialog';
import { seriesTextComparison } from './seriesTextComparison';

import type { SessionCheckpoint } from '@/data-engine/session';
import type { Series, SeriesItem } from '@/models/models';

const SERIES_LABEL = 'navigation.series';

type MembershipDialog = { mode: SeriesMembershipDialogMode; member?: Pick<SeriesItem, 'type' | 'refId'>; recoveryId?: string };

/** This screen has no autosave: a deliberate conflict choice must submit its replacement. */
async function saveKeptSeries(document: Pick<ReturnType<typeof useDataDocument>, 'keepLocal' | 'save'>, compared?: SessionCheckpoint): Promise<void> {
  if (compared) await document.keepLocal(compared);
  else await document.keepLocal();
  await document.save();
}

export function EngineSeriesDetail({ seriesId }: { seriesId: string }) {
  return <DataDocumentProvider resource={{ collection: 'series', id: seriesId }} options={{ slot: 'series', autoSave: false, readOnlyCopy: true }}>
    <SeriesWorkspace seriesId={seriesId} />
  </DataDocumentProvider>;
}
function SeriesWorkspace({ seriesId }: { seriesId: string }) {
  const { t } = useTranslation(), router = useRouter(), { user } = useAuth();
  const document = useDataDocument({ collection: 'series', id: seriesId }, { autoSave: false });
  const membershipRequests = useSeriesMembershipCoverage();
  usePublishShellTitle('series', seriesId, document.data);
  const unavailable = document.presence?.kind === 'absent' || document.presence?.kind === 'deleting';
  const readOnly = document.readOnly || unavailable;
  const collection = useSeriesDataCollection(true, user?.uid ?? null);
  const sermons = useDashboardSermons(), groups = useGroupsRead(user?.uid ?? null);
  const [editing, setEditing] = useState(false), [deleting, setDeleting] = useState(false);
  const [creatingSermon, setCreatingSermon] = useState(false);
  const [membership, setMembership] = useState<MembershipDialog | null>(null);
  const metadata = useDataForm({ collection: 'series', id: seriesId }, 'series-metadata', SERIES_METADATA_SELECTION);
  const metadataReady = !metadata.loading && metadata.recoveryReady;
  const metadataRecovery = useRecoveryDiscovery({ identity: metadata.recoveryIdentity, enabled: metadataReady,
    version: JSON.stringify([editing, metadata.recoveryVersion, metadata.dirty]),
    list: async () => (await metadata.listRecoverable()).map(source => {
      const details = metadata.matchingSavedCopyDetails(source);
      return { id: source.scopeId, title: String(source.record.baseline.value?.title ?? t(SERIES_LABEL)),
        preview: source.record.stage.filter(field => field.exists && typeof field.value === 'string').map(field => String(field.value)).join('\n').slice(0, 500),
        ...(details && { closedManual: { source, ...details } }), discard: () => metadata.discardRecovery(source) };
    }),
    recover: async id => { await metadata.recover(id); setEditing(true); } });
  const metadataChoices = useMatchingSavedManualCopy(metadata.recoveryIdentity, metadataRecovery.choices, document.confirmed, document.remote,
    metadata.checkMatchingSavedCopy, metadata.keepMatchingSavedCopy);
  // The metadata panel owns a closed Save only while it can actually offer that exact choice.
  const metadataRequests = new Set(document.data && metadataReady && !readOnly && !editing
    && !metadataRecovery.loading && !metadataRecovery.error
    ? metadataRecovery.choices.flatMap(({ closedManual }) => closedManual?.source.commitReferences ?? []) : []);
  const coveredRequests = metadataRequests.size
    ? new Set([...(membershipRequests ?? []), ...metadataRequests]) : membershipRequests;
  const recovery = useRecoveryDiscovery({ identity: document.recoveryIdentity,
    enabled: !document.loading && document.status !== null,
    version: JSON.stringify([document.status?.phase, document.confirmed?.metadata?.revision, editing]),
    list: async () => (await document.listRecoverable()).map(source => ({ id: source.id,
      title: String(source.record.checkpoint.draft?.title ?? source.record.checkpoint.confirmed.value?.title ?? t(SERIES_LABEL)),
      requestIds: submittedRecoveryRequestIds(source.record),
      discard: () => document.discardRecovery(source) })),
    recover: document.recover });
  const listRead = listReadState(collection);
  const sayRefused = useRefusedRefresh(listRead);
  const checkpoint = document.state?.checkpoint;
  const reviewed = checkpoint && readDocumentTextComparison(checkpoint);
  const shown = reviewed?.complete ? reviewed.checkpoint : undefined;
  const comparison = shown ? seriesTextComparison(
    shown.conflicts.map(conflict => conflict.path), shown.draft, shown.remoteCandidate?.value ?? null,
    JSON.stringify([shown.editGeneration, shown.remoteCandidate?.metadata?.revision]),
    t) : undefined;
  const compared = comparison ? checkpoint : undefined;
  const pendingIds = Object.keys(checkpoint?.pending ?? {});
  const operationId = document.state?.result?.operationId;
  const documentChoices = recovery.choices.filter(({ requestIds }) => !requestIds.length || requestIds.some(id => !metadataRequests.has(id)));
  const deliveryCovered = !comparison && (document.status?.phase === 'refused' || document.status?.phase === 'conflict')
    && operationId && coveredRequests?.has(operationId) && pendingIds.length > 0 && pendingIds.every(id => coveredRequests.has(id));
  const sync = <DataSyncStatus comparison={editing ? undefined : comparison} subject={document.recoveryIdentity}
    status={document.status} deliveryCovered={Boolean(deliveryCovered)} error={document.error} errorWords={document.errorWords} onRetry={document.retry}
    onKeepLocal={() => saveKeptSeries(document, compared)} onAcceptRemote={() => compared ? document.acceptRemote(compared) : document.acceptRemote()}
    recoveryChoices={documentChoices} recoveryLoading={recovery.loading} recoveryError={recovery.error}
    onRecover={recovery.recover} onDiscardRecovery={recovery.discard} />;
  const retainedMetadata = unavailable && (metadata.active || metadata.dirty || metadataRecovery.choices.length > 0 || metadataRecovery.error) && <>
    <DataSyncStatus subject={metadata.recoveryIdentity} status={metadata.status} error={metadata.error} errorWords={metadata.errorWords}
      recoveryChoices={metadataChoices} recoveryLoading={metadataRecovery.loading} recoveryError={metadataRecovery.error}
      onRecover={metadataRecovery.recover} onRetry={metadata.retry} onDiscardRecovery={metadataRecovery.discard} />
    <RetainedSeriesMetadata value={metadata.data} />
  </>;
  if (!document.data) return <RecordUnavailable readNotice={{ subject: document.recoveryIdentity, relatedSubjects: [metadata.recoveryIdentity], words: document.errorWords }} presence={document.presence} checking={document.loading} pageLoading={document.loading && !retainedMetadata} loadingFallback={<SeriesDetailSkeleton />}
    onBack={() => router.push('/series')} onRetry={document.retry}>{sync}{retainedMetadata}</RecordUnavailable>;
  const base = hydrateSeries({ ...document.data, id: seriesId } as unknown as Series);
  const projected = collection.series.find(series => series.id === seriesId);
  // Presentation only. Never feed a submitted collection projection into the metadata form's ancestor.
  const series = !readOnly && projected ? { ...base, items: projected.items, sermonIds: projected.sermonIds, seriesKind: projected.seriesKind } : base;
  const removedSermons = knownCollectionRemovals(sermons.state);
  const removedGroups = knownCollectionRemovals(groups.state);
  const items = (series.items ?? [])
    .filter(item => !(item.type === 'sermon' ? removedSermons : removedGroups).has(item.refId))
    .map(item => ({ item,
      sermon: item.type === 'sermon' ? sermons.sermons.find(sermon => sermon.id === item.refId) : undefined,
      group: item.type === 'group' ? groups.groups.find(group => group.id === item.refId) : undefined }));
  const refresh = async () => {
    const [asked, listed] = await Promise.allSettled([document.retry(), collection.refreshSeries()]);
    // The series says its own refusal in its status line.
    if (asked.status === 'fulfilled' && listed.status === 'rejected') sayRefused(listed.reason);
  };
  return <SeriesDetailView readOnly={readOnly} series={series} items={items}
    sermonsRead={listReadState(sermons)} groupsRead={listReadState(groups)} onBack={() => router.push('/series')}
    onAddSermons={() => setMembership({ mode: 'sermon' })} onAddGroups={() => setMembership({ mode: 'group' })}
    onEdit={() => setEditing(true)} onDelete={() => setDeleting(true)} onRefresh={() => { void refresh(); }}
    feedback={<>{unavailable && <RecordUnavailable presence={document.presence}
      onBack={() => router.push('/series')} onRetry={document.retry} />}{sync}{retainedMetadata}
      {!readOnly && !editing && (metadata.dirty || metadataRecovery.choices.length > 0 || metadataRecovery.error) && <section className="space-y-2 rounded-lg border p-3">
        <h2 className="font-semibold">{t('workspaces.series.metadataRecovery')}</h2>
        <DataSyncStatus subject={metadata.recoveryIdentity} status={metadata.dirty ? metadata.status : null} error={metadata.error} errorWords={metadata.errorWords}
          recoveryChoices={metadataChoices} recoveryLoading={metadataRecovery.loading} recoveryError={metadataRecovery.error}
          onRecover={metadataRecovery.recover} onDiscardRecovery={metadataRecovery.discard} />
        {metadata.dirty && <button type="button" className="underline" onClick={() => setEditing(true)}>{t('workspaces.series.editSeries')}</button>}
      </section>}
      <DataCollectionStatus state={collection.state} coveredRequests={coveredRequests} />
      {listRead === 'failed' && <p role="alert">{t('dataSync.readFailed')}</p>}
    </>}
    reorderHint={<button type="button" className="underline" onClick={() => setMembership({ mode: 'reorder' })}>
      {t('workspaces.series.actions.reorder')}</button>}
    itemsContent={<div className="space-y-4">{items.map((entry, index) => <SeriesItemCard key={entry.item.id} id={entry.item.id}
      position={index + 1} resolvedItem={entry} sortable={false} onRemove={readOnly ? undefined : (type, refId) => setMembership({ mode: 'remove', member: { type, refId } })} />)}</div>}>
    {!readOnly && editing && <EngineEditSeriesModal seriesId={seriesId} onClose={() => setEditing(false)} />}
    {!readOnly && membership && <SeriesMembershipDialog key={membership.recoveryId ?? `${membership.mode}:${membership.member?.refId ?? ''}`}
      seriesId={seriesId} {...membership} onClose={() => setMembership(null)}
      onCreateSermon={() => { setMembership(null); setCreatingSermon(true); }} />}
    {!readOnly && creatingSermon && <EngineCreateSermonModal preSelectedSeriesId={seriesId} onClose={() => setCreatingSermon(false)}
      onQueued={() => setCreatingSermon(false)} />}
    {!readOnly && deleting && <DeleteSeries seriesId={seriesId} onClose={() => setDeleting(false)} onDeleted={() => router.replace('/series')} />}
  </SeriesDetailView>;
}
function DeleteSeries({ seriesId, onClose, onDeleted }: { seriesId: string; onClose: () => void; onDeleted: () => void }) {
  const { t } = useTranslation(), document = useDataDocument({ collection: 'series', id: seriesId }, { autoSave: false });
  const [busy, setBusy] = useState(false);
  const remove = async () => {
    if (busy || !document.status?.canRemove) return;
    setBusy(true);
    try { await document.remove(); onDeleted(); } catch { setBusy(false); }
  };
  return <FormDialog title={t('workspaces.series.deleteSeries')} onClose={onClose}>
    <div className="space-y-4"><p>{t('workspaces.series.deleteSeriesConfirm')}</p>
      <DataSyncStatus subject={document.recoveryIdentity} status={document.status} error={document.error} errorWords={document.errorWords} onRetry={document.retry}
        onAcceptRemote={document.acceptRemote} onKeepLocal={() => saveKeptSeries(document)} />
      <DeleteConfirmationActions
        onCancel={onClose}
        cancelLabel={t('workspaces.series.actions.cancel')}
        onConfirm={() => { void remove(); }}
        confirmLabel={t('workspaces.series.deleteSeries')}
        confirmDisabled={busy || !document.status?.canRemove}
      />
    </div>
  </FormDialog>;
}
