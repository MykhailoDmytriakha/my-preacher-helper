import type { SessionCheckpoint } from './session';

/**
 * A field comparison shows the current draft, even when an earlier Save got the answer. Only extend a single
 * Save to successive edits here. A borrowed form, another editor's text or tied generations need the document
 * review. The controller still verifies the actual chain before either choice can retire it.
 */
export function hasOwnWaitingSaves({ pending, draft, editGeneration }: SessionCheckpoint): boolean {
  const saves = Object.values(pending);
  if (saves.length <= 1) return saves.length === 1;
  return Boolean(draft) && new Set(saves.map(save => save.generation)).size === saves.length
    && saves.every(save => save.value && !save.borrowedManualScope && !save.borrowedRowText && save.generation <= editGeneration);
}
