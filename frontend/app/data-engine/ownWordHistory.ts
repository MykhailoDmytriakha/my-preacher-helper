import { v5 as uuidV5 } from 'uuid';

import { isBibleId, type BibleId } from '@/utils/bibles';

import { boundedActionTime, compareActionTime, type ActionTime } from './actionClock';

/** The id is a physical addition. The key names the same choice on all of this person's devices. */
export type OwnWord = { id: string; bible: BibleId; verse: string; term: string; word: string };
type Choice = Omit<OwnWord, 'id'>;
type Row = { resource: { id: string }; value: Record<string, unknown> };
type Removal = { id: string; time?: ActionTime };

export function ownWordKey(owner: string, { bible, verse, term, word }: Choice): string {
  return uuidV5(JSON.stringify([owner, bible, verse, term, word]), uuidV5.URL);
}

const isName = (value: unknown): value is string => typeof value === 'string' && value.length > 0;

/**
 * The engine rejects competing creates and never reuses a deleted id. Keep its unique ids
 * and join actions by choice. A re-add knows which removals it follows. Without this link,
 * only disjoint calibrated action times prove a later addition. An unseen duplicate (including
 * legacy rows) stays stored but cannot undo removal merely by arriving later.
 */
export function ownWordHistory(owner: string, rows: readonly Row[]) {
  const removals = new Map<string, Removal[]>();
  const ids = new Map<string, string[]>();
  const additions: { choice: OwnWord; key: string; value: Row['value'] }[] = [];
  for (const { resource: { id }, value } of rows) {
    const { userId, bible, verse, term, word, removedKey } = value;
    if (userId !== owner || !isBibleId(bible) || !isName(verse) || !isName(term)) continue;
    let key: string;
    if (isName(removedKey)) {
      key = removedKey;
      const gone = removals.get(key) ?? [];
      gone.push({ id, time: boundedActionTime(value.actedAt) });
      removals.set(key, gone);
    } else if (isName(word)) {
      const choice = { id, bible, verse, term, word };
      key = ownWordKey(owner, choice);
      additions.push({ choice, key, value });
    } else continue;
    const known = ids.get(key) ?? [];
    known.push(id);
    ids.set(key, known);
  }
  const words = additions.filter(({ key, value }) => {
    const time = boundedActionTime(value.actedAt);
    return (removals.get(key) ?? []).every(removal =>
      (Array.isArray(value.afterRemovals) && value.afterRemovals.includes(removal.id))
      || (time && removal.time && compareActionTime(time, removal.time) > 0));
  }).sort((a, b) => String(a.value.createdAt).localeCompare(String(b.value.createdAt))).map(({ choice }) => choice);
  return { words, removals, ids, keyFor: (choice: Choice) => ownWordKey(owner, choice) };
}
