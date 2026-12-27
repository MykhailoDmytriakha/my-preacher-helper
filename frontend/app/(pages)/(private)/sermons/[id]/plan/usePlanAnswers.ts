import { notePlanContextKey } from '@/utils/notePlan';
import { planPointContentCells } from '@/utils/planPointMarkdown';
import { findOutlinePointLocation } from '@/utils/subPoints';

import { answerOpenings } from './planNodes';
import { answerOnScreen } from './planPointAnswer';
import { usePlanResultOriginChecks, type PlanOriginMatch } from './usePlanResultOriginChecks';

import type { PlanPointResult } from './planPointResult.client';
import type { Sermon } from '@/models/models';
import type { PlanEditRound } from '@/utils/planEdits';
import type { PlanPointAnswer } from '@/utils/planPointMarkdown';
import type { PlanInboxItem } from '@/utils/planResultOrigin';

type Unfinished = Exclude<PlanPointResult, { kind: 'ready' }>;
/** A finished answer of a point that nobody has taken yet. */
export type PlanAnswer = PlanPointAnswer & {
  id: string;
  /** When the server took the request; absent while only this device knows the answer. */
  startedAtMs?: number;
  /** Its place among the answers of the point, a later one always greater; near the moment it was asked for. */
  madeAtMs?: number;
  /** What it was asked from, against what stands now. Absent for an answer kept without its origin. */
  origin?: PlanOriginMatch;
  /** The origin is still being read: when it was asked is not known yet. */
  checking?: true;
};

/** An answer that waited when a newer one was asked for: this device keeps one request a point, so the page holds it. */
/** An answer that is a round of his edits, with the cells it fills: to be kept as one, decided about or not. */
export type AnsweredEdit = { id: string; pointId: string; round: PlanEditRound; cells: Record<string, string>; madeAtMs?: number; /** Answered on this open page: nobody can have kept it yet. */ own: boolean };

export type EarlierAnswer = Extract<PlanPointResult, { kind: 'ready' }> & { pointId: string };

/**
 * The answers of the AI that wait for each point, from this device and from the server, newest first, and beside them the
 * request that has none yet. An answer that is on the screen already is not waiting: `onScreen` names it and the cells it stands in.
 */
export function usePlanAnswers(inboxItems: PlanInboxItem[] | undefined, localResults: Record<string, PlanPointResult>,
  sermon: Sermon | null, generatedContent: Record<string, string>, earlier: readonly EarlierAnswer[] = []) {
  const pointOf = (pointId: string) => findOutlinePointLocation(sermon?.outline, pointId)?.outlinePoint;
  // Newest first, so the first one met is the one a point shows.
  const items = [...(inboxItems ?? [])].sort((a, b) => b.startedAtMs - a.startedAtMs);
  const kept = items.flatMap(({ id, startedAtMs, state, value }) => state === 'ready' && value.mode === 'thoughts'
    ? [{ id, startedAtMs, ...value }] : []);
  const local = Object.entries(localResults).flatMap(([pointId, item]) => item.kind === 'ready' && !kept.some(({ id }) => id === item.id)
    ? [{ ...item, pointId }] : []);
  // The slot of this device holds its last request, so an answer only it knows is newer than any the server listed before.
  const known = new Set([...kept, ...local].map(({ id }) => id));
  const passed = [...earlier].reverse().filter(({ id }) => !known.has(id));
  const waiting = new Map<string, ((typeof local)[number] | (typeof kept)[number])[]>();
  for (const answer of [...local, ...passed, ...kept]) waiting.set(answer.pointId, [...(waiting.get(answer.pointId) ?? []), answer]);

  const origins = usePlanResultOriginChecks(sermon ? [...waiting.values()].flat().flatMap((answer) => {
    const { id, pointId, openingKey, contextKey } = answer;
    if (!openingKey || !contextKey) return [];
    const point = pointOf(pointId);
    const [cells, ...alternatives] = point ? answerOpenings(point, generatedContent, planPointContentCells(answer, point))
      : [{ [pointId]: generatedContent[pointId] ?? '' }];
    return [{ id, openingKey, contextKey, cells, ...(alternatives.length && { alternatives }), context: notePlanContextKey(sermon, pointId) }];
  }) : []);

  const edits = [...waiting.values()].flat().flatMap((answer): AnsweredEdit[] => {
    const point = pointOf(answer.pointId);
    const asked = answer.edit && ('round' in answer.edit ? answer.edit.round : answer.edit);
    if (!asked || !point) return [];
    const madeAtMs = 'startedAtMs' in answer ? answer.startedAtMs : answer.askedAtMs;
    return [{ id: answer.id, pointId: answer.pointId, round: asked, cells: planPointContentCells(answer, point), ...(madeAtMs !== undefined && { madeAtMs }), own: false }];
  });

  const answers: Record<string, PlanAnswer[]> = {};
  const onScreen: Record<string, { id: string; cells: Record<string, string> }> = {};
  for (const [pointId, own] of waiting) {
    // The clocks of this device and of the server differ; which answer came after which is known without them.
    let before = 0;
    const moments = new Map([...own].reverse().map((answer) => {
      const asked = 'startedAtMs' in answer ? answer.startedAtMs : answer.askedAtMs;
      // One kept without its moment stands after the answers before it; alone, it has none to name.
      if (asked === undefined && !before) return [answer.id, undefined] as const;
      before = Math.max(asked ?? 0, before + 1);
      return [answer.id, before] as const;
    }));
    answers[pointId] = own.flatMap((answer) => {
      const { id, content, own: ownText, groups } = answer;
      const cells = answerOnScreen(generatedContent, pointId, pointOf(pointId), answer);
      if (cells) {
        onScreen[pointId] ??= { id, cells };
        return [];
      }
      const origin = origins[id], madeAtMs = moments.get(id);
      return [{ id, content, ...(ownText !== undefined && { own: ownText }), ...(groups && { groups }),
        ...('startedAtMs' in answer && { startedAtMs: answer.startedAtMs }), ...(madeAtMs !== undefined && { madeAtMs }),
        ...(origin !== undefined && { origin }),
        ...(!origin && Boolean(answer.openingKey && answer.contextKey) && { checking: true as const }) }];
    });
  }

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
  return { answers, onScreen, unfinished, pending, edits };
}
