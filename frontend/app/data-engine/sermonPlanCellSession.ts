import { liveNodeIds, readPlanText } from '@/utils/planTextStorage';

import { equalValues, object, own, readField, writeField } from './fieldValues';
import { planTextOf, wasAndIsWhole } from './planCellAction';
import { mergeDocumentFields } from './protocol';
import { planTextChangeOverDividedCells } from './sermonPlanText';
import { sermonTextKey } from './sermonTextOpenings';

import type { ActionTime } from './actionClock';
import type { PlanCellStamp } from './planCellAction';
import type { SermonTextOpenings } from './sermonTextOpenings';
import type { SessionCheckpoint } from './session';
import type { ConflictDetail, DocumentData, EngineMetadata, ResourceSnapshot } from './types';
import type { Sermon } from '@/models/models';

type PlanCellVersion = { generation: string; observedRevision: number }
  | { generation: null; observedRevision: null; legacyBirth?: string };

export type PlanCellOpening = PlanCellVersion & {
  sermonId: string;
  nodeId: string;
  text: string;
  // The address is current, but the text the person saw could not be tied to a revision.
  unverified?: true;
};

export type PlanCellDraft = PlanCellVersion & {
  opening: string;
  text: string;
  unverified?: true;
  /** When these words were typed. Absent in a draft of an older page and in words brought back without their moment. */
  time?: ActionTime | null;
  /** The own Save whose words these were typed over, once the server has answered it. The server asks nothing while that Save is still the last one to write the cell. */
  follows?: string;
};

export type PlanCellEdit = { opening: PlanCellOpening; text: string; time?: ActionTime | null };
export type StagedPlanCells = { checkpoint: SessionCheckpoint; published: Record<string, string> };

export function canStagePlanCell(checkpoint: SessionCheckpoint, opening: PlanCellOpening): boolean {
  const { confirmed, draft, remoteCandidate } = checkpoint;
  if (confirmed.resource.id !== opening.sermonId || !planCellOpening(checkpoint, opening.nodeId, opening.text)
    || !matchesPlanCellVersion(confirmed, opening)
    || (remoteCandidate && !matchesPlanCellVersion(remoteCandidate, opening))) return false;
  const contains = (value: DocumentData | null) => liveNodeIds((value as unknown as Sermon | null)?.outline).has(opening.nodeId);
  return contains(draft) && (!remoteCandidate || contains(remoteCandidate.value));
}

export type PlanCellAlternative = { kind: 'plan-cell'; nodeId: string; text: string };

const field = (value: string) => ({ exists: true, value } as const);
const pathFor = (nodeId: string) => ['planText', nodeId];
const cellText = (value: DocumentData | null, key: string) => {
  const displayed = readPlanText(value as unknown as Sermon | null);
  return own(displayed, key) ? displayed[key] : '';
};
export { cellText as readPlanCellText };

function legacyPlanBirth(value: DocumentData | null): string | undefined {
  const birth = value?.createdAt;
  return typeof birth === 'string' && birth.length ? birth : undefined;
}

export function matchesPlanCellVersion(snapshot: ResourceSnapshot, version: PlanCellVersion): boolean {
  const { metadata, value } = snapshot;
  if (!value || metadata?.deleted) return false;
  const birth = legacyPlanBirth(value);
  if (version.generation === null) return metadata ? Boolean(birth && version.legacyBirth === birth) : version.legacyBirth === birth;
  return metadata?.generation === version.generation && Number.isSafeInteger(version.observedRevision)
    && version.observedRevision > 0 && version.observedRevision <= metadata.revision;
}

function planCellVersion(confirmed: ResourceSnapshot): PlanCellVersion | undefined {
  const { resource, value, metadata } = confirmed;
  if (resource.collection !== 'sermons' || !value || metadata?.deleted) return;
  const birth = legacyPlanBirth(value);
  return metadata ? { generation: metadata.generation, observedRevision: metadata.revision }
    : { generation: null, observedRevision: null, ...(birth && { legacyBirth: birth }) };
}

