import type { ThoughtRecordings } from '@/hooks/useThoughtRecordings';

/** A sermon's line of dictated thoughts with nothing in it: a board drawn alone gets its microphones from it. */
export const thoughtRecordings = (over: Partial<ThoughtRecordings> = {}): ThoughtRecordings => ({
  recordingKey: 'owner-sermon', transcriptionBlocked: false, blockedLabelKey: null, takes: [], unsaved: [],
  enqueue: jest.fn(), requeue: jest.fn(async () => false), saveAgain: jest.fn(), discardUnsaved: jest.fn(async () => undefined),
  inLine: () => false, isUnfinished: () => true, settle: jest.fn(), spokenAt: () => undefined, ...over,
});
