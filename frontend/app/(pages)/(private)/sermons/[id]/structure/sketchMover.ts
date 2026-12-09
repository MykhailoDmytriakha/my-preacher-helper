/**
 * The structure board's sketch lists: name a node on the page, and turn a place of the hand into the
 * same gap the move command names. The mover sees only its own ids; the writer sees scratch ids.
 */
import { moverGapIndex, type MoverPlace } from '@/mover/react';
import { outlineNoteTargetOf, placeOfNode, sortScratch, type OutlineSketchGap } from '@/utils/scratchPlacement';

import type { ScratchNote, SermonOutline } from '@/models/models';
import type { OutlineNoteTarget } from '@/utils/sermonNoteText';

export const SKETCH_KIND = 'sketch';

export const sketchListId = ({ kind, id }: OutlineNoteTarget) => `sketches/${kind}/${encodeURIComponent(id)}`;
export const sketchItemId = (id: string) => `sketch/${encodeURIComponent(id)}`;

function decodeId(id: string): string | undefined {
  try { return decodeURIComponent(id) || undefined; }
  catch { return undefined; }
}

export function carriedSketchId(itemId: string): string | undefined {
  const [prefix, encoded, ...extra] = itemId.split('/');
  const id = prefix === SKETCH_KIND && encoded && !extra.length ? decodeId(encoded) : undefined;
  return id && !outlineNoteTargetOf(id) ? id : undefined;
}

/** Use the live next row first, then the row after the live previous one. A gap without neighbours names an empty list. */
export function sketchGapFromMover(outline: SermonOutline, notes: readonly ScratchNote[], sketchId: string,
  { container, previous, next }: MoverPlace): OutlineSketchGap | undefined {
  const [prefix, kind, encoded, ...extra] = container.split('/');
  if (prefix !== 'sketches' || (kind !== 'point' && kind !== 'subpoint') || !encoded || extra.length) return;
  const id = decodeId(encoded);
  const place = id && placeOfNode(outline, { kind, id });
  if (!place) return;

  const point = sortScratch(notes, outline).sections[place.section].points.find(entry => entry.id === place.pointId);
  const rows = place.subPointId ? point?.subPoints.find(entry => entry.id === place.subPointId)?.notes : point?.notes;
  if (!rows) return;
  const remaining = rows.filter(note => note.id !== sketchId);
  if (previous === null && next === null && remaining.length) return;
  const index = moverGapIndex(remaining.map(note => sketchItemId(note.id)), { previous, next });
  if (index !== undefined) return { place, beforeId: remaining[index]?.id };
}
