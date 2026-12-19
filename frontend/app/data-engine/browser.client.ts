'use client';

import { onAuthStateChanged } from 'firebase/auth';

import { auth } from '@/services/firebaseAuth.service';
import { newClientId } from '@/utils/clientId';
import { getConnectivityStatus, subscribeToConnectivity } from '@/utils/connectivity';
import { knockNow } from '@/utils/connectivityKnock';
import { heldInSomeTab, holdWhileOpen } from '@/utils/openInTab';

import { collectAbandonedOrdinaryEditors } from './abandonedOrdinaryEditors.client';
import { createIndexedDbCheckpoints } from './checkpoint.client';
import { localCheckpointReserveStorage } from './checkpointReserve.client';
import { createIndexedDbCollectionCursors } from './collectionCursors.client';
import { CollectionReader } from './collections';
import { createIndexedDbCommitStore } from './commits.client';
import { watchDraftReserves } from './draftReserveLifecycle.client';
import { watchEditQueue } from './editDiagnostics.client';
import { ACTION_SLOT, actionEditorIdentity, editorIdentity, groupTitleFallbackEditorIdentity, retirableEditorIdentity, type TrackedActionOpening } from './editorIdentity';
import { DataEngine } from './engine';
import { HARD_QUESTION_GROUP_TITLE_CAPABILITY } from './hardQuestionEvidence';
import { createIndexedDbJournal } from './journal.client';
import { LocalWriteback } from './localWriteback';
import { createIndexedDbManualScopes } from './manualScopes.client';
import { createIndexedDbMembershipScopes } from './membershipScopes.client';
import { ResourceObserver } from './observer';
import { createOrdinaryEditorLeases } from './ordinaryEditorLeases.client';
import { createOutlineTitleDraftStore, type OutlineTitleDraftStore } from './outlineTitleDrafts.client';
import { localPlanCellEmergencyStorage } from './planCellEmergency.client';
import { recoveryPresenceKey } from './recoveryPresence';
import { createCommitCollectionWindow } from './retention.client';
import { DataEngineRuntime } from './runtime';
import { localServiceOrderReserveStorage } from './serviceOrderInputReserve.client';
import { createIndexedDbSnapshots } from './snapshots.client';
import { createFirestoreObservationSource } from './source.client';
import { createHttpEngineTransport } from './transport.client';
import { keepUndeliveredWork } from './undeliveredStorage.client';

import type { FailureAddress, ResourceRef } from './types';

/** A visible tab nobody has touched this long stops asking the server about quiet documents. */
const ATTENTION_MS = 10 * 60_000;
const ATTENTION_EVENTS = ['pointerdown', 'pointermove', 'keydown', 'wheel', 'touchstart'] as const;

export interface BrowserDataEngine {
  engine: DataEngine;
  outlineTitleDrafts?: OutlineTitleDraftStore;
  dispose(): void;
  /** Allocate once per editor opening; recovery of a previous lifetime is explicit. */
  editorId(resource: ResourceRef, slot?: string, intent?: TrackedActionOpening, withoutLease?: boolean): string;
}

// Only unfinished device copies outlive a provider; no account, read cache or transport lives here.
const retiredWrites = new LocalWriteback();
const outlineTitleDrafts = createOutlineTitleDraftStore(retiredWrites);

