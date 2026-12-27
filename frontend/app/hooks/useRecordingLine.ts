import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { useOnlineStatus } from '@/hooks/useOnlineStatus';
import { useRecordingDrafts } from '@/hooks/useRecordingDrafts';
import { newClientId } from '@/utils/clientId';
import { isConnectionFailure } from '@/utils/connectionFailure';
import { deleteRecordingDraft, listRecordingDrafts, saveRecordingDraft, setRecordingDraftQueued } from '@/utils/recordingDraftStore';

import type { AttemptHooks, DictationOutcome } from '@/hooks/useTextDictation';
import type { FailureWords } from '@/utils/actionFailureMessage';
import type { RecordingDraft, RecordingDraftContext } from '@/utils/recordingDraftStore';

/** Where a take belongs in the recording store. */
export type TakePlace = Pick<RecordingDraft, 'destination'> & { context: RecordingDraftContext; contextId: string };

interface RecordingLineOptions {
  /** The account and the destination: what was read or recorded for another one never shows here. */
  scope: string;
  /** One destination of the store; absent, the line takes every recording of the account that `belongs`. */
  context?: RecordingDraftContext;
  contextId?: string;
  /** Must keep its identity between renders. */
  belongs?: (draft: RecordingDraft) => boolean;
  /** Turns one take into what it becomes, durably; the audio is let go by whoever kept the result. */
  attempt: (draft: RecordingDraft, hooks: AttemptHooks) => Promise<DictationOutcome>;
  /** The attempt's own owner is at work. */
  busy?: boolean;
  /** The month's allowance is spent. */
  blocked: boolean;
  /** Nothing new is started meanwhile (a read-only screen); a take already in work is finished. */
  paused: boolean;
  /** The take could not be recognized and now waits for the person as an «unfinished recording». */
  onFailed: (words: FailureWords) => void;
  fallbackErrorKey: string;
}

/** A take the device has not kept yet; from then on the store alone speaks for it. */
interface OwnTake { id: string; scope: string; recordedAt: number; blob: Blob; saveFailed: boolean; place: TakePlace }
export interface QueuedTake { id: string; recordedAt: number; state: 'working' | 'waiting' | 'offline'; place: Partial<TakePlace> }
export interface UnsavedTake { id: string; blob: Blob; place: TakePlace }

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
export function useRecordingLine(options: RecordingLineOptions) {
  const { scope, context, contextId, belongs, paused, busy = false, blocked } = options;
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
  const { drafts: unfinished, loading, ownerId } = useRecordingDrafts(context, contextId);
  const drafts = useMemo(() => belongs ? unfinished.filter(belongs) : unfinished, [unfinished, belongs]);
  const readAll = useCallback(async () => {
    if (!ownerId) return [];
    const found = await listRecordingDrafts({ ownerId, context, contextId });
    return belongs ? found.filter(belongs) : found;
  }, [ownerId, context, contextId, belongs]);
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
    void readAll()
      .then(found => { if (active) setAll({ scope, drafts: found }); })
      // An older full list would show finished takes as being in work and hold the line behind them.
      .catch(() => { if (active) setAll({ scope, drafts }); });
    return () => { active = false; };
  }, [drafts, loading, ownerId, readAll, scope]);

  const save = async (id: string, blob: Blob, place: TakePlace) => {
    try {
      if (!ownerId) throw new Error('Recording owner is required');
      await saveRecordingDraft({ id, ownerId, ...place, blob, mimeType: blob.type || 'audio/webm', queued: true });
      // Listed before its own row goes, so it does not blink; whoever finishes it, its row goes with it.
      const found = await readAll().catch(() => null);
      if (found) setAll({ scope, drafts: found });
      update(id, () => null);
    } catch {
      update(id, take => ({ ...take, saveFailed: true }));
    }
  };
  const enqueue = (blob: Blob, place: TakePlace) => {
    const id = newClientId();
    mineIds.current.add(id);
    setOwn(takes => [...takes, { id, scope, recordedAt: Date.now(), blob, saveFailed: false, place }]);
    void save(id, blob, place);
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
  const inLine = useCallback((draft: RecordingDraft) => Boolean(draft.queued) && !settled.has(draft.id)
    && (!blocked || draft.transcript !== undefined),
    [settled, blocked]);
  const line = drafts.filter(inLine).sort((a, b) => a.createdAt - b.createdAt);
  const free = new Set(drafts.map(draft => draft.id));
  const listed = all?.scope === scope ? all.drafts : null;
  // An earlier take can still be in work of a screen that was left, or of another tab: its text comes first.
  const earlierInWork = (draft: RecordingDraft) => !listed || listed.some(other =>
    inLine(other) && !free.has(other.id) && other.createdAt < draft.createdAt);
  const head = line.find(draft => isOnline || draft.transcript !== undefined);
  // A take of another tab, or one left by a closed one, is taken up only by the screen in front; the later ones wait for it.
  const next = head && !earlierInWork(head) && (mineIds.current.has(head.id) || document.visibilityState === 'visible') ? head : undefined;
  const nextId = next?.id;

  useEffect(() => {
    if (!next || !ownerId || paused || busy || running.current === scope) return;
    running.current = scope;
    setWorking({ id: next.id, scope });
    const { id } = next;
    if (next.sentAgain) sentAgain.current.set(id, next.createdAt);
    let handedBack = false;
    void callbacks.current.attempt(next, {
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
      // Said only on the screen it was dictated on.
      if (callbacks.current.scope === scope && (outcome.cause === undefined || outcome.words)) callbacks.current.onFailed(outcome.words ?? { key: callbacks.current.fallbackErrorKey });
    }).finally(() => {
      if (running.current === scope) running.current = null;
      setWorking(current => current?.scope === scope ? null : current);
    });
  // The rest is read at the start of an attempt; these decide whether one starts.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [nextId, drafts, paused, busy, working, ownerId, scope, settle]);

  const shown = new Map<string, QueuedTake>();
  for (const take of mine) {
    if (!take.saveFailed) shown.set(take.id, { id: take.id, place: take.place, recordedAt: take.recordedAt, state: isOnline ? 'waiting' : 'offline' });
  }
  for (const draft of listed ?? []) {
    if (!inLine(draft)) continue;
    shown.set(draft.id, { id: draft.id, place: draft, recordedAt: draft.createdAt,
      state: free.has(draft.id) || mineIds.current.has(draft.id) ? (isOnline ? 'waiting' : 'offline') : 'working' });
  }
  const inWork = working?.scope === scope ? shown.get(working.id) : undefined;
  if (inWork) inWork.state = 'working';

  return {
    /** Newest first, as the notes they become. */
    takes: [...shown.values()].sort((a, b) => a.recordedAt - b.recordedAt).reverse(),
    /** The device refused to keep these; their audio lives only on this screen. */
    unsaved: mine.flatMap<UnsavedTake>(take => take.saveFailed ? [{ id: take.id, blob: take.blob, place: take.place }] : []),
    enqueue,
    requeue,
    saveAgain: (id: string) => {
      const take = mine.find(item => item.id === id);
      if (take) void save(id, take.blob, take.place);
    },
    discardUnsaved: async (id: string) => {
      if (ownerId) await deleteRecordingDraft(id, ownerId).catch(() => undefined);
      settle(id);
    },
    /** Every take in the line: not an unfinished recording. */
    inLine,
    /** What the take became is on screen: its row goes at once, not when the audio is let go. */
    settle,
    /** When a take the person sent again was spoken; its place is below those spoken after it. */
    spokenAt: (id: string) => sentAgain.current.get(id),
  };
}
