import { fieldLabel } from '@/utils/storedFieldLabel';

import type { StoredManualScope } from '@/data-engine/manualScopes.client';
import type { TFunction } from 'i18next';

// The manual store already limits the list to one owner's resource, slot and selection.
// A recovery origin proves which exact version was opened. Matching words never do.
function sameHeading(a: StoredManualScope, b: StoredManualScope) {
  return a.scopeId !== b.scopeId && a.owner === b.owner && a.slot === b.slot &&
    a.record.resource.collection === b.record.resource.collection && a.record.resource.id === b.record.resource.id &&
    a.record.baseline.metadata?.generation === b.record.baseline.metadata?.generation;
}

export function headingDraftLabels(copies: readonly StoredManualScope[], t: TFunction) {
  const byId = new Map(copies.map(copy => [copy.scopeId, copy]));
  const originals = new Set<string>(), continuations = new Set<string>();
  for (const copy of copies) {
    for (const origin of copy.record.recoveryOrigins ?? []) {
      const source = byId.get(origin.id);
      if (!source?.recoveryVersion || source.recoveryVersion !== origin.version || !sameHeading(source, copy)) continue;
      originals.add(source.scopeId);
      continuations.add(copy.scopeId);
    }
  }
  // Distinguish the choices only. Each keeps its own preview and engine-backed Open and Delete.
  const labels = new Map<string, { title: string; discardHint: string }>();
  function name(ids: string[], description: string) {
    ids.forEach((id, index) => {
      const copy = byId.get(id)!;
      const number = ids.length > 1 ? ' ' + (index + 1) : '';
      labels.set(id, { title: fieldLabel(t, copy.slot) + ' · ' + description + number,
        discardHint: t('dataSync.deleteOnlySelectedCopy') });
    });
  }
  name([...originals].filter(id => !continuations.has(id)), t('dataSync.originalDraft'));
  name([...continuations], t('dataSync.startedRecovery'));
  return labels;
}