export function planCellOpening(checkpoint: SessionCheckpoint | undefined, nodeId: string, text: string): PlanCellOpening | undefined {
  if (!checkpoint?.draft || cellText(checkpoint.draft, nodeId) !== text) return;
  const version = planCellVersion(checkpoint.confirmed);
  if (version) return { ...version, sermonId: checkpoint.confirmed.resource.id, nodeId, text };
}

/** A pending Save can hold a displayed version behind a newer accepted copy. */
export function settledPlanCellView(checkpoint: SessionCheckpoint): SessionCheckpoint | undefined {
  if (checkpoint.remoteCandidate || Object.keys(checkpoint.pending).length) return;
  return { ...checkpoint, draft: checkpoint.confirmed.value };
}

function latestLocalPlanSave(checkpoint: SessionCheckpoint): DocumentData | null | undefined {
  return Object.values(checkpoint.pending).reduce<SessionCheckpoint['pending'][string] | undefined>((latest, item) =>
    !latest || item.generation > latest.generation ? item : latest, undefined)?.value;
}

export function stagePlanCell(checkpoint: SessionCheckpoint, seen: PlanCellOpening, text: string, time?: ActionTime | null) {
  const { confirmed, draft, remoteCandidate } = checkpoint;
  const { sermonId, nodeId, text: opening, ...version } = seen;
  if (confirmed.resource.collection !== 'sermons' || confirmed.resource.id !== sermonId
    || !draft || !matchesPlanCellVersion(confirmed, version)) {
    throw Object.assign(new Error('The opening of this plan cell changed'), { code: 'decision-changed' });
  }

  const closest = checkpoint.planCellDrafts?.[nodeId];
  const latest = remoteCandidate && matchesPlanCellVersion(remoteCandidate, version) ? remoteCandidate : confirmed;
  // The time of these words counts only where they are whole; a text with parts is staged and compared as before.
  const whole = wasAndIsWhole(nodeId, { before: opening, after: text }, planTextOf(confirmed.value), planTextOf(draft), planTextOf(latest.value));
  // Words a Save has taken are finished: what is typed next starts from them, not from what was there before that Save.
  const sent = latestLocalPlanSave(checkpoint);
  const finished = whole && closest && sent && cellText(sent, nodeId) === closest.text;
  const continuation = closest && !finished && matchesPlanCellVersion(confirmed, closest) && closest.text === opening;
  const { time: _earlier, ...typed } = closest ?? { ...version, opening, text };
  const proof: PlanCellDraft = { ...(continuation ? { ...typed, text } : { ...version, opening, text }), ...(whole && time !== undefined && { time }) };
  const path = pathFor(nodeId);
  // A cell emptied again is written empty, not left out, once a waiting Save has put words in it.
  const basis = confirmed.value && cellText(confirmed.value, nodeId) === text && (!whole || !sent || cellText(sent, nodeId) === text)
    ? readField(confirmed.value, path) : field(text);
  const compared = remoteCandidate && matchesPlanCellVersion(remoteCandidate, proof) ? remoteCandidate : confirmed;
  const pendingOpening = sent && cellText(sent, nodeId) === proof.opening
    && (equalValues(compared, confirmed) || (whole && cellText(compared.value, nodeId) === cellText(confirmed.value, nodeId)));
  const conflict = (pendingOpening && !proof.unverified) || awaitsOrder(checkpoint, nodeId, proof, compared.value) ? undefined : planCellConflict(nodeId, proof, compared);
  const others = checkpoint.conflicts.filter(conflict => !equalValues(conflict.path, path));

  return {
    draft: writeField(draft, path, basis),
    proofs: { ...checkpoint.planCellDrafts, [nodeId]: proof },
    conflicts: conflict ? [...others, conflict] : others,
    remoteCandidate: conflict ? compared : others.length || !equalValues(remoteCandidate, confirmed) ? remoteCandidate : null,
  };
}

/**
 * Words with a moment are put in order by the server, so the page compares them with nothing until it has answered. A comparison that is already on the
 * page is such an answer: the server did not know the order.
 */
