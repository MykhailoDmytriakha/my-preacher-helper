import { isEmptyGroupMeetingDefault } from '@/utils/groupMeeting';
import { preparationSlot, preparationVersePath } from '@/utils/preparationFieldValues';

import { CaptureContinuations } from './captureContinuations';
import { datedRowTarget, stagedMeetingDate, stageMeetingDate } from './datedRowAction';
import { readManualScopeIdentity } from './editorIdentity';
import { groupMeetingForm, hasMeetingDraft, normalizeGroupMeetingDraft, readyMeetingAutosave } from './groupMeetingAutosave';
import { stageMeetingFieldCaptures } from './groupMeetingFieldAction';
import { MAX_HOMILETIC_MOVES, stageHomileticMove } from './homileticPlanMoves';
import { retireLocalWrite, type LocalWriteHandoff } from './localWriteback';
import { captureOutlineSubpointMove, MAX_OUTLINE_SUBPOINT_MOVES, type OutlineSubpointInput } from './outlineSubpointMove';
import { stagePreachDateField } from './preachDateFieldAction';
import { capturePreachStatusOpening, type PreachStatusCapture, type PreachStatusSave } from './preachStatusAction';
import { equalValues, getResourcePolicy, isValidIdentifier } from './protocol';
import { recoverySources, type RecoverySource } from './recoveryPresence';
import { recoveryOrigins, validateRecoveryOrigins, type RecoveryOrigin } from './recoverySource';
import { validateResourceDocument } from './resourceSchemas';
import { canReplaceSnapshot } from './snapshotFreshness';

import type { ActionTime } from './actionClock';
import type { CommitRequest } from './commits';
import type { DatedRowActionCapture, MeetingDateCapture, MeetingDateInput } from './datedRowAction';
import type { GroupMeetingFieldCaptures, GroupMeetingFieldInput } from './groupMeetingFieldAction';
import type { HomileticMoveGesture, HomileticMoveInput } from './homileticPlan';
import type { PreachDateFieldDraft, PreachDateFieldInput, PreachDateFieldSave } from './preachDateFieldAction';
import type { SessionCheckpoint } from './session';
import type { DocumentData, FieldValue, Json, OutlineSubpointMove, ResourceRef, ResourceSnapshot } from './types';

export type ManualPath = readonly (string | { id: string })[];
export type ManualObservedFollow = true | ((opening: DocumentData, saved: DocumentData) => boolean);
type ManualObservedSnapshot = { snapshot: ResourceSnapshot; follow: ManualObservedFollow };
export type ManualObservedOpening = ManualObservedSnapshot | { rendered: ManualScopeRecord };
export interface ManualSavedIntent {
  id: string;
  owner: string;
  resource: ResourceRef;
  /** A planned value is never a confirmed snapshot. */
  value: DocumentData;
  predecessorId: string | null;
}
export interface ManualCapture {
  checkpoint: SessionCheckpoint;
  /** Only explicit provenance of the selected displayed fields belongs here. */
  provenance: readonly { path: ManualPath; requestId: string }[];
  requests: readonly ManualSavedIntent[];
}
export interface ManualScopeRecord {
  kind: 'manual';
  version: 1;
  owner: string;
  resource: ResourceRef;
  scopeId: string;
  selection: ManualPath[];
  /** The original confirmed snapshot, or explicit absence under a saved creation. */
  baseline: ResourceSnapshot;
  predecessor: ManualSavedIntent | null;
  stage: FieldValue[];
  savedSelection: FieldValue[];
  groupMeetingFieldCaptures?: GroupMeetingFieldCaptures;
  meetingDateCapture?: MeetingDateCapture;
  preachDateFieldDraft?: PreachDateFieldDraft;
  homileticMoves?: HomileticMoveGesture[];
  outlineSubpointMoves?: { editGeneration: number; move: OutlineSubpointMove }[];
  /** Immutable per opening; older saved records may lack this evidence. */
  openingSelection?: FieldValue[];
  /** Bounds canonical Save identities belonging to this opening, including retired capture returns. */
  openingGeneration?: number;
  generation: number;
  savedGeneration: number | null;
  active: boolean;
  /** The group screen admitted the exact stage for automatic save once its date is ready. */
  autosaveGroupMeeting?: true;
  recoverySources?: RecoverySource[];
  recoveryOrigins?: RecoveryOrigin[];
  /** Only a Save captured by this recovered scope may settle its sources after ACK. */
  recoverySavedRequestId?: string;
}
export type ManualFieldInput = MeetingDateInput | GroupMeetingFieldInput | PreachDateFieldInput | HomileticMoveInput | OutlineSubpointInput;
type ManualThoughtMetadata = { thoughtPlacementIds?: readonly string[]; thoughtTagId?: string; thoughtTextId?: string };
export type ManualDocumentMetadataSave = { documentMetadata: ManualThoughtMetadata & { time: ActionTime | null; dateAction?: DatedRowActionCapture } };
export type ManualSaveOptions = ManualThoughtMetadata & { predecessorId?: string | null; preachDateAction?: DatedRowActionCapture; meetingDateAction?: DatedRowActionCapture; groupMeetingFieldCaptures?: GroupMeetingFieldCaptures; preachDateFieldSave?: PreachDateFieldSave; preachStatusCapture?: PreachStatusCapture; documentMetadataTime?: ActionTime | null; homileticMoves?: readonly HomileticMoveGesture[]; outlineSubpointMoves?: readonly OutlineSubpointMove[] };
export type ManualSave = (scopeId: string, captured: SessionCheckpoint, options: ManualSaveOptions, onCaptured?: () => void) => Promise<ManualSavedIntent>;
export interface ManualScopePort {
  capture(): ManualCapture;
  isCurrent(): boolean;
  /** Delivery succeeded, or the person explicitly retired the failed intent. */
  isSettled?(requestId: string): boolean;
  /** A retired saved intent remains ancestry evidence, never a new request dependency. */
  isCancelled?(requestId: string): boolean;
  /** Dedicated manual records must not enter ordinary editor autosave/recovery. */
  persist(record: ManualScopeRecord): Promise<void>;
  save: ManualSave;
  admitSave?(scopeId: string, captured: SessionCheckpoint): ManualSave;
}
interface ScopeOptions {
  owner: string;
  resource: ResourceRef;
  scopeId: string;
  selection: readonly ManualPath[];
  port: ManualScopePort;
}
const OWNER_CHANGED = 'Manual form owner changed';
const copy = <T,>(value: T): T => JSON.parse(JSON.stringify(value)) as T;
const sameResource = (a: ResourceRef | null | undefined, b: ResourceRef) => Boolean(a && a.collection === b.collection && a.id === b.id);
const samePath = (a: ManualPath, b: ManualPath) => equalValues(a, b);
const object = (value: unknown): value is DocumentData => value !== null && typeof value === 'object' && !Array.isArray(value);
const field = (value: unknown, exists: boolean): FieldValue => exists ? { exists: true, value: value as Json } : { exists: false };

