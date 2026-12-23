import { isOrdinaryStudyNote } from '@/utils/studyNoteType';

import { copyCheckpoint, keepSaved, sameRecoveryCopy } from './checkpointCopy';
import { DataSession, type SessionCheckpoint } from './session';
import { submittedWorkBasis, submittedWorkCheckpoint } from './submittedWork';

import type { CommitRequest } from './commits';
import type { DocumentData, ResourceRef } from './types';

/** List rows use the same acceptance rules as the editor, including fields merged on another device. */
export function collectionDraft(owner: string, resource: ResourceRef, requests: readonly CommitRequest[]): SessionCheckpoint | null {
  const opening = submittedWorkCheckpoint(owner, resource, requests);
  if (!opening) return null;
  const byId = new Map(requests.map(request => [request.id, request]));
  return project(opening, Object.keys(opening.pending).map(id => byId.get(id)!));
}

function project(opening: Readonly<SessionCheckpoint>, ordered: readonly CommitRequest[], start = 0): SessionCheckpoint {
  const session = DataSession.restore(opening);
  for (let i = start; i < ordered.length; i++) session.applyCommit(ordered[i]);
  return session.checkpoint();
}

interface NoteReplay {
  owner: string;
  requests: readonly CommitRequest[];
  ordered: readonly CommitRequest[];
  opening: Readonly<SessionCheckpoint>;
  accepted: DataSession;
  count: number;
  visible: SessionCheckpoint;
}

// Retiring a journal entry changes the request revision after its answer
// reached the list. Any other difference still requires a fresh projection.
function finalizedSameReply(previous: CommitRequest, current: CommitRequest): boolean {
  return previous.state === 'acknowledged' && current.revision === previous.revision + 1
    && previous.unfinalized.length > 0 && current.unfinalized.length === 0
    && sameRecoveryCopy({ ...previous, revision: current.revision, unfinalized: current.unfinalized }, current);
}

// On a single predecessor chain the opening of each Save comes from that Save
// alone. A changed receipt, different order or changed opening requires a fresh replay.
function canContinue(previous: NoteReplay, opening: SessionCheckpoint, ordered: readonly CommitRequest[]): boolean {
  if (previous.ordered.length !== ordered.length
    || !sameRecoveryCopy(previous.opening.confirmed, opening.confirmed)
    || !sameRecoveryCopy(previous.opening.draft, opening.draft)) return false;
  return ordered.every((request, i) => {
    const prior = previous.ordered[i];
    if (prior === request) return true;
    if (i < previous.count) return finalizedSameReply(prior, request);
    return request.id === prior.id
      && sameRecoveryCopy(previous.opening.pending[prior.id], opening.pending[request.id]);
  });
}

/** At most one long note per engine. The engine replaces a request object on each
 * new revision. Feed snapshots and attention indicators are always read afresh. */
export class StudyNoteListReplay {
  private previous?: NoteReplay;
  private bodies = new WeakMap<CommitRequest, DocumentData>();

  clear(): void {
    this.previous = undefined;
    this.bodies = new WeakMap();
  }

  /** Release the long draft even if nobody is watching the list at delivery time. */
  finished(id: string): void {
    if (this.previous?.ordered.at(-1)?.id === id) this.previous = undefined;
  }

  // Appending a Save changes the draft and the chain. Reuse only the words of an
  // unchanged request object. A revision from another tab can have the same id.
  private keepBodies(basis: SessionCheckpoint, ordered: readonly CommitRequest[]): void {
    for (const request of ordered) {
      const entry = basis.pending[request.id];
      if (!entry.value) continue;
      const body = this.bodies.get(request);
      if (body) entry.value = body;
      else {
        entry.value = keepSaved(entry.value);
        this.bodies.set(request, entry.value);
      }
    }
  }

  read(owner: string, resource: ResourceRef, requests: readonly CommitRequest[]): SessionCheckpoint | null {
    const previous = this.previous;
    this.previous = undefined;
    const simple = requests.length >= 2 && !requests.some(row => row.madeAfter || row.continues || row.atomic
      || !row.value || !['acknowledged', 'queued', 'prepared'].includes(row.state));
    if (simple && previous?.owner === owner && requests.length === previous.requests.length
      && requests.every((row, index) => row === previous.requests[index])) {
      this.previous = previous;
      return copyCheckpoint(previous.visible);
    }

    const basis = submittedWorkBasis(owner, resource, requests);
    if (!basis) return null;
    const byId = new Map(requests.map(request => [request.id, request]));
    const ordered = Object.keys(basis.pending).map(id => byId.get(id)!);
    const firstWaiting = ordered.findIndex(row => row.state !== 'acknowledged');
    const contiguous = simple && firstWaiting >= 0 && !ordered.slice(firstWaiting).some(row => row.state === 'acknowledged');
    const prior = contiguous && previous?.owner === owner && canContinue(previous, basis, ordered) ? previous : undefined;
    if (!prior) this.keepBodies(basis, ordered);
    if (!contiguous) return project(basis, ordered);
    const opening = prior?.opening ?? copyCheckpoint(basis);
    const accepted = prior?.accepted ?? DataSession.restore(opening);
    for (let i = prior?.count ?? 0; i < firstWaiting; i++) accepted.applyCommit(ordered[i]);

    // For existing notes, waiting edits are already represented by the last
    // draft and the ordered pending IDs. The list reads field actions from the
    // requests themselves. Only a receipt can change the displayed document.
    const current = accepted.checkpoint();
    const visible = isOrdinaryStudyNote(current.confirmed.value) && ordered.every(row =>
      isOrdinaryStudyNote(row.baseline.value) && isOrdinaryStudyNote(row.value))
      ? current : project(current, ordered, firstWaiting);
    this.previous = { owner, requests, ordered, opening, accepted, count: firstWaiting, visible };
    return copyCheckpoint(visible);
  }
}