function awaitsOrder({ conflicts }: SessionCheckpoint, nodeId: string, { time, unverified, opening, text }: PlanCellDraft, stored: DocumentData | null): boolean {
  return Boolean(time) && !unverified && wasAndIsWhole(nodeId, { before: opening, after: text }, planTextOf(stored))
    && !conflicts.some(({ path }) => equalValues(path, pathFor(nodeId)));
}

/** The same sermon as if the words of every cell that waits for its order were typed over the ones `incoming` holds. */
export function overCellsAwaitingOrder(checkpoint: SessionCheckpoint, ancestor: DocumentData, incoming: DocumentData): DocumentData {
  const { planCellDrafts } = checkpoint, waiting = Object.entries(planCellDrafts ?? {}).filter(([id, proof]) => awaitsOrder(checkpoint, id, proof, incoming));
  return waiting.reduce((value, [id]) => writeField(value, pathFor(id), readField(incoming, pathFor(id))), ancestor);
}

/** Words left unsaved, and brought back by a person who sees what is saved now, are written at that moment. Without a clock they are compared. */
export function planCellsBroughtBack(checkpoint: SessionCheckpoint, at: ActionTime | null): SessionCheckpoint {
  const { planCellDrafts } = checkpoint;
  return planCellDrafts ? { ...checkpoint, planCellDrafts: Object.fromEntries(Object.entries(planCellDrafts).map(([id, proof]) => [id, { ...proof, time: at }])) } : checkpoint;
}

function planCellConflict(nodeId: string, proof: PlanCellDraft, saved: ResourceSnapshot): ConflictDetail | undefined {
  if (!matchesPlanCellVersion(saved, proof)
    || (!proof.unverified && proof.observedRevision !== null && (saved.metadata?.revision ?? 0) <= proof.observedRevision)) return;
  const stored = cellText(saved.value, nodeId);
  if (stored === proof.text || (!proof.unverified && stored === proof.opening)) return;
  return { path: pathFor(nodeId), base: field(proof.opening), mine: field(proof.text), theirs: field(stored) };
}

/** A remote version arriving after typing updates only comparisons of the cells it actually changed. */
export function reviewObservedPlanCells(checkpoint: SessionCheckpoint, saved: ResourceSnapshot): ConflictDetail[] {
  if (!checkpoint.planCellDrafts || Object.keys(checkpoint.pending).length) return checkpoint.conflicts;
  const reviewed = Object.entries(checkpoint.planCellDrafts).flatMap(([nodeId, proof]) => awaitsOrder(checkpoint, nodeId, proof, saved.value) ? [] : planCellConflict(nodeId, proof, saved) ?? []);
  const owned = Object.keys(checkpoint.planCellDrafts);
  const other = checkpoint.conflicts.filter(({ path }) => !(path[0] === 'planText' && path.length === 2 && owned.includes(path[1])));
  return [...other, ...reviewed];
}

export function removedConflictingPlanCells(checkpoint: SessionCheckpoint, incoming: ResourceSnapshot): Record<string, PlanCellDraft> {
  const { confirmed, remoteCandidate, planCellDrafts } = checkpoint;
  if (!planCellDrafts || confirmed.resource.collection !== 'sermons' || incoming.resource.collection !== 'sermons'
    || confirmed.resource.id !== incoming.resource.id || !confirmed.metadata || !incoming.metadata
    || !object(incoming.value?.outline) || confirmed.metadata.generation !== incoming.metadata.generation
    || confirmed.metadata.revision >= incoming.metadata.revision
    || (remoteCandidate?.metadata?.generation === incoming.metadata.generation
      && remoteCandidate.metadata.revision > incoming.metadata.revision)) return {};
  const oldNodes = liveNodeIds((confirmed.value as unknown as Sermon | null)?.outline);
  const newNodes = liveNodeIds((incoming.value as unknown as Sermon).outline);
  return Object.fromEntries(Object.entries(planCellDrafts).filter(([id, draft]) =>
    oldNodes.has(id) && !newNodes.has(id) && planCellConflict(id, draft, incoming)));
}

