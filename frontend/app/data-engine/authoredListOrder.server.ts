import { createHash } from 'node:crypto';

import { AUTHORED_LIST_PROJECTION, AUTHORED_LIST_REVIEW, isAuthoredStringList } from './authoredStringList';
import { documentFieldChange, documentFieldPath, replaceOrderedDocumentField, SERMON_REPEATED_WORDS as repeated } from './documentFieldAction';
import { repeatedWordsObservation, repeatedWordsRevision } from './documentFieldOrder.server';
import { equalValues, readField } from './fieldValues';
import { nextRowLists, planHardQuestionList, readRowLists } from './hardQuestionListOrder.server';
import { readRowDetailProof } from './rowDetailOrder.server';
import { existingRowFields, isRowChange, replaceExistingRowField, rowConflictPath, rowConflictValue } from './rowFieldAction';
import { isSingleServiceStepScripture, SERVICE_ORDER_STEP_SCRIPTURE_LIST as scriptureList, SERVICE_ORDER_STEP_SCRIPTURE_POLICY as scripturePolicy } from './serviceOrderStepAction';
import { readServiceStepScriptureObservations } from './serviceOrderStepScripture.server';

import type { ActionTime } from './actionClock';
import type { DiscardedItem, MembershipWrite } from './hardQuestionListOrder.server';
import type { ConflictDetail, DataCommand, DocumentData, FieldValue, ResourceSnapshot } from './types';

/**
 * LISTS TYPED AS ONE LINE: the repeated words of a sermon and the Scripture of a service step. The last action about an item decides whether the line
 * has it (`planHardQuestionList`), and of two words written over the same one only the later stays.
 */
const PROOFS = 'authoredLists';
const WORDS = '';
const listId = (rowId: string | undefined) => createHash('sha256').update(JSON.stringify(rowId ?? WORDS)).digest('base64url');

type Update = Extract<DataCommand, { kind: 'update' }>;
type Observation = { time: ActionTime | null; observedRevision: number; predecessorOperationId?: string };
type ListEdit = { rowId?: string; path: string[]; base: FieldValue; mine: FieldValue; theirs: FieldValue; observation?: Observation; reviewed?: true };
export type DiscardedListAddition = DiscardedItem & { path: string[] };

const listValue = (field: FieldValue | undefined) => field?.exists && isAuthoredStringList(field.value) ? field.value : [];
/** A word typed twice is the same word. */
const unique = (field: FieldValue): FieldValue => ({ exists: true, value: [...new Set(listValue(field))] });

function scriptureEdits(command: Update, current: ResourceSnapshot, serverMs: number): ListEdit[] {
  const change = command.changes.find(item => isRowChange(item, scriptureList));
  if (!change) return [];
  const previous = existingRowFields(change.before.value, scriptureList), proposed = existingRowFields(change.after.value, scriptureList);
  const stored = existingRowFields(current.value?.steps, scriptureList);
  const observations = readServiceStepScriptureObservations(command, current.metadata!.revision, serverMs);
  const reviewed = Array.isArray(command.serviceOrderStepScriptureActions?.reviewed);
  return [...previous].flatMap(([rowId, before]) => {
    const after = proposed.get(rowId), theirs = stored.get(rowId);
    if (!before || !after || !theirs || equalValues(before, after)) return [];
    return [{ rowId, path: rowConflictPath(rowId, scriptureList),
      base: rowConflictValue(before), mine: rowConflictValue(after), theirs: rowConflictValue(theirs),
      observation: observations.get(rowId),
      ...(reviewed && observations.get(rowId) && { reviewed: true as const }),
    }];
  });
}

function listEdits(command: Update, current: ResourceSnapshot, serverMs: number): ListEdit[] {
  if (command.resource.collection === 'serviceOrders') return scriptureEdits(command, current, serverMs);
  if (command.resource.collection !== 'sermons' || !current.value) return [];
  const change = documentFieldChange(command.changes, repeated);
  if (!change) return [];
  const observation = repeatedWordsObservation(command, change, current.metadata!.revision, serverMs);
  return [{ path: change.path, base: change.before, mine: change.after,
    theirs: readField(current.value, documentFieldPath(repeated)), observation }];
}

/** Before these lists had a record of their items, the server could know since when the whole line stands as it is. Otherwise nothing is known. */
function untrackedSince({ rowId, theirs }: Pick<ListEdit, 'rowId' | 'theirs'>, raw: unknown, current: ResourceSnapshot): number {
  const { revision } = current.metadata!;
  if (rowId === undefined) return repeatedWordsRevision(raw, current) ?? revision;
  const line = listValue(theirs);
  return (isSingleServiceStepScripture(line) && readRowDetailProof(raw, scripturePolicy, 'scriptureRefs', rowId, rowId, line, undefined, revision)?.revision) || revision;
}

