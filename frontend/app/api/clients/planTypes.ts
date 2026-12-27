export const PLAN_STYLES = ['memory', 'narrative', 'exegetical'] as const;
export type PlanStyle = typeof PLAN_STYLES[number];

export interface PlanContext {
  previousPoint?: { text: string } | null;
  nextPoint?: { text: string } | null;
  section?: 'introduction' | 'main' | 'conclusion';
}
