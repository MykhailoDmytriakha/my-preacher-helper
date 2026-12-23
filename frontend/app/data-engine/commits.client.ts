'use client';

import { acceptedNoteBatch } from './acceptedNoteBatch';
import { hasAcceptedProjectionCandidates, hasDocumentAnswerCandidates } from './acceptedProjectionIndex';
import { cancellationScope } from './atomicCommits';
import { PendingStartupAutosave } from './automaticDraftResume';
import { readWaitingNoteRoot } from './blockedNoteQueue.client';
import { isCapturedTransferReplay, planCaptureTransfer } from './captureTransfer';
import { checkpointKey, deleteCheckpointRecord, withClosedActionComparison, writeCheckpointRecord, writeChoiceCheckpoints } from './checkpointStorage.client';
import { closedManualSave } from './closedManualSave';
import { createCollectionCommitReads } from './collectionCommitReads.client';
import { assertCommitBatch, assertCommitCapture, assertCommitIdentities, orderCommitRequests, type ChoiceCheckpoint, type CommitRequest, type CommitStore } from './commits';
import { captureDeleteOrder, replayDeleteOrder } from './deletionOrdering';
import { captureLifetimeEditor, isRetirableOrdinaryEditor, readLeasedAtomicAction, readRetirableActionEditor, type LeasedAtomicAction } from './editorIdentity';
import { equalValues, readField } from './fieldValues';
import { GROUP_MEETING_SLOT, readyMeetingAutosave } from './groupMeetingAutosave';
import { HARD_QUESTION_REORDER } from './hardQuestionRankOrder';
import { isolateLegacyHardQuestionRequests } from './hardQuestionRequestStorage.client';
import { awaitingManualReceipt, reconcileManualCaptures } from './manualScope';
import { readDocumentManualScopes, writeManualChoiceRecoveries, type ManualStorageRecord } from './manualScopes.client';
import { membershipProofStillHolds } from './membershipDelivery';
import { admitsGuardedMembershipCapture, type MembershipScopeRecord } from './membershipScope';
import { matchesDurableMembershipStage } from './membershipScopes.client';
import { guardedMembershipRequestKind, isGuardedMembershipScope, membershipStageChanged, membershipStageKey } from './membershipStageKey';
import { readOrdinaryEditorLease } from './ordinaryEditorLeases.client';
import { MAX_RELATION_RESOURCES } from './protocol';
import { isOnlySubmittedCopy, isRecoverableCheckpoint, reconcileRecoveryRecord, recoveryCheckpointId, shouldRetainCheckpoint, validateRecoveryRecord } from './recovery.client';
import { versionRecoveryRecord } from './recoverySource.client';
import { COMMIT_ROW_KINDS, activeOrdinaryEditorKey, collectCommitRows, deferCollection, type CommitCollector, commitCaptureKey, commitDependencyKey, commitGenerationKey, commitProjectionKey, commitRowKey, commitSnapshotKey, isolateHardQuestionEvidence, manualStorageKey, readCommitIdentities, readCommitRows, retireCleanManualScopes } from './retention.client';
import { scratchAdditionEditor, scratchDraftNotes, scratchGeneration } from './scratchAdditionDraft';
import { sketchRows, withSketchRows } from './sermonScratchFrame';
import { projectServiceOrderInput, serviceOrderInputKey } from './serviceOrderInput';
import { createEngineStorageTransaction, engineOwnerRange, validateCommitReferences, type StorageRead } from './storage.client';
import { readDraftActionTimes, storeDraftActionTimes } from './storedActionTimes';

import type { WaitingNoteCapture } from './blockedNoteQueue';
import type { EditorRecord } from './controller';
import type { OrdinaryEditorLease, OrdinaryEditorLeases } from './ordinaryEditorLeases.client';
import type { ResourceRef } from './types';


const clone = <T,>(value: T): T => JSON.parse(JSON.stringify(value)) as T;
const changed = () => Object.assign(new Error('Commit changed'), { code: 'commit-changed' });

function otherRecoverableCheckpoint(record: unknown, current: CommitRequest): boolean {
  const candidate = record as { editorId?: unknown } | undefined;
  if (typeof candidate?.editorId !== 'string' || candidate.editorId === current.editorId) return false;
  try {
    return isRecoverableCheckpoint(validateRecoveryRecord(record, current.owner, candidate.editorId, current.baseline.resource));
  } catch {
    return false;
  }
}
function rankOpeningReferences(request: CommitRequest): string[] {
  if (request.atomic?.kind !== HARD_QUESTION_REORDER || request.atomic.id !== request.id) return [];
  return [...(request.atomic.hardQuestionRankScopeRequests ?? []),
    ...(request.atomic.hardQuestionRankWitnesses ?? []).flatMap(witness => witness.predecessor ? [witness.predecessor] : [])];
}

/** The received Save may release the exact copy that was captured with no live editor. */
function settleAcknowledgedClosedChoice(store: IDBObjectStore, read: StorageRead, request: CommitRequest,
  record: unknown, done: () => void): void {
  const { owner, editorId, id } = request;
  read(store.get(activeOrdinaryEditorKey(owner, editorId)), active => {
    if (active !== undefined) { done(); return; }
    let source: EditorRecord;
    try { source = validateRecoveryRecord(record, owner, editorId, request.baseline.resource); }
    catch { done(); return; } // An unreadable device copy remains available for recovery.
    if (!isOnlySubmittedCopy(source, pending => pending === id)) { done(); return; }
    const settled = reconcileRecoveryRecord(source, [request]);
    if (shouldRetainCheckpoint(settled)) { done(); return; }
    writeCheckpointRecord(store, read, settled, false, done, deferCollection);
  });
}

