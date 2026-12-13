'use client';

/**
 * Moving a point or a sub-point of a sermon's plan — by hand on the mover or by «Переместить…» — on any board that
 * draws the plan: «Разложить мысли» and the plan beside the sermon. One place turns a release or a chosen place into
 * a change of the plan, signs it, writes it, says what a change of level did and offers the way back.
 *
 * The board stays the screen's: it tells what it shows now, how it shows a move made by hand at once and holds still
 * until the document has kept it (`showHand` / `settleHand`), whether an AI review holds it, and which sections are on
 * the screen. Everything else lives here.
 */
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { toast } from 'sonner';

import { insideDropFromMover, isOutlineKind, outlineHandSource, pointGapFromMover, subPointGapFromMover } from '@/(pages)/(private)/sermons/[id]/structure/outlineMover';
import MovePointDialog from '@/components/column/MovePointDialog';
import MoveSubPointDialog from '@/components/column/MoveSubPointDialog';
import { useStructureWriter } from '@/components/sermon/structureWriter';
import { useStructureMoveNotices } from '@/components/sermon/useStructureMoveNotices';
import { equalValues } from '@/data-engine/react.client';
import {
  findPointSection, findSubPointParent, hasOutlinePointOrder, outlinePointGap, outlinePointOrder, outlinePointText, outlineSubpointGap,
  placeNestedPoint, placeOutlineSubpoint, placePromotedSubpoint, projectOutlinePoint, projectOutlineSubpoint,
  type OutlinePointGap, type OutlineSubpointGap, type SectionKey,
} from '@/utils/outlineDnd';
import { canMoveOutlinePoint, canMoveOutlineSubPoint, canNestOutlinePoint, canPromoteOutlineSubPoint, canTakeOutlineSubPointBack, lockedOutlinePointIds, lockedThoughtsMark } from '@/utils/outlineLocks';
import { outlineOrEmpty } from '@/utils/scratchPlacement';
import { getSectionLabel } from '@lib/sections';
import { useTranslation } from '@locales/useTranslation';

import type { useOutlineRecording } from '@/(pages)/(private)/sermons/[id]/structure/hooks/useOutlineRecording';
import type { OutlinePointMove } from '@/components/sermon/structureWriter';
import type { DocumentWriteReceipt } from '@/data-engine/react.client';
import type { Sermon, SermonOutline } from '@/models/models';
import type { MoverCarried, MoverPlace } from '@/mover/react';
import type { OutlineInputSequence } from '@/utils/outlineCapture';

const POINT_LOCKED = 'structure.pointLocked';
const SAVE_OUTLINE_ERROR = 'errors.saveOutlineError';
export const UNDO_OFFER_MS = 10_000;

/**
 * One change of the plan these moves write: a point to a gap (signed when the version the person saw is known), a
 * sub-point to a gap, a change of level by hand (re-projected on the document as it is when written), or a whole plan
 * (a level command and its «Отменить»).
 */
export type OutlinePlanWrite =
  | { kind: 'point'; after: SermonOutline; before: SermonOutline; pointMove?: OutlinePointMove }
  | { kind: 'subpoint'; after: SermonOutline; before: SermonOutline; subPointMove?: OutlineInputSequence['subPointMove'] }
  | { kind: 'level'; after: SermonOutline; before: SermonOutline; continuesLevel?: true; projectLive: NonNullable<OutlineInputSequence['projectLive']> }
  | { kind: 'plan'; after: SermonOutline; before: SermonOutline };

/** What a board tells the moves about itself. Read at every render; the getters are read at the moment of writing. */
export interface OutlineMovesBoard {
  sermonId: string;
  /** While choosing a saved version the board can be read but its earlier offers to undo have expired. */
  suspended?: boolean;
  recording?: Pick<ReturnType<typeof useOutlineRecording>, 'active' | 'deferUndo'>;
  durable?: boolean;
  /** The sidebar may show an accepted local edit before the parent document catches up. */
  liftedFrom?: () => SermonOutline | null | undefined;
  /** The release was refused before it entered the writer's queue. */
  placeChanged?: () => void;
  /** The sermon as the board shows it now. */
  sermon: Sermon | null | undefined;
  /** The document as the engine holds it now: a release is checked against it. */
  live: () => Sermon | null | undefined;
  /** An AI review owns the board: its plan and locks may be out of date, nothing is moved. */
  held: () => boolean;
  isSectionVisible: (section: SectionKey) => boolean;
  /** Locks and unlocks made on this board so far: the way back of a sub-point's move asks whether one was made since. */
  lockEdits: () => number;
  /**
   * Shows the plan a move made by hand leaves, at once (the mover reads the page right after the release), and holds
   * the board. `nodeId`: the point or sub-point that moved.
   */
  showHand: (current: Sermon, after: SermonOutline, nodeId: string) => void;
  /**
   * The write of a move made by hand settled: `kept` — the document holds it; otherwise the board returns to the
   * document. `after` is the plan that move showed (several may be under way), `stored` the plan the writer answered
   * with — the document's plan with the move in it.
   */
  settleHand: (kept: boolean, after: SermonOutline, stored?: SermonOutline | null) => void;
  /**
   * How this board writes a change of the plan. Without it the change goes to the structure writer directly. A board
   * that keeps a queue of its own edits (the plan beside the sermon) writes through that queue, so its own saves and
   * its moves are one sequence with one base.
   */
  write?: (change: OutlinePlanWrite) => Promise<SermonOutline | null>;
}

