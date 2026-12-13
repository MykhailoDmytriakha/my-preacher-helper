import { newClientId } from '@/utils/clientId';

import { boundedCapturedActionTime } from './actionClock';
import { equalValues, writeField } from './fieldValues';
import { homileticListPath, homileticLists, homileticTitleCommandChange, homileticTitlePolicy, readHomileticList } from './homileticPlan';
import { homileticMovesInList } from './homileticPlanMoves';
import { matchesRowMoves, restoreRowOpening, stampRowMoves } from './movedRows';
import { knownRowDetailPredecessor } from './rowDetailCapture';
import { boundedRowId, matchesRowAction } from './rowFieldAction';
import { retainedStepOrderChanged } from './serviceOrderStepPlacement';

import type { ActionTime } from './actionClock';
import type { CommitRequest } from './commits';
import type { HomileticMoveActions, HomileticMoveGesture, HomileticPositionReviews, HomileticTitleActions } from './homileticPlan';
import type { ConflictDetail, DocumentData, FieldChange, ResourceSnapshot } from './types';

export function captureHomileticTitles(baseline: ResourceSnapshot, predecessor: CommitRequest | undefined,
  draft: DocumentData | null, captured: ActionTime | null | undefined, records: readonly CommitRequest[]): HomileticTitleActions | undefined {
  if (baseline.resource.collection !== 'sermons' || !baseline.metadata || baseline.metadata.deleted || captured === undefined) return;
  const time = captured === null ? null : boundedCapturedActionTime(captured);
  if (time === undefined) return;
  const opening = predecessor?.value ?? baseline.value;
  const actions: HomileticTitleActions = {};
  const byId = new Map(records.map(record => [record.id, record]));
  for (const list of homileticLists) {
    const before = readHomileticList(opening?.preparation, list), after = readHomileticList(draft?.preparation, list);
    if (!before || !after) continue;
    const original = new Map(before.map(row => [row.id, row.title]));
    const policy = homileticTitlePolicy(list);
    const rows = after.flatMap(row => {
      const earlier = original.get(row.id);
      if (!boundedRowId(row.id) || typeof earlier !== 'string' || typeof row.title !== 'string' || earlier.trim() === row.title.trim()) return [];
      const predecessorOperationId = knownRowDetailPredecessor(predecessor, byId, baseline, policy,
        record => record.homileticTitleActions?.[list]?.find(action => action.rowId === row.id), 'title', row.id, row.id, earlier,
        undefined, value => readHomileticList(value?.preparation, list));
      return [{ rowId: row.id, rowCreatedAt: row.id, before: earlier, after: row.title, time,
        observedRevision: baseline.metadata!.revision, ...(predecessorOperationId && { predecessorOperationId }) }];
    });
    if (rows.length) actions[list] = rows;
  }
  return Object.keys(actions).length ? actions : undefined;
}

export function matchingHomileticTitles(changes: FieldChange[], captured: HomileticTitleActions | undefined): HomileticTitleActions | undefined {
  if (!captured) return;
  const result: HomileticTitleActions = {};
  for (const list of homileticLists) {
    const change = homileticTitleCommandChange(changes, list);
    const target = homileticTitlePolicy(list).target('title');
    const rows = change && captured[list]?.filter(action => matchesRowAction([change], action, target));
    if (rows?.length) result[list] = rows;
  }
  return Object.keys(result).length ? result : undefined;
}

export function captureHomileticMoves(baseline: ResourceSnapshot, predecessor: CommitRequest | undefined, draft: DocumentData | null,
  gestures: readonly HomileticMoveGesture[] | undefined, time: ActionTime | null | undefined, records: readonly CommitRequest[]): HomileticMoveActions | undefined {
  const metadata = baseline.metadata;
  if (baseline.resource.collection !== 'sermons' || !metadata || metadata.deleted || !gestures?.length || time === undefined) return;
  const observed = time === null ? null : boundedCapturedActionTime(time);
  if (observed === undefined) return;
  const opening = predecessor?.value ?? baseline.value;
  const result: HomileticMoveActions = {};
  for (const list of homileticLists) {
    const before = readHomileticList(opening?.preparation, list), after = readHomileticList(draft?.preparation, list);
    if (!before || !after) continue;
    const moves = homileticMovesInList(gestures, list, before, after);
    if (!matchesRowMoves(before, after, moves)) continue;
    result[list] = stampRowMoves(moves, { baseline, predecessor, records, time: observed, newQueueId: newClientId },
      { rows: value => readHomileticList(value?.preparation, list), moves: request => request.homileticMoveActions?.[list] });
  }
  return Object.keys(result).length ? result : undefined;
}

