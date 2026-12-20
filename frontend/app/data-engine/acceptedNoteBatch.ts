import { canReplaceSnapshot } from './snapshotFreshness';
import { snapshotBelongsToOwner } from './snapshotIdentity';

import type { CommitRequest } from './commits';
import type { ResourceSnapshot } from './types';

/** One editor's ordinary replies may share the newest durable copy. Never combine
 * distinct document generations, deletions or actions with other participants. */
export function acceptedNoteBatch(owner: string, requests: readonly CommitRequest[]) {
  if (requests.length < 2) return null;
  const { editorId } = requests[0];
  let latest: ResourceSnapshot | undefined;
  for (const request of requests) {
    if (request.owner !== owner || request.editorId !== editorId || request.state !== 'acknowledged'
      || request.result?.kind !== 'acknowledged' || request.unfinalized.length || request.atomic || request.seriesMembership
      || request.transferredFrom || request.transferredTo || request.closedTagColorChoice || request.closedPlanTemplateNameChoice) return null;
    const { snapshot } = request.result;
    const { resource } = request.baseline;
    if (resource.collection !== 'studyNotes' || snapshot.resource.collection !== resource.collection || snapshot.resource.id !== resource.id
      || !snapshot.metadata || snapshot.metadata.deleted || !snapshot.value || !snapshotBelongsToOwner(owner, snapshot)) return null;
    if (!latest || canReplaceSnapshot(latest, snapshot)) latest = snapshot;
    else if (!canReplaceSnapshot(snapshot, latest)) return null;
  }
  return latest ? { editorId, latest } : null;
}
