import type { ActionTime } from './actionClock';

/** The two destinations of one move conflict, ordered by the user's actions. */
export type DisplacedPlacement<Place> = {
  earlier: Place;
  kept: Place;
  actionTime: ActionTime;
  winnerActionTime: ActionTime;
};

export function displacedPlacement<Place>(stored: Place, incoming: Place, storedTime: ActionTime, incomingTime: ActionTime,
  incomingWins: boolean): DisplacedPlacement<Place> {
  return incomingWins
    ? { earlier: stored, kept: incoming, actionTime: storedTime, winnerActionTime: incomingTime }
    : { earlier: incoming, kept: stored, actionTime: incomingTime, winnerActionTime: storedTime };
}
