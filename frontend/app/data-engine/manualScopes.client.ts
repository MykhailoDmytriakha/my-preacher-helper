'use client';

import { editorResourceFromIdentity, isDocumentEditor, manualChoiceRecoveryIdentity, manualScopeIdentity, readManualScopeIdentity, retirableManualParent } from './editorIdentity';
import { GROUP_MEETING_SLOT, hasMeetingDraft, hasRecordedMeetingSave } from './groupMeetingAutosave';
import { replaySavedChoiceDelta } from './manualChoice';
import { retireManualRecoverySources } from './manualRecovery.client';
import { storedManualContinuation } from './manualReturnSources';
import { ManualScope, reconcileManualCaptures, retainedManualScopeRecord, sameManualSelection, type ManualScopeRecord } from './manualScope';
import { equalValues } from './protocol';
import { changedRecoveryChoice, discardRecoveryRecord } from './recoveryDiscard.client';
import { pinRecoveryVersion, versionRecoveryRecord } from './recoverySource.client';
import { activeOrdinaryEditorKey, collectCommitRows, commitDependencyKey, manualStorageKey as key, readCommitRows, removeRetiredManualScope, type CommitCollector } from './retention.client';
import { createEngineStorageTransaction, engineOwnerRange, readMatchingStoreEntries, validateCommitReferences, type StorageRead } from './storage.client';
import { readDraftActionTimes, storeDraftActionTimes } from './storedActionTimes';

import type { CommitRequest, ManualChoiceRecovery } from './commits';
import type { RecoveryOrigin, VersionedRecovery } from './recoverySource';
import type { DocumentData, ResourceRef } from './types';

export interface StoredManualScope extends VersionedRecovery {
  owner: string;
  scopeId: string;
  parentEditorId: string;
  slot: string;
  record: ManualScopeRecord;
  commitReferences: string[];
}
export interface ManualScopeWatermark extends Omit<StoredManualScope, 'record'> {
  record: null;
  /** An explicit removal cannot be reopened by a delayed writer of this identity. */
  discarded?: true;
  watermark: Pick<ManualScopeRecord, 'generation' | 'selection' | 'resource'>;
}
export type ManualStorageRecord = StoredManualScope | ManualScopeWatermark;
export interface ManualScopeStore {
  read(owner: string, scopeId: string): Promise<ManualStorageRecord | undefined>;
  list(owner: string, resource?: ResourceRef): Promise<StoredManualScope[]>;
  listMeetingDrafts?(owner: string): Promise<StoredManualScope[]>;
  create(value: StoredManualScope, origin?: RecoveryOrigin): Promise<void>;
  put(value: StoredManualScope): Promise<void>;
  compact(owner: string, scopeId: string): Promise<void>;
  discardRecovery?(value: StoredManualScope, isCurrent: () => boolean): Promise<void>;
  pinRecovery?(value: StoredManualScope): Promise<string | null>;
  retireAcknowledgedMeetingDraft?(value: StoredManualScope, requestId: string): Promise<void>;
}
const copy = <T,>(value: T): T => JSON.parse(JSON.stringify(value)) as T;
const sameDocument = (left: ResourceRef, right: ResourceRef) => left.collection === right.collection && left.id === right.id;
function scopeIdFromKey(owner: string, key: IDBValidKey): string | undefined {
  if (Array.isArray(key) && key[0] === 'manual' && key[1] === owner && key.length === 3 && typeof key[2] === 'string') return key[2];
}
function resourceFromScope(scopeId: string): ResourceRef | undefined {
  const scope = readManualScopeIdentity(scopeId);
  return scope ? editorResourceFromIdentity(scope.parentEditorId) : undefined;
}
/** Keep opaque legacy addresses in the search until their contents identify their document. */
export function readDocumentManualScopes(store: IDBObjectStore, read: StorageRead, owner: string, resource: ResourceRef,
  done: (entries: Array<[IDBValidKey, ManualStorageRecord]>) => void): void {
  readMatchingStoreEntries<ManualStorageRecord>(store, engineOwnerRange('manual', owner), read, done, key => {
    const scopeId = scopeIdFromKey(owner, key);
    const address = scopeId === undefined ? undefined : resourceFromScope(scopeId);
    return !address || sameDocument(address, resource);
  });
}
function validate(value: ManualStorageRecord, owner = value.owner, scopeId = value.scopeId): ManualStorageRecord {
  value = readDraftActionTimes(value, 'manual');
  if (value.recoveryVersion !== undefined && (typeof value.recoveryVersion !== 'string' || !value.recoveryVersion)) throw new Error('Invalid manual storage version');
  if (!value.record) {
    if (value.owner !== owner || value.scopeId !== scopeId || !value.parentEditorId || !value.slot || value.commitReferences.length
      || !Number.isSafeInteger(value.watermark?.generation) || value.watermark.generation < 0
      || !value.watermark.resource?.collection || !value.watermark.resource.id || !Array.isArray(value.watermark.selection)) throw new Error('Invalid manual scope watermark');
    if (value.discarded !== undefined && value.discarded !== true) throw new Error('Invalid discarded manual watermark');
    return copy(value);
  }
  if (value.owner !== owner || value.scopeId !== scopeId || value.record.owner !== owner || value.record.scopeId !== scopeId
    || !value.parentEditorId || !value.slot) throw new Error('Manual storage identity mismatch');
  const record = value.record;
  const references = record.predecessor ? [record.predecessor.id] : [];
  if (JSON.stringify(value.commitReferences) !== JSON.stringify(references)) throw new Error('Manual storage references mismatch');
  ManualScope.restore({ owner, scopeId, resource: record.resource, selection: record.selection, port: {
    capture: () => ({ checkpoint: { confirmed: record.baseline, draft: record.baseline.value, editGeneration: 0, dirty: false, pending: {}, conflicts: [], remoteCandidate: null }, provenance: [], requests: [] }),
    isCurrent: () => true, persist: async () => undefined, save: async () => { throw new Error('Validation cannot submit'); },
  } }, record);
  return copy(value);
}

