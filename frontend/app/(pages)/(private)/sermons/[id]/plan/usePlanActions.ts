import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";

import { PlanStyle } from "@/api/clients/openAI.client";
import { RUNNING_RESULT_CHECKS, useRunningResultWait } from "@/hooks/useRunningResultWait";
import { Sermon, SermonPoint } from "@/models/models";
import { isOfflineQueuedError, isStaleWriteError } from "@/services/conflictSafeUpdate.client";
import { planTextConflictValues } from "@/services/sermons.client";
import { isUsageCapReachedError } from "@/services/usageLimits";
import { AI_RESULT_CONFLICT, AI_RESULT_NOT_STARTED, AI_RESULT_UNAVAILABLE } from '@/utils/aiResultOperation';
import { ranOutOfTime } from "@/utils/aiTimeFailure";
import { serializeContent } from '@/utils/contentFingerprint';
import { debugLog } from "@/utils/debugMode";
import { failureCode } from "@/utils/failureCode";
import { notePlanContextKey } from '@/utils/notePlan';
import { planPointContentCells } from '@/utils/planPointMarkdown';
import { getVisualOrderedThoughtsForOutlinePoint } from "@/utils/sermonVisualOrder";
import { writeFailureTranslationKey } from "@/utils/writeRecovery";

import { generatePlanPointContent } from "./planApi";
import { answerOpenings, planNodesForPoint, pointCellText } from "./planNodes";
import { getPointFromLookup, getPointSectionFromLookup } from "./planOutlineLookup";
import { answerOnScreen, appliedCells, carriedAnswer, type AppliedAnswer } from './planPointAnswer';
import { beginPlanPointResult, bindPlanPointOpening, dismissPlanPointResult, isPlanPointResultStored, listPlanPointResults, planPointResultKey, readPlanPointResult, retainPlanPointResult, watchPlanPointResults, type PlanPointResult } from './planPointResult.client';
import { planResultDigest } from './planResultInbox.client';
import { usePlanWriter } from './planWriter';
import { useConfirmedPlanResultClosure } from './useConfirmedPlanResultClosure';
import { usePlanResultInbox } from './usePlanResultInbox';
import { useRecoveredPlanPointResults } from './useRecoveredPlanPointResults';

import type { PlanOutlineLookup } from "./planOutlineLookup";
import type { PlanTextBaseline } from "./planTextBaseline";
import type { PlanWriter } from "./planWriter";
import type { SermonSectionKey } from "./types";

const DRAFT_STORAGE_ERROR = 'draftStorage.title';
/** Checks of a request the server said it never got, before continuing it is offered as his paid choice. */
const UNREGISTERED_CHECKS = 3;
const POINT_CHANGED = 'plan.generationTextChanged';

/**
 * The answer laid into the point's cells (`planPointContentCells`), each staged against what the screen showed.
 * Resolves `true` only when every cell took its words: a cell typed in while the device stored the draft keeps the typing,
 * and the part of the answer it displaced must stay offered.
 */
async function stagePointResult(writer: PlanWriter, cells: Record<string, string>, opening: Record<string, string>): Promise<boolean> {
  if (!writer.stagePlanText) throw new Error('Plan draft storage is unavailable');
  let laid: Record<string, string> | undefined;
  await writer.stagePlanText(cells, opening, published => { laid = published; });
  return Object.entries(cells).every(([nodeId, text]) => laid?.[nodeId] === text);
}

type CellOpening = { point: SermonPoint; cells: Record<string, string>; authoring: Record<string, number | undefined> };

/** What every cell of the point holds and which typing each has seen — taken when the person asks, before any wait. */
function takeOpening(point: SermonPoint, visible: Record<string, string>, version?: (nodeId: string) => number): CellOpening {
  return {
    point,
    cells: pointCellText(point, visible),
    authoring: Object.fromEntries(planNodesForPoint(point).map((node) => [node.id, version?.(node.id)])),
  };
}

/** No typing since the opening in the cells the answer writes — the only cells an answer can land on. */
const notTypedSince = (opening: CellOpening, cells: Record<string, string>, version?: (nodeId: string) => number) =>
  Object.keys(cells).every((nodeId) => version?.(nodeId) === opening.authoring[nodeId]);

