import { liveNodeIds, readPlanText } from '@/utils/planTextStorage';

import { object } from './fieldValues';
import { PLAN_CELL, PLAN_CELL_POLICY, planCellWords, planTextOf, wasAndIsWhole } from './planCellAction';
import { orderRowDetails, readRowDetailProof, wasRepairedFrom } from './rowDetailOrder.server';
import { existingRowField } from './rowFieldAction';
import { acceptedPlanTextRetirements } from './sermonPlanText';
import { compareReturnedSermonText, departedPlanWords } from './sermonTextOrder.server';

import type { RowDetailHistoryEntry } from './rowDetailAction';
import type { RowDetailOrder, RowRepair } from './rowDetailOrder.server';
import type { DataCommand, ResourceSnapshot } from './types';
import type { Sermon } from '@/models/models';

type Update = Extract<DataCommand, { kind: 'update' }>;
export type PlanCellOrder = { command: DataCommand; order?: RowDetailOrder<'text', string>; ordered: string[] };

/**
 * The latest words of a cell stay, and the words that give way go to the history. The time decides only between two whole texts (`wasAndIsWhole`) of one
 * point that stands in the plan. What a removal of a point does with its text, and a sub-point merged into its point, is decided by the words the person saw
 * (`sermonPlanText.ts`), and such a Save names no moment.
 */
export function orderPlanCells(command: DataCommand, current: ResourceSnapshot, raw: unknown, serverMs: number): PlanCellOrder {
  if (command.kind !== 'update') return { command, ordered: [] };
  if (!command.planCellActions) return undoneOverLaterWords(command, current, raw);
  const { planCellActions: stamps, ...plain } = command;
  const change = planTextChange(command);
  if (!Array.isArray(stamps) || !change || !current.value || !current.metadata || current.metadata.deleted
    || command.generation !== current.metadata.generation) return { command: plain, ordered: [] };
  const seen = object(change.before.value) ? change.before.value : {}, plan = planTextOf(current.value);
  const live = liveNodeIds((current.value as unknown as Sermon).outline), stored = (id: string) => existingRowField(current.value!.planText, id, PLAN_CELL);
  const written = stamps.flatMap(stamp => {
    const words = object(stamp) && typeof stamp.rowId === 'string' ? planCellWords(change, stamp.rowId) : undefined;
    return words && wasAndIsWhole(stamp.rowId, words, seen, plan) ? [{ ...stamp, rowId: stamp.rowId, ...words }] : [];
  });
  const actions = written.filter(({ rowId }) => live.has(rowId));
  // The first words of two devices in a plan without any text: the later ones were typed over an empty plan, not over a missing one.
  const changes = command.changes.map(item => item === change && !change.before.exists && object(current.value!.planText)
    ? { ...change, before: { exists: true, value: {} } } : item);
  const inOrder = (cells: typeof written, untouched?: ReadonlySet<string>) =>
    orderRowDetails({ ...plain, changes, planCellActions: cells } as DataCommand, current, raw, serverMs, PLAN_CELL_POLICY, undefined, untouched);
  // Words that come after the ones a removed point took with it: «Undo» has to know that they are later. Nothing else of them is decided here.
  const late = written.filter(({ rowId, before }) => !live.has(rowId) && ['', before].includes(stored(rowId) ?? '')).flatMap(cell => {
    const { fields, uncertain } = inOrder([cell]);
    return uncertain.length ? [] : [...fields.values()].flat().flatMap(({ stamp }) => stamp ? [{ command: plain, stamp }] : []);
  });
  if (!actions.length && !late.length) return { command: plain, ordered: [] };
  // The server has long remembered which words left a cell (`sermonTextReturn`). A cell nothing has left since the person saw it is the one he saw.
  const doubtful = new Set(compareReturnedSermonText(plain, current, raw, new Set()).map(({ path }) => path[1]));
  const untouched = new Set(actions.flatMap(({ rowId, before }) => stored(rowId) === before && !doubtful.has(rowId) ? [rowId] : []));
  const order = inOrder(actions, untouched);
  const { planCellActions: _actions, ...next } = order.command as Update;
  // A proven removal and Undo moved the same words out and back. That round trip is not an independent edit.
  const ordered = [...order.fields.values()].flat().flatMap(({ stamp, rebasedRepair }) => {
    const id = stamp?.rowId ?? rebasedRepair;
    return id ? [JSON.stringify(['planText', id])] : [];
  });
  return { command: next, ordered, order: { ...order, fields: new Map([['text' as const, [...order.fields.get('text') ?? [], ...late]]]) } };
}

