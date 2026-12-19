import { isAnchoredPlacementRefusal } from './anchoredRowPlacement';
import { cancellationScope } from './atomicCommits';
import { commentPlaceTextTail } from './commentPlaceChoice';
import { orderCommitRequests } from './commits';
import { COUNCIL_OUTCOME_FIELDS, councilOutcomeRow } from './councilOutcomeAction';
import { autosaveFieldTargets, editsOfShownWords, savedFieldDrafts } from './documentFieldAction';
import { isDocumentEditor, isResourceActionEditor, readManualScopeIdentity } from './editorIdentity';
import { mergeGroupFlowRebase } from './groupStepPlacement';
import { keepsOwnReview, latestOwnWords } from './latestOwnWords';
import { chooseLocalPlacement } from './localPlacementChoice';
import { projectSavedChoiceDependents } from './manualChoice';
import { storedManualContinuation } from './manualReturnSources';
import { manualConflictPath, projectManualSelection, sameManualSelection, type ManualPath } from './manualScope';
import { dependsOn, readAnsweredLine } from './ownSaveLine';
import { equalValues, mergeDocumentFields, mergeFields } from './protocol';
import { queuedThoughtPlacementChoice } from './sermonFieldChoice';
import { canReplaceSnapshot } from './snapshotFreshness';
import { snapshotBelongsToOwner } from './snapshotIdentity';
import { legacySourceNoteChange, SOURCE_NOTE_FIELD } from './sourceNoteLinkAction';

import type { CommitRequest, ManualChoiceRecovery } from './commits';
import type { EditorRecord } from './controller';
import type { ManualScopeStore } from './manualScopes.client';
import type { CouncilRefusalCoverage, CoveredSavedAnswer, OpenDocumentAnswer } from './openDocumentAnswers';
import type { SessionCheckpoint } from './session';
import type { CommandResult, ConflictDetail, DocumentData, ResourceRef, ResourceSnapshot } from './types';

export type ManualChoiceSources = ReadonlyMap<string, { scopeId: string; selection: readonly ManualPath[] }>;

export interface OrdinaryAnswerChoice {
  first: CommitRequest;
  answer: Extract<CommandResult, { kind: 'conflict' | 'refused' }>;
  scope: readonly CommitRequest[];
  manual: readonly CommitRequest[];
  branched: boolean;
}

/** A form's Save whose words are on the deciding screen: there it is one of the person's own Saves like any other. */
export type ShownHere = (request: CommitRequest) => boolean;

/** Kinds whose rows keep a review of their own for a creation not yet answered: a thought of a sermon (`ownChainNewDocument.test.ts`). */
const OWN_ROW_REVIEW = new Set(['sermons']);

/**
 * Whether a Save made on a document that this device created without the network stands on the copy that creation produced.
 * A note's does always. For any other kind it does when the question asked about plain fields of the document itself, or about a row of a
 * kind outside `OWN_ROW_REVIEW`. A row of a group or a council can be the first disputed edit after the creation: its answer includes the
 * later independent Saves, just like a question about the title (`offlineCreatedTakeSaved.test.ts`, `offlineCreatedRowAnswer.test.ts`).
 * The creation still has to prove its stored opening, and later row edits keep their own review below (`carriesRowsOfCreation`).
 */
function createdCopyStands(first: CommitRequest): boolean {
  const { collection } = first.baseline.resource;
  if (collection === 'studyNotes') return true;
  const answer = first.result;
  if (answer?.kind !== 'conflict' || !answer.conflicts.length) return false;
  return answer.conflicts.every(({ path }) => path.length === 1) || !OWN_ROW_REVIEW.has(collection);
}

/**
 * A later Save of the chain edited rows of a document that this device created. The times of those edits live beside the creation and are not given
 * back to the editor yet, so one answer for the whole chain could put earlier row words over later ones: such a chain is answered as before.
 */
function carriesRowsOfCreation(first: CommitRequest, requests: readonly CommitRequest[]): boolean {
  return !first.baseline.metadata && first.baseline.resource.collection !== 'studyNotes' && answerScope(first, requests).some(request => request.id !== first.id
    && Object.values(request.creationRowOpening ?? {}).some(actions => Array.isArray(actions) && actions.length > 0));
}

