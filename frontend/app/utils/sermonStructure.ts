import { z } from 'zod';

import { SECTION_KEYS } from '@/utils/outlineDnd';
import { lockedOutlinePointIds } from '@/utils/outlineLocks';
import { pointsThatStay } from '@/utils/outlineTemplates';
import { readPlanText } from '@/utils/planTextStorage';
import { outlineOrEmpty, scratchPlaceOf } from '@/utils/scratchPlacement';
import { sortSubPointsByPosition } from '@/utils/subPoints';
import { normalizeCapitalizedTitle } from '@/utils/textNormalization';

import type { OutlinePoint, Sermon, SermonOutline } from '@/models/models';

/**
 * THE STRUCTURE OF A SERMON AS IT IS CARRIED IN THE HEAD: the names of the points and sub-points of the three parts, and
 * nothing under them (owner, 2026-12-28: «high-level overview… суть этой структуры, чтобы она запомнилась»). The same
 * names head the plan and its print; what is said under them is the plan's text and is made later.
 */
export const STRUCTURE_EDIT_LIMIT = 12_000;
/** The edits that go to the model; earlier ones are in the structure already. */
export const STRUCTURE_EDIT_CHAIN = 100;
/** Fewer thoughts than this hold no movement to find yet. */
export const STRUCTURE_THOUGHTS_MIN = 3;
/** What can be typed into a name; a name that came longer from elsewhere is still kept and sent whole. */
export const STRUCTURE_NAME_LIMIT = 300;
const NAME_MAX = 5000;

const structurePoint = z.object({ name: z.string().max(NAME_MAX), subPoints: z.array(z.string().max(NAME_MAX)).max(60) });
const structurePoints = z.array(structurePoint).max(60);
export const sermonStructure = z.object({ introduction: structurePoints, main: structurePoints, conclusion: structurePoints });
export type StructurePoint = z.infer<typeof structurePoint>;
export type SermonStructure = z.infer<typeof sermonStructure>;

/** What the model is asked: the thoughts as the screen holds them, and for a change the structure on the screen and what was said. */
export const sermonStructureRequest = z.object({
  title: z.string().max(1000),
  verse: z.string().max(20_000),
  thoughts: z.array(z.string().min(1).max(50_000)).min(1).max(1000),
  present: sermonStructure.nullable(),
  earlier: z.array(z.string().min(1).max(STRUCTURE_EDIT_LIMIT)).max(STRUCTURE_EDIT_CHAIN),
  edit: z.string().trim().min(1).max(STRUCTURE_EDIT_LIMIT).nullable(),
}).refine(({ present, edit }) => (present === null) === (edit === null), 'A change is said over a structure');
export type SermonStructureRequest = z.infer<typeof sermonStructureRequest>;

const eachPart = (of: (section: (typeof SECTION_KEYS)[number]) => StructurePoint[]): SermonStructure =>
  ({ introduction: of('introduction'), main: of('main'), conclusion: of('conclusion') });

/** The names as they are kept: trimmed, raised, without empty ones and without one sub-point said twice in its point. */
export const cleanStructure = (structure: SermonStructure): SermonStructure => eachPart(section => structure[section].flatMap(point => {
  const name = normalizeCapitalizedTitle(point.name);
  const subPoints = [...new Set(point.subPoints.map(normalizeCapitalizedTitle).filter(Boolean))];
  return name ? [{ name, subPoints }] : subPoints.map(sub => ({ name: sub, subPoints: [] }));
}));

export const structureOfOutline = (outline: SermonOutline | null | undefined): SermonStructure => eachPart(section =>
  (outline?.[section] ?? []).map(point => ({ name: point.text, subPoints: sortSubPointsByPosition(point.subPoints ?? []).map(sub => sub.text) })));

