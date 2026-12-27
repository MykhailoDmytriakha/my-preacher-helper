import { useCallback, useEffect, useMemo, useRef } from 'react';

import { useAiUsage } from '@/hooks/useAiUsage';
import { useRecordingLine } from '@/hooks/useRecordingLine';
import { useAuth } from '@/providers/AuthProvider';
import { createAudioThought } from '@/services/thought.service';
import { isUsageCapReachedError } from '@/services/usageLimits';
import { logFailureOnce } from '@/utils/actionFailureMessage';
import { ranOutOfTime } from '@/utils/aiTimeFailure';
import { answerWithin } from '@/utils/deviceStorage';
import { placeOfRecording, type ThoughtPlace } from '@/utils/recordedThoughtPlace';
import { claimRecordingDraftWork, deleteRecordingDraft, getRecordingDraft } from '@/utils/recordingDraftStore';
import { transcriptionFailureWords } from '@/utils/transcriptionRetryClient';

import type { QueuedTake } from '@/hooks/useRecordingLine';
import type { AttemptHooks, DictationOutcome } from '@/hooks/useTextDictation';
import type { SermonOutline, Thought } from '@/models/models';
import type { FailureWords } from '@/utils/actionFailureMessage';
import type { SectionKey } from '@/utils/outlineDnd';
import type { RecordingDraft } from '@/utils/recordingDraftStore';

/** Where on the board a take was dictated; nothing — on the sermon's own page. */
export type ThoughtTarget = NonNullable<RecordingDraft['destination']>;

interface ThoughtRecordingsOptions {
  sermonId: string | undefined;
  /** The plan as it is on screen: a point carried to another section takes its dictated thoughts along. */
  outline: SermonOutline | undefined;
  paused: boolean;
  /** The thought is stored; resolves once the screen shows it. */
  onThought: (thought: Thought, section: SectionKey | null) => Promise<void> | void;
  /** A take left the line without this screen: it was in work of a page already left, or of another tab. */
  onElsewhere: () => void;
  onFailed: (words: FailureWords) => void;
}

/** The thought is stored by then; a screen slow to read it again must not hold the line. */
const SHOW_WITHIN_MS = 5_000;
const FALLBACK_ERROR = 'errors.audioProcessing';
const UNTOUCHED: DictationOutcome = { kind: 'untouched' };

export const outlineRecordingContextId = (sermonId: string, sectionId: string) => JSON.stringify([sermonId, sectionId]);

function recordedSection(contextId: string | undefined, sermonId: string): string | null {
  try {
    const parsed: unknown = JSON.parse(contextId ?? '');
    return Array.isArray(parsed) && parsed[0] === sermonId && typeof parsed[1] === 'string' ? parsed[1] : null;
  } catch { return null; }
}

const placeOf = (take: Partial<RecordingDraft>, outline: SermonOutline | undefined): ThoughtPlace =>
  placeOfRecording(take.context === 'outline' ? take.destination : undefined, outline);

function failureWords(cause: unknown): FailureWords {
  if (isUsageCapReachedError(cause)) return { key: 'audio.limitReached' };
  return ranOutOfTime(cause) ? { key: 'errors.aiOutOfTimeAudio' } : transcriptionFailureWords(cause, FALLBACK_ERROR);
}

/**
 * The line (`useRecordingLine`) of a sermon's dictated thoughts: one for the sermon's page and its structure,
 * so a take spoken on one of them is finished on the other. The server recognizes a take and stores its thought in
 * one request, under the recording's identity: asked twice, it answers with the thought already stored.
 */
