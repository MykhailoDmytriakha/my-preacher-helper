import { useMemo } from 'react';

import { usePublishShellTitle } from '@/components/navigation/shellTitles';
import { useOutlineConflict } from '@/components/plan-editor/useOutlineConflict';
import { captureOutlineSubpointMove, showsOutlineSubpoints, useDataDocument, useDocumentActions, type DocumentUpdateOptions } from '@/data-engine/react.client';
import { isOutlineCollisionError, OutlineCollisionError } from '@/services/sermons.client';
import { changedFields } from '@/utils/changedFields';
import { newClientId } from '@/utils/clientId';
import { serializeContent } from '@/utils/contentFingerprint';
import { deepCleanUndefined } from '@/utils/deepCleanUndefined';
import { mergeOutline } from '@/utils/mergeOutline';
import { mergeSections } from '@/utils/mergeSections';
import { projectOutlineAddition } from '@/utils/outlineAddition';
import { findPointSection, hasOutlinePointOrder, outlinePointGap, outlinePointOrder, outlineSubpointGap, projectOutlinePoint } from '@/utils/outlineDnd';
import { captureOutlinePlanChange, restoreOutlinePlanChange, restoreOutlinePoint, type RemovedOutlinePoint } from '@/utils/outlinePointRemoval';
import { placeOfNode, scratchNoteAt } from '@/utils/scratchPlacement';
import { readOutlineTitleText, sermonNoteChanged, withOutlineTitleText } from '@/utils/sermonNoteText';
import { deleteSermonThought, patchSermonThought, replaceSermonOutline } from '@/utils/sermonThoughtEdits';
import { resolveThoughtOutlineLocation } from '@/utils/subPoints';
import { applyScopedThoughtPlacement, canonicalizeStructure, completeStoredThoughtPlacement } from '@/utils/thoughtOrdering';
import { placeThoughtInStructure, thoughtLaneOf } from '@/utils/thoughtPlace';

import { captureAiReview } from './captureAiReview';
import { followsQueuedPointAddition } from './followsQueuedPointAddition';

import type { OutlinePlacementVersion, OutlineVersionScope, StructureWriter } from '@/components/sermon/structureWriter';
import type { ActionTime } from '@/data-engine/actionClock';
import type { DocumentWriteReceipt } from '@/data-engine/react.client';
import type { SessionCheckpoint } from '@/data-engine/session';
import type { ThoughtLocation } from '@/data-engine/thoughtPlacementAction';
import type { DocumentData, OutlinePointPlacementCapture, OutlineSubpointMove, ResourceSnapshot } from '@/data-engine/types';
import type { Sermon, SermonOutline, Thought, ThoughtsBySection } from '@/models/models';
import type { OutlineTitleOpening, OutlineTitleVersion } from '@/utils/sermonNoteText';
import type { ThoughtFieldPatch } from '@/utils/sermonThoughtEdits';
import type { ThoughtBoardRepairCapture, ThoughtLane } from '@/utils/thoughtPlace';

type SermonDocument = ReturnType<typeof useDataDocument>;
type DocumentUpdater = Parameters<SermonDocument['update']>[0];
type StructureDocument = Pick<SermonDocument, 'update'> & Partial<Pick<SermonDocument, 'captureSermonNoteText'>> & {
  commitPlanUndo?: (fn: DocumentUpdater, words: Record<string, string>) => Promise<void>;
  outlineTitleVersion?: StructureWriter['outlineTitleVersion'];
  admitOutlineTitle?: (opening: OutlineTitleOpening, title: string, storeBeforeShowing?: boolean) => Promise<SermonOutline | null> | undefined;
  storeOutlineAddition?: (update: DocumentUpdater) => Promise<void>;
  commitSubpointMove?: (fn: DocumentUpdater, move: OutlineSubpointMove, onCaptured?: (receipt: DocumentWriteReceipt) => void, storeBeforeShowing?: true) => Promise<void>;
  commitThoughtBoardRepair?: (fn: DocumentUpdater, repair: ThoughtBoardRepairCapture) => Promise<void>;
  outlinePlacementVersion?: StructureWriter['outlinePlacementVersion'];
  commitOutlineMove?: (updater: DocumentUpdater, move: OutlinePointPlacementCapture, storeBeforeShowing?: true,
    onCaptured?: (receipt: DocumentWriteReceipt) => void) => Promise<void>;
  captureActionTime?: () => ActionTime | undefined;
  captureReview?: (selected: readonly string[], updater: DocumentUpdater) => Promise<void>;
};
export type ShownThoughtIdentity = Pick<Thought, 'id' | 'date'>;

