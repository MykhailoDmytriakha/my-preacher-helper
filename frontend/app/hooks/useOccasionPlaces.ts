'use client';

import { useMemo } from 'react';

import { occasionPlaceDeletionOpening } from '@/data-engine/occasionTopicDeletion';
import { isLiveCollectionDocument, useDataCollection, useDocumentActions } from '@/data-engine/react.client';
import { useAuth } from '@/providers/AuthProvider';
import { isBibleId, type BibleId } from '@/utils/bibles';
import { newClientId } from '@/utils/clientId';
import { awaitWriteOperation } from '@/utils/recoverableWrite';
import { versesHeldIn } from '@/utils/scriptureReferenceNumbering';

import type { OccasionPlaceDeletionTarget } from '@/data-engine/types';
import type { WriteOperation } from '@/utils/recoverableWrite';
import type { ScriptureRefShape } from '@/utils/scriptureReference';

/** A place as the pastor wrote it: in the Bible he wrote it in, chapter required. */
export type OwnPlaceRef = ScriptureRefShape & { bible: BibleId; chapter: number };
/**
 * One place on the screen. `ids` — every document that holds it: the same place added on two
 * devices before either saw the other is two documents, shown once and removed together.
 * `refs` — its passages in the order they are read: one for a plain place, several for a chain
 * (the owner, 2026-11-28: «первый, второй, третий — в связке дают картину»); `ref` is the first.
 * A chain's document holds `refs` only, no `ref`: the app deployed before chains reads `ref` alone and
 * folds documents of the same verses into one place it removes together — given a chain's first passage,
 * it would remove chains it never showed. Without `ref` it does not see a chain, so it cannot remove it
 * (Codex acceptance, 2026-11-28).
 */
export type OwnPlace = { ids: string[]; ref: OwnPlaceRef; refs: OwnPlaceRef[]; createdAt: string };

const isOwnPlaceRef = (value: unknown): value is OwnPlaceRef => {
  const ref = value as Partial<OwnPlaceRef> | null;
  return Boolean(ref) && isBibleId(ref?.bible) && typeof ref?.book === 'string' && Number.isInteger(ref?.chapter);
};

/** The verses a place holds, as one key: two writings of the same verses are the same place. */
export const ownPlaceKey = (ref: ScriptureRefShape & { bible: BibleId }): string =>
  versesHeldIn(ref, 'kjv').map((v) => `${v.book}:${v.chapter}:${v.verse}`).join('|');

/** A whole place as one key: its passages in their order — a plain place keeps its old key. */
export const chainKey = (refs: readonly (ScriptureRefShape & { bible: BibleId })[]): string => refs.map(ownPlaceKey).join(' > ');

/** A document's passages: `refs` when it is a chain (a chain written while it also kept `ref` reads the same), else its one `ref`. */
const passagesOf = (value: { ref?: unknown; refs?: unknown }): OwnPlaceRef[] | null => {
  if (Array.isArray(value.refs) && value.refs.length > 1 && value.refs.every(isOwnPlaceRef)) return value.refs;
  return isOwnPlaceRef(value.ref) ? [value.ref] : null;
};

/**
 * Passages exactly as written — their Bible and its numbers — for "is this still what he opened". `chainKey` folds
 * writings that hold the same verses in the King James numbering, and two Synodal verses can be held as one King James
 * verse (Codex found 1 Kings 20:42 and 20:43 of the Synodal so): folded into one card for the screen, they are still
 * two places, and a change of one must not write the other (Codex review, round 4).
 */
const written = (refs: readonly OwnPlaceRef[]): string =>
  refs.map(({ bible, book, chapter, fromVerse, toVerse, endChapter, toChapter }) => [bible, book, chapter, fromVerse, toVerse, endChapter, toChapter].map((part) => part ?? '').join(':')).join(' > ');

/** A passage as a document keeps it: plain JSON, its own fields, nothing undefined. */
const keptRef = (ref: OwnPlaceRef): Record<string, string | number> =>
  Object.fromEntries(Object.entries(ref).filter(([, value]) => value !== undefined)) as Record<string, string | number>;

