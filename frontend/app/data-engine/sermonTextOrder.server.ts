import { createHash } from 'node:crypto';

import { liveNodeIds, readPlanText } from '@/utils/planTextStorage';

import { documentProofHeadroom } from './documentProofBudget.server';
import { commandFingerprint, equalValues, object, own } from './fieldValues';
import { preachDateDetailConflict, preachDateFieldTarget } from './preachDateFieldAction';
import { proofRevision, rowConflictPath } from './rowFieldAction';
import { acceptedPlanTextRetirements, preserveUnorderedPlanText } from './sermonPlanText';
import { changedSermonText, isPlanCellPath, isSermonTextRoot, SERMON_TEXT_ROOTS as roots, sermonTextChanges, sermonTextKey, sermonTextLeaves } from './sermonTextOpenings';

import type { PreachDateField, PreachDateFieldValue } from './preachDateFieldAction';
import type { RowDetailOrder } from './rowDetailOrder.server';
import type { ConflictDetail, DataCommand, EngineMetadata, ResourceSnapshot } from './types';
import type { Sermon } from '@/models/models';

const PROOF = 'sermonTextReturn';
const MAX_DEPARTURES = 96;

type PreachingOrder = RowDetailOrder<PreachDateField, PreachDateFieldValue>;
type TextEdits = ReturnType<typeof sermonTextChanges>;

type Departure = { digest: string; revision: number; retiredCell?: string };
type History = { floor: number; departures: Departure[] };
type HistoryByRoot = Record<typeof roots[number], History>;
const empty = (): History => ({ floor: 0, departures: [] });
const digest = (key: string, value: unknown) => createHash('sha256').update(commandFingerprint([key, value])).digest('base64url');
const planDigest = (id: string, words: string) => digest(sermonTextKey('planText', id), { exists: true, value: words });

const historicalDepartures = (departures: Departure[]) => departures.filter(entry => entry.retiredCell === undefined);

function history(raw: unknown, generation: string, revision: number): HistoryByRoot {
  const evidence = object(raw) ? raw[PROOF] : undefined;
  const read = (root: typeof roots[number]): History => {
    if (evidence === undefined) return empty();
    // Records written before date notes joined this policy have no notes history.
    if (root === 'preachDates' && object(evidence) && evidence.generation === generation && !own(evidence, root)) return empty();
    const entries = object(evidence) && evidence.generation === generation ? evidence[root] : undefined;
    if (!object(entries) || !Array.isArray(entries.departures)
      || !(entries.floor === 0 || (proofRevision(entries.floor) && entries.floor <= revision))) return { floor: revision, departures: [] };
    const departures: Departure[] = [];
    for (const entry of entries.departures) {
      if (!object(entry) || typeof entry.digest !== 'string' || !/^[a-zA-Z0-9_-]{43}$/.test(entry.digest)
        || (entry.retiredCell !== undefined && (root !== 'planText' || typeof entry.retiredCell !== 'string' || !entry.retiredCell))
        || !proofRevision(entry.revision) || entry.revision > revision) return { floor: revision, departures: [] };
      departures.push({ digest: entry.digest, revision: entry.revision,
        ...(typeof entry.retiredCell === 'string' && { retiredCell: entry.retiredCell }) });
    }
    if (historicalDepartures(departures).length > MAX_DEPARTURES) return { floor: revision, departures: [] };
    return { floor: entries.floor, departures };
  };
  return { planText: read('planText'), outline: read('outline'), scratch: read('scratch'), preachDates: read('preachDates') };
}

/** When these words last left this cell, as far as the server remembers: nothing is known of what left before `floor`. */
export function departedPlanWords(raw: unknown, { generation, revision }: EngineMetadata, id: string, words: string): { floor: number; leftAt?: number } {
  const { departures, floor } = history(raw, generation, revision).planText;
  return { floor, leftAt: departures.find(entry => entry.digest === planDigest(id, words))?.revision };
}

