import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { toast } from 'sonner';

import { isLiveCollectionDocument, useDataCollection, useDocumentActions } from '@/data-engine/react.client';
import { comparePlanTexts, readsTheSame } from '@/utils/planComparison';
import { editsBehind, editsOfPoint, planEditRound, type PlanEdit, type PlanEditRequest, PLAN_EDIT_CHAIN } from '@/utils/planEdits';
import { awaitWriteOperation } from '@/utils/recoverableWrite';
import { useTranslation } from '@locales/useTranslation';

import type { PlanOfferSource } from './planVersions';
import type { AnsweredEdit } from './usePlanAnswers';

const COLLECTION = 'planEdits';
const KEEP_TRIES = 3;
const KEEP_AGAIN_MS = 2_000;
type Cells = Readonly<Record<string, string>>;
type StoredEdit = { userId?: unknown; sermonId?: unknown; pointId?: unknown; cells?: unknown; createdAt?: unknown };
/** The plan of a round, or the plan it was said over: what he goes back to. */
export type PlanEditPlace = { id: string; which: 'after' | 'before' };
export const editPlaceKey = ({ id, which }: PlanEditPlace): string => `plan-edit:${which}:${id}`;

const isCells = (value: unknown): value is Record<string, string> =>
  typeof value === 'object' && value !== null && !Array.isArray(value) && Object.values(value).every((text) => typeof text === 'string');

function storedEdit(id: string, value: StoredEdit): PlanEdit | null {
  const round = planEditRound.safeParse(value);
  if (!round.success || typeof value.sermonId !== 'string' || typeof value.pointId !== 'string' || !isCells(value.cells)) return null;
  return { ...round.data, id, sermonId: value.sermonId, pointId: value.pointId, cells: value.cells, createdAt: typeof value.createdAt === 'string' ? value.createdAt : '' };
}

/** Whether the plan of a point reads as these cells do; a cell a round knows nothing of does not count. */
export const showsCells = (shown: Cells, cells: Cells): boolean => Object.entries(cells).every(([id, text]) => readsTheSame(shown[id] ?? '', text));

/**
 * THE ROUNDS OF HIS EDITS OVER THE PLAN OF A POINT (owner, 2026-12-27: «хочу видеть предыдущие… на второй, третий круг»).
 *
 * Each round is one document of `planEdits`: what he said and the plan it gave, made once and never edited, so two
 * devices never meet in one document. It is made when the answer comes — under the identity of the request, by whichever
 * device sees the answer first — and stays whatever he decides about the text, also when the plan is saved: he can go
 * back to the plan of any round tomorrow and on another device.
 *
 * Going back writes nothing: the text of that round stands among the versions of the point (`planVersions.ts`), and his
 * Save keeps it, as with every other text.
 */
