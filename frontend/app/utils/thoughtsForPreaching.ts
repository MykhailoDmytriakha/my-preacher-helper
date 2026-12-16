import { getVisualOrderedThoughtsBySection, getVisualSectionOutlinePoints, type VisualOutlineSectionKey } from '@/utils/sermonVisualOrder';
import { buildSubPointRenderableEntries, type SubPointRenderableEntry } from '@/utils/subPoints';

import type { Sermon, SermonPoint, Thought } from '@/models/models';

export interface PreachingThoughtsPart {
  points: Array<{ point: SermonPoint; entries: Array<SubPointRenderableEntry<Thought>> }>;
  /** Thoughts that stand in this part of the sermon but on none of its points: they close the part. */
  loose: Thought[];
}

export type PreachingThoughts = Record<VisualOutlineSectionKey, PreachingThoughtsPart>;

const PARTS = ['introduction', 'main', 'conclusion'] as const;

type ThoughtsSermon = Pick<Sermon, 'thoughts' | 'structure' | 'thoughtsBySection' | 'outline'>;

/**
 * THE SERMON AS ITS THOUGHTS, for preaching from them (the owner, 2026-12-15: his thoughts are passages of Scripture, and
 * he preaches from those, not from a written plan). The order is the one Structure and the left side of the plan page
 * show (`sermonVisualOrder`, `subPoints`); this only lays it out part by part and decides nothing of its own.
 */
export function thoughtsForPreaching(sermon: ThoughtsSermon): PreachingThoughts {
  const part = (section: VisualOutlineSectionKey): PreachingThoughtsPart => {
    const thoughts = getVisualOrderedThoughtsBySection(sermon, section);
    const points = getVisualSectionOutlinePoints(sermon, section);
    const onPoint = new Set(points.map((point) => point.id));
    return {
      points: points.map((point) => ({
        point,
        entries: buildSubPointRenderableEntries(thoughts.filter((thought) => thought.outlinePointId === point.id), point.subPoints ?? []),
      })),
      loose: thoughts.filter((thought) => !thought.outlinePointId || !onPoint.has(thought.outlinePointId)),
    };
  };
  return { introduction: part('introduction'), main: part('main'), conclusion: part('conclusion') };
}

/** How many thoughts preaching from thoughts shows, and how many stay out of it: those still «under consideration». */
export function preachableThoughts(sermon: ThoughtsSermon): { shown: number; leftOut: number } {
  return {
    shown: PARTS.reduce((count, section) => count + getVisualOrderedThoughtsBySection(sermon, section).length, 0),
    leftOut: getVisualOrderedThoughtsBySection(sermon, 'ambiguous').length,
  };
}
