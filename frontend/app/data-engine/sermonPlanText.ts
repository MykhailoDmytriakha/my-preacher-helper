import { liveNodeIds, readPlanText } from '@/utils/planTextStorage';
import { applyPromotedPlanText, planEditOverDividedCells } from '@/utils/promotedPlanText';
import { findOutlinePointLocation } from '@/utils/subPoints';

import { equalValues, object, own, readField, writeField } from './fieldValues';

import type { ConflictDetail, DataCommand, DocumentData, FieldChange, FieldValue } from './types';
import type { Sermon } from '@/models/models';

type CapturedPlan = { before: DocumentData | null; after: DocumentData | null };
type PlanTextUpdate = Extract<DataCommand, { kind: 'update' }>;
export type PlanSubpointTransfer = { pointId: string; subPointId: string; openingText: string; parentOpeningText: string };
export type PlanTextEvidence = Pick<PlanTextUpdate, 'observedPlanTextRemoval' | 'observedPlanTextDiscard'
  | 'observedPlanTextRestore' | 'planSubpointTransfer'>;

const asSermon = (value: DocumentData | null) => value as unknown as Sermon | null;

export function withPromotedPlanText(previous: DocumentData, candidate: DocumentData): DocumentData | undefined {
  if (equalValues(previous.outline, candidate.outline)) return;
  const updated = applyPromotedPlanText((previous as unknown as Sermon), candidate as unknown as Sermon) as unknown as DocumentData;
  return updated === candidate ? undefined : updated;
}

/** An exact provisional split is locally visible but is not an authored plan edit. */
export function withoutDerivedPromotedPlanText(ancestor: DocumentData, draft: DocumentData, observed = ancestor): DocumentData {
  if (equalValues(observed.planText, draft.planText)) return draft;
  const projected = withPromotedPlanText(observed, { ...draft, planText: observed.planText });
  return projected && equalValues(projected.planText, draft.planText)
    ? writeField(draft, ['planText'], readField(ancestor, ['planText'])) : draft;
}

export function omitDerivedPlanText(command: PlanTextUpdate, previous: DocumentData | null, draft: DocumentData | null): PlanTextUpdate {
  return previous && draft && command.changes.some(change => change.path[0] === 'outline')
    && withoutDerivedPromotedPlanText(previous, draft) !== draft
    ? { ...command, changes: command.changes.filter(change => change.path[0] !== 'planText') } : command;
}

/** A merge uses the newest words and the merged outline, once the placement is certain. */
export function projectMergedPromotedPlanText(merged: { value: FieldValue; conflicts: ConflictDetail[] }, stored: DocumentData) {
  if (!merged.value.exists || !object(merged.value.value) || merged.conflicts.some(conflict => conflict.path[0] === 'outline')) return merged;
  const value = withPromotedPlanText(stored, merged.value.value);
  return value ? { ...merged, value: { exists: true, value } } : merged;
}

/** The same edit over the cells a promotion divided, when the stored plan is that division of what the edit saw. */
export function planTextChangeOverDividedCells({ before, after }: Pick<FieldChange, 'before' | 'after'>, stored: DocumentData) {
  const cells = (side: FieldValue) => side.exists ? side.value : {};
  const opening = cells(before), proposed = cells(after);
  if (!object(opening) || !object(proposed)) return;
  const restated = planEditOverDividedCells(stored as unknown as Sermon, opening as Record<string, string>, proposed as Record<string, string>);
  return restated && { joined: restated.joined, before: { exists: true, value: restated.before }, after: { exists: true, value: restated.after } };
}

const hasSubpoint = (document: DocumentData, { pointId, subPointId }: PlanSubpointTransfer) =>
  Boolean(findOutlinePointLocation(asSermon(document)?.outline, pointId)?.outlinePoint.subPoints?.some(child => child.id === subPointId));

/** A transfer cannot consume a moved child or append a copy of text the user did not see. */
export function planSubpointTransferConflicts(command: PlanTextUpdate, previous: DocumentData, candidate: DocumentData): ConflictDetail[] {
  const transfer = command.planSubpointTransfer;
  if (!transfer) return [];
  if (!hasSubpoint(previous, transfer) || liveNodeIds(asSermon(candidate)?.outline).has(transfer.subPointId)) {
    const outline = command.changes.find(change => change.path[0] === 'outline')!;
    return [{ path: outline.path, base: outline.before, mine: outline.after, theirs: readField(previous, ['outline']) }];
  }
  const actual = readPlanText(asSermon(previous));
  const authored = command.changes.find(change => change.path[0] === 'planText')?.after.value;
  return [[transfer.pointId, transfer.parentOpeningText], [transfer.subPointId, transfer.openingText]].flatMap(([id, opening]) => {
    const stored = actual[id] ?? '';
    if (stored === opening) return [];
    const proposed = id === transfer.subPointId ? { exists: true, value: '' }
      : object(authored) ? readField(authored, [id]) : { exists: true, value: opening };
    return [{ path: ['planText', id], base: { exists: true, value: opening },
      mine: proposed, theirs: { exists: true, value: stored } }];
  });
}

