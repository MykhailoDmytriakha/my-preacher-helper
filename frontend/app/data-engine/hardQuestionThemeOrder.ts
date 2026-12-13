import { newClientId } from '@/utils/clientId';
import { stepGap } from '@/utils/serviceOrderStepPlacement';

import { boundedCapturedActionTime } from './actionClock';
import { matchesRowMoves, restoreRowOpening, stampRowMoves } from './movedRows';
import { placementSteps, retainedStepOrderChanged } from './serviceOrderStepPlacement';

import type { ActionTime } from './actionClock';
import type { CommitRequest } from './commits';
import type { RowMove } from './movedRows';
import type { ConflictDetail, DocumentData, FieldChange, ResourceSnapshot } from './types';

/** The groups and the bases of a theme stand in the order the person gave them. */
export const themeLists = ['groups', 'bases'] as const;
export type ThemeList = typeof themeLists[number];
/** The row an arrow or a drag carries. */
export type HardQuestionThemeRow = { list: ThemeList; rowId: string };
/**
 * `hardQuestionThemeMoves` says which row was carried, from where to where, and when. `hardQuestionThemeOrderSeen` is the revision an order was
 * chosen on: with a move it is the same copy, and an order chosen in a comparison has nothing else to name.
 */
export interface HardQuestionThemeOrder {
  hardQuestionThemeMoves?: Partial<Record<ThemeList, RowMove[]>>;
  hardQuestionThemeOrderSeen?: Partial<Record<ThemeList, number>>;
}

function themeOrder(of: (list: ThemeList) => { seen?: number; moves?: RowMove[] } | undefined): HardQuestionThemeOrder {
  const moves: NonNullable<HardQuestionThemeOrder['hardQuestionThemeMoves']> = {}, seen: NonNullable<HardQuestionThemeOrder['hardQuestionThemeOrderSeen']> = {};
  for (const list of themeLists) {
    const found = of(list);
    if (found?.moves) moves[list] = found.moves;
    if (found?.seen !== undefined) seen[list] = found.seen;
  }
  return { ...(Object.keys(moves).length && { hardQuestionThemeMoves: moves }), ...(Object.keys(seen).length && { hardQuestionThemeOrderSeen: seen }) };
}

export function captureHardQuestionThemeOrder(baseline: ResourceSnapshot, predecessor: CommitRequest | undefined, draft: DocumentData | null,
  row: HardQuestionThemeRow | undefined, captured: ActionTime | null | undefined, records: readonly CommitRequest[]): HardQuestionThemeOrder {
  const metadata = baseline.metadata;
  if (baseline.resource.collection !== 'hardQuestionThemes' || !metadata || metadata.deleted) return {};
  const opening = predecessor ? predecessor.value : baseline.value;
  return themeOrder(list => {
    const before = placementSteps(opening?.[list]), after = placementSteps(draft?.[list]);
    if (!before || !after || !retainedStepOrderChanged(before, after)) return undefined;
    const from = row?.list === list ? stepGap(before, row.rowId) : undefined, to = row && from && stepGap(after, row.rowId);
    const gesture = row && from && to ? [{ stepId: row.rowId, opening: from, destination: to }] : [];
    return { seen: metadata.revision, ...(matchesRowMoves(before, after, gesture) && {
      moves: stampRowMoves(gesture, { baseline, predecessor, records, time: boundedCapturedActionTime(captured) ?? null, newQueueId: newClientId },
        { rows: value => placementSteps(value?.[list]), moves: request => request.hardQuestionThemeMoves?.[list] }) }) };
  });
}

/** What this command still shows of the captured order. A rebase that changed the order leaves the moves behind, never the copy they were made on. */
export function matchingHardQuestionThemeOrder(changes: readonly FieldChange[], record: HardQuestionThemeOrder): HardQuestionThemeOrder {
  return themeOrder(list => {
    const change = changes.find(({ path }) => path.length === 1 && path[0] === list);
    const before = placementSteps(change?.before.value), after = placementSteps(change?.after.value);
    if (!before || !after || !retainedStepOrderChanged(before, after)) return undefined;
    const moves = record.hardQuestionThemeMoves?.[list];
    return { seen: record.hardQuestionThemeOrderSeen?.[list], ...(moves && matchesRowMoves(before, after, moves) && { moves }) };
  });
}

/** This Save carries the server's own evidence for the disputed order. */
export function isCapturedThemeOrderConflict({ path }: ConflictDetail, record: HardQuestionThemeOrder): boolean {
  return path.length === 1 && themeLists.some(list => list === path[0] && Boolean(record.hardQuestionThemeMoves?.[list]?.length));
}

/** A preceding ACK can already look like this Save. Retain the actual opening order of the carried rows. */
export function restoreThemeOrderOpening(source: ResourceSnapshot, record: CommitRequest): ResourceSnapshot {
  if (record.sequence !== 0 || !source.value || !record.hardQuestionThemeMoves || source.metadata?.generation !== record.baseline.metadata?.generation) return source;
  let value = source.value;
  for (const list of themeLists) {
    const moves = record.hardQuestionThemeMoves[list], live = placementSteps(value[list]), intended = placementSteps(record.intended?.[list]);
    const rows = moves && live && intended && restoreRowOpening(live, intended, moves);
    if (rows && rows !== live) value = { ...value, [list]: rows };
  }
  return value === source.value ? source : { ...source, value };
}