/** The structure as a plan skeleton; the ids are placeholders — `outlineWithTemplate` gives the sermon its own. */
export const outlineOfStructure = (structure: SermonStructure): SermonOutline => {
  const points = (section: (typeof SECTION_KEYS)[number]): OutlinePoint[] => structure[section].map((point, at) => ({
    id: `${section}-${at}`, text: point.name,
    ...(point.subPoints.length && { subPoints: point.subPoints.map((text, index) => ({ id: `${section}-${at}-${index}`, text, position: (index + 1) * 1000 })) }),
  }));
  return { introduction: points('introduction'), main: points('main'), conclusion: points('conclusion') };
};

export const sameStructure = (a: SermonStructure, b: SermonStructure): boolean => JSON.stringify(cleanStructure(a)) === JSON.stringify(cleanStructure(b));
export const structureNames = (structure: SermonStructure): string[] =>
  SECTION_KEYS.flatMap(section => structure[section].flatMap(point => [point.name, ...point.subPoints]));

/** The thoughts in the order they came: the road a preacher goes is often the order he thought in. */
export const thoughtsForStructure = (sermon: Pick<Sermon, 'thoughts'>): string[] =>
  [...(sermon.thoughts ?? [])].sort((a, b) => a.date.localeCompare(b.date)).map(({ text }) => text.replace(/\s+/g, ' ').trim()).filter(Boolean);

/** One state of the structure he has been shown: the first one, or the one his words gave. */
const structureRound = z.object({
  id: z.string(),
  /** The round it was said over. */
  parent: z.string().nullable(),
  said: z.string().nullable(),
  /** It stood in the sermon when the window was opened: not found in the thoughts here. */
  own: z.boolean().optional(),
  structure: sermonStructure,
  /** The names this round brought, for marking them; a name typed over by hand is his and is not among them. */
  fresh: z.array(z.string()),
});
export const structureDraft = z.object({ rounds: z.array(structureRound), atId: z.string().nullable(), text: z.string() });
export type StructureRound = z.infer<typeof structureRound>;
/** What the window holds until the structure is accepted. */
export type StructureDraft = z.infer<typeof structureDraft>;

/** The words that led to a round, in their order: a road he went back from is not told to the model. */
export function saidBehind(rounds: readonly StructureRound[], id: string | null): string[] {
  const byId = new Map(rounds.map(round => [round.id, round]));
  const road: StructureRound[] = [];
  for (let at = id ? byId.get(id) : undefined; at && !road.includes(at); at = at.parent ? byId.get(at.parent) : undefined) road.unshift(at);
  return road.flatMap(({ said }) => (said ? [said] : [])).slice(-STRUCTURE_EDIT_CHAIN);
}

/** The points something of his lies under: a thought, a sketch, a reminder, written plan text, or a lock. */
export function pointsInUse(sermon: Sermon): Set<string> {
  const outline = outlineOrEmpty(sermon.outline), written = readPlanText(sermon);
  const used = lockedOutlinePointIds(sermon.thoughts ?? []);
  for (const { outlinePointId } of sermon.thoughts ?? []) if (outlinePointId) used.add(outlinePointId);
  for (const note of sermon.scratch ?? []) { const { pointId } = scratchPlaceOf(note, outline); if (pointId) used.add(pointId); }
  for (const section of SECTION_KEYS) for (const point of outline[section]) {
    const subPoints = point.subPoints ?? [];
    if (point.note?.trim() || subPoints.some(sub => sub.note?.trim()) || [point, ...subPoints].some(({ id }) => written[id]?.trim())) used.add(point.id);
  }
  return used;
}
/** Only while the points hold nothing may a new structure take the place of the old one without taking anything away from him. */
export function pointsHoldNothing(sermon: Sermon): boolean {
  const used = pointsInUse(sermon), outline = outlineOrEmpty(sermon.outline);
  return !SECTION_KEYS.some(section => outline[section].some(({ id }) => used.has(id)));
}
/** The points a new structure leaves alone, on the sermon as it is when it is written: in use by then, or not among those he had seen. */
export const pointsBesideStructure = (sermon: Sermon, seen: ReadonlySet<string>): Set<string> =>
  new Set([...pointsThatStay(sermon, seen), ...pointsInUse(sermon)]);
