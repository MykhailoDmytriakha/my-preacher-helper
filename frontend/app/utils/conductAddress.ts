/**
 * The one place that knows a group meeting's address: `/groups/:id/conduct` opens the setup, and `startFrom` names the
 * step the meeting starts from at once. The step's id, not its number: another device may have changed the order. Not
 * `from`, which in this app is the way back (`/bible?from=…`).
 */
const START_FROM_PARAM = 'startFrom';

export function conductHref(groupId: string, startFromStepId?: string): string {
  const path = `/groups/${groupId}/conduct`;
  return startFromStepId ? `${path}?${new URLSearchParams({ [START_FROM_PARAM]: startFromStepId })}` : path;
}

export function startFromStep(params: { get(name: string): string | null } | null | undefined): string | null {
  return params?.get(START_FROM_PARAM) || null;
}