/** Reopen an owned stage or fork an explicitly selected source without inheriting its Save authority. */
export function recoverManualScopeRecord(record: ManualScopeRecord, scopeId: string,
  source?: { id: string; version: string | null }): ManualScopeRecord {
  return copy({ ...record, scopeId, active: true, ...(source ? {
    recoverySources: recoverySources(record.recoverySources, source.id), recoverySavedRequestId: undefined,
    recoveryOrigins: source.version ? recoveryOrigins(record.recoveryOrigins, { id: source.id, version: source.version }) : undefined,
  } : {}) });
}

/** A retained Save becomes an unopened stage based on the accepted copy, with no delivery authority. */
export function retainedManualScopeRecord(source: ManualScopeRecord, scopeId: string, baseline: ResourceSnapshot,
  draft: DocumentData, predecessor: ManualSavedIntent | null = null): ManualScopeRecord | null {
  const { owner, resource, selection } = source;
  const ancestor = validateAncestor(baseline, predecessor, { owner, resource });
  const savedSelection = selection.map(path => readSelection(ancestor, path));
  const stage = selection.map(path => readSelection(draft, path));
  if (equalValues(stage, savedSelection)) return null;
  // A nested field may still depend on an earlier draft creating its parent.
  // Its exact captured predecessor can provide that structure for recovery.
  try { project(ancestor, selection, stage); } catch { return null; }
  return { kind: 'manual', version: 1, owner, resource, scopeId, selection, baseline, predecessor,
    stage, savedSelection, openingSelection: savedSelection, openingGeneration: 0, generation: 0, savedGeneration: null, active: false };
}

/** Only an untouched opening can adopt a newer confirmed copy of the same subject. */
export function manualOpeningObservation(record: ManualScopeRecord, checkpoint: SessionCheckpoint,
  follow: ManualObservedFollow): ManualObservedSnapshot | undefined {
  if (checkpoint.remoteCandidate || checkpoint.dirty || Object.keys(checkpoint.pending).length) return;
  const observation = { snapshot: checkpoint.confirmed, follow };
  if (canUseManualOpening(record, observation)
    && record.selection.some(path => !sameManualSelection(record.baseline.value, observation.snapshot.value, path))) return observation;
}

function canUseManualOpening(record: ManualScopeRecord, { snapshot, follow }: ManualObservedSnapshot): boolean {
  const { baseline } = record;
  if (!record.active || record.generation !== record.openingGeneration || record.savedGeneration !== null
    || record.predecessor || record.recoverySources?.length || !baseline.value || !snapshot.value
    || !snapshot.metadata || snapshot.metadata.deleted || !canReplaceSnapshot(baseline, snapshot)) return false;
  if (follow !== true && !follow(baseline.value, snapshot.value)) return false;
  if (baseline.metadata) return snapshot.metadata.revision > baseline.metadata.revision;
  // A legacy record's first engine write assigns its generation. Require the
  // existing parent creation or, for older sermons without it, the same thought birth.
  const createdAt = baseline.value.createdAt;
  return typeof createdAt === 'string' && createdAt !== ''
    ? snapshot.value.createdAt === createdAt : follow !== true;
}

/** A stage-only selection over a pinned ancestor. Delivery and merge stay in CommitQueue. */
export class ManualScope {
  private record: ManualScopeRecord;
  private queue: Promise<unknown> = Promise.resolve();
  private closed = false;
  private durable = false;
  private tail: { generation: number; stage: FieldValue[] } | null = null;
  private saves = new Map<number, Promise<{ delivery: 'queued'; requestId: string } | null>>();
  private proposalVersion = 0;
  private captures = new CaptureContinuations();
  // React can still be showing the preceding opening while a Save from another tab has
  // reached this untouched form. Trust only copies issued here, never a supplied ancestor.
  private readonly openings = new WeakMap<ManualScopeRecord, ManualScopeRecord>();
  private borrowed?: { from: number; to: number };

  private constructor(private readonly options: ScopeOptions, record: ManualScopeRecord) { this.record = copy(record); }

  static begin(options: ScopeOptions, generation = 0): ManualScope {
    if (!Number.isSafeInteger(generation) || generation < 0) throw new Error('Invalid manual generation');
    validateOptions(options);
    if (!options.port.isCurrent()) throw new Error(OWNER_CHANGED);
    const scope = new ManualScope(options, captureRecord(options, generation));
    scope.enqueue(() => scope.write());
    return scope;
  }