/** Require the exact surviving retirement, even when unrelated edits have filled the text-history window. */
export function orderPlanTextRestore(command: DataCommand, current: ResourceSnapshot, raw: unknown): DataCommand {
  if (command.kind !== 'update' || !command.observedPlanTextRestore) return command;
  const { observedPlanTextRestore: restore, ...update } = command;
  if (!current.metadata) return update;
  const { generation, revision } = current.metadata;
  const { departures } = history(raw, generation, revision).planText;
  const departed = new Map(departures.map(entry => [entry.digest, entry]));
  const words = Object.entries(restore.words).filter(([id, body]) => {
    const retirement = departed.get(planDigest(id, body));
    return retirement?.retiredCell === id && retirement.revision > restore.revision;
  });
  return words.length ? { ...update, observedPlanTextRestore: { ...restore, words: Object.fromEntries(words) } } : update;
}

export function compareReturnedSermonText(command: DataCommand, current: ResourceSnapshot, raw: unknown, orderedPaths: ReadonlySet<string>): ConflictDetail[] {
  const { metadata, value } = current;
  if (command.kind !== 'update' || command.resource.collection !== 'sermons' || !value || !metadata
    || command.generation !== metadata.generation || !object(raw) || raw[PROOF] === undefined) return [];
  const evidence = history(raw, metadata.generation, metadata.revision);
  const live = new Map(roots.filter(root => command.changes.some(change => change.path[0] === root))
    .map(root => [root, sermonTextLeaves(root, value[root])]));
  const changes = sermonTextChanges(command.changes);
  return changes.flatMap(({ key, path, before, after }) => {
    const root = path[0];
    if (!isSermonTextRoot(root)) return [];
    if (orderedPaths.has(JSON.stringify(path))) return [];
    const field = live.get(root)?.get(key);
    if (!field && !isPlanCellPath(path)) return [];
    const stored = field?.value ?? { exists: false };
    if (!equalValues(before, stored)) return [];
    const opened = command.sermonTextOpenings && own(command.sermonTextOpenings, key)
      ? command.sermonTextOpenings[key] : command.sermonTextObservedRevision;
    const observed = opened && opened <= metadata.revision ? opened : 0;
    const { departures, floor } = evidence[root];
    if (observed >= floor && !departures.some(entry => entry.revision > observed && entry.digest === digest(key, stored))) return [];
    return [{ path: field?.path ?? path, base: before, mine: after, theirs: stored }];
  });
}

/** Find authored returns that the normal merge accepted without changing the stored words. */
export function reaffirmedSermonText(command: DataCommand | undefined, previous: ResourceSnapshot, snapshot: ResourceSnapshot,
  preaching?: PreachingOrder): TextEdits {
  if (command?.kind !== 'update' || command.generation !== previous.metadata?.generation
    || command.generation !== snapshot.metadata?.generation || !previous.value || !snapshot.value) return [];
  const prior = previous.value, value = snapshot.value;
  const superseded = new Set([...(preaching?.fields ?? [])].flatMap(([field, plans]) => plans.flatMap(({ supersededSameValue }) =>
    supersededSameValue ? [JSON.stringify(rowConflictPath(supersededSameValue, preachDateFieldTarget(field)))] : [])));
  const edits = sermonTextChanges(command.changes.map(change => change.path[0] === 'planText'
    ? preserveUnorderedPlanText(change, prior, value, command.observedPlanTextRemoval) : change));
  return roots.flatMap(root => {
    const candidates = edits.filter(({ path }) => path[0] === root && !superseded.has(JSON.stringify(path)));
    if (!candidates.length) return [];
    const opening = sermonTextLeaves(root, prior[root]);
    const saved = equalValues(prior[root], value[root]) ? opening : sermonTextLeaves(root, value[root]);
    return candidates.filter(({ key, path, after }) => {
      const previousLeaf = opening.get(key);
      const savedLeaf = saved.get(key);
      if ((!previousLeaf || !savedLeaf) && !isPlanCellPath(path)) return false;
      return equalValues(previousLeaf?.value ?? { exists: false }, after)
        && equalValues(savedLeaf?.value ?? { exists: false }, after);
    });
  });
}

/** A legacy return also advances the date-field proof, with no claim about its action time. */
export function preachingWithReaffirmations(order: PreachingOrder | undefined, edits: TextEdits): PreachingOrder | undefined {
  if (order?.command.kind !== 'update' || !edits.some(({ path }) => path[0] === 'preachDates')) return order;
  const fields = new Map([...order.fields].map(([field, plans]) => [field, [...plans]]));
  for (const { path } of edits) {
    const detail = preachDateDetailConflict(path);
    if (!detail) continue;
    const { field, rowId } = detail;
    if (order.fields.get(field)?.some(plan => plan.stamp?.rowId === rowId)) continue;
    const plans = fields.get(field) ?? [];
    plans.push({ command: order.command, reaffirmedWithoutTime: rowId });
    fields.set(field, plans);
  }
  return { ...order, fields };
}

