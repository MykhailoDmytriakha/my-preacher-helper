import 'server-only';

import { createHash } from 'node:crypto';

import { adminDb } from '@/config/firebaseAdminConfig';
import { withStore } from '@/services/storeAvailability.server';
import { isWordSense, SENSE_EDITION, senseKey, type WordSense } from '@/utils/wordSense';

import type { BibleId } from '@/utils/bibles';

/**
 * THE MAP OF WORDS, ONE FOR EVERYONE (the owner, 2026-12-20: «слова-синонимы можно вытянуть из базы данных… я пользовался телефоном
 * два года, купил новый, и всё слетело»). The Bible is the same for all, so a word asked once is known on every device after.
 * Written by the server alone, from its own text of the Bible; no browser reads or writes the collection (the rules deny what
 * they do not name). An answer says nothing of who asked.
 *
 * The map only saves a question: a store that does not answer costs the person nothing but a second of the model's time.
 */
const COLLECTION = 'bibleWordSenses';
/** One pass of a device catching up. */
export const SENSES_A_PASS = 200;

/** Each Bible's words lie apart: a device takes only those of the Bible it reads, however the others grow. */
const wordsOf = (bible: BibleId) => adminDb.collection(COLLECTION).doc(bible).collection('words');

/** A kept row as the answer it is: of this edition, and without the row's own mark. */
function answerOf(row: unknown): WordSense | null {
  const { edition, ...sense } = (row ?? {}) as Record<string, unknown>;
  return edition === SENSE_EDITION && isWordSense(sense) ? sense : null;
}

const idOf = (sense: Pick<WordSense, 'bible' | 'verse' | 'term'>) => createHash('sha256').update(`${SENSE_EDITION} ${senseKey(sense)}`).digest('hex').slice(0, 40);

/** What the map has of a word; a store that does not answer is said. */
export async function senseOf(asked: Pick<WordSense, 'bible' | 'verse' | 'term'>, startedAt: number): Promise<WordSense | null> {
  return answerOf((await withStore(() => wordsOf(asked.bible).doc(idOf(asked)).get(), { startedAt })).data());
}

export async function readSense(asked: Pick<WordSense, 'bible' | 'verse' | 'term'>, startedAt: number): Promise<WordSense | null> {
  try {
    return await senseOf(asked, startedAt);
  } catch (error) {
    console.warn('The map of words did not answer; the word is asked of the model', error);
    return null;
  }
}

/** As many close words as an entry gathers, however often it is asked. */
const CLOSE_KEPT = 24;

/**
 * Keeps an answer and gives back what the map holds after it. The close words an entry has are never lost: two devices that asked
 * at once, or an answer given while the map was silent, each add theirs (Codex review, 2026-12-20: the later of two wrote over the
 * words of the other). A map that does not answer costs only the keeping.
 */
export async function keepSense(sense: WordSense): Promise<WordSense> {
  const row = wordsOf(sense.bible).doc(idOf(sense));
  try {
    return await withStore(() => adminDb.runTransaction(async (transaction) => {
      const before = answerOf((await transaction.get(row)).data());
      const close = [...new Set([...(before?.close ?? []), ...sense.close])].slice(0, CLOSE_KEPT);
      // Later than what was there, whatever two servers' clocks say: a device takes only what is later than its own.
      const kept = { ...sense, close, at: Math.max(sense.at, (before?.at ?? 0) + 1) };
      transaction.set(row, { ...kept, edition: SENSE_EDITION });
      return kept;
    }), { write: true });
  } catch (error) {
    console.warn('An answer about a word was given and not kept in the map', error);
    return sense;
  }
}

/** Where a pass stopped: the moment and the row, as many rows may share a moment. */
export type SensePlace = { at: number; row?: string };

/**
 * The answers kept since a moment, oldest first: what a device that was here before has not seen. `next` — where to go on from
 * when the pass is full: after the very row it ended with, so that rows of one moment are neither skipped nor read for ever.
 */
export async function sensesSince(bible: BibleId, { at, row }: SensePlace, startedAt: number): Promise<{ senses: WordSense[]; next: Required<SensePlace> | null }> {
  const inOrder = wordsOf(bible).orderBy('at').orderBy('__name__');
  const rows = (await withStore(() => (row === undefined ? inOrder.startAt(at) : inOrder.startAfter(at, row)).limit(SENSES_A_PASS).get(), { startedAt })).docs;
  const last = rows.at(-1);
  return {
    senses: rows.flatMap((one) => answerOf(one.data()) ?? []),
    next: last && rows.length === SENSES_A_PASS ? { at: Number(last.data().at), row: last.id } : null,
  };
}