function ordinaryUpdate(request: CommitRequest, commentPlaceContinuation = false, behindProvedSave = false, created = createdCopyStands(request),
  shownHere?: ShownHere): boolean {
  const { baseline, value, command } = request;
  // A Save made on a document that this device created without the network stands on the copy that creation produced, not on the empty baseline:
  // once initialized it holds that copy, and a later one still waiting carries the copy of the Save it follows (`createdCopyStands`).
  const standsOnCopy = baseline.value !== null
    || (created && (ordinaryBasis(request).value !== null || (behindProvedSave && request.predecessor !== null && !request.initialized)));
  return !request.atomic && !request.retentionScope && standsOnCopy && value !== null
    && (!command || command.kind === 'update') && (isDocumentEditor(request.editorId, baseline.resource) || Boolean(shownHere?.(request))
      || Boolean((request.sourceNoteLink || legacySourceNoteChange(command) || request.commentPlaceAction || request.commentTextOpening
        || (commentPlaceContinuation && baseline.resource.collection === 'studyNotes')) && isResourceActionEditor(request.editorId, baseline.resource)));
}

function ordinaryBasis(request: CommitRequest): ResourceSnapshot {
  return request.initialized ? request.working : request.baseline;
}

function ordinaryAnswer(first: CommitRequest): OrdinaryAnswerChoice['answer'] | null {
  const answer = first.result;
  if (!ordinaryUpdate(first) || answer?.operationId !== first.id || answer.kind !== first.state) return null;
  const stored = answer.kind === 'conflict' ? answer.snapshot : ordinaryBasis(first);
  return (answer.kind === 'conflict' || answer.kind === 'refused')
    && equalValues(stored.resource, first.baseline.resource) && stored.value !== null && !stored.metadata?.deleted
    && snapshotBelongsToOwner(first.owner, stored) ? answer : null;
}

function answerScope(first: CommitRequest, requests: readonly CommitRequest[]): CommitRequest[] {
  return cancellationScope(requests.filter(request => request.owner === first.owner), '', [first.id]);
}

/** The order in which the Saves of one answer were made: each after those it depends on. */
function orderAnswerScope(first: CommitRequest, scope: readonly CommitRequest[]): CommitRequest[] {
  const ordered = orderCommitRequests([...scope]);
  if (!scope.some(request => request.continues)) return ordered;
  const ids = new Set(ordered.map(({ id }) => id)), placed = new Set([first.id]), result = ordered.filter(({ id }) => id === first.id);
  for (let before = 0; before !== result.length;) {
    before = result.length;
    for (const request of ordered) if (!placed.has(request.id) && dependsOn(request).every(id => !ids.has(id) || placed.has(id))) {
      placed.add(request.id); result.push(request);
    }
  }
  return result.length === ordered.length ? result : ordered;
}

function hasFork(scope: readonly CommitRequest[]): boolean {
  const ids = new Set(scope.map(request => request.id));
  const parents = new Set<string>();
  for (const { predecessor } of scope) {
    if (!predecessor || !ids.has(predecessor)) continue;
    if (parents.has(predecessor)) return true;
    parents.add(predecessor);
  }
  return false;
}

/** Identify a tree of ordinary and form updates without granting it any unproved form ownership. */
function candidateOrdinaryAnswer(first: CommitRequest, requests: readonly CommitRequest[], shownHere?: ShownHere): OrdinaryAnswerChoice | null {
  const answer = ordinaryAnswer(first);
  if (!answer) return null;
  let scope: CommitRequest[];
  try { scope = orderAnswerScope(first, answerScope(first, requests)); } catch { return null; }
  if (scope[0]?.id !== first.id) return null;
  const proved = new Set([first.id]);
  const manual: CommitRequest[] = [];
  for (const request of scope.slice(1)) {
    if (!dependsOn(request).some(id => proved.has(id)) || request.state !== 'queued'
      || request.initialized || request.command || !equalValues(request.baseline.resource, first.baseline.resource)) return null;
    if (!ordinaryUpdate(request, Boolean(first.commentPlaceAction), true, createdCopyStands(first), shownHere)) {
      const identity = readManualScopeIdentity(request.editorId);
      if (!identity || !isDocumentEditor(identity.parentEditorId, first.baseline.resource)
        || !request.baseline.value || !request.value || request.atomic || request.retentionScope
        || request.transferredFrom || request.transferredTo) return null;
      manual.push(request);
    }
    proved.add(request.id);
  }
  // Saves this screen has shown one after another are one line, whatever branches the queue delivers them in.
  const branched = !(shownHere && scope.every(shownHere)) && hasFork(scope);
  if (manual.length && !branched) return null;
  return { first, answer, scope, manual, branched };
}

