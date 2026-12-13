import { createHash } from 'node:crypto';

import { projectServiceOrderStep, stepGap } from '@/utils/serviceOrderStepPlacement';

import { compareActionTime } from './actionClock';
import { equalValues, object } from './fieldValues';
import { carryRowOrder, matchesRowMoves } from './movedRows';
import { isValidIdentifier } from './protocol';
import { readRowDetailProof } from './rowDetailOrder.server';
import { readThoughtLocation, THOUGHT_PLACEMENT_POLICY, thoughtOutlineDestinations } from './thoughtPlacementAction';

import type { RowDetailAction } from './rowDetailAction';
import type { ThoughtLocation } from './thoughtPlacementAction';
import type { DataCommand, DocumentData, ResourceSnapshot, ServiceOrderStepGap } from './types';

type Update = Extract<DataCommand, { kind: 'update' }>;
type Move = RowDetailAction<ThoughtLocation>;
type BoardProof = { rowId: string; digest: string };
type Row = { id: string };
const isBoardProof = (value: unknown): value is BoardProof => object(value) && isValidIdentifier(value.rowId)
  && typeof value.digest === 'string' && /^[a-zA-Z0-9_-]{43}$/.test(value.digest);
const boardKey = (key: string) => key === 'structure' || key === 'thoughtsBySection';

function rows(board: DocumentData, section: string): Row[] | undefined {
  const ids = board[section];
  if (!Array.isArray(ids) || !ids.every(id => typeof id === 'string') || new Set(ids).size !== ids.length) return;
  return ids.map(id => ({ id }));
}

function gesture(before: Row[], after: Row[], stepId: string) {
  const opening = stepGap(before, stepId), destination = stepGap(after, stepId);
  if (!opening || !destination || !matchesRowMoves(before, after, [{ stepId, opening, destination }])) return;
  return { stepId, destination };
}

/** An edge remains an edge. An interior place must still be the exact gap the person chose. */
function placeAfterFirst(first: Row[], { stepId, destination }: { stepId: string; destination: ServiceOrderStepGap }) {
  const others = first.filter(row => row.id !== stepId);
  const gap = destination.previous === null ? { previous: null, next: others[0]?.id ?? null }
    : destination.next === null ? { previous: others.at(-1)?.id ?? null, next: null } : destination;
  const projected = projectServiceOrderStep(first, stepId, gap);
  return projected && equalValues(stepGap(projected, stepId), gap) ? projected : undefined;
}

function pointRows(thoughts: unknown[], location: ThoughtLocation) {
  const group = new Map<string, string>();
  for (const row of thoughts) {
    if (!object(row) || !equalValues(readThoughtLocation(row), location)) continue;
    if (!isValidIdentifier(row.id) || typeof row.date !== 'string' || group.has(row.id)) return;
    group.set(row.id, row.date);
  }
  return group;
}

