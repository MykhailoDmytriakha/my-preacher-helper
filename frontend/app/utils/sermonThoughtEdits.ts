import { contentFingerprint } from '@/utils/contentFingerprint';
import { deepCleanUndefined } from '@/utils/deepCleanUndefined';
import { applyPromotedPlanText } from '@/utils/promotedPlanText';
import { scratchAfterOutlineChange } from '@/utils/scratchPlacement';
import { getVisualOrderedThoughtsBySection, VISUAL_SECTION_ORDER } from '@/utils/sermonVisualOrder';
import { getCanonicalTagForSection, normalizeStructureTag, type StructureSectionId } from '@/utils/structureTags';
import { findThoughtSectionInStructure, insertThoughtIdInStructure, normalizeStructure, removeThoughtIdFromStructure, resolveSectionForNewThought, resolveSectionFromOutline, resolveSectionFromTags, type SectionKey } from '@/utils/thoughtOrdering';

import type { Sermon, SermonOutline, Thought } from '@/models/models';

export type ThoughtFieldPatch = Partial<Omit<Thought, 'id'>>;
const fields = new Set(['text', 'tags', 'date', 'outlinePointId', 'subPointId', 'position', 'isLocked', 'keyFragments']);

/**
 * The lists of a sermon name only thoughts it has. A name whose thought is gone is dropped when the lists are written: written
 * into the second list field (the one the sermon did not have yet) it would be a new defect, and the server refuses the whole
 * change (`invalid-document`). Healthy lists come back as they are.
 */
function withoutMissingThoughts<T extends ReturnType<typeof normalizeStructure>>(lists: T, thoughts: readonly Thought[]): T {
  const living = new Set(thoughts.map(item => item.id));
  const keys = Object.keys(lists) as Array<keyof T>;
  if (keys.every(key => (lists[key] as unknown as string[]).every(id => living.has(id)))) return lists;
  return Object.fromEntries(keys.map(key => [key, (lists[key] as unknown as string[]).filter(id => living.has(id))])) as unknown as T;
}

/** Pure domain transforms; persistence, ancestors and conflict resolution belong to DataEngine. */
const withPlacement = (current: Sermon, thought: Thought, thoughts: Thought[], intended?: SectionKey): Sermon => {
  const section = intended ?? resolveSectionForNewThought({ sermon: current, outlinePointId: thought.outlinePointId, tags: thought.tags });
  const structure = withoutMissingThoughts(insertThoughtIdInStructure({
    structure: current.structure ?? current.thoughtsBySection, section, thoughtId: thought.id,
    outlinePointId: thought.outlinePointId, thoughts, thoughtsById: new Map(thoughts.map(item => [item.id, item])), outline: current.outline,
  }), thoughts);
  return { ...current, thoughts, structure, thoughtsBySection: structure };
};
/**
 * `section` is where the person put it — a board column. Without one the thought is placed by its
 * outline point and tags; a tagless thought added in a column would otherwise land under review.
 */
export const addSermonThought = (current: Sermon, thought: Thought, section?: StructureSectionId): Sermon => {
  const existing = current.thoughts.find(item => item.id === thought.id);
  if (existing) {
    if (contentFingerprint(existing) !== contentFingerprint(thought)) throw new Error('A different thought already uses this ID');
    return current;
  }
  return withPlacement(current, thought, [thought, ...current.thoughts], section);
};
/**
 * `stood` is the part of the point the thought stood under. It decides where a thought that some list names stays when the lists
 * disagree with its point (a thought named in two lists, or in the list of another part); a thought no list names keeps going by
 * its tags, or to review.
 */
