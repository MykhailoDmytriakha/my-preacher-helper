import { isBibleId, type BibleId } from '@/utils/bibles';

import type { ScriptureRefShape } from '@/utils/scriptureReference';

/** A place as the pastor wrote it: in the Bible he wrote it in, chapter required. */
export type OwnPlaceRef = ScriptureRefShape & { bible: BibleId; chapter: number };

const isOwnPlaceRef = (value: unknown): value is OwnPlaceRef => {
  const ref = value as Partial<OwnPlaceRef> | null;
  return Boolean(ref) && isBibleId(ref?.bible) && typeof ref?.book === 'string' && Number.isInteger(ref?.chapter);
};

/** A chain reads from `refs`, including old copies that also kept `ref`. Otherwise read the single passage. */
export function occasionPlacePassages(value: { ref?: unknown; refs?: unknown }): OwnPlaceRef[] | null {
  if (Array.isArray(value.refs) && value.refs.length > 1 && value.refs.every(isOwnPlaceRef)) return value.refs;
  return isOwnPlaceRef(value.ref) ? [value.ref] : null;
}