/** Every cell the answer writes still exists, still holds what it held at the opening and saw no typing since. */
function untouchedSince(opening: CellOpening, cells: Record<string, string>, point: SermonPoint | undefined,
  visible: Record<string, string>, version?: (nodeId: string) => number): boolean {
  if (!point) return false;
  const now = pointCellText(point, visible);
  return Object.keys(cells).every((nodeId) => nodeId in now && nodeId in opening.cells && now[nodeId] === opening.cells[nodeId])
    && notTypedSince(opening, cells, version);
}

interface UsePlanActionsParams {
  sermon: Sermon | null;
  planStyle: PlanStyle;
  outlineLookup: PlanOutlineLookup;
  generatedContent: Record<string, string>;
  confirmedPlanText?: Record<string, string>;
  cellAuthoringVersion?: (nodeId: string) => number;
  t: (key: string, options?: Record<string, unknown>) => string;
  setGeneratingIds: React.Dispatch<React.SetStateAction<Record<string, boolean>>>;
  onGenerated: (params: {
    outlinePointId: string;
    /** The answer laid into the point's own cell and its sub-points' cells. */
    cells: Record<string, string>;
    section: SermonSectionKey;
  }) => void;
  onSaved: (params: {
    outlinePointId: string;
    /** Every cell this save wrote, so the screen can clear "modified" on all of them. */
    savedNodeIds: string[];
    section: SermonSectionKey;
    /** Exactly what this save wrote, so the screen can tell mid-flight edits apart. */
    sentText?: Record<string, string>;
  }) => Promise<void> | void;
  onAiSuccess?: () => Promise<void> | void;
  aiBlocked?: boolean;
  /**
   * What the server held for each cell when this screen took it. Without it the write goes
   * through unguarded — which is what this screen used to do, and how a paragraph saved on a
   * phone was replaced by the laptop's older copy with nothing reported anywhere.
   */
  planTextBaseline?: PlanTextBaseline;
}

