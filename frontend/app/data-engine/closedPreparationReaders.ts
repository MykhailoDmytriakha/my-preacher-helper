import { closedManualSave } from './closedManualSave';
import { equalValues } from './fieldValues';

import type { CommitRequest } from './commits';
import type { StoredManualScope } from './manualScopes.client';

/** Revisiting a preparation step mounts each input. An untouched reader of a listed Save
 * has no separate words or decision. Do not hide an edit, a borrowed copy, or an orphan. */
export function distinctPreparationChoices(choices: StoredManualScope[], requests: ReadonlyMap<string, CommitRequest>) {
  if (choices.length < 2) return choices;
  const visible = new Map(choices.map(source => [source.scopeId, source]));
  return choices.filter(({ record, commitReferences }) => {
    if (record.active || record.savedGeneration !== null || record.openingGeneration !== record.generation
      || record.recoverySources?.length || !record.predecessor || !equalValues(commitReferences, [record.predecessor.id])
      || !equalValues(record.stage, record.openingSelection) || !equalValues(record.stage, record.savedSelection)) return true;
    const request = requests.get(record.predecessor.id);
    const original = request && visible.get(request.editorId);
    return !original || !equalValues(record.stage, original.record.stage) || !closedManualSave(original, request);
  });
}