/** A receipt for a different cell does not answer a comparison already on this screen. */
export function preservePlanCellComparisons(checkpoint: SessionCheckpoint, incoming: ConflictDetail[]): ConflictDetail[] {
  if (!checkpoint.planCellDrafts || !checkpoint.conflicts.length) return incoming;
  const retained = checkpoint.conflicts.flatMap(({ path }) => {
    const proof = path[0] === 'planText' && path.length === 2 ? checkpoint.planCellDrafts?.[path[1]] : undefined;
    return proof ? planCellConflict(path[1], proof, checkpoint.confirmed) ?? [] : [];
  });
  return [...incoming.filter(({ path }) => !retained.some(comparison => equalValues(comparison.path, path))), ...retained];
}

/** Keeping the local side explicitly answers only the compared cells. */
export function acceptPlanCellComparison(checkpoint: SessionCheckpoint): void {
  const { confirmed, planCellDrafts } = checkpoint;
  const version = planCellVersion(confirmed);
  if (!planCellDrafts || !version) return;
  for (const { path } of checkpoint.conflicts) {
    if (path[0] !== 'planText' || path.length !== 2 || !own(planCellDrafts, path[1])) continue;
    const nodeId = path[1];
    const { text, time } = planCellDrafts[nodeId];
    planCellDrafts[nodeId] = { ...version, opening: cellText(confirmed.value, nodeId), text, ...(time !== undefined && { time }) };
  }
}

/** Taking the stored side settles the compared cells while leaving other typed words staged. */
export function projectStoredPlanCellChoice(checkpoint: SessionCheckpoint, atChoice?: DocumentData | null) {
  const { confirmed, remoteCandidate, draft, planCellDrafts, conflicts } = checkpoint;
  if (!confirmed.value || !remoteCandidate?.value || !draft || !planCellDrafts || !conflicts.length
    || conflicts.some(({ path }) => path[0] !== 'planText' || path.length !== 2 || !own(planCellDrafts, path[1]))) return;
  const shown = atChoice === undefined ? draft : atChoice;
  if (!shown || conflicts.some(({ path }) => !equalValues(readField(shown, path), readField(draft, path)))) {
    throw Object.assign(new Error('The compared plan text changed'), { code: 'decision-changed' });
  }
  const baseline = confirmed.value;
  const retained = conflicts.reduce((value, { path }) => writeField(value, path, readField(baseline, path)), draft);
  const merged = mergeDocumentFields(baseline, retained, remoteCandidate.value);
  return { confirmed: remoteCandidate, draft: merged.value.value as DocumentData, conflicts: merged.conflicts };
}

/** A receipt for this editor's first write can identify an old sermon even without a creation date. */
export function adoptFirstPlanCellVersion(checkpoint: SessionCheckpoint, accepted: ResourceSnapshot,
  effect: EngineMetadata | null, operationId: string, submitted: DocumentData | null): void {
  const { confirmed, planCellDrafts } = checkpoint;
  if (!planCellDrafts || confirmed.metadata || !effect || effect.generation !== operationId || effect.deleted
    || effect.generation !== accepted.metadata?.generation || !submitted) return;
  for (const [nodeId, proof] of Object.entries(planCellDrafts)) {
    if (!matchesPlanCellVersion(confirmed, proof)) continue;
    planCellDrafts[nodeId] = { generation: effect.generation, observedRevision: effect.revision,
      opening: proof.unverified ? proof.opening : cellText(submitted, nodeId), text: proof.text,
      ...(proof.unverified && { unverified: true }), ...(proof.time !== undefined && { time: proof.time }) };
  }
}

/** An older tab can still have unsent words while the promotion divides its parent on the server.
 * Follow the same exact division as the merge, keeping the card's opening and its words together.
 * A later receipt for an edit queued on the old layout can still name its undivided ancestor. */
