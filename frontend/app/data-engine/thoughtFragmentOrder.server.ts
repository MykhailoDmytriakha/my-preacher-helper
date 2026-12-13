import { documentProofHeadroom } from './documentProofBudget.server';
import { equalValues, object } from './fieldValues';
import { nextRowLists, planHardQuestionList, readRowLists, type MembershipConfirmation } from './hardQuestionListOrder.server';
import { matchesRowDetailBirth } from './rowDetailAction';
import { existingRowField, existingRowFields, isRowChange, proofRevision, replaceExistingRowField } from './rowFieldAction';
import { readRowObservation } from './rowFieldOrder.server';
import { THOUGHT_FRAGMENTS_POLICY as policy } from './thoughtFragmentAction';

import type { ActionTime } from './actionClock';
import type { DataCommand, FieldValue, ResourceSnapshot } from './types';

const target = policy.target('keyFragments');
const asList = (value: string[] | undefined): FieldValue => ({ exists: true, value: value ?? [] });
type FragmentWrite = { time: ActionTime | null; reaffirmed: MembershipConfirmation[]; predecessorOperationId?: string };

/**
 * The last action about a fragment decides whether it is marked, by the rule that keeps the lists of the hard questions (`planHardQuestionList`).
 * Nobody is asked: where the order is not known the fragment stays, because one mark too many is taken off with a click and a lost one is not seen.
 */
export function orderThoughtFragments(command: DataCommand, current: ResourceSnapshot, raw: unknown, serverMs: number) {
  const writes = new Map<string, FragmentWrite>(), { metadata, value: saved } = current;
  const change = command.kind === 'update' && command.resource.collection === policy.collection ? command.changes.find(item => isRowChange(item, target)) : undefined;
  if (command.kind !== 'update' || !change || !saved || !metadata || metadata.deleted || command.generation !== metadata.generation) return { command, writes };
  const submitted = new Map((Array.isArray(command.thoughtFragmentActions) ? command.thoughtFragmentActions : []).flatMap(action => {
    const stamp = readRowObservation(command, action, target, serverMs, { allowUnclocked: true });
    return stamp && stamp.observedRevision <= metadata.revision && matchesRowDetailBirth(command.changes, action, policy.birth)
      ? [[stamp.rowId, { ...stamp, predecessorOperationId: action.predecessorOperationId }]] as const : [];
  }));
  const proofs = readRowLists(raw, policy.proofs, metadata.revision), requested = existingRowFields(change.after.value, target);
  let ordered = change;
  for (const [id, before] of existingRowFields(change.before.value, target)) {
    const after = requested.get(id), live = existingRowField(saved.thoughts, id, target), born = existingRowField(saved.thoughts, id, policy.birth);
    if (!before || !after || !live || !born || equalValues(before, after) || !matchesRowDetailBirth(command.changes, { rowId: id, rowCreatedAt: born }, policy.birth)) continue;
    const stamp = submitted.get(id), list = { path: ['thoughts', 'id:' + id, 'keyFragments'], before: asList(before), after: asList(after) };
    const plan = planHardQuestionList(list, asList(live), proofs.of(id, born), metadata.revision, stamp && { ...stamp, ...list }, undefined, true);
    if (!plan || 'review' in plan) continue;
    if (stamp) writes.set(id, { time: stamp.time, reaffirmed: plan.reaffirmed, predecessorOperationId: stamp.predecessorOperationId });
    const marked = Array.isArray(plan.value.value) ? plan.value.value as string[] : [];
    ordered = { ...ordered, before: { ...ordered.before, value: replaceExistingRowField(ordered.before.value, id, live, target) },
      after: { ...ordered.after, value: replaceExistingRowField(ordered.after.value, id, marked, target) } };
  }
  return { command: ordered === change ? command : { ...command, changes: command.changes.map(item => item === change ? ordered : item) }, writes };
}

export function metadataAfterThoughtFragments(snapshot: ResourceSnapshot, raw: Record<string, unknown> | undefined, writes?: ReadonlyMap<string, FragmentWrite>) {
  const { metadata, value } = snapshot, previous = raw?._dataEngine;
  if (snapshot.resource.collection !== policy.collection || !metadata || !value || !raw || !object(previous)
    || previous.generation !== metadata.generation || !proofRevision(previous.revision)) return metadata;
  const lists = [...existingRowFields(value.thoughts, target)].flatMap(([id, after]) => {
    const born = existingRowField(value.thoughts, id, policy.birth), before = existingRowField(raw.thoughts, id, target);
    return born && before && after && (before.length || after.length) && existingRowField(raw.thoughts, id, policy.birth) === born
      ? [{ id, born, before: asList(before), after: asList(after), write: writes?.get(id) }] : [];
  });
  const recorded = nextRowLists(metadata, previous, policy.proofs, previous.revision, lists);
  // Without room the record starts again: a fragment of unknown order stays.
  return documentProofHeadroom(value, recorded) >= 0 ? recorded : metadata;
}
