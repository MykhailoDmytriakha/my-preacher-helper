import { sermonNoteConflictTarget, withOutlineNoteText } from '@/utils/sermonNoteText';

import { object } from './fieldValues';
import { outlineTitlePath, outlineTitleRows } from './outlineTitleAction';
import { boundedRowId } from './rowFieldAction';

import type { ActionTime } from './actionClock';
import type { RowDetailPolicy } from './rowDetailAction';
import type { RowFieldStamp } from './rowFieldAutosave';
import type { Json } from './types';
import type { SermonOutline } from '@/models/models';
import type { SermonNoteOpening } from '@/utils/sermonNoteText';

/**
 * SHORT WORDS BESIDE THE PLAN: a sketch, and the older reminder kept on a point or a sub-point. All of them are typed in one place
 * (`captureSermonNoteText`) and ordered by one rule, the rule of every timed row (`rowDetailOrder.server.ts`).
 */
export const SCRATCH_TEXT_POLICY: RowDetailPolicy<'text', string> = {
  collection: 'sermons', fields: ['text'],
  birth: { field: 'scratch', leaf: 'createdAt', accepts: (value): value is string => typeof value === 'string' && value.length <= 128 },
  target: () => ({ field: 'scratch', leaf: 'text', accepts: (value): value is string => typeof value === 'string' }),
  proofs: 'scratchTextProofs', actions: 'scratchTextActions', history: '_scratchTextHistory',
  repeatedFields: ['text'], allowUnclocked: true, atomicChoice: true, rememberOpenings: true, seedOpeningFromStoredValue: true,
};

const replaceNote = (rows: Json | undefined, id: string, note: string | null): Json | undefined => object(rows)
  ? (withOutlineNoteText(rows as unknown as SermonOutline, { kind: 'point', id }, note ?? undefined) as unknown as Json | undefined) ?? rows : rows;

/** A point without a reminder is a point whose reminder is absent, so the first words and the last removal have an order too. */
export const OUTLINE_NOTE_POLICY: RowDetailPolicy<'note', string | null> = {
  collection: 'sermons', fields: ['note'],
  birth: { field: 'outline', leaf: 'id', accepts: boundedRowId, container: { rows: outlineTitleRows, replace: rows => rows } },
  target: () => ({ field: 'outline', leaf: 'note', missing: null, container: { rows: outlineTitleRows, replace: replaceNote },
    accepts: (value): value is string | null => value === null || typeof value === 'string' }),
  proofs: 'outlineNoteProofs', actions: 'outlineNoteActions', history: '_outlineNoteHistory',
  repeatedFields: ['note'], allowUnclocked: true, atomicChoice: true, rememberOpenings: true, seedOpeningFromStoredValue: true,
};

/** Where the reminder of a row stands in this outline. */
export function outlineNotePath(id: string, outline: unknown): string[] | undefined {
  const title = outlineTitlePath('outline', id, outline);
  return title && [...title.slice(0, -1), 'note'];
}
export function outlineNoteId(path: readonly string[]): string | undefined {
  const target = sermonNoteConflictTarget(path);
  return target && target.kind !== 'scratch' ? target.id : undefined;
}

/** The window was opened with `text`: what came to the page after that is not what the person edited. */
export function noteTextStamp({ target, text, generation, observedRevision }: SermonNoteOpening, time: ActionTime | null): RowFieldStamp {
  return { field: target.kind === 'scratch' ? 'scratch-text' : 'outline-note', rowId: target.id, time,
    ...(observedRevision && { noteOpening: { text, version: { generation, observedRevision } } }) };
}
