import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";

import { PlanStyle } from "@/api/clients/openAI.client";
import { RUNNING_RESULT_CHECKS, useRunningResultWait } from "@/hooks/useRunningResultWait";
import { Sermon, SermonPoint } from "@/models/models";
import { isOfflineQueuedError, isStaleWriteError } from "@/services/conflictSafeUpdate.client";
import { planTextConflictValues } from "@/services/sermons.client";
import { isUsageCapReachedError } from "@/services/usageLimits";
import { AI_RESULT_CONFLICT, AI_RESULT_NOT_STARTED, AI_RESULT_PENDING, AI_RESULT_UNAVAILABLE } from '@/utils/aiResultOperation';
import { ranOutOfTime } from "@/utils/aiTimeFailure";
import { serializeContent } from '@/utils/contentFingerprint';
import { debugLog } from "@/utils/debugMode";
import { failureCode } from "@/utils/failureCode";
import { notePlanContextKey } from '@/utils/notePlan';
import { readsTheSame } from '@/utils/planComparison';
import { planPointContentCells } from '@/utils/planPointMarkdown';
import { getVisualOrderedThoughtsForOutlinePoint } from "@/utils/sermonVisualOrder";
import { writeFailureTranslationKey } from "@/utils/writeRecovery";

import { generatePlanPointContent } from "./planApi";
import { planNodesForPoint, pointCellText } from "./planNodes";
import { getPointFromLookup, getPointSectionFromLookup } from "./planOutlineLookup";
import { carriedAnswer } from './planPointAnswer';
import { beginPlanPointResult, bindPlanPointOpening, dismissPlanPointResult, listPlanPointResults, planPointResultKey, readPlanPointResult, retainPlanPointResult, watchPlanPointResults, type PlanPointResult } from './planPointResult.client';
import { planResultDigest } from './planResultInbox.client';
import { usePlanWriter } from './planWriter';
import { useConfirmedPlanResultClosure } from './useConfirmedPlanResultClosure';
import { usePlanAnswers } from './usePlanAnswers';
import { usePlanResultInbox } from './usePlanResultInbox';

import type { PlanOrphanCell } from './planDraftTypes';
import type { PlanOfferSource } from './planOffers';
import type { PlanOutlineLookup } from "./planOutlineLookup";
import type { PlanTextBaseline } from "./planTextBaseline";
import type { SermonSectionKey } from "./types";

const DRAFT_STORAGE_ERROR = 'draftStorage.title';
/** Checks of a request the server said it never got, before continuing it is offered as his paid choice. */
const UNREGISTERED_CHECKS = 3;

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

/** The finished answers of a point, on the server and in this device's slot, as they were known at one moment. */
type KnownAnswers = { ids: string[]; own?: PlanPointResult };

