'use client';

import { CHECKPOINT_ROW, PROTECTED_CHECKPOINT_ROW_KINDS } from './checkpointKeys';
import { checkpointsHoldQueue } from './checkpointReferences.client';
import { captureLifetimeEditor, manualScopeParentPrefix, protectedSermonRecoveryKind, retirableManualParent,
  RETIRABLE_EDITOR_PREFIX, RETIRABLE_MANUAL_SCOPE_PREFIX, sharesEditorOpening } from './editorIdentity';
import { HARD_QUESTION_GROUP_TITLE_CAPABILITY, hasHardQuestionEvidence } from './hardQuestionEvidence';
import { collectReleasedAtomicGenerations } from './leasedAtomicRetention.client';
import { awaitingManualReceipt, type ManualScopeRecord } from './manualScope';
import { GUARDED_MEMBERSHIP_REQUEST_KINDS, guardedMembershipRequestKind } from './membershipStageKey';
import { hasQueuedCreationRowFields } from './rowFieldAutosave';
import { createEngineStorageTransaction, engineOwnerRange, type StorageRead } from './storage.client';
import { readDraftActionTimes } from './storedActionTimes';

import type { CommitRequest } from './commits';
import type { EditorRecord } from './controller';
import type { ManualStorageRecord } from './manualScopes.client';
import type { OrdinaryEditorLeases } from './ordinaryEditorLeases.client';

const HARD_QUESTION_GROUP_TITLE_REQUEST = `${HARD_QUESTION_GROUP_TITLE_CAPABILITY}-request` as const;

export const COMMIT_ROW_KINDS = ['request', 'atomic-request', 'creation-request', 'council-carry-request',
  ...GUARDED_MEMBERSHIP_REQUEST_KINDS, 'analysis-reshape-request', 'hard-question-group-create-request', 'hard-question-reorder-request', 'hard-question-evidence-request', HARD_QUESTION_GROUP_TITLE_REQUEST, 'ordered-delete-request', 'sermon-note-text-request', 'sermon-scratch-removal-request', 'sermon-scratch-text-recovery-request', 'sermon-amended-sketch-request'] as const;

type CommitRow = Pick<CommitRequest, 'owner' | 'editorId' | 'editGeneration' | 'atomic' | 'deleteAfter' | 'sermonNoteText' | 'scratchRemoval' | 'scratchTextRecovery' | 'isolatedHardQuestionEvidence' | 'hardQuestionGroupTitleActions' | 'retentionScope'>;
function commitRowKind(request: CommitRow): typeof COMMIT_ROW_KINDS[number] {
  // Older collectors must not add an obsolete generation marker for this request.
  const guarded = guardedMembershipRequestKind(request);
  if (guarded) return guarded;
  // Older bundles must not adopt a sketch request whose receipt they cannot review.
  if (protectedSermonRecoveryKind(request.editorId) === 'sermon-amended-sketch') return 'sermon-amended-sketch-request';
  if (request.scratchTextRecovery) return 'sermon-scratch-text-recovery-request';
  if (request.scratchRemoval) return 'sermon-scratch-removal-request';
  if (request.sermonNoteText) return 'sermon-note-text-request';
  if (request.deleteAfter !== undefined) return 'ordered-delete-request';
  if (request.hardQuestionGroupTitleActions) return HARD_QUESTION_GROUP_TITLE_REQUEST;
  switch (request.atomic?.kind) {
    case 'analysis-reshape': return 'analysis-reshape-request';
    case 'hard-question-group-create': return 'hard-question-group-create-request';
    case 'hard-question-reorder': return 'hard-question-reorder-request';
    case 'council-carry': return 'council-carry-request';
    case 'create-member': return 'creation-request';
    default:
      if (request.atomic) return 'atomic-request';
      return request.isolatedHardQuestionEvidence ? 'hard-question-evidence-request' : 'request';
  }
}
export function isolateHardQuestionEvidence(request: CommitRequest): CommitRequest {
  if (commitRowKind(request) !== 'request' || !hasHardQuestionEvidence(request)) return request;
  return { ...request, isolatedHardQuestionEvidence: true };
}

