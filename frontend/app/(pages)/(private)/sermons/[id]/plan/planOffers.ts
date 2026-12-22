import { laterPlanWords } from '@/data-engine/react.client';
import { planReading, readsTheSame } from '@/utils/planComparison';

import type { ActionTime } from '@/data-engine/actionClock';

/**
 * A TEXT OF A POINT THAT IS NOT IN THE PLAN (owner, 2026-12-21: «проблема мерджа решается с помощью таймлайна»).
 *
 * There are two kinds — an answer of the AI nobody has taken, and words left on this device without a save — and the
 * same words may come as both. The person meets ONE of them, inside its own point:
 *
 * - words made LATER than the saved ones stand in the point, compared with what is there now, with two buttons;
 * - words made EARLIER are out of date: a quiet line says that they exist, and the text of the plan stands;
 * - when nothing says which is later, the comparison is shown and the question is the person's.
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
  /** What a cell held when its words were begun, where that is known for certain. */
  openings?: Cells;
  /** When the words of a cell were made. */
  times?: Times;
  /** The answer was made from thoughts or a structure that have changed since. */
  outdated?: boolean;
  /** The person has answered for these cells: they are not offered again. */
  retire: (nodeIds: string[]) => void;
};

export type PlanOfferOrder = 'later' | 'earlier' | 'unknown';
export type PlanOffer = {
  /** The same for the same words, whatever they came from: an opened comparison survives a refresh of its source. */
  id: string;
  kind: 'ai' | 'device';
  order: PlanOfferOrder;
  /** Only the cells that would change. */
  cells: Cells;
  /** He has just asked for it: it stands as a text, and the comparison waits until he wants it. */
  fresh: boolean;
  outdated: boolean;
  retire: () => void;
};
export type PointOffers = { shown?: PlanOffer; quiet: PlanOffer[] };

export type PointText = {
  /** What the point shows now, unsaved words included. */
  visible: Cells;
  saved: Cells;
  /** When the saved words were written, for the cells it was read for (`cellsAskingForTime`). */
  savedTimes: Times;
  /** A cell of the point is open for writing. */
  writing: boolean;
  /** The point shows words that are not saved: they are later than anything left from before. */
  unsaved: boolean;
  /** An offer the person asked to see. */
  opened?: string;
};

const textOf = (cells: Cells, nodeId: string) => cells[nodeId] ?? '';
/** Begun from the very words that are saved: nobody has written the cell since. */
const stillOver = ({ openings }: PlanOfferSource, nodeId: string, saved: Cells) =>
  openings !== undefined && nodeId in openings && openings[nodeId] === textOf(saved, nodeId);

/** The cells whose order depends on when the saved words were written: only then is it worth reading. */
export const cellsAskingForTime = (source: PlanOfferSource, saved: Cells): string[] => source.latest ? [] :
  Object.keys(source.cells).filter((id) => source.times?.[id] && !stillOver(source, id, saved) && !readsTheSame(textOf(saved, id), source.cells[id]));

function cellOrder(source: PlanOfferSource, nodeId: string, { saved, savedTimes }: PointText): PlanOfferOrder {
  if (source.latest || stillOver(source, nodeId, saved)) return 'later';
  const later = laterPlanWords(source.times?.[nodeId], savedTimes[nodeId]);
  if (later) return later === 'written' ? 'later' : 'earlier';
  return 'unknown';
}

type Placed = PlanOffer & { at: number };
const RANK: Record<PlanOfferOrder, number> = { later: 0, unknown: 1, earlier: 2 };

/** An answer of the AI is one text of the whole point; the cells left on a device were typed one by one. */
function place(source: PlanOfferSource, text: PointText): Placed[] {
  const changed = Object.keys(source.cells).filter((id) => !readsTheSame(textOf(text.visible, id), source.cells[id]));
  const offer = (order: PlanOfferOrder, ids: string[]): Placed[] => ids.length ? [{
    id: JSON.stringify([...ids].sort().map((id) => [id, planReading(source.cells[id])])),
    kind: source.kind, order, fresh: Boolean(source.fresh), outdated: Boolean(source.outdated),
    at: Math.max(...ids.map((id) => source.times?.[id]?.latestMs ?? 0)),
    cells: Object.fromEntries(ids.map((id) => [id, source.cells[id]])),
    retire: () => source.retire(source.kind === 'ai' ? Object.keys(source.cells) : ids),
  }] : [];
  const byOrder = (order: PlanOfferOrder) => changed.filter((id) => cellOrder(source, id, text) === order);
  if (source.kind === 'ai') return offer((['later', 'unknown', 'earlier'] as const).find((order) => byOrder(order).length) ?? 'earlier', changed);
  // Words typed in this visit are over every word left from an earlier one.
  if (text.unsaved) return offer('earlier', changed);
  return (['later', 'unknown', 'earlier'] as const).flatMap((order) => offer(order, byOrder(order)));
}

/** What one point shows of the texts that are not in the plan. */
export function arrangePointOffers(sources: readonly PlanOfferSource[], text: PointText): PointOffers {
  const placed = new Map<string, Placed>();
  for (const offer of sources.flatMap((source) => place(source, text))) {
    const same = placed.get(offer.id);
    placed.set(offer.id, same ? {
      ...same,
      // A draft that reads word for word like the answer is that answer, laid into the cell and typed anew by the editor:
      // he declines the very words he sees.
      kind: same.kind === 'ai' ? 'ai' : offer.kind,
      order: RANK[offer.order] < RANK[same.order] ? offer.order : same.order,
      fresh: same.fresh || offer.fresh,
      outdated: same.outdated || offer.outdated,
      at: Math.max(same.at, offer.at),
      retire: () => { same.retire(); offer.retire(); },
    } : offer);
  }
  const offers = [...placed.values()].sort((a, b) => RANK[a.order] - RANK[b.order] || b.at - a.at);
  const shown = offers.find(({ id }) => id === text.opened) ?? (text.writing ? undefined : offers.find(({ order }) => order !== 'earlier'));
  // One press answers for the point: an answer of the AI the person has passed over does not come back as another question.
  const answered = shown && { ...shown, retire: () => offers.filter((offer) => offer === shown || offer.kind === 'ai').forEach((offer) => offer.retire()) };
  return { ...(answered && { shown: answered }), quiet: offers.filter((offer) => offer !== shown) };
}