interface EngineStructureWriter extends StructureWriter {
  setThoughtPlacement(thought: ShownThoughtIdentity, location: ThoughtLocation): Promise<void>;
  setThoughtLocks(thoughts: readonly ShownThoughtIdentity[], isLocked: boolean): Promise<void>;
}

const THOUGHT_FIELDS: (keyof ThoughtFieldPatch)[] = ['text', 'tags', 'date', 'outlinePointId', 'subPointId', 'position', 'isLocked', 'keyFragments'];
const asSermon = (value: DocumentData): Sermon => ({ ...value, thoughts: (value.thoughts ?? []) } as unknown as Sermon);
const asDocument = (sermon: Sermon): DocumentData => deepCleanUndefined(sermon) as unknown as DocumentData;
const unavailable = () => new Error('The sermon is not available for editing');

/**
 * The version of the saved copy, for a gesture that has seen it. With `shown`, the copy must show what
 * the hand moved from: the same order of points, or for a sub-point the same sub-points under each point.
 */
export function savedPlacementVersion(saved: Pick<ResourceSnapshot, 'value' | 'metadata'> | null | undefined,
  shown?: SermonOutline, scope?: OutlineVersionScope, pending?: SessionCheckpoint['pending']): OutlinePlacementVersion | undefined {
  const outline = saved?.value?.outline;
  if (typeof scope === 'object') {
    // A queued addition can own a new point. Its move still names only the revision seen before the addition.
    const stored = saved?.value && asSermon(saved.value).outline;
    if (!stored || (!findPointSection(stored, scope.pointId)
      && !followsQueuedPointAddition(stored, shown, scope.pointId, pending))) return undefined;
  } else if (shown && !(scope === 'subpoints' ? showsOutlineSubpoints(outline, shown)
    : hasOutlinePointOrder(outline, outlinePointOrder(shown)))) return undefined;
  return saved?.value ? { generation: saved.metadata?.generation ?? null, observedRevision: saved.metadata?.revision ?? 0 } : undefined;
}

function shownSketch(sermon: Sermon, opening: Parameters<NonNullable<StructureWriter['deleteSketch']>>[0]) {
  const note = sermon.scratch?.find(item => item.id === opening.id && item.createdAt === opening.createdAt);
  if (note && note.text !== opening.text) throw sermonNoteChanged();
  return note;
}

const changesLocation = (before: Thought | null, after: Thought) => before !== null
  && ((before.outlinePointId ?? null) !== (after.outlinePointId ?? null) || (before.subPointId ?? null) !== (after.subPointId ?? null));

const applyThoughtUpdate = (current: Sermon, thought: Thought, baseThought: Thought | null, fromReview = false): Sermon => {
  const placement = changesLocation(baseThought, thought);
  if (placement || fromReview) {
    const live = current.thoughts.find(item => item.id === thought.id && item.date === baseThought?.date);
    if (!live) throw unavailable();
    if (fromReview && changesLocation(baseThought, live)) {
      throw Object.assign(new Error('The reviewed thought location changed'), { code: 'decision-changed' });
    }
  }
  const changed = changedFields(baseThought, thought) as Record<string, unknown>;
  // The row patch removes undefined fields. Only outline links use null for an explicit clear.
  const patch = Object.fromEntries(THOUGHT_FIELDS.filter(key => key in changed)
    .map(key => [key, key === 'outlinePointId' || key === 'subPointId' ? changed[key] ?? null : changed[key]])) as ThoughtFieldPatch;
  if (placement) {
    patch.outlinePointId = thought.outlinePointId ?? null;
    patch.subPointId = thought.subPointId ?? null;
  }
  return Object.keys(patch).length ? patchSermonThought(current, thought.id, patch) : current;
};

