import {
  materializedNoteAddress, materializedNoteId, OLD_REMINDER_CREATED_AT, outlineNoteSketches, outlineNoteTargetOf,
  resolveScratchDestination, resolveStoredScratchCard, scratchNotesAtPlace,
  type OutlineSketchGap, type ScratchNoteIdentity, type ScratchPlace,
} from './scratchPlacement';

import type { ScratchNote, SermonOutline } from '@/models/models';

type LandingAnchor = ScratchNoteIdentity & { inlineId?: string };
export type ScratchLanding = { place: ScratchPlace; before?: LandingAnchor; after?: LandingAnchor };

/** The materialized note keeps one move identity when its outline node changes level. */
export function scratchMoveKey(id: string): string {
  const alternate = materializedNoteAddress(id)?.alternateId;
  return alternate && alternate < id ? alternate : id;
}

export function scratchIdentityAfterMove(note: ScratchNote): ScratchNoteIdentity {
  const reminder = outlineNoteTargetOf(note.id);
  return reminder ? { id: materializedNoteId(reminder, note.text), createdAt: OLD_REMINDER_CREATED_AT }
    : { id: note.id, createdAt: note.createdAt };
}

export function scratchLandingAnchor(note: ScratchNote): LandingAnchor {
  const identity = scratchIdentityAfterMove(note);
  return outlineNoteTargetOf(note.id) ? { ...identity, inlineId: note.id } : identity;
}

/** Crossing a surviving boundary proves the card was placed differently after this move. */
export function scratchLandingCardReader(landing: ScratchLanding, outline: SermonOutline | undefined,
  existing: ReadonlyMap<string, ScratchNote>, order: readonly string[], requireUnambiguous = false) {
  const anchorIndex = (anchor?: LandingAnchor) => {
    if (!anchor) return -1;
    const inline = anchor.inlineId ? order.indexOf(anchor.inlineId) : -1;
    if (inline >= 0) return inline;
    const card = resolveStoredScratchCard(outline, existing, anchor);
    return card ? order.indexOf(card.id) : -1;
  };
  const left = anchorIndex(landing.after), right = anchorIndex(landing.before);
  const ambiguous = requireUnambiguous && left < 0 && right < 0 && order.length > 1;
  return (wanted: ScratchNoteIdentity): ScratchNote | undefined => {
    if (ambiguous) return;
    const card = resolveStoredScratchCard(outline, existing, wanted);
    if (!card) return;
    const position = order.indexOf(card.id);
    return position > left && (right < 0 || position < right) ? card : undefined;
  };
}

export function captureOutlineSketchLanding(notes: readonly ScratchNote[], outline: SermonOutline, id: string, gap: OutlineSketchGap) {
  const shown = [...outlineNoteSketches(outline), ...notes];
  const sketch = shown.find(note => note.id === id);
  if (!sketch) return;
  const rows = scratchNotesAtPlace(shown, outline, gap.place).filter(note => note.id !== id);
  const at = gap.beforeId === undefined ? rows.length : rows.findIndex(note => note.id === gap.beforeId);
  if (at < 0) return;
  const before = rows[at], after = rows[at - 1];
  return { identity: scratchIdentityAfterMove(sketch), landing: { place: gap.place,
    before: before && scratchLandingAnchor(before), after: after && scratchLandingAnchor(after) } };
}

export function resolveOutlineSketchLanding(notes: readonly ScratchNote[], outline: SermonOutline, evidence: NonNullable<ReturnType<typeof captureOutlineSketchLanding>>) {
  const place = resolveScratchDestination(outline, evidence.landing.place);
  if (!place) return;
  const order = scratchNotesAtPlace([...outlineNoteSketches(outline), ...notes], outline, place).map(note => note.id);
  const findCard = scratchLandingCardReader(evidence.landing, outline, new Map(notes.map(note => [note.id, note])), order, true);
  return findCard(evidence.identity)?.id;
}
