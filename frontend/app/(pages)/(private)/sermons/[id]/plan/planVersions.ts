import { laterPlanWords } from '@/data-engine/react.client';
import { planReading, readsTheSame } from '@/utils/planComparison';

import type { ActionTime } from '@/data-engine/actionClock';

/**
 * THE TEXTS OF A POINT, IN THE ORDER THEY WERE MADE (owner, 2026-12-21: «проблема мерджа решается с помощью таймлайна»;
 * 2026-12-22, from the board of variants: «листать во времени»).
 *
 * Beside the text that stands in a point there may be others nobody has decided about: answers of the AI, and words left
 * on this device without a save. They are the versions of one text, turned over with ‹ 2 of 3 ›, earlier to the left:
 *
 * - words made EARLIER than the saved ones;
 * - the saved ones, when words he has not saved lie over them;
 * - answers he has typed after;
 * - what stands in the point;
 * - what came LATER, and what nothing can place in time: that one is the person's own question.
 *
 * Nothing here writes, and nothing holds the rest of the plan.
 */
type Cells = Readonly<Record<string, string>>;
type Times = Readonly<Record<string, ActionTime | null | undefined>>;

export type PlanOfferSource = {
  id: string;
  pointId: string;
  kind: 'ai' | 'device';
  /** What it would put into the cells of the point. */
  cells: Cells;
  /** Known to be the latest of all: asked for over the very words that still stand. */
  latest?: boolean;
  /** It came to a screen that was waiting for it, and did not lie there when the person came in. */
  fresh?: boolean;
  /** He has typed in the point since it came: what stands there is the later text. */
  passed?: boolean;
  /** When it was made, for its place among the others and the words «с 19 декабря». */
  madeAtMs?: number;
  /** What a cell held when its words were begun, where that is known for certain. */
  openings?: Cells;
  /** When the words of a cell were made. */
  times?: Times;
  /** The answer was made from thoughts or a structure that have changed since. */
  outdated?: boolean;
  /** The person has answered for these cells: they are not offered again. */
  retire: (nodeIds: string[]) => void;
};

export type PlanVersionOrder = 'later' | 'earlier' | 'unknown';
export type PlanVersion = {
  /** The same for the same words, whatever they came from: the version he looks at survives a refresh of its source. */
  id: string;
  /** The answers and drafts these words came from. */
  from: string[];
  /** `standing` — what the point holds now; `saved` — the text of the plan under words he has not saved. */
  kind: 'ai' | 'device' | 'saved' | 'standing';
  /** Against the text that stands. */
  order: PlanVersionOrder;
  /** Only the cells that would change. */
  cells: Cells;
  /** He has just asked for it: it stands as a text, and the comparison waits until he wants it. */
  fresh: boolean;
  outdated: boolean;
  madeAtMs?: number;
};
export type PointVersions = {
  /** From the earliest to the latest. */
  list: PlanVersion[];
  /** The one a person who has just come meets, and whether it opens as the comparison. */
  first: number;
  compared: boolean;
};

/** The cells of one point, and of no other. */
export type PointText = {
  /** What the point shows now, unsaved words included. */
  visible: Cells;
  saved: Cells;
  /** When the saved words were written, for the cells it was read for (`cellsAskingForTime`). */
  savedTimes: Times;
  /** The point shows words that are not saved: they are later than anything left from before. */
  unsaved: boolean;
  /** The words it shows are an answer of the AI he has not saved: the text of the plan is still his to go back to. */
  laid?: boolean;
};

const textOf = (cells: Cells, nodeId: string) => cells[nodeId] ?? '';
/** Begun from the very words that are saved: nobody has written the cell since. */
const stillOver = ({ openings }: PlanOfferSource, nodeId: string, saved: Cells) =>
  openings !== undefined && nodeId in openings && openings[nodeId] === textOf(saved, nodeId);

/** The cells whose order depends on when the saved words were written: only then is it worth reading. */
export const cellsAskingForTime = (source: PlanOfferSource, saved: Cells): string[] => source.latest ? [] :
  Object.keys(source.cells).filter((id) => source.times?.[id] && !stillOver(source, id, saved) && !readsTheSame(textOf(saved, id), source.cells[id]));

function cellOrder(source: PlanOfferSource, nodeId: string, { saved, savedTimes }: PointText): PlanVersionOrder {
  if (source.latest || stillOver(source, nodeId, saved)) return 'later';
  const later = laterPlanWords(source.times?.[nodeId], savedTimes[nodeId]);
  if (later) return later === 'written' ? 'later' : 'earlier';
  return 'unknown';
}

