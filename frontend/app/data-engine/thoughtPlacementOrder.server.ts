import { mergeSections } from '@/utils/mergeSections';
import { applyScopedThoughtPlacement, completeStoredThoughtPlacement } from '@/utils/thoughtOrdering';

import { equalValues, object } from './fieldValues';
import { planCardMoves } from './independentCardMoves.server';
import { prepareOutlinePlacementRepair } from './outlinePlacementRepair';
import { mergeFields } from './protocol';
import { orderRowDetails, wasRepairedFrom } from './rowDetailOrder.server';
import { replaceExistingRowField } from './rowFieldAction';
import { rebaseThoughtBoardRepair } from './thoughtBoardRepair';
import { repairThoughtDestinations } from './thoughtDestinationRepair.server';
import { alignThoughtPlacementRepresentation, isThoughtLocation, projectThoughtMoveFields, THOUGHT_PLACEMENT_POLICY, thoughtPlacementConflictId } from './thoughtPlacementAction';

import type { ConflictDetail, DataCommand, DocumentData, FieldChange, FieldValue, Json, ResourceSnapshot } from './types';
import type { Sermon, ThoughtsBySection } from '@/models/models';

type Decision = { rowId: string; incomingWins: boolean };

function thought(rows: unknown, id: string): DocumentData | undefined {
  if (!Array.isArray(rows)) return;
  const row = rows.find(value => object(value) && value.id === id);
  return object(row) ? row : undefined;
}

function alignThoughtMove(original: FieldChange, ordered: FieldChange, live: DocumentData, decisions: readonly Decision[]): FieldChange {
  const byId = new Map(decisions.map(decision => [decision.rowId, decision]));
  const align = (side: FieldValue, after: boolean): FieldValue => {
    if (!Array.isArray(side.value)) return side;
    return { ...side, value: side.value.map(row => {
      const id = object(row) && typeof row.id === 'string' ? row.id : undefined;
      const decision = id ? byId.get(id) : undefined;
      if (!object(row) || !id || !decision || (after && decision.incomingWins)) return row;
      const opening = thought(original.before.value, id), target = thought(original.after.value, id), stored = thought(live.thoughts, id);
      return opening && target && stored ? projectThoughtMoveFields(row, opening, target, stored) : row;
    }) };
  };
  return { ...ordered, before: align(ordered.before, false), after: align(ordered.after, true) };
}

function openingBoard(command: Extract<DataCommand, { kind: 'update' }>, live: DocumentData): ThoughtsBySection {
  const opening = { ...live };
  for (const change of command.changes) {
    if (change.path.length !== 1) continue;
    const [key] = change.path;
    if (!['thoughts', 'outline', 'structure', 'thoughtsBySection'].includes(key)) continue;
    if (change.before.exists && change.before.value !== undefined) opening[key] = change.before.value;
    else delete opening[key];
  }
  return completeStoredThoughtPlacement(opening as unknown as Sermon);
}

function alignBoardMove(change: FieldChange, live: DocumentData, decisions: readonly Decision[],
  original: Extract<DataCommand, { kind: 'update' }>): FieldChange {
  const stored = live[change.path[0]];
  const current = object(stored) ? stored as unknown as ThoughtsBySection
    : completeStoredThoughtPlacement(live as unknown as Sermon);
  const align = (side: FieldValue, ids: readonly string[]): FieldValue => object(side.value) && ids.length
    ? { ...side, value: applyScopedThoughtPlacement(side.value as unknown as ThoughtsBySection, current, ids) as unknown as Json }
    : side;
  const ids = decisions.map(decision => decision.rowId);
  const losing = decisions.filter(decision => !decision.incomingWins).map(decision => decision.rowId);
  const after = align(change.after, losing);
  if (change.before.exists || !object(after.value)) return { ...change, before: align(change.before, ids), after };
  const before = applyScopedThoughtPlacement(openingBoard(original, live), current, ids);
  if (object(stored)) return { ...change, before: { exists: true, value: before as unknown as Json }, after };
  // When this alias was never stored, its virtual opening still distinguishes an independent
  // move in this Save from a section that changed elsewhere while it was offline.
  const merged = mergeSections(after.value as unknown as ThoughtsBySection, current, before);
  return { ...change, after: { ...after, value: merged as unknown as Json } };
}

/** Leave the disputed pair untouched while the planner checks the rest of the command. */
function withoutDisputedLocations(command: DataCommand, conflicts: readonly ConflictDetail[]): DataCommand {
  if (command.kind !== 'update' || !conflicts.length) return command;
  const target = THOUGHT_PLACEMENT_POLICY.target('outlineLocation');
  const align = (side: FieldValue): FieldValue => {
    let value = side.value;
    for (const conflict of conflicts) {
      const id = thoughtPlacementConflictId(conflict.path);
      if (id && conflict.theirs.exists && isThoughtLocation(conflict.theirs.value)) {
        value = replaceExistingRowField(value, id, conflict.theirs.value, target);
      }
    }
    return { ...side, value };
  };
  return { ...command, changes: command.changes.map(change => change.path.length === 1 && change.path[0] === target.field
    ? { ...change, before: align(change.before), after: align(change.after) } : change) };
}

