import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { useAiUsage } from '@/hooks/useAiUsage';
import { useAuth } from '@/providers/AuthProvider';
import { isUsageCapReachedError } from '@/services/usageLimits';
import { diagnosticErrorCode, recordDiagnostic } from '@/utils/appDiagnostics';
import { newClientId } from '@/utils/clientId';
import { recordingMatchesDestination } from '@/utils/recordingDraftScope';
import { claimRecordingDraftWork, deleteRecordingDraft, getRecordingDraft, moveRecordingDraft, saveRecordingDraft, saveRecordingDraftText } from '@/utils/recordingDraftStore';
import { transcribeAudioWithRetry, transcriptionFailureWords } from '@/utils/transcriptionRetryClient';

import type { FailureWords } from '@/utils/actionFailureMessage';
import type { RecordingDraft, RecordingDraftContext } from '@/utils/recordingDraftStore';

interface TextDictationOptions {
  onText: (text: string, sourceId?: string, recovered?: true) => void | Promise<void>;
  /** Only for callbacks that await the canonical durable text writer themselves. */
  acceptAfterText?: boolean;
  canTranscribe?: () => boolean;
  transcribe?: (blob: Blob) => Promise<{ polishedText?: string; originalText?: string }>;
  onEmpty: () => void;
  onError?: (words: FailureWords) => void;
  onStart?: () => void;
  fallbackErrorKey?: string;
  endpoint?: '/api/thoughts/transcribe' | '/api/studies/transcribe';
  /** Stable field destination; isolated legacy callers can omit durable recovery. */
  recordingContext?: { context: RecordingDraftContext; contextId: string };
  linkedSourceIds?: readonly string[];
  /** Source IDs from a confirmed copy, never from submitted local projection. */
  acceptedSourceIds?: readonly string[];
  onSourcePersisted?: (sourceId: string) => void;
}
class RecordingPreservationError extends Error {
  readonly cause: unknown;
  constructor(cause: unknown) { super('Recording preservation failed'); this.cause = cause; }
}

export interface AttemptHooks {
  /** Asked under the take's lock: another tab may have decided about it since it was listed. */
  wanted?: (source: RecordingDraft) => boolean;
  /** Awaited before the lock is let go, so no other tab takes the take up meanwhile. */
  onFailed?: (outcome: Extract<DictationOutcome, { kind: 'failed' }>) => Promise<void>;
}

interface HeldRecording {
  id: string;
  blob: Blob;
  transcript?: string;
  transcriptPersisted?: boolean;
  recovered?: true;
  persisted: boolean;
  hooks?: AttemptHooks;
  retryAllowed: boolean;
  /** Recorded while an earlier take was in work: held on the device and in work from the moment it was spoken. */
  claim?: ReturnType<typeof claimRecordingDraftWork>;
  parking?: Promise<unknown>;
}
interface DictationState {
  recording: boolean;
  processing: boolean;
  /** Takes recorded meanwhile, waiting for their turn. */
  waiting: number;
  error: FailureWords | null;
}
/**
 * How one attempt ended. `untouched`: nothing was decided about the take — another tab works on it, it is
 * gone, or the screen was left; whoever holds it may simply try again.
 */
export type DictationOutcome =
  | { kind: 'accepted' }
  | { kind: 'untouched' }
  | { kind: 'failed'; words?: FailureWords; cause?: unknown };
const UNTOUCHED: DictationOutcome = { kind: 'untouched' };
const idle = (): DictationState => ({ recording: false, processing: false, waiting: 0, error: null });

/**
 * Raw source, provider result and accepted field text have distinct lifetimes.
 *
 * The microphone is free as soon as a take ends: takes recorded meanwhile wait here and are recognized one at a
 * time, so the field gets the texts in the order they were spoken. Unlike the line of a whole screen
 * (`useRecordingLine`), this one lives with its field: a take whose field was closed is offered as an
 * «unfinished recording» and never writes into a form by itself.
 */
