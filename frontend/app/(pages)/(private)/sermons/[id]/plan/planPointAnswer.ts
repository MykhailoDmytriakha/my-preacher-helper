import { planPointContentCells } from '@/utils/planPointMarkdown';

import { showsPlanWords } from './useConfirmedPlanResultClosure';

import type { SermonPoint } from '@/models/models';
import type { PlanPointAnswer } from '@/utils/planPointMarkdown';
import type { PlanInboxItem } from '@/utils/planResultOrigin';

type Cells = Record<string, string>;

/**
 * The cells in which a generated answer is on screen, or undefined when it is not: laid out by the point's sub-points
 * (`planPointContentCells`), else whole in the point's own cell, as an app before 2026-12-01 left it. "On screen" is
 * what holds back a second offer of it and what a save that carries it closes.
 */
export function answerOnScreen(visible: Cells, pointId: string, point: SermonPoint | undefined, answer: PlanPointAnswer): Cells | undefined {
  const candidates: (Cells | undefined)[] = [point ? planPointContentCells(answer, point) : undefined, { [pointId]: answer.content }];
  return candidates.find((cells): cells is Cells => Boolean(cells) && showsPlanWords(visible, cells as Cells));
}

/** The ready answer kept on the server that a save of this point carries, with the cells that show it: the save closes it once the server holds them. */
export function carriedAnswer(items: PlanInboxItem[] | undefined, saved: Cells, pointId: string, point: SermonPoint | undefined): { id: string; cells: Cells } | undefined {
  for (const item of items ?? []) {
    if (item.state !== 'ready' || item.value.mode !== 'thoughts' || item.value.pointId !== pointId) continue;
    const cells = answerOnScreen(saved, pointId, point, item.value);
    if (cells) return { id: item.id, cells };
  }
  return undefined;
}
