import { mergeGroupFlowRebase } from './groupStepPlacement';
import { chooseLocalPlacement } from './localPlacementChoice';
import { mergeDocumentFields, mergeFields } from './protocol';

import type { DocumentData, ResourceSnapshot } from './types';

/** What one Save changed, over another copy of the document. Where both changed a field, the Save wins. */
export function replaySavedChoiceDelta(resource: ResourceSnapshot['resource'], base: DocumentData | null,
  value: DocumentData | null, target: DocumentData | null, explicit?: ReadonlySet<string>): DocumentData | null {
  const merged = resource.collection === 'groups' ? mergeGroupFlowRebase(base, value, target) : mergeDocumentFields(base, value, target);
  return chooseLocalPlacement(resource.collection, base, value, target,
    merged.value.exists ? merged.value.value as DocumentData : null, mergeFields, explicit);
}