/** A form's answered Save with the later own Saves that go with it, when this screen has shown every one of them. */
export function ownAnswerScope(first: CommitRequest, requests: readonly CommitRequest[], shownHere: ShownHere): CommitRequest[] | null {
  try {
    const scope = orderAnswerScope(first, answerScope(first, requests));
    return scope[0]?.id === first.id && scope.every(request => shownHere(request) && !request.atomic) ? scope : null;
  } catch { return null; }
}

/** The shape of a manual identity alone cannot grant an ordinary editor its saved work. */
export function ordinaryAnswerChoice(first: CommitRequest, requests: readonly CommitRequest[],
  sources?: ManualChoiceSources, shownHere?: ShownHere): OrdinaryAnswerChoice | null {
  const choice = candidateOrdinaryAnswer(first, requests, shownHere);
  return choice && choice.manual.every(request => sources?.get(request.id)?.scopeId === request.editorId) ? choice : null;
}

/** Only records whose entire pending work is in this proved chain can share its question. */
export function singleFieldAnswerScopes(requests: readonly CommitRequest[]) {
  return requests.flatMap(first => {
    if (first.result?.kind !== 'conflict' || !first.result.conflicts.length) return [];
    const kind = first.commentPlaceAction && first.result.conflicts.length === 1
      && first.result.conflicts[0].path[0] === 'scriptureRefs' && first.result.conflicts[0].path[1]?.startsWith('id:') ? 'comment-place'
      : (first.sourceNoteLink || legacySourceNoteChange(first.command))
        && first.result.conflicts.every(({ path }) => path[0] === SOURCE_NOTE_FIELD && path.length === 2) ? 'source-notes' : undefined;
    if (!kind) return [];
    const choice = ordinaryAnswerChoice(first, requests);
    return choice && (kind !== 'comment-place' || commentPlaceTextTail(choice))
      ? [{ kind, editorId: first.editorId, requests: new Set(choice.scope.map(request => request.id)) }] : [];
  });
}

export async function manualOrdinaryChoiceSources(store: ManualScopeStore, owner: string, resource: ResourceRef,
  requests: readonly CommitRequest[]): Promise<ManualChoiceSources> {
  const related = requests.filter(request => request.owner === owner && equalValues(request.baseline.resource, resource));
  const sources = new Map<string, { scopeId: string; selection: readonly ManualPath[] }>();
  const byId = new Map(related.map(request => [request.id, request]));
  const reads = new Map<string, ReturnType<ManualScopeStore['read']>>();
  await Promise.all(related.flatMap(root => (candidateOrdinaryAnswer(root, requests)?.manual ?? []).map(async request => {
    const predecessor = request.predecessor && byId.get(request.predecessor);
    if (!predecessor) return;
    let read = reads.get(request.editorId);
    if (!read) { read = store.read(owner, request.editorId); reads.set(request.editorId, read); }
    const record = storedManualContinuation(await read, predecessor, request, related);
    if (record) sources.set(request.id, { scopeId: record.scopeId, selection: record.selection });
  })));
  return sources;
}

/** When no single continuation can be opened, the only common answered Save may still be reviewed. */
export function commonOrdinaryAnswer(owner: string, resource: ResourceRef, requests: readonly CommitRequest[],
  sources?: ManualChoiceSources): CommitRequest | undefined {
  const unfinished = requests.filter(request => request.owner === owner && equalValues(request.baseline.resource, resource)
    && request.state !== 'acknowledged' && request.state !== 'cancelled');
  const answered = unfinished.filter(request => request.state === 'conflict' || request.state === 'refused');
  if (answered.length !== 1) return undefined;
  const choice = ordinaryAnswerChoice(answered[0], requests, sources);
  return choice?.branched && choice.scope.length === unfinished.length ? choice.first : undefined;
}

