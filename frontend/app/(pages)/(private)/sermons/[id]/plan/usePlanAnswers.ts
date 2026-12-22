import { notePlanContextKey } from '@/utils/notePlan';
import { planPointContentCells } from '@/utils/planPointMarkdown';
import { findOutlinePointLocation } from '@/utils/subPoints';

import { answerOpenings } from './planNodes';
import { answerOnScreen } from './planPointAnswer';
import { usePlanResultOriginChecks, type PlanOriginMatch } from './usePlanResultOriginChecks';

import type { PlanPointResult } from './planPointResult.client';
import type { Sermon } from '@/models/models';
import type { PlanPointAnswer } from '@/utils/planPointMarkdown';
import type { PlanInboxItem } from '@/utils/planResultOrigin';

type Unfinished = Exclude<PlanPointResult, { kind: 'ready' }>;
/** A finished answer of a point that nobody has taken yet. */
export type PlanAnswer = PlanPointAnswer & {
  id: string;
  /** When the server took the request; absent while only this device knows the answer. */
  startedAtMs?: number;
  /** What it was asked from, against what stands now. Absent for an answer kept without its origin. */
  origin?: PlanOriginMatch;
  /** The origin is still being read: when it was asked is not known yet. */
  checking?: true;
};

/**
 * The answers of the AI that wait for each point, from this device and from the server: one answer a point — the
 * newest — and beside it the request that has none yet. An answer that is on the screen already is not waiting.
 */
export function usePlanAnswers(inboxItems: PlanInboxItem[] | undefined, localResults: Record<string, PlanPointResult>,
  sermon: Sermon | null, generatedContent: Record<string, string>) {
  const pointOf = (pointId: string) => findOutlinePointLocation(sermon?.outline, pointId)?.outlinePoint;
  // Newest first, so the first one met is the one a point shows.
  const items = [...(inboxItems ?? [])].sort((a, b) => b.startedAtMs - a.startedAtMs);
  const kept = items.flatMap(({ id, startedAtMs, state, value }) => state === 'ready' && value.mode === 'thoughts'
    ? [{ id, startedAtMs, ...value }] : []);
  const local = Object.entries(localResults).flatMap(([pointId, item]) => item.kind === 'ready' && !kept.some(({ id }) => id === item.id)
    ? [{ ...item, pointId }] : []);
  // The slot of this device holds its last request, so an answer only it knows is newer than any the server listed before.
  const waiting = new Map<string, (typeof local)[number] | (typeof kept)[number]>();
  for (const answer of [...local, ...kept]) if (!waiting.has(answer.pointId)) waiting.set(answer.pointId, answer);

  const origins = usePlanResultOriginChecks(sermon ? [...waiting.values()].flatMap((answer) => {
    const { id, pointId, openingKey, contextKey } = answer;
    if (!openingKey || !contextKey) return [];
    const point = pointOf(pointId);
    const [cells, ...alternatives] = point ? answerOpenings(point, generatedContent, planPointContentCells(answer, point))
      : [{ [pointId]: generatedContent[pointId] ?? '' }];
    return [{ id, openingKey, contextKey, cells, ...(alternatives.length && { alternatives }), context: notePlanContextKey(sermon, pointId) }];
  }) : []);

  const answers: Record<string, PlanAnswer> = Object.fromEntries([...waiting].flatMap(([pointId, answer]) => {
    if (answerOnScreen(generatedContent, pointId, pointOf(pointId), answer)) return [];
    const { id, content, own, groups } = answer;
    const origin = origins[id];
    return [[pointId, { id, content, ...(own !== undefined && { own }), ...(groups && { groups }),
      ...('startedAtMs' in answer && { startedAtMs: answer.startedAtMs }), ...(origin !== undefined && { origin }),
      ...(!origin && Boolean(answer.openingKey && answer.contextKey) && { checking: true as const }) }]];
  }));

  const pending: Record<string, Unfinished> = {};
  for (const { id, state, value } of items) {
    if (state === 'pending' && !pending[value.pointId]) pending[value.pointId] = { id, style: value.style, inboxOrigin: value, kind: 'pending' };
  }
  // The record on this device knows more of its own request than the server's list read a moment ago.
  const unfinished: Record<string, Unfinished> = { ...pending };
  for (const [pointId, item] of Object.entries(localResults)) {
    // Another request of this point is running: it is what the point waits for, whatever an earlier one left here.
    if (item.kind !== 'pending' && pending[pointId] && pending[pointId].id !== item.id) continue;
    if (item.kind === 'ready') delete unfinished[pointId];
    else unfinished[pointId] = item;
  }
  return { answers, unfinished, pending };
}