export const patchSermonThought = (current: Sermon, id: string, patch: ThoughtFieldPatch, stood?: SectionKey | null): Sermon => {
  if (Object.keys(patch).some(key => !fields.has(key))) throw new Error('Unsupported thought field');
  const existing = current.thoughts.find(item => item.id === id);
  if (!existing) throw new Error('The thought was deleted');
  const next: Thought = deepCleanUndefined({ ...existing, ...patch });
  if (Object.prototype.hasOwnProperty.call(patch, 'outlinePointId') && (patch.outlinePointId ?? null) !== (existing.outlinePointId ?? null)
    && !Object.prototype.hasOwnProperty.call(patch, 'subPointId')) next.subPointId = null;
  const thoughts = current.thoughts.map(item => item.id === id ? next : item);
  const listed = findThoughtSectionInStructure(current.structure ?? current.thoughtsBySection, id);
  const previousSection = listed && listed !== 'ambiguous' && stood ? stood : listed;
  // The reading order of thoughtOrdering: an outline point names the section, then where the person put
  // it (a board drag stores the column only), then tags. A tag counts only when this edit changed it.
  const tagSection = resolveSectionFromTags(next.tags);
  const retagged = tagSection !== null && tagSection !== resolveSectionFromTags(existing.tags);
  const nextSection = resolveSectionFromOutline(current, next.outlinePointId ?? null)
    ?? (retagged ? tagSection : previousSection ?? tagSection ?? 'ambiguous');
  return previousSection !== nextSection || (existing.outlinePointId ?? null) !== (next.outlinePointId ?? null)
    ? withPlacement(current, next, thoughts, nextSection) : { ...current, thoughts };
};
export const deleteSermonThought = (current: Sermon, id: string): Sermon => {
  const thoughts = current.thoughts.filter(item => item.id !== id);
  const structure = withoutMissingThoughts(removeThoughtIdFromStructure(current.structure ?? current.thoughtsBySection, id), thoughts);
  return { ...current, thoughts, structure, thoughtsBySection: structure };
};

const outlineEntries = (outline?: SermonOutline) => (['introduction', 'main', 'conclusion'] as const)
  .flatMap(section => (outline?.[section] ?? []).map(point => ({ point, section })));

/**
 * Where each thought is read: the visible order of Structure and Plan (`sermonVisualOrder`) — section after section,
 * point after point, a point's own thoughts and its sub-points interleaved by position. Not the section list alone:
 * the list keeps a point's thoughts in the order they were dropped, whatever sub-point each stands under.
 */
function readingPlaces(sermon: Sermon): Map<string, number> {
  const place = new Map<string, number>();
  for (const section of VISUAL_SECTION_ORDER) {
    for (const thought of getVisualOrderedThoughtsBySection(sermon, section)) if (!place.has(thought.id)) place.set(thought.id, place.size);
  }
  for (const thought of sermon.thoughts ?? []) if (!place.has(thought.id)) place.set(thought.id, place.size);
  return place;
}

/**
 * THE THOUGHTS A PLAN CHANGE CARRIES KEEP THE ORDER THEY WERE READ IN.
 *
 * A thought follows its point or sub-point to another place, or stays in its section without a point when the
 * point is removed. The rows are patched one by one in STORED order — the newest thought first
 * (`addSermonThought`) — and the lists put a thought that arrives after the ones already there, or by date
 * (`canonicalizeStructure`); so the thoughts of one node arrived in reverse, or with the newest first. For a
 * thought without a stored position the list IS its place on the screen, and most thoughts have none.
 *
 * So, once every row is patched: the places the carried thoughts took in each list stay theirs, and within one
 * point (or among the thoughts without a point) they stand there in the order they were read before the change.
 * A thought is carried when the change gave it another section or another point. Nothing else in a list moves.
 */
