import { equalValues, object } from './fieldValues';
import { hasOneOccasionPlaceShape } from './occasionPlaceChoice';

import type { ConflictDetail, DocumentData, FieldChange, FieldValue, Json } from './types';

/** THE PASSAGES OF AN OWN PLACE ARE ONE CHOICE: `ref` holds one of them, `refs` a chain. Both shapes are ordered as one list. */
export const OCCASION_PASSAGES = { field: 'passages', action: 'occasionPassagesAction', proof: 'occasionPassages', causal: true,
  accepts: (value: unknown): value is Json[] => Array.isArray(value) && value.length > 0 && value.every(object) } as const;

const shapes = ['ref', 'refs'] as const;
const shaped = (shape: typeof shapes[number], { value }: FieldValue): FieldValue => {
  const passages = value as Json[];
  return shape === 'ref' ? passages.length === 1 ? { exists: true, value: passages[0] } : { exists: false }
    : passages.length > 1 ? { exists: true, value: passages } : { exists: false };
};
const passagesOf = (value: DocumentData): FieldValue | undefined =>
  hasOneOccasionPlaceShape(value) ? { exists: true, value: value.refs ?? [value.ref] } : undefined;

export const occasionPassages = (value: DocumentData | null | undefined): FieldValue | undefined => value ? passagesOf(value) : undefined;

export function withOccasionPassages(value: DocumentData, selected: FieldValue): DocumentData {
  const { ref: _ref, refs: _refs, ...rest } = value;
  const single = shaped('ref', selected), chain = shaped('refs', selected);
  return { ...rest, ...(single.exists && { ref: single.value as Json }), ...(chain.exists && { refs: chain.value as Json }) };
}

export function occasionPassagesChange(changes: readonly FieldChange[]): FieldChange | undefined {
  const changed = changes.filter(({ path }) => path.length === 1 && shapes.some(shape => shape === path[0]));
  const side = (name: 'before' | 'after') => passagesOf(changed.reduce<DocumentData>((value, change) =>
    change[name].exists ? { ...value, [change.path[0]]: change[name].value as Json } : value, {}));
  const before = side('before'), after = side('after');
  return before && after ? { path: [OCCASION_PASSAGES.field], before, after } : undefined;
}

export function replaceOccasionPassages(changes: readonly FieldChange[], before: FieldValue, after: FieldValue): FieldChange[] {
  return [...changes.filter(({ path }) => !shapes.some(shape => shape === path[0])), ...shapes.flatMap(shape => {
    const change = { path: [shape], before: shaped(shape, before), after: shaped(shape, after) };
    return change.before.exists || change.after.exists ? [change] : [];
  })];
}

/** The person compares the stored fields, so the one list is told again in its two shapes. */
export function occasionPassagesComparison(conflict: ConflictDetail): ConflictDetail[] {
  if (!equalValues(conflict.path, [OCCASION_PASSAGES.field])) return [conflict];
  return shapes.flatMap(shape => {
    const [base, mine, theirs] = [conflict.base, conflict.mine, conflict.theirs].map(side => shaped(shape, side));
    return equalValues(mine, theirs) ? [] : [{ ...conflict, path: [shape], base, mine, theirs }];
  });
}

/** A later own edit of the passages waits behind this Save: the server orders them, the device does not ask. */
export const isOccasionPassagesConflict = ({ path }: ConflictDetail) => path.length === 1 && shapes.some(shape => shape === path[0]);
