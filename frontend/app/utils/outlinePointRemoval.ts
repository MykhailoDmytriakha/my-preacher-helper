import { findPointSection, findSubPointParent, outlinePointGap, type OutlinePointGap } from '@/utils/outlineDnd';
import { materializedNoteId, outlineNoteSketches, outlineNoteTargetOf, outlineWithoutPoint, sameScratchPlace, scratchNoteAt, scratchPlaceOf,
  type ScratchPlace } from '@/utils/scratchPlacement';
import { patchSermonThought, replaceSermonOutline } from '@/utils/sermonThoughtEdits';
import { findThoughtSectionInStructure, normalizeStructure, type SectionKey } from '@/utils/thoughtOrdering';

import type { ScratchNote, Sermon, SermonOutline, SermonPoint } from '@/models/models';

/**
 * WHAT A REMOVED POINT HELD — taken at the moment of removal, so «Отменить» can put the point back whole.
 *
 * Removing a point is one write: the point leaves the plan, its thoughts stay in their section without a point,
 * its sketches stay in the section too, its reminder becomes a sketch. Putting only the point back (a snapshot
 * of the plan) would return an empty heading. The inverse needs what the removal detached, by name, AND where
 * the removal left each thing: only what still lies there is taken back. Anything the person has since moved,
 * reworded or deleted is theirs and stays as it is.
 */
export interface RemovedOutlinePoint {
  /** The point as it was, with its sub-points and its reminder. */
  point: SermonPoint;
  /** Where it stood: its section and the neighbours on both sides. */
  gap: OutlinePointGap;
  /** Its thoughts in the order of the section list: the sub-point each was under, and the list the removal leaves it in. */
  thoughts: { id: string; subPointId: string | null; leftIn: SectionKey | null }[];
  /** The sketches filed on it or on its sub-points, and where the removal leaves each. */
  sketches: { id: string; createdAt: string; subPointId: string | null; leftAt: ScratchPlace }[];
  /** The reminders of the point and its sub-points that the removal turns into sketches: which sketch, its words, its place. */
  reminders: { nodeId: string; sketchId: string; text: string; leftAt: ScratchPlace }[];
}

const listsOf = (sermon: Sermon) => sermon.structure ?? sermon.thoughtsBySection;

export function captureOutlinePointRemoval(sermon: Sermon, pointId: string): RemovedOutlinePoint | undefined {
  const outline = sermon.outline;
  const gap = outline && outlinePointGap(outline, pointId);
  const point = gap && outline[gap.section].find(candidate => candidate.id === pointId);
  if (!outline || !gap || !point) return undefined;
  // The removal itself, applied here, says where it leaves everything — no second copy of its rules.
  const after = replaceSermonOutline(sermon, outlineWithoutPoint(outline, pointId));
  const listed = normalizeStructure(listsOf(sermon))[gap.section] ?? [];
  const place = (id: string) => { const at = listed.indexOf(id); return at < 0 ? listed.length : at; };
  const thoughts = (sermon.thoughts ?? []).filter(thought => thought.outlinePointId === pointId)
    .sort((a, b) => place(a.id) - place(b.id))
    .map(thought => ({ id: thought.id, subPointId: thought.subPointId ?? null, leftIn: findThoughtSectionInStructure(listsOf(after), thought.id) }));
  const left = (id: string, createdAt?: string) => after.scratch?.find(note => note.id === id && (createdAt === undefined || note.createdAt === createdAt));
  const sketches = (sermon.scratch ?? []).flatMap(note => {
    const filed = scratchPlaceOf(note, outline), kept = left(note.id, note.createdAt);
    return filed.pointId === pointId && kept ? [{ id: note.id, createdAt: note.createdAt, subPointId: filed.subPointId, leftAt: scratchPlaceOf(kept, after.outline) }] : [];
  });
  const own = new Set([pointId, ...(point.subPoints ?? []).map(sub => sub.id)]);
  const reminders = outlineNoteSketches(outline).flatMap(sketch => {
    const target = outlineNoteTargetOf(sketch.id);
    if (!target || !own.has(target.id)) return [];
    const sketchId = materializedNoteId(target, sketch.text), kept = left(sketchId);
    return kept ? [{ nodeId: target.id, sketchId, text: sketch.text.trim(), leftAt: scratchPlaceOf(kept, after.outline) }] : [];
  });
  return { point, gap, thoughts, sketches, reminders };
}