/** Older collectors honor reference rows even when they cannot read a new request format. */
function retainPredecessor(store: IDBObjectStore, request: CommitRequest): void {
  const key = commitDependencyKey(request.owner, request.id);
  const references = new Set<string>();
  if (!['cancelled', 'acknowledged'].includes(request.state)) {
    if (request.predecessor && !request.initialized) references.add(request.predecessor);
    if (!['acknowledged', 'cancelled', 'refused'].includes(request.state)) {
      request.serviceOrderPlacement?.afterRequests?.forEach(id => references.add(id));
      if (!request.command && request.state === 'queued') rankOpeningReferences(request).forEach(id => references.add(id));
    }
    for (const id of request.deleteAfter ?? []) references.add(id);
  }
  const waitingNote = request.revision === 0 && request.state === 'queued' && !request.initialized
    && !request.command && !request.atomic && request.predecessor && request.baseline.resource.collection === 'studyNotes';
  if (references.size) store.put({ commitReferences: [...references], ...(waitingNote && { waitingNoteGeneration: request.editGeneration }) }, key);
  else store.delete(key);
}

function checkOwnershipFormat(store: IDBObjectStore, read: StorageRead, request: CommitRequest, done: () => void): void {
  const selected = (commitRowKey(request) as IDBValidKey[])[0];
  const others = COMMIT_ROW_KINDS.filter(kind => kind !== selected);
  let remaining = others.length;
  for (const kind of others) read(store.get(commitRowKey(request, kind)), other => {
    if (other) throw new Error('Saved generation cannot change its ownership format');
    if (!--remaining) done();
  });
}

function closedChoiceField(editorId: string, request: CommitRequest) {
  const action = readRetirableActionEditor(editorId);
  if (!action || !equalValues(action.resource, request.baseline.resource)) return;
  if (action.opening === 'tag-color' && request.tagColorAction) return 'tag-color';
  if (action.opening === 'update' && action.resource.collection === 'planTemplates' && request.planTemplateNameAction) return 'plan-template-name';
}

function recordedClosedChoice(request: CommitRequest) {
  if (request.closedTagColorChoice) return 'tag-color';
  if (request.closedPlanTemplateNameChoice) return 'plan-template-name';
}

type CaptureAdmission = 'ordinary' | 'transfer' | 'resume' | 'meeting-resume' | 'leased-atomic' | 'closed-field-choice' | 'guarded-membership';

const COMMIT_EDITOR_CLOSED = 'commit-editor-closed';
const closedAtomicCapture = () => Object.assign(new Error('The atomic action capture has closed'), { code: COMMIT_EDITOR_CLOSED });

function writeRecord(store: IDBObjectStore, read: StorageRead, request: CommitRequest,
  done: (record: CommitRequest) => void, admission: CaptureAdmission, actionLease?: string): void {
  const frozen = isolateHardQuestionEvidence(request);
  if (frozen.transferredFrom && admission !== 'transfer') throw new Error('A replacement proof requires atomic source transfer');
  const acceptOrCapture = (existing: CommitRequest | undefined) => {
    if (existing) {
      const captured = readDraftActionTimes(existing, 'commit');
      assertCommitCapture(captured, frozen); done(captured); return;
    }
    if (readLeasedAtomicAction(frozen.editorId) && admission !== 'leased-atomic') throw closedAtomicCapture();
    const closedField = recordedClosedChoice(frozen);
    if (closedField && admission !== 'closed-field-choice') {
      throw new Error('A closed field choice requires its atomic comparison');
    }
    const capture = () => checkOwnershipFormat(store, read, frozen, () => {
      read(store.get(commitGenerationKey(frozen)), (completed: { through: number } | undefined) => {
        if (completed && completed.through >= frozen.editGeneration) throw Object.assign(new Error('This saved generation is already complete'), { code: 'commit-generation-complete' });
        const identity = ['identity', frozen.owner, frozen.id];
        read(store.get(identity), used => {
          if (used) throw new Error('Commit identity is already used');
          const references = [...(frozen.predecessor && !frozen.initialized ? [frozen.predecessor] : []),
            ...(frozen.deleteAfter ?? []), ...rankOpeningReferences(frozen)];
          validateCommitReferences(store, read, frozen.owner, references, () => {
            store.put(commitRowKey(frozen), identity);
            store.put({ commitReferences: [frozen.id] }, commitProjectionKey(frozen.owner, frozen.id));
            if (frozen.retentionScope) store.put({ commitReferences: [frozen.id] }, commitCaptureKey(frozen.owner, frozen.retentionScope, frozen.id));
            store.put(storeDraftActionTimes(frozen, 'commit'), commitRowKey(frozen));
            retainPredecessor(store, frozen);
            done(frozen);
          }, !frozen.initialized && frozen.predecessor ? frozen.predecessor : undefined);
        });
      });
    });
    if (guardedMembershipRequestKind(frozen) && admission !== 'guarded-membership') throw membershipStageChanged();
    const action = readRetirableActionEditor(frozen.editorId);
    if (action) {
      if (admission === 'closed-field-choice' && closedField && closedChoiceField(frozen.editorId, frozen) === closedField) {
        // The same transaction has already checked the previous comparison and absence of an active writer.
        capture();
        return;
      }
      read(store.get(activeOrdinaryEditorKey(frozen.owner, frozen.editorId)), active => {
        if (!actionLease || actionLease !== readOrdinaryEditorLease(active) || !equalValues(action.resource, frozen.baseline.resource)) {
          throw Object.assign(new Error('The action editor has closed'), { code: COMMIT_EDITOR_CLOSED });
        }
        capture();
      });
      return;
    }
    const lifetime = captureLifetimeEditor(frozen.editorId);
    const resumedOpening = (admission === 'resume' && lifetime === frozen.editorId) || admission === 'meeting-resume';
    if (lifetime && !resumedOpening) {
      read(store.get(activeOrdinaryEditorKey(frozen.owner, lifetime)), active => {
        if (!active) throw Object.assign(new Error('The editor has already closed'), { code: COMMIT_EDITOR_CLOSED });
        capture();
      });
    } else capture();
  };
  read(store.get(commitRowKey(frozen)), (existing: CommitRequest | undefined) => {
    if (existing || frozen === request) { acceptOrCapture(existing); return; }
    // A retry may still name a generation first captured in the older plain format.
    read(store.get(commitRowKey(request)), acceptOrCapture);
  });
}