function applyCarriedThought(current: Sermon, thought: Thought, shown: Thought | null, source: ThoughtLane, target: ThoughtLane): Sermon {
  const live = current.thoughts.find(row => row.id === thought.id && row.date === shown?.date);
  const { outlinePointId, subPointId, position, tags } = thought;
  const point = resolveThoughtOutlineLocation(current.outline, outlinePointId, subPointId);
  if (!live || (outlinePointId && point?.section !== target.section) || (subPointId && !point?.subPoint)) throw unavailable();
  const place = thoughtLaneOf(live, source.section, current.outline);
  if (place.pointId !== source.pointId || place.subPointId !== source.subPointId
    || !canonicalizeStructure(current)[source.section]?.includes(live.id)) throw unavailable();
  return patchSermonThought(current, thought.id, {
    outlinePointId: outlinePointId ?? null, subPointId: subPointId ?? null, position,
    ...('tags' in changedFields(shown, thought) && { tags }),
  });
}

/**
 * Placement may name only thoughts the document still has, each once. The board can hold a
 * thought deleted on another device (its rebuild pauses during a drag or an AI sort review),
 * and the merge keeps ids the screen did not mention; the server's integrity rule refuses a
 * missing or doubled id, and every later edit of the sermon would queue behind that refusal.
 */
export function placeExisting(structure: ThoughtsBySection, thoughts: readonly { id: string }[]): ThoughtsBySection {
  const alive = new Set(thoughts.map(thought => thought.id));
  const seen = new Set<string>();
  const keep = (ids: string[] | undefined) => (ids ?? []).filter(id => alive.has(id) && !seen.has(id) && Boolean(seen.add(id)));
  const placed: ThoughtsBySection = { introduction: keep(structure.introduction), main: keep(structure.main), conclusion: keep(structure.conclusion) };
  if (structure.ambiguous) placed.ambiguous = keep(structure.ambiguous);
  return placed;
}

/**
 * The structure screen's writes on an engine document. Each change is laid over the CURRENT
 * copy with the same merge rule the legacy writer applies on the server (mergeSections,
 * changedFields, mergeOutline) and the editor's own transforms, so a remote edit that landed
 * after this screen opened is kept rather than overwritten by the screen's older picture.
 */
/** One edit of the owner's sermon draft; `apply` sees the current copy and may throw to refuse. */
export function editEngineSermon<T>(document: Pick<SermonDocument, 'update'>, owner: string | null,
  apply: (current: Sermon) => { next: Sermon; result: T }, options?: DocumentUpdateOptions): Promise<T> {
  let result: T | undefined;
  return document.update(current => {
    if (!current || !owner || current.userId !== owner) throw unavailable();
    const outcome = apply(asSermon(current));
    result = outcome.result;
    return asDocument(outcome.next);
  }, options).then(() => result as T);
}

function mergeOpenOutlineTitle(opening: OutlineTitleOpening, proposed: SermonOutline, stored: SermonOutline | null,
  base: SermonOutline | null, previousTitle: string | undefined, explicitChoice = false) {
  const { target, text } = opening;
  const mine = readOutlineTitleText(proposed, target);
  const live = readOutlineTitleText(stored, target);
  const titleOnly = base && mine !== undefined && withOutlineTitleText(base, target, mine);
  const hasOtherEdits = explicitChoice && (!titleOnly || serializeContent(titleOnly) !== serializeContent(proposed));
  // Taking the saved title retires this text decision. It never reapplies an old title.
  if (explicitChoice && mine === text) return hasOtherEdits ? undefined : stored;
  const local = stored && mine !== undefined ? withOutlineTitleText(stored, target, mine) : undefined;
  if (!stored || !local || live === undefined) {
    throw new OutlineCollisionError([target.id], stored, 0, { outline: base }, { reviewWhole: true });
  }
  if (live !== text && live !== mine && live !== previousTitle) {
    const ancestor = hasOtherEdits ? base : withOutlineTitleText(stored, target, text) ?? base;
    throw new OutlineCollisionError([target.id], stored, 0, { outline: ancestor }, { local: hasOtherEdits ? proposed : local });
  }
  return hasOtherEdits ? undefined : local;
}