/**
 * The point as it goes back: without a sub-point whose id the plan has taken since or that it held twice, and
 * without a reminder whose sketch the person has since moved, reworded or deleted — those words are theirs now.
 */
function pointToPutBack(current: Sermon, outline: SermonOutline, { point, reminders }: RemovedOutlinePoint): SermonPoint {
  const keepsReminder = (nodeId: string) => {
    const turned = reminders.find(reminder => reminder.nodeId === nodeId);
    if (!turned) return true;
    const sketch = current.scratch?.find(note => note.id === turned.sketchId);
    return Boolean(sketch) && sketch!.text.trim() === turned.text && sameScratchPlace(scratchPlaceOf(sketch!, outline), turned.leftAt);
  };
  const withReminder = <Node extends { id: string; note?: string }>(node: Node): Node => {
    if (node.note === undefined || keepsReminder(node.id)) return node;
    const { note: _note, ...rest } = node;
    return rest as Node;
  };
  const seen = new Set<string>();
  const subPoints = point.subPoints?.filter(sub => !findPointSection(outline, sub.id) && !findSubPointParent(outline, sub.id)
    && !seen.has(sub.id) && Boolean(seen.add(sub.id))).map(withReminder);
  return withReminder({ ...point, ...(point.subPoints && { subPoints }) });
}

/** The plan with the point back in its gap: before the neighbour that followed it, else after the one before it, else at the end. */
function outlineWithPointBack(outline: SermonOutline, gap: OutlinePointGap, back: SermonPoint): SermonOutline {
  const list = outline[gap.section] ?? [];
  const next = gap.next === null ? -1 : list.findIndex(candidate => candidate.id === gap.next);
  const previous = gap.previous === null ? -1 : list.findIndex(candidate => candidate.id === gap.previous);
  // The following neighbour first: two points removed side by side come back in their order, whichever is undone first.
  const index = next >= 0 ? next : previous >= 0 ? previous + 1 : gap.previous === null ? 0 : list.length;
  return { ...outline, [gap.section]: [...list.slice(0, index), back, ...list.slice(index)] };
}

/**
 * The sermon with a removed point back where it stood, holding again what the removal detached — as far as that
 * still lies where the removal left it. A thought that has since been given another point, moved to another list
 * or deleted stays as it is; so does a sketch filed elsewhere since. `undefined` when the point is already in
 * the plan (put back on another device, or the removal never reached this copy).
 */
export function restoreOutlinePoint(current: Sermon, removed: RemovedOutlinePoint): Sermon | undefined {
  const outline: SermonOutline = current.outline ?? { introduction: [], main: [], conclusion: [] };
  const { point, gap } = removed;
  if (findPointSection(outline, point.id) || findSubPointParent(outline, point.id)) return undefined;
  const back = pointToPutBack(current, outline, removed);
  const hasSubPoint = (id: string | null) => Boolean(id && back.subPoints?.some(sub => sub.id === id));
  // A reminder that goes back takes its sketch with it in this very call (`scratchAfterOutlineChange`).
  let next = replaceSermonOutline(current, outlineWithPointBack(outline, gap, back));
  for (const link of removed.thoughts) {
    const live = current.thoughts.find(thought => thought.id === link.id);
    if (!live || live.outlinePointId || findThoughtSectionInStructure(listsOf(current), link.id) !== link.leftIn) continue;
    next = patchSermonThought(next, link.id, { outlinePointId: point.id, subPointId: hasSubPoint(link.subPointId) ? link.subPointId : null });
  }
  if (!removed.sketches.length || !next.scratch?.length) return next;
  const held = new Map(removed.sketches.map(sketch => [`${sketch.id}\n${sketch.createdAt}`, sketch]));
  let refiled = false;
  const scratch = next.scratch.map((note): ScratchNote => {
    const kept = held.get(`${note.id}\n${note.createdAt}`);
    if (!kept || !sameScratchPlace(scratchPlaceOf(note, next.outline), kept.leftAt)) return note;
    refiled = true;
    const { section: _section, outlinePointId: _point, subPointId: _sub, ...rest } = note;
    return scratchNoteAt({ section: gap.section, pointId: point.id, subPointId: hasSubPoint(kept.subPointId) ? kept.subPointId : null }, rest);
  });
  return refiled ? { ...next, scratch } : next;
}
