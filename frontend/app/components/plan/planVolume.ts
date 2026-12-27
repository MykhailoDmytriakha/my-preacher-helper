import { PLAN_STYLES } from '@/api/clients/planTypes';
import { accountChoice } from '@/utils/accountChoice';
import { recordDiagnostic } from '@/utils/appDiagnostics';

import type { PlanStyle } from '@/api/clients/planTypes';

/*
 * HOW MUCH THE AI WRITES FOR A POINT OF THE PLAN — for each part of the sermon its own choice (the owner, 2026-12-27:
 * «вот там, в их полосках… и уже по умолчанию выбрано. Мне приходится каждый раз переключаться»). One choice for the
 * whole page made him switch it at every part: an introduction and a conclusion are said in brief, the main part is not.
 *
 * It is about the person, not about one sermon, so every sermon and both editors that generate read the same three
 * choices, and it is kept in the account, the same on every device (`utils/accountChoice.ts`). It says how the NEXT text
 * is written; a text that stands in the plan is never touched by it.
 */
export type PlanPart = 'introduction' | 'main' | 'conclusion';
export type PlanVolume = Record<PlanPart, PlanStyle>;

/** The owner's word, 2026-12-27. */
export const DEFAULT_PLAN_VOLUME: PlanVolume = { introduction: 'memory', main: 'narrative', conclusion: 'memory' };

function parse(raw: string | null): PlanVolume {
  if (!raw) return DEFAULT_PLAN_VOLUME;
  try {
    const value = JSON.parse(raw) as Partial<PlanVolume> | null;
    const of = (part: PlanPart) => PLAN_STYLES.find((volume) => volume === value?.[part]) ?? DEFAULT_PLAN_VOLUME[part];
    return { introduction: of('introduction'), main: of('main'), conclusion: of('conclusion') };
  } catch {
    return DEFAULT_PLAN_VOLUME;
  }
}

const choice = accountChoice({
  part: 'planVolume',
  key: 'plan:volume',
  parse,
  fallback: DEFAULT_PLAN_VOLUME,
  onOtherTab: () => recordDiagnostic('setting', { source: 'other-tab', code: 'plan-volume' }),
});

export function savePlanVolume(part: PlanPart, volume: PlanStyle): void {
  const saved = choice.save({ [part]: volume });
  // Letters and hyphens only: the diagnostics keep nothing else (`appDiagnostics` `safeData`).
  recordDiagnostic('setting', { source: 'plan', code: `plan-volume-${part}`, result: saved === 'kept' ? volume : `${volume}-${saved}` });
}

export function usePlanVolume(): PlanVolume {
  return choice.useChoice();
}

/** Whether the choice can be changed now: kept in the account, it waits while the account cannot be written. */
export function usePlanVolumeWritable(): boolean {
  return choice.useWritable();
}

/** Forgets the copy kept in memory — for tests. */
export function resetPlanVolumeForTests(): void {
  choice.resetForTests();
}