/** Attach only the words that the removal actually knew about at capture. */
function observedPlanTextRemoval({ before, after }: CapturedPlan): Record<string, string> | undefined {
  const remaining = liveNodeIds(asSermon(after)?.outline);
  const removed = [...liveNodeIds(asSermon(before)?.outline)].filter(id => !remaining.has(id));
  if (!removed.length) return undefined;
  const text = readPlanText(asSermon(before));
  return Object.fromEntries(removed.map(id => [id, own(text, id) ? text[id] : '']));
}

/** An explicit discard owns a single shown copy while its point remains absent. */
function observedPlanTextDiscard({ before, after }: CapturedPlan): Record<string, string> | undefined {
  if (!before || !after || !object(after.planText)) return undefined;
  const planText = after.planText;
  const live = liveNodeIds(asSermon(before)?.outline);
  const text = readPlanText(asSermon(before));
  const evidence = Object.fromEntries(Object.entries(text)
    .filter(([id, body]) => body !== '' && !live.has(id) && own(planText, id) && planText[id] === ''));
  return Object.keys(evidence).length ? evidence : undefined;
}

export function stalePlanTextDiscards(
  previous: DocumentData, candidate: DocumentData, evidence: Record<string, string>,
): ConflictDetail[] {
  const wasLive = liveNodeIds(asSermon(previous)?.outline);
  const nowLive = liveNodeIds(asSermon(candidate)?.outline);
  const stored = readPlanText(asSermon(previous));
  return Object.entries(evidence).flatMap(([id, text]) => {
    const body = own(stored, id) ? stored[id] : undefined;
    if (!wasLive.has(id) && !nowLive.has(id) && (body === undefined || body === '' || body === text)) return [];
    return [{ path: ['planText', id], base: { exists: true, value: text }, mine: { exists: true, value: '' },
      theirs: body === undefined ? { exists: false } : { exists: true, value: body } }];
  });
}

function removedPlanWords(previous: DocumentData, candidate: DocumentData, evidence: Record<string, string>): [string, string][] {
  const wasLive = liveNodeIds(asSermon(previous)?.outline);
  const nowLive = liveNodeIds(asSermon(candidate)?.outline);
  const wasText = readPlanText(asSermon(previous));
  return Object.entries(evidence).filter(([id, text]) => text !== '' && wasLive.has(id) && !nowLive.has(id)
    && own(wasText, id) && wasText[id] === text);
}

/** The merged outline and exact observed words must both match before a retirement can land. */
export function retireObservedPlanText(previous: DocumentData, candidate: DocumentData, evidence: Record<string, string>): void {
  const nowText = readPlanText(asSermon(candidate));
  const retired = removedPlanWords(previous, candidate, evidence).filter(([id, text]) => own(nowText, id) && nowText[id] === text);
  if (!retired.length) return;
  // A blank overlays the same node in legacy plan/draft cells as well.
  candidate.planText = {
    ...(object(candidate.planText) ? candidate.planText : {}),
    ...Object.fromEntries(retired.map(([id]) => [id, ''])),
  };
}

/** Record retirement only if the command removed a live node, with the observed words, and left its cell blank. */
export function acceptedPlanTextRetirements(previous: DocumentData, saved: DocumentData, command?: DataCommand): [string, string][] {
  if (command?.kind !== 'update' || !command.observedPlanTextRemoval) return [];
  const after = readPlanText(asSermon(saved));
  return removedPlanWords(previous, saved, command.observedPlanTextRemoval).filter(([id]) => after[id] === '');
}

function newlyRestoredWords(before: DocumentData | null, after: DocumentData | null, words: Record<string, string>,
  keep: (id: string, text: string) => boolean): [string, string][] {
  const wasLive = liveNodeIds(asSermon(before)?.outline);
  const nowLive = liveNodeIds(asSermon(after)?.outline);
  return Object.entries(words).filter(([id, text]) => text !== '' && !wasLive.has(id) && nowLive.has(id) && keep(id, text));
}

