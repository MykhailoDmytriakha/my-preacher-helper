import { z } from 'zod';

/** An edit is dictated: longer than this is a new thought, not an edit. */
export const PLAN_EDIT_LIMIT = 4000;
/** The edits that go to the model; earlier ones are in the plan already. */
export const PLAN_EDIT_CHAIN = 100;

const cells = z.record(z.string().max(50_000));

/**
 * One round of edits («круг»): what he said, and the plan it was said over. Travels with its answer until the round is
 * kept (`planEdits` in the data engine): the answer may come to another device after he has left this one.
 */
export const planEditRound = z.object({
  text: z.string().trim().min(1).max(PLAN_EDIT_LIMIT),
  /** The place of the round among the rounds of its point. */
  rank: z.number().int().positive(),
  /** The round whose plan he was looking at; absent for the plan before any edit. */
  parent: z.string().min(1).optional(),
  /** The plan he was looking at, when no round holds it: before the first edit, or changed by hand since. */
  base: cells.optional(),
});
export type PlanEditRound = z.infer<typeof planEditRound>;

/** What the model is asked: the plan on the screen, the edits that led to it in their order, and the new one. */
export const planEditRequest = z.object({
  round: planEditRound,
  cells,
  earlier: z.array(z.string().min(1).max(PLAN_EDIT_LIMIT)).max(PLAN_EDIT_CHAIN),
});
export type PlanEditRequest = z.infer<typeof planEditRequest>;

/** A kept round: the edit and the plan it gave. */
export type PlanEdit = PlanEditRound & { id: string; sermonId: string; pointId: string; cells: Record<string, string>; createdAt: string };

const newest = (a: PlanEdit, b: PlanEdit) => a.rank - b.rank || a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id);
export const editsOfPoint = (edits: readonly PlanEdit[], pointId: string): PlanEdit[] => edits.filter((edit) => edit.pointId === pointId).sort(newest);

/**
 * THE EDITS THAT LED TO THE PLAN HE LOOKS AT, in their order. He may go back to the plan of the first round and lead it
 * elsewhere: the edits of the road he has left are not told to the model, or it would bring them back.
 */
export function editsBehind(edits: readonly PlanEdit[], id: string | undefined): PlanEdit[] {
  const byId = new Map(edits.map((edit) => [edit.id, edit]));
  const road: PlanEdit[] = [];
  for (let at = id ? byId.get(id) : undefined; at && !road.includes(at); at = at.parent ? byId.get(at.parent) : undefined) road.unshift(at);
  return road;
}
