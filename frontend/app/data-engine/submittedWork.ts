import { readLine, type LineStep } from './ownSaveLine';
import { equalValues } from './protocol';

import type { CommitRequest } from './commits';
import type { SessionCheckpoint } from './session';
import type { ResourceRef } from './types';

/** Saves that follow one another by their predecessors. Competing branches are nobody's guess. */
function readChain(related: readonly CommitRequest[], unfinished: readonly CommitRequest[]): LineStep[] | undefined {
  const predecessors = new Set(unfinished.map(request => request.predecessor));
  const tips = unfinished.filter(request => !predecessors.has(request.id));
  if (tips.length !== 1) return undefined;
  const byId = new Map(related.map(request => [request.id, request]));
  const chain: CommitRequest[] = [];
  const visited = new Set<string>();
  let current: CommitRequest | undefined = tips[0];
  while (current) {
    if (visited.has(current.id)) throw new Error('Invalid submitted-work dependency cycle');
    visited.add(current.id);
    if (current.state === 'cancelled') return undefined;
    chain.push(current);
    const predecessor: CommitRequest | undefined = current.predecessor && !current.settledHardQuestionRankPredecessor
      ? byId.get(current.predecessor) : undefined;
    if (current.predecessor && !predecessor && !current.initialized) return undefined;
    current = predecessor;
  }
  if (unfinished.some(request => !visited.has(request.id))) return undefined;
  return chain.reverse().map(request => ({ request, screen: chain.length === 1 && request.initialized ? request.intended : request.value }));
}

/**
 * A new editor may continue one unambiguous submitted chain, or the line of Saves one screen has shown (`ownSaveLine.ts`).
 * This is local intent, never a confirmed cache entry. Unsubmitted source checkpoints are not consulted.
 * Competing branches remain separate recovery choices instead of a guessed winner.
 */
export function submittedWorkCheckpoint(owner: string, resource: ResourceRef, requests: readonly CommitRequest[]): SessionCheckpoint | null {
  return submittedWorkBasis(owner, resource, requests)?.checkpoint() ?? null;
}

/** Inspect the chain before copying all of its document bodies. The basis borrows
 * the request values for this read only. Editors always receive an owned copy. */
export function submittedWorkBasis(owner: string, resource: ResourceRef, requests: readonly CommitRequest[]) {
  const related = requests.filter(request => request.owner === owner && equalValues(request.baseline.resource, resource));
  const unfinished = related.filter(request => !['acknowledged', 'cancelled'].includes(request.state));
  if (!unfinished.length) return null;
  const ownLine = related.some(request => request.madeAfter || request.continues);
  const chain = ownLine ? readLine(related, unfinished) : readChain(related, unfinished);
  if (!chain) return null;
  const first = chain[0].request, draft = chain[chain.length - 1].screen;
  // A compacted ancestor is already represented by the initialized working copy.
  const confirmed = first.initialized ? first.working : first.baseline;
  const pending = Object.fromEntries(chain.map(({ request, screen }, index) => {
    const operationId = request.atomic?.id ?? request.command?.operationId;
    return [request.id, { generation: index + 1, value: request.value,
      ...(ownLine && !equalValues(screen, request.value) && { screen }),
      ...(request.outlinePointPlacement && { outlinePointPlacement: request.outlinePointPlacement }),
      ...(request.groupFlowStepPlacement && { groupFlowStepPlacement: request.groupFlowStepPlacement }),
      ...(request.councilTopicPlacement && { councilTopicPlacement: request.councilTopicPlacement }),
      ...(request.commentPlaceAction && { commentPlaceAction: request.commentPlaceAction }),
      ...(operationId && operationId !== request.id ? { operations: [operationId] } : {}),
    }];
  }));
  const checkpoint = (): SessionCheckpoint => JSON.parse(JSON.stringify({
    confirmed, draft, dirty: !equalValues(confirmed.value, draft),
    editGeneration: chain.length, remoteCandidate: null, conflicts: [], pending,
  }));
  return { confirmed, draft, pending, checkpoint };
}