/** A field form cannot decide a whole-document fork, even when a different writer joined it. */
export function hasBranchedOrdinaryAnswer(held: readonly string[], requests: readonly CommitRequest[]): boolean {
  return requests.some(request => held.includes(request.id) && ordinaryAnswer(request) && hasFork(answerScope(request, requests)));
}

export function requireDocumentChoiceForBranch(held: readonly string[], requests: readonly CommitRequest[]): void {
  if (hasBranchedOrdinaryAnswer(held, requests)) {
    throw Object.assign(new Error('Resolve the branched Save from its document'), { code: 'other-changes-first' });
  }
}

function lineage(byId: ReadonlyMap<string, CommitRequest>, tip: CommitRequest): string[] {
  const ids = [tip.id];
  let predecessor = tip.predecessor;
  while (predecessor) {
    const parent = byId.get(predecessor);
    if (!parent) break;
    ids.push(parent.id);
    predecessor = parent.predecessor;
  }
  return ids.reverse();
}

/** A different kind of saved action cannot be swept by an ordinary answer choice. */
export function reviewOrdinaryAnswerChoice(first: CommitRequest, requests: readonly CommitRequest[],
  sources?: ManualChoiceSources, shownHere?: ShownHere): OrdinaryAnswerChoice | null {
  if (!ordinaryAnswer(first) || carriesRowsOfCreation(first, requests)) return null;
  const choice = ordinaryAnswerChoice(first, requests, sources, shownHere);
  if (!choice) throw Object.assign(new Error('The later saved work needs its own review'), { code: 'decision-changed' });
  return choice;
}

export function assertOrdinaryAnswerScope(choice: OrdinaryAnswerChoice, retired: readonly CommitRequest[]): void {
  if (choice.scope.length !== retired.length || choice.scope.some(previous =>
    !retired.some(request => request.id === previous.id && request.revision === previous.revision + 1))) {
    throw Object.assign(new Error('The shown saved copy changed'), { code: 'decision-changed' });
  }
}

/** A pure placement may answer before the next autosave captured independently typed fields. */
export function anchoredPlacementChoiceTail(source: SessionCheckpoint, requestId: string) {
  const captured = source.pending[requestId];
  const value = source.draft;
  if (!captured?.value || !value || captured.generation >= source.editGeneration || equalValues(captured.value, value)) return undefined;
  return { base: captured.value, value };
}

/** An editor holding the suffix can choose its answered Save without submitting the later draft. */
export function ordinaryChoiceCheckpoint(choice: OrdinaryAnswerChoice, source: SessionCheckpoint,
  preserveTextTail = false): SessionCheckpoint {
  const { first, scope } = choice;
  const ids = new Set(scope.map(request => request.id));
  if (!source.pending[first.id] || Object.keys(source.pending).some(id => !ids.has(id))) {
    throw Object.assign(new Error('Resolve other saved work separately'), { code: 'other-changes-first' });
  }
  const latest = scope.filter(request => source.pending[request.id]).at(-1);
  if (scope.length === 1 || !latest) return source;
  const path = new Set(lineage(new Map(scope.map(request => [request.id, request])), latest));
  const templateMove = first.baseline.resource.collection === 'planTemplates' && first.outlinePointPlacement;
  const separateTail = (first.scratchPlacement || first.groupFlowStepPlacement || first.councilTopicPlacement || templateMove
    || isAnchoredPlacementRefusal(first) || preserveTextTail) && anchoredPlacementChoiceTail(source, latest.id);
  if (Object.keys(source.pending).some(id => !path.has(id)) || (!hasOnlyCapturedWords(source, latest) && !separateTail)) {
    throw Object.assign(new Error('Save or resolve other document changes before choosing'), { code: 'other-changes-first' });
  }
  if (latest.id === first.id) return source;
  const confirmed = ordinaryBasis(first);
  const observed = source.remoteCandidate ?? source.confirmed;
  const answered = choice.answer.kind === 'conflict' ? choice.answer.snapshot : undefined;
  const remoteCandidate = answered ? (canReplaceSnapshot(answered, observed) ? observed : answered)
    : source.remoteCandidate ?? (canReplaceSnapshot(confirmed, observed) && !equalValues(confirmed, observed) ? observed : null);
  // The edits typed behind the answered Save belong to the later Saves; the answered words go on with the times of their own Save.
  const submitted = { ...source, confirmed, draft: first.initialized ? first.intended : first.value, remoteCandidate };
  for (const { draft } of autosaveFieldTargets(first.baseline.resource.collection)) delete submitted[draft];
  return { ...submitted, ...savedFieldDrafts(submitted, [first]) };
}