/** Replay only the later captured changes to see what this branch still owes to the form. */
function branchWithoutForm(byId: ReadonlyMap<string, CommitRequest>, predecessor: CommitRequest,
  form: CommitRequest, tip: CommitRequest): { value: DocumentData; formRequests: CommitRequest[] } | null {
  const suffix: CommitRequest[] = [];
  const seen = new Set<string>();
  let current: CommitRequest | undefined = tip;
  while (current && current.id !== form.id && !seen.has(current.id)) {
    suffix.push(current);
    seen.add(current.id);
    current = current.predecessor ? byId.get(current.predecessor) : undefined;
  }
  if (current?.id !== form.id) return null;
  let value = predecessor.value;
  let before = form.value;
  const formRequests = [form];
  for (const request of suffix.reverse()) {
    if (request.editorId === form.editorId) formRequests.push(request);
    else value = replaySavedChoiceDelta(form.baseline.resource, before, request.value, value);
    before = request.value;
  }
  return value && { value, formRequests };
}

/** Retain exact form Saves in the same transaction that retires their blocked requests. */
export function writeManualChoiceRecoveries(store: IDBObjectStore, read: StorageRead, owner: string,
  recoveries: readonly ManualChoiceRecovery[], before: readonly CommitRequest[], retired: readonly CommitRequest[], done: () => void): void {
  const byId = new Map(retired.map(request => [request.id, request]));
  const written = new Map<string, ManualScopeRecord['stage'][]>();
  const changed = () => Object.assign(new Error('The saved form changed'), { code: 'decision-changed' });
  const next = (index: number): void => {
    if (index === recoveries.length) { done(); return; }
    const { rootId, requestIds, tipId, stored } = recoveries[index];
    const root = byId.get(rootId), request = byId.get(requestIds[0]), tip = byId.get(tipId);
    const predecessor = request?.predecessor ? byId.get(request.predecessor) : undefined;
    const identity = request && readManualScopeIdentity(request.editorId);
    if (!root?.cancelledByChoice || !request?.retainedAfterChoice || !tip?.retainedAfterChoice
      || !predecessor?.value || !request.value || !tip.value || !stored.value
      || [root, predecessor, request, tip].some(row => row.owner !== owner || !equalValues(row.baseline.resource, stored.resource))
      || !identity || !isDocumentEditor(identity.parentEditorId, stored.resource)) throw changed();
    const base = predecessor.value, saved = tip.value, accepted = stored.value;
    const branch = branchWithoutForm(byId, predecessor, request, tip);
    if (!branch || !equalValues(requestIds, branch.formRequests.map(row => row.id))) throw changed();
    const without = branch.value;
    read(store.get(key(owner, request.editorId)), (source: ManualStorageRecord | undefined) => {
      const original = source && validate(source, owner, request.editorId);
      if (!original?.record) throw changed();
      let proved: ManualScopeRecord | undefined;
      for (const saved of branch.formRequests) {
        const prior = saved.predecessor ? byId.get(saved.predecessor) : undefined;
        proved = prior && saved.retainedAfterChoice ? storedManualContinuation(original, prior, saved, before) : undefined;
        if (!proved) throw changed();
      }
      if (!proved?.predecessor) throw changed();
      if (!equalValues(original.record, proved)) {
        // A capture can survive the tab that was writing its separate form receipt. Record that
        // receipt before retiring the capture, while keeping any later private stage it proved.
        const repaired = validate({ ...original, record: proved, commitReferences: [proved.predecessor.id] });
        store.put(storeDraftActionTimes(versionRecoveryRecord(repaired), 'manual'), key(owner, request.editorId));
      }
      if (proved.selection.every(path => sameManualSelection(without, saved, path))) { next(index + 1); return; }
      const draft = replaySavedChoiceDelta(stored.resource, without, saved, accepted);
      const fallback = replaySavedChoiceDelta(stored.resource, without, saved, base);
      if (!draft || !fallback) throw changed();
      const latestFormId = requestIds[requestIds.length - 1];
      const recoveryId = tipId === latestFormId ? latestFormId : JSON.stringify([latestFormId, tipId]);
      const scopeId = manualScopeIdentity(identity.parentEditorId, identity.slot, manualChoiceRecoveryIdentity(rootId, recoveryId));
      // A coincident stored value can still be changed by the kept root. Use the actual
      // capture predecessor as ancestry when the form needs to retain that same value.
      const record = retainedManualScopeRecord(proved, scopeId, stored, draft)
        ?? retainedManualScopeRecord(proved, scopeId, stored, fallback, {
          id: predecessor.id, owner, resource: stored.resource, value: base, predecessorId: predecessor.predecessor,
        });
      if (!record) throw changed();
      const stages = written.get(request.editorId) ?? [];
      if (stages.some(stage => equalValues(stage, record.stage))) { next(index + 1); return; }
      written.set(request.editorId, [...stages, record.stage]);
      read(store.get(key(owner, scopeId)), current => {
        if (current) throw changed();
        const commitReferences = record.predecessor ? [record.predecessor.id] : [];
        const value = validate({ owner, scopeId, ...identity, record, commitReferences });
        validateCommitReferences(store, read, owner, commitReferences, () => {
          store.put(storeDraftActionTimes(versionRecoveryRecord(value), 'manual'), key(owner, scopeId));
          next(index + 1);
        });
      });
    });
  };
  next(0);
}