/** The same edit, made on the line the server has now. */
function onSavedLine(command: Update, { rowId, theirs }: ListEdit, next: FieldValue): Update {
  if (rowId === undefined) return { ...command, changes: replaceOrderedDocumentField(command.changes, repeated, theirs, next) };
  const line = (rows: FieldValue, value: FieldValue) => ({ ...rows, value: replaceExistingRowField(rows.value, rowId, listValue(value), scriptureList) });
  return { ...command, changes: command.changes.map(change => isRowChange(change, scriptureList)
    ? { ...change, before: line(change.before, theirs), after: line(change.after, next) } : change) };
}

export function orderAuthoredLists(command: DataCommand, current: ResourceSnapshot, raw: unknown, serverMs: number) {
  const uncertain: ConflictDetail[] = [], rejectedChoices: ConflictDetail[] = [], discarded: DiscardedListAddition[] = [];
  const resolved = new Set<string>(), writes = new Map<string, MembershipWrite>();
  const order = () => ({ command, uncertain, rejectedChoices, discarded, resolved, writes });
  if (command.kind !== 'update' || !current.metadata || current.metadata.deleted
    || command.generation !== current.metadata.generation) return order();
  const { revision } = current.metadata;
  for (const edit of listEdits(command, current, serverMs)) {
    const { observation, base, mine, theirs, path } = edit, id = listId(edit.rowId);
    if (observation) writes.set(id, { time: observation.time, predecessorOperationId: observation.predecessorOperationId });
    // Explicit grouped choices are checked against their reviewed opening by the step policy.
    if (edit.reviewed) continue;
    // An older page that replaced words in the very line the server has is judged by that line (`tracksOpeningReturns`, `needsLegacyRowDetailOpeningReview`).
    if (!observation && equalValues(base, theirs) && listValue(base).some(item => !listValue(mine).includes(item))) continue;
    const before = unique(base), after = unique(mine);
    if (equalValues(before, after) && !equalValues(base, theirs)) {
      // Only a word typed twice: the line of the other device has it already.
      command = onSavedLine(command as Update, edit, theirs);
      resolved.add(edit.rowId ?? WORDS);
      continue;
    }
    const record = readRowLists(raw, PROOFS, revision, untrackedSince(edit, raw, current)).of(id);
    const plan = equalValues(before, after) ? undefined : planHardQuestionList({ path, before, after }, unique(theirs), record, revision,
      observation && { ...observation, before, after }, { replaces: true });
    // A line of words that only changed its order is merged as a list, never kept or replaced as a whole.
    if (plan || (observation && edit.rowId === undefined)) resolved.add(edit.rowId ?? WORDS);
    if (!plan) continue;
    if ('review' in plan) {
      uncertain.push({ path, code: AUTHORED_LIST_REVIEW, base, mine, theirs });
      continue;
    }
    writes.set(id, { ...writes.get(id), time: observation?.time ?? null, reaffirmed: plan.reaffirmed, replacement: plan.replacement, settled: plan.settled });
    const value: FieldValue = { exists: true, value: listValue(plan.value) };
    if (equalValues(base, theirs) && equalValues(value, after)) continue;
    command = onSavedLine(command as Update, edit, value);
    if (!plan.discarded.length) continue;
    discarded.push(...plan.discarded.map(item => ({ path, ...item })));
    // A separate conflict may block the whole write. Show the line as it would be saved instead of replaying the old one.
    rejectedChoices.push({ path, code: AUTHORED_LIST_PROJECTION, base, mine: value, theirs });
  }
  return order();
}

type Line = Pick<ListEdit, 'rowId' | 'theirs'>;
function storedLines({ collection }: ResourceSnapshot['resource'], data: DocumentData): Line[] {
  if (collection === 'sermons') return [{ theirs: readField(data, documentFieldPath(repeated)) }];
  return [...existingRowFields(data.steps, scriptureList)].flatMap(([rowId, list]) => list ? [{ rowId, theirs: rowConflictValue(list) }] : []);
}

/** `current` is the document this write found, `raw` the same with its evidence. */
export function metadataAfterAuthoredLists(snapshot: ResourceSnapshot, raw: Record<string, unknown> | undefined, current: ResourceSnapshot | undefined,
  writes?: ReadonlyMap<string, MembershipWrite>) {
  const { metadata, value } = snapshot, previous = raw?._dataEngine, { collection } = snapshot.resource;
  if (!metadata || !value || (collection !== 'sermons' && collection !== 'serviceOrders')
    || !current?.value || current.metadata?.generation !== metadata.generation) return metadata;
  const opening = storedLines(snapshot.resource, current.value), before = new Map(opening.map(line => [line.rowId, line]));
  const lists = storedLines(snapshot.resource, value).flatMap(({ rowId, theirs }) => {
    const earlier = before.get(rowId), id = listId(rowId);
    return earlier ? [{ id, before: unique(earlier.theirs), after: unique(theirs), write: writes?.get(id), since: untrackedSince(earlier, previous, current) }] : [];
  });
  return nextRowLists(metadata, value, previous, PROOFS, current.metadata.revision, lists,
    Math.max(1, ...opening.map(line => untrackedSince(line, previous, current))));
}
