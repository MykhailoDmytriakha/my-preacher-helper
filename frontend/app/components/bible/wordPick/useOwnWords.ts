'use client';

import { useMemo } from 'react';

import { isLiveCollectionDocument, useDataCollection, useDocumentActions } from '@/data-engine/react.client';
import { useAuth } from '@/providers/AuthProvider';
import { isBibleId, type BibleId } from '@/utils/bibles';
import { newClientId } from '@/utils/clientId';
import { awaitWriteOperation } from '@/utils/recoverableWrite';

/** A close word the person wrote himself, beside `term` of `verse`. `id` — its document. */
export type OwnWord = { id: string; bible: BibleId; verse: string; term: string; word: string };

const isName = (value: unknown): value is string => typeof value === 'string' && value.length > 0;

function ownWordOf(id: string, value: Record<string, unknown> | null): OwnWord | null {
  const { bible, verse, term, word } = value ?? {};
  return isBibleId(bible) && isName(verse) && isName(term) && isName(word) ? { id, bible, verse, term, word } : null;
}

/**
 * A PERSON'S OWN CLOSE WORDS (the owner, 2026-12-20: «я бы хотел сам иметь возможность добавлять слова»). What a word is near to is
 * said by a model in the map everyone shares (`senseStore.client.ts`); the last word is the person's. His words lie apart from the
 * map — his alone, one document a word, made and removed, never edited — and meet it only in the list: whatever the model is asked
 * again, nothing of his is written over.
 *
 * Through the data engine like every user collection: kept on the device first, delivered when the network allows, the same on
 * every device.
 */
export function useOwnWords(active: boolean) {
  const uid = useAuth().user?.uid ?? null;
  const collection = useDataCollection(uid && active ? 'bibleOwnWords' : null);
  const actions = useDocumentActions();
  // A write the server refused stays with the engine as a recovery record; it is no word of the list.
  const words = useMemo(() => (collection.state?.documents ?? []).filter(isLiveCollectionDocument).filter((row) => !row.needsAttention)
    .map((row) => ({ id: row.resource.id, value: row.value as Record<string, unknown> | null }))
    // In the order he wrote them.
    .sort((a, b) => String(a.value?.createdAt).localeCompare(String(b.value?.createdAt)))
    .flatMap(({ id, value }) => ownWordOf(id, value) ?? []), [collection.state?.documents]);

  return {
    words,
    canAdd: Boolean(uid),
    add: async ({ bible, verse, term, word }: Omit<OwnWord, 'id'>): Promise<void> => {
      if (!uid) throw new Error('Nobody is signed in to keep the word for');
      const now = new Date().toISOString();
      await awaitWriteOperation(actions.create({ collection: 'bibleOwnWords', id: newClientId() }, { userId: uid, bible, verse, term, word, createdAt: now, updatedAt: now }), () => undefined);
    },
    /** The word goes with every document that holds it: added on two devices before either saw the other, it is there twice. */
    remove: async (same: readonly OwnWord[]): Promise<void> => {
      await Promise.all(same.map(({ id }) => awaitWriteOperation(actions.remove({ collection: 'bibleOwnWords', id }), () => undefined)));
    },
  };
}
