/**
 * The one place that decides what a preaching address is: the query parameter `planView` equals `preaching`.
 * The address is built by `preachingRoute` (utils/sermonPlanAccess.ts) from the same constants.
 * No imports on purpose: the service worker loads this through the offline shell routes.
 */
export const PLAN_VIEW_PARAM = 'planView';
export const PLAN_VIEW_PREACHING = 'preaching';

export function isPreachingAddress(
  params: { get(name: string): string | null } | null | undefined
): boolean {
  return params?.get(PLAN_VIEW_PARAM) === PLAN_VIEW_PREACHING;
}