export function useTextDictation(options: TextDictationOptions) {
  const { user, loading: authLoading } = useAuth();
  const ownerId = authLoading ? null : user?.uid ?? null;
  const context = options.recordingContext?.context;
  const contextId = options.recordingContext?.contextId;
  const ownership = useMemo(() => ({
    ownerId, context, contextId, recording: false, held: null as HeldRecording | null, waiting: [] as HeldRecording[], failed: false,
    applied: new Set<string>(), known: new Set<string>(), busy: false,
  }), [ownerId, context, contextId]);
  const current = useRef(ownership); current.current = ownership;
  const callbacks = useRef(options); callbacks.current = options;
  const mounted = useRef(false);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const live = () => mounted.current && current.current === ownership;
  // The field is gone, or is another one now: its waiting takes are kept and offered as unfinished ones.
  useEffect(() => () => {
    for (const { claim, parking } of ownership.waiting.splice(0)) {
      void Promise.allSettled([claim, parking]).then(([work]) => work.status === 'fulfilled' ? work.value?.() : undefined);
    }
  }, [ownership]);
  const [state, setState] = useState<{ identity: object; value: DictationState } | null>(null);
  const shown = state?.identity === ownership ? state.value : idle();
  const patch = (change: Partial<DictationState>) => {
    if (live()) setState(previous => ({
      identity: ownership, value: { ...(previous?.identity === ownership ? previous.value : idle()), ...change },
    }));
  };
  const { blocked, blockedLabelKey, refresh } = useAiUsage();
  const transcriptionBlocked = blocked('dictation');

  const letGo = () => {
    ownership.held = null;
    ownership.failed = false;
    patch({ error: null });
  };
  const clear = () => {
    // The recorder calls this as a new recording starts: a take in work is not over, and the audio of one
    // the device refused to keep exists only here.
    if (ownership.busy) return;
    if (context && ownership.failed && ownership.held && !ownership.held.persisted) return;
    letGo();
    proceed();
  };
  const discard = async () => {
    const held = ownership.held;
    if (!held || ownership.busy) return;
    if (context && contextId && ownerId) {
      const deleting = deleteRecordingDraft(held.id, ownerId);
      // Never kept on the device, it has nothing there to delete: a storage still refusing must not keep it here.
      await (held.persisted ? deleting : deleting.catch(() => undefined));
    }
    if (ownership.held !== held) return;
    letGo();
    proceed();
  };
  const retireSources = useCallback(async (included: readonly string[]) => {
    if (!ownerId) return;
    for (const id of included) {
      await deleteRecordingDraft(id, ownerId);
      ownership.applied.delete(id);
      ownership.known.delete(id);
    }
  }, [ownerId, ownership]);
  const captureAcceptance = (submittedSourceIds?: readonly string[]) => {
    // Durable writers that carry source IDs acknowledge only their submitted payload.
    // Legacy field writers snapshot locally applied sources at their own save entrance.
    const included = [...(submittedSourceIds ?? ownership.applied)];
    return () => retireSources(included);
  };
  const accept = () => captureAcceptance()();
  const releaseApplied = (ids: Iterable<string>) => {
    let released = false;
    for (const id of ids) {
      if (ownership.applied.delete(id)) released = true;
    }
    if (released) patch({});
  };
  const acceptedSourceIds = options.acceptedSourceIds;
  const linkedSourceIds = options.linkedSourceIds;
  useEffect(() => {
    if (!acceptedSourceIds || !ownerId || !context || !contextId) return;
    // The original can outlive its page and pending delivery. Confirmed identity permits
    // cleanup after restart too; a source for another owner/destination is never inferred.
    void (async () => {
      for (const id of acceptedSourceIds) {
        const draft = await getRecordingDraft(id, ownerId);
        if (draft && recordingMatchesDestination(draft, context, contextId, linkedSourceIds)) await retireSources([id]);
      }
    })().catch(() => undefined);
  }, [acceptedSourceIds, linkedSourceIds, ownerId, context, contextId, shown.processing, retireSources]);
  const carryTo = async (destinationId: string) => {
    if (!ownerId || !context || !contextId) return;
    for (const id of [...ownership.known]) {
      const draft = await getRecordingDraft(id, ownerId);
      if (draft && draft.context === context && draft.contextId === contextId) {
        await moveRecordingDraft(id, ownerId, { context, contextId }, destinationId);
      }
    }
  };

  const prepareSource = async (held: HeldRecording): Promise<boolean> => {
    if (!context) return true;
    try {
      if (!ownerId || !contextId) throw new Error('Recording owner and destination are required');
      if (held.persisted) {
        const source = await getRecordingDraft(held.id, ownerId);
        if (!source || !recordingMatchesDestination(source, context, contextId, callbacks.current.linkedSourceIds)) return false;
        if (held.hooks?.wanted?.(source) === false) return false;
        if (source.transcript !== undefined) {
          held.transcript = source.transcript;
          held.transcriptPersisted = true;
        }
      } else {
        await saveRecordingDraft({ id: held.id, ownerId, context, contextId, blob: held.blob,
          mimeType: held.blob.type || 'audio/webm' });
        held.persisted = true;
      }
      return true;
    } catch (cause) { throw new RecordingPreservationError(cause); }
  };
  const recognizeSource = async (held: HeldRecording): Promise<string | null> => {
    if (held.transcript === undefined) {
      const result = callbacks.current.transcribe ? await callbacks.current.transcribe(held.blob)
        : await transcribeAudioWithRetry(held.blob, { endpoint: callbacks.current.endpoint ?? '/api/thoughts/transcribe' });
      held.transcript = (result.polishedText || result.originalText || '').trim();
    }
    if (context && ownerId && held.transcript && !held.transcriptPersisted) {
      let accepted: boolean;
      try { accepted = await saveRecordingDraftText(held.id, ownerId, held.transcript); }
      catch (cause) { throw new RecordingPreservationError(cause); }
      if (!accepted) return null;
      held.transcriptPersisted = true;
    }
    if (context && ownerId && !await getRecordingDraft(held.id, ownerId)) return null;
    return held.transcript;
  };
  const publishSourceText = async (held: HeldRecording, text: string) => {
    if (context) ownership.applied.add(held.id);
    const textIsDurable = callbacks.current.acceptAfterText;
    try {
      if (held.recovered) await callbacks.current.onText(text, held.id, true);
      else await callbacks.current.onText(text, held.id);
    }
    catch (error) { ownership.applied.delete(held.id); throw error; }
    // Its writer can finish after unmount and still release this exact source.
    if (textIsDurable) await captureAcceptance()().catch(() => undefined);
  };

  const transcribe = async (held: HeldRecording): Promise<DictationOutcome> => {
    if (!live() || ownership.busy || ownership.applied.has(held.id)) return UNTOUCHED;
    // In work until this attempt ends: the «unfinished recording» card does not offer it meanwhile,
    // here or in another tab (BUG-20261117-recording-card-during-transcription).
    ownership.busy = true;
    ownership.failed = false;
    patch({ processing: true, error: null });
    const startedAt = Date.now();
    const failed = async (outcome: Extract<DictationOutcome, { kind: 'failed' }>) => {
      await held.hooks?.onFailed?.(outcome);
      return outcome;
    };
    let releaseWork: Awaited<ReturnType<typeof claimRecordingDraftWork>> = null;
    try {
      callbacks.current.onStart?.();
      if (held.parking) await held.parking;
      const needsParking = Boolean(context && !held.persisted);
      if (needsParking) {
        ownership.held = held;
        ownership.known.add(held.id);
      }
      // Start preserving raw audio immediately; the browser can delay the work lock.
      const parking = needsParking ? prepareSource(held) : undefined;
      const [work, saved] = await Promise.allSettled([held.claim ?? claimRecordingDraftWork(held.id), parking]);
      if (work.status === 'rejected') throw work.reason;
      releaseWork = work.value;
      if (saved.status === 'rejected') throw saved.reason;
      if (!releaseWork || !live()) return UNTOUCHED;
      ownership.held = held;
      ownership.known.add(held.id);
      // Recheck the parked source under the lock in case another tab acted on it.
      if (!await prepareSource(held)) { ownership.held = null; return UNTOUCHED; }
      if (!live()) return UNTOUCHED;
      callbacks.current.onSourcePersisted?.(held.id);
      if (callbacks.current.canTranscribe?.() === false) return UNTOUCHED;
      const text = await recognizeSource(held);
      if (text === null) { ownership.held = null; return UNTOUCHED; }
      recordDiagnostic('dictation', { source: 'field', result: text ? 'text' : 'empty', elapsedMs: Date.now() - startedAt });
      if (!live()) return UNTOUCHED;
      if (!text) {
        callbacks.current.onEmpty();
        return await failed({ kind: 'failed' });
      }
      await publishSourceText(held, text);
      if (!live()) return { kind: 'accepted' };
      ownership.held = null;
      patch({ error: null });
      // The auxiliary usage read must not hold published words or destination ownership.
      void refresh().catch(() => undefined);
      return { kind: 'accepted' }; // The field writer, rather than recognition, owns source retirement.
    } catch (cause) {
      recordDiagnostic('dictation', { source: 'field', result: 'failed', code: diagnosticErrorCode(cause), elapsedMs: Date.now() - startedAt });
      if (isUsageCapReachedError(cause)) {
        held.retryAllowed = false;
        return await failed({ kind: 'failed', cause });
      }
      if (!live()) return UNTOUCHED;
      const words = cause instanceof RecordingPreservationError ? { key: 'audio.draft.saveFailed' }
        : transcriptionFailureWords(cause, callbacks.current.fallbackErrorKey ?? 'errors.audioProcessing');
      ownership.failed = true;
      ownership.held = held;
      patch({ error: words });
      callbacks.current.onError?.(words);
      return await failed({ kind: 'failed', words, cause });
    } finally {
      await releaseWork?.();
      held.claim = undefined;
      ownership.busy = false;
      patch({ processing: false });
      proceed();
    }
  };
  /** The device refused to keep the failed take: its audio exists only in this field until the person decides. */
  const keptOnlyHere = () => ownership.failed && Boolean(ownership.held && !ownership.held.persisted);
  function proceed() {
    if (!live() || ownership.busy || !ownership.waiting.length || keptOnlyHere()) return;
    // A failed take the device keeps holds nobody up: its card offers it.
    letGo();
    const next = ownership.waiting.shift()!;
    patch({ waiting: ownership.waiting.length });
    void transcribe(next);
  }
  const complete = (blob: Blob) => {
    const held: HeldRecording = { id: newClientId(), blob, persisted: false, retryAllowed: true };
    if (!live()) {
      // «Stop» was pressed and the screen left before the browser finished the audio: it waits as an unfinished one.
      void prepareSource(held).catch(() => undefined);
      return;
    }
    if (!ownership.busy && !keptOnlyHere()) {
      void transcribe(held);
      return;
    }
    held.claim = claimRecordingDraftWork(held.id);
    ownership.known.add(held.id);
    held.parking = prepareSource(held).catch(() => undefined); // Tried again, and reported, at its turn.
    ownership.waiting.push(held);
    patch({ waiting: ownership.waiting.length });
  };
  const retry = () => {
    const held = ownership.held;
    if (!held || !held.retryAllowed || ownership.busy) return;
    void transcribe(held);
  };
  /** Work on a parked take and say how it ended. */
  const attempt = async (draft: RecordingDraft, hooks?: AttemptHooks): Promise<DictationOutcome> => {
    if (!context || !contextId || draft.ownerId !== ownerId || !recordingMatchesDestination(draft, context, contextId, callbacks.current.linkedSourceIds)) return UNTOUCHED;
    if (hooks && ownership.applied.has(draft.id)) {
      // Its text is already kept here; only letting the audio go had failed.
      await retireSources([draft.id]).catch(() => undefined);
      return { kind: 'accepted' };
    }
    return transcribe({ id: draft.id, blob: draft.blob, persisted: true, recovered: true, retryAllowed: true, hooks });
  };
  /** For the «unfinished recording» card: always false, because the field's writer retires the source, not the card. */
  const recover = (draft: RecordingDraft): Promise<boolean> => attempt(draft).then(() => false);

  return {
    /** Words are still on their way into the field: nothing may save or close it yet. The microphone does not wait. */
    isProcessing: shown.processing || shown.waiting > 0,
    /** How many takes are on their way. */
    inWork: (shown.processing ? 1 : 0) + shown.waiting,
    /** The take the error speaks of; the recorder may have recorded another one since. */
    failedAudio: shown.error ? ownership.held?.blob ?? null : null,
    isRecording: shown.recording,
    setIsRecording: (recording: boolean) => { ownership.recording = recording; patch({ recording }); },
    canChangeDestination: () => !ownership.recording && !ownership.busy && !ownership.waiting.length && (!ownership.held || ownership.held.persisted),
    error: shown.error,
    /** The device refused to keep the failed take: closing the field now would throw his words away. */
    onlyHere: Boolean(shown.error) && keptOnlyHere(),
    transcriptionBlocked,
    blockedLabelKey: blockedLabelKey('dictation'),
    complete, retry, clear, discard, accept, attempt, recover, captureAcceptance, releaseApplied, carryTo,
    appliedDraftIds: [...ownership.applied],
    /** Recordings the list of unfinished ones leaves out: their words are in the field, or the circle offers them after a failure. */
    shownDraftIds: [...ownership.applied, ...(shown.error && ownership.held && !ownership.applied.has(ownership.held.id) ? [ownership.held.id] : [])],
    recordingContext: options.recordingContext,
    recordingKey: JSON.stringify([ownerId, context, contextId]),
  };
}