/**
 * THE PASTOR'S OWN PLACES in a topic of the word for the occasion (`/care/word/<topic>`).
 *
 * The owner, 2026-11-10: the Gideons' lists are short, and he adds what he reads himself — by hand,
 * a place at a time, rather than have them filled with much he would not use. These are not his
 * notes and not his tags (his words: tags belong to the notes, places are what he picks quickly
 * before a visit), so they live in their own collection, one document per place: two devices adding
 * at once never meet in one document. A place changes only as a whole, by his hand (`replace`).
 *
 * Through the data engine like every user collection: kept on the device first, delivered when the
 * network allows, the same list on every device. `complete` says the list is known whole — until
 * then "no places" is not a fact, and the screen must not say it.
 */
export function useOccasionPlaces(occasionId: string | null) {
  const { user } = useAuth();
  const uid = user?.uid ?? null;
  const collection = useDataCollection(uid ? 'occasionPlaces' : null);
  const actions = useDocumentActions();

  // Every place of his, by topic — one topic's list here, the counts and "already there" elsewhere — and each writing's
  // passages exactly as written, so a removal takes only the writings of what is shown (`remove`).
  const { byTopic, writtenById, deletionTargets } = useMemo(() => {
    const topics = new Map<string, Map<string, OwnPlace>>();
    const writings = new Map<string, string>();
    const deletionTargets = new Map<string, OccasionPlaceDeletionTarget>();
    const saved = new Map(collection.state?.snapshots?.map(snapshot => [snapshot.resource.id, snapshot]));
    for (const row of (collection.state?.documents ?? []).filter(isLiveCollectionDocument)) {
      const value = row.value as { occasionId?: unknown; ref?: unknown; refs?: unknown; createdAt?: unknown } | null;
      const refs = value ? passagesOf(value) : null;
      if (!value || typeof value.occasionId !== 'string' || !refs) continue;
      const createdAt = typeof value.createdAt === 'string' ? value.createdAt : '';
      const id = row.resource.id;
      writings.set(id, written(refs));
      const generation = (row.acknowledged ?? saved.get(id))?.metadata?.generation;
      deletionTargets.set(id, { id, opening: occasionPlaceDeletionOpening(row.value), ...(generation && { generation }) });
      const byPlace = topics.get(value.occasionId) ?? new Map<string, OwnPlace>();
      const key = chainKey(refs);
      const known = byPlace.get(key);
      if (!known) byPlace.set(key, { ids: [row.resource.id], ref: refs[0], refs, createdAt });
      else byPlace.set(key, { ...known, ids: [...known.ids, row.resource.id], createdAt: known.createdAt < createdAt ? known.createdAt : createdAt });
      topics.set(value.occasionId, byPlace);
    }
    return {
      byTopic: new Map([...topics].map(([topic, byPlace]) => [topic, [...byPlace.values()].sort((a, b) => a.createdAt.localeCompare(b.createdAt))])),
      writtenById: writings, deletionTargets,
    };
  }, [collection.state?.documents, collection.state?.snapshots]);
  const places = useMemo(() => (occasionId ? byTopic.get(occasionId) ?? [] : []), [byTopic, occasionId]);

  /** A place — one passage, or a chain of them in the order they are read — into a topic, as one document. */
  const addTo = (topicId: string, place: OwnPlaceRef | readonly OwnPlaceRef[]): WriteOperation => {
    const refs = Array.isArray(place) ? place : [place as OwnPlaceRef];
    if (!uid || !topicId) return Promise.reject(new Error('No signed-in person or topic for this place'));
    if (!refs.length) return Promise.reject(new Error('A place holds at least one passage'));
    const now = new Date().toISOString();
    return actions.create({ collection: 'occasionPlaces', id: newClientId() }, {
      userId: uid, occasionId: topicId,
      ...(refs.length > 1 ? { refs: refs.map(keptRef) } : { ref: keptRef(refs[0]) }),
      createdAt: now, updatedAt: now,
    });
  };
  /**
   * Removes the place: every writing of exactly what is shown, so a place added twice leaves at once. A card can fold two
   * places the King James numbering holds as one verse — a Synodal psalm's title and its first verse (Пс 3:1 and 3:2) —
   * and the bin of one must not take the other: it stays and shows (Codex review, round 4).
   */
  const remove = (place: OwnPlace): Promise<void> => {
    const shown = written(place.refs);
    const ids = place.ids.filter((id) => (writtenById.get(id) ?? shown) === shown);
    return Promise.all(ids.map((id) => awaitWriteOperation(actions.remove({ collection: 'occasionPlaces', id }), () => undefined))).then(() => undefined);
  };

  return {
    places,
    /** Every shown writing, even when one card stands for several documents. */
    deletionTargets: places.flatMap(place => place.ids.map(id => deletionTargets.get(id)!)),
    /** Every topic's places of his, by topic id. */
    byTopic,
    /** The engine's view of the list, for the shared list status (`DataCollectionStatus`). */
    state: collection.state,
    /** The list is known whole: only then is an empty list "no places". */
    complete: Boolean(collection.state?.complete),
    /** Only a signed-in person on a known topic adds a place. */
    canAdd: Boolean(uid && occasionId),
    loading: Boolean(uid) && collection.loading,
    add: (place: OwnPlaceRef | readonly OwnPlaceRef[]): WriteOperation => addTo(occasionId ?? '', place),
    /** A place into any topic — the Bible's "to the word for the occasion". */
    addTo,
    canAddAnywhere: Boolean(uid),
    remove,
    /**
     * A place changed by hand — a chain grown, shortened, reordered, or a single place made a chain (the owner,
     * 2026-11-29). Each writing of the place is changed in ONE write of its own document, whole or nothing on every
     * device: its passages become the new ones in the shape every build reads (`ref` alone for one passage, `refs`
     * alone for a chain). A first try wrote a new document and removed the old one, and a server that took the removal
     * and refused the creation left the place gone everywhere (Codex review, 2026-11-29).
     *
     * `seen` — the passages the person opened. The check is made inside the write, against what the device holds at
     * that moment: a writing that holds something else (changed on another device and already here) or is gone is left
     * as it is, and if none still holds what he saw, his change goes in as a place of its own — both in sight
     * (`'apart'`). A change made offline on two devices meets at the server, which refuses the one built on the older
     * copy — the engine's own conflict, said and kept. Nothing is removed here: emptying a place is the bin's, so a
     * removal is never made on behalf of a version he did not see. A writing that still keeps both `ref` and `refs`
     * (no build wrote one) is not reshaped, since a change that leaves `ref` as it was would not touch it and could
     * merge unseen: the change goes in apart.
     */
    replace: async (place: OwnPlace, refs: readonly OwnPlaceRef[], seen: readonly OwnPlaceRef[] = place.refs): Promise<'unchanged' | 'changed' | 'apart'> => {
      if (!refs.length || written(refs) === written(seen)) return 'unchanged';
      let changed = 0;
      for (const id of place.ids) {
        if (!places.some((shown) => shown.ids.includes(id))) continue;
        try {
          await awaitWriteOperation(actions.commit({ collection: 'occasionPlaces', id }, (current) => {
            const now = current ? passagesOf(current as { ref?: unknown; refs?: unknown }) : null;
            if (!current || !now || written(now) !== written(seen) || ('ref' in current && 'refs' in current)) return current;
            changed += 1;
            const { ref: _ref, refs: _refs, ...kept } = current;
            return { ...kept, ...(refs.length > 1 ? { refs: refs.map(keptRef) } : { ref: keptRef(refs[0]) }), updatedAt: new Date().toISOString() };
          }), () => undefined);
        } catch (error) {
          // A twin refused after the change is kept in another writing: the old one stays in sight beside it, a place
          // the bin can take — never a failure said over a change that is in (Codex review, round 4).
          if (!changed) throw error;
        }
      }
      if (changed) return 'changed';
      await awaitWriteOperation(addTo(occasionId ?? '', refs), () => undefined);
      return 'apart';
    },
  };
}