export function createEngineStructureWriter(document: StructureDocument, owner: string | null,
  onOutlineConflict?: (outline: SermonOutline, base: SermonOutline | null, stored: SermonOutline | null) => boolean | void): EngineStructureWriter {
  const edit = <T,>(apply: (current: Sermon) => { next: Sermon; result: T }, rowIds?: string[]) =>
    editEngineSermon(document, owner, apply, rowIds?.length ? { action: { kind: 'thought-placement', rowIds } } : undefined);
  const undoPlan = (removed: readonly RemovedOutlinePoint[], restore: (current: Sermon) => Sermon | undefined) => {
    const words = Object.fromEntries(removed.flatMap(point => Object.entries(point.planText)));
    const target = document.commitPlanUndo
      ? { update: (fn: DocumentUpdater) => document.commitPlanUndo!(fn, words) } : document;
    return editEngineSermon(target, owner, current => {
      const next = restore(current);
      return { next: next ?? current, result: Boolean(next) };
    });
  };
  const { captureSermonNoteText } = document;
  return {
    updateStructure: (_sermonId, structure, baseStructure, options) => {
      const apply = (current: Sermon) => {
        const origin = options?.handMove?.source;
        const destination = options?.thoughtPlace;
        // While reviewing an AI order the hand omits the preview's neighbours. Its move still belongs
        // to the card the person saw, even if both the old and the new place have no outline point.
        const fromReview = options?.captureReview || Boolean(options?.handMove && !destination);
        const edited = (options?.thoughtUpdates ?? []).reduce((next, update) => origin && destination
          ? applyCarriedThought(next, update.thought, update.baseThought, origin, destination)
          : applyThoughtUpdate(next, update.thought, update.baseThought, fromReview), current);
        if (options?.handMove?.orderChanged === false) return { next: edited, result: edited };
        const thoughtIds = options?.thoughtIds;
        let intended: ThoughtsBySection;
        if (thoughtIds) {
          // Fill legacy omissions while preserving every existing unselected placement.
          const stored = completeStoredThoughtPlacement(edited);
          const byNeighbour = options.thoughtPlace && thoughtIds.length === 1
            ? placeThoughtInStructure(stored, edited, thoughtIds[0], options.thoughtPlace, options.thoughtBoardRepair)
            : undefined;
          intended = byNeighbour ?? applyScopedThoughtPlacement(stored, structure, thoughtIds);
        } else {
          intended = mergeSections(structure, edited.structure ?? edited.thoughtsBySection, baseStructure ?? null);
        }
        const merged = placeExisting(intended, edited.thoughts);
        const next = { ...edited, structure: merged, thoughtsBySection: merged };
        return { next, result: next };
      };
      const finish = (writing: Promise<Sermon>) => writing.then(written => {
        options?.handMove?.onCaptured?.(written);
        return written.structure;
      });
      if (options?.captureReview) {
        const selected = options.thoughtIds;
        if (!selected?.length || !document.captureReview) return Promise.reject(unavailable());
        return finish(editEngineSermon({ update: fn => document.captureReview!(selected, fn) }, owner, apply));
      }
      const repair = options?.thoughtBoardRepair;
      if (repair && document.commitThoughtBoardRepair) {
        return finish(editEngineSermon({ update: fn => document.commitThoughtBoardRepair!(fn, repair) }, owner, apply));
      }
      if (options?.handMove) {
        return finish(editEngineSermon(document, owner, apply, { storeStructureChange: true,
          ...(options.thoughtIds?.length && { action: { kind: 'thought-placement', rowIds: options.thoughtIds } }),
        }));
      }
      const assigned = options?.thoughtUpdates?.filter(({ baseThought, thought }) => changesLocation(baseThought, thought)).map(({ thought }) => thought.id);
      return finish(edit(apply, assigned));
    },
    updateThought: (_sermonId, thought, baseThought) => editEngineSermon(document, owner, current => {
      const next = applyThoughtUpdate(current, thought, baseThought);
      return { next, result: next.thoughts.find(item => item.id === thought.id) ?? thought };
    // The fragments are marked in a window that changes nothing else of the thought.
    }, { action: changesLocation(baseThought, thought) ? { kind: 'thought-placement', rowIds: [thought.id] } : { kind: 'thought-fragments', rowId: thought.id } }),
    setThoughtPlacement: (shown, location) => edit(current => {
      const point = resolveThoughtOutlineLocation(current.outline, location.outlinePointId, location.subPointId);
      if (!current.thoughts.some(thought => thought.id === shown.id && thought.date === shown.date)
        || (location.outlinePointId && !point) || (location.subPointId && !point?.subPoint)) throw unavailable();
      return { next: patchSermonThought(current, shown.id, location), result: undefined };
    }, [shown.id]),
    setThoughtLocks: (shown, isLocked) => {
      const selected = new Map(shown.map(thought => [thought.id, thought.date]));
      return editEngineSermon(document, owner, current => {
        const matching = current.thoughts.filter(thought => selected.has(thought.id) && selected.get(thought.id) === thought.date);
        if (matching.length !== selected.size) throw unavailable();
        const ids = new Set(matching.map(thought => thought.id));
        const thoughts = current.thoughts.map(thought => ids.has(thought.id) && Boolean(thought.isLocked) !== isLocked
          ? { ...thought, isLocked } : thought);
        return { next: { ...current, thoughts }, result: undefined };
      }, { action: { kind: 'thought-lock', rowIds: [...selected.keys()] } });
    },
    deleteThought: (_sermonId, shown) => editEngineSermon(document, owner, current => {
      const live = current.thoughts.find(thought => thought.id === shown.id);
      if (live && live.date !== shown.date) throw unavailable();
      return { next: live ? deleteSermonThought(current, live.id) : current, result: undefined };
    }, { storeStructureChange: true }),
    outlineTitleVersion: document.outlineTitleVersion,
    outlinePlacementVersion: document.outlinePlacementVersion,
    storeOutlineAddition: document.storeOutlineAddition && ((addition, shown) => editEngineSermon({ update: document.storeOutlineAddition! }, owner, current => {
      const outline = current.outline ?? { introduction: [], main: [], conclusion: [] };
      const next = projectOutlineAddition(outline, shown, addition);
      if (!next) throw Object.assign(unavailable(), { code: 'decision-changed' });
      return { next: next === outline ? current : { ...current, outline: next }, result: next };
    })),
    captureNoteEdit: captureSermonNoteText,
    addSketch: (target, text) => {
      // The id is chosen once, outside the update: a replayed update finds its note already there.
      const note = { id: newClientId(), text: text.trim(), createdAt: new Date().toISOString() };
      if (!note.text) return Promise.resolve();
      return edit(current => {
        if ((current.scratch ?? []).some(existing => existing.id === note.id)) return { next: current, result: undefined };
        // The editor may have opened before the same node changed level.
        const place = placeOfNode(current.outline, target)
          ?? placeOfNode(current.outline, { id: target.id, kind: target.kind === 'point' ? 'subpoint' : 'point' });
        // The point is gone (removed on another device, or not saved yet): say so, so the typed words stay open.
        if (!place) throw new Error('The point for this scratch note is not in the saved plan');
        return { next: { ...current, scratch: [...(current.scratch ?? []), scratchNoteAt(place, note)] }, result: undefined };
      });
    },
    editSketch: (shown, text) => edit(current => {
      const live = shownSketch(current, shown);
      const next = live ? { ...current, scratch: current.scratch!.map(note => note === live ? { ...note, text } : note) } : current;
      return { next, result: undefined };
    }),
    deleteSketch: shown => edit(current => {
      const live = shownSketch(current, shown);
      const next = live ? { ...current, scratch: current.scratch!.filter(note => note !== live) } : current;
      return { next, result: undefined };
    }),
    // «Отменить» after a point was removed: the point, the thoughts it held and its sketches come back in one write,
    // as the removal took them away in one. `false`: the point is already in the plan, nothing was written.
    restoreOutlinePoint: (removed, movedSince) => undoPlan([removed], current => restoreOutlinePoint(current, removed, movedSince)),
    // A command of the whole plan that adds and removes points — a template applied, the plan cleared, a point
    // removed again: the new plan is worked out from the sermon as it is at the moment of writing, and what the
    // command takes and brings is read off that same edit. The page's picture may be a moment old; the lock and
    // «Отменить» must not be. A plan that only renames or reorders the same points is not such a command and
    // writes nothing here.
    changeOutlinePlan: plan => edit(current => {
      const outline = plan(current);
      const change = captureOutlinePlanChange(current, outline);
      const changed = change.removed.length > 0 || change.added.length > 0;
      return { next: changed ? replaceSermonOutline(current, outline) : current, result: changed ? change : undefined };
    }),
    // One write takes such a command back.
    restoreOutlinePlanChange: (change, movedSince) => undoPlan(change.removed, current => restoreOutlinePlanChange(current, change, movedSince)),
    captureSketchEdit: captureSermonNoteText
      && (note => captureSermonNoteText({ kind: 'scratch', id: note.id, createdAt: note.createdAt }, note.text)),
    updateSermonOutline: async (_sermonId, outline, baseOutline, onCollision, inputSequence, pointMove) => {
      const storeBeforeShowing = inputSequence?.storeBeforeShowing;
      if (pointMove && document.commitOutlineMove) {
        const { pointId, before } = pointMove;
        const observed = document.outlinePlacementVersion?.(before);
        const version = observed && observed.generation === pointMove.version.generation ? observed : pointMove.version;
        const opening = outlinePointGap(before, pointId), destination = outlinePointGap(outline, pointId);
        if (!opening || !destination) throw unavailable();
        const move: OutlinePointPlacementCapture = {
          generation: version.generation, before: outlinePointOrder(before), after: outlinePointOrder(outline),
          placement: { pointId, opening, destination, observedRevision: version.observedRevision,
            time: document.captureActionTime?.() ?? null },
        };
        return editEngineSermon({ update: fn => document.commitOutlineMove!(fn, move, storeBeforeShowing, pointMove.onCaptured) }, owner, current => {
          const apply = () => {
            const positioned = current.outline && projectOutlinePoint(current.outline, pointId, destination);
            if (!positioned) throw Object.assign(unavailable(), { code: 'decision-changed' });
            const next = replaceSermonOutline(current, positioned);
            return { next, result: positioned };
          };
          return inputSequence ? inputSequence.apply(baseOutline ?? null, outline, apply) : apply();
        });
      }
      const gesture = inputSequence?.subPointMove;
      const version = gesture?.version;
      const liveVersion = version && document.outlinePlacementVersion?.();
      if (version && liveVersion && liveVersion.generation !== version.generation) throw unavailable();
      // An editor remembers the version it opened with, and the person's own earlier saves move the saved
      // copy on. The hand has seen that copy when it shows every sub-point where this gesture found it.
      const seen = gesture && version && document.outlinePlacementVersion?.(gesture.before, 'subpoints');
      const move = gesture && version && document.commitSubpointMove && captureOutlineSubpointMove(gesture.before, outline,
        gesture.pointId, (seen ?? version).observedRevision, document.captureActionTime?.() ?? null);
      const opening = gesture && outlineSubpointGap(gesture.before, gesture.pointId);
      const destination = gesture && outlineSubpointGap(outline, gesture.pointId);
      const target = move ? { update: (fn: DocumentUpdater) => document.commitSubpointMove!(fn, move, gesture?.onCaptured, storeBeforeShowing) } : document;
      const titleOpening = inputSequence?.titleOpening;
      if (titleOpening && !inputSequence?.titleChoice && !move) {
        const title = readOutlineTitleText(outline, titleOpening.target);
        const admitted = title !== undefined && document.admitOutlineTitle?.(titleOpening, title, inputSequence.storeTitleBeforeShowing);
        if (admitted) return admitted;
      }
      let reviewOutline: SermonOutline | undefined;
      const placeChanged = Object.assign(new Error('The outline placement changed'), { code: 'decision-changed' });
      try {
        const result = await editEngineSermon(target, owner, current => {
          if (gesture) {
            // A stale board can bring back a removed point when the merge changes its children.
            const live = current.outline;
            if (!live || !opening || !destination || !findPointSection(live, opening.parentId)
              || !findPointSection(live, destination.parentId) || !outlineSubpointGap(live, gesture.pointId)) throw placeChanged;
          }
          const project = inputSequence?.projectLive ?? gesture?.projectLive;
          if (project) {
            const placed = project(current);
            if (!placed) throw placeChanged;
            const next = replaceSermonOutline(current, placed);
            return { next, result: next.outline ?? null };
          }
          const apply = (base: SermonOutline | null) => {
            const live = current.outline ?? null;
            const selectedTitle = inputSequence?.titleChoice;
            if (selectedTitle) {
              // The selection can remain backed up while this same editor accepts its next input.
              const previousTitle = readOutlineTitleText(base, selectedTitle.target);
              const accepted = mergeOpenOutlineTitle(selectedTitle, outline, live, base, previousTitle, true);
              if (accepted !== undefined) {
                const next = accepted ? replaceSermonOutline(current, accepted) : current;
                return { next, result: next.outline ?? null };
              }
            }
            const title = inputSequence?.titleOpening;
            if (title) {
              const shown = baseOutline ?? null;
              // Only this exact unchanged view can inherit the preceding input accepted by this column.
              const previousTitle = base !== shown && readOutlineTitleText(shown, title.target) === title.text
                ? readOutlineTitleText(base, title.target) : undefined;
              const accepted = mergeOpenOutlineTitle(title, outline, live, base, previousTitle);
              const next = accepted ? replaceSermonOutline(current, accepted) : current;
              return { next, result: next.outline ?? null };
            }
            const merged = mergeOutline(base, outline, live, onCollision === 'preferMine');
            if (merged.collisions.length) throw new OutlineCollisionError(merged.collisions, current.outline ?? null, 0, { outline: base });
            const next = replaceSermonOutline(current, merged.outline as SermonOutline);
            return { next, result: next.outline ?? null };
          };
          return inputSequence ? inputSequence.apply(baseOutline ?? null, outline, apply, current.outline) : apply(baseOutline ?? null);
        }, {
          ...(storeBeforeShowing && { storeStructureChange: true }),
          handlesRefusal: failure => failure === placeChanged || isOutlineCollisionError(failure),
          ...(titleOpening && { action: { kind: 'outline-title', opening: titleOpening } }),
          ...(!titleOpening && !inputSequence?.titleChoice && !move && {
            retainSermonOutlineReview: failure => {
              if (!isOutlineCollisionError(failure)) return;
              reviewOutline = failure.comparison?.local ?? outline;
              return { base: failure.baseline ? failure.baseline.outline : baseOutline ?? null,
                mine: reviewOutline, stored: failure.serverOutline, reviewWhole: failure.comparison?.reviewWhole };
            },
          }),
        });
        return reviewOutline ?? result;
      } catch (error) {
        // Existing backups can still receive a refusal from an earlier opening or an older writer.
        if (onCollision === 'preferMine' && isOutlineCollisionError(error)) {
          const local = error.comparison?.local ?? outline;
          const retained = onOutlineConflict?.(local, error.baseline ? error.baseline.outline : baseOutline ?? null, error.serverOutline);
          const target = inputSequence?.titleOpening?.target;
          const text = target && readOutlineTitleText(local, target);
          if (retained && target && text !== undefined) error.retainedTitle = { target, text };
        }
        throw error;
      }
    },
  };
}