const isList = (value: unknown): value is string[] => Array.isArray(value) && value.every(id => typeof id === 'string');
/**
 * Two moves kept a card under the same node, and nothing says which was later. The lists can look untouched, because the other device put the card
 * back where this Save found it: the person compares the two orders, or that return would be lost without a word.
 */
function unorderedCards({ path, before, after }: FieldChange, live: DocumentData, cards: readonly string[]): ConflictDetail[] {
  const board = live[path[0]];
  if (path.length !== 1 || (path[0] !== 'structure' && path[0] !== 'thoughtsBySection') || !object(before.value) || !object(after.value) || !object(board)) return [];
  const opening = before.value, proposed = after.value;
  return Object.keys(proposed).flatMap(section => {
    const [was, mine, theirs] = [opening[section], proposed[section], board[section]];
    if (!isList(was) || !isList(mine) || !isList(theirs)) return [];
    const shared = new Set(was.filter(id => mine.includes(id)));
    const reordered = !equalValues(was.filter(id => shared.has(id)), mine.filter(id => shared.has(id)));
    return reordered && !equalValues(mine, theirs) && cards.some(id => shared.has(id))
      ? [{ path: [path[0], section], base: { exists: true, value: was }, mine: { exists: true, value: mine }, theirs: { exists: true, value: theirs } }] : [];
  });
}

/** Move-related board order follows the winning assignment, while other rows and words still merge normally. */
export function orderThoughtPlacement(command: DataCommand, current: ResourceSnapshot, raw: unknown, serverMs: number,
  authoredCommand = command) {
  const boardRepair = command.kind === 'update' && command.resource.collection === 'sermons' && command.thoughtBoardRepair
    && current.value && command.generation === (current.metadata?.generation ?? null)
    ? rebaseThoughtBoardRepair(command.changes, command.thoughtBoardRepair, current.value, mergeFields) : undefined;
  const incoming = boardRepair && command.kind === 'update' ? { ...command, changes: boardRepair.changes } : command;
  const { command: prepared, repairs, uncertain } = prepareOutlinePlacementRepair(incoming, current, authoredCommand,
    (row, here, source) => wasRepairedFrom(raw, THOUGHT_PLACEMENT_POLICY, 'outlineLocation', row.id, row.date, here, source, current.metadata?.revision ?? 0));
  const positioned = repairThoughtDestinations(prepared, current, raw, serverMs);
  const rowOrder = orderRowDetails(positioned, current, raw, serverMs, THOUGHT_PLACEMENT_POLICY);
  const order = { ...rowOrder, uncertain: [...rowOrder.uncertain, ...uncertain, ...boardRepair?.conflicts ?? []] };
  const normalized = alignThoughtPlacementRepresentation(withoutDisputedLocations(order.command, order.uncertain), current);
  const unordered = (order.fields.get('outlineLocation') ?? []).flatMap(plan => plan.ambiguousSameValue && plan.sameValueWithoutOrder ? [plan.sameValueWithoutOrder] : []);
  if (unordered.length && normalized.kind === 'update' && current.value) {
    order.uncertain.push(...normalized.changes.flatMap(change => unorderedCards(change, current.value!, unordered)));
  }
  const decisions = (order.fields.get('outlineLocation') ?? []).flatMap(({ displaced, stamp, uncertain, rebasedRepair, supersededSameValue, laterSameValue }): Decision[] => {
    if (rebasedRepair) return [{ rowId: rebasedRepair, incomingWins: true }];
    // Both moves kept the card under the same node. Only its place among the cards differs, and that follows the later one.
    if (supersededSameValue) return [{ rowId: supersededSameValue, incomingWins: false }];
    if (laterSameValue) return [{ rowId: laterSameValue, incomingWins: true }];
    if (displaced) return [{ rowId: displaced.rowId, incomingWins: Boolean(stamp) }];
    const disputed = uncertain && thoughtPlacementConflictId(uncertain.path);
    return disputed ? [{ rowId: disputed, incomingWins: false }] : [];
  });
  const moves = order.fields.get('outlineLocation') ?? [];
  if (normalized.kind === 'update' && !decisions.length && !order.uncertain.length && moves.length === 1 && moves[0].stamp) {
    const cards = planCardMoves(normalized, current, raw, moves[0].stamp);
    if (cards) return { ...order, ...cards, repairs };
  }
  if (normalized.kind !== 'update' || positioned.kind !== 'update' || !current.value || !decisions.length) return { ...order, command: normalized, repairs };
  const one = moves.length === 1 && !order.uncertain.length ? moves[0] : undefined;
  const repeated = one?.laterSameValue ? one.stamp : one?.supersededAction;
  const displacedCard = repeated
    ? planCardMoves(positioned, current, raw, repeated, Boolean(one?.laterSameValue))?.displacedCard : undefined;
  const live = current.value;
  const opening = positioned.changes.find(change => change.path.length === 1 && change.path[0] === 'thoughts');
  const changes = normalized.changes.map(change => {
    if (change.path.length !== 1) return change;
    if (change.path[0] === 'thoughts' && opening) return alignThoughtMove(opening, change, live, decisions);
    if (change.path[0] === 'structure' || change.path[0] === 'thoughtsBySection') return alignBoardMove(change, live, decisions, positioned);
    return change;
  });
  return { ...order, command: { ...normalized, changes }, repairs, displacedCard };
}