  /** Recovery is explicit and stays stage-only; restoring never submits a request. */
  static restore(options: ScopeOptions, record: ManualScopeRecord): ManualScope {
    validateOptions(options);
    if (record?.kind !== 'manual' || record.version !== 1 || record.owner !== options.owner || record.scopeId !== options.scopeId
      || !sameResource(record.resource, options.resource) || !sameResource(record.baseline?.resource, options.resource)
      || !equalValues(record.selection, options.selection) || !Array.isArray(record.stage) || record.stage.length !== options.selection.length
      || !Array.isArray(record.savedSelection) || record.savedSelection.length !== options.selection.length
      || !Number.isSafeInteger(record.generation) || record.generation < 0 || typeof record.active !== 'boolean'
      || (record.savedGeneration !== null && (!Number.isSafeInteger(record.savedGeneration) || record.savedGeneration < 0 || record.savedGeneration > record.generation || !record.predecessor))) throw new Error('Manual recovery identity mismatch');
    if (record.recoverySources !== undefined && (!Array.isArray(record.recoverySources) || record.recoverySources.some(source => !source || typeof source.id !== 'string' || !source.id))) throw new Error('Invalid manual recovery sources');
    validateManualRecoveryEvidence(record);
    if (record.autosaveGroupMeeting !== undefined && (record.autosaveGroupMeeting !== true
      || !groupMeetingForm(record.resource, record.selection))) throw new Error('Invalid meeting autosave');
    if (record.openingSelection !== undefined && (!Array.isArray(record.openingSelection) || record.openingSelection.length !== options.selection.length)) throw new Error('Invalid manual opening selection');
    if (record.openingGeneration !== undefined && (!Number.isSafeInteger(record.openingGeneration) || record.openingGeneration < 0 || record.openingGeneration > record.generation)) throw new Error('Invalid manual opening generation');
    if (!options.port.isCurrent()) throw new Error(OWNER_CHANGED);
    if (record.predecessor !== null) {
      validateIntent(record.predecessor, options);
      const evidence = new Map(options.port.capture().requests.map(request => [request.id, request]));
      const existing = evidence.get(record.predecessor.id);
      if (existing && !equalValues(existing, record.predecessor)) throw new Error('Manual predecessor evidence changed');
      validateAncestry(record.predecessor, evidence, options);
    }
    const ancestor = validateAncestor(record.baseline, record.predecessor, options);
    for (const field of [...record.stage, ...record.savedSelection, ...(record.openingSelection ?? [])]) {
      if (!field || (field.exists !== true && field.exists !== false)) throw new Error('Invalid manual field value');
      if (field.exists) validateResourceDocument(options.resource.collection, { value: presentValue(field) }, { kind: 'update', changedFields: [] });
    }
    if (record.savedSelection.some((field, index) => !equalValues(field, readSelection(ancestor, record.selection[index])))) throw new Error('Manual saved selection does not match its ancestor');
    const scope = new ManualScope(options, record);
    scope.value(); // Validate selection structure before exposing recovered disk data.
    scope.durable = true;
    return scope;
  }

  private hasChanges() {
    return !equalValues(this.record.stage, this.record.savedSelection) || Boolean(this.record.outlineSubpointMoves?.length);
  }

  meetingAutosaveReady(): boolean { return readyMeetingAutosave(this.record, this.tail?.stage); }

  /** A mounted preparation control may follow a different, closed Save only before the first edit.
   * Never drop a live stage, a borrowed draft, or a Save still being captured. */
  canFollowClosedPreparationSave(): boolean {
    const { active, selection, generation, openingGeneration, savedGeneration, recoverySources } = this.record;
    if (this.closed || !this.durable || this.captures.pending || this.captures.failed || this.hasChanges()) return false;
    if (!active) return true;
    if (generation !== openingGeneration || savedGeneration !== null || recoverySources?.length) return false;
    // Text & Context opens a reader of the passage automatically. The heading editor is a separate form.
    return selection[0]?.[0] === 'preparation' || (equalValues(selection, [preparationVersePath])
      && readManualScopeIdentity(this.record.scopeId)?.slot === preparationSlot(preparationVersePath));
  }

  getState() {
    this.assertCurrent();
    const opening = this.record.openingSelection ?? (this.record.savedGeneration === null ? this.record.savedSelection : null);
    const dirty = this.hasChanges();
    const choiceRequired = dirty
      && Boolean(this.record.predecessor && this.options.port.isCancelled?.(this.record.predecessor.id));
    const basis = this.record.predecessor?.value ?? this.record.baseline.value!;
    const record = copy(this.record);
    if (record.active && !dirty && record.savedGeneration === null && !record.recoverySources?.length) this.openings.set(record, this.record);
    return { capturing: this.captures.capturing, ...(choiceRequired ? { choiceRequired: true as const } : {}), ...(this.captures.failed ? { captureFailed: true } : {}), record, openingValue: opening ? project(basis, this.record.selection, opening) : null, value: this.value(), dirty, durable: this.durable };
  }

  update(updater: (current: DocumentData) => DocumentData, fieldInput?: ManualFieldInput, autosaveGroupMeeting?: true,
    opening?: ManualObservedOpening): Promise<void> {
    this.assertActive();
    if (autosaveGroupMeeting && !groupMeetingForm(this.record.resource, this.record.selection)) throw new Error('Meeting autosave requires a meeting form');
    // The user edits the observation rendered with this action. Merely showing it never writes to disk.
    let record = this.record;
    if (opening && !this.captures.pending && !this.hasChanges()) {
      if ('rendered' in opening) {
        const shown = this.openings.get(opening.rendered);
        if (shown && shown.generation === opening.rendered.generation && this.borrowed?.to === record.generation
          && shown.generation >= this.borrowed.from
          && shown.generation < record.generation && !equalValues(shown.stage, record.stage)) {
          record = openRecord(this.options, record.generation, shown.baseline, shown.predecessor);
        }
      } else if (canUseManualOpening(record, opening)) {
        record = openRecord(this.options, record.generation + 1, copy(opening.snapshot), null);
      }
    }
    const initial = record.predecessor?.value ?? record.baseline.value;
    const current = project(initial!, record.selection, record.stage);
    const edited = copy(updater(copy(current)));
    const next = autosaveGroupMeeting ? normalizeGroupMeetingDraft(edited, initial) : edited;
    const stage = record.selection.map(path => readSelection(next, path));
    const selectedOnly = project(current, record.selection, stage);
    if (!equalValues(next, selectedOnly)) throw new Error('Manual update changed an unselected field');
    this.record = record;
    if (this.record.resource.collection === 'groups') {
      this.record.meetingDateCapture = stageMeetingDate(this.record.meetingDateCapture, current, selectedOnly,
        fieldInput && 'meetingDate' in fieldInput ? fieldInput : undefined);
      this.record.groupMeetingFieldCaptures = stageMeetingFieldCaptures(this.record.groupMeetingFieldCaptures, current, selectedOnly, fieldInput && 'field' in fieldInput ? fieldInput : undefined);
    }
    if (this.record.resource.collection === 'sermons' && fieldInput && 'detail' in fieldInput) {
      this.record.preachDateFieldDraft = stagePreachDateField(this.record.preachDateFieldDraft, fieldInput, current, selectedOnly);
    }
    if (this.record.resource.collection === 'sermons' && fieldInput && 'homileticMove' in fieldInput) {
      const gesture = stageHomileticMove(current, selectedOnly, fieldInput.homileticMove);
      if (gesture) this.record.homileticMoves = [...(this.record.homileticMoves ?? []), gesture].slice(-MAX_HOMILETIC_MOVES);
    }
    if (this.record.resource.collection === 'sermons' && fieldInput && 'outlineSubpoint' in fieldInput) {
      const { subPointId, time } = fieldInput.outlineSubpoint;
      const move = captureOutlineSubpointMove(current.outline, selectedOnly.outline, subPointId,
        this.record.baseline.metadata?.revision ?? 0, time);
      if (move) this.record.outlineSubpointMoves = [...(this.record.outlineSubpointMoves ?? []),
        { editGeneration: this.record.generation + 1, move }].slice(-MAX_OUTLINE_SUBPOINT_MOVES);
    }
    this.record.stage = stage;
    if (autosaveGroupMeeting) this.record.autosaveGroupMeeting = true;
    this.record.generation += 1;
    return this.persist();
  }