/** One line of this editor's own Saves about ordinary fields: no form, no second branch, no gesture with a review of its own. */
export const answersPlainFields = (choice: OrdinaryAnswerChoice) => answersShownFields(choice) && !choice.scope.some(keepsOwnReview);

/** The answered Save is about ordinary fields, whatever this editor did after it: a later gesture keeps its own review and its own copy. */
export const answersShownFields = (choice: OrdinaryAnswerChoice) => !choice.branched && !choice.manual.length && !keepsOwnReview(choice.first);

/**
 * The fields an answer settles for the person's later Saves too. Only when this editor carries every one of them: then their
 * words were on the screen beside the stored ones. A later Save of another tab was not, and keeps its copy.
 */
export function settledFields(choice: OrdinaryAnswerChoice, source: SessionCheckpoint, compared: readonly string[][],
  reviewed = false): readonly string[][] {
  // A text compared in a review of its own is answered in that review: there the first Save may carry its own evidence.
  const shown = reviewed ? !choice.branched && !choice.manual.length : answersShownFields(choice);
  if (!shown || !choice.scope.every(request => source.pending[request.id])) return [];
  // A dictated transcript is gone with the body it was part of; the recording itself is a field of its own and stays.
  const transcript = choice.first.baseline.resource.collection === 'studyNotes' && compared.some(path => equalValues(path, ['content']));
  return [...compared, ...(transcript ? [['dictationSourceIds']] : [])];
}

/**
 * «Take saved» gives the stored words of the compared fields. Everything else the person wrote goes on over the stored version.
 * Undefined when another field met a change too: that one has to be compared first, and the later Saves keep their copies.
 */
export function besideComparedFields({ confirmed, draft, remoteCandidate, conflicts }: SessionCheckpoint): DocumentData | undefined {
  if (!confirmed.value || !draft || !remoteCandidate?.value || !conflicts.length || conflicts.some(({ code }) => code)
    || confirmed.metadata?.generation !== remoteCandidate.metadata?.generation) return undefined;
  try {
    // A council outcome is one comparison over several stored fields. Projecting a literal `outcome` would put the rejected decision back in the next Save.
    const paths = conflicts.flatMap(({ path }) => councilOutcomeRow(path)
      ? COUNCIL_OUTCOME_FIELDS.map(key => manualConflictPath([...path.slice(0, 2), key])) : [manualConflictPath(path)]);
    const mine = projectManualSelection(draft, confirmed.value, paths);
    const merge = confirmed.resource.collection === 'groups' ? mergeGroupFlowRebase : mergeDocumentFields;
    const merged = merge(confirmed.value, mine, remoteCandidate.value);
    return merged.value.exists && !merged.conflicts.length ? merged.value.value as DocumentData : undefined;
  } catch { return undefined; }
}

/** The answered Save with the compared fields alone as the person sees them now; undefined when a compared row is gone. */
function withShownFields(submitted: DocumentData | null, latest: DocumentData | null, conflicts: readonly ConflictDetail[]) {
  if (!submitted || !latest) return undefined;
  try {
    return projectManualSelection(submitted, latest, conflicts.map(({ path }) => manualConflictPath(path)));
  } catch { return undefined; }
}

/** «Mine» is what the person sees: the latest wording of every compared field, see `latestOwnWords`. */
export function withLatestOwnWords(choice: OrdinaryAnswerChoice, source: SessionCheckpoint, answered: SessionCheckpoint): SessionCheckpoint {
  const { confirmed, draft: submitted, conflicts } = answered;
  if (!answersShownFields(choice)) return answered;
  const latest = answersPlainFields(choice) ? source.draft : withShownFields(submitted, source.draft, conflicts) ?? null;
  const words = latestOwnWords({ opening: confirmed.value, submitted, latest, stored: answered.remoteCandidate?.value ?? null, conflicts });
  if (!words) return answered;
  const shown = { ...answered, draft: words.draft, confirmed: { ...confirmed, value: words.opening }, conflicts: words.conflicts };
  return { ...shown, ...editsOfShownWords(source, shown) };
}

