import type { SessionCheckpoint } from './session';
import type { EngineMetadata, ResourceSnapshot } from './types';

/** The server has not answered the creation: there is no saved copy, only the queue. */
export const beforeCreation = ({ value, metadata }: ResourceSnapshot): boolean => value === null && metadata === null;

/** The document a queued creation will make: the identity of that creation, its first version and what it saves. */
export const createdDocument = ({ resource }: ResourceSnapshot, creationId: string, value: ResourceSnapshot['value']): ResourceSnapshot =>
  ({ resource, value, metadata: { protocol: 1, generation: creationId, revision: 1, deleted: false } });

/** The document an edit is made on: the confirmed one or, before the server answers, the one the queued creation will make. */
export function editedDocument({ confirmed, pending }: Pick<SessionCheckpoint, 'confirmed' | 'pending'>): ResourceSnapshot {
  if (!beforeCreation(confirmed)) return confirmed;
  const [creation] = Object.entries(pending).sort(([, first], [, second]) => first.generation - second.generation);
  return creation ? createdDocument(confirmed, creation[0], creation[1].value) : confirmed;
}

/** The document on the screen right after a Save: a form's own copy lacks the words of the page that still waited. */
export const shownAfter = ({ value, screen }: SessionCheckpoint['pending'][string]): ResourceSnapshot['value'] => screen ?? value;

/** The words the next edit starts from while nothing is saved yet: those of the latest queued Save. */
export const latestQueued = ({ pending }: Pick<SessionCheckpoint, 'pending'>): SessionCheckpoint['pending'][string] | undefined =>
  Object.values(pending).reduce<SessionCheckpoint['pending'][string] | undefined>((latest, item) => !latest || item.generation >= latest.generation ? item : latest, undefined);

/** A screen stamps its edits with this version and need not know whether the document has reached the server yet. */
export const editedVersion = (checkpoint: Pick<SessionCheckpoint, 'confirmed' | 'pending'>): EngineMetadata | null => editedDocument(checkpoint).metadata;