  /** Async work produces a durable stage, never a write or a new ancestor. */
  async propose(producer: (source: DocumentData) => Promise<DocumentData>, signal?: AbortSignal): Promise<void> {
    this.assertActive();
    const generation = this.record.generation, version = ++this.proposalVersion;
    const source = this.value();
    const assertUnchanged = () => {
      this.assertActive();
      if (signal?.aborted || this.record.generation !== generation || this.proposalVersion !== version) {
        throw new Error('The proposal source changed or the editor closed');
      }
    };
    await this.settled();
    assertUnchanged();
    const proposed = await producer(copy(source));
    assertUnchanged();
    await this.update(() => proposed);
  }

  save(action?: DatedRowActionCapture, status?: PreachStatusSave, metadataTime?: ActionTime | null, thoughtMetadata?: ManualThoughtMetadata, onCaptured?: () => void): Promise<{ delivery: 'queued'; requestId: string } | null> {
    this.assertActive();
    if (this.getState().choiceRequired) throw Object.assign(new Error('Choose which field words to keep before saving'), { code: 'resolve-version-first' });
    const captured = copy(this.record);
    const running = this.saves.get(captured.generation);
    if (running) return running;
    const stagedAfterLastSave = captured.outlineSubpointMoves?.some(entry =>
      entry.editGeneration > (this.tail?.generation ?? captured.savedGeneration ?? -1));
    if (!stagedAfterLastSave && equalValues(captured.stage, this.tail?.stage ?? captured.savedSelection)) return this.settled().then(() => null);
    const frozenValue = project(captured.predecessor?.value ?? captured.baseline.value!, captured.selection, captured.stage);
    const frozen: SessionCheckpoint = { confirmed: captured.baseline, draft: frozenValue, dirty: true,
      editGeneration: captured.generation, remoteCandidate: null, conflicts: [], pending: {} };
    const admitted = this.options.port.admitSave?.(captured.scopeId, frozen);
    const dateTarget = datedRowTarget(captured.baseline.resource.collection);
    const explicitDate = action && copy(action);
    const documentMetadataTime = metadataTime && copy(metadataTime);
    const placementRows = thoughtMetadata?.thoughtPlacementIds?.filter(id => {
      const row = ['thoughts', { id }] as const;
      const selected = (path: ManualPath) => captured.selection.some(item => samePath(item, path));
      return selected(row) || (selected([...row, 'outlinePointId']) && selected([...row, 'subPointId']));
    });
    const textId = thoughtMetadata?.thoughtTextId;
    const textRow = textId && captured.selection.some(path => samePath(path, ['thoughts', { id: textId }])
      || samePath(path, ['thoughts', { id: textId }, 'text']));
    const tagId = thoughtMetadata?.thoughtTagId;
    const tagRow = tagId && captured.selection.some(path => samePath(path, ['thoughts', { id: tagId }]));
    const dateIndex = captured.selection.findIndex(path => samePath(path, ['preachDates']));
    const openingDates = (captured.openingSelection ?? captured.savedSelection)[dateIndex];
    const preachStatusCapture = status && dateTarget?.evidence === 'preachDateAction' && openingDates?.exists
      ? capturePreachStatusOpening(openingDates.value, copy(status)) : undefined;
    const detail = captured.preachDateFieldDraft;
    const preachDateFieldSave = detail && dateTarget?.evidence === 'preachDateAction' && (!explicitDate || explicitDate.rowId === detail.rowId)
      ? { ...detail, time: explicitDate?.time ?? null } : undefined;
    this.tail = { generation: captured.generation, stage: copy(captured.stage) };
    const saving = this.enqueuePersistence(this.captures.register(async captureComplete => {
      if (!admitted) this.assertCurrent();
      if (this.record.savedGeneration === captured.generation && this.record.predecessor) {
        onCaptured?.();
        captureComplete();
        await (admitted ? this.writeLocal() : this.write());
        return { delivery: 'queued' as const, requestId: this.record.predecessor.id };
      }
      // Earlier Saves may finish local persistence while this invocation waits.
      // Only its selected stage is frozen; the predecessor is the preceding durable Save.
      const predecessor = copy(this.record.predecessor);
      const baseline = captured.baseline;
      const ancestor = predecessor?.value ?? baseline.value!;
      const value = project(ancestor, captured.selection, captured.stage);
      const meetingDate = !explicitDate && dateTarget?.evidence === 'meetingDateAction'
        ? stagedMeetingDate(captured.meetingDateCapture, ancestor, value)
        : undefined;
      const dateAction = explicitDate ?? (meetingDate && { rowId: meetingDate.rowId, after: meetingDate.after, time: meetingDate.time });
      const checkpoint: SessionCheckpoint = { confirmed: baseline, draft: value, dirty: true, editGeneration: captured.generation,
        remoteCandidate: null, conflicts: [], pending: {} };
      const subpointMoves = captured.outlineSubpointMoves?.filter(entry => entry.editGeneration > (this.record.savedGeneration ?? -1));
      const options: ManualSaveOptions = {
        predecessorId: predecessor?.id ?? null,
        ...(dateTarget && dateAction && { [dateTarget.evidence]: dateAction }),
        ...(captured.groupMeetingFieldCaptures && { groupMeetingFieldCaptures: captured.groupMeetingFieldCaptures }),
        ...(captured.homileticMoves?.length && { homileticMoves: captured.homileticMoves }),
        ...(subpointMoves?.length && { outlineSubpointMoves: subpointMoves.map(entry => entry.move) }),
        ...(preachDateFieldSave && { preachDateFieldSave }),
        ...(preachStatusCapture && { preachStatusCapture }),
        ...(documentMetadataTime !== undefined && { documentMetadataTime }),
        ...(placementRows?.length && { thoughtPlacementIds: placementRows }),
        ...(tagId && tagRow && { thoughtTagId: tagId }),
        ...(textId && textRow && { thoughtTextId: textId }),
      };
      const submit = admitted ?? this.options.port.save;
      const request = onCaptured ? await submit(captured.scopeId, checkpoint, options, onCaptured)
        : await submit(captured.scopeId, checkpoint, options);
      if (!admitted) this.assertCurrent();
      validateIntent(request, this.options);
      if (!equalValues(request.value, value) || request.predecessorId !== (predecessor?.id ?? null)) throw new Error('Manual save identity mismatch');
      this.record.baseline = copy(baseline);
      this.record.predecessor = copy(request);
      if (captured.recoveryOrigins?.length) this.record.recoverySavedRequestId = request.id;
      this.record.savedSelection = copy(captured.stage);
      this.record.savedGeneration = captured.generation;
      this.record.outlineSubpointMoves = this.record.outlineSubpointMoves?.filter(entry => entry.editGeneration > captured.generation);
      const moves = captured.homileticMoves;
      if (moves && equalValues(this.record.homileticMoves?.slice(0, moves.length), moves)) {
        this.record.homileticMoves = this.record.homileticMoves!.slice(moves.length);
      }
      if (this.record.generation === captured.generation) {
        delete this.record.homileticMoves;
        delete this.record.meetingDateCapture;
        delete this.record.groupMeetingFieldCaptures;
        delete this.record.preachDateFieldDraft;
      }
      captureComplete();
      // The receipt is local evidence even after UI authority ends; later words stay separate.
      await (admitted ? this.writeLocal() : this.write());
      return { delivery: 'queued' as const, requestId: request.id };
    }));
    this.saves.set(captured.generation, saving);
    void saving.catch(() => {
      this.saves.delete(captured.generation);
      if (this.tail?.generation === captured.generation) this.tail = null;
    });
    return saving;
  }