/** The engine writer for one open sermon; must render inside that sermon's DataDocumentProvider. */
export function useEngineStructureWriter(sermonId: string, owner: string | null) {
  const document = useDataDocument({ collection: 'sermons', id: sermonId });
  const { captureActionTime } = useDocumentActions();
  const recovery = useOutlineConflict(owner ?? '', sermonId);
  usePublishShellTitle('sermons', sermonId, document.data);
  // Follow the latest document state only within this opening. On recovery, the old
  // target keeps its old facade, which rejects writes after that opening has retired.
  const opening = useMemo(() => ({
    owner, sermonId, identity: document.recoveryIdentity, document, captureActionTime,
    titleOpenings: new WeakMap<OutlineTitleVersion, SessionCheckpoint>(),
  }), [owner, sermonId, document.recoveryIdentity]);
  opening.document = document;
  opening.captureActionTime = captureActionTime;
  const writeTarget = useMemo<StructureDocument & Pick<SermonDocument, 'commit' | 'captureSermonPlanMode' | 'save'>>(() => ({
    update: (fn, options) => opening.document.update(fn, options),
    commit: (fn, action) => opening.document.commit(fn, action),
    save: () => opening.document.save(),
    captureSermonPlanMode: () => opening.document.captureSermonPlanMode(),
    captureSermonNoteText: (target, text) => opening.document.captureSermonNoteText(target, text),
    outlineTitleVersion: ({ target, text }) => {
      const checkpoint = opening.document.state?.checkpoint;
      const metadata = checkpoint?.confirmed.metadata;
      if (!checkpoint || metadata?.deleted
        || readOutlineTitleText((checkpoint.draft?.outline as unknown as SermonOutline | undefined) ?? null, target) !== text) return undefined;
      const version = { generation: metadata?.generation ?? null, observedRevision: metadata?.revision ?? 0 };
      opening.titleOpenings.set(version, checkpoint);
      return version;
    },
    admitOutlineTitle: (titleOpening, title, storeBeforeShowing) => {
      if (titleOpening.version?.generation === null && !storeBeforeShowing) return;
      const frame = titleOpening.version && opening.titleOpenings.get(titleOpening.version);
      if (!frame || !opening.document.editSermonOutlineTitle) return;
      return opening.document.editSermonOutlineTitle(frame, titleOpening, title, storeBeforeShowing).then(draft =>
        (draft?.outline as unknown as SermonOutline | undefined) ?? null);
    },
    storeOutlineAddition: update => opening.document.update(update, { storeOutlineAddition: true }),
    outlinePlacementVersion: (shown, scope) => savedPlacementVersion(opening.document.confirmed, shown, scope,
      opening.document.state?.checkpoint.pending),
    captureActionTime: () => opening.captureActionTime(),
    commitOutlineMove: (fn, move, storeBeforeShowing, onCaptured) => opening.document.commit(fn,
      { kind: 'outline-point-placement', move, ...(storeBeforeShowing && { storeBeforeShowing }) }, onCaptured),
    commitSubpointMove: (fn, move, onCaptured, storeBeforeShowing) => opening.document.commit(fn,
      { kind: 'outline-subpoint-placement', move, ...(storeBeforeShowing && { storeBeforeShowing }) }, onCaptured),
    commitThoughtBoardRepair: (fn, repair) => opening.document.commit(fn, { kind: 'thought-board-repair', repair }),
    captureReview: (selected, fn) => captureAiReview(opening.document, opening.captureActionTime(), selected, fn),
    commitPlanUndo: (fn, undoWords) => opening.document.commit(fn, { kind: 'sermon-plan-text', openings: {}, undoWords }),
  }), [opening]);
  const writer = useMemo(() => createEngineStructureWriter(writeTarget, owner, recovery.retain),
    [writeTarget, owner, recovery.retain]);
  return { writer, document, recovery, writeTarget };
}
