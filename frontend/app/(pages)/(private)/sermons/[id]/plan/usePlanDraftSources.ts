import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { clearDraftIfMatches, draftKey, readDraft, saveDraft } from '@/utils/durableDraft';

import { planNodesForPoint } from './planNodes';

import type { PlanOrphanCell } from './planDraftTypes';
import type { PlanRecovery } from './PlanModeStatus';
import type { PlanOfferSource } from './planVersions';
import type usePlanTextDraft from './usePlanTextDraft';
import type { SermonOutline } from '@/models/models';

type KeptDraft = PlanRecovery['drafts'][number];
/** Cells the person has answered for in a kept draft that still holds others: a draft leaves the device only whole. */
const ANSWERS = 'plan-draft-answers';

/** The point every cell of the plan stands in: its own cell and each of its sub-points'. */
function pointsOfCells(outline: SermonOutline | null | undefined): Map<string, string> {
  const points = new Map<string, string>();
  for (const point of [...(outline?.introduction ?? []), ...(outline?.main ?? []), ...(outline?.conclusion ?? [])]) {
    for (const node of planNodesForPoint(point)) if (!points.has(node.id)) points.set(node.id, point.id);
  }
  return points;
}

/**
 * Words of the plan that stayed on this device without a save, each as a text of its own point (`planVersions.ts`):
 * the drafts the document's editor kept, and the copies older versions of the app left beside them.
 */
export function usePlanDraftSources({ owner, sermonId, outline, confirmed, recovery, legacy, enabled }: {
  owner: string | null | undefined;
  sermonId: string;
  outline: SermonOutline | null | undefined;
  /** The text the server is known to hold. */
  confirmed: Readonly<Record<string, string>> | undefined;
  recovery: PlanRecovery;
  legacy: ReturnType<typeof usePlanTextDraft>;
  /** Off on a copy for reading: the words wait where they are. */
  enabled: boolean;
}): { sources: PlanOfferSource[]; orphaned: PlanOrphanCell[] } {
  const points = useMemo(() => pointsOfCells(outline), [outline]);
  const answered = useRef(new Map<string, readonly string[]>());
  const [, redraw] = useState(0);
  const markOf = useCallback((draft: KeptDraft) => draftKey(owner ?? '', sermonId, ANSWERS, draft.id), [owner, sermonId]);
  const answersFor = useCallback((draft: KeptDraft) => answered.current.get(draft.id)
    ?? (owner ? readDraft<string[]>(markOf(draft))?.value : undefined) ?? [], [markOf, owner]);

  const retire = useCallback(async (draft: KeptDraft, nodeIds: readonly string[]) => {
    const done = [...new Set([...answersFor(draft), ...nodeIds])];
    const stored = [...answersFor(draft)];
    answered.current.set(draft.id, done);
    redraw((version) => version + 1);
    const left = draft.sketch || Object.entries(draft.cells).some(([id, { text }]) => !done.includes(id)
      && (points.has(id) ? text !== (confirmed?.[id] ?? '') : text.trim() !== ''));
    if (!left) {
      try {
        await draft.discard();
        if (stored.length) clearDraftIfMatches(markOf(draft), stored);
        return;
      } catch { /* A save of these words is on its way, or another tab holds them: the answer is remembered beside them. */ }
    }
    saveDraft(markOf(draft), done);
  }, [answersFor, confirmed, markOf, points]);

  // Words the plan already holds are nobody's question: the copy of them goes by itself.
  const settled = useRef(new Set<string>());
  useEffect(() => {
    if (!enabled || !confirmed) return;
    for (const draft of recovery.drafts) {
      const ids = Object.keys(draft.cells);
      if (draft.sketch || settled.current.has(draft.id) || !ids.every((id) => points.has(id) && draft.cells[id].text === (confirmed[id] ?? ''))) continue;
      settled.current.add(draft.id);
      void draft.discard().catch(() => undefined);
    }
  }, [confirmed, enabled, points, recovery.drafts]);

  if (!enabled) return { sources: [], orphaned: [] };
  const sources: PlanOfferSource[] = [];
  const orphaned: PlanOrphanCell[] = [...legacy.orphaned];
  for (const draft of recovery.drafts) {
    const done = answersFor(draft);
    const byPoint = new Map<string, [string, KeptDraft['cells'][string]][]>();
    for (const [id, cell] of Object.entries(draft.cells)) {
      if (done.includes(id)) continue;
      const pointId = points.get(id);
      if (pointId) byPoint.set(pointId, [...(byPoint.get(pointId) ?? []), [id, cell]]);
      else if (cell.text.trim()) orphaned.push({ id, text: cell.text, copyKey: JSON.stringify([draft.id, id]), discard: () => retire(draft, [id]) });
    }
    for (const [pointId, cells] of byPoint) sources.push({
      id: JSON.stringify([draft.id, pointId]), pointId, kind: 'device',
      cells: Object.fromEntries(cells.map(([id, { text }]) => [id, text])),
      openings: Object.fromEntries(cells.flatMap(([id, { opening, unverified }]) => unverified ? [] : [[id, opening]])),
      times: Object.fromEntries(cells.map(([id, { time }]) => [id, time])),
      retire: (nodeIds) => void retire(draft, nodeIds),
    });
  }
  for (const copy of legacy.copies) {
    const pointId = points.get(copy.id);
    const { base } = copy.sourceRecord;
    if (pointId) sources.push({ id: copy.key, pointId, kind: 'device', cells: { [copy.id]: copy.text },
      ...(typeof base === 'string' && { openings: { [copy.id]: base } }), retire: () => legacy.accept([copy]) });
  }
  return { sources, orphaned };
}
