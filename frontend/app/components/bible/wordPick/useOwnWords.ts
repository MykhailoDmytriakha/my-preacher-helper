'use client';

import { useMemo } from 'react';

import { ownWordsOnDevice, useDataCollection, useDocumentActions, type OwnWord } from '@/data-engine/react.client';
import { useAuth } from '@/providers/AuthProvider';
import { newClientId } from '@/utils/clientId';
import { awaitWriteOperation } from '@/utils/recoverableWrite';

export type { OwnWord } from '@/data-engine/react.client';

/**
 * A PERSON'S OWN CLOSE WORDS (the owner, 2026-12-20: «я бы хотел сам иметь возможность добавлять слова»). What a word is near to is
 * said by a model in the map everyone shares (`senseStore.client.ts`); the last word is the person's. His words lie apart from the
 * map — his alone, one document per action — and meet it only in the list: whatever the model is asked
 * again, nothing of his is written over.
 *
 * Through the data engine like every user collection: kept on the device first, delivered when the network allows, the same on
 * every device.
 */
export function useOwnWords(active: boolean) {
  const uid = useAuth().user?.uid ?? null;
  const collection = useDataCollection(uid && active ? 'bibleOwnWords' : null);
  const actions = useDocumentActions();
  const history = useMemo(() => ownWordsOnDevice(uid ?? '', collection.state?.documents), [uid, collection.state?.documents]);

  const stamp = () => {
    const now = new Date().toISOString();
    const time = actions.captureActionTime();
    // A provisional clock still needs a delivery witness. Never order two devices by their wall clocks.
    return { createdAt: now, updatedAt: now, ...(time && !('provisionalOffsetMs' in time) ? { actedAt: time } : {}) };
  };

  return {
    words: history.words,
    canAdd: Boolean(uid),
    add: async (choice: Omit<OwnWord, 'id'>): Promise<void> => {
      if (!uid) throw new Error('Nobody is signed in to keep the word for');
      const afterRemovals = history.removals.get(history.keyFor(choice))?.map(row => row.id);
      await awaitWriteOperation(actions.create({ collection: 'bibleOwnWords', id: newClientId() },
        { userId: uid, ...choice, ...stamp(), ...(afterRemovals && { afterRemovals }) }), () => undefined);
    },
    remove: async (same: readonly OwnWord[]): Promise<void> => {
      if (!uid) throw new Error('Nobody is signed in to remove the word for');
      // A chip can represent several verses as well as several copies from one verse.
      const choices = new Map(same.map(choice => [history.keyFor(choice), choice]));
      await Promise.all([...choices].map(async ([removedKey, { bible, verse, term }]) => {
        // Capture removal before discarding known copies, including superseded removal records.
        await awaitWriteOperation(actions.create({ collection: 'bibleOwnWords', id: newClientId() },
          { userId: uid, bible, verse, term, removedKey, ...stamp() }), () => undefined);
        const ids = new Set(history.ids.get(removedKey));
        for (const choice of same) if (history.keyFor(choice) === removedKey) ids.add(choice.id);
        await Promise.all([...ids].map(id => awaitWriteOperation(actions.remove({ collection: 'bibleOwnWords', id }), () => undefined)));
      }));
    },
  };
}
