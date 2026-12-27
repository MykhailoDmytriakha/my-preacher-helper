import { isClockTime } from '@/utils/clockRoundTrip';

export { CLOCK_CHALLENGE_HEADER as ACTION_CLOCK_HEADER, isClockChallenge, isClockTime } from '@/utils/clockRoundTrip';

export const DEVICE_CLOCK_HEADER = 'x-engine-device-clock';
export const CLOCK_WITNESS_HEADER = 'x-engine-device-clock-witness';
export const DEVICE_CLOCK_TOLERANCE_MS = 30_000;

export function usesActionClock(collection: string): boolean {
  return collection === 'sermons' || collection === 'series' || collection === 'councils' || collection === 'prayerRequests' || collection === 'groups' || collection === 'bibleMarks' || collection === 'serviceOrders' || collection === 'studyNotes' || collection === 'planTemplates' || collection === 'tags' || collection === 'occasionPlaces' || collection === 'occasionWords' || collection === 'occasionTopics' || collection === 'hardQuestionThemes' || collection === 'hardQuestions' || collection === 'bibleOwnWords' || collection === 'bibleThoughts' || collection === 'planEdits';
}

export function readsDocumentActionClock(collection: string): boolean {
  return collection === 'users' || collection === 'sermons' || collection === 'groups' || collection === 'series' || collection === 'councils' || collection === 'prayerRequests' || collection === 'studyNotes' || collection === 'planTemplates' || collection === 'tags' || collection === 'occasionPlaces' || collection === 'occasionWords' || collection === 'occasionTopics' || collection === 'hardQuestionThemes' || collection === 'hardQuestions' || collection === 'bibleOwnWords' || collection === 'bibleThoughts' || collection === 'planEdits';
}

export type ActionTime = { earliestMs: number; latestMs: number; provisionalOffsetMs?: number };
export type ProvisionalActionTime = ActionTime & { provisionalOffsetMs: number };

export function isActionTime(value: unknown): value is ActionTime {
  if (!value || typeof value !== 'object' || !('earliestMs' in value) || !('latestMs' in value)) return false;
  return isClockTime(value.earliestMs) && isClockTime(value.latestMs) && value.earliestMs <= value.latestMs;
}

export function boundedActionTime(value: unknown): ActionTime | undefined {
  if (!isActionTime(value) || value.latestMs - value.earliestMs > 175_000) return undefined;
  return { earliestMs: value.earliestMs, latestMs: value.latestMs };
}

export function boundedProvisionalActionTime(value: unknown): ProvisionalActionTime | undefined {
  if (!value || typeof value !== 'object' || !('provisionalOffsetMs' in value)
    || typeof value.provisionalOffsetMs !== 'number' || !Number.isSafeInteger(value.provisionalOffsetMs)) return undefined;
  const time = boundedActionTime(value);
  return time && { ...time, provisionalOffsetMs: value.provisionalOffsetMs };
}

/** Only draft and command preparation code preserves the provisional offset. */
export function boundedCapturedActionTime(value: unknown): ActionTime | undefined {
  return boundedProvisionalActionTime(value) ?? boundedActionTime(value);
}

export function provisionalCaptureWallMs({ earliestMs, latestMs, provisionalOffsetMs }: ProvisionalActionTime): number {
  return earliestMs + (latestMs - earliestMs) / 2 - provisionalOffsetMs;
}

export function compareActionTime(left: ActionTime, right: ActionTime): -1 | 0 | 1 {
  if (left.latestMs < right.earliestMs) return -1;
  return right.latestMs < left.earliestMs ? 1 : 0;
}