  /** Freeze corrections durably while a failed delivery is retired; never erase their recovery copy. */
  suspend(): Promise<void> {
    this.assertCurrent();
    this.record.generation += 1;
    this.record.active = false;
    this.durable = false;
    return this.enqueuePersistence(() => this.writeLocal());
  }

  /** Cancel only this stage. A previously durable Save survives cancellation. */
  cancel(): Promise<void> {
    this.assertCurrent();
    const captures = this.captures.boundary();
    this.record.generation += 1;
    this.record.active = false;
    this.durable = false;
    return this.enqueuePersistence(async () => {
      this.captures.retire(captures);
      this.record.stage = copy(this.record.savedSelection);
      delete this.record.meetingDateCapture;
      delete this.record.homileticMoves;
      delete this.record.outlineSubpointMoves;
      delete this.record.groupMeetingFieldCaptures;
      delete this.record.preachDateFieldDraft;
      await this.writeLocal();
    });
  }

  /** Words typed on the page and not saved yet cannot open a form: there is no Save it could continue. */
  canFollow(captured: ManualCapture): boolean {
    const options = { ...this.options, port: { ...this.options.port, capture: () => captured } };
    try { return Boolean(captureRecord(options, this.record.generation + 1)); } catch { return false; }
  }

  /** A visible, untouched control follows its document; a keystroke or Save always wins. */
  follow(captured: ManualCapture): Promise<void> {
    this.assertCurrent();
    const capture = copy(captured);
    return this.enqueue(async () => {
      if (!this.record.active || this.captures.pending || this.hasChanges()) return;
      const options = { ...this.options, port: { ...this.options.port, capture: () => capture } };
      const following = captureRecord(options, this.record.generation + 1);
      if (following.predecessor && capture.checkpoint.pending[following.predecessor.id]?.borrowedManualScope) {
        this.borrowed = { from: this.borrowed?.to === this.record.generation ? this.borrowed.from : this.record.generation,
          to: following.generation };
      }
      const saved = this.record.recoverySavedRequestId;
      this.record = { ...following, ...(this.record.recoverySources ? { recoverySources: this.record.recoverySources } : {}),
        ...(this.record.recoveryOrigins ? { recoveryOrigins: this.record.recoveryOrigins } : {}),
        ...(saved && following.predecessor?.id === saved ? { recoverySavedRequestId: saved } : {}) };
      this.saves.clear(); this.tail = null; this.proposalVersion += 1;
      await this.write();
    });
  }

  /** A completed form can start a fresh pinned stage without resetting its save identity. */
  restart(): Promise<void> {
    this.assertCurrent();
    if (this.hasChanges()) throw Object.assign(new Error('Resolve the unsaved manual stage before reopening'), { code: 'unsent-form-first' });
    if (this.record.predecessor && !this.options.port.isSettled?.(this.record.predecessor.id)) throw new Error('The previous manual Save is not settled');
    this.record = { ...captureRecord(this.options, this.record.generation + 1), ...(this.record.recoverySources ? { recoverySources: this.record.recoverySources } : {}), ...(this.record.recoveryOrigins ? { recoveryOrigins: this.record.recoveryOrigins } : {}) };
    this.tail = null;
    this.saves.clear();
    return this.persist();
  }