export default function usePlanActions({
  sermon,
  planStyle,
  outlineLookup,
  generatedContent,
  confirmedPlanText,
  cellAuthoringVersion,
  t,
  setGeneratingIds,
  onGenerated,
  onSaved,
  onAiSuccess,
  aiBlocked = false,
  planTextBaseline,
}: UsePlanActionsParams) {
  const planWriter = usePlanWriter();
  /** Saves run one after another, so each states the baseline its predecessor confirmed. */
  const writeChainRef = useRef<Promise<unknown>>(Promise.resolve());
  /** The cells as they are RIGHT NOW, for actions taken long after a save was attempted. */
  const generatedContentRef = useRef(generatedContent);
  generatedContentRef.current = generatedContent;
  const scope = useMemo(() => Symbol(JSON.stringify([sermon?.userId, sermon?.id])), [sermon?.userId, sermon?.id]);
  const currentGeneration = useRef({ scope, sermon, outlineLookup, cellAuthoringVersion, onGenerated });
  currentGeneration.current = { scope, sermon, outlineLookup, cellAuthoringVersion, onGenerated };
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  const requests = useRef(new Map<string, symbol>());
  const previousScope = useRef(scope);
  const [results, setResults] = useState<{ scope: symbol; points: Record<string, PlanPointResult> }>();
  /**
   * Requests this screen is awaiting right now. Their point's button spins; a card above the plan repeating it with
   * «Ответ ещё обрабатывается… Попробуйте получить его через несколько секунд» and a dead «Проверить результат» said only
   * that the request was running, in words that asked for something to be done
   * (BUG-20261221-plan-result-left-running-asks-to-check-by-hand).
   */
  const [liveAttempts, setLiveAttempts] = useState<ReadonlySet<string>>(() => new Set());
  /** Every request this screen sent: one it lost is asked for again a turn later, not the moment it was lost. */
  const sentHere = useRef(new Set<string>());
  const ownerId = sermon?.userId;
  const sermonId = sermon?.id;
  const inbox = usePlanResultInbox(ownerId, sermonId, 'thoughts', () => ownerId && sermonId
    ? Object.values(listPlanPointResults(ownerId, sermonId)).filter(result => result.openingKey).map(result => result.id)
    : []);
  const { close: closeInbox, closed: closedInbox, waitForLookup } = inbox;
  /**
   * AN ANSWER LAID INTO THE CELLS IS TAKEN — the server stops offering it.
   *
   * The server keeps an answer for a reply that came after the person left. Once a screen has put it into the point,
   * it is his unsaved text, like words he typed: the draft keeps it, and «Вернуть» / «Отклонить» / «Сохранить» decide it.
   * Left open until a save matched it word for word, it came back on the next opening as a second card beside that
   * same draft, again after he discarded the draft, and again after he rewrote and saved the point
   * (BUG-20261221-plan-answer-offered-again-after-taken). The decision is kept on the device and sent again on the next
   * opening if the server cannot be reached now (`recordPlanInboxClosure`).
   */
  const closeTakenAnswer = useCallback((id: string) => { void closeInbox(id).catch(() => undefined); }, [closeInbox]);
  const closedItems = useRef(closedInbox);
  closedItems.current = closedInbox;
  useEffect(() => {
    if (!ownerId || !sermonId || !closedInbox?.size) return;
    for (const [pointId, result] of Object.entries(listPlanPointResults(ownerId, sermonId))) {
      if (closedInbox.has(result.id)) dismissPlanPointResult(planPointResultKey(ownerId, sermonId, pointId), result);
    }
  }, [ownerId, sermonId, closedInbox]);
  const inboxItems = useRef(inbox.items);
  inboxItems.current = inbox.items;
  /** Answers applied on this screen, with the cells they went into — a later structure change cannot re-lay them. */
  const stagedOffers = useRef(new Map<string, AppliedAnswer>());
  const { remember: closeAfterConfirmation } = useConfirmedPlanResultClosure(ownerId, sermonId, 'thoughts', confirmedPlanText, closeInbox);
  useEffect(() => {
    if (!ownerId || !sermonId) return;
    const refresh = () => setResults({ scope, points: listPlanPointResults(ownerId, sermonId) });
    refresh();
    return watchPlanPointResults(ownerId, sermonId, refresh);
  }, [ownerId, scope, sermonId]);
  useEffect(() => {
    if (previousScope.current === scope) return;
    previousScope.current = scope;
    // Requests from the old sermon cannot hold a button on the new one.
    requests.current.clear();
    stagedOffers.current.clear();
    setGeneratingIds({});
  }, [scope, setGeneratingIds]);
  /** Re-entry for the "keep mine" button, without a circular hook dependency. */
  const saveSermonPointRef = useRef<
    ((id: string, cells: Record<string, string>, section: SermonSectionKey) => Promise<void>) | null
  >(null);

  const generateSermonPointContent = useCallback(async (outlinePointId: string) => {
    if (aiBlocked || !sermon || requests.current.get(outlinePointId) === scope) return;

    const key = planPointResultKey(sermon.userId, sermon.id, outlinePointId);
    const priorOffer = (items = inboxItems.current) => items?.some(item => item.value.pointId === outlinePointId
      && (item.state === 'pending' || item.value.mode === 'thoughts' && !answerOnScreen(generatedContentRef.current, outlinePointId,
        getPointFromLookup(currentGeneration.current.outlineLookup, outlinePointId), item.value,
        appliedCells(stagedOffers.current.get(outlinePointId), scope, item.id))));
    if (readPlanPointResult(key) || priorOffer()) return;
    // The opening is what the screen showed when the person asked: words typed while the saved answers load are
    // typed while this answer is awaited. It is also the structure the model is shown.
    const requestPoint = getPointFromLookup(outlineLookup, outlinePointId);
    const opening = requestPoint && takeOpening(requestPoint, generatedContentRef.current, cellAuthoringVersion);
    requests.current.set(outlinePointId, scope);
    setGeneratingIds((prev) => ({
      ...prev,
      [outlinePointId]: true,
    }));

    let attempt: PlanPointResult | undefined;
    try {
      const lookup = waitForLookup();
      if (lookup && (priorOffer(await lookup) || !mounted.current || currentGeneration.current.scope !== scope)) return;
      const section = getPointSectionFromLookup(outlineLookup, outlinePointId);

      if (!opening || !section) {
        toast.error(t("errors.outlinePointNotFound"));
        return;
      }

      /**
       * NOTHING TO GENERATE FROM IS NOT A FAILURE.
       *
       * The server answers a point with no thoughts with a 400, which arrived here as
       * the generic "generation failed" — and that reads as a broken feature on exactly
       * the screen where a plan gets written by hand. Answered before the request goes
       * out: no AI call spent, and the message names the reason and the way forward.
       */
      if (!getVisualOrderedThoughtsForOutlinePoint(sermon, outlinePointId).some(({ text }) => /[\p{L}\p{N}]/u.test(text))) {
        toast.info(t("plan.noThoughtsToGenerate"));
        return;
      }

      attempt = beginPlanPointResult(key, planStyle);
      if (!attempt) {
        toast.error(t(DRAFT_STORAGE_ERROR));
        return;
      }
      const live = attempt.id;
      sentHere.current.add(live);
      setLiveAttempts(previous => new Set(previous).add(live));
      // Persist the identity before hashing so navigation cannot lose a click.
      if (globalThis.crypto?.subtle) {
        const [openingKey, contextKey] = await Promise.all([
          planResultDigest(serializeContent(opening.cells)),
          planResultDigest(notePlanContextKey(sermon, outlinePointId)),
        ]);
        if (openingKey) {
          const bound = bindPlanPointOpening(key, attempt, { openingKey, contextKey });
          if (bound) attempt = bound;
        }
      }
      const openingKey = attempt.openingKey;
      const answer = await generatePlanPointContent({
        sermonId: sermon.id,
        outlinePointId,
        style: planStyle,
      }, { ownerId: sermon.userId, operationId: attempt.id, ...(openingKey && { openingKey }) });
      const result = { ...attempt, kind: 'ready' as const, ...answer };
      const retainedAttempt = readPlanPointResult(key);
      if (retainedAttempt?.id !== attempt.id || retainedAttempt.kind === 'ready') return;
      // A completed generation is available offline even before the editor accepts it.
      retainPlanPointResult(key, result, attempt);
      if (retainedAttempt.kind === 'failed') return;

      const current = currentGeneration.current;
      const currentSection = getPointSectionFromLookup(current.outlineLookup, outlinePointId);
      // Laid out by the structure the model was shown: a sub-point renamed or moved meanwhile keeps its id.
      const cells = planPointContentCells(answer, opening.point);
      if (!mounted.current || current.scope !== scope || !currentSection || !untouchedSince(opening, cells,
        getPointFromLookup(current.outlineLookup, outlinePointId), generatedContentRef.current, current.cellAuthoringVersion)) {
        if (!mounted.current || current.scope !== scope) return;
        toast.info(t(POINT_CHANGED));
        await onAiSuccess?.();
        return;
      }
      let whole: boolean;
      try {
        whole = await stagePointResult(planWriter, cells, opening.cells);
      } catch (error) {
        if (mounted.current && currentGeneration.current.scope === scope) toast.info(t(
          failureCode(error) === 'decision-changed' ? POINT_CHANGED : DRAFT_STORAGE_ERROR));
        return;
      }
      const untyped = notTypedSince(opening, cells, currentGeneration.current.cellAuthoringVersion);
      if (mounted.current && currentGeneration.current.scope === scope && untyped) {
        currentGeneration.current.onGenerated({ outlinePointId, cells, section: currentSection });
      }
      if (openingKey && currentGeneration.current.scope === scope) {
        stagedOffers.current.set(outlinePointId, { id: result.id, answer, cells, scope });
      }
      if (openingKey && whole && untyped) closeTakenAnswer(result.id);
      dismissPlanPointResult(key, result);
      await onAiSuccess?.();

      if (mounted.current && currentGeneration.current.scope === scope) toast.success(t("plan.contentGenerated"));
    } catch (error) {
      debugLog("Plan generate failed", { sermonId: sermon.id, outlinePointId, error });
      if (attempt && definitiveGenerationFailure(error)) {
        retainPlanPointResult(key, { ...attempt, kind: 'failed', message: 'errors.failedToGenerateContent' }, attempt);
      }
      if (!mounted.current || currentGeneration.current.scope !== scope || isUsageCapReachedError(error)) return;
      // Out of time is not "failed": the 60 s ceiling cut it, and another try may fit.
      toast.error(t(ranOutOfTime(error) ? "errors.aiOutOfTime" : "errors.failedToGenerateContent"));
    } finally {
      const ended = attempt?.id;
      if (ended && mounted.current) setLiveAttempts(previous => {
        const rest = new Set(previous);
        rest.delete(ended);
        return rest;
      });
      if (mounted.current && currentGeneration.current.scope === scope) {
        requests.current.delete(outlinePointId);
        setGeneratingIds((prev) => {
          const { [outlinePointId]: _finishedPoint, ...next } = prev;
          return next;
        });
      }
    }
  }, [aiBlocked, cellAuthoringVersion, closeTakenAnswer, onAiSuccess, outlineLookup, planStyle, planWriter, scope, sermon, setGeneratingIds, t, waitForLookup]);

  const localResults = results?.scope === scope ? Object.fromEntries(
    Object.entries(results.points).filter(([, item]) => !closedInbox?.has(item.id))) : {};
  const { inboxResults, recoveredResults: allResults } = useRecoveredPlanPointResults(inbox.items, localResults, sermon, generatedContent,
    (pointId, id) => appliedCells(stagedOffers.current.get(pointId), scope, id));
  // A request this screen awaits is not a result left over: it has no card.
  const recoveredResults: Record<string, PlanPointResult> = Object.fromEntries(Object.entries<PlanPointResult>(allResults).filter(([, result]) =>
    !(result.kind === 'pending' && liveAttempts.has(result.id))));
  /** Asks the server to settle an answer another visit or device left running there. */
  const checkInboxResult = async (pointId: string, id: string) => {
    requests.current.set(pointId, scope);
    try {
      await inbox.check(id);
    } catch {
      // Until settlement or expiry, the original operation remains available to check.
    } finally {
      if (mounted.current && currentGeneration.current.scope === scope) requests.current.delete(pointId);
    }
  };
  const recoverPointResult = async (pointId: string, resume = false) => {
    if (!ownerId || !sermonId || requests.current.get(pointId) === scope) return;
    const key = planPointResultKey(ownerId, sermonId, pointId);
    const local = readPlanPointResult(key);
    // A check only asks for a stored answer, which is offered, never laid: it locks no cell and spins no button — the
    // screen asks every few seconds while it waits (`useRunningResultWait`). A paid continuation does both.
    if (!local && inboxResults[pointId]?.kind === 'pending' && !resume) return checkInboxResult(pointId, inboxResults[pointId].id);
    const attempt = local;
    if (attempt?.kind !== 'pending' || resume && !attempt.receiptMissing) return;
    requests.current.set(pointId, scope);
    if (resume) setGeneratingIds(previous => ({ ...previous, [pointId]: true }));
    try {
      const answer = await generatePlanPointContent({
        sermonId, outlinePointId: pointId, style: attempt.style,
      }, {
        ownerId, operationId: attempt.id, recoverOnly: !resume,
        ...(resume && attempt.openingKey && { openingKey: attempt.openingKey }),
      });
      retainPlanPointResult(key, { ...attempt, kind: 'ready', ...answer }, attempt);
      if (mounted.current && currentGeneration.current.scope === scope) await onAiSuccess?.();
    } catch (error) {
      if ((error as { code?: string } | null)?.code === AI_RESULT_NOT_STARTED) {
        retainPlanPointResult(key, { ...attempt, receiptMissing: true }, attempt);
      } else if (definitiveGenerationFailure(error)) {
        retainPlanPointResult(key, { ...attempt, kind: 'failed', message: 'errors.failedToGenerateContent' }, attempt);
      }
    } finally {
      if (mounted.current && currentGeneration.current.scope === scope) {
        requests.current.delete(pointId);
        if (resume) setGeneratingIds(previous => {
          const { [pointId]: _finished, ...remaining } = previous;
          return remaining;
        });
      }
    }
  };
  /**
   * An answer the server is still writing — a reload cut this tab's wait — is asked for by the screen itself
   * (`useRunningResultWait`, `recoverOnly`: never a new paid request). One the server says it never got is asked a few
   * more times, then left to the person: continuing it is a new paid request.
   */
  const running = Object.entries(recoveredResults).flatMap(([pointId, result]) =>
    result.kind === 'pending' ? [JSON.stringify([pointId, result.id])] : []);
  const runningWait = useRunningResultWait(running, entry => {
    const [pointId] = JSON.parse(entry) as [string, string];
    // A check of this point already on its way is not asked twice.
    return requests.current.get(pointId) === scope ? Promise.resolve(false) : recoverPointResult(pointId);
  }, {
    sentHere: entry => sentHere.current.has((JSON.parse(entry) as [string, string])[1]),
    // "Never got it" may come before a request sent just before a reload is registered: asked a few more times.
    checks: entry => {
      const result = recoveredResults[(JSON.parse(entry) as [string, string])[0]];
      return result?.kind === 'pending' && result.receiptMissing ? UNREGISTERED_CHECKS : RUNNING_RESULT_CHECKS;
    },
  });
  const waitingPointIds: Record<string, boolean> = Object.fromEntries(
    [...runningWait.waiting].map(entry => [(JSON.parse(entry) as [string, string])[0], true]));
  /** The person's check: an answer that stayed out of reach is waited for again; any other is asked once. */
  const checkPointResult = (pointId: string, resume = false) => {
    const result = recoveredResults[pointId];
    const entry = result && JSON.stringify([pointId, result.id]);
    if (!resume && entry && runningWait.late.has(entry)) {
      runningWait.waitAgain(entry);
      return Promise.resolve();
    }
    return recoverPointResult(pointId, resume);
  };
  const applyPointResult = async (pointId: string, result: PlanPointResult) => {
    if (!ownerId || !sermonId || result.kind !== 'ready' || result.basisCheck || requests.current.get(pointId) === scope) return;
    const section = getPointSectionFromLookup(currentGeneration.current.outlineLookup, pointId);
    const point = getPointFromLookup(currentGeneration.current.outlineLookup, pointId);
    if (!section || !point) return;
    const key = planPointResultKey(ownerId, sermonId, pointId);
    const origin = result.inboxOrigin;
    if (closedItems.current?.has(result.id)) return;
    const local = readPlanPointResult(key);
    if (!origin && local?.id !== result.id) return;
    const opening = takeOpening(point, generatedContentRef.current, currentGeneration.current.cellAuthoringVersion);
    const cells = planPointContentCells(result, point);
    const current = currentGeneration.current;
    const context = current.sermon && notePlanContextKey(current.sermon, pointId);
    const stillOffered = () => mounted.current && currentGeneration.current.scope === scope && !closedItems.current?.has(result.id)
      && (origin ? inboxItems.current?.some(item => item.id === result.id && item.state === 'ready'
        && item.value.mode === 'thoughts' && item.value.content === result.content) === true : isPlanPointResultStored(key, result));
    const openingStillCurrent = () => {
      const latest = currentGeneration.current;
      return untouchedSince(opening, cells, getPointFromLookup(latest.outlineLookup, pointId), generatedContentRef.current,
        latest.cellAuthoringVersion) && latest.sermon && notePlanContextKey(latest.sermon, pointId) === context;
    };
    const boundOpening = origin?.openingKey ?? result.openingKey;
    const boundContext = origin?.contextKey ?? result.contextKey;
    if (boundOpening) {
      const [openingKeys, contextKey] = await Promise.all([
        Promise.all(answerOpenings(point, opening.cells, cells).map((cellsThen) => planResultDigest(serializeContent(cellsThen)))),
        context && planResultDigest(context),
      ]);
      if (!openingKeys.includes(boundOpening) || boundContext && contextKey !== boundContext || !openingStillCurrent() || !stillOffered()) {
        if (mounted.current && currentGeneration.current.scope === scope) toast.info(t(POINT_CHANGED));
        return;
      }
    }
    let whole: boolean;
    try {
      whole = await stagePointResult(planWriter, cells, opening.cells);
    } catch (error) {
      if (mounted.current && currentGeneration.current.scope === scope) toast.info(t(
        failureCode(error) === 'decision-changed' ? POINT_CHANGED : DRAFT_STORAGE_ERROR));
      return;
    }
    const untyped = notTypedSince(opening, cells, currentGeneration.current.cellAuthoringVersion);
    if (mounted.current && currentGeneration.current.scope === scope && untyped) {
      currentGeneration.current.onGenerated({ outlinePointId: pointId, cells, section });
    }
    if ((origin || result.openingKey) && currentGeneration.current.scope === scope) {
      stagedOffers.current.set(pointId, { id: result.id, answer: result, cells, scope });
    }
    if ((origin || result.openingKey) && whole && untyped) closeTakenAnswer(result.id);
    if (local?.id === result.id) dismissPlanPointResult(key, result);
  };
  const discardPointResult = (pointId: string, result: PlanPointResult) => {
    if (ownerId && sermonId && result.kind !== 'pending' && requests.current.get(pointId) !== scope) {
      if (result.inboxOrigin || result.openingKey && result.kind === 'ready') {
        void inbox.close(result.id).then(() => {
          dismissPlanPointResult(planPointResultKey(ownerId, sermonId, pointId), result);
        }, error => {
          if (error.status === 404 && !result.inboxOrigin) dismissPlanPointResult(planPointResultKey(ownerId, sermonId, pointId), result);
          else if (mounted.current && currentGeneration.current.scope === scope) toast.error(t(DRAFT_STORAGE_ERROR));
        });
      } else dismissPlanPointResult(planPointResultKey(ownerId, sermonId, pointId), result);
    }
  };

  /**
   * Saves one outline point — meaning ALL of its cells at once (`planNodes.ts`).
   *
   * `contentByNodeId` is keyed by the point's own id and by each sub-point's id. Sending a
   * single string here, as this once did, stored the point's own text and silently dropped
   * everything written under its sub-points.
   *
   * The write is now one key per node, straight through the client SDK. What it replaced
   * rebuilt the WHOLE section — its markdown and every other point's text — and handed that
   * to the server, so saving one point overwrote the rest of the section with this screen's
   * copy of it. Nothing is assembled here any more either: the document is built when it is
   * read (`utils/planText.ts`).
   */
  const saveSermonPoint = useCallback(async (
    outlinePointId: string,
    contentByNodeId: Record<string, string>,
    section: SermonSectionKey
  ) => {
    if (!sermon) return;
    // A generated answer may lie in several cells; this save carries it when they, over what the screen shows, hold it.
    const proposal = carriedAnswer(inboxItems.current, stagedOffers.current.get(outlinePointId), scope,
      { ...generatedContentRef.current, ...contentByNodeId }, outlinePointId,
      getPointFromLookup(currentGeneration.current.outlineLookup, outlinePointId));

    try {
      /**
       * SAVES OF THE SAME POINT GO IN ORDER, like the hand-written screen's.
       *
       * Nothing disables the button while a save is in flight, so pressing it twice sent two
       * writes built from the SAME baseline. Whichever answered last used to win; now the
       * second is refused as stale against the first — and the newer text, which is the one
       * the person can see, is the one that loses. Chaining makes each save state the baseline
       * its predecessor confirmed.
       */
      const run = async () => {
        await planWriter.savePlanText(sermon.id, contentByNodeId, [], {
          userId: sermon.userId,
          baselineByNodeId: planTextBaseline?.forNodes(Object.keys(contentByNodeId)),
          revisionsByNodeId: planTextBaseline?.revisionsForNodes(Object.keys(contentByNodeId)),
        });
        planTextBaseline?.confirm(contentByNodeId);
        if (proposal) closeAfterConfirmation(proposal.id, proposal.cells);
      };
      const queued = writeChainRef.current.then(run, run);
      writeChainRef.current = queued.catch(() => undefined);
      await queued;

      // The first save from this editor records that the plan lives here — see the same note
      // in `useManualConspectus`. Only when nothing is recorded; a deliberate choice stands.
      if (!sermon.planMode) {
        planWriter.initializePlanMode(sermon.id, 'ai')
          .catch((error) => debugLog("Recording the plan editor failed — harmless", { error }));
      }

      await onSaved({
        outlinePointId,
        savedNodeIds: Object.keys(contentByNodeId),
        section,
        sentText: contentByNodeId,
      });

      toast.success(t("plan.pointSaved"));
    } catch (error) {
      /**
       * QUEUED IS NOT REFUSED — the durable outbox holds the text and replays it through the
       * same guard on reconnect. The cells are settled so nothing keeps claiming to be
       * unsaved, and no success is announced: the server has never seen it.
       */
      if (isOfflineQueuedError(error)) {
        await onSaved({
          outlinePointId,
          savedNodeIds: Object.keys(contentByNodeId),
          section,
          sentText: contentByNodeId,
        });
        toast.info(t("connection.offlineBanner"));
        return;
      }
      /**
       * A REFUSAL IS AN ANSWER, NOT A WALL — and the way out is a button in the message, not
       * the next press.
       *
       * Adopting the server's values on arrival made "press Save again means mine wins" true in
       * a way nobody agreed to: two quick presses are both already queued, so the second ran
       * with the freshly adopted baseline and replaced the other device before the warning had
       * been read. Consent has to be an act taken AFTER the message.
       */
      const theirs = planTextConflictValues(error);
      if (theirs) {
        toast.error(t("plan.saveRefusedByOtherDevice"), {
          id: "plan-save-refused",
          duration: Infinity,
          action: {
            label: t("plan.saveRefusedKeepMine"),
            onClick: () => {
              const revision = isStaleWriteError(error) ? error.engineRevision ?? null : null;
              planTextBaseline?.observe(theirs, Object.fromEntries(Object.keys(theirs).map(id => [id, revision])));
              /**
               * THE TEXT AS IT IS NOW, not as it was when the refusal arrived.
               *
               * The closure held the snapshot this attempt had sent. People keep writing while a
               * conflict message sits on screen, so pressing "keep mine" re-sent the OLDER
               * version — announced as saved, while everything typed since stayed unsaved. The
               * hand-written screen reads its cells at write time for the same reason.
               */
              const now = Object.fromEntries(
                Object.keys(contentByNodeId).map((nodeId) => [
                  nodeId,
                  generatedContentRef.current[nodeId] ?? contentByNodeId[nodeId],
                ])
              );
              void saveSermonPointRef.current?.(outlinePointId, now, section);
            },
          },
        });
        return;
      }
      if (failureCode(error) === 'resolve-version-first') return;
      debugLog("Plan save failed", { sermonId: sermon.id, outlinePointId, section, error });
      toast.error(t(writeFailureTranslationKey(error, "errors.failedToSavePoint")));
    }
  }, [closeAfterConfirmation, onSaved, planTextBaseline, planWriter, scope, sermon, t]);

  // Wired after definition so the refusal message can re-enter it.
  saveSermonPointRef.current = saveSermonPoint;

  return {
    generateSermonPointContent,
    recoveredResults,
    /** Points whose answer the screen is waiting for by itself: their buttons spin, their cards say it is on its way. */
    waitingPointIds,
    recoverPointResult: checkPointResult,
    applyPointResult,
    discardPointResult,
    saveSermonPoint,
  };
}

function definitiveGenerationFailure(error: unknown): boolean {
  const outcome = error as { status?: number; code?: string; operationEnded?: boolean } | null | undefined;
  return isUsageCapReachedError(error) || outcome?.operationEnded === true
    || outcome?.code === AI_RESULT_UNAVAILABLE || outcome?.code === AI_RESULT_CONFLICT
    || [400, 403, 404, 409, 422].includes(outcome?.status ?? 0);
}