export const commitRowKey = (request: CommitRow, kind: string = commitRowKind(request)): IDBValidKey =>
  [kind, request.owner, request.editorId, request.editGeneration];
export const activeOrdinaryEditorKey = (owner: string, editorId: string): IDBValidKey => ['ordinary-editor', owner, editorId];
export const commitGenerationKey = (request: Pick<CommitRequest, 'owner' | 'editorId'>): IDBValidKey => ['generation', request.owner, request.editorId];
export const manualStorageKey = (owner: string, scopeId: string): IDBValidKey => ['manual', owner, scopeId];

export function removeRetiredManualScope(store: IDBObjectStore, owner: string, scopeId: string): void {
  store.delete(manualStorageKey(owner, scopeId));
  store.delete(commitGenerationKey({ owner, editorId: scopeId }));
}

function ownsTerminalManualWatermark(row: ManualStorageRecord | undefined, owner: string, parent: string, scope: string): boolean {
  return row?.record === null && row.owner === owner && row.parentEditorId === parent && row.scopeId === scope
    && Array.isArray(row.commitReferences) && !row.commitReferences.length;
}

/** Called after the parent admission is removed, in the same transaction. */
export function retireCleanManualScopes(store: IDBObjectStore, read: StorageRead, owner: string, parent: string, done: () => void): void {
  const prefix = manualScopeParentPrefix(parent);
  const range = IDBKeyRange.bound(['manual', owner, prefix], ['manual', owner, prefix + '\uffff']);
  read(store.getAllKeys(range), keys => {
    let remaining = keys.length;
    if (!remaining) { done(); return; }
    for (const key of keys) read(store.get(key), (row: ManualStorageRecord | undefined) => {
      const scope = Array.isArray(key) && typeof key[2] === 'string' ? key[2] : null;
      if (scope && retirableManualParent(scope) === parent && ownsTerminalManualWatermark(row, owner, parent, scope)) {
        removeRetiredManualScope(store, owner, scope);
      }
      if (!--remaining) done();
    });
  });
}

export const commitProjectionKey = (owner: string, id: string): IDBValidKey => ['reference', owner, 'projection', id];
/** Separate from editor projection: even older checkpoint writers must retain uncached ACKs. */
export const commitSnapshotKey = (owner: string, id: string): IDBValidKey => ['reference', owner, 'accepted-cache', id];
export const commitCaptureKey = (owner: string, scopeId: string, id: string): IDBValidKey => ['reference', owner, 'capture', scopeId, id];
export const commitDependencyKey = (owner: string, id: string): IDBValidKey => ['reference', owner, 'dependency', id];

/** Each capability has its own range so older bundles cannot prepare unsupported participants. */
export function readCommitRows(store: IDBObjectStore, read: StorageRead, owner: string, done: (requests: CommitRequest[]) => void,
  remember?: (key: IDBValidKey, request: CommitRequest) => void, verified?: readonly CommitRequest[]): void {
  const batches: CommitRequest[][] = [];
  let remaining = COMMIT_ROW_KINDS.length;
  COMMIT_ROW_KINDS.forEach((kind, position) => {
    const range = engineOwnerRange(kind, owner);
    if (kind === 'request' && verified?.length) {
      // Preserve native order, including unrelated rows that have no identity entry.
      const known = new Map(verified.map(row => [JSON.stringify(commitRowKey(row)), row]));
      read(store.getAllKeys(range), keys => {
        const values: CommitRequest[] = [];
        batches[position] = values;
        let left = keys.length;
        const finish = () => { if (!left && !--remaining) done(batches.flat()); };
        keys.forEach((key, i) => {
          const row = known.get(JSON.stringify(key));
          if (row) { values[i] = row; left--; }
          else read(store.get(key), value => { values[i] = readDraftActionTimes(value, 'commit'); left--; finish(); });
        });
        finish();
      });
      return;
    }
    read(store.getAll(range), (values: CommitRequest[]) => {
      const decoded = values.map(value => readDraftActionTimes(value, 'commit'));
      batches[position] = decoded;
      const finish = () => { if (!--remaining) done(batches.flat()); };
      if (!remember || !values.length) { finish(); return; }
      read(store.getAllKeys(range), keys => {
        // Both arrays use the native key order in this transaction.
        if (keys.length === values.length) keys.forEach((key, index) => remember(key, decoded[index]));
        finish();
      });
    });
  });
}

