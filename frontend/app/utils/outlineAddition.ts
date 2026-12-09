import { findPointSection, findSubPointParent, subpointInsertionPositions, type SectionKey } from './outlineDnd';
import { mergeOutlineOrder } from './outlineMergeParts';
import { readOutlineTitleText } from './sermonNoteText';
import { sortSubPointsByPosition } from './subPoints';

import type { SermonOutline, SermonPoint } from '@/models/models';

type NewTitle = Pick<SermonPoint, 'id' | 'text'>;
export type OutlineAddition = { section: SectionKey; point: NewTitle } | { parentId: string; point: NewTitle };

function insertionIndex(rows: readonly { id: string }[], shown: readonly { id: string }[] | undefined, id: string) {
  const before = shown?.map(row => row.id) ?? null;
  const live = rows.map(row => row.id);
  const order = mergeOutlineOrder(before, [...(before ?? []), id], live, new Set([...live, id]));
  const previous = order[order.indexOf(id) - 1];
  return rows.findIndex(row => row.id === previous) + 1;
}

function findPoint(outline: SermonOutline | null, id: string) {
  if (!outline || readOutlineTitleText(outline, { kind: 'point', id }) === undefined) return undefined;
  const section = findPointSection(outline, id);
  return section ? outline[section]?.find(point => point.id === id) : undefined;
}

/** Add one title without reapplying the earlier titles, relationships or order from its screen. */
export function projectOutlineAddition(outline: SermonOutline, shown: SermonOutline | null, addition: OutlineAddition): SermonOutline | undefined {
  const { point } = addition;
  const root = findPointSection(outline, point.id);
  const nested = findSubPointParent(outline, point.id);
  const kind = 'parentId' in addition ? 'subpoint' : 'point';
  if (root || nested) {
    const sameKind = kind === 'point' ? root : nested;
    return sameKind && readOutlineTitleText(outline, { kind, id: point.id }) === point.text ? outline : undefined;
  }
  if ('section' in addition) {
    const { section } = addition;
    const rows = outline[section] ?? [];
    const at = insertionIndex(rows, shown?.[section], point.id);
    return { ...outline, [section]: [...rows.slice(0, at), point, ...rows.slice(at)] };
  }
  const section = findPointSection(outline, addition.parentId);
  const parent = findPoint(outline, addition.parentId);
  if (!section || !parent) return undefined;
  const rows = sortSubPointsByPosition(parent.subPoints);
  const before = findPoint(shown, parent.id);
  const at = insertionIndex(rows, before && sortSubPointsByPosition(before.subPoints), point.id);
  const positions = subpointInsertionPositions(rows, at, 1);
  if (!positions) return undefined;
  const subPoints = [...rows.slice(0, at), { ...point, position: positions[0] }, ...rows.slice(at)];
  return { ...outline, [section]: outline[section].map(row => row.id === parent.id ? { ...row, subPoints } : row) };
}
