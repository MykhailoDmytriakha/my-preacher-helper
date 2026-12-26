import { useCallback, useEffect, useRef, useState } from 'react';

import { useOnlineStatus } from '@/hooks/useOnlineStatus';
import { useRecordingDrafts } from '@/hooks/useRecordingDrafts';
import { useTextDictation } from '@/hooks/useTextDictation';
import { newClientId } from '@/utils/clientId';
import { isConnectionFailure } from '@/utils/connectionFailure';
import { deleteRecordingDraft, listRecordingDrafts, saveRecordingDraft, setRecordingDraftQueued } from '@/utils/recordingDraftStore';

import type { FailureWords } from '@/utils/actionFailureMessage';
import type { RecordingDraft, RecordingDraftContext } from '@/utils/recordingDraftStore';

interface DictationQueueOptions {
  context: RecordingDraftContext;
  contextId: string;
  transcribe: (blob: Blob) => Promise<{ polishedText?: string; originalText?: string }>;
  /** Resolves once the text is durably kept: the audio is let go right after it. */
  /** `recordedAt` comes only with a recording sent again: its place is below those spoken after it. */
  onText: (text: string, sourceId: string, recordedAt?: number) => Promise<void>;
  /** The take could not be recognized and now waits for the person as an «unfinished recording». */
  onFailed: (words: FailureWords) => void;
  fallbackErrorKey: string;
  /** Nothing new is started meanwhile (a read-only screen); a take already in work is finished. */
  paused: boolean;
}

/** A take the device has not kept yet; from then on the store alone speaks for it. */
interface OwnTake { id: string; scope: string; recordedAt: number; blob: Blob; saveFailed: boolean }
export interface QueuedTake { id: string; recordedAt: number; state: 'working' | 'waiting' | 'offline' }
export interface UnsavedTake { id: string; blob: Blob }

/** A connection that fails under the upload again and again is the person's to decide, not a loop's. */
const CONNECTION_ATTEMPTS = 3;
const without = (ids: ReadonlySet<string>, id: string) => new Set([...ids].filter(item => item !== id));

/**
 * DICTATE ONE AFTER ANOTHER WITHOUT WAITING (the owner, 2026-12-26). A finished take goes to the device
 * at once and the microphone is free; the takes are recognized behind it ONE AT A TIME, oldest first, so
 * the texts arrive in the order they were spoken. The line itself is the recording store (`queued` on the
 * take), so it outlives the screen: what a closed tab or a lost network left is taken up when the screen
 * is open again. A take that fails leaves the line for the «unfinished recording» card and holds nobody up.
 */