interface UsePlanActionsParams {
  sermon: Sermon | null;
  planStyle: PlanStyle;
  outlineLookup: PlanOutlineLookup;
  generatedContent: Record<string, string>;
  confirmedPlanText?: Record<string, string>;
  cellAuthoringVersion?: (nodeId: string) => number;
  /** A cell of the point is open for writing: nothing is put into the point by itself. */
  isWriting?: (outlinePointId: string) => boolean;
  t: (key: string, options?: Record<string, unknown>) => string;
  setGeneratingIds: React.Dispatch<React.SetStateAction<Record<string, boolean>>>;
  /** A text the person took, or an answer for an empty point, laid into the point's own cell and its sub-points' cells. */
  onGenerated: (params: {
    outlinePointId: string;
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
  isWriting,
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
  const currentGeneration = useRef({ scope, outlineLookup, cellAuthoringVersion, isWriting, onGenerated });
  currentGeneration.current = { scope, outlineLookup, cellAuthoringVersion, isWriting, onGenerated };
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  const requests = useRef(new Map<string, symbol>());
  const previousScope = useRef(scope);
  const [results, setResults] = useState<{ scope: symbol; points: Record<string, PlanPointResult> }>();
  /**
   * Requests this screen is awaiting right now. Their point's button spins; a line in the point repeating it with
   * «Текст для этого пункта пока не пришёл» and a dead «Проверить результат» would say only that the request is
   * running, in words that ask for something to be done
   * (BUG-20261221-plan-result-left-running-asks-to-check-by-hand).
   */
  const [liveAttempts, setLiveAttempts] = useState<ReadonlySet<string>>(() => new Set());
  /** Every request this screen sent: one it lost is asked for again a turn later, not the moment it was lost. */
  const sentHere = useRef(new Set<string>());
  /**
   * Requests the server said were not finished while this screen was open: what comes to them comes before his eyes. A record
   * of this device that says `pending` proves nothing — the answer may have been ready for days when he comes back.
   */
  const awaitedHere = useRef(new Set<string>());
  const ownerId = sermon?.userId;
  const sermonId = sermon?.id;
  const inbox = usePlanResultInbox(ownerId, sermonId, 'thoughts', () => ownerId && sermonId
    ? Object.values(listPlanPointResults(ownerId, sermonId)).filter(result => result.openingKey).map(result => result.id)
    : []);
  const { close: closeInbox, closed: closedInbox, waitForLookup } = inbox;
  /**
   * AN ANSWER THE PERSON HAS DECIDED ABOUT IS OVER — the server stops offering it, and so does this device.
   *
   * The server keeps an answer for a reply that came after the person left. Taken, its words are in the plan, or in
   * the engine's draft when the save did not go through; left, they were read and declined. Open until a save matched
   * it word for word, it came back on the next opening, again after he discarded it, and again after he rewrote and
   * saved the point (BUG-20261221-plan-answer-offered-again-after-taken). The decision is kept on the device and sent
   * again on the next opening if the server cannot be reached now (`recordPlanInboxClosure`).
   * One decision covers every answer of the point he could know of when he made it (`knownAnswers`). One that came to
   * another tab or device while his press was being saved is a new question.
   */
  const inboxItems = useRef(inbox.items);
  inboxItems.current = inbox.items;
  const knownAnswers = (pointId: string, local: PlanPointResult | undefined): KnownAnswers => ({
    ids: (inboxItems.current ?? []).flatMap(({ id, state, value }) => state === 'ready' && value.mode === 'thoughts' && value.pointId === pointId && !(local?.kind === 'ready' && id === local.id) ? [id] : []),
    ...(local?.kind === 'ready' && { own: local }),
  });
  const retireAnswers = useCallback((pointId: string, { ids, own }: KnownAnswers) => {
    if (!ownerId || !sermonId) return;
    const key = planPointResultKey(ownerId, sermonId, pointId);
    const refused = (error: { status?: number } | undefined) => {
      if (error?.status !== 404 && mounted.current) toast.error(t(DRAFT_STORAGE_ERROR));
      return error?.status === 404;
    };
    for (const id of ids) void closeInbox(id).catch(refused);
    if (own?.openingKey) void closeInbox(own.id).then(() => true, refused).then(closed => { if (closed) dismissPlanPointResult(key, own); });
    else if (own) dismissPlanPointResult(key, own);
  }, [closeInbox, ownerId, sermonId, t]);
  useEffect(() => {
    if (!ownerId || !sermonId || !closedInbox?.size) return;
    for (const [pointId, result] of Object.entries(listPlanPointResults(ownerId, sermonId))) {
      if (closedInbox.has(result.id)) dismissPlanPointResult(planPointResultKey(ownerId, sermonId, pointId), result);
    }
  }, [ownerId, sermonId, closedInbox]);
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
    setGeneratingIds({});
  }, [scope, setGeneratingIds]);
  /** Re-entry for the "keep mine" button, without a circular hook dependency. */
  const saveSermonPointRef = useRef<
    ((id: string, cells: Record<string, string>, section: SermonSectionKey) => Promise<void>) | null
  >(null);

  /**
   * ONE PRESS PUTS A TEXT INTO THE POINT AND SAVES IT (owner, 2026-12-21). It replaces exactly what the screen shows
   * now: a cell that changed meanwhile refuses, and the comparison is drawn anew over the words that stand.
   * Resolves true once the words are the person's own — in the plan, or kept unsaved when their save did not go through.
   */
  const takeText = useCallback(async (outlinePointId: string, cells: Readonly<Record<string, string>>, saved: string): Promise<boolean> => {
    const section = getPointSectionFromLookup(currentGeneration.current.outlineLookup, outlinePointId);
    if (!sermon || !section) return false;
    const ids = Object.keys(cells);
    const typing = () => JSON.stringify(ids.map((id) => currentGeneration.current.cellAuthoringVersion?.(id)));
    const typedBefore = typing();
    let laid = false;
    const settle = async (said: () => void) => {
      planTextBaseline?.confirm({ ...cells });
      await onSaved({ outlinePointId, savedNodeIds: ids, section, sentText: { ...cells } });
      if (mounted.current && currentGeneration.current.scope === scope) said();
    };
    const applying = planWriter.applyPlanProposal?.({ ...cells },
      Object.fromEntries(ids.map((id) => [id, generatedContentRef.current[id] ?? ''])), (published) => {
        laid = ids.every((id) => published[id] === cells[id]);
        if (mounted.current && currentGeneration.current.scope === scope && typing() === typedBefore) {
          currentGeneration.current.onGenerated({ outlinePointId, cells: published, section });
        }
      });
    if (!applying) {
      toast.info(t(applying === null ? 'plan.offer.changed' : DRAFT_STORAGE_ERROR));
      return false;
    }
    try {
      // A save another device answered differently is asked about above the plan; the words are kept there.
      if (await applying) {
        if (!sermon.planMode) {
          planWriter.initializePlanMode(sermon.id, 'ai').catch((error) => debugLog("Recording the plan editor failed — harmless", { error }));
        }
        await settle(() => toast.success(t(saved)));
      }
    } catch (error) {
      if (isOfflineQueuedError(error)) await settle(() => toast.info(t("connection.offlineBanner")));
      else {
        debugLog("Taking a plan text failed", { sermonId: sermon.id, outlinePointId, error });
        if (mounted.current && currentGeneration.current.scope === scope) toast.error(t(
          failureCode(error) === 'decision-changed' ? 'plan.offer.changed' : writeFailureTranslationKey(error, "errors.failedToSavePoint")));
      }
    }
    return laid;
  }, [onSaved, planTextBaseline, planWriter, scope, sermon, t]);

