import { notePlanContextKey } from '@/utils/notePlan';
import { planPointContentCells } from '@/utils/planPointMarkdown';
import { findOutlinePointLocation } from '@/utils/subPoints';

import { answerOpenings } from './planNodes';
import { answerOnScreen } from './planPointAnswer';
import { usePlanResultOriginChecks } from './usePlanResultOriginChecks';

import type { PlanPointResult } from './planPointResult.client';
import type { Sermon } from '@/models/models';
import type { PlanPointAnswer } from '@/utils/planPointMarkdown';
import type { PlanInboxItem } from '@/utils/planResultOrigin';

export function useRecoveredPlanPointResults(inboxItems: PlanInboxItem[] | undefined, localResults: Record<string, PlanPointResult>,
  sermon: Sermon | null, generatedContent: Record<string, string>,
  applied?: (pointId: string, id: string) => Record<string, string> | undefined) {
  // A generated answer goes into the point's own cell and its sub-points' cells (`planPointContentCells`), so both its
  // opening and "already on screen" are read across all of them.
  const pointOf = (pointId: string) => findOutlinePointLocation(sermon?.outline, pointId)?.outlinePoint;
  const cellsOf = (pointId: string, answer: PlanPointAnswer) => {
    const point = pointOf(pointId);
    return point ? planPointContentCells(answer, point) : { [pointId]: answer.content };
  };
  const openings = (pointId: string, answer: PlanPointAnswer) => {
    const point = pointOf(pointId);
    return point ? answerOpenings(point, generatedContent, cellsOf(pointId, answer)) : [{ [pointId]: generatedContent[pointId] ?? '' }];
  };
  const shown = (pointId: string, id: string, answer: PlanPointAnswer) =>
    Boolean(answerOnScreen(generatedContent, pointId, pointOf(pointId), answer, applied?.(pointId, id)));
  const readyInbox = (inboxItems ?? []).flatMap(item => item.state === 'ready' && item.value.mode === 'thoughts'
    ? [{ id: item.id, ...item.value }] : []);
  const byInboxId = new Map(readyInbox.map(item => [item.id, item]));
  const checkedLocal = Object.entries(localResults).flatMap(([pointId, item]) => {
    if (item.kind !== 'ready' || !item.openingKey || !item.contextKey || byInboxId.has(item.id)) return [];
    const { id, openingKey, contextKey, content, own, groups } = item;
    return [{ id, pointId, openingKey, contextKey, content, own, groups }];
  });
  const matches = usePlanResultOriginChecks(sermon ? [...readyInbox, ...checkedLocal].map(({ id, pointId, openingKey, contextKey, content, own, groups }) => {
    const [cells, ...alternatives] = openings(pointId, { content, own, groups });
    return { id, openingKey, contextKey, cells, ...(alternatives.length && { alternatives }), context: notePlanContextKey(sermon, pointId) };
  }) : []);
  const basisCheck = (id: string): 'checking' | 'changed' | undefined =>
    matches?.[id] === true ? undefined : matches?.[id] === false ? 'changed' : 'checking';
  const inboxResults: Record<string, PlanPointResult> = Object.fromEntries([...(inboxItems ?? [])].reverse().flatMap<[string, PlanPointResult]>(item => {
    const { pointId, style } = item.value;
    if (item.state === 'pending') return [[pointId, { id: item.id, style, inboxOrigin: item.value, kind: 'pending' }]];
    if (item.value.mode !== 'thoughts' || shown(pointId, item.id, item.value)) return [];
    return [[pointId, { id: item.id, style, inboxOrigin: item.value, kind: 'ready', content: item.value.content, ...(item.value.own && { own: item.value.own }), ...(item.value.groups && { groups: item.value.groups }),
      basisCheck: basisCheck(item.id) }]];
  }));
  const recoveredResults = { ...inboxResults, ...Object.fromEntries(Object.entries(localResults).map(([pointId, item]) => {
    const matching = byInboxId.get(item.id);
    if (item.kind !== 'ready') return [pointId, item];
    return [pointId, { ...item, ...(matching && { inboxOrigin: matching }),
      ...(matching || item.openingKey && item.contextKey ? { basisCheck: basisCheck(item.id) } : {}) }];
  })) };
  return { inboxResults, recoveredResults };
}