function persistManualWatermark(store: IDBObjectStore, read: StorageRead, watermark: ManualScopeWatermark,
  done: () => void, isCurrent = () => true): void {
  const { owner, scopeId } = watermark;
  const write = (retired: boolean) => {
    if (!isCurrent()) throw changedRecoveryChoice();
    if (retired) removeRetiredManualScope(store, owner, scopeId);
    else store.put(versionRecoveryRecord(watermark), key(owner, scopeId));
    done();
  };
  const parent = retirableManualParent(scopeId);
  if (parent) read(store.get(activeOrdinaryEditorKey(owner, parent)), active => write(!active));
  else write(false);
}

/** Shares the commit database so a saved form cannot race collection of its predecessor. */
export function createIndexedDbManualScopes(collect: CommitCollector = collectCommitRows): ManualScopeStore {
  const transaction = createEngineStorageTransaction();
  const write = async (value: StoredManualScope, create: boolean, origin?: RecoveryOrigin) => {
    const frozen = validate(value) as StoredManualScope;
    const identity = readManualScopeIdentity(frozen.scopeId);
    if (identity && identity.slot !== frozen.slot) throw new Error('Manual storage slot identity mismatch');
    const address = identity && editorResourceFromIdentity(identity.parentEditorId);
    if (address && !sameDocument(address, frozen.record.resource)) throw new Error('Manual storage resource identity mismatch');
    return transaction<void>('readwrite', (store, read, done) => {
      const writeCurrent = () => read(store.get(key(frozen.owner, frozen.scopeId)), (existing: ManualStorageRecord | undefined) => {
        if (create ? Boolean(existing) : !existing) throw new Error(create ? 'Manual scope already exists' : 'Manual scope no longer exists');
        if (existing && !existing.record && existing.discarded) throw changedRecoveryChoice();
        if (existing && (existing.parentEditorId !== frozen.parentEditorId || existing.slot !== frozen.slot
          || JSON.stringify(existing.record ? existing.record.selection : existing.watermark.selection) !== JSON.stringify(frozen.record.selection))) throw new Error('Manual storage identity changed');
        validateCommitReferences(store, read, frozen.owner, frozen.commitReferences, () => {
          const previous = existing?.record ? validate(existing) as StoredManualScope : null;
          // Active meeting stages can protect a request even before recording its explicit reference.
          const plainUpdate = previous?.record.active && !previous.record.autosaveGroupMeeting && !frozen.record.autosaveGroupMeeting
            && !previous.record.recoverySavedRequestId && !frozen.record.recoverySavedRequestId;
          const writeTarget = () => {
            store.put(storeDraftActionTimes(versionRecoveryRecord(frozen), 'manual'), key(frozen.owner, frozen.scopeId));
            if (create && !frozen.record.recoverySavedRequestId) { done(undefined); return; }
            const sweep = () => collect(store, read, frozen.owner, done);
            const saved = frozen.record.predecessor;
            if (plainUpdate && (frozen.record.active || (collect.quiet && saved))) {
              // Closing a dialog without dropping its predecessor still protects the same Save.
              if (previous.commitReferences.every(id => frozen.commitReferences.includes(id))) { done(undefined); return; }
              // A linked Save takes over the reference while it waits. Verify the actual dependency in
              // this transaction. Initializing or cancelling the successor triggers collection.
              const prior = previous.record.predecessor?.id;
              if (collect.quiet && prior && saved?.predecessorId === prior) {
                read(store.get(commitDependencyKey(frozen.owner, saved.id)), (held: { commitReferences?: string[] } | undefined) => {
                  if (held?.commitReferences?.includes(prior)) done(undefined);
                  else sweep();
                });
                return;
              }
            }
            retireManualRecoverySources(store, read, frozen, validate, sweep);
          };
          // A follow/restart may drop an acknowledged predecessor. Settle its existing proof
          // before replacing that row and releasing the reference that proves the ACK.
          if (previous) retireManualRecoverySources(store, read, previous, validate, writeTarget);
          else writeTarget();
        });
      });
      if (!origin) { writeCurrent(); return; }
      read(store.get(key(frozen.owner, origin.id)), (source: ManualStorageRecord | undefined) => {
        if (!source?.record || source.recoveryVersion !== origin.version
          || !sameDocument(source.record.resource, frozen.record.resource)) throw changedRecoveryChoice();
        writeCurrent();
      });
    });
  };
  return {
    read: (owner, scopeId) => transaction('readonly', (store, read, done) => { read(store.get(key(owner, scopeId)), value => done(value ? validate(value, owner, scopeId) : undefined)); }),
    list: (owner, resource) => transaction('readonly', (store, read, done) => {
      const range = engineOwnerRange('manual', owner);
      const select = (values: ManualStorageRecord[], scopeIds?: (string | undefined)[]) => {
        const valid = values.map((value, index) => validate(value, owner, scopeIds?.[index]))
          .filter((value): value is StoredManualScope => Boolean(value.record));
        done(resource ? valid.filter(value => sameDocument(value.record.resource, resource)) : valid);
      };
      if (!resource) { read(store.getAll(range), values => select(values)); return; }
      readDocumentManualScopes(store, read, owner, resource, entries => {
        select(entries.map(([, value]) => value), entries.map(([key]) => scopeIdFromKey(owner, key)));
      });
    }),
    listMeetingDrafts: owner => transaction('readonly', (store, read, done) => {
      readMatchingStoreEntries<ManualStorageRecord>(store, engineOwnerRange('manual', owner), read, entries => {
        const meetings = entries.flatMap(([key, value]) => {
          if (value?.slot !== GROUP_MEETING_SLOT || !value.record
            || (!hasMeetingDraft(value.record) && !(retirableManualParent(value.scopeId) && hasRecordedMeetingSave(value.record)))) return [];
          return [validate(value, owner, scopeIdFromKey(owner, key)) as StoredManualScope];
        });
        done(meetings);
      }, key => {
        const scopeId = scopeIdFromKey(owner, key);
        const identity = scopeId === undefined ? null : readManualScopeIdentity(scopeId);
        if (!identity) return true; // Older opaque rows can still contain a meeting.
        if (identity.slot !== GROUP_MEETING_SLOT) return false;
        const address = editorResourceFromIdentity(identity.parentEditorId);
        return !address || address.collection === 'groups';
      });
    }),
    discardRecovery: (value, isCurrent) => discardRecoveryRecord<StoredManualScope>(transaction, {
      owner: value.owner, key: key(value.owner, value.scopeId), expected: value,
      validate: candidate => {
        const current = validate(candidate as ManualStorageRecord, value.owner, value.scopeId);
        if (!current.record || current.parentEditorId !== value.parentEditorId || current.slot !== value.slot
          || !equalValues(current.record.resource, value.record.resource)
          || !equalValues(current.record.selection, value.record.selection)) throw changedRecoveryChoice();
        return current as StoredManualScope;
      }, version: current => current.recoveryVersion, references: current => current.commitReferences,
      scopeId: value.scopeId, canRemove: () => true, isCurrent,
      remove: (store, current, read, done) => {
        const watermark: ManualScopeWatermark = { owner: current.owner, scopeId: current.scopeId,
          parentEditorId: current.parentEditorId, slot: current.slot, record: null, discarded: true, commitReferences: [],
          watermark: { generation: current.record.generation, selection: current.record.selection, resource: current.record.resource } };
        persistManualWatermark(store, read, watermark, done, isCurrent);
      },
    }),
    create: (value, origin) => write(value, true, origin),
    pinRecovery: value => pinRecoveryVersion(transaction, key(value.owner, value.scopeId), value,
      candidate => validate(candidate as ManualStorageRecord, value.owner, value.scopeId) as StoredManualScope),
    put: value => write(value, false),
    retireAcknowledgedMeetingDraft: (value, requestId) => transaction('readwrite', (store, read, done) => {
      const target = key(value.owner, value.scopeId);
      read(store.get(target), (current: ManualStorageRecord | undefined) => {
        const record = current?.record;
        if (!record || current.slot !== GROUP_MEETING_SLOT || !current.recoveryVersion
          || current.recoveryVersion !== value.recoveryVersion || !record.active
          || !record.autosaveGroupMeeting) { done(undefined); return; }
        const recorded = retirableManualParent(value.scopeId) && hasRecordedMeetingSave(record);
        if (!recorded && !hasMeetingDraft(record)) { done(undefined); return; }
        readCommitRows(store, read, value.owner, requests => {
          const request = requests.find(candidate => candidate.id === requestId && candidate.state === 'acknowledged');
          if (!request) { done(undefined); return; }
          const saved = reconcileManualCaptures(record, requests);
          const exactReceipt = recorded && request.result?.kind === 'acknowledged' && request.editorId === value.scopeId
            && request.editGeneration === record.savedGeneration && equalValues(request.baseline.resource, record.resource)
            && equalValues(request.value, record.predecessor?.value);
          if ((saved === record && !exactReceipt) || saved.predecessor?.id !== requestId
            || !equalValues(saved.stage, saved.savedSelection)) { done(undefined); return; }
          const watermark = { generation: saved.generation, selection: saved.selection, resource: saved.resource };
          persistManualWatermark(store, read, { ...current, record: null, watermark, commitReferences: [] },
            () => collect(store, read, value.owner, done));
        });
      });
    }),
    compact: (owner, scopeId) => transaction('readwrite', (store, read, done) => {
      read(store.get(key(owner, scopeId)), (value: ManualStorageRecord | undefined) => {
        if (!value) { done(undefined); return; }
        const existing = validate(value, owner, scopeId), record = existing.record;
        if (!record) { done(undefined); return; }
        const sweep = () => collect(store, read, owner, done);
        retireManualRecoverySources(store, read, existing as StoredManualScope, validate, () => {
          if (record.active || !equalValues(record.stage, record.savedSelection)) { sweep(); return; }
          const finish = () => {
            const compact: ManualScopeWatermark = { owner, scopeId, parentEditorId: existing.parentEditorId, slot: existing.slot,
              record: null, watermark: { generation: record.generation, selection: record.selection, resource: record.resource }, commitReferences: [] };
            persistManualWatermark(store, read, compact, sweep);
          };
          if (!record.predecessor) { finish(); return; }
          read(store.get(['identity', owner, record.predecessor.id]), (requestKey: IDBValidKey | undefined) => {
            if (!requestKey) { sweep(); return; }
            read(store.get(requestKey), (request: { state: string } | undefined) => {
              if (request && ['acknowledged', 'cancelled'].includes(request.state)) { finish(); return; }
              // A pending Save stays referenced. No source or receipt can retire for a plain closed form.
              if (request && !record.recoverySavedRequestId && !record.autosaveGroupMeeting && collect.quiet) {
                collect.quiet(store, read, owner, done);
              } else sweep();
            });
          });
        });
      });
    }),
  };
}
