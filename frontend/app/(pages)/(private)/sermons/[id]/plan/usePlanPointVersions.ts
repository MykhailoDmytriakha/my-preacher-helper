import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { toast } from 'sonner';

import { readSavedPlanCellTimes } from '@/data-engine/react.client';
import { useDiscardQuestion } from '@/hooks/useConfirm';
import { useTranslation } from '@locales/useTranslation';

import { arrangePointVersions, cellsAskingForTime, type PlanOfferSource, type PlanVersion, type PointVersions } from './planVersions';

import type { ActionTime } from '@/data-engine/actionClock';

/** When the saved words of a cell were written, as the document of that revision says: words that come back come back later. */
type KnownTime = { text: string; revision: number | undefined; time: ActionTime | null };
/** The version he has turned to. It holds until a text he has not met comes: that one is shown. */
type Turned = { id: string; among: string; compared: boolean };

/** The versions of one point and the one that is on the screen. */
export type ShownVersions = {
  list: PlanVersion[];
  at: number;
  shown: PlanVersion;
  /** Shown over the text that stands, line under line. */
  compared: boolean;
  comparable: boolean;
  /** The words that stand in the point under it. */
  standing: Readonly<Record<string, string>>;
  /** A cell of the point is open for writing: its Save is the ordinary one. */
  writing: boolean;
  /** His decision is being saved. */
  settling: boolean;
};

/** What the person can do with the versions of a point. */
export type PlanVersionActions = {
  /** One version earlier (−1) or later (1). */
  turn: (pointId: string, step: -1 | 1) => void;
  compare: (pointId: string) => void;
  /** The version made from this answer or text, as soon as it stands among the versions of the point. */
  goToSource: (pointId: string, sourceId: string) => void;
  /** Saves the version on the screen; the others are over. `save` is the ordinary save of the point. */
  decide: (pointId: string, save: () => Promise<boolean>, look?: { /** False where the screen compares with another text than the one that goes. */ showsWhatGoes: boolean }) => Promise<void>;
  /** Lays the words of the version into the point, unsaved, and opens one of its cells for writing. */
  write: (pointId: string, nodeId: string) => Promise<void>;
};

/** An answer of the AI that stands in the point unsaved: the cells its words are in, and what ends the matter. */
type LaidAnswer = { nodeIds: readonly string[]; end: () => void };
const NONE_LAID: Readonly<Record<string, LaidAnswer>> = {};
const pick = (cells: Readonly<Record<string, string>>, ids: readonly string[]) =>
  Object.fromEntries(ids.flatMap((id) => (id in cells ? [[id, cells[id]]] : [])));
const signatureOf = (list: readonly PlanVersion[]) => JSON.stringify(list.map(({ id }) => id));
/** A question names the words he saw when it opened; others in their place, or under them, are a new choice. */
const sameChoice = (asked: ShownVersions, now: ShownVersions | undefined) =>
  now !== undefined && now.shown.id === asked.shown.id && signatureOf(now.list) === signatureOf(asked.list)
  && JSON.stringify([now.standing, now.shown.cells]) === JSON.stringify([asked.standing, asked.shown.cells]);

/** The version on the screen among the ones that are there; undefined when the point only waits to be written in. */
function show({ list, first, compared }: PointVersions, words: Readonly<Record<string, string>>, writing: boolean, turned: Turned | undefined): ShownVersions | undefined {
  const standing = list.findIndex(({ kind }) => kind === 'standing');
  const turnedTo = turned?.among === signatureOf(list) ? list.findIndex(({ id }) => id === turned.id) : -1;
  // The point is not taken from under the pen: a text that comes meanwhile only adds to the count.
  const at = writing ? standing : turnedTo >= 0 ? turnedTo : first;
  if (at < 0) return undefined;
  const comparable = standing >= 0 && at !== standing;
  return { list, at, shown: list[at], standing: words, comparable, compared: comparable && !writing && (turnedTo >= 0 ? turned!.compared : compared), writing, settling: false };
}

