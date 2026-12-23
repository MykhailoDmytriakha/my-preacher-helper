"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";

import { useEditorValues } from '@/components/ui/useEditorValue';
import { isOfflineQueuedError, isStaleWriteError } from "@/services/conflictSafeUpdate.client";
import { planTextConflictValues } from "@/services/sermons.client";
import { newClientId } from "@/utils/clientId";
import { debugLog } from "@/utils/debugMode";
import { failureCode } from "@/utils/failureCode";
import { liveNodeIds, mergeStoredPlanText, mergeStoredSavedFlags, readPlanText } from "@/utils/planText";
import { findOutlinePointLocation } from "@/utils/subPoints";
import { normalizeCapitalizedTitle } from "@/utils/textNormalization";
import { writeFailureTranslationKey } from "@/utils/writeRecovery";

import { orphanedCells } from "../OrphanedPlanText";
import { showDirtyPlanCells, showPlanCellDrafts } from "../planDraftCheckpoint";
import { usePlanTextBaseline } from "../planTextBaseline";
import { usePlanWriter } from "../planWriter";
import { usePendingPlanCells } from "../usePendingPlanCells";
import usePlanTextDraft, { type PlanCellBackupAuthority } from "../usePlanTextDraft";
import { useSettledPlanCells } from '../useSettledPlanCells';

import type { DurablePlanState } from "../planDraftCheckpoint";
import type { SermonSectionKey } from "../types";
import type { ObservedTextAppend } from '@/components/ui/richMarkdownComposition';
import type { Sermon, SermonOutline, SermonPoint } from "@/models/models";

const SAVE_POINT_ERROR_KEY = "errors.failedToSavePoint";
const containsParagraph = (text: string, paragraph: string) => ("\n\n" + text + "\n\n").includes("\n\n" + paragraph + "\n\n");

/**
 * EVERY WRITE THE HAND-WRITTEN PLAN MAKES — and there are only two kinds now.
 *
 *   TEXT     → `planText.<nodeId>`, one key per node, through the client SDK
 *   SKELETON → `sermon.outline`, through `updateSermonOutline`, merged by point id
 *
 * This hook used to carry a serialized write queue, a carry-forward of the last written
 * section, an assembly pass against a chosen skeleton, and a compensating rollback. All of
 * it existed to stop one save from overwriting another and to keep a STORED assembled
 * document in step with the data. Neither problem exists any more: a leaf-path write cannot
 * touch a neighbouring key, and the document is assembled at read time (`utils/planText.ts`).
 *
 * What is left is what the work actually is: put text under a node, add a node, remove a
 * node. The ordering rules below are the only subtlety, and each says why it is that way.
 */

interface UseManualConspectusParams {
  sermon: Sermon | null;
  confirmedRevision?: number;
  draftScope?: { owner: string | null; sermonId: string; state?: DurablePlanState | null; frozen: boolean; backupAuthority?: PlanCellBackupAuthority };
  retainOrphan?: (nodeId: string, text: string) => Promise<boolean>;
  mode?: 'manual' | 'note';
  t: (key: string, options?: Record<string, unknown>) => string;
}

export interface ManualConspectus {
  draft: ReturnType<typeof usePlanTextDraft>;
  livePlanNodes: Set<string>;
  contentByNodeId: Record<string, string>;
  userActionValues: Record<string, string>;
  rescuedAppend?: { nodeId: string; append: ObservedTextAppend };
  isTransferringText: (nodeId: string) => boolean;
  foreignValuesBeforeAction: Record<string, { value: string }>;
  busyNodeIds: ReadonlySet<string>;
  savedNodeIds: Record<string, boolean>;
  modifiedNodeIds: Record<string, boolean>;
  /** Cells whose write is queued offline — unconfirmed however clean the screen looks. */
  pendingNodeIds: Set<string>;
  /** The queued words of those cells — see `usePendingPlanCells`. */
  setNodeContent: (nodeId: string, text: string) => void;
  /** Put recovered cells back into the editor, marked unsaved so they will be written. */
  restoreCells: (cells: Record<string, string>) => boolean;
  applyProposal: (cells: Record<string, string>, before: Record<string, string>) => Promise<boolean> | null | undefined;
  /** Puts words into the cells unsaved, as if he had typed them; false when the cells changed meanwhile. */
  layProposal: (cells: Record<string, string>, before: Record<string, string>) => Promise<boolean>;
  /** Drop unsaved cells the person chose to let go (their node is gone and they have seen the text). */
  discardCells: (nodeIds: string[]) => void;
  /** False when nothing was written: the words are still unsaved. */
  savePoint: (pointId: string, section: SermonSectionKey, nodeIds: string[]) => Promise<boolean>;
  /** Writes exactly these cells now, through the same ordered path as the save button. */
  saveCells: (nodeIds: string[]) => Promise<boolean>;
  addPoint: (section: SermonSectionKey, title: string) => void;
  addSubPoint: (pointId: string, title: string) => void;
  /** Rename a point or sub-point where its text is written — empty names are refused. */
  renamePoint: (pointId: string, title: string) => void;
  renameSubPoint: (pointId: string, subPointId: string, title: string) => void;
  deletePoint: (pointId: string) => Promise<void>;
  deleteSubPoint: (pointId: string, subPointId: string) => Promise<void>;
  hasPendingDeletion: () => boolean;
  saveBeforeLeaving: () => Promise<boolean>;
  /** Persists every cell still holding unsaved text. False means something refused. */
  saveModified: () => Promise<boolean>;
}

