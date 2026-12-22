import { planModeComparison } from '@/components/sermon/planModeComparison';
import { sermonConflictComparison } from '@/components/sermon/sermonConflictComparison';
import { DocumentFieldHistory } from '@/components/ui/DocumentFieldHistory';
import { DataSyncStatus } from '@/data-engine/DataSyncStatus';
import { isSermonPlanMode, readSermonOutlineReview, sermonSketchRecovery, useDataEngine, useRecoveryDiscovery } from '@/data-engine/react.client';
import { PAGE_SIDE } from '@/utils/phoneWidth';
import { useTranslation } from '@locales/useTranslation';

import { usePlanWriter } from './planWriter';

import type { useDataDocument } from '@/data-engine/react.client';

type SermonDocument = ReturnType<typeof useDataDocument>;

export function usePlanRecovery(document: SermonDocument) {
  const phase = document.status?.phase;
  const canRecover = !document.readOnly && Boolean(document.state?.durable && phase === 'saved');
  const recovery = useRecoveryDiscovery({
    identity: document.recoveryIdentity,
    enabled: Boolean(document.recoveryIdentity) && !document.loading,
    version: JSON.stringify([document.confirmed?.metadata?.generation, document.confirmed?.metadata?.revision, canRecover]),
    list: async () => (await document.listRecoverable()).filter(source =>
      source.record.checkpoint.planCellDrafts || sermonSketchRecovery(source.record) !== undefined),
    recover: document.recover,
  });
  /** Every kept draft of the plan's text, whole: which point each cell belongs to is the screen's matter (`usePlanDraftSources`). */
  const drafts = recovery.choices.flatMap(source => {
    const cells = source.record.checkpoint.planCellDrafts;
    if (!cells || !Object.keys(cells).length) return [];
    return [{ id: JSON.stringify([source.id, source.record.recoveryVersion]), cells, sketch: sermonSketchRecovery(source.record) !== undefined,
      discard: async () => {
        try { await document.discardRecovery(source); }
        finally { await recovery.refresh(); }
      } }];
  });
  const retainOrphan = async (nodeId: string, text: string) => {
    if (!await document.retainPlanCellAlternative(nodeId, text)) return false;
    await recovery.refresh();
    return true;
  };
  return { ...recovery, canRecover, drafts, retainOrphan };
}

export type PlanRecovery = ReturnType<typeof usePlanRecovery>;

export function PlanModeStatus({ document, recovery }: { document: SermonDocument; recovery: PlanRecovery }) {
  const { t, language } = useTranslation();
  const checkpoint = document.state?.checkpoint;
  // OutlineEditReview already owns both buttons for this comparison.
  if (document.readOnly || (checkpoint?.conflicts.length && readSermonOutlineReview(checkpoint))) return null;
  const comparison = checkpoint && (sermonConflictComparison(checkpoint, t, language, (side, titles) =>
    side === 'local' ? document.keepLocal(checkpoint, titles) : document.acceptRemote(checkpoint, titles)) ?? planModeComparison(checkpoint, t));
  const keepLocal = async () => {
    const cells = checkpoint?.conflicts.flatMap(({ path }) =>
      path[0] === 'planText' && path.length === 2 && checkpoint.planCellDrafts?.[path[1]] ? [path[1]] : []);
    await document.keepLocal(comparison ? checkpoint : undefined);
    if (cells?.length) await document.savePlanCells(cells);
  };
  return <div className={`${PAGE_SIDE[4]} pt-4 empty:hidden`}><DataSyncStatus subject={document.recoveryIdentity}
    status={document.status} error={document.error} errorWords={document.errorWords} onRetry={document.retry}
    comparison={comparison} onKeepLocal={keepLocal}
    onAcceptRemote={() => document.acceptRemote(comparison ? checkpoint : undefined)}
    recoveryChoices={recovery.canRecover ? recovery.choices.flatMap(source => {
      const sketch = sermonSketchRecovery(source.record);
      return !sketch ? [] : [{ id: source.id, title: t(sketch.titleKey), preview: sketch.text,
        discard: () => document.discardRecovery(source) }];
    }) : []}
    onRecover={id => {
      const source = recovery.choices.find(choice => choice.id === id);
      return source && document.recover(id, source.discardRecord ?? source.record);
    }}
    onDiscardRecovery={recovery.discard}
    recoveryLoading={recovery.loading} recoveryError={recovery.canRecover ? recovery.error : null} /></div>;
}

export function PlanModeHistory({ document, sermonId }: { document: SermonDocument; sermonId: string }) {
  const { owner } = useDataEngine();
  const writer = usePlanWriter();
  const generation = document.confirmed?.metadata?.generation;
  if (document.readOnly || !owner || !generation) return null;
  const current = document.data?.planMode;
  return <DocumentFieldHistory key={generation} current={isSermonPlanMode(current) ? current : null}
    disabled={Boolean(document.status?.canKeepLocal)}
    session={{ owner, sermonId, generation, field: 'plan-mode', restore: mode => {
      if (!isSermonPlanMode(mode)) throw new Error('Invalid plan mode');
      return writer.savePlanMode(sermonId, mode);
    } }} />;
}