const RANK: Record<PlanVersionOrder, number> = { later: 0, unknown: 1, earlier: 2 };
/** Where a text stands on the line of time: before the saved words, after them but before what stands, or after everything. */
type Placed = PlanVersion & { place: 0 | 2 | 4 };

/** An answer of the AI is one text of the whole point; the cells left on a device were typed one by one. */
function place(source: PlanOfferSource, text: PointText): Placed[] {
  const changed = Object.keys(source.cells).filter((id) => !readsTheSame(textOf(text.visible, id), source.cells[id]));
  const version = (order: PlanVersionOrder, ids: string[]): Placed[] => {
    if (!ids.length) return [];
    // Words typed in this visit are over every word left from an earlier one, and over an answer that came before them.
    const passed = Boolean(source.passed) || (source.kind === 'device' && text.unsaved);
    const moments = ids.flatMap((id) => source.times?.[id]?.latestMs ?? []);
    const madeAtMs = source.madeAtMs ?? (moments.length ? Math.max(...moments) : undefined);
    return [{
      id: JSON.stringify([...ids].sort().map((id) => [id, planReading(source.cells[id])])),
      from: [source.id], kind: source.kind, order: passed ? 'earlier' : order, place: order === 'earlier' ? 0 : passed ? 2 : 4,
      fresh: Boolean(source.fresh), outdated: Boolean(source.outdated), ...(madeAtMs !== undefined && { madeAtMs }),
      cells: Object.fromEntries(ids.map((id) => [id, source.cells[id]])),
    }];
  };
  const byOrder = (order: PlanVersionOrder) => changed.filter((id) => cellOrder(source, id, text) === order);
  if (source.kind === 'ai') return version((['later', 'unknown', 'earlier'] as const).find((order) => byOrder(order).length) ?? 'earlier', changed);
  return (['later', 'unknown', 'earlier'] as const).flatMap((order) => version(order, byOrder(order)));
}

const own = (kind: 'saved' | 'standing', cells: Cells): PlanVersion =>
  ({ id: kind, from: [], kind, order: 'earlier', cells, fresh: false, outdated: false });

/** The saved cells under the ones that read otherwise on the screen. */
const savedUnder = ({ visible, saved }: PointText): Cells =>
  Object.fromEntries([...new Set([...Object.keys(visible), ...Object.keys(saved)])]
    .filter((id) => !readsTheSame(textOf(visible, id), textOf(saved, id))).map((id) => [id, textOf(saved, id)]));
const hasWords = (cells: Cells) => Object.values(cells).some((words) => words.trim());

/** The versions of one point; undefined while there is nothing to decide. */
export function arrangePointVersions(sources: readonly PlanOfferSource[], text: PointText): PointVersions | undefined {
  const placed = new Map<string, Placed>();
  for (const version of sources.flatMap((source) => place(source, text))) {
    const same = placed.get(version.id);
    const later = same && RANK[same.order] <= RANK[version.order] ? same : version;
    placed.set(version.id, same ? {
      ...same,
      // A draft that reads word for word like the answer is that answer, laid into the cell and typed anew by the editor:
      // he declines the very words he sees.
      from: [...same.from, ...version.from],
      kind: same.kind === 'ai' ? 'ai' : version.kind,
      order: later.order, place: later.place,
      fresh: same.fresh || version.fresh,
      outdated: same.outdated || version.outdated,
      madeAtMs: Math.max(same.madeAtMs ?? 0, version.madeAtMs ?? 0) || undefined,
    } : version);
  }
  const offered = [...placed.values()].sort((a, b) => a.place - b.place || (a.madeAtMs ?? 0) - (b.madeAtMs ?? 0));
  if (!offered.length && !(text.laid && text.unsaved)) return undefined;

  const under = savedUnder(text);
  const hasSaved = text.unsaved && Object.keys(under).length > 0 && hasWords(text.saved);
  const at = (where: Placed['place']): PlanVersion[] => offered.flatMap(({ place: own_, ...version }) => own_ === where ? [version] : []);
  // A point with nothing written in it has no version of its own to go back to; one he has just emptied has.
  const list = [...at(0), ...(hasSaved ? [own('saved', under)] : []), ...at(2), ...(hasSaved || hasWords(text.visible) ? [own('standing', {})] : []), ...at(4)];
  if (!offered.length && list.length < 2) return undefined;

  const last = list.length - 1;
  const standing = list.findIndex(({ kind }) => kind === 'standing');
  const first = standing >= 0 && !at(4).length ? standing : last;
  // Words he has typed and not saved are nowhere else: that they would go is what he sees first.
  return { list, first, compared: first !== standing && standing >= 0 && !(list[first].fresh && !text.unsaved) };
}