  /** Reopening a pending lineage resumes its planned value, never a fabricated confirmed one. */
  reopen(): Promise<void> { this.assertCurrent(); this.record.active = true; return this.persist(); }
  settled(): Promise<void> { return this.queue.then(() => { this.assertCurrent(); }); }
  retryPersistence(): Promise<void> {
    this.assertCurrent();
    return this.enqueue(async () => { await this.captures.retry(); await this.write(); });
  }
  dispose(): void { if (!this.options.port.admitSave) this.captures.retire(); this.closed = true; }

  /** A document choice retired this form's saved predecessor, not its later unsent words. */
  continueAfterChoice(captured: ManualCapture, retiredPredecessor: string, finish = false): Promise<void> {
    this.assertCurrent();
    const capture = copy(captured);
    return this.enqueue(async () => {
      if (this.record.predecessor?.id !== retiredPredecessor) return;
      const before = copy(this.record);
      const baseline = capture.checkpoint.confirmed;
      if (!sameResource(baseline.resource, this.options.resource)) throw new Error('Manual form resource changed');
      if (baseline.metadata?.deleted) return;
      const options = { ...this.options, port: { ...this.options.port, capture: () => capture } };
      const predecessor = selectPredecessor(options, capture);
      if (!baseline.value && (!predecessor || baseline.metadata !== null)) return;
      const ancestor = validateAncestor(baseline, predecessor, this.options);
      const selected = before.selection.map(path => readSelection(ancestor, path));
      const dirty = this.hasChanges();
      const draftMatches = before.selection.every((path, index) => equalValues(readSelection(capture.checkpoint.draft, path), selected[index]));
      // A cached copy from before this saved intent cannot prove the remaining stage was accepted.
      const renewed = Boolean(predecessor) || (canReplaceSnapshot(before.baseline, baseline) && !canReplaceSnapshot(baseline, before.baseline));
      if (finish) {
        this.record = { ...captureRecord(options, before.generation + 1), active: false };
      } else if (draftMatches && (!dirty || (renewed && selected.every((value, index) => equalValues(value, before.savedSelection[index]) || equalValues(value, before.stage[index]))))) {
        this.record = { ...captureRecord(options, before.generation + 1), active: before.active,
          ...(before.openingSelection ? { openingSelection: before.openingSelection } : {}), ...(before.recoverySources ? { recoverySources: before.recoverySources } : {}), ...(before.recoveryOrigins ? { recoveryOrigins: before.recoveryOrigins } : {}), ...(dirty ? { stage: before.stage, meetingDateCapture: before.meetingDateCapture, groupMeetingFieldCaptures: before.groupMeetingFieldCaptures,
            outlineSubpointMoves: before.outlineSubpointMoves } : {}) };
      } else {
        // Keep the real saved ancestor for the remaining stage. In particular, returning to the
        // original sentence is still an edit against that ancestor. Its retired request remains
        // retained evidence; choiceRequired prevents using it as a new delivery dependency.
        this.record = { ...before, generation: before.generation + 1 };
      }
      this.captures.retire(); this.saves.clear(); this.tail = null; this.proposalVersion += 1;
      await this.write();
    });
  }

  retire(options: { finishPending?: boolean; endCleanOpening?: boolean } = {}): LocalWriteHandoff {
    const handoff = retireLocalWrite({ owner: this.record.owner, kind: 'manual', id: this.record.scopeId, resource: this.record.resource },
      this.queue, () => this.dispose(), () => this.durable, () => this.writeLocal(), options.finishPending);
    if (!options.endCleanOpening) return handoff;
    return { ...handoff, persist: async () => {
      await handoff.persist();
      // The UI can leave before its Save continuation has closed the stage.
      if (this.record.active && !this.hasChanges() && !this.captures.pending) {
        this.record.active = false;
        await this.writeLocal();
      }
    } };
  }

  private value(): DocumentData { return project(this.record.predecessor?.value ?? this.record.baseline.value!, this.record.selection, this.record.stage); }
  private persist(): Promise<void> { this.durable = false; return this.enqueuePersistence(() => this.writeLocal()); }
  private async write(): Promise<void> {
    this.assertCurrent();
    await this.writeLocal();
    this.assertCurrent();
  }
  private async writeLocal(): Promise<void> {
    this.durable = false;
    const record = copy(this.record);
    await this.options.port.persist(record);
    // Compare the stored representation on both sides, including omitted optional evidence.
    if (equalValues(record, copy(this.record))) this.durable = true;
  }
  private enqueuePersistence<T>(operation: () => Promise<T>): Promise<T> {
    // The invocation already checked authority. Only its original device copy may outlive it.
    const next = this.queue.catch(() => undefined).then(operation);
    this.queue = next;
    void next.catch(() => undefined);
    return next.then(value => { this.assertCurrent(); return value; });
  }
  private enqueue<T>(operation: () => Promise<T>): Promise<T> {
    const next = this.queue.catch(() => undefined).then(() => { this.assertCurrent(); return operation(); });
    this.queue = next;
    // The returned promise reports storage failure; callers can also await settled().
    void next.catch(() => { if (!this.closed && this.options.port.isCurrent()) this.durable = false; });
    return next;
  }
  private assertCurrent(): void { if (this.closed || !this.options.port.isCurrent()) throw new Error(OWNER_CHANGED); }
  private assertActive(): void { this.assertCurrent(); if (!this.record.active) throw new Error('Manual form is closed'); }
}

function validateManualRecoveryEvidence(record: ManualScopeRecord): void {
  validateRecoveryOrigins(record.recoveryOrigins);
  if (record.recoverySavedRequestId !== undefined && !isValidIdentifier(record.recoverySavedRequestId)) throw new Error('Invalid recovered Save identity');
}