/** The local copy can still have the old words when the person presses Undo. */
export function captureStandingPlanTextRestore({ before, after }: CapturedPlan, words: Record<string, string>, revision: number):
  PlanTextEvidence['observedPlanTextRestore'] {
  const text = readPlanText(asSermon(before));
  const restores = newlyRestoredWords(before, after, words, (id, body) => own(text, id) && text[id] === body);
  return restores.length ? { words: Object.fromEntries(restores), revision } : undefined;
}

/** Only fill cells retired by the time Undo arrives, as part of putting their nodes back. */
export function restoreRetiredPlanText(previous: DocumentData, candidate: DocumentData, words: Record<string, string>): void {
  const prior = readPlanText(asSermon(previous));
  const current = readPlanText(asSermon(candidate));
  const restoring = newlyRestoredWords(previous, candidate, words, id => prior[id] === '' && current[id] === '');
  if (restoring.length) candidate.planText = {
    ...(object(candidate.planText) ? candidate.planText : {}), ...Object.fromEntries(restoring),
  };
}

/** Order is unknown for an unseen edit delivered after retirement. Keep it under the missing ID. */
export function preserveUnorderedPlanText(change: FieldChange, previous: DocumentData, candidate: DocumentData,
  removal?: PlanTextEvidence['observedPlanTextRemoval']): FieldChange {
  if ((change.before.exists && !object(change.before.value)) || !object(change.after.value)) return change;
  const wasLive = liveNodeIds(asSermon(previous)?.outline);
  const nowLive = liveNodeIds(asSermon(candidate)?.outline);
  const before = object(change.before.value) ? { ...change.before.value } : {};
  const after = { ...change.after.value };
  let adjusted = false;
  const stored = object(previous.planText) ? previous.planText : {};
  for (const id of new Set([...Object.keys(before), ...Object.keys(after)])) {
    if (nowLive.has(id)) continue;
    if (removal && own(removal, id) && wasLive.has(id)) {
      // One editor can submit its earlier local text and its later removal in the same update.
      // Leave this cell to the observed removal, preserving any different server text.
      if (own(before, id)) after[id] = before[id];
      else delete after[id];
      adjusted = true;
    } else if (own(stored, id) && own(before, id) && !own(after, id)) {
      // An older manual-plan client may send a follow-up cleanup with no text decision.
      after[id] = before[id];
      adjusted = true;
    } else if (!wasLive.has(id) && typeof after[id] === 'string' && after[id] !== ''
      && after[id] !== before[id] && own(stored, id) && stored[id] === '') {
      before[id] = '';
      adjusted = true;
    }
  }
  if (!adjusted) return change;
  return { ...change,
    before: change.before.exists || Object.keys(before).length ? { exists: true, value: before } : { exists: false },
    after: change.before.exists || Object.keys(after).length ? { exists: true, value: after } : { exists: false },
  };
}

/** Freeze the evidence with the action, before an earlier queued write can be collected. */
export function capturePlanTextEvidence(captured: CapturedPlan): PlanTextEvidence {
  const { before, after } = captured;
  const removal = !equalValues(before?.outline, after?.outline) ? observedPlanTextRemoval(captured) : undefined;
  const discard = !equalValues(before?.planText, after?.planText) ? observedPlanTextDiscard(captured) : undefined;
  return {
    ...(removal ? { observedPlanTextRemoval: removal } : {}),
    ...(discard ? { observedPlanTextDiscard: discard } : {}),
  };
}

/** Enrich the current command without changing the frozen draft used for ACK projection. */
export function withPlanTextEvidence(command: DataCommand, evidence: PlanTextEvidence): DataCommand {
  if (command.kind !== 'update' || command.resource.collection !== 'sermons') return command;
  const outline = command.changes.find(change => change.path[0] === 'outline');
  const removal = outline ? evidence.observedPlanTextRemoval : undefined;
  const restore = outline && evidence.observedPlanTextRestore;
  const restoration = outline && restore ? newlyRestoredWords({ outline: outline.before.value ?? null },
    { outline: outline.after.value ?? null }, restore.words, () => true) : [];
  const next = command.changes.find(change => change.path[0] === 'planText')?.after.value;
  const discard = evidence.observedPlanTextDiscard && object(next)
    ? Object.entries(evidence.observedPlanTextDiscard).filter(([id]) => own(next, id) && next[id] === '') : [];
  return {
    ...command,
    ...(removal ? { observedPlanTextRemoval: removal } : {}),
    ...(restore && restoration.length ? {
      observedPlanTextRestore: { ...restore, words: Object.fromEntries(restoration) },
    } : {}),
    ...(removal && evidence.planSubpointTransfer ? { planSubpointTransfer: evidence.planSubpointTransfer } : {}),
    ...(discard.length ? { observedPlanTextDiscard: Object.fromEntries(discard) } : {}),
  };
}