/**
 * The same for a draft that still carries its answered Save: a field typed back to its opening words looks untouched in the
 * merge with the stored version, and «Keep mine» would hand over the other device's words. `saved` is the Save it continues.
 */
export function withReturnedWords(source: SessionCheckpoint, saved: CommitRequest | undefined): SessionCheckpoint {
  const { confirmed, draft, remoteCandidate, conflicts } = source;
  const submitted = saved && !keepsOwnReview(saved) ? source.pending[saved.id]?.value : undefined;
  if (!submitted || !draft || !confirmed.value) return source;
  const returned = conflicts.some(({ path }) => {
    const at = manualConflictPath(path);
    return sameManualSelection(confirmed.value, draft, at) && !sameManualSelection(confirmed.value, submitted, at);
  });
  const words = returned && latestOwnWords({ opening: confirmed.value, submitted, latest: draft, stored: remoteCandidate?.value ?? null, conflicts });
  return words ? { ...source, draft: words.draft, confirmed: { ...confirmed, value: words.opening }, conflicts: words.conflicts } : source;
}

/** Keep a later form Save in its own form, separate from the editor's retained copies. */
export function projectOrdinaryChoiceDependents(owner: string, choice: OrdinaryAnswerChoice, stored: ResourceSnapshot,
  draft: DocumentData | null, retired: CommitRequest[], decidingEditorId?: string, answered: readonly string[][] = []) {
  const manual = new Map(choice.manual.map(request => [request.id, request.editorId]));
  const byId = new Map(choice.scope.map(request => [request.id, request]));
  const parents = new Set(choice.scope.map(request => request.predecessor));
  const manualRecoveries = manual.size ? choice.scope.filter(request => !parents.has(request.id)).flatMap(tip => {
    const forms = new Map<string, string[]>();
    for (const id of lineage(byId, tip)) {
      const scope = manual.get(id);
      if (scope) forms.set(scope, [...forms.get(scope) ?? [], id]);
    }
    return [...forms.values()].map(requestIds => ({ rootId: choice.first.id, requestIds, tipId: tip.id, stored }));
  }) : [];
  return {
    editorRecords: projectSavedChoiceDependents(owner, choice.first, stored, draft, retired, decidingEditorId, undefined, new Set(manual.keys()),
      answered),
    manualRecoveries,
  };
}

/** Preserve each reviewed chain's own later changes when taking the stored version from the notice. */
export function ordinaryStoredChoice(owner: string, choices: readonly OrdinaryAnswerChoice[], retired: CommitRequest[], known?: ResourceSnapshot,
  requests: readonly CommitRequest[] = []) {
  const editorRecords: EditorRecord[] = [], manualRecoveries: ManualChoiceRecovery[] = [];
  for (const choice of choices) {
    const scope = cancellationScope(retired, '', [choice.first.id], true);
    assertOrdinaryAnswerScope(choice, scope);
    const answered = choice.answer.kind === 'conflict' ? choice.answer.snapshot : ordinaryBasis(choice.first);
    const stored = known && equalValues(answered.resource, known.resource) && snapshotBelongsToOwner(owner, known)
      && canReplaceSnapshot(answered, known) ? known : answered;
    // Saves of one line can lie in different branches of the queue. Their own words follow one another.
    const line = readAnsweredLine(choice.scope, requests, {});
    const chain = line?.chain(choice.scope) ?? choice.scope;
    const projection = projectOrdinaryChoiceDependents(owner, { ...choice, first: chain[0], scope: chain }, stored, stored.value, line?.chain(scope) ?? scope);
    editorRecords.push(...projection.editorRecords);
    manualRecoveries.push(...projection.manualRecoveries);
  }
  return { editorRecords, manualRecoveries };
}

function hasOnlyCapturedWords(checkpoint: SessionCheckpoint, request: CommitRequest): boolean {
  const capture = checkpoint.pending[request.id];
  return Boolean(capture && (capture.generation === checkpoint.editGeneration || equalValues(checkpoint.draft, capture.value)
    || (request.initialized && equalValues(checkpoint.draft, request.intended))));
}

