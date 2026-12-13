import { homileticCrossingProofKey } from './homileticCrossings.server';
import { homileticListPath, HOMILETIC_POSITION_REVIEW } from './homileticPlan';

import type { HomileticList } from './homileticPlan';
import type { MovedList } from './movedRows.server';

export const homileticPlacementProofKey = (list: HomileticList) => `homiletic-${list}-placement`;

/** The two lists of the homiletic plan are planned on a frame that holds each of them at its own name. */
export const homileticRows = (list: HomileticList): MovedList => ({
  collection: 'sermons', field: list, path: homileticListPath(list), review: HOMILETIC_POSITION_REVIEW,
  proofs: { placement: homileticPlacementProofKey(list), crossings: homileticCrossingProofKey(list), order: `homiletic-${list}-order` },
});