/** Derive the frontier only once, from rows read in this same native write transaction. */
function createStoredRecord(store: IDBObjectStore, read: StorageRead, frozen: CommitRequest,
  done: (record: CommitRequest) => void, admission: CaptureAdmission, actionLease?: string): void {
  if (frozen.value !== null) { writeRecord(store, read, frozen, done, admission, actionLease); return; }
  readCommitRows(store, read, frozen.owner, records => {
    const existing = records.find(record => record.editorId === frozen.editorId && record.editGeneration === frozen.editGeneration);
    const captured = existing ? replayDeleteOrder(frozen, existing) : captureDeleteOrder(frozen, records);
    writeRecord(store, read, captured, done, admission, actionLease);
  });
}

/** Each request has its own row; a participant batch shares one IndexedDB transaction. */
export function createIndexedDbCommitStore(collect: CommitCollector = collectCommitRows, leases?: Pick<OrdinaryEditorLeases, 'acquire' | 'runExclusive'> & Partial<Pick<OrdinaryEditorLeases, 'runIfFree'>>): CommitStore {
  const heldLeases = new Map<string, OrdinaryEditorLease>();
  const atomicAdmissions = new Map<string, { owner: string; kind: LeasedAtomicAction }>();
  const scopedAdmissions = new Map<string, Promise<unknown>>();
  const leaseKey = (owner: string, editorId: string) => JSON.stringify([owner, editorId]);
  const transaction = createEngineStorageTransaction();
  const { listAll: list, listForCollection, readForCollectionInTransaction } = createCollectionCommitReads(transaction);
  const createRecord = (store: IDBObjectStore, read: StorageRead, frozen: CommitRequest,
    done: (record: CommitRequest) => void, admission: CaptureAdmission = 'ordinary') =>
    createStoredRecord(store, read, frozen, done, admission, heldLeases.get(leaseKey(frozen.owner, frozen.editorId))?.id);

  async function activateTrackedAction(owner: string, editorId: string, resource: ResourceRef,
    lease: OrdinaryEditorLease, shown?: EditorRecord): Promise<void> {
    const key = activeOrdinaryEditorKey(owner, editorId);
    const alreadyOpen = () => new Error('This editor identity is already open');
    const claim = (abandoned?: string) => transaction<unknown>('readwrite', (store, read, done) => {
      const publish = () => { store.put({ lease: lease.id }, key); done(undefined); };
      read(store.get(key), active => {
        if (abandoned ? readOrdinaryEditorLease(active) !== abandoned : active) { done(active ?? true); return; }
        if (!shown) { publish(); return; }
        read(store.get(checkpointKey(owner, editorId)), current => {
          const currentRecord = current && validateRecoveryRecord(current, owner, editorId, resource);
          if (!shown.recoveryVersion || shown.owner !== owner || shown.editorId !== editorId
            || currentRecord?.recoveryVersion !== shown.recoveryVersion || !isRecoverableCheckpoint(currentRecord)) {
            throw Object.assign(new Error('The shown action draft changed'), { code: 'decision-changed' });
          }
          publish();
        });
      });
    });
    const busy = await claim();
    if (!busy) return;
    const abandoned = readOrdinaryEditorLease(busy);
    if (!shown || !abandoned || !leases?.runIfFree) throw alreadyOpen();
    let acquired = false;
    await leases.runIfFree(abandoned, async () => { acquired = !await claim(abandoned); });
    if (!acquired) throw alreadyOpen();
  }

  const createBatch = async (requests: readonly CommitRequest[]): Promise<CommitRequest[]> => {
    const frozen = clone(requests); assertCommitBatch(frozen);
    if (!frozen.length) return [];
    const participantLeases = frozen.map(request => readLeasedAtomicAction(request.editorId));
    const lease = participantLeases.find(identity => identity !== null);
    if (lease) {
      const allowed = atomicAdmissions.get(lease.leaseId);
      const limit = lease.kind === HARD_QUESTION_REORDER ? MAX_RELATION_RESOURCES : lease.kind === 'analysis-reshape' ? 3 : 2;
      const minimum = lease.kind === HARD_QUESTION_REORDER ? 1 : 2;
      if (allowed?.owner !== frozen[0].owner || allowed.kind !== lease.kind || frozen.length < minimum || frozen.length > limit
        || participantLeases.some(identity => identity?.leaseId !== lease.leaseId || identity.kind !== lease.kind)
        || frozen.some(request => request.atomic?.kind !== lease.kind)) throw closedAtomicCapture();
      // A conflicting or rolled-back transaction cannot issue another batch under this lease.
      atomicAdmissions.delete(lease.leaseId);
    }
    return transaction('readwrite', (store, read, done) => {
      const capture = (admission: CaptureAdmission) => {
        const result: CommitRequest[] = []; let remaining = frozen.length;
        frozen.forEach((request, index) => createRecord(store, read, request, saved => {
          result[index] = saved;
          if (!--remaining) done(result);
        }, admission));
      };
      const guarded = frozen.find(guardedMembershipRequestKind);
      if (!guarded) { capture(lease ? 'leased-atomic' : 'ordinary'); return; }
      if (!isGuardedMembershipScope(guarded.retentionScope)) throw membershipStageChanged();
      read(store.get(membershipStageKey(guarded.owner, guarded.retentionScope)), (stage: MembershipScopeRecord | undefined) => {
        if (!admitsGuardedMembershipCapture(readDraftActionTimes(stage, 'membership'), frozen)) throw membershipStageChanged();
        capture('guarded-membership');
      });
    });
  };
  const compareAndSetBatchInternal = async (changes: readonly { previous: CommitRequest; next: CommitRequest }[],
    project?: (saved: CommitRequest[]) => ChoiceCheckpoint, choiceRequestIds?: readonly string[],
    signal?: AbortSignal): Promise<CommitRequest[]> => {
    const frozen = clone(changes); assertCommitIdentities(frozen.map(change => change.previous));
    if (!frozen.length) {
      if (project) throw new Error('A checkpoint projection requires at least one changed commit');
      return [];
    }
    return transaction('readwrite', (store, read, done) => {
      const result: CommitRequest[] = []; let remaining = frozen.length;
      let mayRelease = false;
      const write = (before: readonly CommitRequest[] = []) => frozen.forEach(({ previous, next }, index) => {
        read(store.get(commitRowKey(previous)), (raw: CommitRequest | undefined) => {
          const current = readDraftActionTimes(raw, 'commit');
          if (!current || current.id !== previous.id || current.revision !== previous.revision) throw changed();
          if (next.id !== previous.id || next.owner !== previous.owner || next.editorId !== previous.editorId
            || next.editGeneration !== previous.editGeneration) throw new Error('Commit identity changed');
          assertCommitCapture(current, next);
          const saved = { ...next, revision: previous.revision + 1 };
          if (!equalValues(commitRowKey(current), commitRowKey(saved))) throw new Error('Saved generation cannot change its ownership format');
          // Initializing an offline successor drops its dependency even before its own answer.
          // A rank command can similarly stop holding the opening requests that it replaces.
          if ((saved.state !== 'queued' && saved.state !== 'prepared')
            || (current.predecessor && !current.initialized && saved.initialized)
            || (current.atomic?.kind === HARD_QUESTION_REORDER && !current.command && saved.command)) mayRelease = true;
          retainPredecessor(store, saved);
          if (saved.state === 'acknowledged' && saved.result?.kind === 'acknowledged') {
            store.put({ commitReferences: [saved.id] }, commitSnapshotKey(saved.owner, saved.id));
          }
          store.put(storeDraftActionTimes(saved, 'commit'), commitRowKey(saved)); result[index] = saved;
          if (!--remaining) {
            const projection = project?.(clone(result)) ?? [];
            const checkpoints = 'editorRecords' in projection ? projection.editorRecords
              : Array.isArray(projection) ? projection : [projection];
            const captured: CommitRequest[] = [];
            const finish = () => {
              const complete = () => done([...result, ...captured]);
              if (checkpoints.length) writeChoiceCheckpoints(store, read, previous.owner, checkpoints, complete, collect);
              else (mayRelease ? collect : collect.quiet ?? collect)(store, read, saved.owner, complete);
            };
            const writeRecoveries = () => {
              if ('manualRecoveries' in projection && projection.manualRecoveries.length) {
                writeManualChoiceRecoveries(store, read, previous.owner, projection.manualRecoveries, before, result, finish);
              } else finish();
            };
            const replacements = 'replacements' in projection ? projection.replacements ?? [] : [];
            const source = 'closedAction' in projection ? projection.closedAction : undefined;
            const closedField = source && closedChoiceField(source.editorId, previous);
            assertCommitIdentities(replacements);
            const captureNext = (index: number) => {
              const replacement = replacements[index];
              if (!replacement) { writeRecoveries(); return; }
              if (replacement.owner !== previous.owner) throw new Error('Choice replacement owner differs from changed commits');
              let capturedRequest = replacement;
              if (closedField === 'tag-color') capturedRequest = { ...replacement, closedTagColorChoice: true };
              if (closedField === 'plan-template-name') capturedRequest = { ...replacement, closedPlanTemplateNameChoice: true };
              createRecord(store, read, capturedRequest, request => {
                if (request.id !== replacement.id) throw changed();
                captured.push(request);
                captureNext(index + 1);
              }, source ? 'closed-field-choice' : 'ordinary');
            };
            const membershipSource = 'membershipSource' in projection ? projection.membershipSource : undefined;
            if (membershipSource) {
              const { source: membership, stored, proof } = membershipSource;
              const participants = stored.map(row => row.resource);
              if (checkpoints.length || source || replacements.length || result.length !== participants.length
                || !equalValues(membership.requestIds, choiceRequestIds) || membership.phase !== 'submitted'
                || result.some(row => !row.cancelledByAction || row.state !== 'cancelled' || row.retentionScope !== membership.scopeId || row.owner !== membership.owner)
                || participants.some(resource => result.filter(row => equalValues(row.baseline.resource, resource)).length !== 1)
                || (participants.length > 1 && (!result[0].atomic || result.some(row => !equalValues(row.atomic, result[0].atomic))
                  || !equalValues(result[0].atomic.participants, membership.requestIds)))
                || !membershipProofStillHolds(membership, stored, before, proof)
                || ('manualRecoveries' in projection && projection.manualRecoveries.length)) throw membershipStageChanged();
              read(store.get(membershipStageKey(membership.owner, membership.scopeId)), raw => {
                if (!matchesDurableMembershipStage(raw, membership)) throw membershipStageChanged();
                captureNext(0);
              });
              return;
            }
            const matchingSaveSource = 'closedManualSource' in projection ? projection.closedManualSource : undefined;
            if (matchingSaveSource) {
              if (source || replacements.length || result.length !== 1 || choiceRequestIds?.length !== 1
                || result[0].state !== 'cancelled' || !result[0].cancelledByChoice || checkpoints.length !== 1
                || checkpoints[0].checkpoint.dirty || !closedManualSave(matchingSaveSource, current)
                || ('manualRecoveries' in projection && projection.manualRecoveries.length)) throw changed();
              read(store.get(manualStorageKey(matchingSaveSource.owner, matchingSaveSource.scopeId)), savedSource => {
                if (!equalValues(readDraftActionTimes(savedSource, 'manual'), matchingSaveSource)) throw changed();
                captureNext(0);
              });
              return;
            }
            if (!source) { captureNext(0); return; }
            const replacement = replacements[0];
            if (source.owner !== previous.owner || checkpoints.length !== 1 || checkpoints[0].editorId !== source.editorId
              || !source.recoveryVersion || choiceRequestIds?.length !== 1 || result.length !== 1
              || result[0].editorId !== source.editorId || !result[0].cancelledByChoice || replacements.length > 1
              || !closedField || (replacement && (replacement.editorId !== source.editorId || replacement.predecessor
                || replacement.editGeneration <= previous.editGeneration || closedChoiceField(source.editorId, replacement) !== closedField))) throw changed();
            withClosedActionComparison(store, read, source, before, () => captureNext(0));
          }
        });
      });
      if (!choiceRequestIds?.length) { write(); return; }
      readCommitRows(store, read, frozen[0].previous.owner, records => {
        const expected = new Set(frozen.map(change => change.previous.id));
        const frontier = cancellationScope(records, '', choiceRequestIds);
        if (frontier.length !== expected.size || frontier.some(request => !expected.has(request.id))) throw changed();
        write(records);
      });
    }, signal);
  };
  const compareAndSetBatch = (changes: readonly { previous: CommitRequest; next: CommitRequest }[],
    choiceRequestIds?: readonly string[]): Promise<CommitRequest[]> => compareAndSetBatchInternal(changes, undefined, choiceRequestIds);
  const compareAndSetWithCheckpoint = (changes: readonly { previous: CommitRequest; next: CommitRequest }[],
    project: (saved: CommitRequest[]) => ChoiceCheckpoint, choiceRequestIds?: readonly string[], signal?: AbortSignal): Promise<CommitRequest[]> =>
    compareAndSetBatchInternal(changes, project, choiceRequestIds, signal);
  const listWithLegacyRepair = async (owner: string, reading: Promise<CommitRequest[]>): Promise<CommitRequest[]> => {
    const requests = await reading;
    return await isolateLegacyHardQuestionRequests(transaction, owner, requests) ? list(owner) : requests;
  };
  const readHistory = (store: IDBObjectStore, read: StorageRead, owner: string, done: (rows: CommitRequest[]) => void,
    history?: WaitingNoteCapture | null) => {
    if (!history) return readCommitRows(store, read, owner, done);
    readWaitingNoteRoot(store, read, owner, history.hint, (root, mixed) => {
      if (!root) return readCommitRows(store, read, owner, done);
      const verified = [root, ...history.successors];
      if (!mixed) return done(verified);
      readCommitRows(store, read, owner, done, undefined, verified);
    }, 'capture');
  };
  return {
    validatesClosedManualSource: true,
    validatesMembershipChoiceSource: true,
    list: owner => listWithLegacyRepair(owner, list(owner)),
    readWaitingNoteRoot: (owner, hint) => transaction('readonly', (store, read, done) =>
      readWaitingNoteRoot(store, read, owner, hint, done)),
    listForNoteCapture: (owner, history) => listWithLegacyRepair(owner, transaction<CommitRequest[]>('readonly',
      (store, read, done) => readHistory(store, read, owner, done, history))),
    mayHaveDocumentAnswers: owner => transaction('readonly', (store, read, done) =>
      hasDocumentAnswerCandidates(store, read, owner, done)),
    listForAcceptedProjections: (owner, history) => listWithLegacyRepair(owner, transaction<CommitRequest[]>('readonly', (store, read, done) => {
      hasAcceptedProjectionCandidates(store, read, owner, possible => {
        if (possible) readHistory(store, read, owner, done, history?.());
        else done([]);
      });
    })),
    listForCollection,
    listForAnalysisRecovery: owner => transaction('readonly', (store, read, done) => {
      read(store.getAllKeys(engineOwnerRange('analysis-reshape-request', owner)), keys => {
        if (!keys.length) { done([]); return; }
        // An action's cancellation evidence can also contain ordinary dependent Saves.
        readCommitRows(store, read, owner, done);
      });
    }),
    readByIds: (owner, ids) => transaction('readonly', (store, read, done) => {
      readCommitIdentities(store, read, owner, ids, requests => done([...requests.values()]));
    }),
    readChainStep: (owner, knownIds, expected) => transaction('readonly', (store, read, done) => {
      // The preceding pass already knows the addresses. Issue all reads together,
      // but accept no body until this transaction has checked its identity too.
      const rows: CommitRequest[] = [];
      let remaining = 1 + 2 * expected.length, valid = true;
      const finish = (matches: boolean) => {
        valid = valid && matches;
        if (!--remaining) done(valid ? rows : null);
      };
      read(store.getAllKeys(engineOwnerRange('identity', owner)), keys => {
        finish(keys.every(key => Array.isArray(key) && typeof key[2] === 'string' && knownIds.has(key[2])));
      });
      expected.forEach((item, i) => {
        const address = commitRowKey(item);
        read(store.get(['identity', owner, item.id]), stored => finish(equalValues(stored, address)));
        read(store.get(address), (row: CommitRequest | undefined) => {
          if (!row || row.owner !== owner || row.id !== item.id) return finish(false);
          rows[i] = readDraftActionTimes(row, 'commit');
          finish(true);
        });
      });
    }),
    activateOrdinaryEditor: async (owner, editorId, shown) => {
      if (!isRetirableOrdinaryEditor(editorId)) throw new Error('Expected a fresh ordinary editor');
      const lease = await leases?.acquire();
      try {
        const action = readRetirableActionEditor(editorId);
        if (action) {
          if (!lease) throw Object.assign(new Error('The action editor lease is unavailable'), { code: 'commit-editor-lease-unavailable' });
          await activateTrackedAction(owner, editorId, action.resource, lease, shown);
        } else await transaction<void>('readwrite', (store, read, done) => {
          const key = activeOrdinaryEditorKey(owner, editorId);
          read(store.get(key), active => {
            if (active) throw new Error('This editor identity is already open');
            store.put(lease ? { lease: lease.id } : true, key);
            done(undefined);
          });
        });
      } catch (error) {
        await lease?.release();
        throw error;
      }
      if (lease) heldLeases.set(leaseKey(owner, editorId), lease);
    },
    retireOrdinaryEditor: async (owner, editorId) => {
      const key = leaseKey(owner, editorId);
      const lease = heldLeases.get(key);
      await transaction<void>('readwrite', (store, read, done) => {
        if (!isRetirableOrdinaryEditor(editorId)) { done(undefined); return; }
        // The admission row and replay guard retire together. Existing requests own their identities.
        const admission = activeOrdinaryEditorKey(owner, editorId);
        const retire = () => {
          store.delete(admission);
          store.delete(commitGenerationKey({ owner, editorId }));
          retireCleanManualScopes(store, read, owner, editorId, () => done(undefined));
        };
        if (!readRetirableActionEditor(editorId)) { retire(); return; }
        read(store.get(admission), active => {
          if (lease && lease.id === readOrdinaryEditorLease(active)) retire();
          else done(undefined);
        });
      });
      if (heldLeases.get(key) === lease) heldLeases.delete(key);
      await lease?.release();
    },
    withAtomicActionAdmission: async (owner, kind, capture, scope) => {
      const run = async () => {
        const lease = await leases?.acquire();
        if (!lease) return capture(null);
        atomicAdmissions.set(lease.id, { owner, kind });
        try { return await capture(lease.id); }
        finally {
          atomicAdmissions.delete(lease.id);
          await lease.release();
        }
      };
      if (!scope) return run();
      const key = JSON.stringify([owner, kind, scope]);
      if (leases?.runExclusive) return leases.runExclusive(key, run);
      const pending = (scopedAdmissions.get(key) ?? Promise.resolve()).catch(() => undefined).then(run);
      scopedAdmissions.set(key, pending);
      try { return await pending; }
      finally { if (scopedAdmissions.get(key) === pending) scopedAdmissions.delete(key); }
    },
    create: request => createBatch([request]).then(records => records[0]),
    createWithCheckpoint: (request, project, options) => {
      const frozen = clone(request);
      const version = options?.resumeVersion;
      return transaction('readwrite', (store, read, done) => {
        const capture = (admission: CaptureAdmission) => createRecord(store, read, frozen, saved => {
          const settle = () => writeCheckpointRecord(store, read, project(clone(saved)), false, () => done(saved), collect,
            options?.deferRetention ? 'defer' : 'quiet');
          if (admission === 'resume' && isRetirableOrdinaryEditor(frozen.editorId)) {
            store.delete(activeOrdinaryEditorKey(frozen.owner, frozen.editorId));
            retireCleanManualScopes(store, read, frozen.owner, frozen.editorId, settle);
          } else settle();
        }, admission);
        if (options?.scratchVersion) {
          const { owner, baseline, value } = frozen;
          const generation = scratchGeneration(owner, baseline);
          const before = baseline.value && sketchRows(baseline.value);
          if (!generation || !before || !baseline.value) throw changed();
          const editorId = scratchAdditionEditor(baseline.resource.id, generation);
          read(store.get(checkpointKey(owner, editorId)), raw => {
            if (raw?.recoveryVersion !== options.scratchVersion) throw changed();
            const source = validateRecoveryRecord(raw, owner, editorId, baseline.resource);
            if (Object.keys(source.checkpoint.pending).length || !source.checkpoint.dirty
              || scratchGeneration(owner, source.checkpoint.confirmed) !== generation
              || !equalValues(withSketchRows(baseline.value!, [...scratchDraftNotes(source), ...before]), value)) throw changed();
            deleteCheckpointRecord(store, owner, editorId);
            capture('ordinary');
          });
          return;
        }
        if (!version) { capture('ordinary'); return; }
        // Capture at the source identity so a later Discard still sees the queued write.
        read(store.get(checkpointKey(frozen.owner, frozen.editorId)), value => {
          if (value?.recoveryVersion !== version) throw changed();
          const { checkpoint } = validateRecoveryRecord(value, frozen.owner, frozen.editorId, frozen.baseline.resource);
          const input = options?.resumedServiceInput;
          if (!checkpoint.dirty || !frozen.value || Object.keys(checkpoint.pending).length
            || !equalValues(checkpoint.confirmed, frozen.baseline)) throw changed();
          if (input) {
            if (frozen.baseline.resource.collection !== 'serviceOrders' || frozen.predecessor || !input.version || input.retainedOnly
              || checkpoint.editGeneration + 1 !== frozen.editGeneration
              || !equalValues(checkpoint.serviceOrderInputs?.[serviceOrderInputKey(input)], input)
              || !equalValues(projectServiceOrderInput(checkpoint.confirmed.value, input), frozen.value)) throw changed();
          } else if (checkpoint.editGeneration !== frozen.editGeneration || !equalValues(checkpoint.draft, frozen.value)) throw changed();
          // A person may have taken over this same source between the presence check
          // and the transaction. The fork's existing source proof settles the race.
          const id = recoveryCheckpointId(frozen.owner, frozen.editorId);
          read(store.getAll(engineOwnerRange('checkpoint', frozen.owner)), records => {
            const forked = records.some(record => Array.isArray(record?.recoveryOrigins)
              && record.recoveryOrigins.some((origin: { id?: string; version?: string }) => origin?.id === id && origin.version === version));
            if (forked) throw changed();
            if (!input) { capture('resume'); return; }
            readForCollectionInTransaction(store, read, frozen.owner, frozen.baseline.resource.collection, requests => {
              const competing = requests.filter(item => equalValues(item.baseline.resource, frozen.baseline.resource)
                && !['acknowledged', 'cancelled'].includes(item.state));
              if (competing.some(item => item.state === 'conflict' || item.state === 'refused')) throw changed();
              if (competing.length) throw new PendingStartupAutosave(competing.map(item => item.id));
              if (records.some(record => otherRecoverableCheckpoint(record, frozen))) throw changed();
              capture('resume');
            });
          });
        });
      });
    },
    createWithMeetingResume: (request, version) => {
      const frozen = clone(request), value = frozen.value;
      if (!value) return Promise.reject(changed());
      return transaction('readwrite', (store, read, done) => {
        read(store.get(['manual', frozen.owner, frozen.editorId]), (raw: ManualStorageRecord | undefined) => {
          const source = readDraftActionTimes(raw, 'manual');
          const input = source?.record;
          if (!source || !input || source.slot !== GROUP_MEETING_SLOT || source.recoveryVersion !== version
            || input.owner !== frozen.owner || input.scopeId !== frozen.editorId
            || input.generation !== frozen.editGeneration) throw changed();
          readDocumentManualScopes(store, read, frozen.owner, frozen.baseline.resource, scopes => {
            // A chosen recovery fork of this meeting has its own authority.
            if (scopes.some(([, scope]) => scope.record?.recoveryOrigins?.some(origin =>
              origin.id === source.scopeId && origin.version === version))) throw changed();
            const capture = (requests: CommitRequest[]) => {
              const waiting = requests.filter(item => equalValues(item.baseline.resource, frozen.baseline.resource)
                && !['acknowledged', 'cancelled'].includes(item.state));
              if (waiting.length) throw new PendingStartupAutosave(waiting.map(item => item.id));
              const stage = reconcileManualCaptures(input, requests);
              if (!readyMeetingAutosave(stage) || (stage.predecessor?.id ?? null) !== frozen.predecessor
                || !equalValues(stage.baseline, frozen.baseline)
                || !equalValues(stage.stage[0], readField(value, ['meetingDates']))) throw changed();
              createRecord(store, read, frozen, saved => {
                const record = reconcileManualCaptures(stage, [...requests.filter(item => item.id !== saved.id), saved]);
                const captured = versionRecoveryRecord({ ...source, record: { ...record, active: false }, commitReferences: [saved.id] });
                store.put(storeDraftActionTimes(captured, 'manual'), ['manual', frozen.owner, frozen.editorId]);
                done(saved);
              }, 'meeting-resume');
            };
            const readWholeQueue = () => readCommitRows(store, read, frozen.owner, capture);
            if (frozen.predecessor) { readWholeQueue(); return; }
            readForCollectionInTransaction(store, read, frozen.owner, frozen.baseline.resource.collection, requests => {
              // A capture whose receipt was interrupted may still need the full stored ancestry.
              if (requests.some(request => awaitingManualReceipt(input, request))) readWholeQueue();
              else capture(requests);
            });
          });
        });
      });
    },
    createWithTransfer: (request, project, sources) => {
      const frozen = clone(request), expected = clone(sources);
      return transaction('readwrite', (store, read, done) => {
        readCommitRows(store, read, frozen.owner, records => {
          const existing = records.find(record => record.editorId === frozen.editorId && record.editGeneration === frozen.editGeneration);
          if (existing?.transferredFrom) {
            assertCommitCapture(existing, frozen);
            if (!isCapturedTransferReplay(existing, frozen)) throw changed();
            // The first transaction already stored the target checkpoint and sources.
            // Replaying it must not replace a newer private target checkpoint.
            done({ request: clone(existing), retired: [] });
            return;
          }
          createRecord(store, read, frozen, saved => {
            const retired = planCaptureTransfer(saved, expected, records);
            for (const source of retired) { store.put(storeDraftActionTimes(source, 'commit'), commitRowKey(source)); retainPredecessor(store, source); }
            writeCheckpointRecord(store, read, project(clone(saved)), false, () => done({ request: saved, retired }), collect);
          }, 'transfer');
        });
      });
    },
    compareAndSet: (previous, next) => compareAndSetBatch([{ previous, next }]).then(records => records[0]),
    createBatch,
    compareAndSetBatch,
    compareAndSetWithCheckpoint,
    listCaptures: (owner, prefix) => transaction('readonly', (store, read, done) => {
      read(store.getAllKeys(engineOwnerRange('reference', owner, 'capture')), keys => {
        const ids = keys.flatMap(key => Array.isArray(key) && key.length === 5 && typeof key[3] === 'string'
          && key[3].startsWith(prefix) && typeof key[4] === 'string' ? [key[4]] : []);
        readCommitIdentities(store, read, owner, ids, requests => {
          const candidates = [...requests.values()].filter(request => request.retentionScope?.startsWith(prefix));
          if (!candidates.length) { done([]); return; }
          const held: CommitRequest[] = []; let remaining = candidates.length;
          for (const request of candidates) read(store.get(commitCaptureKey(owner, request.retentionScope!, request.id)), reference => {
            if (reference?.commitReferences?.length === 1 && reference.commitReferences[0] === request.id) held.push(request);
            if (!--remaining) done(held);
          });
        });
      });
    }),
    releaseCapture: (owner, scope, id) => transaction('readwrite', (store, read, done) => {
      readCommitIdentities(store, read, owner, [id], requests => {
        if (requests.get(id)?.retentionScope !== scope) { done(undefined); return; }
        const key = commitCaptureKey(owner, scope, id);
        read(store.get(key), reference => {
          if (reference?.commitReferences?.length === 1 && reference.commitReferences[0] === id) store.delete(key);
          collect(store, read, owner, () => done(undefined));
        });
      });
    }),
    releaseProjection: (owner, ids, cachedRevisions) => transaction('readwrite', (store, read, done) => {
      readCommitIdentities(store, read, owner, ids, requested => {
        // A newer answer may have arrived while the snapshot was being written.
        // Leave its holds for the next repair, including the rest of an atomic action.
        if (cachedRevisions && [...requested.values()].some(row => cachedRevisions.get(row.id) !== row.revision)) {
          done(undefined);
          return;
        }
        const missing = [...requested.values()].flatMap(request =>
          request.atomic?.participants.filter(id => !requested.has(id)) ?? []);
        readCommitIdentities(store, read, owner, missing, participants => {
          const ready = [...requested.values()].filter(request =>
            (request.atomic?.participants ?? [request.id]).every(id => {
              const item = requested.get(id) ?? participants.get(id);
              return item && ['acknowledged', 'cancelled'].includes(item.state) && !item.unfinalized.length;
            }));
          const release = (request: CommitRequest) => {
            store.delete(commitProjectionKey(owner, request.id));
            store.delete(commitSnapshotKey(owner, request.id));
          };
          let ordered: CommitRequest[] | undefined;
          const projectNext = (index: number): void => {
            const request = ready[index];
            if (!request) {
              if (ready.length) collect(store, read, owner, () => done(undefined));
              else done(undefined);
              return;
            }
            release(request);
            read(store.get(checkpointKey(owner, request.editorId)), record => {
              const closedField = recordedClosedChoice(request);
              if (record && closedField && request.result?.kind === 'acknowledged'
                && closedChoiceField(request.editorId, request) === closedField) {
                settleAcknowledgedClosedChoice(store, read, request, record, () => projectNext(index + 1));
                return;
              }
              if (!record || (!request.transferredFrom && !request.transferredTo && !record.recoveryOrigins?.length)) {
                projectNext(index + 1); return;
              }
              // Transferred and recovered targets still reconcile through the complete dependency order.
              const project = (requests: CommitRequest[]) => {
                const frozen = validateRecoveryRecord(record, owner, request.editorId, request.baseline.resource);
                writeCheckpointRecord(store, read, reconcileRecoveryRecord(frozen, requests), false,
                  () => projectNext(index + 1), deferCollection);
              };
              if (ordered) project(ordered);
              else readCommitRows(store, read, owner, requests => { ordered = orderCommitRequests(requests); project(ordered); });
            });
          };
          // Recheck the actual rows in this transaction. A recovered editor still
          // needs the ordinary ordered reconciliation against its current draft.
          const batch = acceptedNoteBatch(owner, ready);
          if (!batch) return projectNext(0);
          read(store.get(checkpointKey(owner, batch.editorId)), record => {
            if (record?.recoveryOrigins?.length) return projectNext(0);
            ready.forEach(release);
            collect(store, read, owner, () => done(undefined));
          });
        });
      });
    }),
  };
}