export function useDictationQueue(options: DictationQueueOptions) {
  const { context, contextId, paused } = options;
  const callbacks = useRef(options); callbacks.current = options;
  const isOnline = useOnlineStatus();
  const [own, setOwn] = useState<readonly OwnTake[]>([]);
  /** Decided in this tab; the list read before the decision must not bring them back. */
  const [settled, setSettled] = useState<ReadonlySet<string>>(new Set());
  const update = useCallback((id: string, change: (take: OwnTake) => OwnTake | null) => {
    setOwn(takes => takes.flatMap(take => {
      const next = take.id === id ? change(take) : take;
      return next ? [next] : [];
    }));
  }, []);
  const settle = useCallback((id: string) => {
    setSettled(ids => new Set(ids).add(id));
    update(id, () => null);
  }, [update]);
  const voice = useTextDictation({
    recordingContext: { context, contextId },
    transcribe: options.transcribe,
    fallbackErrorKey: options.fallbackErrorKey,
    acceptAfterText: true,
    onText: async (text, sourceId) => {
      if (!sourceId) throw new Error('The recording identity is required');
      await callbacks.current.onText(text, sourceId, sentAgain.current.get(sourceId));
      settle(sourceId); // The note is on screen: its row goes at once, not when the audio is let go.
    },
    onEmpty: () => undefined,
  });
  const scope = voice.recordingKey;
  const { drafts, loading, ownerId } = useRecordingDrafts(context, contextId);
  const [all, setAll] = useState<{ scope: string; drafts: readonly RecordingDraft[] } | null>(null);
  const [working, setWorking] = useState<{ id: string; scope: string } | null>(null);
  /** Recorded or asked for again in this tab: it goes on with them in the background too. */
  const mineIds = useRef(new Set<string>());
  const sentAgain = useRef(new Map<string, number>());
  const running = useRef<string | null>(null);
  const connectionFailures = useRef(new Map<string, number>());

  // The takes in work are left out of `drafts`; the screen shows them too, also when the work began
  // before this screen was opened again or goes on in another tab.
  useEffect(() => {
    if (loading || !ownerId) return;
    let active = true;
    void listRecordingDrafts({ ownerId, context, contextId })
      .then(found => { if (active) setAll({ scope, drafts: found }); })
      // An older full list would show finished takes as being in work and hold the line behind them.
      .catch(() => { if (active) setAll({ scope, drafts }); });
    return () => { active = false; };
  }, [drafts, loading, ownerId, context, contextId, scope]);

  const save = async (id: string, blob: Blob) => {
    try {
      if (!ownerId) throw new Error('Recording owner is required');
      await saveRecordingDraft({ id, ownerId, context, contextId, blob, mimeType: blob.type || 'audio/webm', queued: true });
      // Listed before its own row goes, so it does not blink; whoever finishes it, its row goes with it.
      const found = await listRecordingDrafts({ ownerId, context, contextId }).catch(() => null);
      if (found) setAll({ scope, drafts: found });
      update(id, () => null);
    } catch {
      update(id, take => ({ ...take, saveFailed: true }));
    }
  };
  const enqueue = (blob: Blob) => {
    const id = newClientId();
    mineIds.current.add(id);
    setOwn(takes => [...takes, { id, scope, recordedAt: Date.now(), blob, saveFailed: false }]);
    void save(id, blob);
  };
  /** The person asked for a take of the «unfinished recording» card again: it joins the line. */
  const requeue = async (draft: RecordingDraft): Promise<boolean> => {
    if (!ownerId) return false;
    connectionFailures.current.delete(draft.id);
    await setRecordingDraftQueued(draft.id, ownerId, true);
    mineIds.current.add(draft.id);
    setSettled(ids => without(ids, draft.id));
    return false; // The line lets the audio go once its text is kept.
  };

  const mine = own.filter(take => take.scope === scope);
  // Past the limit nothing can be sent: the takes are offered as unfinished ones instead of waiting in silence.
  // Words already recognized need no sending.
  const { transcriptionBlocked } = voice;
  const inLine = useCallback((draft: RecordingDraft) => Boolean(draft.queued) && !settled.has(draft.id)
    && (!transcriptionBlocked || draft.transcript !== undefined),
    [settled, transcriptionBlocked]);
  const line = drafts.filter(inLine).sort((a, b) => a.createdAt - b.createdAt);
  const free = new Set(drafts.map(draft => draft.id));
  const listed = all?.scope === scope ? all.drafts : null;
  // An earlier take can still be in work of a screen that was left, or of another tab: its text comes first.
  const earlierInWork = (draft: RecordingDraft) => !listed || listed.some(other =>
    inLine(other) && !free.has(other.id) && other.createdAt < draft.createdAt);
  const next = line.find(draft => !earlierInWork(draft)
    // A take of another tab, or one left by a closed one, is taken up only by the screen in front.
    && (mineIds.current.has(draft.id) || document.visibilityState === 'visible')
    && (isOnline || draft.transcript !== undefined));
  const nextId = next?.id;

  useEffect(() => {
    if (!next || !ownerId || paused || voice.isProcessing || running.current === scope) return;
    running.current = scope;
    setWorking({ id: next.id, scope });
    const { id } = next;
    if (next.sentAgain) sentAgain.current.set(id, next.createdAt);
    let handedBack = false;
    void voice.attempt(next, {
      wanted: source => Boolean(source.queued),
      onFailed: async outcome => {
        const failures = (connectionFailures.current.get(id) ?? 0) + 1;
        connectionFailures.current.set(id, failures);
        // A connection failure stays in the line and goes when the connection is back.
        if (isConnectionFailure(outcome.cause) && failures < CONNECTION_ATTEMPTS) return;
        handedBack = true;
        await setRecordingDraftQueued(id, ownerId, false).catch(() => undefined);
      },
    }).then(outcome => {
      if (outcome.kind === 'accepted') settle(id);
      if (outcome.kind !== 'failed' || !handedBack) return;
      // Out of the line for this tab whatever the store answered: a refusal must not start it over and over.
      settle(id);
      if (outcome.cause === undefined || outcome.words) callbacks.current.onFailed(outcome.words ?? { key: callbacks.current.fallbackErrorKey });
    }).finally(() => {
      if (running.current === scope) running.current = null;
      setWorking(current => current?.scope === scope ? null : current);
    });
  // The rest is read at the start of an attempt; these decide whether one starts.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [nextId, drafts, paused, voice.isProcessing, working, ownerId, scope, settle]);

  const shown = new Map<string, QueuedTake>();
  for (const take of mine) {
    if (!take.saveFailed) shown.set(take.id, { id: take.id, recordedAt: take.recordedAt, state: isOnline ? 'waiting' : 'offline' });
  }
  for (const draft of listed ?? []) {
    if (!inLine(draft)) continue;
    shown.set(draft.id, { id: draft.id, recordedAt: draft.createdAt,
      state: free.has(draft.id) || mineIds.current.has(draft.id) ? (isOnline ? 'waiting' : 'offline') : 'working' });
  }
  const inWork = working?.scope === scope ? shown.get(working.id) : undefined;
  if (inWork) inWork.state = 'working';

  return {
    recordingKey: scope,
    transcriptionBlocked,
    /** Newest first, as the notes they become. */
    takes: [...shown.values()].sort((a, b) => a.recordedAt - b.recordedAt).reverse(),
    /** The device refused to keep these; their audio lives only on this screen. */
    unsaved: mine.flatMap<UnsavedTake>(take => take.saveFailed ? [{ id: take.id, blob: take.blob }] : []),
    enqueue,
    requeue,
    saveAgain: (id: string) => {
      const take = mine.find(item => item.id === id);
      if (take?.blob) void save(id, take.blob);
    },
    discardUnsaved: async (id: string) => {
      if (ownerId) await deleteRecordingDraft(id, ownerId).catch(() => undefined);
      settle(id);
    },
    /** Every take in the line: not an unfinished recording. */
    inLine,
  };
}