  const generateSermonPointContent = useCallback(async (outlinePointId: string) => {
    if (aiBlocked || !sermon || requests.current.get(outlinePointId) === scope) return;

    const key = planPointResultKey(sermon.userId, sermon.id, outlinePointId);
    const stillRunning = (items = inboxItems.current) => Boolean(items?.some(item => item.value.pointId === outlinePointId && item.state === 'pending'));
    const replaced = readPlanPointResult(key);
    if (replaced?.kind === 'pending' || stillRunning()) return;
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
      if (lookup && (stillRunning(await lookup) || !mounted.current || currentGeneration.current.scope !== scope)) return;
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

      const waiting = knownAnswers(outlinePointId, replaced);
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

      const now = currentGeneration.current;
      if (!mounted.current || now.scope !== scope) return;
      // He asked for a newer one: what was made before it is not a question any more.
      retireAnswers(outlinePointId, waiting);
      const answered: KnownAnswers = { ids: [], own: result };
      // Laid out by the structure the model was shown: a sub-point renamed or moved meanwhile keeps its id.
      const cells = planPointContentCells(answer, opening.point);
      const visible = generatedContentRef.current;
      const nothingWritten = Object.values(opening.cells).every((text) => !text.trim());
      if (nothingWritten && !now.isWriting?.(outlinePointId)
        && untouchedSince(opening, cells, getPointFromLookup(now.outlineLookup, outlinePointId), visible, now.cellAuthoringVersion)) {
        // There is nothing to compare it with: an empty point takes the answer as it comes.
        if (await takeText(outlinePointId, cells, "plan.contentGenerated")) retireAnswers(outlinePointId, answered);
      } else if (Object.entries(cells).every(([id, text]) => readsTheSame(visible[id] ?? '', text))) {
        retireAnswers(outlinePointId, answered);
        toast.info(t("plan.offer.same"));
      } else toast.success(t("plan.offer.ready"));
      await onAiSuccess?.();
    } catch (error) {
      debugLog("Plan generate failed", { sermonId: sermon.id, outlinePointId, error });
      if (attempt && definitiveGenerationFailure(error)) {
        if (replaced?.kind === 'ready') {
          // The answer he had before this request waits for him again.
          dismissPlanPointResult(key, attempt);
          retainPlanPointResult(key, replaced);
        } else retainPlanPointResult(key, { ...attempt, kind: 'failed', message: 'errors.failedToGenerateContent' }, attempt);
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
  }, [aiBlocked, cellAuthoringVersion, onAiSuccess, outlineLookup, planStyle, retireAnswers, scope, sermon, setGeneratingIds, t, takeText, waitForLookup]);

  const localResults = results?.scope === scope ? Object.fromEntries(
    Object.entries(results.points).filter(([, item]) => !closedInbox?.has(item.id))) : {};
  const { answers, unfinished: allUnfinished, pending: inboxPending } = usePlanAnswers(inbox.items, localResults, sermon, generatedContent);
  const writtenNow = JSON.stringify(Object.values(inboxPending).map(({ id }) => id));
  useEffect(() => {
    for (const id of JSON.parse(writtenNow) as string[]) awaitedHere.current.add(id);
  }, [writtenNow]);
  // A request this screen awaits is not left over: its button says that it runs.
  const unfinishedResults = Object.fromEntries(Object.entries(allUnfinished).filter(([, result]) =>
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
    if (local?.kind !== 'pending' && inboxPending[pointId] && !resume) return checkInboxResult(pointId, inboxPending[pointId].id);
    const attempt = local;
    if (attempt?.kind !== 'pending' || resume && !attempt.receiptMissing) return;
    requests.current.set(pointId, scope);
    if (resume) {
      sentHere.current.add(attempt.id);
      setGeneratingIds(previous => ({ ...previous, [pointId]: true }));
    }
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
      const code = (error as { code?: string } | null)?.code;
      if (code === AI_RESULT_PENDING || code === AI_RESULT_NOT_STARTED) awaitedHere.current.add(attempt.id);
      if (code === AI_RESULT_NOT_STARTED) {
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
  const running = Object.entries(unfinishedResults).flatMap(([pointId, result]) =>
    result.kind === 'pending' ? [JSON.stringify([pointId, result.id])] : []);
  const runningWait = useRunningResultWait(running, entry => {
    const [pointId] = JSON.parse(entry) as [string, string];
    // A check of this point already on its way is not asked twice.
    return requests.current.get(pointId) === scope ? Promise.resolve(false) : recoverPointResult(pointId);
  }, {
    sentHere: entry => sentHere.current.has((JSON.parse(entry) as [string, string])[1]),
    // "Never got it" may come before a request sent just before a reload is registered: asked a few more times.
    checks: entry => {
      const result = unfinishedResults[(JSON.parse(entry) as [string, string])[0]];
      return result?.kind === 'pending' && result.receiptMissing ? UNREGISTERED_CHECKS : RUNNING_RESULT_CHECKS;
    },
  });
  const waitingPointIds: Record<string, boolean> = Object.fromEntries(
    [...runningWait.waiting].map(entry => [(JSON.parse(entry) as [string, string])[0], true]));
  /** The person's check: an answer that stayed out of reach is waited for again; any other is asked once. */
  const checkPointResult = (pointId: string, resume = false) => {
    const result = unfinishedResults[pointId];
    const entry = result && JSON.stringify([pointId, result.id]);
    if (!resume && entry && runningWait.late.has(entry)) {
      runningWait.waitAgain(entry);
      return Promise.resolve();
    }
    return recoverPointResult(pointId, resume);
  };
  /** Lets go of the word that a request did not work out. */
  const dismissFailure = (pointId: string) => {
    const failed = unfinishedResults[pointId];
    if (ownerId && sermonId && failed?.kind === 'failed') dismissPlanPointResult(planPointResultKey(ownerId, sermonId, pointId), failed);
  };
  /** Every waiting answer as a text of its point (`planOffers.ts`); one whose point is gone is only words to copy or let go. */
  const answerOffers: PlanOfferSource[] = [];
  const detachedAnswers: PlanOrphanCell[] = [];
  for (const [pointId, answer] of sermon ? Object.entries(answers) : []) {
    const point = getPointFromLookup(outlineLookup, pointId);
    const known = knownAnswers(pointId, localResults[pointId]);
    if (!point) detachedAnswers.push({ id: pointId, text: answer.content, copyKey: answer.id, discard: async () => retireAnswers(pointId, known) });
    else if (!answer.checking) {
      const cells = planPointContentCells(answer, point);
      const asked = answer.startedAtMs === undefined ? undefined : { earliestMs: answer.startedAtMs, latestMs: answer.startedAtMs };
      answerOffers.push({ id: answer.id, pointId, kind: 'ai', cells,
        latest: sentHere.current.has(answer.id) || answer.origin?.opening === true,
        fresh: sentHere.current.has(answer.id) || awaitedHere.current.has(answer.id),
        ...(asked && { times: Object.fromEntries(Object.keys(cells).map((id) => [id, asked])) }),
        outdated: answer.origin?.context === false, retire: () => retireAnswers(pointId, known) });
    }
  }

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
    const proposal = carriedAnswer(inboxItems.current, { ...generatedContentRef.current, ...contentByNodeId }, outlinePointId,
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
  }, [closeAfterConfirmation, onSaved, planTextBaseline, planWriter, sermon, t]);

  // Wired after definition so the refusal message can re-enter it.
  saveSermonPointRef.current = saveSermonPoint;

  return {
    generateSermonPointContent,
    /** Texts of the AI waiting for their point, and those whose point is gone. */
    answerOffers,
    detachedAnswers,
    /** Points whose request has no answer: still running somewhere, or not worked out. */
    unfinishedResults,
    /** Points whose answer the screen is waiting for by itself: their buttons spin, a line in the point says it is on its way. */
    waitingPointIds,
    recoverPointResult: checkPointResult,
    dismissFailure,
    takeText,
    saveSermonPoint,
  };
}

function definitiveGenerationFailure(error: unknown): boolean {
  const outcome = error as { status?: number; code?: string; operationEnded?: boolean } | null | undefined;
  return isUsageCapReachedError(error) || outcome?.operationEnded === true
    || outcome?.code === AI_RESULT_UNAVAILABLE || outcome?.code === AI_RESULT_CONFLICT
    || [400, 403, 404, 409, 422].includes(outcome?.status ?? 0);
}
