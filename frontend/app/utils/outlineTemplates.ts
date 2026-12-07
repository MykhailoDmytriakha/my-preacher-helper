import { newClientId } from '@/utils/clientId';
import { SECTION_KEYS } from '@/utils/outlineDnd';
import { lockedOutlinePointIds } from '@/utils/outlineLocks';
import { readPlanText } from '@/utils/planTextStorage';
import { outlineOrEmpty } from '@/utils/scratchPlacement';
import { sortSubPointsByPosition } from '@/utils/subPoints';

import type { OutlinePoint, Sermon, SermonOutline, SubPoint } from '@/models/models';

/**
 * A PLAN TEMPLATE AND A SERMON'S PLAN — the one place that turns one into the other.
 *
 * A template is a named skeleton: the points and sub-points of the three sections, without thoughts. Applied to
 * a sermon, its points become new points of that sermon: each gets a fresh id, so applying a template twice gives
 * two sets and nothing collides. Saved from a sermon, a template takes the titles and leaves the reminders, which
 * are personal to the sermon.
 *
 * A lock pins the place (`outlineLocks.ts`): whatever replaces or clears the plan leaves the locked points where
 * they stand, in their order. A screen that asked the person first also leaves the points it did not ask about —
 * the ones that appeared after the question. Both are the points that `stay`. The screens that offer these
 * commands ask here, so the rule is written once.
 */
type Plan = SermonOutline | null | undefined;

const eachSection = (of: (section: (typeof SECTION_KEYS)[number]) => OutlinePoint[]): SermonOutline =>
  ({ introduction: of('introduction'), main: of('main'), conclusion: of('conclusion') });

/** The points of a plan; sub-points are not counted, as the plan's own headers do not count them. */
export const countOutlinePoints = (outline: Plan): number =>
  SECTION_KEYS.reduce((sum, section) => sum + (outline?.[section]?.length ?? 0), 0);

/** A template's points as new points of a sermon: fresh ids, sub-points in the order they are shown and evenly spaced, no reminders. */
function pointsFromTemplate(points: readonly OutlinePoint[] | undefined): OutlinePoint[] {
  return (points ?? []).map((point): OutlinePoint => ({
    id: newClientId(),
    text: point.text,
    ...(point.isReviewed !== undefined ? { isReviewed: point.isReviewed } : {}),
    ...(point.subPoints?.length ? {
      subPoints: sortSubPointsByPosition(point.subPoints).map((sub, index): SubPoint => ({ id: newClientId(), text: sub.text, position: (index + 1) * 1000 })),
    } : {}),
  }));
}

/**
 * The plan after a template is applied. `append` puts the template's points after what each section holds;
 * `replace` puts them in place of every point that does not stay — the ones that stay come first, in their order.
 */
export function outlineWithTemplate(outline: Plan, template: Plan, mode: 'replace' | 'append', stay: ReadonlySet<string>): SermonOutline {
  const current = outlineOrEmpty(outline ?? undefined);
  return eachSection(section => [
    ...(mode === 'append' ? current[section] : current[section].filter(point => stay.has(point.id))),
    ...pointsFromTemplate(template?.[section]),
  ]);
}

/** The plan cleared: only the points that stay are left. */
export function outlineCleared(outline: Plan, stay: ReadonlySet<string>): SermonOutline {
  const current = outlineOrEmpty(outline ?? undefined);
  return eachSection(section => current[section].filter(point => stay.has(point.id)));
}

/**
 * The points that stay when a command the person agreed to runs on the sermon as it is at that moment: the ones
 * locked now, and the ones the question did not name (`agreed` are the points it said would leave).
 */
export function pointsThatStay(sermon: Pick<Sermon, 'outline' | 'thoughts'>, agreed: ReadonlySet<string>): Set<string> {
  const stay = lockedOutlinePointIds(sermon.thoughts ?? []);
  for (const section of SECTION_KEYS) for (const point of sermon.outline?.[section] ?? []) if (!agreed.has(point.id)) stay.add(point.id);
  return stay;
}

/** A sermon's plan as a template: the titles of its points and sub-points. The reminders stay with the sermon. */
export function templateFromOutline(outline: Plan): SermonOutline {
  return eachSection(section => (outline?.[section] ?? []).map((point): OutlinePoint => ({
    id: point.id,
    text: point.text,
    ...(point.isReviewed !== undefined ? { isReviewed: point.isReviewed } : {}),
    ...(point.subPoints?.length ? { subPoints: point.subPoints.map(sub => ({ id: sub.id, text: sub.text, position: sub.position })) } : {}),
  })));
}

export interface PlanReplacementCost {
  /** The points that would leave. */
  leaving: string[];
  points: number;
  /** The thoughts that lie under them: they stay in their sections, without a point. */
  thoughts: number;
  /** How many of the leaving points have plan text written under them or under a sub-point: it leaves with them. */
  written: number;
  /** The locked points, which stay. */
  locked: number;
}

/** What replacing or clearing takes from the plan, for the warning asked first. */
export function planReplacementCost(sermon: Pick<Sermon, 'outline' | 'thoughts' | 'planText' | 'plan' | 'draft'>): PlanReplacementCost {
  const lockedIds = lockedOutlinePointIds(sermon.thoughts ?? []);
  const all = SECTION_KEYS.flatMap(section => sermon.outline?.[section] ?? []);
  const leaving = all.filter(point => !lockedIds.has(point.id));
  const ids = new Set(leaving.map(point => point.id)), text = readPlanText(sermon as Sermon);
  return {
    leaving: [...ids],
    points: leaving.length,
    thoughts: (sermon.thoughts ?? []).filter(thought => Boolean(thought.outlinePointId) && ids.has(thought.outlinePointId!)).length,
    written: leaving.filter(point => [point.id, ...(point.subPoints ?? []).map(sub => sub.id)].some(id => text[id]?.trim())).length,
    locked: all.length - leaving.length,
  };
}