/** Only one captured, timed reorder of cards under the same point. The two board aliases must tell the same story. */
export function planIndependentCards(command: Update, current: ResourceSnapshot, raw: unknown, move: Move):
  { command: Update; boardProof?: BoardProof } | undefined {
  const live = current.value, revision = current.metadata?.revision;
  const location = move.before, nodeId = location.subPointId ?? location.outlinePointId;
  if (!live || !revision || !nodeId || !equalValues(location, move.after) || !Array.isArray(live.thoughts)
    || !object(live.structure) || !equalValues(live.structure, live.thoughtsBySection)) return;
  const node = thoughtOutlineDestinations(live.outline).get(nodeId);
  if (!node || !equalValues(node.location, location)) return;
  const { section } = node;
  const boards = command.changes.filter(change => change.path.length === 1 && boardKey(change.path[0]));
  if (boards.length !== 2 || boards[0].path[0] === boards[1].path[0] || !equalValues(boards[0].before, boards[1].before)
    || !equalValues(boards[0].after, boards[1].after)) return;
  const before = boards[0].before.value, after = boards[0].after.value;
  if (!object(before) || !object(after)) return;
  const group = pointRows(live.thoughts, location);
  const opening = rows(before, section), proposed = rows(after, section), stored = rows(live.structure, section);
  if (!opening || !proposed || !stored || !group || group.get(move.rowId) !== move.rowCreatedAt) return;
  const inPoint = ({ id }: Row) => group.has(id);
  const original = opening.filter(inPoint), mine = proposed.filter(inPoint), saved = stored.filter(inPoint);
  if ([original, mine, saved].some(list => list.length !== group.size)) return;
  const frame = (board: DocumentData, list: Row[]) => ({ ...board, [section]: list.map(row => inPoint(row) ? null : row.id) });
  const seen = frame(before, opening);
  if (!equalValues(seen, frame(after, proposed)) || !equalValues(seen, frame(live.structure, stored))) return;
  const incoming = gesture(original, mine, move.rowId);
  if (!incoming) return;

  // The placement proof records the author and time, but not the order of the cards. Bind just one pair of orders.
  const digest = (rowId: string, placed: Row[]) => createHash('sha256').update(JSON.stringify([
    current.metadata?.generation, move.observedRevision, rowId, section, location.outlinePointId, location.subPointId,
    original.map(({ id }) => [id, group.get(id)]), placed.map(row => row.id),
  ])).digest('base64url');
  if (move.observedRevision === revision && equalValues(original, saved)) {
    return { command, boardProof: { rowId: move.rowId, digest: digest(move.rowId, mine) } };
  }
  const previous = object(raw) ? raw.lastCardMove : undefined;
  if (!isBoardProof(previous) || previous.rowId === move.rowId
    || previous.digest !== digest(previous.rowId, saved)) return;
  const born = group.get(previous.rowId);
  if (!born) return;
  const proof = readRowDetailProof(raw, THOUGHT_PLACEMENT_POLICY, 'outlineLocation', previous.rowId, born, location, undefined, revision);
  const prior = gesture(original, saved, previous.rowId);
  if (!prior || !proof?.time || proof.revision !== move.observedRevision + 1 || equalValues(incoming.destination, prior.destination)) return;
  const order = compareActionTime(move.time, proof.time);
  if (!order) return;
  const result = order > 0 ? placeAfterFirst(saved, incoming) : placeAfterFirst(mine, prior);
  // A later gesture can already account for the whole result. Requiring a second
  // visible change here would ask only when the older move arrives last.
  if (!result || (!equalValues(saved, result) && !gesture(saved, result, move.rowId))) return;
  // Take only the named point's slots. All other sections, rows, edits and the words of every card stay on their normal path.
  const next = { ...live.structure, [section]: carryRowOrder(stored, result, new Set(group.keys())).map(row => row.id) };
  const changes = command.changes.map(change => boards.includes(change)
    ? { ...change, before: { exists: true, value: live.structure }, after: { exists: true, value: next } }
    : change);
  return { command: { ...command, changes } };
}

/** Forget the receipt on the next change of board. Independent edits of a title do not alter a position. */
export function metadataAfterCardMoves(snapshot: ResourceSnapshot, raw: Record<string, unknown> | undefined, proof?: BoardProof) {
  const { metadata, value } = snapshot;
  if (!metadata || !value || snapshot.resource.collection !== 'sermons') return metadata;
  if (proof) return { ...metadata, lastCardMove: proof };
  const old = raw?._dataEngine;
  if (!object(old) || old.generation !== metadata.generation || !isBoardProof(old.lastCardMove)
    || !equalValues(raw?.structure, value.structure) || !equalValues(raw?.thoughtsBySection, value.thoughtsBySection)) return metadata;
  return { ...metadata, lastCardMove: { rowId: old.lastCardMove.rowId, digest: old.lastCardMove.digest } };
}
