import { getCanonicalTagForSection, normalizeStructureTag } from '@/utils/tagUtils';
import { normalizeStructure } from '@/utils/thoughtOrdering';

import type { Sermon, SermonOutline, Thought, ThoughtsBySection } from '@/models/models';
import type { StructureSectionId } from '@/utils/tagUtils';

const SECTIONS: StructureSectionId[] = ['introduction', 'main', 'conclusion'];

/**
 * What is wrong with a thought's section marks. `against` says what its section tag disagrees with: the section
 * of its point, a point that is gone from the plan, the section list it lies in, or the «under review» list.
 */
export type ThoughtTagIssue = { kind: 'multiple-tags' }
  | { kind: 'section-mismatch'; against: 'point' | 'placement'; expected: StructureSectionId }
  | { kind: 'section-mismatch'; against: 'missing-point' | 'review'; expected: null };

/**
 * Whether a thought's own marks contradict each other. A section tag is the old way to say where a thought
 * belongs; today its point says it, and for a thought without a point — the section list it lies in. A thought
 * that still carries a tag contradicts itself when the tag names another section than its point's, when its
 * point is gone, or, having no point, when any list that holds it is another section's or the «under review» one.
 *
 * A tagged thought that only lacks a point contradicts nothing: it waits in its section to be given one. That
 * state is also what deleting a point leaves behind after a move to another section wrote the section tag
 * (BUG-20261206-point-moved-then-deleted-leaves-thoughts-inconsistent) — the person marked nothing wrongly.
 */
export function thoughtTagIssue(thought: Pick<Thought, 'id' | 'tags' | 'outlinePointId'>, outline: SermonOutline,
  structure?: ThoughtsBySection | string | null): ThoughtTagIssue | null {
  const tags = thought.tags.map(tag => normalizeStructureTag(tag)).filter((tag): tag is NonNullable<typeof tag> => Boolean(tag));
  if (tags.length > 1) return { kind: 'multiple-tags' };
  if (tags.length === 0) return null;
  const agrees = (section: StructureSectionId) => tags[0] === getCanonicalTagForSection(section);
  if (thought.outlinePointId) {
    const ofPoint = SECTIONS.find(key => (outline[key] ?? []).some(point => point.id === thought.outlinePointId));
    if (!ofPoint) return { kind: 'section-mismatch', against: 'missing-point', expected: null };
    return agrees(ofPoint) ? null : { kind: 'section-mismatch', against: 'point', expected: ofPoint };
  }
  // Every list that holds the thought counts: an id left in two lists must not hide the one that disagrees.
  const lists = normalizeStructure(structure);
  const elsewhere = SECTIONS.find(section => (lists[section] ?? []).includes(thought.id) && !agrees(section));
  if (elsewhere) return { kind: 'section-mismatch', against: 'placement', expected: elsewhere };
  if ((lists.ambiguous ?? []).includes(thought.id)) return { kind: 'section-mismatch', against: 'review', expected: null };
  // In its tagged section, or listed nowhere (then the tag alone says where it belongs).
  return null;
}

/**
 * Whether a sermon holds a thought whose section marks contradict each other — the warning on the sermon page,
 * which also closes the way to the structure page. Moved out of the page so its tests check this code, not a
 * copy of it (BUG-20260929-tests-check-their-own-copy). Without an outline the page warns of nothing; a card
 * still shows several section tags on one thought.
 */
export const sermonHasInconsistentThoughts = (sermon: Sermon | null): boolean => {
  if (!sermon || !sermon.thoughts || !sermon.outline) return false;
  const structure = sermon.structure ?? sermon.thoughtsBySection;
  return sermon.thoughts.some(thought => thoughtTagIssue(thought, sermon.outline!, structure) !== null);
};
