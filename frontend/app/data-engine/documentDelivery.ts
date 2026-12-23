import { cancellationScope, canCancelSavedIntent } from './atomicCommits';
import { shownDeliveryState } from './unanswered';

import type { CommitRequest } from './commits';
import type { JournalEntry, ResourceRef } from './types';

export function journalNeedsRecovery(entry: JournalEntry): boolean {
  return ['unknown', 'blocked', 'conflict', 'refused'].includes(shownDeliveryState(entry));
}

/** Only an explicitly prepared, solely held command has the older direct-command ownership. */
export function isDirectLegacyDocumentIntent(pendingIds: readonly string[], preparedOperationId: string | undefined): boolean {
  return pendingIds.length === 1 && pendingIds[0] === preparedOperationId;
}

/** A field choice must satisfy the same complete-scope proof as the deciding queue. */
export function canReplaceDocumentIntent(owner: string, editorId: string, pendingIds: readonly string[],
  requests: readonly CommitRequest[], journal: readonly JournalEntry[]): boolean {
  if (!pendingIds.length) return false;
  const owned = requests.filter(request => request.owner === owner);
  const known = new Set(owned.map(request => request.id));
  if (pendingIds.some(id => !known.has(id))) return false;
  // Incomplete atomic ownership cannot prove that a document may decide the whole action.
  let scope: CommitRequest[];
  try { scope = cancellationScope(owned, editorId, pendingIds); } catch { return false; }
  return !scope.some(request => request.atomic) && canCancelSavedIntent(scope, journal.filter(entry => entry.command.owner === owner));
}

/** A whole action owns its result, while an intact pending action has no decision to make yet. */
export function wholeActionDelivery(owner: string, editorId: string, pendingIds: readonly string[],
  requests: readonly CommitRequest[], journal: readonly JournalEntry[]): 'none' | 'queued' | 'resolution-required' {
  const owned = requests.filter(request => request.owner === owner);
  let scope: CommitRequest[];
  try { scope = cancellationScope(owned, editorId, pendingIds); }
  catch { return 'resolution-required'; }
  if (!scope.some(request => request.atomic)) return 'none';
  if (scope.some(request => request.result || (request.state !== 'queued' && request.state !== 'prepared'))) return 'resolution-required';
  const operations = new Set(scope.flatMap(request => [request.command?.operationId, request.atomic?.id]));
  return journal.some(entry => entry.command.owner === owner && operations.has(entry.command.operationId)
    && journalNeedsRecovery(entry)) ? 'resolution-required' : 'queued';
}

export type DocumentAnswer = 'conflict' | 'refused';

/** A request may be answered even when its last relation command was acknowledged. */
export function savedDocumentAnswer(owner: string, resource: ResourceRef, pendingIds: readonly string[],
  requests: readonly CommitRequest[], journal: readonly JournalEntry[]): DocumentAnswer | null {
  const sameResource = (candidate: ResourceRef) => candidate.collection === resource.collection && candidate.id === resource.id;
  const waiting = new Set(pendingIds);
  let conflict = false;
  for (const request of requests) {
    if (!waiting.size) break;
    // The first owned request rules out a legacy answer even if it belongs to a different document.
    if (request.owner !== owner || !waiting.delete(request.id)) continue;
    if (!sameResource(request.baseline.resource)) continue;
    if (request.state === 'refused') return 'refused';
    conflict ||= request.state === 'conflict';
  }
  for (const entry of journal) {
    if (!waiting.size) break;
    const { command } = entry;
    // For direct commands only the first receipt for this document owns the answer.
    if (command.owner !== owner || !sameResource(command.resource) || !waiting.delete(command.operationId)) continue;
    if (entry.state === 'refused') return 'refused';
    conflict ||= entry.state === 'conflict';
  }
  return conflict ? 'conflict' : null;
}