export function useThoughtRecordings({ sermonId, outline, paused, onThought, onElsewhere, onFailed }: ThoughtRecordingsOptions) {
  const { user, loading } = useAuth();
  const ownerId = loading ? undefined : user?.uid;
  const { blocked, blockedLabelKey, refresh } = useAiUsage();
  const callbacks = useRef({ outline, onThought, onElsewhere, refresh });
  callbacks.current = { outline, onThought, onElsewhere, refresh };
  const scope = JSON.stringify([ownerId, sermonId]);
  const current = useRef<string | null>(scope); current.current = scope;
  const mounted = useRef(false);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);

  const belongs = useCallback((draft: RecordingDraft) => Boolean(sermonId) && (draft.context === 'sermon' ? draft.contextId === sermonId
    : draft.context === 'outline' && recordedSection(draft.contextId, sermonId!) !== null), [sermonId]);
  /** Taken out of the line here, whatever became of them. */
  const decided = useRef(new Set<string>());

  const attempt = async (draft: RecordingDraft, hooks: AttemptHooks): Promise<DictationOutcome> => {
    if (!ownerId || !sermonId) return UNTOUCHED;
    const live = () => mounted.current && current.current === scope;
    const release = await claimRecordingDraftWork(draft.id);
    if (!release) return UNTOUCHED;
    try {
      const source = await getRecordingDraft(draft.id, ownerId);
      if (!source || hooks.wanted?.(source) === false || !live()) return UNTOUCHED;
      const { section, pointId, subPointId } = placeOf(source, callbacks.current.outline);
      const thought = await createAudioThought(source.blob, sermonId, 0, 3, pointId, subPointId,
        { id: draft.id, ...(section ? { sectionId: section } : {}) });
      decided.current.add(draft.id);
      if (live()) {
        const showing = Promise.resolve(callbacks.current.onThought(thought, section));
        await answerWithin(showing, SHOW_WITHIN_MS).catch(() => undefined);
        void callbacks.current.refresh().catch(() => undefined);
      }
      // The server already holds the thought; a failed cleanup leaves a take that is answered with the same one,
      // and a storage that does not answer must not hold the line.
      await answerWithin(deleteRecordingDraft(draft.id, ownerId), SHOW_WITHIN_MS).catch(() => undefined);
      return { kind: 'accepted' };
    } catch (cause) {
      logFailureOnce(cause, 'A dictated thought was not stored:');
      const outcome = { kind: 'failed', words: failureWords(cause), cause } as const;
      if (isUsageCapReachedError(cause)) void callbacks.current.refresh().catch(() => undefined);
      await hooks.onFailed?.(outcome);
      return outcome;
    } finally {
      await release();
    }
  };

  const transcriptionBlocked = blocked('dictation');
  const { enqueue, takes, requeue, discardUnsaved, ...line } = useRecordingLine({
    scope, belongs, attempt, blocked: transcriptionBlocked, paused: paused || !sermonId,
    onFailed: words => { if (mounted.current) onFailed(words); }, fallbackErrorKey: FALLBACK_ERROR,
  });

  const { inLine } = line;
  const shownIds = JSON.stringify(takes.map(take => take.id));
  const before = useRef<{ scope: string; ids: string[] }>({ scope, ids: [] });
  useEffect(() => {
    const ids = JSON.parse(shownIds) as string[];
    const gone = before.current.scope === scope ? before.current.ids.filter(id => !ids.includes(id) && !decided.current.has(id)) : [];
    before.current = { scope, ids };
    if (gone.length) callbacks.current.onElsewhere();
  }, [shownIds, scope]);

  const placed = useMemo(() => takes.map(take => ({ ...take, thoughtPlace: placeOf(take.place, outline) })), [takes, outline]);
  return {
    ...line,
    recordingKey: scope,
    transcriptionBlocked,
    blockedLabelKey: blockedLabelKey('dictation'),
    takes: placed as readonly (QueuedTake & { thoughtPlace: ThoughtPlace })[],
    requeue: (draft: RecordingDraft) => { decided.current.delete(draft.id); return requeue(draft); },
    discardUnsaved: (id: string) => { decided.current.add(id); return discardUnsaved(id); },
    isUnfinished: useCallback((draft: RecordingDraft) => !inLine(draft), [inLine]),
    enqueue: (blob: Blob, target?: ThoughtTarget) => {
      if (!sermonId) return;
      enqueue(blob, target
        ? { context: 'outline', contextId: outlineRecordingContextId(sermonId, target.sectionId), destination: target }
        : { context: 'sermon', contextId: sermonId });
    },
  };
}
export type ThoughtRecordings = ReturnType<typeof useThoughtRecordings>;