interface PendingHandOrigin {
  outline: SermonOutline;
  capture: Promise<SermonOutline | null>;
  subPointOpening?: OutlineSubpointGap;
  queuedLevel?: boolean;
}

/**
 * Only a second gesture starting at the first gesture's destination can continue it. The document
 * may still hold the original opening if the device refused the first move. Recheck the source,
 * locks and exact destination in that document before the engine signs the second move.
 */
function repeatedSubPointMove(prior: PendingHandOrigin | undefined, id: string, opening: OutlineSubpointGap, gap: OutlineSubpointGap) {
  const previous = prior?.subPointOpening;
  if (!prior || !previous || !equalValues(opening, outlineSubpointGap(prior.outline, id))) return;
  return (live: Sermon) => {
    if (!live.outline) return;
    const source = outlineSubpointGap(live.outline, id);
    if (!source || (!equalValues(source, opening) && !equalValues(source, previous))
      || !canMoveOutlineSubPoint(source.parentId, gap.parentId, live.thoughts)) return;
    const placed = placeOutlineSubpoint(live.outline, id, gap);
    return placed && equalValues(outlineSubpointGap(placed, id), gap) ? placed : undefined;
  };
}

export function useOutlineMoves(board: OutlineMovesBoard) {
  const { t } = useTranslation();
  const structureWriter = useStructureWriter();
  const { sermonId, sermon, isSectionVisible } = board;
  const engine = { get sermon() { return board.live(); } };
  const lockEdits = { get current() { return board.lockEdits(); } };
  const boardHeld = { get current() { return board.held(); } };
  const write = board.write ?? ((change: OutlinePlanWrite): Promise<SermonOutline | null> => {
    const input: OutlineInputSequence = {
      apply: (base, _input, edit) => edit(base),
      storeBeforeShowing: true,
      ...(change.kind === 'subpoint' && change.subPointMove && { subPointMove: change.subPointMove }),
      ...(change.kind === 'level' && { projectLive: change.projectLive }),
    };
    return structureWriter.updateSermonOutline(sermonId, change.after, change.before, undefined, input,
      ...(change.kind === 'point' ? [change.pointMove] as const : []));
  });

  // «Переместить…»: the window stands on the page, because a point may leave its column for another section.
  const [movingPointId, setMovingPointId] = useState<string | null>(null);
  // The saved version this board last drew its plan from. A move names it as the version the person saw; a newer
  // saved copy the board has not drawn yet (it waits while an AI review holds the board) must not be claimed.
  const shownOutline = sermon?.outline;
  const handOutline = useMemo(() => shownOutline && outlineOrEmpty(shownOutline), [shownOutline]);
  const shownPlacementVersion = useRef(structureWriter.outlinePlacementVersion?.());
  // A move made by hand shows a plan the document does not hold yet: the version stays the one of the last plan the
  // board drew from the document, or the move after it would claim to have seen a copy that was never on the screen.
  const handShownOutline = useRef<SermonOutline | undefined>(undefined);
  // A hand can lift from a just-shown addition, change of level or sub-point move before the device answers.
  const pendingHandOrigins = useRef(new Map<string, PendingHandOrigin>());
  const trackHandOrigin = (id: string, outline: SermonOutline, capture: Promise<SermonOutline | null>,
    detail: Pick<PendingHandOrigin, 'subPointOpening' | 'queuedLevel'> = {}) => {
    const entry = { outline, capture, ...detail };
    const pending = pendingHandOrigins.current;
    pending.set(id, entry);
    const clear = () => { if (pending.get(id) === entry) pending.delete(id); };
    void capture.then(clear, clear);
  };
  useEffect(() => {
    if (shownOutline !== handShownOutline.current) shownPlacementVersion.current = structureWriter.outlinePlacementVersion?.();
  }, [shownOutline, structureWriter]);
  /**
   * The saved version a POINT's move names as the one the person saw — or none, and the move is then written as an
   * ordinary change of the plan.
   *
   * A signature names a saved copy that showed the plan the move starts from. When the saved copy shows another plan
   * because the board is AHEAD of it — what the board shows is the person's own work still waiting to be sent (a
   * point just added without the network, a move just made) — there is no such copy to name: the move is the next
   * step of that work and is written after it, unsigned. Signed with the older version it would reach the server as
   * the move of a point that version never held, and the server would ask the person about their own edits.
   * When the board is BEHIND (it stood still for the hand while another device's change arrived), the move keeps the
   * version the board last drew: the writer and the server then refuse it or put it in order.
   */
  const versionSeenBy = (before: SermonOutline) => {
    const saved = structureWriter.outlinePlacementVersion?.(before);
    if (saved) return saved;
    const ahead = hasOutlinePointOrder(engine.sermon?.outline, outlinePointOrder(before));
    return ahead ? undefined : shownPlacementVersion.current;
  };
  /** Shows what a move made by hand leaves, at once, and holds the board until the document has kept the move. */
  const showHandMove = (current: Sermon, after: SermonOutline, nodeId: string) => {
    handShownOutline.current = after;
    board.showHand(current, after, nodeId);
  };
  const settleHandMove = board.settleHand;
  // A lock pins the place: a locked point gets no window, whoever asks for it.
  const openMovePoint = (pointId: string) => { if (sermon && canMoveOutlinePoint(pointId, sermon.thoughts)) setMovingPointId(pointId); };
  // The sermon as the board shows it now, for an «Отменить» pressed some seconds after the action it undoes.
  const shownSermon = useRef(sermon);
  shownSermon.current = sermon;
  // The offers to undo belong to this open board: they leave the screen with it.
  const undoOffers = useRef(new Set<string | number>());
  // Success and Undo belong to this board. A failed gesture must still be reported after navigation.
  const boardOpen = useRef(true);
  useEffect(() => {
    boardOpen.current = !board.suspended;
    const offers = undoOffers.current;
    return () => {
      boardOpen.current = false;
      offers.forEach(id => toast.dismiss(id));
      offers.clear();
    };
  }, [board.suspended]);
  /** A review holds the board on an older picture, so its plan and locks may be out of date. */
  const heldByReview = () => {
    if (!boardHeld.current) return false;
    if (boardOpen.current) toast.info(t('structure.planCommands.boardHeld'));
    return true;
  };
  const offerUndo = (id: string | number) => { undoOffers.current.add(id); };
  const showSaveFailure = () => boardOpen.current
    ? toast.error(t(SAVE_OUTLINE_ERROR, { defaultValue: 'Failed to save the outline' })) : undefined;
  const saveFailed = () => { showSaveFailure(); };
  const moveFailed = () => {
    if (boardOpen.current) saveFailed();
    else toast.error(t('structure.moveNotSavedAfterLeaving'));
  };
  const followUpFailed = (shown: SermonOutline, id: string, gap: OutlinePointGap | OutlineSubpointGap) => {
    if (!boardOpen.current) { moveFailed(); return; }
    const place = 'parentId' in gap ? outlinePointText(shown, gap.parentId) : getSectionLabel(t, gap.section);
    toast.error(t('structure.followUpMoveNotSaved', { text: outlinePointText(shown, id), place }));
  };
  const waitToUndo = (...args: Parameters<NonNullable<OutlineMovesBoard['recording']>['deferUndo']>) => {
    board.recording?.deferUndo(...args);
    toast.info(t('structure.undoAfterRecording'));
  };
  const recordingKeepsPoint = (...ids: string[]) => ids.some(id => board.recording?.active.current.has(id));
  const sayRecordingKeepsPoint = () => { toast.info(t('structure.moveAfterRecording')); };
  // Receipt snapshots describe one action. The engine's saved device copy may already contain a later one,
  // even when the board is held during a drag or a review.
  const durableOutline = useRef<SermonOutline | null | undefined>(undefined);
  if (board.durable) durableOutline.current = engine.sermon?.outline ?? null;
  const beginMoveNotice = useStructureMoveNotices(UNDO_OFFER_MS, board.suspended);
  const beginPlacement = (id: string, after: SermonOutline, words: string, undo?: () => void) => {
    const point = outlinePointGap(after, id);
    const child = outlineSubpointGap(after, id);
    const matches = (outline?: SermonOutline | null) => outline && (point
      ? projectOutlinePoint(outline, id, point) === outline
      : child && projectOutlineSubpoint(outline, id, child) === outline);
    const prior = durableOutline.current;
    return beginMoveNotice(id, {
      pending: t('structure.movePending'),
      shown: () => Boolean(matches(shownSermon.current?.outline)),
      undo: undo && { label: t('structure.undo'), run: undo },
      confirmation: snapshot => {
        const latest = durableOutline.current;
        if (latest !== prior && !matches(latest)) return;
        if (matches(snapshot.value?.outline as unknown as SermonOutline | undefined)) return words;
      },
    });
  };

  /**
   * Puts a point into a gap of the plan the board shows; `undoable` offers the way back.
   *
   * `byHand`: the point was carried there. The board shows it at once — the hand has just shown where, and the mover
   * reads the page right after the release — and says nothing when the write went well; a refused write returns the
   * board to the document.
   */
  const writePointMove = (pointId: string, gap: OutlinePointGap, undoable: boolean, byHand = false): Promise<void> | undefined => {
    if (!boardOpen.current || heldByReview()) return;
    const current = shownSermon.current, before = current?.outline;
    if (!current || !before) return;
    // A lock that arrived in the meantime is honoured, and said.
    if (!canMoveOutlinePoint(pointId, current.thoughts)) { toast.info(t(POINT_LOCKED)); return; }
    const opening = outlinePointGap(before, pointId);
    const after = projectOutlinePoint(before, pointId, gap);
    // The way back of an earlier move may be gone: a neighbour it named was removed since.
    if (!after && !undoable && !byHand) toast.info(t('structure.movePointNoWayBack'));
    if (!opening || !after || after === before) return;
    if (recordingKeepsPoint(pointId)) {
      if (undoable || byHand) sayRecordingKeepsPoint();
      else waitToUndo(`point:${pointId}`, [pointId], () => {
        const recent = shownSermon.current?.outline;
        if (!recent || projectOutlinePoint(recent, pointId, opening) !== recent) {
          toast.info(t('structure.movePointNoWayBack'));
          return;
        }
        return writePointMove(pointId, gap, false);
      });
      return;
    }
    // One write carries the point and, with it, its thoughts and sketches to the new section (`replaceSermonOutline`).
    // After a command the board follows the document, so it redraws from the answer.
    if (byHand && board.liftedFrom) {
      const parent = board.liftedFrom(), now = board.live()?.outline;
      // A gap present only in the panel's own pending edits is for the writer to resolve.
      if (parent && now !== parent && projectOutlinePoint(parent, pointId, gap)
        && (!now || !projectOutlinePoint(now, pointId, gap))) {
        board.placeChanged?.();
        toast.error(t('structure.movePointPlaceChanged'));
        return;
      }
    }
    if (byHand) showHandMove(current, after, pointId);
    const followsMove = byHand && pendingHandOrigins.current.has(pointId);
    const version = versionSeenBy(before);
    const words = opening.section !== gap.section ? t('structure.movePointMoved', { section: getSectionLabel(t, gap.section) }) : t('structure.movePointMovedHere');
    const notice = byHand ? beginMoveNotice(pointId) : beginPlacement(pointId, after, words,
      undoable ? () => { void writePointMove(pointId, opening, false); } : undefined);
    const pointMove = version && { pointId, before, version, ...(notice && { onCaptured: notice.show }) };
    return write({ kind: 'point', after, before, ...(pointMove && { pointMove }) })
      .then(stored => {
        if (byHand) settleHandMove(true, after, stored);
        else notice?.show();
      }, error => {
        notice?.dismiss();
        // The queue restores rows only for its latest request. An older rejection must not reset a newer move.
        if (followsMove) followUpFailed(before, pointId, gap);
        else if (boardOpen.current && board.placeChanged && error?.code === 'decision-changed') toast.error(t('structure.movePointPlaceChanged'));
        else moveFailed();
        if (byHand) settleHandMove(false, after);
      });
  };
  const movePoint = (gap: OutlinePointGap) => {
    const pointId = movingPointId;
    setMovingPointId(null);
    if (pointId) writePointMove(pointId, gap, true);
  };

  // «Переместить…» for a sub-point: under any point of any section. The window stands on the page for the same
  // reason as the point's. A sub-point has the lock of the point it stands under (`outlineLocks.ts`).
  const [movingSubPointId, setMovingSubPointId] = useState<string | null>(null);
  const openMoveSubPoint = (subPointId: string) => {
    const home = sermon?.outline && findSubPointParent(sermon.outline, subPointId);
    if (sermon && home && canMoveOutlinePoint(home.point.id, sermon.thoughts)) setMovingSubPointId(subPointId);
  };
  /**
   * Puts a sub-point into a gap of the plan the board shows. `back` marks the way back of an earlier move: the
   * height the sub-point had among the point's own thoughts (it returns there, not merely between the same two)
   * and which thoughts were locked when it was moved. Without `back` the move offers its own way back.
   */
  const writeSubPointMove = (subPointId: string, gap: OutlineSubpointGap, back?: { position: number; locks: string; lockEdits: number }, byHand = false): Promise<void> | undefined => {
    const undoable = !back;
    if (!boardOpen.current || heldByReview()) return;
    const current = shownSermon.current, before = current?.outline && outlineOrEmpty(current.outline);
    const home = before && findSubPointParent(before, subPointId);
    if (!current || !before) return;
    // The way back of an earlier move may be gone: the sub-point itself, a neighbour it named or its point was removed since.
    if (!home) { if (!undoable) toast.info(t('structure.moveSubPointNoWayBack')); return; }
    // A lock that arrived in the meantime — on the point it leaves or on the point it goes to — is honoured, and said.
    // The way back is refused only for a lock set or lifted since the move: the move itself may have locked a point.
    // A lock taken off and put on again here leaves the same thoughts locked, so the page counts its own lock edits too.
    const free = back && back.lockEdits === lockEdits.current ? canTakeOutlineSubPointBack(home.point.id, gap.parentId, current.thoughts, back.locks)
      : canMoveOutlineSubPoint(home.point.id, gap.parentId, current.thoughts);
    if (!free) { toast.info(t(POINT_LOCKED)); return; }
    const opening = outlineSubpointGap(before, subPointId);
    // The page's own way of putting it there: the other sub-points keep their positions (`placeOutlineSubpoint`).
    const after = placeOutlineSubpoint(before, subPointId, gap, back?.position);
    const here = { position: home.point.subPoints![home.index].position, locks: lockedThoughtsMark(current.thoughts), lockEdits: lockEdits.current };
    if (!after && !undoable) toast.info(t('structure.moveSubPointNoWayBack'));
    if (!opening || !after || after === before) return;
    if (recordingKeepsPoint(home.point.id, gap.parentId)) {
      if (!back) sayRecordingKeepsPoint();
      else waitToUndo(`subpoint:${subPointId}`, [home.point.id, gap.parentId], () => {
        const recent = shownSermon.current?.outline;
        if (!recent || projectOutlineSubpoint(recent, subPointId, opening) !== recent) {
          toast.info(t('structure.moveSubPointNoWayBack'));
          return;
        }
        return writeSubPointMove(subPointId, gap, back);
      });
      return;
    }
    // One write carries the sub-point and, with it, its thoughts and sketches to the new point (`replaceSermonOutline`).
    // It names the sub-point, the plan it left and the version the board drew: a move the server can order.
    // Carried by hand, it stands on the board at once and says nothing when the write went well (see `writePointMove`).
    if (byHand) showHandMove(current, after, subPointId);
    // A sub-point's move is always signed with the version the board last drew: for a chain of the person's own
    // moves the engine itself names the answer of the earlier one (`atomicCommits.ts`, `outlineSubpointSeen`).
    const version = shownPlacementVersion.current;
    const durableBeforeMove = durableOutline.current;
    const notice = beginMoveNotice(subPointId, byHand ? undefined : {
      pending: t('structure.moveSubPointPending'),
      shown: () => {
        const visible = shownSermon.current?.outline;
        return Boolean(visible && projectOutlineSubpoint(visible, subPointId, gap) === visible);
      },
      undo: undoable ? { label: t('structure.undo'), run: () => { void writeSubPointMove(subPointId, opening, here); } } : undefined,
      confirmation: snapshot => {
        const saved = snapshot.value?.outline as unknown as SermonOutline | undefined;
        if (!saved || projectOutlineSubpoint(saved, subPointId, gap) !== saved) return;
        // The last durable view may still be the one the user moved from if a quick ACK beats React's redraw.
        const latest = durableOutline.current;
        const live = latest === durableBeforeMove ? undefined : latest;
        if (live !== undefined && (!live || projectOutlineSubpoint(live, subPointId, gap) !== live)) return;
        return home.point.id !== gap.parentId
          ? t('structure.moveSubPointMoved', { point: outlinePointText(live ?? saved, gap.parentId) })
          : t('structure.moveSubPointMovedHere');
      },
    });
    let captured = false;
    const onCaptured = notice && ((receipt: DocumentWriteReceipt) => {
      captured = true;
      notice.show(receipt);
    });
    const projectLive = !back && repeatedSubPointMove(pendingHandOrigins.current.get(subPointId), subPointId, opening, gap);
    const writing = write({ kind: 'subpoint', after, before, subPointMove: { pointId: subPointId, before, version,
      ...(projectLive && { projectLive }), ...(onCaptured && { onCaptured }) } });
    trackHandOrigin(subPointId, after, writing, { subPointOpening: opening });
    return writing
      .then(stored => {
        if (byHand) settleHandMove(true, after, stored);
        if (!captured) notice?.show();
      }, () => {
        if (!captured) {
          notice?.dismiss();
          if (projectLive) followUpFailed(before, subPointId, gap);
          else moveFailed();
        }
        if (byHand) settleHandMove(false, after);
      });
  };
  const moveSubPoint = (gap: OutlineSubpointGap) => {
    const subPointId = movingSubPointId;
    setMovingSubPointId(null);
    if (subPointId) writeSubPointMove(subPointId, gap);
  };

  const undoLevelChange = (id: string, before: SermonOutline, after: SermonOutline,
    locksAtChange: { mark: string; edits: number }, canGoBack: (locked: ReadonlySet<string>) => boolean): Promise<void> | undefined => {
    if (heldByReview() || !boardOpen.current) return;
    const current = shownSermon.current, shown = current?.outline;
    // The whole plan goes back, so every part must still be as the command left it.
    if (!current || !shown || !equalValues(shown, after)) { toast.info(t('structure.levelChangeNoWayBack')); return; }
    // A promotion can carry only locked thoughts out of an open point. The lock it created allows the way back;
    // locks explicitly changed since the command are checked against the reverse move.
    const locksChanged = lockEdits.current !== locksAtChange.edits || lockedThoughtsMark(current.thoughts) !== locksAtChange.mark;
    if (locksChanged && !canGoBack(lockedOutlinePointIds(current.thoughts))) { toast.info(t(POINT_LOCKED)); return; }
    if (board.recording?.active.current.size) {
      // Undo replaces the outline and can affect a recording that starts after this request.
      waitToUndo('level', null, () => undoLevelChange(id, before, after, locksAtChange, canGoBack));
      return;
    }
    const notice = beginPlacement(id, before, t('structure.levelChangeUndone'));
    return write({ kind: 'plan', after: before, before: shown }).then(() => notice?.show(),
      () => { notice?.dismiss(); moveFailed(); });
  };
  const writeLevelChange = (
    change: { pointId: string; gap: OutlineSubpointGap } | { subPointId: string; gap: OutlinePointGap },
    hand?: { after: SermonOutline; projectLive: NonNullable<OutlineInputSequence['projectLive']>; opening?: PendingHandOrigin },
  ) => {
    if (heldByReview() || !boardOpen.current) return;
    const current = shownSermon.current, before = current?.outline;
    if (!current || !before) return;
    const recordingBlocks = 'pointId' in change
      ? recordingKeepsPoint(change.pointId, change.gap.parentId)
      : recordingKeepsPoint(findSubPointParent(before, change.subPointId)?.point.id ?? '');
    if (recordingBlocks) { sayRecordingKeepsPoint(); return; }
    const id = 'pointId' in change ? change.pointId : change.subPointId;
    const offer = (after: SermonOutline, words: string, canGoBack: (locked: ReadonlySet<string>) => boolean) => {
      const locks = { mark: lockedThoughtsMark(current.thoughts), edits: lockEdits.current };
      return beginPlacement(id, after, words, () => { void undoLevelChange(id, before, after, locks, canGoBack); });
    };
    if (hand) {
      // A change of level made by hand says what it did and offers the way back, as its command does (a move on
      // the same level stays silent). A hand that comes to rest a little too far right nests a point without meaning
      // to, and a point that had sub-points of its own does not come back by one carry: they stand beside it now.
      const after = hand.after, home = 'subPointId' in change ? findSubPointParent(before, change.subPointId) : null;
      const said = 'pointId' in change
        ? { words: t('structure.movePointNested', { point: outlinePointText(after, change.gap.parentId) }),
          canGoBack: (now: ReadonlySet<string>) => canPromoteOutlineSubPoint(change.gap.parentId, now) }
        : { words: t('structure.moveSubPointPromoted', { section: getSectionLabel(t, change.gap.section) }),
          canGoBack: (now: ReadonlySet<string>) => Boolean(home) && canNestOutlinePoint(change.subPointId, home!.point.id, now) };
      const notice = offer(after, said.words, said.canGoBack);
      showHandMove(current, after, 'pointId' in change ? change.pointId : change.subPointId);
      // The editor runs level changes in order and finishes queued writes on close. Submit both before
      // navigation closes the editor. A pending Add still has to supply the node first.
      const continuesLevel = hand.opening?.queuedLevel;
      const waitFor = continuesLevel ? undefined : hand.opening?.capture;
      const capture = () => write({ kind: 'level', after, before, projectLive: hand.projectLive,
        ...(continuesLevel && { continuesLevel: true }) });
      const writing = waitFor ? waitFor.then(capture) : capture();
      trackHandOrigin('pointId' in change ? change.pointId : change.subPointId, after, writing, { queuedLevel: !waitFor });
      void writing.then(stored => {
        settleHandMove(true, after, stored);
        notice?.show();
      }, () => {
        notice?.dismiss();
        if (hand.opening) followUpFailed(before, 'pointId' in change ? change.pointId : change.subPointId, change.gap);
        else moveFailed();
        settleHandMove(false, after);
      });
      return;
    }
    const locked = lockedOutlinePointIds(current.thoughts);
    let after: SermonOutline | undefined;
    let words: string;
    let canGoBack: (locked: ReadonlySet<string>) => boolean;
    if ('pointId' in change) {
      if (!canNestOutlinePoint(change.pointId, change.gap.parentId, locked)) { toast.info(t(POINT_LOCKED)); return; }
      after = placeNestedPoint(before, change.pointId, change.gap);
      if (!after) return;
      words = t('structure.movePointNested', { point: outlinePointText(after, change.gap.parentId) });
      canGoBack = locked => canPromoteOutlineSubPoint(change.gap.parentId, locked);
    } else {
      const home = findSubPointParent(before, change.subPointId);
      if (!home) return;
      if (!canPromoteOutlineSubPoint(home.point.id, locked)) { toast.info(t(POINT_LOCKED)); return; }
      after = placePromotedSubpoint(before, change.subPointId, change.gap);
      if (!after) return;
      words = t('structure.moveSubPointPromoted', { section: getSectionLabel(t, change.gap.section) });
      canGoBack = locked => canNestOutlinePoint(change.subPointId, home.point.id, locked);
    }
    const notice = offer(after, words, canGoBack);
    void write({ kind: 'plan', after, before }).then(() => notice?.show(),
      () => { notice?.dismiss(); moveFailed(); });
  };
  const nestPoint = (gap: OutlineSubpointGap) => {
    setMovingPointId(null);
    if (movingPointId) writeLevelChange({ pointId: movingPointId, gap });
  };
  const promoteSubPoint = (gap: OutlinePointGap) => {
    setMovingSubPointId(null);
    if (movingSubPointId) writeLevelChange({ subPointId: movingSubPointId, gap });
  };
  // A window chosen for a plan that is gone does not come back when a plan appears again.
  const planShown = Boolean(sermon?.outline);
  useEffect(() => { if (!planShown) { setMovingPointId(null); setMovingSubPointId(null); } }, [planShown]);

  /**
   * A point or a sub-point was let go at another place. It goes where the «Переместить…» commands would put it: the
   * place the hand names becomes the same gap of the plan (`outlineMover.ts`), and the same writer stores it.
   */
  const placeCarriedNode = (carried: MoverCarried, place: MoverPlace) => {
    if (!isOutlineKind(carried.kind)) return;
    if (!boardOpen.current || heldByReview()) return;
    // The board stood still while the node was in the hand. Validate the opening level, locks and destination
    // against the current document before dispatching to the writers.
    const live = engine.sermon;
    if (!handOutline || !live) return;
    const shown = handOutline, now = outlineOrEmpty(live.outline);
    const source = outlineHandSource(shown, carried);
    const sameSource = (outline: SermonOutline) => equalValues(source, outlineHandSource(outline, carried));
    if (!source) return;
    const present = sameSource(now);
    const prior = pendingHandOrigins.current.get(carried.id);
    const opening = prior && sameSource(prior.outline) ? prior : undefined;
    const pointLocked = () => toast.info(t(POINT_LOCKED));
    const locked = lockedOutlinePointIds(live.thoughts);
    const wide = pointGapFromMover(shown, place, carried.id);

    if (wide && !source.parentId) {
      // Root-to-root carrying keeps the existing signed path, including its ordering against unseen root moves.
      if (!isSectionVisible(wide.section)) return;
      if (!findPointSection(now, carried.id)) {
        if (prior) followUpFailed(shown, carried.id, wide);
        return;
      }
      if (!canMoveOutlinePoint(carried.id, live.thoughts)) { pointLocked(); return; }
      writePointMove(carried.id, wide, true, true);
      return;
    }
    if (!isSectionVisible(source.section)) return;
    if (!present && !opening) {
      // The hand has already carried this pending node past its previous destination.
      const gap = wide ?? subPointGapFromMover(shown, place, carried.id);
      if (prior && gap) followUpFailed(shown, carried.id, gap);
      return;
    }
    if (wide && source.parentId) {
      const parentId = source.parentId;
      const sameGap = (outline: SermonOutline) => equalValues(wide, pointGapFromMover(outline, place, carried.id));
      if (!isSectionVisible(wide.section) || !sameGap(now)) return;
      if (!canPromoteOutlineSubPoint(parentId, locked)) { pointLocked(); return; }
      const after = placePromotedSubpoint(shown, carried.id, wide);
      if (!after || (present && !placePromotedSubpoint(now, carried.id, wide))) return;
      writeLevelChange({ subPointId: carried.id, gap: wide }, {
        after, opening, projectLive: current => {
          const outline = outlineOrEmpty(current.outline);
          if (!sameSource(outline) || !sameGap(outline) || !canPromoteOutlineSubPoint(parentId, lockedOutlinePointIds(current.thoughts))) return;
          return placePromotedSubpoint(outline, carried.id, wide);
        },
      });
      return;
    }

    const inside = insideDropFromMover(shown, place, carried);
    if (!inside) return;
    const { gap, after } = inside;
    const section = findPointSection(shown, gap.parentId);
    const sameGap = (outline: SermonOutline) => findPointSection(outline, gap.parentId) === section
      && equalValues(gap, subPointGapFromMover(outline, place, carried.id));
    if (!section || !isSectionVisible(section)) return;
    if (source.parentId && !present && (!prior?.subPointOpening
      || !equalValues(outlineSubpointGap(now, carried.id), prior.subPointOpening))) { followUpFailed(shown, carried.id, gap); return; }
    if (!sameGap(now)) return;
    if (source.parentId) {
      if (!canMoveOutlineSubPoint(source.parentId, gap.parentId, live.thoughts)) { pointLocked(); return; }
      if (insideDropFromMover(now, place, carried)) writeSubPointMove(carried.id, gap, undefined, true);
      return;
    }
    if (!canNestOutlinePoint(carried.id, gap.parentId, locked)) { pointLocked(); return; }
    if (present && !insideDropFromMover(now, place, carried)) return;
    writeLevelChange({ pointId: carried.id, gap }, {
      after, opening, projectLive: current => {
        const outline = outlineOrEmpty(current.outline);
        if (!sameSource(outline) || !sameGap(outline) || !canNestOutlinePoint(carried.id, gap.parentId, lockedOutlinePointIds(current.thoughts))) return;
        return insideDropFromMover(outline, place, carried)?.after;
      },
    });
  };

  const dialogs = <>
    {movingPointId && sermon?.outline && (
      <MovePointDialog outline={sermon.outline} pointId={movingPointId} lockedPointIds={lockedOutlinePointIds(sermon.thoughts)}
        onMove={movePoint} onNest={nestPoint} onClose={() => setMovingPointId(null)} />
    )}
    {movingSubPointId && sermon?.outline && (
      <MoveSubPointDialog outline={sermon.outline} subPointId={movingSubPointId} lockedPointIds={lockedOutlinePointIds(sermon.thoughts)}
        onMove={moveSubPoint} onPromote={promoteSubPoint} onClose={() => setMovingSubPointId(null)} />
    )}
  </>;

  return {
    /** The plan as the board drew it, every section present: what a hand lifted a node from. */
    handOutline,
    placeCarriedNode,
    /** A write that put a node on the plan (a point just added): a change of level by hand right after waits for it. */
    trackHandOrigin,
    openMovePoint,
    openMoveSubPoint,
    /** The «Переместить…» windows: render them on the board's page. */
    dialogs,
    // The board's session, for the page's other writes (sketches, removals) that live beside these.
    shownSermon,
    boardOpen,
    offerUndo,
    heldByReview,
    saveFailed, showSaveFailure,
  };
}
