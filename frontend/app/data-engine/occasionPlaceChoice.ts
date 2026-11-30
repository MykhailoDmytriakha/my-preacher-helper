import { readField, writeField } from './fieldValues';

import type { ConflictDetail, DocumentData } from './types';

const passageFields = ['ref', 'refs'] as const;

/** A place has one passage representation. An older mixed copy can still be read or removed. */
export const hasOneOccasionPlaceShape = (value: DocumentData): boolean => (value.ref === undefined) !== (value.refs === undefined);

/** A single passage and a chain are two shapes of the same choice, even when only one field conflicted. */
export function keepLocalOccasionPassages(collection: string, merged: DocumentData | null, authored: DocumentData | null,
  conflicts: readonly ConflictDetail[]): DocumentData | null {
  if (collection !== 'occasionPlaces' || !merged || !authored || !hasOneOccasionPlaceShape(authored)
    || !conflicts.some(({ path }) => path[0] === 'ref' || path[0] === 'refs')) return merged;
  return passageFields.reduce((value, field) => writeField(value, [field], readField(authored, [field])), merged);
}
