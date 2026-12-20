import { isOrdinaryStudyNote } from '@/utils/studyNoteType';

import { copyCheckpoint } from './checkpointCopy';
import { DataSession, type SessionCheckpoint } from './session';
import { submittedWorkBasis, submittedWorkCheckpoint } from './submittedWork';

import type { CommitRequest } from './commits';
import type { ResourceRef } from './types';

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

// On a single predecessor chain the opening of each Save comes from that Save
// alone. A changed receipt, different order or changed opening requires a fresh replay.
function canContinue(previous: NoteReplay, opening: NonNullable<ReturnType<typeof submittedWorkBasis>>, ordered: readonly CommitRequest[]): boolean {
  if (previous.ordered.length !== ordered.length
    || JSON.stringify(previous.opening.confirmed) !== JSON.stringify(opening.confirmed)
    || JSON.stringify(previous.opening.draft) !== JSON.stringify(opening.draft)) return false;
  return ordered.every((request, i) => {
    const prior = previous.ordered[i];
    if (prior === request) return true;
    return i >= previous.count && request.id === prior.id
      && JSON.stringify(previous.opening.pending[prior.id]) === JSON.stringify(opening.pending[request.id]);
  });
}

/** At most one long note per engine. The engine replaces a request object on each
 * new revision. Feed snapshots and attention indicators are always read afresh. */
export class StudyNoteListReplay {
  private previous?: NoteReplay;

  clear(): void { this.previous = undefined; }

  /** Release the long draft even if nobody is watching the list at delivery time. */
  finished(id: string): void {
    if (this.previous?.ordered.at(-1)?.id === id) this.clear();
  }

  read(owner: string, resource: ResourceRef, requests: readonly CommitRequest[]): SessionCheckpoint | null {
    const previous = this.previous;
    this.clear();
    if (requests.length < 2 || requests.some(row => row.madeAfter || row.continues || row.atomic
      || !row.value || !['acknowledged', 'queued', 'prepared'].includes(row.state))) {
      return collectionDraft(owner, resource, requests);
    }
    if (previous?.owner === owner && requests.length === previous.requests.length
      && requests.every((row, index) => row === previous.requests[index])) {
      this.previous = previous;
      return copyCheckpoint(previous.visible);
    }

    const basis = submittedWorkBasis(owner, resource, requests);
    if (!basis) return null;
    const byId = new Map(requests.map(request => [request.id, request]));
    const ordered = Object.keys(basis.pending).map(id => byId.get(id)!);
    const firstWaiting = ordered.findIndex(row => row.state !== 'acknowledged');
    if (firstWaiting < 0 || ordered.slice(firstWaiting).some(row => row.state === 'acknowledged')) {
      return project(basis.checkpoint(), ordered);
    }
    const prior = previous?.owner === owner && canContinue(previous, basis, ordered) ? previous : undefined;
    const opening = prior?.opening ?? basis.checkpoint();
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