/** Carry accepted departures and reaffirmations forward with their per-field revisions. */
export function metadataAfterSermonText(snapshot: ResourceSnapshot, previous: ResourceSnapshot, raw: unknown, reaffirmed: TextEdits,
  command?: DataCommand) {
  const { value, metadata } = snapshot;
  if (snapshot.resource.collection !== 'sermons' || !value || !metadata || !previous.value) return metadata;
  const prior = previous.value;
  const retirements = new Map(acceptedPlanTextRetirements(prior, value, command).map(([id, words]) => [planDigest(id, words), id]));
  const firstRetirement = previous.metadata === null && metadata.revision === 1 && retirements.size > 0
    && command?.generation === null && command.operationId === metadata.operationId;
  if (metadata.generation !== previous.metadata?.generation && !firstRetirement) return metadata;
  const updates = roots.map(root => {
    const departed = equalValues(prior[root], value[root]) ? []
      : changedSermonText(root, sermonTextLeaves(root, prior[root]), sermonTextLeaves(root, value[root]), true);
    return { root, digests: [
      ...departed.map(({ key, before }) => digest(key, before)),
      ...reaffirmed.filter(({ path }) => path[0] === root).map(({ key, after }) => digest(key, after)),
      ...(root === 'planText' ? retirements.keys() : []),
    ] };
  });
  if (!updates.some(update => update.digests.length) && (!object(raw) || raw[PROOF] === undefined)) return metadata;
  const evidence = history(firstRetirement ? undefined : raw, metadata.generation, previous.metadata?.revision ?? 0);
  invalidateConsumedRetirements(evidence.planText, value as unknown as Sermon, reaffirmed);
  for (const { root, digests } of updates) {
    const history = evidence[root];
    const departures = new Map(history.departures.map(entry => [entry.digest, entry]));
    for (const keyDigest of digests) {
      departures.delete(keyDigest);
      const retiredCell = root === 'planText' ? retirements.get(keyDigest) : undefined;
      departures.set(keyDigest, { digest: keyDigest, revision: metadata.revision, ...(retiredCell && { retiredCell }) });
    }
    const older = historicalDepartures([...departures.values()]);
    const removed = older.slice(0, Math.max(0, older.length - MAX_DEPARTURES));
    for (const entry of removed) departures.delete(entry.digest);
    evidence[root] = { floor: removed.reduce((floor, entry) => Math.max(floor, entry.revision), history.floor),
      departures: [...departures.values()] };
  }
  const withHistory = () => ({ ...metadata, [PROOF]: { generation: metadata.generation, ...evidence } });
  const result = withHistory();
  if (documentProofHeadroom(value, result) >= 0) return result;
  for (const root of roots) {
    const { departures, floor } = evidence[root];
    evidence[root] = {
      departures: departures.filter(entry => entry.retiredCell !== undefined),
      floor: historicalDepartures(departures).reduce((checked, entry) => Math.max(checked, entry.revision), floor),
    };
  }
  const exactRetirements = withHistory();
  if (documentProofHeadroom(value, exactRetirements) >= 0) return exactRetirements;
  const { departures, floor } = evidence.planText;
  evidence.planText = { departures: [], floor: departures.reduce((checked, entry) => Math.max(checked, entry.revision), floor) };
  return withHistory();
}

/** An explicit write or a returning node ends that cell's retirement, even if it is later blank and absent again. */
function invalidateConsumedRetirements(history: History, sermon: Sermon, reaffirmed: TextEdits): void {
  if (!history.departures.some(entry => entry.retiredCell !== undefined)) return;
  const live = liveNodeIds(sermon.outline);
  const words = readPlanText(sermon);
  const rewritten = new Set(reaffirmed.filter(({ path }) => isPlanCellPath(path)).map(({ path }) => path[1]));
  history.departures = history.departures.map(entry => {
    const id = entry.retiredCell;
    if (id === undefined || (!live.has(id) && words[id] === '' && !rewritten.has(id))) return entry;
    return { digest: entry.digest, revision: entry.revision };
  });
}