function carriedInReadingOrder(before: Sermon, after: Sermon): Sermon {
  const was = new Map((before.thoughts ?? []).map(thought => [thought.id, thought]));
  const now = new Map((after.thoughts ?? []).map(thought => [thought.id, thought]));
  const wasIn = normalizeStructure(before.structure ?? before.thoughtsBySection);
  const lists = normalizeStructure(after.structure ?? after.thoughtsBySection);
  const group = (id: string) => now.get(id)?.outlinePointId ?? '';
  let read: Map<string, number> | undefined;
  let changed = false;
  for (const section of VISUAL_SECTION_ORDER) {
    const ids = lists[section] ?? [], stood = new Set(wasIn[section] ?? []);
    const carried = ids.filter(id => {
      const old = was.get(id), current = now.get(id);
      return Boolean(old && current) && (!stood.has(id) || (old!.outlinePointId ?? '') !== (current!.outlinePointId ?? ''));
    });
    if (carried.length < 2) continue;
    const places = read ??= readingPlaces(before);
    const taken = new Set(carried), waiting = new Map<string, string[]>(), given = new Map<string, number>();
    for (const id of [...carried].sort((a, b) => places.get(a)! - places.get(b)!)) {
      const members = waiting.get(group(id));
      if (members) members.push(id); else waiting.set(group(id), [id]);
    }
    const ordered = ids.map(id => {
      if (!taken.has(id)) return id;
      const at = given.get(group(id)) ?? 0;
      given.set(group(id), at + 1);
      return waiting.get(group(id))![at];
    });
    if (ordered.some((id, index) => id !== ids[index])) { lists[section] = ordered; changed = true; }
  }
  return changed ? { ...after, structure: lists, thoughtsBySection: lists } : after;
}

/**
 * Replace an outline and repair only the assignments affected by this explicit outline edit: thoughts and
 * scratch notes follow their points and sub-points, and a removed node's old reminder stays as a note.
 * Older embedded plan text becomes available under its own node before network delivery.
 */
export function replaceSermonOutline(current: Sermon, outline: SermonOutline): Sermon {
  const before = outlineEntries(current.outline), after = outlineEntries(outline);
  const scratch = scratchAfterOutlineChange(current.scratch ?? [], current.outline, outline);
  const scratchChanged = scratch.length !== (current.scratch ?? []).length || scratch.some((note, index) => note !== current.scratch?.[index]);
  let next: Sermon = { ...current, outline, ...(scratchChanged ? { scratch } : {}) };
  for (const thought of current.thoughts ?? []) {
    const previous = before.find(entry => entry.point.id === thought.outlinePointId);
    if (!previous) continue;
    const patch = outlineThoughtPatch(thought, previous, after);
    if (Object.keys(patch).length) next = patchSermonThought(next, thought.id, patch, previous.section);
  }
  return applyPromotedPlanText(current, carriedInReadingOrder(current, next));
}

function outlineThoughtPatch(thought: Thought, previous: ReturnType<typeof outlineEntries>[number], after: ReturnType<typeof outlineEntries>): ThoughtFieldPatch {
  const hadSub = Boolean(thought.subPointId && previous.point.subPoints?.some(sub => sub.id === thought.subPointId));
  const movedSub = hadSub ? after.find(entry => entry.point.subPoints?.some(sub => sub.id === thought.subPointId)) : undefined;
  const promotedSub = hadSub ? after.find(entry => entry.point.id === thought.subPointId) : undefined;
  const nestedPoint = after.find(entry => entry.point.subPoints?.some(sub => sub.id === thought.outlinePointId));
  const target = movedSub ?? promotedSub ?? nestedPoint ?? after.find(entry => entry.point.id === thought.outlinePointId);
  const patch: ThoughtFieldPatch = {};
  if (!target) { patch.outlinePointId = null; patch.subPointId = null; }
  else {
    if (target.point.id !== thought.outlinePointId) { patch.outlinePointId = target.point.id; patch.subPointId = thought.subPointId ?? null; }
    if (promotedSub) patch.subPointId = null;
    else if (nestedPoint && !movedSub) patch.subPointId = thought.outlinePointId;
    else if (hadSub && !movedSub) patch.subPointId = null;
    if (target.section !== previous.section) patch.tags = [
      ...thought.tags.filter(tag => !normalizeStructureTag(tag)), getCanonicalTagForSection(target.section),
    ];
  }
  return patch;
}