export function matchingHomileticMoves(changes: FieldChange[], captured: HomileticMoveActions | undefined): HomileticMoveActions | undefined {
  if (!captured) return;
  const result: HomileticMoveActions = {};
  for (const list of homileticLists) {
    const change = homileticTitleCommandChange(changes, list), actions = captured[list];
    if (change && actions && matchesRowMoves(change.before.value, change.after.value, actions)) result[list] = actions;
  }
  return Object.keys(result).length ? result : undefined;
}

/** This Save carries the server's own evidence for the disputed words or places of the list. */
export function isCapturedHomileticConflict({ path, base, mine }: ConflictDetail, record: CommitRequest): boolean {
  return homileticLists.some(list => {
    const at = homileticListPath(list);
    if (!at.every((part, index) => path[index] === part)) return false;
    if (path.length === at.length) return Boolean(record.homileticMoveActions?.[list]?.length);
    const [row, leaf, ...deeper] = path.slice(at.length);
    return leaf === 'title' && !deeper.length && Boolean(record.homileticTitleActions?.[list]?.some(action =>
      row === 'id:' + action.rowId && equalValues(base.value, action.before) && equalValues(mine.value, action.after)));
  });
}

/** A preceding ACK can already look like this Save. Retain the actual opening of its authored rows. */
export function restoreHomileticOpenings(source: ResourceSnapshot, record: CommitRequest): ResourceSnapshot {
  if (record.sequence !== 0 || !source.value || source.metadata?.generation !== record.baseline.metadata?.generation) return source;
  let value = source.value;
  for (const list of homileticLists) {
    const titleActions = record.homileticTitleActions?.[list], moves = record.homileticMoveActions?.[list];
    if (!titleActions?.length && !moves?.length) continue;
    const live = readHomileticList(value.preparation, list), intended = readHomileticList(record.intended?.preparation, list);
    if (!live || !intended) continue;
    const proposedTitles = new Map(intended.map(row => [row.id, row.title]));
    let rows = moves?.length ? restoreRowOpening(live, intended, moves) : live;
    for (const action of titleActions ?? []) if (proposedTitles.get(action.rowId) === action.after) {
      rows = rows.map(row => row.id === action.rowId ? { ...row, title: action.before } : row);
    }
    if (rows !== live) value = writeField(value, homileticListPath(list), { exists: true, value: rows });
  }
  return value === source.value ? source : { ...source, value };
}

export function matchingHomileticPositionReviews(changes: FieldChange[], record: CommitRequest): HomileticPositionReviews | undefined {
  if (!record.homileticPositionReviews) return;
  const preparation = changes.find(change => change.path[0] === 'preparation');
  if (!preparation) return;
  const result: HomileticPositionReviews = {};
  const ids = (rows: { id: string }[]) => rows.map(row => row.id);
  for (const list of homileticLists) {
    const observedRevision = record.homileticPositionReviews[list];
    const before = readHomileticList(preparation.before.value, list), after = readHomileticList(preparation.after.value, list);
    const compared = readHomileticList(record.baseline.value?.preparation, list), chosen = readHomileticList(record.value?.preparation, list);
    if (observedRevision && before && after && compared && chosen && retainedStepOrderChanged(before, after)
      && equalValues(ids(before), ids(compared)) && equalValues(ids(after), ids(chosen))) result[list] = observedRevision;
  }
  return Object.keys(result).length ? result : undefined;
}
