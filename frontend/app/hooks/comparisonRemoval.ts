import { serializeContent } from '@/utils/contentFingerprint';
import { clearDraftIfMatches, clearDraftStorageRefusal, draftKey, readDraft, readDraftsStrict, saveDraft } from '@/utils/durableDraft';

import type { ComparisonCopy } from '@/data-engine/react.client';

// Local copies can still be read when the browser has refused their removal. The existing
// retirement slot uses arrays of keys for immutable native rows. A local address may be reused,
// so this receipt must match the words and the original envelope. Never change the source.
type Receipt = { resolved: unknown; envelope?: unknown };
const page = new Map<string, Receipt>();
const receiptKey = (owner: string, aggregate: string, copy: ComparisonCopy<unknown>) =>
  draftKey(owner, copy.documentId, 'comparison-retirement:' + aggregate, 'reserve:' + copy.key);

export function removalBlocked(owner: string, aggregate: string, copy: ComparisonCopy<unknown>): boolean {
  const key = receiptKey(owner, aggregate, copy);
  const matches = (proof?: Receipt) => proof && serializeContent(proof.resolved) === serializeContent(copy.value)
    && (proof.envelope === undefined || serializeContent(proof.envelope) === serializeContent(metadata(copy)));
  // If writing was refused too, the open page can still prevent a replay.
  return Boolean(matches(page.get(key)) || matches(readDraft<Receipt>(key)?.value));
}

function metadata(copy: ComparisonCopy<unknown>) {
  const draft = readDraft(copy.key);
  return draft && { savedAt: draft.savedAt, editedAt: draft.editedAt, captureToken: draft.captureToken };
}

export function checkRemovals(owner: string, aggregate: string, retired: readonly ComparisonCopy<unknown>[],
  remaining: readonly ComparisonCopy<unknown>[]) {
  const readable = readDraftsStrict(retired.map(copy => copy.key)) !== null;
  for (const copy of retired) {
    const key = receiptKey(owner, aggregate, copy);
    const stored = readDraft<Receipt>(key)?.value;
    const same = (value: unknown) => serializeContent(value) === serializeContent(copy.value);
    if (!readable || remaining.some(item => item.key === copy.key && same(item.value))) {
      const proof = { resolved: copy.value, ...(readable && { envelope: metadata(copy) }) };
      page.set(key, proof);
      if (readable && serializeContent(stored) !== serializeContent(proof) && !saveDraft(key, proof)) clearDraftStorageRefusal(key, proof);
    } else {
      // A newer answer may have reused this address. When it too has left, the old receipt is obsolete.
      const vacant = !remaining.some(item => item.key === copy.key) && readDraftsStrict([copy.key])?.size === 0;
      if (vacant || same(page.get(key)?.resolved)) page.delete(key);
      if (stored && (vacant || same(stored.resolved))) clearDraftIfMatches(key, stored);
    }
  }
}
