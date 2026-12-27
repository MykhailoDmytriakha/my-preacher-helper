import { SECTION_KEYS, type SectionKey } from '@/utils/outlineDnd';

import type { SermonOutline } from '@/models/models';

/** Where on the board a thought was dictated. */
export interface RecordedPlace { sectionId: string; pointId?: string; subPointId?: string }
export interface ThoughtPlace { section: SectionKey | null; pointId?: string; subPointId?: string }

/**
 * THE PLACE A DICTATED THOUGHT GOES TO NOW. Between «Stop» and the thought its point can be carried to another section
 * and its sub-point under another point: the thought follows. A point deleted since leaves its thoughts in the section,
 * without a point — this one too. Without a target (the sermon's own page) the thought has no place yet.
 */
export function placeOfRecording(target: RecordedPlace | undefined, outline: SermonOutline | undefined): ThoughtPlace {
  if (!target) return { section: null };
  for (const section of target.subPointId ? SECTION_KEYS : []) {
    const point = outline?.[section]?.find(item => item.subPoints?.some(sub => sub.id === target.subPointId));
    if (point) return { section, pointId: point.id, subPointId: target.subPointId };
  }
  const home = target.pointId && SECTION_KEYS.find(section => outline?.[section]?.some(point => point.id === target.pointId));
  if (home) return { section: home, pointId: target.pointId };
  return { section: SECTION_KEYS.find(section => section === target.sectionId) ?? null };
}