function validateOptions(options: ScopeOptions): void {
  if (!isValidIdentifier(options.owner) || !options.scopeId || !isValidIdentifier(options.resource.id) || !options.selection.length) throw new Error('Invalid manual form identity');
  for (const path of options.selection) {
    if (typeof path[0] !== 'string' || !getResourcePolicy(options.resource.collection).writableFields.includes(path[0])) throw new Error('Manual selection is read-only');
    if (!path.length || path.some(part => typeof part === 'string' ? !isValidIdentifier(part) : !part || !isValidIdentifier(part.id))) throw new Error('Invalid manual selection');
  }
  options.selection.forEach((path, index) => {
    if (options.selection.some((other, otherIndex) => index !== otherIndex && path.length <= other.length && samePath(path, other.slice(0, path.length)))) throw new Error('Overlapping manual selections');
  });
}
function validateIntent(intent: ManualSavedIntent, options: Pick<ScopeOptions, 'owner' | 'resource'>): void {
  if (!intent || !isValidIdentifier(intent.id) || intent.owner !== options.owner || !sameResource(intent.resource, options.resource) || !object(intent.value)
    || (intent.predecessorId !== null && (!isValidIdentifier(intent.predecessorId) || intent.predecessorId === intent.id))) throw new Error('Manual predecessor identity mismatch');
  validateDocument(intent.value, options);
}
function selectPredecessor(options: ScopeOptions, captured: ManualCapture): ManualSavedIntent | null {
  const ids = new Set(captured.provenance.filter(item => options.selection.some(path => samePath(path, item.path))).map(item => item.requestId));
  if (!ids.size) return null;
  const records = new Map(captured.requests.map(request => [request.id, request]));
  for (const id of ids) { const request = records.get(id); if (!request) throw new Error('Missing manual predecessor evidence'); validateIntent(request, options); }
  const containsAll = (request: ManualSavedIntent) => {
    const found = validateAncestry(request, records, options);
    return [...ids].every(id => found.has(id));
  };
  const candidates = [...ids].map(id => records.get(id)!).filter(containsAll);
  if (candidates.length !== 1) throw new Error('Selected fields have incompatible saved predecessors');
  return copy(candidates[0]);
}
function readSelection(value: unknown, path: ManualPath): FieldValue {
  let current = value;
  for (const part of path) {
    if (typeof part === 'string') {
      if (!object(current) || !Object.prototype.hasOwnProperty.call(current, part)) return { exists: false };
      current = current[part];
    } else {
      if (!Array.isArray(current)) return { exists: false };
      const matches = current.filter(child => object(child) && child.id === part.id);
      if (matches.length > 1) throw new Error('Ambiguous child identity');
      if (!matches.length) return { exists: false };
      current = matches[0];
    }
  }
  return field(copy(current), true);
}
function project(base: DocumentData, paths: readonly ManualPath[], values: readonly FieldValue[]): DocumentData {
  const result = copy(base);
  paths.forEach((path, index) => writeSelection(result, path, values[index]));
  return result;
}
function writeSelection(parent: unknown, path: ManualPath, value: FieldValue): void {
  const [part, ...rest] = path;
  if (typeof part === 'string') writeObjectSelection(parent, part, rest, value);
  else writeChildSelection(parent, part.id, rest, value);
}
function writeObjectSelection(parent: unknown, part: string, rest: ManualPath, value: FieldValue): void {
  if (!object(parent)) throw new Error('Manual selection parent is not an object');
  if (rest.length) {
    if (!Object.prototype.hasOwnProperty.call(parent, part)) {
      if (!value.exists) return;
      parent[part] = typeof rest[0] === 'string' ? {} : [];
    }
    writeSelection(parent[part], rest, value);
  } else if (value.exists) parent[part] = copy(presentValue(value));
  else delete parent[part];
}
function writeChildSelection(parent: unknown, id: string, rest: ManualPath, value: FieldValue): void {
  if (!Array.isArray(parent)) throw new Error('Manual selection parent is not an array');
  const indices = parent.flatMap((child, index) => object(child) && child.id === id ? [index] : []);
  if (indices.length > 1) throw new Error('Ambiguous child identity');
  const index = indices[0] ?? -1;
  if (rest.length) {
    if (index < 0) {
      if (!value.exists) return;
      throw new Error('Selected child no longer exists');
    }
    writeSelection(parent[index], rest, value);
  } else if (!value.exists) {
    if (index >= 0) parent.splice(index, 1);
  } else {
    if (!object(value.value) || value.value.id !== id) throw new Error('Manual child identity changed');
    if (index < 0) parent.push(copy(value.value)); else parent[index] = copy(value.value);
  }
}
function presentValue(field: FieldValue): Json {
  if (field.value === undefined) throw new Error('Invalid manual field value');
  return field.value;
}

function validateDocument(value: DocumentData, options: Pick<ScopeOptions, 'owner' | 'resource'>): void {
  const policy = getResourcePolicy(options.resource.collection);
  if (policy.ownerField === 'id' ? options.resource.id !== options.owner : value[policy.ownerField] !== options.owner) throw new Error('Manual document ownership mismatch');
  validateResourceDocument(options.resource.collection, value, { kind: 'update', changedFields: [] });
}

/** Saved creation is an ancestor, never a fabricated confirmed snapshot. */
function validateAncestor(baseline: ResourceSnapshot, predecessor: ManualSavedIntent | null,
  options: Pick<ScopeOptions, 'owner' | 'resource'>): DocumentData {
  if (!sameResource(baseline.resource, options.resource) || baseline.metadata?.deleted
    || (!baseline.value && (!predecessor || baseline.metadata !== null))) throw new Error('Manual form requires a live confirmed document');
  if (baseline.value) validateDocument(baseline.value, options);
  if (predecessor) validateIntent(predecessor, options);
  return predecessor?.value ?? baseline.value!;
}

function validateAncestry(request: ManualSavedIntent, records: Map<string, ManualSavedIntent>, options: Pick<ScopeOptions, 'owner' | 'resource'>): Set<string> {
  const found = new Set<string>();
  let current: ManualSavedIntent | undefined = request;
  while (current) {
    validateIntent(current, options);
    if (found.has(current.id)) throw new Error('Cyclic manual predecessor ancestry');
    found.add(current.id);
    current = current.predecessorId ? records.get(current.predecessorId) : undefined;
  }
  return found;
}

function openRecord(options: ScopeOptions, generation: number, baseline: ResourceSnapshot,
  predecessor: ManualSavedIntent | null): ManualScopeRecord {
  const ancestor = validateAncestor(baseline, predecessor, options);
  const stage = options.selection.map(path => readSelection(ancestor, path));
  return { kind: 'manual', version: 1, owner: options.owner, resource: copy(options.resource), scopeId: options.scopeId,
    selection: copy([...options.selection]), baseline, predecessor, stage, savedSelection: copy(stage), openingSelection: copy(stage),
    openingGeneration: generation, generation, savedGeneration: null, active: true };
}

