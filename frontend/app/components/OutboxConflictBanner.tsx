'use client';

import { useQueryClient } from '@tanstack/react-query';
import { doc } from 'firebase/firestore';
import { useCallback, useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';

import { SyncNotice } from '@/components/common/SyncNoticeDock';
import { OUTBOX_CHANGED_EVENT } from '@/components/OutboxDrain';
import { SaveConflictBanner } from '@/components/SaveConflictBanner';
import { getClientDb } from '@/config/firebaseClientDb';
import { isCollectionOnEngine } from '@/data-engine/clientPolicy';
import { discoverLegacyRecovery, exportLegacyRecovery, type LegacyRecoverySource } from '@/data-engine/legacyRecovery.client';
import { LegacyDataRecoveryNotice, useRemotePeek } from '@/data-engine/react.client';
import { useClipboard } from '@/hooks/useClipboard';
import { useDiscardQuestion } from '@/hooks/useConfirm';
import { useAuth } from '@/providers/AuthProvider';
import { conflictSafeUpdate, isStaleWriteError } from '@/services/conflictSafeUpdate.client';
import { pendingOutboxConflicts, recordOutboxRecoveryRefusal } from '@/services/outboxReplay.client';
import { listOutbox, markOutboxConflicted, removeFromOutbox, type OutboxEntry } from '@/services/writeOutbox.client';
import { BOX_IN_CARD } from '@/utils/phoneWidth';
import { useTranslation } from '@locales/useTranslation';

const SAVE_ERROR_KEY = 'common.saveError';
const CONFLICT_PENDING_LABEL_KEY = 'freshness.conflictPendingLabel';

/**
 * An edit made offline that the server REFUSED when it was replayed.
 *
 * Without this the queue is a place where text goes to die: the intent is stored,
 * the replay is turned away because the document moved on, and nobody is ever
 * told. Mounted app-wide, because the refusal surfaces on reconnect and the
 * person may be nowhere near the screen they typed it on.
 *
 * "Keep mine" is the ONLY path that overwrites, and only after the person chose
 * it: the replay itself never re-sends a refused intent with a fresh revision.
 */
/** One refusal: this entry, turned away at this revision. */
const refusalOf = (entry: OutboxEntry) => `${entry.id}@${entry.actualRevision ?? entry.baseRevision}`;

function LegacyConflictBanner() {
  const { user } = useAuth();
  const { t } = useTranslation();
  const { askBeforeDiscard, discardDialog, withdraw } = useDiscardQuestion('text');
  const { copyToClipboard } = useClipboard({
    onSuccess: () => { toast.success(t('freshness.copiedToast')); },
    onError: () => { toast.error(t(SAVE_ERROR_KEY)); },
  });
  const queryClient = useQueryClient();
  const peekRemote = useRemotePeek();
  const [conflicts, setConflicts] = useState<OutboxEntry[]>([]);
  const [stuck, setStuck] = useState(0);
  const [busy, setBusy] = useState(false);
  /**
   * The server's copy, once loaded — shown before the person lets their own text go.
   * Bound to the refusal it was loaded FOR — the entry AND the revision it was refused at:
   * with two refusals queued, resolving the first another way moves the second into view;
   * and the same entry refused again means the server moved since the preview was taken.
   * Either way an unbound preview would let "Keep the server's version" throw away text the
   * person never compared with what the server now holds.
   */
  const [theirs, setTheirs] = useState<{ refusal: string; value: Record<string, unknown> } | null>(null);

  const refresh = useCallback(() => {
    if (!user?.uid) {
      setConflicts([]);
      setStuck(0);
      return;
    }
    setConflicts(pendingOutboxConflicts(user.uid));
    // Entries that are neither written nor refused: still waiting for a reachable
    // server. They must be VISIBLE — a queue that quietly holds someone's text
    // while the app looks normal is the silent loss with extra steps.
    setStuck(listOutbox(user.uid).filter((e) => e.status === 'pending').length);
  }, [user?.uid]);

  // The DRAINING lives in `OutboxDrain`, mounted unconditionally by the layout:
  // this banner is hidden on the preaching-plan screen, and while the worker lived
  // here that screen had no worker at all — queued writes just waited, unseen.
  // Here we only re-read the queue whenever it changed.
  useEffect(() => {
    refresh();
    const onChanged = () => refresh();
    window.addEventListener(OUTBOX_CHANGED_EVENT, onChanged);
    return () => window.removeEventListener(OUTBOX_CHANGED_EVENT, onChanged);
  }, [refresh]);

  const entry = conflicts[0];
  const selection = JSON.stringify(entry);
  const current = useRef({ owner: user?.uid, selection });
  current.current = { owner: user?.uid, selection };
  useEffect(() => { withdraw(); }, [user?.uid, selection, withdraw]);
  const stillShown = () => Boolean(user?.uid && current.current.owner === user.uid
    && current.current.selection === selection
    && JSON.stringify(listOutbox(user.uid).find(candidate => candidate.id === entry.id)) === selection);


  if (!entry) {
    if (stuck === 0) return null;
    // Nothing was refused, but something is still waiting to be sent.
    return (
      <SyncNotice><div>
        <p
          role="status"
          className="mb-3 rounded-xl border border-amber-300 bg-amber-50 px-4 py-2 text-sm text-amber-900 dark:border-amber-500/40 dark:bg-amber-500/10 dark:text-amber-200"
        >
          {t('freshness.queuedPending', { count: stuck })}
        </p>
      </div></SyncNotice>
    );
  }

  /** Human-readable preview: the plain strings, for the one-line summary. */
  const previewText = Object.values(entry.patch)
    .filter((value): value is string => typeof value === 'string')
    .join(' · ');

  /**
   * EVERYTHING that was refused, losslessly.
   *
   * The preview above only sees top-level strings, and a group's block text lives
   * inside `templates`/`flow` arrays — so "copy my text" handed back a summary while
   * the actual paragraphs stayed invisible. Someone copying and then discarding lost
   * exactly what they thought they had saved. Structured values are rendered as
   * indented JSON: not pretty, but complete, and nothing is claimed that is not there.
   */
  const recoverableText = Object.entries(entry.patch)
    .filter(([field]) => !field.startsWith('rev.') && field !== 'updatedAt')
    .map(([field, value]) =>
      typeof value === 'string' ? `${field}: ${value}` : `${field}: ${JSON.stringify(value, null, 2)}`
    )
    .join('\n\n');

  /**
   * LOAD THEIRS FIRST, THEN discard mine.
   *
   * "Take theirs" used to only delete the queued intent, so the screen went on showing
   * the value that had just been thrown away — the person had neither version. And the
   * load must be judged: if it fails, discarding would destroy the only copy of the
   * refused text while promising a version that never arrived. A resolved
   * invalidateQueries() proves nothing — React Query resolves it when a refetch fails or
   * waits offline — so for a collection on the engine only the server's own copy, read
   * through the engine, allows the discard (a deployment with the engine off keeps the
   * previous behaviour).
   */
  const takeTheirs = async () => {
    if (busy) return;
    setBusy(true);
    try {
      if (isCollectionOnEngine(entry.collection)) {
        if (!peekRemote) throw new Error('The engine is not ready; the refused text stays');
        const snapshot = await peekRemote({ collection: entry.collection, id: entry.docId });
        if (snapshot.value === null || snapshot.metadata?.deleted) throw new Error('The other version is gone; the refused text stays');
        // Shown first; only "Keep the server's version" below lets the refused text go.
        setTheirs({ refusal: refusalOf(entry), value: snapshot.value });
        return;
      }
      await askBeforeDiscard(true, async () => {
        await queryClient.invalidateQueries();
        if (stillShown()) removeFromOutbox(entry.id);
      }, stillShown);
    } catch (error) {
      console.error('outbox: could not load the other version', error);
      toast.error(t(SAVE_ERROR_KEY));
    } finally {
      setBusy(false);
      refresh();
    }
  };

  /** Only a preview loaded for the entry now in view counts as seen. */
  const shownTheirs = theirs?.refusal === refusalOf(entry) ? theirs.value : null;

  /** The person has seen the server's version and keeps it: now the refused text may go. */
  const confirmTheirs = async () => {
    if (busy || !shownTheirs) return;
    setBusy(true);
    try {
      await queryClient.invalidateQueries();
      if (!stillShown()) return;
      removeFromOutbox(entry.id);
      setTheirs(null);
    } catch (error) {
      console.error('outbox: could not settle on the other version', error);
      toast.error(t(SAVE_ERROR_KEY));
    } finally {
      setBusy(false);
      refresh();
    }
  };

  /** The server's values for exactly the fields the refused change touched. */
  const theirsText = shownTheirs ? Object.keys(entry.patch)
    .filter((field) => !field.startsWith('rev.') && field !== 'updatedAt')
    .map((field) => {
      const value = field.split('.').reduce<unknown>((node, part) => (node && typeof node === 'object' ? (node as Record<string, unknown>)[part] : undefined), shownTheirs);
      return typeof value === 'string' ? `${field}: ${value}` : `${field}: ${JSON.stringify(value ?? null, null, 2)}`;
    })
    .join('\n\n') : '';

  /** Discard without loading anything — the document is GONE, so there is nothing to load. */
  const discardMissingTarget = () => {
    void askBeforeDiscard(true, () => {
      removeFromOutbox(entry.id);
      refresh();
    }, stillShown);
  };

  /**
   * THE TARGET IS GONE. Deleted from another device while this edit waited in the
   * queue, so there is no document to write into.
   *
   * "Keep mine" is deliberately absent here: it would call an update against a
   * missing document, fail every single time, and teach the person that the button
   * does nothing. What they actually need is their words — so the text is shown and
   * can be copied, and discarding is an explicit, separate act.
   */
  if (entry.targetMissing) {
    return (
      <SyncNotice><div>
        {discardDialog}
        <div
          role="alert"
          className="mb-3 rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-sm dark:border-amber-500/40 dark:bg-amber-500/10"
        >
          <p className="font-medium text-amber-900 dark:text-amber-200">
            {t('freshness.deletedElsewhereTitle')}
          </p>
          <p className="mt-0.5 text-amber-800/80 dark:text-amber-200/70">
            {t('freshness.deletedElsewhereBody')}
          </p>
          <pre className={`mt-2 max-h-64 overflow-auto whitespace-pre-wrap rounded-lg bg-white/70 ${BOX_IN_CARD[3]} py-2 text-gray-900 dark:bg-gray-900/40 dark:text-gray-100`}>
            {recoverableText || t(CONFLICT_PENDING_LABEL_KEY)}
          </pre>
          <div className="mt-3 flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => { void copyToClipboard(recoverableText); }}
              className="rounded-lg bg-amber-700 px-3 py-1.5 font-medium text-white transition-colors hover:bg-amber-800"
            >
              {t('freshness.copyTextAction')}
            </button>
            <button
              type="button"
              onClick={discardMissingTarget}
              className="rounded-lg border border-amber-300 px-3 py-1.5 font-medium text-amber-900 transition-colors hover:bg-amber-100 dark:border-amber-500/40 dark:text-amber-200 dark:hover:bg-amber-500/20"
            >
              {t('freshness.discardAction')}
            </button>
          </div>
        </div>
      </div></SyncNotice>
    );
  }

  const keepMine = async () => {
    if (busy) return;
    setBusy(true);
    try {
      // Deliberate overwrite: state the revision the server held AT REFUSAL.
      await conflictSafeUpdate(
        doc(getClientDb(), entry.collection, entry.docId),
        entry.patch as Parameters<typeof conflictSafeUpdate>[1],
        `${entry.collection}/${entry.docId} not found`,
        { aggregate: entry.aggregate, expectedRevision: entry.actualRevision ?? entry.baseRevision }
      );
      removeFromOutbox(entry.id);
    } catch (error) {
      // Refused AGAIN because the document moved on between the first refusal and
      // this click. Re-aim at what the server holds now, or every further press
      // would resend the same outdated number and the button would never work.
      if (isStaleWriteError(error)) {
        markOutboxConflicted(entry.id, error.actualRevision);
      } else {
        recordOutboxRecoveryRefusal(entry.id, error);
      }
      window.dispatchEvent(new Event(OUTBOX_CHANGED_EVENT));
      console.error('outbox: keep-mine failed', error);
    } finally {
      setBusy(false);
      refresh();
    }
  };

  // NO container classes of its own: the layout already provides the page gutter,
  // and adding `mx-auto/px-*` here leaked a page-level container into every screen.
  return (
    <SyncNotice><div>
      {discardDialog}
      <SaveConflictBanner
        entityKey="entityRecord"
        pendingText={previewText || t(CONFLICT_PENDING_LABEL_KEY)}
        onKeepMine={keepMine}
        onTakeTheirs={takeTheirs}
        busy={busy}
        className="mb-3"
      />
      {shownTheirs && (
        <div role="region" aria-label={t('freshness.theirsNowTitle')} className="mb-3 rounded-xl border border-amber-300 bg-white/70 px-4 py-3 text-sm dark:border-amber-500/40 dark:bg-black/20">
          <p className="font-medium text-amber-900 dark:text-amber-200">{t('freshness.theirsNowTitle')}</p>
          <pre className="mt-2 max-h-64 overflow-auto whitespace-pre-wrap text-gray-900 dark:text-gray-100">{theirsText}</pre>
          <div className="mt-3 flex flex-wrap gap-2">
            <button type="button" disabled={busy} onClick={() => { void confirmTheirs(); }} className="rounded-lg bg-amber-700 px-3 py-1.5 font-medium text-white transition-colors hover:bg-amber-800 disabled:opacity-60">
              {t('freshness.confirmTakeTheirs')}
            </button>
            <button type="button" disabled={busy} onClick={() => setTheirs(null)} className="rounded-lg border border-amber-300 px-3 py-1.5 font-medium text-amber-900 transition-colors hover:bg-amber-100 dark:border-amber-500/40 dark:text-amber-200 dark:hover:bg-amber-500/20">
              {t('common.back')}
            </button>
          </div>
        </div>
      )}
      {/* EVERYTHING that was refused, not just the one-line preview. A group's block
          text lives inside `flow`/`templates` arrays, so the summary above showed a
          title while the paragraphs stayed invisible — the person was choosing between
          "mine" and "theirs" without being able to see what "mine" was. */}
      <div className="mb-3 rounded-xl border border-amber-200 bg-amber-50/60 px-4 py-3 text-sm dark:border-amber-500/30 dark:bg-amber-500/5">
        <pre className="max-h-64 overflow-auto whitespace-pre-wrap text-gray-900 dark:text-gray-100">
          {recoverableText || t(CONFLICT_PENDING_LABEL_KEY)}
        </pre>
        <button
          type="button"
          onClick={() => { void copyToClipboard(recoverableText); }}
          className="mt-2 rounded-lg border border-amber-300 px-3 py-1.5 font-medium text-amber-900 transition-colors hover:bg-amber-100 dark:border-amber-500/40 dark:text-amber-200 dark:hover:bg-amber-500/20"
        >
          {t('freshness.copyTextAction')}
        </button>
      </div>
    </div></SyncNotice>
  );
}


export function OutboxConflictBanner() {
  const { user } = useAuth();
  return <>
    <LegacyDataRecoveryNotice />
    {user?.uid && <LegacyRecoveryBanner key={`recovery:${user.uid}`} owner={user.uid} />}
    <LegacyConflictBanner key={`conflict:${user?.uid ?? 'signed-out'}`} />
  </>;
}

function LegacyRecoveryBanner({ owner }: { owner: string }) {
  const { t } = useTranslation();
  const [sources, setSources] = useState<LegacyRecoverySource[]>([]);
  const [error, setError] = useState(false);
  const { copyToClipboard, isLoading } = useClipboard({
    onSuccess: () => { toast.success(t('freshness.copiedToast')); },
    onError: () => { setError(true); },
  });
  useEffect(() => {
    const refresh = () => {
      try {
        setSources(discoverLegacyRecovery(owner).filter(source => source.kind === 'outbox'
          && (source.status === 'migration-required' || source.status === 'blocked')));
        setError(false);
      } catch {
        setError(true);
      }
    };
    refresh();
    window.addEventListener(OUTBOX_CHANGED_EVENT, refresh);
    window.addEventListener('storage', refresh);
    return () => {
      window.removeEventListener(OUTBOX_CHANGED_EVENT, refresh);
      window.removeEventListener('storage', refresh);
    };
  }, [owner]);
  const download = (source: LegacyRecoverySource) => {
    let url: string | undefined;
    try {
      const raw = exportLegacyRecovery(source, owner);
      url = URL.createObjectURL(new Blob([raw], { type: 'application/json' }));
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = 'saved-local-change.json';
      anchor.click();
    } catch {
      setError(true);
    } finally {
      if (url) URL.revokeObjectURL(url);
    }
  };
  if (!error && sources.length === 0) return null;
  return <SyncNotice>
    {error && <p role="alert">{t('legacyRecovery.actionFailed')}</p>}
    {sources.map(source => <section key={source.id} role="alert" className="mb-3 rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-sm dark:border-amber-500/40 dark:bg-amber-500/10">
      <p className="font-medium">{t(source.status === 'migration-required' ? 'legacyRecovery.title' : 'legacyRecovery.blockedTitle')}</p>
      <p className="mt-1">{t('legacyRecovery.body')}</p>
      <p className="mt-1 text-xs">{source.resource?.collection}/{source.documentId} · {source.aggregate}</p>
      <details className="mt-2">
        <summary>{t('legacyRecovery.preview')}</summary>
        <pre className="mt-2 max-h-64 overflow-auto whitespace-pre-wrap">{source.raw}</pre>
      </details>
      <div className="mt-3 flex flex-wrap gap-2">
        <button type="button" disabled={isLoading} onClick={() => { void copyToClipboard(exportLegacyRecovery(source, owner)); }} className="rounded-lg border border-amber-300 px-3 py-1.5">{t('legacyRecovery.copy')}</button>
        <button type="button" onClick={() => download(source)} className="rounded-lg border border-amber-300 px-3 py-1.5">{t('legacyRecovery.export')}</button>
      </div>
    </section>)}
  </SyncNotice>;
}