export function carryDividedPlanCellDrafts(checkpoint: SessionCheckpoint, ancestor: DocumentData | null, accepted: ResourceSnapshot,
  merged: DocumentData | null, conflicts: ConflictDetail[], ownReceipt: boolean): ConflictDetail[] {
  const { planCellDrafts, draft } = checkpoint;
  if (!planCellDrafts || !draft || !ancestor || !merged || !accepted.value || accepted.resource.collection !== 'sermons') return conflicts;
  const version = planCellVersion(accepted);
  if (!version) return conflicts;
  const before = readField(ancestor, ['planText']);
  const split = planTextChangeOverDividedCells({ before, after: readField(draft, ['planText']) }, accepted.value);
  const repeated = !split && ownReceipt && conflicts.some(issue => issue.path[0] === 'planText')
    ? planTextChangeOverDividedCells({ before, after: before }, accepted.value) : undefined;
  const moved = split ?? repeated;
  if (!moved || !object(moved.before.value) || !object(moved.after.value)) return conflicts;
  const settled = new Set<string>();
  for (const [id, proof] of Object.entries(planCellDrafts)) {
    if (proof.unverified || !matchesPlanCellVersion(accepted, proof) || cellText(draft, id) !== proof.text) continue;
    const opening = cellText(accepted.value, id), text = cellText(merged, id);
    if (cellText(ancestor, id) === opening || moved.before.value[id] !== opening) continue;
    if (split) {
      if (moved.after.value[id] !== text || text === proof.text) continue;
    } else {
      // No guess about changed neighboring words. The receipt must agree with the known opening
      // or contain exactly the submitted words after the same embedded paragraph.
      if (!moved.joined.has(id) || moved.after.value[id] !== opening || text !== proof.text
        || (opening !== proof.opening && !readField(ancestor, pathFor(id)).exists)) continue;
      settled.add(id);
    }
    planCellDrafts[id] = { ...version, opening, text, ...(proof.time !== undefined && { time: proof.time }) };
  }
  return settled.size ? conflicts.filter(({ path }) => !(path[0] === 'planText' && path.length === 2 && settled.has(path[1]))) : conflicts;
}

export function retainPlanCellDrafts(checkpoint: SessionCheckpoint, draft: DocumentData | null) {
  if (!checkpoint.planCellDrafts) return;
  const { confirmed, remoteCandidate } = checkpoint;
  const pending = latestLocalPlanSave(checkpoint);
  // A removal receipt clears the stored cell. Undo still has to restore it before a deliberate empty edit can take effect.
  const waitingForRestore = (id: string, proof: PlanCellDraft) => proof.text === '' && proof.opening !== '' && !proof.unverified
    && wasAndIsWhole(id, { before: proof.opening, after: proof.text }, planTextOf(confirmed.value), planTextOf(draft))
    && !liveNodeIds((confirmed.value as unknown as Sermon | null)?.outline).has(id)
    && Object.values(checkpoint.pending).some(save => cellText(save.value, id) === proof.opening
      && liveNodeIds((save.value as unknown as Sermon | null)?.outline).has(id));
  const entries = Object.entries(checkpoint.planCellDrafts).filter(([nodeId, proof]) =>
    matchesPlanCellVersion(confirmed, proof) && draft && cellText(draft, nodeId) === proof.text
    && (cellText(confirmed.value, nodeId) !== proof.text || (pending && cellText(pending, nodeId) !== proof.text)
      || waitingForRestore(nodeId, proof) || (proof.unverified && remoteCandidate && planCellConflict(nodeId, proof, remoteCandidate))));
  if (entries.length) checkpoint.planCellDrafts = Object.fromEntries(entries);
  else delete checkpoint.planCellDrafts;
}

type PlanCellSave = { generation: number; value: DocumentData | null; planCells?: readonly string[] };
/**
 * The cells of a queue, once the server answered one Save of it: a later waiting Save still shows its own words, and a cell nothing waits for shows the
 * accepted ones. Words no Save has taken yet stay as typed while their order is still to be found. An ordinary merge takes words typed back to the opening
 * for untouched ones, and then the words of the other device for an unsent edit. An uninterrupted run of receipts for this device can also prove its own removal and Undo, even for an older page.
 */