const emptyOutline = (): SermonOutline => ({ introduction: [], main: [], conclusion: [] });

export function useManualConspectus({
  sermon,
  confirmedRevision,
  draftScope,
  retainOrphan,
  t,
  mode = 'manual',
}: UseManualConspectusParams): ManualConspectus {
  const planWriter = usePlanWriter();
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  const { value: bufferedCells, observe: setContentByNodeId, act: changeContentByNodeId, userActionValues, foreignValuesBeforeAction } = useEditorValues();
  const ownedCells = draftScope?.state?.checkpoint.planCellDrafts;
  const contentByNodeId = useMemo(() => showPlanCellDrafts(bufferedCells, ownedCells), [bufferedCells, ownedCells]);
  // Hold only the cells being written by a rescue until its outcome is known. No predicted text marker.
  const [busyNodeIds, setBusyNodeIds] = useState<ReadonlySet<string>>(new Set());
  const busyNodes = useRef<ReadonlySet<string>>(new Set());
  const pendingDeletion = useRef<Promise<boolean> | null>(null);
  const setBusy = useCallback((ids: string[]) => {
    busyNodes.current = new Set(ids);
    setBusyNodeIds(busyNodes.current);
  }, []);
  const isTransferringText = useCallback((nodeId: string) => busyNodes.current.has(nodeId), []);
  const [rescuedAppend, setRescuedAppend] = useState<ManualConspectus["rescuedAppend"]>();
  const [savedNodeIds, setSavedNodeIds] = useState<Record<string, boolean>>({});
  const [bufferedEdits, setModifiedNodeIds] = useState<Record<string, boolean>>({});
  const checkpoint = draftScope?.state?.checkpoint;
  const modifiedNodeIds = useMemo(() => showDirtyPlanCells(bufferedEdits, checkpoint), [bufferedEdits, checkpoint]);
  const showSettled = useCallback((cells: Record<string, string>) => {
    setContentByNodeId(previous => ({ ...previous, ...cells }));
    setModifiedNodeIds(previous => ({ ...previous, ...Object.fromEntries(Object.keys(cells).map(id => [id, false])) }));
  }, [setContentByNodeId]);
  useSettledPlanCells(draftScope?.state, showSettled);

  /** What the server held for each cell when this screen took it — see `planTextBaseline.ts`. */
  const baseline = usePlanTextBaseline(sermon?.id);

  /** Cells whose write sits in the offline queue — see `usePendingPlanCells`. */
  const { nodeIds: pendingNodeIds, refresh: refreshPending } =
    usePendingPlanCells(sermon);
  const livePlanNodes = useMemo(() => liveNodeIds(sermon?.outline), [sermon?.outline]);
  const draft = usePlanTextDraft({
    uid: draftScope?.owner, sermonId: draftScope?.sermonId, liveNodeIds: livePlanNodes, frozen: draftScope?.frozen,
    backupAuthority: draftScope?.backupAuthority,
  });
  const { prepareTransferCapture, refreshLegacy } = draft;

  const sermonRef = useRef<Sermon | null>(sermon);
  useEffect(() => {
    sermonRef.current = sermon;
  }, [sermon]);

  /**
   * The cells as they are RIGHT NOW. A save takes a moment and people keep typing while it
   * flies; marking a node "saved" on the answer alone declared text that was never sent,
   * and the next departure then left without it.
   */
  const contentRef = useRef(contentByNodeId);
  useEffect(() => {
    contentRef.current = contentByNodeId;
  }, [contentByNodeId]);

  /**
   * WRITES FOR THE SAME NODE GO IN ORDER, AND EACH READS THE TEXT AT ITS TURN.
   *
   * Pressing Save twice does not queue two requests politely: the answers can come back in
   * either order, and the older one landing last rewrote `planText.<id>` with the earlier
   * text — while the newer edit had already been marked clean, so nothing looked wrong.
   *
   * This is NOT the section-wide queue that was removed: leaf writes to DIFFERENT nodes
   * still proceed freely. Only the ordering of writes is fixed, and the payload is taken
   * when the turn comes, so the last write always carries the latest text.
   */
  const writeChainRef = useRef<Promise<unknown>>(Promise.resolve());

  /** Which cells hold unsaved edits — read by the seeding effect without re-running it. */
  const modifiedRef = useRef(modifiedNodeIds);
  useEffect(() => {
    modifiedRef.current = modifiedNodeIds;
  }, [modifiedNodeIds]);

  /**
   * The skeleton this screen OPENED with. `updateSermonOutline` merges against it by point
   * id, which is what lets a point added on a phone survive a save from a laptop that never
   * saw it. Only an answered local outline edit may advance it.
   */
  const confirmedOutlineRef = useRef<SermonOutline | null | undefined>(undefined);
  useEffect(() => {
    confirmedOutlineRef.current = undefined;
  }, [sermon?.id]);

  /**
   * Seed the cells from storage — understanding BOTH shapes, because production and local
   * share one database and a sermon stays in the old shape until its first save. Local
   * edits win over the seed: a refresh must not wipe what is being typed.
   */
  useEffect(() => {
    // The baseline follows storage even when there is nothing to seed: an empty map is still
    // the answer to "what did the server have", and a cell first written elsewhere must not
    // be silently overwritten just because this screen opened before it existed.
    //
    // A cell is skipped when it is being TYPED INTO or when its write is still QUEUED. The
    // second is easy to miss and costly: the queued text is mirrored into the sermon so the
    // screen keeps showing it, and adopting that mirror would make this screen vouch for words
    // no server has seen.
    const queued = refreshPending();
    baseline.adopt(
      sermonRef.current,
      (nodeId) => Boolean(modifiedRef.current[nodeId]) || queued.has(nodeId),
      confirmedRevision,
    );

    const stored = readPlanText(sermonRef.current);

    /**
     * STORAGE WINS EXCEPT WHERE SOMETHING IS BEING TYPED.
     *
     * Laying the screen over storage unconditionally meant a save made on the phone could
     * never arrive: it landed in the sermon and was immediately covered by this screen's
     * older copy, even for cards nobody had touched. Only a cell with unsaved edits may
     * outrank what storage holds.
     */
    /**
     * QUEUED COUNTS THE SAME AS BEING TYPED INTO.
     *
     * Only "modified" used to survive here, so an offline save — which settles its cells —
     * lost its protection the moment anything refreshed the sermon: storage handed back the
     * older paragraph, the person rewrote it not knowing what they already had, and the
     * replay then buried the first version. The baseline already knew about queued cells;
     * the text on screen has to know it too, or the two disagree about the same cell.
     */
    const keepScreen = (nodeId: string) => Boolean(modifiedRef.current[nodeId]) || queued.has(nodeId);
    setContentByNodeId((previous) => mergeStoredPlanText(previous, stored, keepScreen));
    setSavedNodeIds((previous) => mergeStoredSavedFlags(previous, stored, keepScreen));
    // `draft` too: an old sermon keeps its per-point text only there (readPlanText), and this editor stays mounted
    // when a preaching copy settles into the live document — without it the copy's words stayed on screen.
  }, [baseline, confirmedRevision, refreshPending, sermon?.planText, sermon?.plan, sermon?.draft, setContentByNodeId]);

  /**
   * WHAT THE SERVER TURNED OUT TO HOLD, kept until the person decides what to do about it.
   *
   * Deliberately NOT adopted on arrival. Adopting immediately made "press Save again means mine
   * wins" true in a way nobody agreed to: two quick presses are both already queued, so the
   * second one ran with the freshly adopted baseline and overwrote the other device before the
   * warning had even been read. Consent has to be an act taken AFTER the message, which is what
   * the button below is.
   */
  const contestedRef = useRef<Record<string, string | null>>({});
  const contestedRevisions = useRef<Record<string, number | null>>({});

  /** Is this a conflict rather than an ordinary failure? Remembers what the server holds. */
  const isConflict = useCallback((error: unknown): boolean => {
    const theirs = planTextConflictValues(error);
    if (!theirs) return false;
    contestedRef.current = { ...contestedRef.current, ...theirs };
    const revision = isStaleWriteError(error) ? error.engineRevision ?? null : null;
    Object.keys(theirs).forEach(nodeId => { contestedRevisions.current[nodeId] = revision; });
    debugLog("Manual plan save refused: another device holds newer text", { nodes: Object.keys(theirs) });
    return true;
  }, []);

  /** `saveModified` re-entered from the message below, without a circular dependency. */
  const saveModifiedRef = useRef<(() => Promise<boolean>) | null>(null);

  const announceRefusal = useCallback(() => {
    toast.error(t("plan.saveRefusedByOtherDevice"), {
      // A conflict is not a passing notice: it stays until answered, and one at a time.
      id: "plan-save-refused",
      duration: Infinity,
      action: {
        label: t("plan.saveRefusedKeepMine"),
        onClick: () => {
          // NOW the baseline moves — because the person read the message and chose. The next
          // write states what the server really holds, so it is accepted and theirs is replaced.
          baseline.observe(contestedRef.current, contestedRevisions.current);
          contestedRef.current = {};
          contestedRevisions.current = {};
          void saveModifiedRef.current?.();
        },
      },
    });
  }, [baseline, t]);

  /** The single entry for personal text changes; a refused batch changes no cells. */
  const changeOwnCells = useCallback((cells: Record<string, string>): boolean => {
    if (Object.keys(cells).some(id => busyNodes.current.has(id))) return false;
    contentRef.current = { ...contentRef.current, ...cells };
    setRescuedAppend(previous => previous && previous.nodeId in cells ? undefined : previous);
    changeContentByNodeId(previous => ({ ...previous, ...cells }));
    setModifiedNodeIds(previous => ({
      ...previous,
      ...Object.fromEntries(Object.keys(cells).map((id) => [id, true])),
    }));
    return true;
  }, [changeContentByNodeId]);

  const setNodeContent = useCallback((nodeId: string, text: string) => {
    changeOwnCells({ [nodeId]: text });
  }, [changeOwnCells]);

  /**
   * Writes the given nodes' text, each under its own key, and mirrors it into the sermon in
   * memory. Separate keys cannot collide, so no ordering is needed BETWEEN nodes — but the
   * same node saved from two devices still races, which is what the stated baseline settles.
   */
  const writeText = useCallback(async (
    changedText: Record<string, string>
  ) => {
    const currentSermon = sermonRef.current;
    if (!currentSermon) return;

    // The engine writer lays the text into the document the screen renders; a cell whose write
    // is still queued keeps judging by its last confirmed baseline (`pendingPlanTextNodeIds`).
    await planWriter.savePlanText(currentSermon.id, changedText, [], {
      userId: currentSermon.userId,
      baselineByNodeId: baseline.forNodes(Object.keys(changedText)),
      revisionsByNodeId: baseline.revisionsForNodes(Object.keys(changedText)),
    });

    /**
     * THE FIRST SAVE FROM THIS EDITOR RECORDS THAT THE PLAN LIVES HERE.
     *
     * Otherwise the toggle is the only way to say it, and nobody discovers a toggle they have
     * no reason to look for: every shortcut kept opening the paired screen, where this plan's
     * sub-point text is not shown at all. Only when NOTHING is recorded — an explicit choice is
     * never overruled by merely typing.
     */
    if (!currentSermon.planMode) {
      planWriter.initializePlanMode(currentSermon.id, mode)
        .catch((error) => debugLog("Recording the plan editor failed — harmless", { error }));
    }

    baseline.confirm(changedText);
    /**
     * A CELL THAT JUST SAVED IS NO LONGER CONTESTED, and forgetting to say so costs a false
     * conflict later: a batch refused because of ONE card reports the server's values for ALL of
     * them, the retry then saves the innocent ones, and "keep mine" would roll their baseline
     * back to a value that is two saves old — refusing this screen's own next edit.
     */
    Object.keys(changedText).forEach(nodeId => {
      delete contestedRef.current[nodeId];
      delete contestedRevisions.current[nodeId];
    });
    refreshPending();
  }, [baseline, mode, planWriter, refreshPending]);

  /**
   * Marks as saved only the nodes whose text still matches what was actually sent, and
   * RETURNS the ones that did not — someone kept typing while the write was in flight.
   *
   * The count cannot be read back from state here: `setModifiedNodeIds` has not rendered
   * yet, so a ref would still hold the pre-save value and report everything as unsaved.
   */
  const settle = useCallback((sent: Record<string, string>): string[] => {
    const settled = Object.keys(sent).filter((id) => (contentRef.current[id] ?? "") === sent[id]);
    setSavedNodeIds((previous) => ({
      ...previous,
      ...Object.fromEntries(settled.map((id) => [id, true])),
    }));
    setModifiedNodeIds((previous) => ({
      ...previous,
      ...Object.fromEntries(settled.map((id) => [id, false])),
    }));

    return Object.keys(sent).filter((id) => !settled.includes(id));
  }, []);

  /**
   * THE ONE WRITE PATH FOR CELL TEXT — the save button and an accepted proposal both end here,
   * so ordering, the offline queue and the other-device refusal behave the same for both.
   */
  const writeCells = useCallback(async (toSend: string[]): Promise<boolean> => {
    // Declared out here so the offline branch below can settle exactly what was sent.
    let sent: Record<string, string> = {};
    try {
      if (toSend.length === 0 || toSend.some(id => busyNodes.current.has(id))) return false;

      // The payload is built when the turn comes, not when the button was pressed: a second
      // press while the first is in flight then writes the CURRENT text, not a stale copy.
      const run = async () => {
        sent = Object.fromEntries(toSend.map((id) => [id, contentRef.current[id] ?? ""]));
        await writeText(sent);
        settle(sent);
      };

      const queued = writeChainRef.current.then(run, run);
      writeChainRef.current = queued.catch(() => undefined);
      await queued;

      if (mounted.current) toast.success(t("plan.pointSaved"));
      return true;
    } catch (error) {
      if (!mounted.current) return false;
      if (failureCode(error) === 'resolve-version-first') return false;
      /**
       * QUEUED IS NOT REFUSED. Offline the guard cannot compare anything, so it stores the
       * intent in the durable outbox and says so by throwing. The text is owned by something
       * that survives a closed tab and will be replayed through the same guard on reconnect —
       * so the cells stop counting as unsaved, and nobody is told their work failed. It is
       * also not announced as saved: the server has never seen it.
       */
      if (isOfflineQueuedError(error)) {
        settle(sent);
        toast.info(t("connection.offlineBanner"));
        return true;
      }
      /**
       * A REFUSAL IS AN ANSWER, NOT A WALL — but the way out is a button in the message, not
       * the next press. The cells stay unsaved with the text on screen; nothing is overwritten
       * until the person reads what happened and says "keep mine".
       */
      if (isConflict(error)) {
        announceRefusal();
        return false;
      }
      debugLog("Manual plan save failed", { nodeIds: toSend, error });
      toast.error(t(writeFailureTranslationKey(error, SAVE_POINT_ERROR_KEY)));
      return false;
    }
  }, [announceRefusal, isConflict, settle, t, writeText]);

  const savePoint = useCallback(async (
    pointId: string,
    _section: SermonSectionKey,
    nodeIds: string[]
  ) => {
    /**
     * ONLY THE CELLS THIS SCREEN ACTUALLY CHANGED.
     *
     * Sending every cell of the point looked harmless — they are separate keys — but a key
     * sent is a key overwritten. A sub-point edited on the phone was destroyed by pressing
     * Save on the laptop for its parent, because the untouched, stale sub-point text rode
     * along. Leaf paths protect neighbours only if neighbours are not in the payload.
     *
     * A cell that was never modified here has nothing to contribute; if nothing was
     * modified at all, the point's own cell is sent so pressing Save still means something.
     */
    if (nodeIds.some(id => busyNodes.current.has(id))) return false;
    const changed = nodeIds.filter((id) => modifiedNodeIds[id]);
    return writeCells(changed.length > 0 ? changed : [pointId]);
  }, [modifiedNodeIds, writeCells]);

  /** Unsaved cells the person let go after seeing them (their node was removed elsewhere). */
  const forgetCells = useCallback((nodeIds: string[]) => {
    const dropped = new Set(nodeIds);
    const keep = <T,>(previous: Record<string, T>) => Object.fromEntries(Object.entries(previous).filter(([id]) => !dropped.has(id)));
    contentRef.current = keep(contentRef.current);
    setContentByNodeId(keep);
    setSavedNodeIds(keep);
    setModifiedNodeIds(keep);
  }, [setContentByNodeId]);

  const discardCells = useCallback((nodeIds: string[]) => {
    if (nodeIds.some(nodeId => busyNodes.current.has(nodeId))) return;
    forgetCells(nodeIds);
    void planWriter.discardPlanText?.(nodeIds).catch(() => toast.error(t(SAVE_POINT_ERROR_KEY)));
  }, [forgetCells, planWriter, t]);

  const saveModified = useCallback(async (): Promise<boolean> => {
    const unsaved = Object.entries(modifiedNodeIds).filter(([, isDirty]) => isDirty).map(([id]) => id);
    if (unsaved.length === 0) return true;
    /**
     * A cell whose node is gone is not written: under a dead id no screen would ever show it
     * again. It stays in the OrphanedPlanText area, and the save reports "not everything" so a
     * departure waits until the person copies it or lets it go. An EMPTY one holds nothing to
     * decide about and no control to decide with — it is let go here, or leaving would wait
     * for a choice the screen never offers.
     */
    const live = liveNodeIds(sermonRef.current?.outline);
    const dirty = unsaved.filter((id) => live.has(id));
    const held = orphanedCells(contentRef.current, modifiedNodeIds, live).map((cell) => cell.id);
    const blank = unsaved.filter((id) => !live.has(id) && !held.includes(id));
    if (blank.length > 0) discardCells(blank);
    const orphaned = held.length > 0;
    // Leaving waits for the person's decision about that text — say why, or the page just sits there.
    if (orphaned) toast.warning(t("plan.orphanedBlocksLeaving"));
    if (dirty.length === 0) return !orphaned;

    /**
     * ONE WRITE FIRST, AND CELL BY CELL ONLY IF THAT ONE IS REFUSED.
     *
     * Both extremes were tried and both were wrong. Sending everything in one transaction made
     * a single conflicting card refuse ALL of them, so paragraphs nobody else had touched
     * failed to save on the way out. Sending each cell separately fixed that and bought it with
     * a round trip per cell — thirty unsaved cards became thirty transactions, which on a phone
     * is a navigation that hangs for half a minute.
     *
     * The two only conflict while the write is assumed to fail. It almost never does: the happy
     * path is one write, and the expensive per-cell pass runs exactly when it earns its cost —
     * after a refusal, to find WHICH card is actually in conflict and save the rest.
     */
    const outcome = { saved: true, refused: false, queued: false, failed: undefined as unknown };

    const attempt = async (nodeIds: string[]): Promise<'ok' | 'refused' | 'queued' | 'failed'> => {
      let sent: Record<string, string> = {};
      try {
        // Same ordering guarantee as savePoint — and the same "read the text at your turn".
        const run = async () => {
          sent = Object.fromEntries(nodeIds.map((id) => [id, contentRef.current[id] ?? ""]));
          await writeText(sent);
        };
        const queued = writeChainRef.current.then(run, run);
        writeChainRef.current = queued.catch(() => undefined);
        await queued;

        /**
         * "SAVED" MEANS NOTHING IS LEFT UNSAVED — not "the request succeeded".
         *
         * A departure calls this and travels on `true`. If someone kept typing while the write
         * was in flight, that newer text was never sent — and answering `true` walked away
         * from it. Reporting the real state keeps the caller here, where pressing again saves
         * what is now on screen.
         */
        if (settle(sent).length > 0) outcome.saved = false;
        return 'ok';
      } catch (error) {
        // Offline the outbox has the text and will replay it — leaving is safe.
        if (isOfflineQueuedError(error)) {
          outcome.queued = true;
          if (settle(sent).length > 0) outcome.saved = false;
          return 'queued';
        }
        if (isConflict(error)) {
          outcome.refused = true;
          outcome.saved = false;
          return 'refused';
        }
        outcome.failed = error;
        outcome.saved = false;
        return 'failed';
      }
    };

    const together = await attempt(dirty);
    if (together === 'refused' && dirty.length > 1) {
      // The batch named no culprit, so ask each cell in turn: the ones nobody else touched
      // still save, and only the genuinely conflicting card is left unsaved and reported.
      outcome.refused = false;
      for (const nodeId of dirty) {
        if (await attempt([nodeId]) === 'failed') break;
      }
    }

    if (outcome.failed !== undefined) {
      debugLog("Saving before leaving failed", { error: outcome.failed });
      toast.error(t(writeFailureTranslationKey(outcome.failed, SAVE_POINT_ERROR_KEY)));
      return false;
    }
    // One message for the whole departure, not one per cell.
    if (outcome.queued) toast.info(t("connection.offlineBanner"));
    if (outcome.refused) announceRefusal();
    return outcome.saved && !orphaned;
  }, [announceRefusal, discardCells, isConflict, modifiedNodeIds, settle, t, writeText]);

  // Wired after definition so the refusal message can re-enter it without a circular hook.
  saveModifiedRef.current = saveModified;

  /** Returns whether the skeleton actually reached storage — deletions need the answer. */
  const persistOutline = useCallback(async (nextOutline: SermonOutline): Promise<boolean> => {
    const currentSermon = sermonRef.current;
    if (!currentSermon) return false;

    if (confirmedOutlineRef.current === undefined) {
      confirmedOutlineRef.current = currentSermon.outline ?? null;
    }
    const baseOutline = confirmedOutlineRef.current;

    try {
      const saved = await planWriter.updateSermonOutline(currentSermon.id, nextOutline, baseOutline, "preferMine");
      if (saved) confirmedOutlineRef.current = saved;
      return true;
    } catch (error) {
      debugLog("Manual plan outline write failed", { sermonId: currentSermon.id, error });
      toast.error(t(writeFailureTranslationKey(error, "errors.failedToSaveOutline")));
      return false;
    }
  }, [planWriter, t]);

  /**
   * A DELETED NODE MUST NOT KEEP THOUGHTS ATTACHED TO IT — the structure editor detaches
   * them, and this screen deletes the same nodes. Left attached, a thought points at
   * something that no longer exists: invisible everywhere, and reported as an orphan
   * nobody can go and find.
   */
  const detachThoughtsFrom = useCallback((
    matches: (thought: Sermon["thoughts"][number]) => boolean
  ) => {
    const currentSermon = sermonRef.current;
    if (!currentSermon) return;

    const affected = (currentSermon.thoughts ?? []).filter(matches);
    if (affected.length === 0) return;

    affected.forEach((thought) => {
      const detached = { ...thought, outlinePointId: null, subPointId: null };
      planWriter.updateThought(currentSermon.id, detached as typeof thought, thought)
        .catch((error) => debugLog("Detaching a thought from a deleted node failed", { id: thought.id, error }));
    });
  }, [planWriter]);

  const sectionOfPoint = useCallback((pointId: string): SermonSectionKey | null => {
    const outline = sermonRef.current?.outline;
    if (!outline) return null;
    const sections: SermonSectionKey[] = ["introduction", "main", "conclusion"];
    return sections.find((section) =>
      (outline[section] ?? []).some((point) => point.id === pointId)
    ) ?? null;
  }, []);

  const mapPoints = (
    outline: SermonOutline,
    change: (points: SermonPoint[]) => SermonPoint[]
  ): SermonOutline => ({
    introduction: change(outline.introduction ?? []),
    main: change(outline.main ?? []),
    conclusion: change(outline.conclusion ?? []),
  });

  const addPoint = useCallback((section: SermonSectionKey, title: string) => {
    const text = normalizeCapitalizedTitle(title);
    if (!text) return;

    // Never build the next skeleton from one that is not loaded: against a merge that reads
    // "in the baseline, absent from mine" as a deletion, an empty fallback is an instruction
    // to delete every point.
    const currentSermon = sermonRef.current;
    if (!currentSermon) return;

    const outline = currentSermon.outline ?? emptyOutline();
    // Only the skeleton is written. The document is assembled at read time, so the new point
    // shows up everywhere at once — no second write to keep a stored copy in step.
    void persistOutline({
      ...emptyOutline(),
      ...outline,
      [section]: [...(outline[section] ?? []), { id: newClientId(), text }],
    });
  }, [persistOutline]);

  /**
   * RENAMING BELONGS WHERE THE TEXT IS WRITTEN.
   *
   * A point's wording is refined while filling it in — that is when you discover what it is
   * actually about. Without this the only way to change a heading was to leave for the
   * structure editor and come back, which is why plans here carried headings their author had
   * already outgrown.
   *
   * An empty name is refused rather than stored: a nameless point is unreachable in every
   * list, and "I cleared the field" is never a request for that.
   */
  const renamePoint = useCallback((pointId: string, title: string) => {
    const text = normalizeCapitalizedTitle(title);
    const outline = sermonRef.current?.outline;
    if (!text || !outline) return;
    void persistOutline(mapPoints(outline, (points) => points.map((point) => (
      point.id === pointId ? { ...point, text } : point
    ))));
  }, [persistOutline]);

  const renameSubPoint = useCallback((pointId: string, subPointId: string, title: string) => {
    const text = normalizeCapitalizedTitle(title);
    const outline = sermonRef.current?.outline;
    if (!text || !outline) return;
    void persistOutline(mapPoints(outline, (points) => points.map((point) => (
      point.id === pointId
        ? {
            ...point,
            subPoints: (point.subPoints ?? []).map((sub) => (
              sub.id === subPointId ? { ...sub, text } : sub
            )),
          }
        : point
    ))));
  }, [persistOutline]);

  const addSubPoint = useCallback((pointId: string, title: string) => {
    const text = normalizeCapitalizedTitle(title);
    if (!text) return;

    const outline = sermonRef.current?.outline;
    if (!outline) return;

    // Positions spaced by 1000 so a later drag can land between neighbours without
    // renumbering the rest — the same spacing the structure editor uses.
    void persistOutline(mapPoints(outline, (points) => points.map((point) => {
      if (point.id !== pointId) return point;
      const existing = point.subPoints ?? [];
      const maxPosition = existing.length > 0 ? Math.max(...existing.map((sub) => sub.position)) : 0;
      return {
        ...point,
        subPoints: [...existing, { id: newClientId(), text, position: maxPosition + 1000 }],
      };
    })));
  }, [persistOutline]);

  const removeSubPoint = useCallback(async (pointId: string, subPointId: string) => {
    const currentSermon = sermonRef.current;
    if (!currentSermon?.outline || busyNodes.current.size) return false;
    const { id: sermonId } = currentSermon;
    const location = findOutlinePointLocation(currentSermon.outline, pointId);
    if (!location?.outlinePoint.subPoints?.some(subPoint => subPoint.id === subPointId)) return false;

    const rescued = contentRef.current[subPointId] ?? "";
    const parent = contentRef.current[pointId] ?? "";
    const separator = parent.endsWith("\n\n") ? "" : parent.endsWith("\n") ? "\n" : "\n\n";
    const containsRescue = containsParagraph(parent, rescued);
    const parentText = !parent.trim() ? rescued : containsRescue ? parent : parent + separator + rescued;
    const ids = [pointId, subPointId];
    const stored = readPlanText(currentSermon);
    // Bind the source to the stored copy this editor had before any local edits.
    const basis = baseline.forNodes(ids);
    const transfer = rescued.trim() ? {
      parentText,
      openingText: baseline.displayedForNode(subPointId),
      parentOpeningText: baseline.displayedForNode(pointId),
      baselineByNodeId: basis,
      revisionsByNodeId: baseline.revisionsForNodes(ids),
      draftCaptureScope: prepareTransferCapture(pointId, subPointId, parent, rescued),
    } : undefined;

    setBusy(ids);
    try {
      const removal = await planWriter.removeSubPoint(sermonId, pointId, subPointId, transfer);
      if (sermonRef.current?.id !== sermonId) return false;
      if (removal.kind === 'absent') {
        const exists = liveNodeIds(removal.outline).has(subPointId);
        if (exists) return false;
        // A legacy client may remove only the heading. Keep the exact words from the
        // confirmed action if the surviving point and the retired cell hold neither copy.
        const needsCopy = transfer && removal.sourceText !== rescued
          && !containsParagraph(removal.parentText ?? "", rescued);
        if (!modifiedRef.current[subPointId]) {
          const retained = needsCopy && await retainOrphan?.(subPointId, rescued).catch(error => {
            debugLog("Keeping an independent plan cell failed", { sermonId, subPointId, error });
            return false;
          });
          if (!mounted.current) return !needsCopy;
          if (retained) refreshLegacy();
          if (!needsCopy || retained) forgetCells([subPointId]);
          else {
            contentRef.current = { ...contentRef.current, [subPointId]: rescued };
            modifiedRef.current = { ...modifiedRef.current, [subPointId]: true };
            setContentByNodeId(previous => ({ ...previous, [subPointId]: rescued }));
            setModifiedNodeIds(previous => ({ ...previous, [subPointId]: true }));
            toast.error(t(SAVE_POINT_ERROR_KEY));
          }
        }
        if (needsCopy && mounted.current) toast.warning(t("plan.orphanedBody"));
        return !needsCopy;
      }

      confirmedOutlineRef.current = removal.outline;
      if (transfer) {
        const observed = readPlanText(sermonRef.current)[pointId] ?? "";
        // Retire text Undo at the boundary where the outline loses the source cell.
        if (observed === parentText || observed === (stored[pointId] ?? "")) {
          setRescuedAppend({ nodeId: pointId, append: { before: parent, after: parentText } });
          contentRef.current = { ...contentRef.current, [pointId]: parentText };
          setContentByNodeId(previous => ({ ...previous, [pointId]: parentText }));
          settle({ [pointId]: parentText });
        }
        baseline.confirm({ [pointId]: parentText, [subPointId]: "" });
        if (!currentSermon.planMode) void planWriter.initializePlanMode(sermonId, mode)
          .catch(error => debugLog("Recording the plan editor failed", { error }));
      }
      forgetCells([subPointId]);
      return true;
    } catch (error) {
      debugLog("Manual plan sub-point removal failed", { sermonId, subPointId, error });
      if (mounted.current) toast.error(t(writeFailureTranslationKey(error, transfer ? SAVE_POINT_ERROR_KEY : "errors.failedToSaveOutline")));
      return false;
    } finally {
      refreshPending();
      setBusy([]);
    }
  }, [baseline, forgetCells, mode, planWriter, prepareTransferCapture, refreshLegacy, refreshPending, retainOrphan, setBusy, setContentByNodeId, settle, t]);

  /** The accepted outline removal retires the text it observed in the same command. */
  const removePoint = useCallback(async (pointId: string) => {
    const outline = sermonRef.current?.outline;
    const section = sectionOfPoint(pointId);
    if (!outline || !section || busyNodes.current.size > 0) return false;

    const point = (outline[section] ?? []).find((candidate) => candidate.id === pointId);
    const removedNodeIds = [pointId, ...((point?.subPoints ?? []).map((sub) => sub.id))];

    setBusy(removedNodeIds);
    try {
      const removed = await persistOutline(
        mapPoints(outline, (points) => points.filter((candidate) => candidate.id !== pointId))
      );
      if (!removed) return false;
      try {
        await planWriter.captureOutlineUpdate();
      } catch (error) {
        toast.error(t(writeFailureTranslationKey(error, "errors.failedToSaveOutline")));
        return false;
      }

      detachThoughtsFrom((thought) => thought.outlinePointId === pointId);

      setContentByNodeId((previous) => {
        const next = { ...previous };
        removedNodeIds.forEach((nodeId) => { delete next[nodeId]; });
        return next;
      });
      return true;

    } finally {
      setBusy([]);
    }
  }, [detachThoughtsFrom, persistOutline, planWriter, sectionOfPoint, setBusy, setContentByNodeId, t]);

  const confirmDeletion = useCallback(async (remove: () => Promise<boolean>) => {
    if (pendingDeletion.current) return;
    const result = remove();
    pendingDeletion.current = result;
    try {
      await result;
    } finally {
      pendingDeletion.current = null;
    }
  }, []);
  const deletePoint = useCallback((pointId: string) =>
    confirmDeletion(() => removePoint(pointId)), [confirmDeletion, removePoint]);
  const deleteSubPoint = useCallback((pointId: string, subPointId: string) =>
    confirmDeletion(() => removeSubPoint(pointId, subPointId)), [confirmDeletion, removeSubPoint]);

  const hasPendingDeletion = useCallback(() => pendingDeletion.current !== null, []);
  const saveBeforeLeaving = useCallback(async () => {
    const removal = pendingDeletion.current;
    if (removal && !await removal) return false;
    return saveModifiedRef.current!();
  }, []);

  /**
   * Recovered cells come back marked UNSAVED, which is the whole point: they were never
   * confirmed, so the screen must keep saying so until a save actually succeeds.
   */
  const restoreCells = changeOwnCells;
  const showAfterStaging = (cells: Record<string, string>) => {
    const versions = new Map(Object.keys(cells).map(id => [id, draft.cellAuthoringVersion(id)]));
    return (published: Record<string, string>) => {
      if (!mounted.current) return;
      const visible = Object.entries(published).filter(([id]) => draft.cellAuthoringVersion(id) === versions.get(id) && !busyNodes.current.has(id));
      if (visible.length) changeOwnCells(Object.fromEntries(visible));
    };
  };
  const applyProposal: ManualConspectus['applyProposal'] = (cells, before) => {
    if (Object.keys(cells).some(id => busyNodes.current.has(id))) return null;
    const applying = planWriter.applyPlanProposal?.(cells, before, showAfterStaging(cells));
    if (!applying) return applying;
    return applying.then(saved => {
      if (!saved || !mounted.current) return saved;
      settle(cells);
      const current = sermonRef.current;
      if (current && !current.planMode) void planWriter.initializePlanMode(current.id, mode).catch(error =>
        debugLog("Recording the plan editor failed", { error }));
      return true;
    });
  };
  const layProposal: ManualConspectus['layProposal'] = async (cells, before) => {
    if (!planWriter.stagePlanText || Object.keys(cells).some(id => busyNodes.current.has(id))) return false;
    const show = showAfterStaging(cells);
    let laid = false;
    try {
      await planWriter.stagePlanText(cells, before, (published) => {
        laid = Object.keys(cells).every(id => published[id] === cells[id]);
        show(published);
      });
    } catch (error) {
      debugLog("Laying a plan text for writing failed", { error });
      if (mounted.current) toast.info(t(failureCode(error) === 'decision-changed' ? 'plan.versions.changed' : SAVE_POINT_ERROR_KEY));
      return false;
    }
    return laid && mounted.current;
  };

  return {
    draft,
    livePlanNodes,
    contentByNodeId,
    userActionValues,
    rescuedAppend,
    isTransferringText,
    foreignValuesBeforeAction,
    savedNodeIds,
    busyNodeIds,
    modifiedNodeIds,
    pendingNodeIds,
    setNodeContent,
    restoreCells,
    applyProposal,
    layProposal,
    discardCells,
    savePoint,
    saveCells: writeCells,
    addPoint,
    addSubPoint,
    renamePoint,
    renameSubPoint,
    deletePoint,
    deleteSubPoint,
    hasPendingDeletion,
    saveBeforeLeaving,
    saveModified,
  };
}
