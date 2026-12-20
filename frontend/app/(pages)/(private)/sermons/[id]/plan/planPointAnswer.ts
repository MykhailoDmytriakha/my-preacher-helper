import { planPointContentCells } from '@/utils/planPointMarkdown';

import { showsPlanWords } from './useConfirmedPlanResultClosure';

import type { SermonPoint } from '@/models/models';
import type { PlanPointAnswer } from '@/utils/planPointMarkdown';
import type { PlanInboxItem } from '@/utils/planResultOrigin';

type Cells = Record<string, string>;

/** An answer applied on this screen, with the cells it went into. */
export type AppliedAnswer = { id: string; answer: PlanPointAnswer; cells: Cells; scope: symbol };

/**
 * The cells in which a generated answer is on screen, or undefined when it is not: the cells it went into when it was
 * applied here; else laid out by the point's sub-points (`planPointContentCells`) — a structure changed since may lay
 * it out otherwise, which is why the applied cells come first; else whole in the point's own cell, as an app before
 * 2026-12-01 left it. "On screen" is what holds back a second offer of it and what a save that carries it closes.
 */
export function answerOnScreen(visible: Cells, pointId: string, point: SermonPoint | undefined, answer: PlanPointAnswer,
  applied?: Cells): Cells | undefined {
  const candidates = [applied, point ? planPointContentCells(answer, point) : undefined, { [pointId]: answer.content }];
  return candidates.find((cells): cells is Cells => Boolean(cells) && showsPlanWords(visible, cells as Cells));
}

/** The cells an answer applied on this screen went into, when it is this answer and this sermon. */
export const appliedCells = (applied: AppliedAnswer | undefined, scope: symbol, id: string): Cells | undefined =>
  applied?.id === id && applied.scope === scope ? applied.cells : undefined;

/**
 * The answer a save of this point carries, with the cells that show it: a ready answer kept on the server first, else
 * the one applied on this screen. A save closes that answer once the server holds those cells.
 */
export function carriedAnswer(items: PlanInboxItem[] | undefined, applied: AppliedAnswer | undefined, scope: symbol,
  saved: Cells, pointId: string, point: SermonPoint | undefined): { id: string; cells: Cells } | undefined {
  const onScreen = (id: string, answer: PlanPointAnswer) => answerOnScreen(saved, pointId, point, answer, appliedCells(applied, scope, id));
  for (const item of items ?? []) {
    if (item.state !== 'ready' || item.value.mode !== 'thoughts' || item.value.pointId !== pointId) continue;
    const cells = onScreen(item.id, item.value);
    if (cells) return { id: item.id, cells };
  }
  const cells = applied?.scope === scope ? onScreen(applied.id, applied.answer) : undefined;
  return applied && cells ? { id: applied.id, cells } : undefined;
}