/** Read only the immutable request identities needed for one projection. */
export function readCommitIdentities(store: IDBObjectStore, read: StorageRead, owner: string, ids: readonly string[],
  done: (requests: Map<string, CommitRequest>) => void): void {
  const unique = [...new Set(ids)];
  const requests = new Map<string, CommitRequest>();
  let remaining = unique.length;
  if (!remaining) { done(requests); return; }
  const finish = () => { if (!--remaining) done(requests); };
  for (const id of unique) read(store.get(['identity', owner, id]), (key: IDBValidKey | undefined) => {
    if (!key) { finish(); return; }
    read(store.get(key), (request: CommitRequest | undefined) => {
      if (request?.owner === owner && request.id === id) requests.set(id, readDraftActionTimes(request, 'commit'));
      finish();
    });
  });
}

export function checkpointCommitReferences(record: unknown): string[] {
  // Prepared legacy commands belong to the older journal, not the request store.
  const value = record as Partial<EditorRecord> | undefined;
  const pending = checkpointPending(record);
  if (!pending) return [];
  return Object.keys(pending).filter(id => id !== value?.prepared?.operationId);
}

function checkpointPending(record: unknown) {
  const pending = (record as Partial<EditorRecord> | undefined)?.checkpoint?.pending;
  return typeof pending === 'object' && pending !== null && !Array.isArray(pending) ? pending : undefined;
}

function retainAtomicParticipants(requests: readonly CommitRequest[], references: Set<string>): void {
  // Keep a complete participant group while any side still needs delivery,
  // projection or recovery. Otherwise one editor could compact the other's ACK.
  let expanded: boolean;
  do {
    expanded = false;
    for (const request of requests) if (request.atomic && (references.has(request.id)
      || !['acknowledged', 'cancelled'].includes(request.state) || request.unfinalized.length)) {
      for (const id of request.atomic.participants) if (!references.has(id)) { references.add(id); expanded = true; }
    }
  } while (expanded);
}

/** While a pre-acknowledgement row save is pending, later typing can still need its creation chain. */
function retainCreationRowHistory(requests: readonly CommitRequest[], references: Set<string>): void {
  // An empty capture can be a row addition. Missing captures still use the legacy initialization rule.
  const pending = requests.filter(request => (request.state === 'queued' || request.state === 'prepared') && request.predecessor
    && !request.atomic && request.value !== null && request.baseline.value === null && request.baseline.metadata === null
    && hasQueuedCreationRowFields(request.baseline.resource.collection)
    && (request.creationRowOpening || (request.state === 'queued' && !request.initialized)));
  if (!pending.length) return;
  const byId = new Map(requests.map(request => [request.id, request]));
  const visited = new Set<string>();
  for (const request of pending) {
    const { collection, id } = request.baseline.resource;
    let prior = byId.get(request.predecessor!);
    if (!prior || (!request.creationRowOpening && !sharesEditorOpening(prior.editorId, request.editorId))) continue;
    while (prior && !visited.has(prior.id) && !prior.atomic && prior.owner === request.owner
      && prior.baseline.value === null && prior.baseline.metadata === null
      && prior.baseline.resource.collection === collection && prior.baseline.resource.id === id
      && !['conflict', 'refused', 'cancelled'].includes(prior.state)) {
      visited.add(prior.id);
      references.add(prior.id);
      prior = prior.predecessor ? byId.get(prior.predecessor) : undefined;
    }
  }
}

/** Leave payload collection to an existing maintenance pass; keep all reference mutations immediate. */
export const deferCollection: typeof collectCommitRows = (_store, _read, _owner, finish) => finish();

/** Run in the same transaction as checkpoint/manual mutations: no recovery read can
 * introduce a dangling reference after this transaction has removed its payload. */