export function planCellsAfterReceipt(checkpoint: SessionCheckpoint, submitted: PlanCellSave, { value: accepted, metadata }: ResourceSnapshot, later: readonly PlanCellSave[],
  ownOperationId: string | undefined, ownStep: boolean): { ids: readonly string[]; show: (next: DocumentData | null) => DocumentData | null } {
  if (checkpoint.confirmed.resource.collection !== 'sermons'
    || (!checkpoint.planCellDrafts && !submitted.planCells?.length && !later.some(save => save.planCells?.length))) {
    return { ids: [], show: next => next };
  }
  const waiting = [...later].sort((first, second) => first.generation - second.generation);
  const written = new Set([submitted, ...waiting].flatMap(save => save.planCells ?? []));
  const { draft, planCellDrafts } = checkpoint, latest = waiting.at(-1) ?? submitted, live = liveNodeIds((accepted as unknown as Sermon | null)?.outline);
  const onPage = liveNodeIds((draft as unknown as Sermon | null)?.outline);
  const previous = liveNodeIds((checkpoint.confirmed.value as unknown as Sermon | null)?.outline);
  // Nobody else has written since the words were typed: the answer to an own Save is no other version to compare them with.
  const ownOnly = (id: string, { unverified, observedRevision, opening, text, time }: PlanCellDraft) => ownStep && onPage.has(id) && !unverified
    && !checkpoint.conflicts.length && observedRevision !== null && observedRevision >= metadata!.revision - 1
    && (time !== undefined ? wasAndIsWhole(id, { before: opening, after: text }) : live.has(id) !== previous.has(id)
      && wasAndIsWhole(id, { before: opening, after: text }, planTextOf(checkpoint.confirmed.value), planTextOf(accepted), planTextOf(draft)));
  // A queued Undo already puts this point back on screen. Compare the draft when that answer comes.
  const waitsForUndo = (id: string) => ownOperationId && onPage.has(id) && !live.has(id)
    && waiting.some(save => liveNodeIds((save.value as unknown as Sermon | null)?.outline).has(id));
  const unsent = Object.entries(planCellDrafts ?? {}).filter(([id, proof]) => cellText(latest.value, id) !== proof.text
    && (ownOnly(id, proof) || (live.has(id) && awaitsOrder(checkpoint, id, proof, accepted))
      || (waitsForUndo(id) && proof.time !== undefined && !proof.unverified && proof.generation === metadata?.generation
        && !checkpoint.conflicts.length && wasAndIsWhole(id, { before: proof.opening, after: proof.text }, planTextOf(accepted)))));
  if (ownStep && metadata) for (const [id, proof] of unsent) {
    if (ownOnly(id, proof) && proof.generation === metadata.generation) planCellDrafts![id] = { ...proof, observedRevision: metadata.revision, opening: cellText(accepted, id) };
  }
  // These words were typed over the ones of this own Save. Equal words do not say who wrote them last, so the Save is named and the server looks.
  if (ownOperationId) for (const [id, proof] of Object.entries(planCellDrafts ?? {})) {
    if (!proof.unverified && submitted.planCells?.includes(id) && cellText(submitted.value, id) === proof.opening) planCellDrafts![id] = { ...proof, follows: ownOperationId };
  }
  if (!draft || !accepted || !(written.size + unsent.length)) return { ids: [], show: next => next };
  const shown = [...unsent.map(([id, { text }]) => ({ id, words: field(text), waits: true })), ...[...written].filter(id => !unsent.some(([cell]) => cell === id)).flatMap(id => {
    const last = waiting.findLast(save => save.planCells?.includes(id)), own = cellText((last ?? submitted).value, id);
    return cellText(draft, id) === own && wasAndIsWhole(id, { before: own, after: cellText(accepted, id) }) ? [{ id, words: last ? field(own) : readField(accepted, pathFor(id)), waits: Boolean(last) }] : [];
  })];
  return { ids: shown.map(({ id }) => id), show: next => next && shown.reduce((value, { id, words, waits }) =>
    (waits && cellText(value, id) === words.value) || equalValues(readField(value, pathFor(id)), words) ? value : writeField(value, pathFor(id), words), next) };
}