export function usePlanPointVersions({ sermonId, revision, sources, saved, visible, cellsOf, isWriting, isUnsaved, laid = NONE_LAID, take, lay, setWriting }: {
  sermonId: string;
  /** Of the document the server is known to hold: a moment it did not know may be known in the next one. */
  revision: number | undefined;
  sources: readonly PlanOfferSource[];
  saved: Readonly<Record<string, string>>;
  visible: Readonly<Record<string, string>>;
  cellsOf: (pointId: string) => string[];
  isWriting: (pointId: string) => boolean;
  isUnsaved: (nodeId: string) => boolean;
  /** The points that show an answer of the AI he has not decided about yet. */
  laid?: Readonly<Record<string, LaidAnswer>>;
  /** Puts the words into the point and saves them; false when they were not saved. */
  take: (pointId: string, cells: Record<string, string>) => Promise<boolean>;
  /** Puts the words into the point without a save. */
  lay: (pointId: string, cells: Record<string, string>) => Promise<boolean>;
  setWriting: (nodeIds: string[], writing: boolean) => void;
}): { versions: Readonly<Record<string, ShownVersions>>; actions: PlanVersionActions; question: React.ReactElement } {
  const { t } = useTranslation();
  // When the saved words were written is asked for only where it decides: the document is not read for anything else.
  const [times, setTimes] = useState<Record<string, KnownTime>>({});
  const timeOf = (nodeId: string): KnownTime | undefined => (times[nodeId]?.text === (saved[nodeId] ?? '') ? times[nodeId] : undefined);
  const asking = new Map(sources.map((source) => [source, cellsAskingForTime(source, saved)]));
  const signature = JSON.stringify([sermonId, revision ?? null, [...new Set([...asking.values()].flat())]
    .filter((id) => { const known = timeOf(id); return !known || known.revision !== revision; }).sort().map((id) => [id, saved[id] ?? ''])]);
  useEffect(() => {
    const [id, at, cells] = JSON.parse(signature) as [string, number | null, [string, string][]];
    if (!cells.length) return;
    let active = true;
    void readSavedPlanCellTimes(id, Object.fromEntries(cells)).catch((): Record<string, null> => ({})).then((found) => {
      if (active) setTimes((previous) => ({ ...previous, ...Object.fromEntries(cells.map(([nodeId, text]) => [nodeId, { text, revision: at ?? undefined, time: found[nodeId] ?? null }])) }));
    });
    return () => { active = false; };
  }, [signature]);

  const byPoint = new Map<string, PlanOfferSource[]>();
  // Neither a text whose place in time is still being read is shown for a moment as a question, nor one whose point the
  // screen has not filled with the saved words yet: it would stand there as if there were nothing to compare it with.
  const ready = (source: PlanOfferSource) => asking.get(source)!.every(timeOf)
    && Object.keys(source.cells).every((id) => !saved[id] || id in visible);
  for (const source of sources) if (ready(source)) byPoint.set(source.pointId, [...(byPoint.get(source.pointId) ?? []), source]);

  const [turned, setTurned] = useState<Record<string, Turned | undefined>>({});
  /** While a decision is being saved the point stands as he pressed it: his words come into the plan before the others leave. */
  const [settling, setSettling] = useState<Record<string, ShownVersions | undefined>>({});
  /** Points whose words the pencil laid there: the text of the plan stays a turn away until he saves. */
  const [written, setWritten] = useState<Record<string, boolean>>({});
  const versions: Record<string, ShownVersions> = {};
  for (const pointId of new Set([...byPoint.keys(), ...Object.keys(laid), ...Object.keys(written)])) {
    const own = byPoint.get(pointId) ?? [];
    const cells = [...new Set([...cellsOf(pointId), ...own.flatMap((source) => Object.keys(source.cells))])];
    const standing = pick(visible, cells);
    const found = arrangePointVersions(own, {
      visible: standing, saved: pick(saved, cells),
      savedTimes: Object.fromEntries(cells.map((id) => [id, timeOf(id)?.time])),
      unsaved: cells.some(isUnsaved), laid: pointId in laid || Boolean(written[pointId]),
    });
    const point = found && show(found, standing, isWriting(pointId), turned[pointId]);
    if (point) versions[pointId] = point;
  }
  for (const [pointId, held] of Object.entries(settling)) if (held) versions[pointId] = held;

  /** The answers and drafts he has had before his eyes: one that came while he was writing is not over because he saved his own. */
  const met = useRef(new Set<string>());
  const now = useRef({ versions, byPoint, laid, cellsOf, isUnsaved, take, lay, setWriting, t });
  now.current = { versions, byPoint, laid, cellsOf, isUnsaved, take, lay, setWriting, t };
  useEffect(() => {
    for (const { shown } of Object.values(versions)) shown.from.forEach((id) => met.current.add(id));
  });

  const { askBeforeDiscard, discardDialog } = useDiscardQuestion();
  const goTo = useCallback((pointId: string, id: string, compared: boolean) => {
    const point = now.current.versions[pointId];
    if (!point) return;
    setTurned((previous) => ({ ...previous, [pointId]: { id, compared, among: signatureOf(point.list) } }));
  }, []);
  const turn = useCallback((pointId: string, step: -1 | 1) => {
    const point = now.current.versions[pointId];
    const next = point?.list[point.at + step];
    if (!next || point.settling) return;
    // The words typed in the open cells stay in them, unsaved: only the editor gives its place to the other text.
    if (point.writing) now.current.setWriting(now.current.cellsOf(pointId), false);
    goTo(pointId, next.id, false);
  }, [goTo]);
  /** A text he goes back to is among the sources a moment before it is among the versions: until then it is remembered. */
  const [wanted, setWanted] = useState<Record<string, string | undefined>>({});
  const goToSource = useCallback((pointId: string, sourceId: string) => setWanted((previous) => ({ ...previous, [pointId]: sourceId })), []);
  const found = JSON.stringify(Object.entries(wanted).flatMap(([pointId, sourceId]) => {
    if (!sourceId || !byPoint.get(pointId)?.some(({ id }) => id === sourceId)) return [];
    const list = versions[pointId]?.list ?? [];
    // Words that stand in the point already are no version of their own: they are the text of the plan.
    const at = list.find(({ from }) => from.includes(sourceId)) ?? list.find(({ kind }) => kind === 'standing');
    return [[pointId, at?.id ?? null, sourceId]];
  }));
  useEffect(() => {
    for (const [pointId, id, sourceId] of JSON.parse(found) as [string, string | null, string][]) {
      if (id && now.current.versions[pointId]?.writing) now.current.setWriting(now.current.cellsOf(pointId), false);
      if (id) goTo(pointId, id, false);
      setWanted((previous) => (previous[pointId] === sourceId ? { ...previous, [pointId]: undefined } : previous));
    }
  }, [found, goTo]);
  const compare = useCallback((pointId: string) => {
    const point = now.current.versions[pointId];
    if (point?.comparable && !point.settling) goTo(pointId, point.shown.id, !point.compared);
  }, [goTo]);

  /** The version would cover words he has typed and not saved; the ones an answer of the AI put there are not his. */
  const typedUnder = useCallback((pointId: string, { cells }: PlanVersion) => now.current.cellsOf(pointId)
    .some((id) => id in cells && now.current.isUnsaved(id) && !now.current.laid[pointId]?.nodeIds.includes(id)), []);
  const decide = useCallback(async (pointId: string, save: () => Promise<boolean>, { showsWhatGoes } = { showsWhatGoes: true }) => {
    const point = now.current.versions[pointId];
    if (!point || point.settling) return;
    const { shown, list, standing, writing, compared } = point;
    const over = list.filter((version) => version === shown || !writing || version.from.some((id) => met.current.has(id)));
    const laidHere = now.current.laid[pointId];
    // With the versions goes a draft that reads like the words that stand and so was none: left behind, it would come back.
    const sources = (now.current.byPoint.get(pointId) ?? []).filter(({ id }) => !writing || met.current.has(id));
    const unsaved = now.current.cellsOf(pointId).filter(now.current.isUnsaved);
    // Words typed by hand are nowhere else. They go without a question only when he sees them go, line by line.
    const losesTyped = over.some((version) => version !== shown && version.kind === 'device')
      || (!(compared && showsWhatGoes) && typedUnder(pointId, shown));
    await askBeforeDiscard(losesTyped, async () => {
      setSettling((previous) => ({ ...previous, [pointId]: { ...point, settling: true } }));
      try {
        // What he has typed in the cells this version does not touch is on the screen beside it: one Save keeps both.
        const kept = shown.kind === 'standing' ? !unsaved.length || await save()
          : await now.current.take(pointId, { ...pick(standing, unsaved), ...shown.cells });
        if (shown.kind === 'standing' && !unsaved.length) toast.success(now.current.t('plan.pointSaved'));
        if (kept) {
          for (const { retire, cells } of sources) retire(Object.keys(cells));
          laidHere?.end();
          setWritten(({ [pointId]: _saved, ...others }) => others);
        }
      } finally {
        setSettling((previous) => ({ ...previous, [pointId]: undefined }));
      }
    }, () => sameChoice(point, now.current.versions[pointId]), 'plan.versions.discard');
  }, [askBeforeDiscard, typedUnder]);
  const write = useCallback(async (pointId: string, nodeId: string) => {
    const point = now.current.versions[pointId];
    if (!point || point.settling) return;
    await askBeforeDiscard(typedUnder(pointId, point.shown), async () => {
      if (!await now.current.lay(pointId, { ...point.shown.cells })) return;
      setWritten((previous) => ({ ...previous, [pointId]: true }));
      now.current.setWriting([nodeId], true);
    }, () => sameChoice(point, now.current.versions[pointId]), 'plan.versions.discard');
  }, [askBeforeDiscard, typedUnder]);

  const actions = useMemo(() => ({ turn, compare, goToSource, decide, write }), [turn, compare, goToSource, decide, write]);
  return { versions, actions, question: discardDialog };
}
