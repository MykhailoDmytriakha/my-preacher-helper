import { z } from 'zod';

import { boundedCapturedActionTime } from './actionClock';

export const actionTimeBoundsSchema = z.object({
  earliestMs: z.number().finite(), latestMs: z.number().finite(),
  provisionalOffsetMs: z.number().int().safe().optional(),
});
export const actionTimeSchema = actionTimeBoundsSchema.refine(time => boundedCapturedActionTime(time) !== undefined).nullable();
