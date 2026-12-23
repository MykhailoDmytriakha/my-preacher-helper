import { readPlanText } from '@/utils/planText';

import type { Sermon } from '@/models/models';

/** The public document-state fields needed to prove a durable local handoff. */
export interface DurablePlanState {
  durable: boolean;
  checkpoint: {
    confirmed: { resource: { collection: string; id: string }; value?: Record<string, unknown> | null };
    draft: Record<string, unknown> | null;
    planCellDrafts?: Record<string, { text: string }>;
    pending?: Record<string, { generation: number; value: Record<string, unknown> | null }>;
  };
}

export function showPlanCellDrafts(buffered: Record<string, string>, drafts: DurablePlanState['checkpoint']['planCellDrafts']): Record<string, string> {
  return drafts ? { ...buffered, ...Object.fromEntries(Object.entries(drafts).map(([id, draft]) => [id, draft.text])) } : buffered;
}

/** The document as his last Save sent it, while the server has not answered. */
const lastSent = (checkpoint: DurablePlanState['checkpoint']) => Object.values(checkpoint.pending ?? {})
  .reduce<{ generation: number; value: Record<string, unknown> | null } | undefined>(
    (prior, intent) => !prior || intent.generation > prior.generation ? intent : prior, undefined)?.value;

/** One selected Save in the engine covers its captured words, including after a recovery. */
export function showDirtyPlanCells(buffered: Record<string, boolean>, checkpoint: DurablePlanState['checkpoint'] | undefined): Record<string, boolean> {
  if (!checkpoint?.planCellDrafts) return buffered;
  const submitted = lastSent(checkpoint)?.planText as Record<string, unknown> | undefined;
  return { ...buffered, ...Object.fromEntries(Object.entries(checkpoint.planCellDrafts).map(([id, cell]) => [id, submitted?.[id] !== cell.text])) };
}

/**
 * What his last Save left in each cell. `stored` is the text of the open document, and that one holds the words he has not
 * saved too: they are taken out here, or a text laid by the pencil would stand as the saved one.
 */
export function savedPlanCells(stored: Record<string, string>, checkpoint: DurablePlanState['checkpoint'] | undefined): Record<string, string> {
  const unsaved = Object.entries(showDirtyPlanCells({}, checkpoint)).flatMap(([id, dirty]) => dirty ? [id] : []);
  if (!checkpoint || !unsaved.length) return stored;
  const saved = readPlanText((lastSent(checkpoint) ?? checkpoint.confirmed.value) as unknown as Sermon | null | undefined);
  return { ...stored, ...Object.fromEntries(unsaved.map((id) => [id, saved[id] ?? ''])) };
}