export function collectCommitRows(store: IDBObjectStore, read: StorageRead, owner: string, done: () => void): void {
  let requests: CommitRequest[] = [];
  const references = new Set<string>();
  const meetingStages = new Map<string, ManualScopeRecord>();
  let remaining = 3;
  const collectible = (request: CommitRequest) => ['acknowledged', 'cancelled'].includes(request.state)
    && !request.unfinalized.length && !references.has(request.id);
  const removeCollectedRequests = () => {
    retainAtomicParticipants(requests, references);
    const watermarks = new Map<string, number>();
    for (const request of requests) {
      if (!collectible(request)) continue;
      store.delete(commitRowKey(request));
      store.delete(commitDependencyKey(owner, request.id));
      store.delete(['identity', owner, request.id]);
      // The closed stage itself prevents further capture with this identity.
      if (!guardedMembershipRequestKind(request)) {
        watermarks.set(request.editorId, Math.max(watermarks.get(request.editorId) ?? 0, request.editGeneration));
      }
    }
    // One monotonic generation watermark per editor, rather than one row per Save.
    let pending = watermarks.size;
    if (!pending) { done(); return; }
    for (const [editorId, through] of watermarks) {
      const key = commitGenerationKey({ owner, editorId });
      const collected = () => { if (!--pending) done(); };
      const protect = () => read(store.get(key), (previous: { through: number } | undefined) => {
        store.put({ through: Math.max(previous?.through ?? 0, through) }, key);
        collected();
      });
      const lifetime = captureLifetimeEditor(editorId);
      if (lifetime) {
        read(store.get(activeOrdinaryEditorKey(owner, lifetime)), active => {
          if (active) protect();
          else { store.delete(key); collected(); }
        });
      } else protect();
    }
  };
  const readCheckpointReferences = (values: unknown[]) => {
    for (const record of values) for (const id of checkpointCommitReferences(record)) references.add(id);
  };
  const finish = () => {
    if (--remaining) return;
    retainCreationRowHistory(requests, references);
    for (const request of requests) {
      if (!request.initialized && request.predecessor) references.add(request.predecessor);
      const stage = meetingStages.get(request.editorId);
      // The renderer can stop after queuing a Save and before recording its form receipt.
      if (stage && awaitingManualReceipt(stage, request)) references.add(request.id);
    }
    // Only sermon Saves can have a protected copy. Look for cold copies without a
    // reference envelope only when a sermon Save would otherwise be collected.
    if (!requests.some(request => collectible(request) && request.baseline.resource.collection === 'sermons')) {
      removeCollectedRequests();
      return;
    }
    let unchecked = PROTECTED_CHECKPOINT_ROW_KINDS.length;
    for (const kind of PROTECTED_CHECKPOINT_ROW_KINDS) read(store.getAll(engineOwnerRange(kind, owner)), values => {
      readCheckpointReferences(values);
      if (!--unchecked) removeCollectedRequests();
    });
  };
  const readReferences = (kind: 'manual' | 'reference') => {
    read(store.getAll(engineOwnerRange(kind, owner)), values => {
      for (const envelope of values as Array<{ commitReferences?: string[]; record?: ManualScopeRecord | null }>) {
        for (const id of envelope.commitReferences ?? []) references.add(id);
        if (kind === 'manual' && envelope.record?.active && envelope.record.autosaveGroupMeeting) {
          meetingStages.set(envelope.record.scopeId, envelope.record);
        }
      }
      finish();
    });
  };
  read(store.getAll(engineOwnerRange(CHECKPOINT_ROW, owner)), (values: unknown[]) => {
    readCheckpointReferences(values);
    checkpointsHoldQueue(store, read, owner, references, COMMIT_ROW_KINDS, held => {
      if (held) return done();
      readCommitRows(store, read, owner, rows => { requests = rows; finish(); });
      readReferences('manual');
      readReferences('reference');
    });
  });
}

// Give consecutive writes one sweep while keeping released payloads out of later queue reads.
const COLLECTION_BATCH_SIZE = 32;
// A second tab can release a payload without notifying this page.
const QUIET_PASSES_PER_SWEEP = 128;