/** Carry the displayed per-cell revision into the existing sermon text protocol. */
export function capturePlanCellOpenings(checkpoint: SessionCheckpoint): SermonTextOpenings | undefined {
  const captured = provenPlanCells(checkpoint).map(([id, { observedRevision }]) => [sermonTextKey('planText', id), observedRevision] as const);
  return captured.length ? Object.fromEntries(captured) : undefined;
}

function provenPlanCells({ confirmed, draft, planCellDrafts }: SessionCheckpoint) {
  const metadata = confirmed.metadata;
  if (confirmed.resource.collection !== 'sermons' || !metadata || !draft || !planCellDrafts) return [];
  return Object.entries(planCellDrafts).filter(([id, proof]) =>
    !proof.unverified && proof.generation !== null && proof.generation === metadata.generation && proof.observedRevision <= metadata.revision
    && readField(draft, pathFor(id)).value === proof.text);
}

/** The moment of the words this Save takes from each cell. Words without one are compared by their version alone. */
export function capturePlanCellStamps(checkpoint: SessionCheckpoint): Record<string, PlanCellStamp> {
  return Object.fromEntries(provenPlanCells(checkpoint).flatMap(([id, { time, observedRevision, follows }]) =>
    time === undefined ? [] : [[id, { time, observedRevision, ...(follows && { follows }) }] as const]));
}

/** Build a selected Save from the previous submitted value, without copying private sibling drafts. */
export function selectPlanCellSave(checkpoint: SessionCheckpoint, ids: readonly string[], basis: DocumentData | null): SessionCheckpoint {
  const entries = Object.entries(checkpoint.planCellDrafts ?? {}).filter(([id]) => ids.includes(id));
  if (!basis || !checkpoint.draft) return { ...checkpoint, dirty: false, planCellDrafts: undefined };
  let draft = basis;
  for (const [id, proof] of entries) {
    if (cellText(basis, id) !== proof.text) draft = writeField(draft, pathFor(id), field(proof.text));
  }
  const conflicts = checkpoint.conflicts.filter(({ path }) => path[0] !== 'planText' || path.length !== 2
    || !checkpoint.planCellDrafts?.[path[1]] || ids.includes(path[1]));
  return { ...checkpoint, draft, conflicts, dirty: !equalValues(draft, basis), planCellDrafts: Object.fromEntries(entries) };
}

/** Undo restores the saved words underneath private typing. The draft keeps its own time and is still saved separately. */
export function undoPlanCellOpenings(checkpoint: SessionCheckpoint, basis: DocumentData | null, words: Record<string, string>) {
  const original = { ...words };
  for (const [id, text] of Object.entries(words)) {
    const proof = checkpoint.planCellDrafts?.[id];
    if (proof && !proof.unverified && proof.time !== undefined && proof.text === text && proof.opening
      && matchesPlanCellVersion(checkpoint.confirmed, proof) && cellText(basis, id) === proof.opening) original[id] = proof.opening;
  }
  return original;
}

/** A save of the sermon can carry its submitted cells, but never another private cell. */
export function reservePrivatePlanCells(checkpoint: SessionCheckpoint, basis: DocumentData | null,
  included: readonly string[]): SessionCheckpoint {
  const { planCellDrafts } = checkpoint;
  if (!basis || !checkpoint.draft || !planCellDrafts) return checkpoint;
  let draft = checkpoint.draft;
  const captured = Object.entries(planCellDrafts).filter(([id]) => {
    if (included.includes(id)) return true;
    const path = pathFor(id);
    draft = writeField(draft, path, readField(basis, path));
    return false;
  });
  if (!own(basis, 'planText') && object(draft.planText) && !Object.keys(draft.planText).length) {
    draft = writeField(draft, ['planText'], { exists: false });
  }
  return { ...checkpoint, draft, dirty: !equalValues(draft, basis), planCellDrafts: Object.fromEntries(captured) };
}
