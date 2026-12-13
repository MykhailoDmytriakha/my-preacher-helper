'use client';

import { useCallback, useEffect, useMemo, useRef } from 'react';

import ScratchPanel from '@/components/sermon/ScratchPanel';
import { DataSyncStatus } from '@/data-engine/DataSyncStatus';
import { equalValues, scratchDraftPreview, useDataEngine, useRecoveryDiscovery, waitsForOutlineParentReview } from '@/data-engine/react.client';
import { useTranslation } from '@locales/useTranslation';

import { useScratchDataDocument } from '../hooks/useScratchDataDocument';

import type { RecoveryCheckpoint } from '@/data-engine/controller';
import type { ResourceSnapshot } from '@/data-engine/types';
import type { Thought } from '@/models/models';

interface EngineScratchWorkspaceProps {
  sermonId: string;
  isReadOnly?: boolean;
  recoveryOnly?: boolean;
  headerCopies?: readonly RecoveryCheckpoint[];
  onConfirmed?: (snapshot: ResourceSnapshot) => void;
}

/** Bind scratch interactions to the shared document lifecycle without another cache or baseline. */
export function EngineScratchWorkspace({ sermonId, isReadOnly = false, recoveryOnly = false, headerCopies, onConfirmed }: EngineScratchWorkspaceProps) {
  const { t } = useTranslation();
  const { owner } = useDataEngine();
  const scratch = useScratchDataDocument(sermonId);
  const latest = useRef(scratch); latest.current = scratch;
  const identity = useMemo(() => ({ owner, sermonId }), [owner, sermonId]);
  const scope = useRef(identity); scope.current = identity;
  const mounted = useRef(false);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const isCurrent = useCallback(() => mounted.current && scope.current === identity && Boolean(identity.owner), [identity]);
  const fallbackTitle = t('freshness.entitySermon');
  const recovery = useRecoveryDiscovery({ identity: scratch.recoveryIdentity,
    enabled: Boolean(owner) && !scratch.loading && scratch.status !== null,
    version: JSON.stringify([scratch.status?.phase, scratch.confirmed?.metadata?.revision, scratch.scratchAdditions?.editorId, scratch.discardVersion, recoveryOnly]),
    list: async () => (await latest.current.listRecoverable({ omitBorrowedSlots: ['title', 'verse'], manualChoiceCopies: 'omit' }))
      .flatMap(source => {
        const { id, record } = source;
        const scratchText = scratchDraftPreview(record);
        if (scratchText && record.editorId === latest.current.scratchAdditions?.editorId && !recoveryOnly && record.checkpoint.dirty) return [];
        if (recoveryOnly && !scratchText) return [];
        const { draft, confirmed } = record.checkpoint;
        const title = draft?.title ?? confirmed.value?.title;
        const notes = Array.isArray(draft?.scratch) ? draft.scratch : [];
        const preview = scratchText ?? notes.flatMap(note => note && typeof note === 'object' && !Array.isArray(note)
          && typeof note.text === 'string' ? [note.text] : []).join('\n').slice(0, 500);
        return [{ id, source, ...(waitsForOutlineParentReview(record.checkpoint) && { reviewSubpoint: true }),
          title: typeof title === 'string' && title.trim() ? title : fallbackTitle, ...(preview && { preview }),
          ...(scratchText && { canOpen: false }), discard: () => latest.current.discardRecovery(source) }];
      }),
    recover: id => latest.current.recover(id) });
  // A closed editor is sometimes listed by both views. Keep the header's actions only
  // when the workspace has the exact same copy and no additional action of its own.
  const choices = useMemo(() => recovery.choices.flatMap(({ source, ...choice }) => {
    const covered = !choice.reviewSubpoint && choice.canOpen !== false
      && headerCopies?.some(copy => copy.id === choice.id && equalValues(copy, source));
    return covered ? [] : [choice];
  }), [headerCopies, recovery.choices]);
  const reviewable = choices.filter(choice => choice.reviewSubpoint);
  const reviewRecoveryId = reviewable.length === 1 ? reviewable[0].id : undefined;
  const emitted = useRef<{ identity: object; fingerprint: string } | null>(null);
  const confirmed = scratch.confirmed;
  const fingerprint = JSON.stringify(confirmed);
  useEffect(() => {
    if (!isCurrent() || !confirmed || !onConfirmed || confirmed.resource.collection !== 'sermons' || confirmed.resource.id !== sermonId) return;
    if (emitted.current?.identity === identity && emitted.current.fingerprint === fingerprint) return;
    emitted.current = { identity, fingerprint };
    onConfirmed(confirmed);
  }, [identity, isCurrent, confirmed, fingerprint, onConfirmed, sermonId]);
  const deleted = Boolean(confirmed?.metadata?.deleted || (confirmed && confirmed.value === null && scratch.presence?.kind !== 'creating')
    || (scratch.remote && scratch.remote.value === null) || scratch.remote?.metadata?.deleted);

  const thoughts = scratch.data?.thoughts as unknown as Thought[] | undefined;
  const pointThoughtCount = useCallback((pointId: string) => (thoughts ?? []).filter(thought => thought.outlinePointId === pointId).length, [thoughts]);
  const phase = scratch.status?.phase;
  const canEditQueuedNotes = Boolean(scratch.state?.durable
    && (phase === 'queued' || phase === 'sending' || phase === 'unknown'));

  return <section className="space-y-4" data-testid="engine-scratch-workspace">
    {/* ONE CONFLICT, ONE QUESTION (BUG-20261006-sermon-conflict-choice-shown-twice). On the sermon page
        this workspace holds the page's own document — its provider hands every hook one editor — and the
        header, on screen in both modes, already speaks for that document's delivery: its state, its
        failure, the choice in a conflict. This block offers only what is the workspace's own — drafts
        of notes left unfinished. */}
    <DataSyncStatus subject={scratch.recoveryIdentity} status={null}
      error={scratch.retryScratchAdditions ? t('dataSync.phase.localFailure') : null} onRetry={scratch.retryScratchAdditions}
      selectSingleChoice={recoveryOnly} recoveryChoices={choices} reviewRecoveryId={reviewRecoveryId} onRecover={recovery.recover}
      recoveryLoading={recovery.loading} recoveryError={recovery.error} onDiscardRecovery={recovery.discard} />
    {recoveryOnly ? null : scratch.loading ? <p role="status">{t('common.loading')}</p> : !scratch.data ? <p>{t('common.noData')}</p> : <ScratchPanel
      sermonId={sermonId} notes={scratch.notes} outline={scratch.outline}
      addRecordedScratchNote={scratch.addRecordedScratchNote} isScratchDraft={scratch.isScratchDraft}
      addScratchNote={scratch.addScratchNote} isScratchNoteCaptured={scratch.isScratchNoteCaptured} restoreScratchNote={scratch.restoreScratchNote}
      captureScratchText={scratch.captureScratchText} updateScratchNote={scratch.updateScratchNote} deleteScratchNote={scratch.deleteScratchNote}
      placeScratchNotes={scratch.placeScratchNotes} createPointWithScratch={scratch.createPointWithScratch}
      addOutlinePoint={scratch.addOutlinePoint} addOutlineSubPoint={scratch.addOutlineSubPoint} removeOutlinePoint={scratch.removeOutlinePoint}
      renameOutlineTitle={scratch.renameOutlineTitle} removeOutlineSubPoint={scratch.removeOutlineSubPoint}
      pointThoughtCount={pointThoughtCount}
      isReviewing={scratch.isReviewing} isScratchWritePending={scratch.isWritePending} canEditQueuedNotes={canEditQueuedNotes}
      isReadOnly={isReadOnly || deleted || !owner} />}
  </section>;
}
