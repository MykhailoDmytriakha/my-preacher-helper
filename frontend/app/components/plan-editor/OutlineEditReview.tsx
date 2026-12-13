'use client';

import { createContext, useContext, type ContextType, type PropsWithChildren } from 'react';

import { DataSyncStatus } from '@/data-engine/DataSyncStatus';
import { readOutlineNoteConflict, readOutlineTitleComparison, readSermonOutlineReview, readSermonPointMoveRecovery, useRecoveryDiscovery } from '@/data-engine/react.client';
import { outlinePointText, SECTION_KEYS } from '@/utils/outlineDnd';
import { sortSubPointsByPosition } from '@/utils/subPoints';
import { getSectionLabel } from '@lib/sections';
import { useTranslation } from '@locales/useTranslation';

import { outlinePointPlacementWords } from './outlinePointPlacementWords';

import type { useDataDocument } from '@/data-engine/react.client';
import type { SermonOutline } from '@/models/models';
import type { TFunction } from 'i18next';

type OutlineDocument = Pick<ReturnType<typeof useDataDocument>, 'state' | 'status' | 'confirmed' | 'recoveryIdentity' | 'outlineReviewVersion'
  | 'listRecoverable' | 'recover' | 'discardRecovery' | 'keepLocal' | 'acceptRemote'>;

const hasUnsettledSave = (document: OutlineDocument) => Boolean(Object.keys(document.state?.checkpoint.pending ?? {}).length);

function useSavedOutlineChoices(document: OutlineDocument, enabled: boolean) {
  const { t } = useTranslation();
  return useRecoveryDiscovery({
    identity: document.recoveryIdentity,
    enabled: enabled && Boolean(document.state?.durable && (document.status?.phase === 'saved' || hasUnsettledSave(document))),
    version: JSON.stringify([document.confirmed?.metadata, document.outlineReviewVersion, document.status?.phase === 'saved']),
    list: async () => (await document.listRecoverable()).flatMap(source => {
      const title = readOutlineTitleComparison(source.record.checkpoint);
      const note = readOutlineNoteConflict(source.record.checkpoint);
      const outline = readSermonOutlineReview(source.record.checkpoint);
      const move = readSermonPointMoveRecovery(source.record.checkpoint);
      if (!title && !note && !outline && !move) return [];
      const position = (source.record.retainedManualChoice?.outlinePointPlacement ?? source.record.checkpoint.outlinePointPlacementRetry)?.placement;
      const label = t(title || outline?.heldTitle ? 'legacyRecovery.field.title' : note ? 'planEditor.note.label'
        : move ? 'planEditor.recoveredPointPosition' : 'structure.planQuestion.plan');
      const name = move?.mine && position
        ? [label, outlinePointText(move.mine, position.pointId), outlinePointPlacementWords(position.destination, move.mine, t)].filter(Boolean).join(' · ')
        : label;
      return [{ id: source.id, title: name,
        preview: title?.mine ?? outline?.heldTitle?.mine ?? note?.mine ?? outlineWords(outline?.mine ?? move?.mine ?? null, t), wholeOutline: Boolean(outline || move),
        discard: () => document.discardRecovery(source) }];
    }),
    recover: document.recover,
  });
}

/** A plan as words, section by section — the way a comparison of two plans shows each side. */
export function outlineWords(outline: SermonOutline | null, t: TFunction): string {
  const empty = t('dataSync.emptyField');
  return (outline && SECTION_KEYS.flatMap(section => {
    const points = outline[section] ?? [];
    return points.length ? [getSectionLabel(t, section), ...points.flatMap((point, index) =>
      [`${index + 1}. ${point.text || empty}`, ...(point.note ? ['  ' + point.note] : []),
        // In the order the boards show them: by position, not by where they happen to lie in the stored list.
        ...sortSubPointsByPosition(point.subPoints).map(sub => '  ↳ ' + (sub.text || empty) + (sub.note ? '\n     ' + sub.note : ''))]), ''] : [];
  }).join('\n').trimEnd()) || t('plan.draftRecoveryEmpty');
}