/** Whether the cell is empty because its point took these very words along, and not because someone emptied it. */
const tookAlong = (raw: unknown, revision: number, id: string, stored: string | undefined, words: string) =>
  stored === '' && wasRepairedFrom(raw, PLAN_CELL_POLICY, 'text', id, id, '', words, revision);

const wholeField = ({ changes }: Update, field: string) => changes.find(({ path }) => path.length === 1 && path[0] === field);
const planTextChange = (command: Update) => wholeField(command, 'planText');

/**
 * «Undo» brings a point back with the words it had, and names no moment. Where the cell was written or emptied later than that, it stays so, and the words
 * «Undo» brought go to the history.
 */
function undoneOverLaterWords(command: Update, current: ResourceSnapshot, raw: unknown): PlanCellOrder {
  const change = planTextChange(command), outline = wholeField(command, 'outline'), { metadata, value } = current;
  if (!change || !outline || !object(change.after.value) || !value || !metadata || command.generation !== metadata.generation) return { command, ordered: [] };
  const wasLive = liveNodeIds((value as unknown as Sermon).outline), opening = object(change.before.value) ? change.before.value : {}, after = { ...change.after.value };
  const displaced = [...liveNodeIds(outline.after.value as unknown as Sermon['outline'])].flatMap((id): RowDetailHistoryEntry<'text', string>[] => {
    const stored = existingRowField(value.planText, id, PLAN_CELL), words = planCellWords(change, id);
    if (wasLive.has(id) || stored === undefined || words?.before !== '' || words.after === stored || !wasAndIsWhole(id, { before: words.after, after: stored })
      || tookAlong(raw, metadata.revision, id, stored, words.after)) return [];
    const later = readRowDetailProof(raw, PLAN_CELL_POLICY, 'text', id, id, stored, undefined, metadata.revision)?.time;
    return later ? [{ field: 'text', rowId: id, rowCreatedAt: id, generation: metadata.generation, value: words.after, winnerValue: stored, actionTime: null, winnerActionTime: later }] : [];
  });
  if (!displaced.length) return { command, ordered: [] };
  for (const { rowId } of displaced) {
    if (typeof opening[rowId] === 'string') after[rowId] = opening[rowId];
    else delete after[rowId];
  }
  const next: Update = { ...command, changes: command.changes.map(item => item === change ? { ...change, after: { exists: true, value: after } } : item) };
  return { command: next, ordered: [], order: { command: next, fields: new Map([['text' as const, displaced.map(entry => ({ command: next, displaced: entry }))]]), displaced, uncertain: [] } };
}

/**
 * A removed point takes the words the person saw with it, and «Undo» brings them back. Neither is an edit of the words: they keep the moment they were
 * written at, so an edit made elsewhere in between is later than the words that came back.
 */
export function planCellRepairs(previous: ResourceSnapshot, saved: ResourceSnapshot, command: DataCommand, raw: unknown): ReadonlyMap<string, RowRepair<string>> {
  if (!previous.metadata || !previous.value || !saved.value || command.resource.collection !== 'sermons') return new Map();
  const { metadata } = previous, wasLive = liveNodeIds((previous.value as unknown as Sermon).outline), words = readPlanText(saved.value as unknown as Sermon);
  const lastLeft = (id: string, text: string) => { const { floor, leftAt } = departedPlanWords(raw, metadata, id, text); return Math.max(1, floor, leftAt ?? 0); };
  const back = [...liveNodeIds((saved.value as unknown as Sermon).outline)].filter(id => !wasLive.has(id) && words[id] && wasAndIsWhole(id, { before: words[id], after: '' })
    && tookAlong(raw, metadata.revision, id, existingRowField(previous.value!.planText, id, PLAN_CELL), words[id]));
  return new Map<string, RowRepair<string>>([
    ...acceptedPlanTextRetirements(previous.value, saved.value, command).filter(([id, before]) => wasAndIsWhole(id, { before, after: '' })).map(([id, before]) => [id, { before, after: '', openedAt: lastLeft(id, before) }] as const),
    ...back.map(id => [id, { before: '', after: words[id] }] as const),
  ]);
}