export function usePlanEdits({ userId, sermonId, answered, active }: {
  userId: string | undefined;
  sermonId: string;
  /** Answers of the AI that are rounds of edits and wait on this page. */
  answered: readonly AnsweredEdit[];
  /** False on a copy for reading. */
  active: boolean;
}) {
  const { t } = useTranslation();
  const { state, loading } = useDataCollection(userId && active ? COLLECTION : null);
  const actions = useDocumentActions();
  const documents = state?.documents;
  const stored = useMemo(() => (documents ?? []).filter(isLiveCollectionDocument)
    .flatMap(({ resource, value }) => storedEdit(resource.id, value as StoredEdit) ?? []).filter((edit) => edit.sermonId === sermonId), [documents, sermonId]);

  /** Rounds answered on this page, held until the list shows them: he may decide about the text before the list is read. */
  const [met, setMet] = useState<Record<string, PlanEdit & { own: boolean }>>({});
  const fresh = answered.filter(({ id }) => !met[id]);
  const freshKey = JSON.stringify(fresh.map(({ id }) => id));
  const latest = useRef({ fresh, sermonId });
  latest.current = { fresh, sermonId };
  useEffect(() => {
    if (freshKey === '[]') return;
    const { fresh: found, sermonId: of } = latest.current;
    setMet((previous) => ({ ...previous, ...Object.fromEntries(found.map(({ id, pointId, round, cells, madeAtMs, own }) =>
      [id, { ...round, id, sermonId: of, pointId, cells, own, createdAt: new Date(madeAtMs ?? Date.now()).toISOString() }])) }));
  }, [freshKey]);

  const listRead = Boolean(state) && !loading;
  const known = useMemo(() => new Set((documents ?? []).map(({ resource }) => resource.id)), [documents]);
  // The page that got the answer keeps the round at once; any other first hears from the server that it is not kept yet.
  // A refusal (no room on the device) is tried again, three times in all.
  const unkept = JSON.stringify(Object.values(met).filter(({ id, own, sermonId: of }) => active && of === sermonId && !known.has(id) && (own || (listRead && state?.freshness === 'server'))).map(({ id }) => id));
  const keeping = useRef(new Set<string>());
  const refusals = useRef(new Map<string, number>());
  const [again, setAgain] = useState(0);
  const now = useRef({ met, userId, actions, t });
  now.current = { met, userId, actions, t };
  useEffect(() => {
    for (const id of JSON.parse(unkept) as string[]) {
      const { met: rounds, userId: owner, actions: documentActions, t: say } = now.current;
      if (!owner || keeping.current.has(id)) continue;
      keeping.current.add(id);
      const { own: _own, id: _id, createdAt, ...round } = rounds[id];
      awaitWriteOperation(documentActions.create({ collection: COLLECTION, id }, { userId: owner, ...round, createdAt, updatedAt: createdAt }), () => undefined)
        .catch((error: unknown) => {
          const tries = (refusals.current.get(id) ?? 0) + 1;
          refusals.current.set(id, tries);
          if (tries < KEEP_TRIES) {
            setTimeout(() => { keeping.current.delete(id); setAgain((count) => count + 1); }, KEEP_AGAIN_MS);
            return;
          }
          console.error('A round of plan edits was not kept', error);
          toast.error(say('plan.edits.notKept'));
        });
    }
  }, [unkept, again]);

  const edits = useMemo(() => [...stored, ...Object.values(met).filter(({ id, sermonId: of }) => of === sermonId && !stored.some((edit) => edit.id === id))], [met, sermonId, stored]);

  /** Plans of rounds he has gone back to: they stand among the versions of their points until he decides. */
  const [revived, setRevived] = useState<Record<string, PlanEditPlace[]>>({});
  const revive = useCallback((pointId: string, place: PlanEditPlace) => setRevived((previous) => {
    const own = previous[pointId] ?? [];
    return own.some((other) => editPlaceKey(other) === editPlaceKey(place)) ? previous : { ...previous, [pointId]: [...own, place] };
  }), []);
  const letGo = useCallback((pointId: string, key: string) => setRevived((previous) => ({ ...previous, [pointId]: (previous[pointId] ?? []).filter((place) => editPlaceKey(place) !== key) })), []);
  const sources: PlanOfferSource[] = Object.entries(revived).flatMap(([pointId, places]) => places.flatMap((place): PlanOfferSource[] => {
    const edit = edits.find(({ id }) => id === place.id);
    const cells = place.which === 'after' ? edit?.cells : edit?.base;
    if (!edit || !cells) return [];
    const id = editPlaceKey(place);
    // An older text he has asked for himself: it stands before the one in the plan, and there is no question which is newer.
    return [{ id, pointId, kind: 'ai', cells, fresh: true, passed: true, madeAtMs: Date.parse(edit.createdAt) + (place.which === 'after' ? 0 : -1) || undefined, retire: () => letGo(pointId, id) }];
  }));

  // From the server, not from this device alone: a round he has just made on the iPad is said to the model too. A list that
  // cannot be read must not close the window to him: the round is then made with what is known here.
  return { edits, ready: (listRead && state?.freshness === 'server') || Boolean(state?.error), sources, revive };
}

/** How many lines part two plans of one point. */
const linesApart = (shown: Cells, cells: Cells): number => Object.keys({ ...shown, ...cells })
  .reduce((sum, id) => sum + comparePlanTexts(cells[id] ?? '', shown[id] ?? '').filter(({ op }) => op !== ' ').length, 0);

/**
 * The round whose plan is on the screen. Changed by hand since, a plan belongs to the round it is nearest to, the later of
 * two: he may have gone back to the first round, saved it and added a line, and what he had said after it is not behind it.
 */
export function roundOnScreen(edits: readonly PlanEdit[], pointId: string, shown: Cells, chosen?: string): { at?: PlanEdit; exact: boolean } {
  const own = editsOfPoint(edits, pointId);
  const latest = [...own].reverse();
  // Two rounds may have come to one plan: the one he went to himself is the one he means.
  const exact = latest.find(({ id, cells }) => id === chosen && showsCells(shown, cells)) ?? latest.find(({ cells }) => showsCells(shown, cells));
  if (exact) return { at: exact, exact: true };
  const parentOf = (edit: PlanEdit) => own.find(({ id }) => id === edit.parent);
  const places = latest.flatMap((edit) => [{ at: edit as PlanEdit | undefined, cells: edit.cells }, ...(edit.base ? [{ at: parentOf(edit), cells: edit.base }] : [])]);
  const nearest = places.map(({ at, cells }) => ({ at, apart: linesApart(shown, cells) })).sort((a, b) => a.apart - b.apart)[0];
  return { at: nearest?.at, exact: false };
}

/** What the model is asked for a new round over the plan he looks at. */
export function newRound(edits: readonly PlanEdit[], pointId: string, shown: Cells, said: string, chosen?: string): PlanEditRequest {
  const own = editsOfPoint(edits, pointId);
  const { at, exact } = roundOnScreen(edits, pointId, shown, chosen);
  return {
    round: { text: said.trim(), rank: (own[own.length - 1]?.rank ?? 0) + 1, ...(at && { parent: at.id }), ...(!exact && { base: { ...shown } }) },
    cells: { ...shown },
    earlier: editsBehind(own, at?.id).slice(-PLAN_EDIT_CHAIN).map(({ text }) => text),
  };
}
