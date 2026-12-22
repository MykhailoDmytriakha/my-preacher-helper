import { useCallback, useEffect, useMemo, useState } from 'react';

import { readSavedPlanCellTimes } from '@/data-engine/react.client';

import { arrangePointOffers, cellsAskingForTime, type PlanOfferSource, type PointOffers } from './planOffers';

import type { ActionTime } from '@/data-engine/actionClock';

/** When the saved words of a cell were written, as the document of that revision says: words that come back come back later. */
type KnownTime = { text: string; revision: number | undefined; time: ActionTime | null };

/** What every point shows of the texts that are not in the plan, and which of them the person has opened. */
export function usePlanPointOffers({ sermonId, revision, sources, saved, visible, cellsOf, isWriting, isUnsaved }: {
  sermonId: string;
  /** Of the document the server is known to hold: a moment it did not know may be known in the next one. */
  revision: number | undefined;
  sources: readonly PlanOfferSource[];
  saved: Readonly<Record<string, string>>;
  visible: Readonly<Record<string, string>>;
  cellsOf: (pointId: string) => string[];
  isWriting: (pointId: string) => boolean;
  isUnsaved: (nodeId: string) => boolean;
}): { offers: Record<string, PointOffers>; opened: Readonly<Record<string, string | undefined>>; show: (pointId: string, offerId?: string) => void } {
  const [opened, setOpened] = useState<Record<string, string | undefined>>({});
  const show = useCallback((pointId: string, offerId?: string) => setOpened((previous) => ({ ...previous, [pointId]: offerId })), []);

  // When the saved words were written is asked for only where it decides: the document is not read for anything else.
  const [times, setTimes] = useState<Record<string, KnownTime>>({});
  const timeOf = (nodeId: string): KnownTime | undefined => (times[nodeId]?.text === (saved[nodeId] ?? '') ? times[nodeId] : undefined);
  const asking = new Map(sources.map((source) => [source, cellsAskingForTime(source, saved)]));
  const signature = JSON.stringify([sermonId, revision ?? null, [...new Set([...asking.values()].flat())]
    .filter((id) => { const known = timeOf(id); return !known || known.revision !== revision; }).sort().map((id) => [id, saved[id] ?? ''])]);
  useEffect(() => {
    const [id, at, cells] = JSON.parse(signature) as [string, number | null, [string, string][]];
    if (!cells.length) return;
    let active = true;
    void readSavedPlanCellTimes(id, Object.fromEntries(cells)).catch((): Record<string, null> => ({})).then((found) => {
      if (active) setTimes((previous) => ({ ...previous, ...Object.fromEntries(cells.map(([nodeId, text]) => [nodeId, { text, revision: at ?? undefined, time: found[nodeId] ?? null }])) }));
    });
    return () => { active = false; };
  }, [signature]);

  const byPoint = new Map<string, PlanOfferSource[]>();
  // Neither a text whose place in time is still being read is shown for a moment as a question, nor one whose point the
  // screen has not filled with the saved words yet: it would stand there as if there were nothing to compare it with.
  const ready = (source: PlanOfferSource) => asking.get(source)!.every(timeOf)
    && Object.keys(source.cells).every((id) => !saved[id] || id in visible);
  for (const source of sources) if (ready(source)) byPoint.set(source.pointId, [...(byPoint.get(source.pointId) ?? []), source]);
  const offers = Object.fromEntries([...byPoint].map(([pointId, own]) => {
    const cells = [...new Set([...cellsOf(pointId), ...own.flatMap((source) => Object.keys(source.cells))])];
    return [pointId, arrangePointOffers(own, {
      visible, saved,
      savedTimes: Object.fromEntries(cells.map((id) => [id, timeOf(id)?.time])),
      writing: isWriting(pointId), unsaved: cells.some(isUnsaved), opened: opened[pointId],
    })];
  }));
  return useMemo(() => ({ offers, opened, show }), [offers, opened, show]);
}