function captureRecord(options: ScopeOptions, generation: number): ManualScopeRecord {
    const captured = copy(options.port.capture());
    const baseline = captured.checkpoint.confirmed;
    const predecessor = selectPredecessor(options, captured);
    const record = openRecord(options, generation, baseline, predecessor);
    const shown = options.selection.map(path => readSelection(captured.checkpoint.draft, path));
    const emptyMeetingDefault = groupMeetingForm(options.resource, options.selection)
      && isEmptyGroupMeetingDefault(record.stage[0].value, shown[0].value)
      && !Object.values(captured.checkpoint.pending).some(({ value }) => Array.isArray(value?.meetingDates) && value.meetingDates.length > 0);
    if (!emptyMeetingDefault && !equalValues(shown, record.stage)) {
      throw new Error('An unsaved editor already owns a selected field');
    }
    return record;
}

/** Recover a request already captured by this exact opening before its form receipt was written. */
export function awaitingManualReceipt(record: ManualScopeRecord, request: CommitRequest): boolean {
  return request.owner === record.owner && request.editorId === record.scopeId
    && sameResource(request.baseline.resource, record.resource) && Boolean(request.value)
    && request.editGeneration >= (record.openingGeneration ?? record.generation)
    && request.editGeneration <= record.generation && request.editGeneration > (record.savedGeneration ?? -1);
}

export function reconcileManualCaptures(record: ManualScopeRecord, requests: readonly CommitRequest[]): ManualScopeRecord {
  const candidates = requests.filter(request => awaitingManualReceipt(record, request));
  if (!candidates.length) return record;
  const captured = candidates.sort((a, b) => b.editGeneration - a.editGeneration)[0];
  if (candidates.some(other => other.id !== captured.id && other.editGeneration === captured.editGeneration)) throw new Error('Ambiguous manual capture identity');
  const options = { owner: record.owner, resource: record.resource };
  const intent = (request: CommitRequest): ManualSavedIntent => ({ id: request.id, owner: request.owner,
    resource: request.baseline.resource, value: copy(request.value!), predecessorId: request.predecessor });
  const saved = intent(captured);
  validateIntent(saved, options);
  const ancestors = validateAncestry(saved, new Map(requests.filter(request => request.value).map(request => [request.id, intent(request)])), options);
  if (record.predecessor && !ancestors.has(record.predecessor.id)) throw new Error('Recovered manual capture changed its saved ancestry');
  const selected = record.selection.map(path => readSelection(saved.value, path));
  if (captured.editGeneration === record.generation && !equalValues(record.stage, selected)) throw new Error('Recovered manual generation changed its words');
  // A queued Cancel discarded only unsent words. The durable Save still owns its captured value.
  const cancelledStage = !record.active && equalValues(record.stage, record.savedSelection);
  return { ...copy(record), baseline: copy(captured.baseline), predecessor: saved, savedSelection: selected,
    outlineSubpointMoves: record.outlineSubpointMoves?.filter(entry => entry.editGeneration > captured.editGeneration),
    savedGeneration: captured.editGeneration, ...(record.recoveryOrigins?.length ? { recoverySavedRequestId: captured.id } : {}), stage: cancelledStage ? copy(selected) : copy(record.stage) };
}

/** Selection projection is shared with the parent editor; it never merges or sends. */
const rowsById = (value: unknown) => {
  if (!Array.isArray(value) || !value.every(row => object(row) && typeof row.id === 'string')) return undefined;
  const rows = new Map((value as DocumentData[]).map(row => [row.id as string, row]));
  return rows.size === value.length ? rows : undefined;
};
/** Every field that differs, a list row addressed by its identity. The order of rows is not a field. */
export function changedManualPaths(before: unknown, after: unknown, path: ManualPath = []): ManualPath[] {
  if (equalValues(before, after)) return [];
  if (object(before) && object(after)) return [...new Set([...Object.keys(before), ...Object.keys(after)])]
    .flatMap(key => changedManualPaths(before[key], after[key], [...path, key]));
  const was = rowsById(before), now = rowsById(after);
  if (was && now) return [...new Set([...was.keys(), ...now.keys()])].flatMap(id => changedManualPaths(was.get(id), now.get(id), [...path, { id }]));
  return [path];
}
/** Whether the path holds one whole value. A list merges row by row, so it never counts as one. */
export const hasManualScalar = (value: DocumentData | null, path: ManualPath) => {
  const selected = readSelection(value, path);
  return selected.exists && (selected.value === null || typeof selected.value !== 'object');
};
/** The form selection that names the same field as a conflict of the document merge. */
export const manualConflictPath = (path: readonly string[]): ManualPath =>
  path.map(part => part.startsWith('id:') ? { id: part.slice(3) } : part);
/** The words of a document at the path of a conflict. */
export const readManualField = (value: DocumentData, path: readonly string[]): FieldValue => readSelection(value, manualConflictPath(path));
export function projectManualSelection(base: DocumentData, selected: DocumentData, paths: readonly ManualPath[]): DocumentData {
  return project(base, paths, paths.map(path => readSelection(selected, path)));
}
export function sameManualSelection(a: DocumentData | null, b: DocumentData | null, path: ManualPath): boolean {
  return equalValues(readSelection(a, path), readSelection(b, path));
}

/** A retained form can show a Save already in the queue without owning extra input. */
export function queuedManualSelectionMatches(record: ManualScopeRecord, request: CommitRequest): boolean {
  const { resource, predecessor, stage, selection } = record;
  const saved = request.baseline.resource;
  if ((request.state !== 'queued' && request.state !== 'prepared') || request.result || !request.value
    || request.id !== predecessor?.id || request.owner !== record.owner || saved.collection !== resource.collection || saved.id !== resource.id
    || hasMeetingDraft(record) || record.meetingDateCapture || record.groupMeetingFieldCaptures
    || record.outlineSubpointMoves?.length || record.homileticMoves?.length || record.preachDateFieldDraft) return false;
  return stage.every((field, index) => equalValues(field, readSelection(request.value, selection[index])));
}