/** Create once per mounted provider and dispose its account/read/network lifecycle on unmount. */
export function createBrowserDataEngine({ onError }: { onError?: (error: unknown, about?: FailureAddress) => void } = {}): BrowserDataEngine {
  if (typeof window === 'undefined' || typeof document === 'undefined') throw new Error('DataEngine requires a browser');
  const report = onError ?? ((error: unknown) => { console.error('DataEngine background operation failed', error); });
  const tabId = newClientId();
  const transport = createHttpEngineTransport();
  const runtime = new DataEngineRuntime({ journal: createIndexedDbJournal(), transport });
  const observer = new ResourceObserver({ source: createFirestoreObservationSource(), transport });
  const snapshots = createIndexedDbSnapshots();
  const collections = new CollectionReader({ transport, observer, snapshots, cursors: createIndexedDbCollectionCursors(), onError: report });
  const editorLeases = createOrdinaryEditorLeases(navigator.locks);
  const commitCollection = createCommitCollectionWindow(editorLeases,
    editorLeases && (owner => collectAbandonedOrdinaryEditors(owner, editorLeases, 'one-shot')));
  const engine = new DataEngine({
    runtime, observer, transport, checkpoints: createIndexedDbCheckpoints(commitCollection.collect), collections,
    snapshots, operationId: newClientId, onError: report, localWriteback: retiredWrites,
    planCellEmergencyStorage: localPlanCellEmergencyStorage, serviceOrderReserveStorage: localServiceOrderReserveStorage, checkpointReserveStorage: localCheckpointReserveStorage,
    recoveryPresence: {
      hold: (owner, kind, id) => holdWhileOpen(recoveryPresenceKey(owner, kind, id)),
      held: (owner, kind, id) => heldInSomeTab(recoveryPresenceKey(owner, kind, id)),
    },
    commits: createIndexedDbCommitStore(commitCollection.collect, editorLeases), manualScopes: createIndexedDbManualScopes(commitCollection.collect),
    membershipScopes: createIndexedDbMembershipScopes(), deferCommitCollection: commitCollection.begin,
  });
  let active = true;
  let owner: string | null = null;
  // What the person did and what waits to be sent, for the technical report (owner, 2026-10-10).
  const stopEditDiagnostics = watchEditQueue(engine, () => owner);
  const stopDraftReserves = watchDraftReserves(engine);
  const stopKeepingUndelivered = keepUndeliveredWork(engine);
  let generation = 0;
  let retrying = false;
  let stopAuth: (() => void) | undefined;
  /**
   * The one answer to "is there a connection" (`utils/connectivity`), not the phone's flag of its own.
   * The engine used to follow only the `online`/`offline` events, so a phone that slept through the
   * `online` event kept every edit on the device after it woke on a working network
   * (BUG-20261010-engine-online-flag-not-reread-on-return). Now a return to the page re-reads the
   * phone and knocks, and the first answer from our server lets the engine send and read again.
   */
  const online = () => getConnectivityStatus();
  const visible = () => document.visibilityState === 'visible';
  const connectivityChanged = () => { if (active) engine.setOnline(online()); };
  // Someone at the screen. A hidden tab already reads nothing. On a computer a screen can stay lit
  // all night and Chrome may call a covered window visible, so a visible tab nobody has touched for
  // ATTENTION_MS pauses its server checks, and the first touch or return asks again at once
  // (ResourceObserver.setAttended). A touch device never pauses: its screen goes dark by itself and
  // its battery ends any session, while a lit iPad untouched for long is a preacher reading — the
  // very case the checks are for, since there a listener can die without a word.
  const pausesWhenUntouched = (navigator.maxTouchPoints ?? 0) <= 1;
  let lastAttention = Date.now();
  let attended = true;
  const attentionSeen = () => {
    lastAttention = Date.now();
    if (active && !attended) { attended = true; collections.setAttended(true); }
  };
  const visibilityChanged = () => {
    if (!active) return;
    // Attention first, so the return to the tab is checked at once rather than after a backoff.
    if (visible()) attentionSeen();
    engine.setVisible(visible());
  };
  // Apply browser restrictions before auth can synchronously activate delivery.
  connectivityChanged();
  visibilityChanged();
  const stopConnectivity = subscribeToConnectivity(connectivityChanged);
  document.addEventListener('visibilitychange', visibilityChanged);
  window.addEventListener('focus', visibilityChanged);
  window.addEventListener('pageshow', visibilityChanged);
  if (pausesWhenUntouched) for (const type of ATTENTION_EVENTS) window.addEventListener(type, attentionSeen, { capture: true, passive: true });
  const timer = window.setInterval(() => {
    if (active && pausesWhenUntouched && attended && Date.now() - lastAttention >= ATTENTION_MS) { attended = false; collections.setAttended(false); }
    if (!active || !owner || retrying) return;
    if (!online()) {
      // A hidden page does not knock on schedule, so edits typed before the screen went dark would
      // wait for the next look at it; one knock a minute lets them leave once the network is back.
      if (!visible() && engine.getPending().length > 0) void knockNow();
      return;
    }
    // Hidden or not: the retry only sends the person's own edits and reads nothing (engine.retry).
    retrying = true;
    const started = generation;
    void engine.retry().catch(error => {
      // Said through the engine, so each failure keeps what it was about (BUG-20261003-background-failure-without-address).
      if (active && generation === started) engine.reportFailure(error);
    }).finally(() => { retrying = false; });
  }, 60_000);
  const dispose = () => {
    if (!active) return;
    active = false;
    generation += 1;
    window.clearInterval(timer);
    stopConnectivity();
    document.removeEventListener('visibilitychange', visibilityChanged);
    window.removeEventListener('focus', visibilityChanged);
    window.removeEventListener('pageshow', visibilityChanged);
    for (const type of ATTENTION_EVENTS) window.removeEventListener(type, attentionSeen, { capture: true });
    stopAuth?.();
    stopEditDiagnostics();
    stopDraftReserves();
    stopKeepingUndelivered();
    engine.dispose();
  };
  try {
    stopAuth = onAuthStateChanged(auth, user => {
      if (!active) return;
      const nextOwner = user?.uid ?? null;
      const changedAccount = owner !== nextOwner;
      if (changedAccount) generation += 1;
      owner = nextOwner;
      // Engine owner/visibility/online setters already drain on eligible transitions.
      engine.setOwner(owner);
      if (changedAccount && nextOwner && editorLeases) {
        // Optional housekeeping; a blocked store keeps its rows for the next opening.
        void collectAbandonedOrdinaryEditors(nextOwner, editorLeases).catch(() => undefined);
      }
    }, error => { if (active) report(error); });
  } catch (error) {
    dispose();
    throw error;
  }
  // A clean checkpoint is compacted after ACK. Reusing its editor ID would restart
  // editGeneration at zero behind the durable dedupe watermark. Every page opening
  // therefore gets a new identity; DataDocumentProvider shares it within that page.
  return { engine, outlineTitleDrafts, dispose, editorId: (resource, slot = 'default', intent, withoutLease = false) => {
    const suffix = newClientId();
    if (slot !== ACTION_SLOT) return retirableEditorIdentity(tabId, resource, slot, suffix);
    if (intent && editorLeases && !withoutLease) return actionEditorIdentity(tabId, resource, suffix, intent);
    if (intent === HARD_QUESTION_GROUP_TITLE_CAPABILITY) return groupTitleFallbackEditorIdentity(tabId, resource, suffix);
    return editorIdentity(tabId, resource, slot, suffix);
  } };
}