/** Ordinary callers keep eager collection. A batched collector can postpone work that only adds to the queue. */
export type CommitCollector = typeof collectCommitRows & {
  quiet?: typeof collectCommitRows;
  released?: (owner: string) => void;
};

/** Release references in the original transaction. Only postpone the scan for removable payloads. */
export function createCommitCollectionWindow(leases?: Pick<OrdinaryEditorLeases, 'runIfFree'>,
  collectActionAdmissions?: (owner: string) => Promise<void>) {
  const transaction = createEngineStorageTransaction();
  const passes = new Map<string, { count: number; writes: number }>();
  // One scheduling hint for the current owner. Never reuse a request, an answer or a reference
  // across transactions. Switching accounts or reopening the page always starts with a sweep.
  let sweptOwner: string | undefined;
  let quietPasses = 0;
  const canSkip = (owner: string) => sweptOwner === owner && ++quietPasses < QUIET_PASSES_PER_SWEEP;
  const invalidate = (owner: string) => { if (sweptOwner === owner) sweptOwner = undefined; };
  const sweep: typeof collectCommitRows = (store, read, owner, done) => {
    sweptOwner = owner;
    quietPasses = 0;
    // A failed watermark write rolls the entire sweep back. The next transaction must retry.
    store.transaction.addEventListener('abort', () => invalidate(owner), { once: true });
    collectCommitRows(store, read, owner, done);
  };
  const collect: CommitCollector = (store, read, owner, done) => {
    const pass = passes.get(owner);
    if (pass) {
      pass.writes += 1;
      if (pass.writes < COLLECTION_BATCH_SIZE) { invalidate(owner); done(); return; }
      pass.writes = 0;
    }
    sweep(store, read, owner, done);
  };
  collect.released = invalidate;
  collect.quiet = (store, read, owner, done) => {
    if (canSkip(owner)) { done(); return; }
    collect(store, read, owner, done);
  };
  const begin = (owner: string) => {
    const pass = passes.get(owner) ?? { count: 0, writes: 0 };
    passes.set(owner, pass);
    pass.count += 1;
    return async () => {
      pass.count -= 1;
      if (pass.count) return;
      passes.delete(owner);
      await transaction<void>('readwrite', (store, read, done) => {
        const compact = () => {
          if (canSkip(owner)) done(undefined);
          else sweep(store, read, owner, () => done(undefined));
        };
        // An older page may have swept a request after its editor retired.
        const scans = [['generation', RETIRABLE_EDITOR_PREFIX], ['generation', RETIRABLE_MANUAL_SCOPE_PREFIX],
          ['manual', RETIRABLE_MANUAL_SCOPE_PREFIX]] as const;
        let checking = scans.length;
        const checked = () => { if (!--checking) compact(); };
        for (const [kind, prefix] of scans) {
          const range = IDBKeyRange.bound([kind, owner, prefix], [kind, owner, prefix + '\uffff']);
          read(store.getAllKeys(range), keys => {
            const editors = keys.flatMap(key => {
              const editorId = Array.isArray(key) && typeof key[2] === 'string' ? key[2] : null;
              const lifetime = editorId && captureLifetimeEditor(editorId);
              return editorId && lifetime ? [{ editorId, lifetime }] : [];
            });
            let remaining = editors.length;
            if (!remaining) { checked(); return; }
            const visited = () => { if (!--remaining) checked(); };
            for (const { editorId, lifetime } of editors) read(store.get(activeOrdinaryEditorKey(owner, lifetime)), active => {
              if (active) { visited(); return; }
              if (kind === 'generation') { store.delete(commitGenerationKey({ owner, editorId })); visited(); return; }
              read(store.get(manualStorageKey(owner, editorId)), (row: ManualStorageRecord | undefined) => {
                if (ownsTerminalManualWatermark(row, owner, lifetime, editorId)) removeRetiredManualScope(store, owner, editorId);
                visited();
              });
            });
          });
        }
      });
      if (leases) await collectReleasedAtomicGenerations(transaction, owner, leases).catch(() => undefined);
      await collectActionAdmissions?.(owner).catch(() => undefined);
    };
  };
  return { collect, begin };
}