const ReviewContext = createContext<{ document: OutlineDocument; enabled: boolean;
  saved: ReturnType<typeof useSavedOutlineChoices> } | null>(null);

export function OutlineEditReviewProvider({ document, enabled, showActiveOutline, children }: PropsWithChildren<{
  document: OutlineDocument;
  enabled: boolean;
  showActiveOutline: boolean;
}>) {
  const saved = useSavedOutlineChoices(document, enabled);
  return <ReviewContext.Provider value={{ document, enabled, saved }}>
    <OutlineEditReview includeActiveOutline={showActiveOutline} className="mx-3 mt-3" />
    {children}
  </ReviewContext.Provider>;
}

function waitsToReview(context: NonNullable<ContextType<typeof ReviewContext>>) {
  return hasUnsettledSave(context.document) && context.saved.choices.some(choice => choice.wholeOutline);
}

function OutlineEditReview({ includeActiveOutline, className }: {
  includeActiveOutline?: boolean;
  className?: string;
}) {
  const { t } = useTranslation();
  const context = useContext(ReviewContext);
  if (!context?.enabled) return null;
  const { document, saved } = context;
  const checkpoint = document.state?.checkpoint;
  const outline = includeActiveOutline && checkpoint ? readSermonOutlineReview(checkpoint) : undefined;
  const move = includeActiveOutline && checkpoint ? readSermonPointMoveRecovery(checkpoint) : undefined;
  const comparison = outline ? {
    identity: outline.identity, title: t(outline.heldTitle ? 'legacyRecovery.field.title' : 'structure.planQuestion.plan'), valueKind: 'field' as const, scopedChoice: true as const,
    description: outline.requiresWholeChoice ? t('planEditor.wholeStructureDescription') : undefined,
    mine: outline.heldTitle?.mine ?? outlineWords(outline.mine, t), stored: outline.heldTitle?.stored ?? outlineWords(outline.stored, t),
    keepMineDisabled: !outline.canKeep,
    ...(outline.requiresWholeChoice && { actions: { local: t('planEditor.useWholeLocalStructure'), stored: t('dataSync.useStoredVersion') } }),
  } : move ? {
    identity: move.identity, title: t('planEditor.recoveredPointPosition'), valueKind: 'field' as const, scopedChoice: true as const,
    description: t(move.canSave ? 'planEditor.pointMoveReady' : 'planEditor.pointMoveNeedsReview'),
    mine: outlineWords(move.mine, t), stored: outlineWords(move.stored, t),
    keepMineDisabled: !move.canSave,
    actions: { local: t('planEditor.savePointPosition'), stored: t('planEditor.keepStoredPointOrder') },
  } : undefined;
  const status = (outline || move) && document.status ? { ...document.status, phase: 'conflict' as const,
    canKeepLocal: outline ? true : Boolean(move?.canUseStored), canAcceptRemote: outline ? true : Boolean(move?.canUseStored) } : document.status;
  const choices = document.status?.phase === 'saved' ? saved.choices : [];
  if (!comparison && !choices.length && !saved.error) {
    if (includeActiveOutline && waitsToReview(context)) {
      return <p role="status" className={`text-sm text-gray-600 dark:text-gray-300 ${className ?? ''}`}>{t('planEditor.outlineReviewWaiting')}</p>;
    }
    return null;
  }
  const choose = async (side: 'local' | 'stored') => {
    if (side === 'local') await document.keepLocal(checkpoint);
    else await document.acceptRemote(checkpoint);
  };
  return <DataSyncStatus subject={document.recoveryIdentity} status={comparison ? status : null}
    className={className} comparison={comparison}
    onKeepLocal={comparison ? () => choose('local') : undefined} onAcceptRemote={comparison ? () => choose('stored') : undefined}
    recoveryChoices={choices} reviewRecoveryId={choices.length === 1 ? choices[0].id : undefined}
    recoveryError={saved.error} recoveryLoading={saved.loading} onRecover={saved.recover} onDiscardRecovery={saved.discard} />;
}
