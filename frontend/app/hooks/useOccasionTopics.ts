'use client';

import { useMemo } from 'react';

import { isLiveCollectionDocument, useDataCollection, useDocumentActions, useOccasionTopicDeletion } from '@/data-engine/react.client';
import { useAuth } from '@/providers/AuthProvider';
import { newClientId } from '@/utils/clientId';
import { awaitWriteOperation } from '@/utils/recoverableWrite';

import type { OccasionTopicDeletionState } from '@/data-engine/occasionTopicDeletion';

export type OwnTopic = { id: string; name: string; createdAt: string; deletion?: OccasionTopicDeletionState };

/** The longest name a topic keeps (`resourceSchemas.ts`). */
export const OWN_TOPIC_NAME_LIMIT = 120;

/**
 * A topic's name as kept: no spaces at the ends or doubled, a capital first letter — unless the capital is not one
 * letter («ß» → «SS»). Never cut: a name over the limit is refused with the words kept (`OwnTopicNameTooLong`).
 */
export const ownTopicName = (typed: string): string => {
  const name = typed.trim().replace(/\s+/g, ' ');
  if (!name) return '';
  const first = name.charAt(0).toLocaleUpperCase();
  return (first.length === 1 ? first : name.charAt(0)) + name.slice(1);
};

export class OwnTopicNameTooLong extends Error {
  constructor() { super(`A topic's name keeps at most ${OWN_TOPIC_NAME_LIMIT} characters`); }
}

/**
 * THE PASTOR'S OWN TOPICS in the word for the occasion, beside the Gideons' 231. Rare by design (his
 * words, 2026-11-28: a missing topic is unlikely, a weak search certain): the search offers to make one
 * only after "find by meaning" has answered, so a heading of his does not grow beside the same heading
 * of theirs. A topic of his is only a name; its places are his places (`occasionPlaces`) under its id,
 * and the search finds it by its name and by the references that point to it.
 *
 * Through the data engine: on the device first, the same on every device. Made, renamed, removed —
 * removing it removes its places with it (the topic page says how many).
 */
export function useOccasionTopics() {
  const { user } = useAuth();
  const uid = user?.uid ?? null;
  const collection = useDataCollection(uid ? 'occasionTopics' : null);
  const actions = useDocumentActions();
  const remove = useOccasionTopicDeletion();

  const topics = useMemo<OwnTopic[]>(() => (collection.state?.documents ?? [])
    .filter(isLiveCollectionDocument)
    .flatMap((row) => {
      const value = row.value as { name?: unknown; createdAt?: unknown } | null;
      const name = typeof value?.name === 'string' ? value.name : '';
      return name ? [{ id: row.resource.id, name, createdAt: typeof value?.createdAt === 'string' ? value.createdAt : '',
        ...(row.occasionTopicDeletion && { deletion: row.occasionTopicDeletion }) }] : [];
    }), [collection.state?.documents]);

  return {
    topics,
    state: collection.state,
    complete: Boolean(collection.state?.complete),
    loading: Boolean(uid) && collection.loading,
    canCreate: Boolean(uid),
    byId: (id: string): OwnTopic | undefined => topics.find((topic) => topic.id === id),
    /** Makes a topic and gives its id at once — the page opens on it before delivery. */
    create: async (typed: string): Promise<string> => {
      const name = ownTopicName(typed);
      if (!uid || !name) throw new Error('No signed-in person or no name for this topic');
      if (name.length > OWN_TOPIC_NAME_LIMIT) throw new OwnTopicNameTooLong();
      const id = newClientId();
      const now = new Date().toISOString();
      await awaitWriteOperation(actions.create({ collection: 'occasionTopics', id }, { userId: uid, name, createdAt: now, updatedAt: now }), () => undefined);
      return id;
    },
    rename: (id: string, typed: string): Promise<void> => {
      const name = ownTopicName(typed);
      if (!name) return Promise.reject(new Error('A topic keeps a name'));
      if (name.length > OWN_TOPIC_NAME_LIMIT) return Promise.reject(new OwnTopicNameTooLong());
      return awaitWriteOperation(actions.commit({ collection: 'occasionTopics', id },
        (current) => (current ? { ...current, name, updatedAt: new Date().toISOString() } : current),
        { kind: 'document-metadata', time: actions.captureActionTime() ?? null }), () => undefined).then(() => undefined);
    },
    remove,
    removedOnServer: (id: string): boolean => Boolean(collection.state?.snapshots.some(row => row.resource.id === id && row.metadata?.deleted)
      || collection.state?.documents?.some(row => row.resource.id === id && row.acknowledged?.metadata?.deleted)),
  };
}