/** Two checkpoints can show the same refused capture on different, independently known copies. */
function equivalentCouncilCopy(checkpoint: SessionCheckpoint, first: CommitRequest): CouncilRefusalCoverage['equivalent'] {
  const confirmed = ordinaryBasis(first);
  const authored = first.initialized ? first.intended : first.value;
  const observed = checkpoint.remoteCandidate ?? checkpoint.confirmed;
  if (!authored || !confirmed.metadata || !observed.metadata || !observed.value || observed.metadata.deleted
    || !canReplaceSnapshot(confirmed, observed) || observed.metadata.revision <= confirmed.metadata.revision
    || !snapshotBelongsToOwner(first.owner, observed)) return undefined;
  const merged = mergeDocumentFields(confirmed.value, authored, observed.value);
  const projected = chooseLocalPlacement(observed.resource.collection, confirmed.value, authored, observed.value,
    merged.value.exists ? merged.value.value as DocumentData : null, mergeFields);
  const variants = [{ confirmed, draft: authored }, { confirmed: observed, draft: projected }];
  const matches = (variant: typeof variants[number]) => equalValues(variant.confirmed, checkpoint.confirmed)
    && equalValues(variant.draft, checkpoint.draft);
  return variants.some(matches) ? variants.find(variant => !matches(variant)) : undefined;
}

/** A form's parent overlays only its selected fields on the ordinary draft it currently holds. */
function composedManualCoverage(choice: OrdinaryAnswerChoice, sources: ManualChoiceSources): CoveredSavedAnswer[] {
  const ordinary = choice.scope.filter(request => ordinaryUpdate(request, false, false, createdCopyStands(choice.first)));
  const byId = new Map(choice.scope.map(request => [request.id, request]));
  return choice.manual.flatMap(request => {
    const source = sources.get(request.id);
    if (!source || !request.value) return [];
    const value = request.value;
    const formLineage = lineage(byId, request);
    return ordinary.flatMap(base => {
      const baseLineage = lineage(byId, base);
      // A later editor capture speaks for its own words, including overlapping fields.
      if (baseLineage.includes(request.id)) return [];
      const operationIds = [...new Set([...baseLineage, ...formLineage])];
      try { return [{ id: request.id, operationIds, draft: projectManualSelection(base.value!, value, source.selection) }]; }
      catch { return []; } // An ordinary branch may have removed the selected item entirely.
    });
  });
}

/** The inline question covers proved copies of the same work, while unrelated or unsent words stay visible. */
export function ordinaryAnswerCoverage(checkpoint: SessionCheckpoint, requests: readonly CommitRequest[],
  sources?: ManualChoiceSources): Pick<OpenDocumentAnswer, 'laterSaves' | 'councilRefusal' | 'queuedPlacement'> {
  const held = Object.keys(checkpoint.pending);
  if (held.length !== 1) {
    const queuedPlacement = queuedThoughtPlacementChoice(checkpoint, requests)?.[0];
    return queuedPlacement ? { queuedPlacement } : {};
  }
  const first = requests.find(request => request.id === held[0]);
  const choice = first && ordinaryAnswerChoice(first, requests, sources);
  if (!choice) return {};
  if (choice.scope.length === 1 && choice.answer.kind === 'refused' && checkpoint.confirmed.resource.collection === 'councils') {
    const equivalent = equivalentCouncilCopy(checkpoint, choice.first);
    return { councilRefusal: { confirmed: checkpoint.confirmed, remoteCandidate: checkpoint.remoteCandidate,
      ...(equivalent ? { equivalent } : {}) } };
  }
  if (choice.scope.length === 1 || !hasOnlyCapturedWords(checkpoint, choice.first)) return {};
  const byId = new Map(choice.scope.map(request => [request.id, request]));
  const laterSaves: CoveredSavedAnswer[] = choice.scope.slice(1).map(request => ({
    id: request.id, operationIds: lineage(byId, request), draft: request.value,
  }));
  if (sources?.size) laterSaves.push(...composedManualCoverage(choice, sources));
  return { laterSaves };
}
