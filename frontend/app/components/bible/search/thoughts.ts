'use client';

import { useEffect, useMemo, useSyncExternalStore } from 'react';
import { toast } from 'sonner';

import { isLiveCollectionDocument, useDataCollection, useDocumentActions } from '@/data-engine/react.client';
import { useAuth } from '@/providers/AuthProvider';
import { fetchBibleThought, fetchVersesSaying } from '@/services/bibleThought.service';
import { BIBLES, type BibleId } from '@/utils/bibles';
import { answerSearch } from '@/utils/bibleSearch/results';
import { similarTo } from '@/utils/bibleSearch/similar';
import { keptLine, lineKey, normalizeWord, wordsOfText } from '@/utils/bibleSearch/words';
import { BESIDE_ASKED, ENTRIES_MOST, FOUND_ASKED, IDEAS_MOST, isThoughtPart, JUDGED_MOST, LONGEST_PHRASE, partsThatHold, placesOfThought, PLACES_MOST, thoughtOf, WORDS_MOST, type BibleThought, type DictionaryEntry, type ThoughtPart } from '@/utils/bibleThought';
import { newClientId } from '@/utils/clientId';
import { crossReferencesAt, loadCrossRefs } from '@/utils/crossReferences';
import { deviceChoice } from '@/utils/deviceChoice';
import { awaitWriteOperation } from '@/utils/recoverableWrite';
import { withinDeadline } from '@/utils/withinDeadline';
import { useTranslation } from '@locales/useTranslation';

import { readSenses } from '../wordPick/senseStore.client';
import { sameRoot } from '../wordPick/wordSenses';

import { foundPlaceOf, type FoundWordsSearch } from './foundInBible';

import type { BookGroups, SearchQuery } from '@/utils/bibleSearch/query';
import type { BibleSearchIndex } from '@/utils/bibleSearch/searchIndex';

/*
 * PHRASES SEARCHED BY THEIR THOUGHT (the owner, 2026-12-25). A phrase is asked of the model once and what is known of it is kept: the
 * same line opens again at once and without a network, and spends no question; more is asked only by his press. The words of a
 * person's line stay his: nothing of it is kept for others, unlike the map of words, which is of the Bible alone.
 */
/** `lines` — the lines last searched by their thought (`lineOf`), until the person goes back to the words: of this device alone. */
type Kept = { lines: string[] };
const KEPT = 60;
const NONE: Kept = { lines: [] };

function parse(raw: string | null): Kept {
  if (!raw) return NONE;
  try {
    const { lines } = JSON.parse(raw) as { lines?: unknown };
    return { lines: Array.isArray(lines) ? lines.filter((one): one is string => typeof one === 'string').slice(0, KEPT) : [] };
  } catch {
    return NONE;
  }
}
// The first form (`bible:thoughts`, one day old) kept answers here, without words to search by: such a phrase is asked anew.
const kept = deviceChoice<Kept>({ key: 'bible:by-meaning', parse, fallback: NONE });

/*
 * The parts live in the data engine (`bibleThoughts`), one document each, never edited: on this device first, then on all of his. Here
 * they lie by phrase, with those just made and not in the collection yet.
 */
type Row = { id: string; at: string; key: string; part: ThoughtPart };
type Writer = (row: Row) => void;
let rows: readonly Row[] = [];
let fresh: readonly Row[] = [];
let writer: Writer | null = null;
/** Those the device did not take: given to it again when the search is opened next. */
let unkept: readonly Row[] = [];
/** Whose parts these are: what one account asked is never shown to another, nor kept as his. */
let owner: string | null = null;
let ready = false;
let fedFrom: unknown = null;
let byKey = new Map<string, readonly ThoughtPart[]>();
const put = new WeakMap<readonly ThoughtPart[], BibleThought | null>();

/** Counts the changes of what is known, not the questions on their way. */
let learned = 0;
export const learnedNow = (): number => learned;

function layOut(): void {
  learned += 1;
  const known = new Set(rows.map(({ id }) => id));
  fresh = fresh.filter(({ id }) => !known.has(id));
  const next = new Map<string, ThoughtPart[]>();
  [...rows, ...fresh].sort((a, b) => a.at.localeCompare(b.at) || a.id.localeCompare(b.id)).forEach(({ key, part }) => { const parts = next.get(key); if (parts) parts.push(part); else next.set(key, [part]); });
  // The same parts keep their array: what is put together from them is not made again.
  const same = (a: readonly ThoughtPart[] | undefined, b: readonly ThoughtPart[]) => a?.length === b.length && a.every((part, at) => part === b[at]);
  byKey = new Map([...next].map(([key, all]) => { const parts = partsThatHold(key.slice(key.lastIndexOf('|') + 1), all); const before = byKey.get(key); return [key, same(before, parts) ? before as readonly ThoughtPart[] : parts]; }));
}

const read = new Map<string, ThoughtPart | null>();
/** A part as it was written, read once: the same document gives the same object. */
function partFrom(id: string, text: unknown): ThoughtPart | null {
  const known = read.get(id);
  if (known !== undefined) return known;
  let part: unknown = null;
  try { part = typeof text === 'string' ? JSON.parse(text) : null; } catch { /* not a part */ }
  const made = isThoughtPart(part) ? part : null;
  read.set(id, made);
  return made;
}

function knownFrom(parts: readonly ThoughtPart[] | undefined): BibleThought | null {
  if (!parts) return null;
  const known = put.get(parts);
  if (known !== undefined) return known;
  const made = thoughtOf(parts);
  put.set(parts, made);
  return made;
}

function addPart(key: string, part: ThoughtPart, by: string | null = owner): void {
  // The answer came after another person signed in on this page.
  if (by !== owner) return;
  const row = { id: newClientId(), at: new Date().toISOString(), key, part };
  read.set(row.id, part);
  fresh = [...fresh, row];
  layOut();
  tell();
  writer?.(row);
}

const KEEP_TRIES = 3;
const KEEP_AGAIN_MS = 2_000;

/** Nothing of the account before is left on the page. */
function forget(): void {
  asking.clear();
  refused.clear();
  nothingMore.clear();
  read.clear();
  rows = [];
  fresh = [];
  unkept = [];
  writer = null;
  ready = false;
  fedFrom = null;
  byKey = new Map();
}

/** Brings what is known of his phrases from the data engine, and what is learned back to it. Every screen that shows a thought has it. */
export function useThoughtParts(active: boolean): void {
  const uid = useAuth().user?.uid ?? null;
  const { state, loading } = useDataCollection(uid && active ? 'bibleThoughts' : null);
  const actions = useDocumentActions();
  const { t } = useTranslation();
  useEffect(() => {
    if (uid === owner) return;
    owner = uid;
    forget();
    tell();
  }, [uid]);
  useEffect(() => {
    if (!active) return;
    const keep = (row: Row, tries: number): void => {
      const { id, at, key, part } = row;
      if (!uid || uid !== owner) return;
      awaitWriteOperation(actions.create({ collection: 'bibleThoughts', id }, { userId: uid, bible: key.split('|')[0], phrase: key, part: JSON.stringify(part), createdAt: at, updatedAt: at }), () => undefined)
        .catch((error: unknown) => {
          // Signed out meanwhile: it is not to wait for the next person's store.
          if (uid !== owner) return;
          // The same document again: it is made once, whichever try reaches the device's store.
          if (tries > 1) { setTimeout(() => keep(row, tries - 1), KEEP_AGAIN_MS); return; }
          unkept = [...unkept.filter((one) => one.id !== id), row];
          console.error('What was learned of a phrase was not kept', error);
          toast.error(t('bible.search.meaning.notKept'));
        });
    };
    writer = uid ? (row) => keep(row, KEEP_TRIES) : null;
    const again = uid === owner ? unkept : [];
    unkept = [];
    again.forEach((row) => keep(row, KEEP_TRIES));
  }, [active, uid, actions, t]);
  const documents = state?.documents;
  useEffect(() => {
    if (!active) return;
    const now = !uid || !loading;
    if (documents === fedFrom && ready === now) return;
    fedFrom = documents;
    ready = now;
    rows = (documents ?? []).filter(isLiveCollectionDocument).flatMap(({ resource, value }) => {
      const part = partFrom(resource.id, value.part);
      return part && typeof value.phrase === 'string' ? [{ id: resource.id, at: typeof value.createdAt === 'string' ? value.createdAt : '', key: value.phrase, part }] : [];
    });
    layOut();
    tell();
  }, [active, uid, documents, loading]);
}

/** `verse` — where the phrase was taken from; without it, a line typed. */
export type ThoughtPhrase = { bible: BibleId; phrase: string; verse?: string };
export const thoughtKey = ({ bible, phrase, verse = '' }: ThoughtPhrase): string => `${bible}|${verse}|${lineKey(phrase)}`;

const asking = new Map<string, Promise<unknown>>();
const refused = new Set<string>();
/** Asked for more, the model had nothing that was not there. */
const nothingMore = new Set<string>();
let stirred = 0;
const listeners = new Set<() => void>();
const tell = () => { stirred += 1; listeners.forEach((listener) => listener()); };

type Errand = 'asking' | 'refused';
/** `judging` — how the verses found by its words stand: read for the thought now, not to be read (refused), or neither; `more` — the same of the question for more. */
export type ThoughtState = { known: BibleThought | null; /** What is known is still being read from the device. */ waits?: boolean; asking: boolean; refused: boolean; judging?: Errand; more?: Errand | 'nothing' };
const judgeKey = (key: string) => `${key}#saying`;
const moreKey = (key: string) => `${key}#more`;
const errandOf = (key: string): Errand | undefined => (asking.has(key) ? 'asking' : refused.has(key) ? 'refused' : undefined);
const stateOf = (key: string): ThoughtState => ({
  known: knownFrom(byKey.get(key)), waits: !ready, asking: asking.has(key), refused: refused.has(key), judging: errandOf(judgeKey(key)), more: errandOf(moreKey(key)) ?? (nothingMore.has(key) ? 'nothing' : undefined),
});
/** One question at a time under a key; a failure is remembered until the person asks again. */
function errand<T>(key: string, work: () => Promise<T>): Promise<T | null> {
  const running = asking.get(key) as Promise<T | null> | undefined;
  if (running) return running;
  refused.delete(key);
  const run: Promise<T | null> = work().catch(() => { refused.add(key); return null; }).finally(() => { if (asking.get(key) === run) asking.delete(key); tell(); });
  asking.set(key, run);
  tell();
  return run;
}

/** Verses the cross references link with those the phrase was found in, the strongest links first; without them the model goes on alone. */
const LINKED_OF = 3;
async function linkedWith(found: readonly string[], bible: BibleId): Promise<string[]> {
  const lists = await Promise.all(found.slice(0, LINKED_OF).map(async (key) => {
    const { bookId, chapter, verse } = foundPlaceOf(key);
    try {
      const links = crossReferencesAt(await loadCrossRefs(bookId), bible, { book: bookId, chapter, verse });
      return links.sort((a, b) => b.weight - a.weight).map((link) => `${link.book} ${link.chapter}:${link.fromVerse}`);
    } catch {
      return [];
    }
  }));
  const each = Math.ceil(BESIDE_ASKED / Math.max(1, lists.length));
  return [...new Set(lists.flatMap((list) => list.slice(0, each)))].filter((key) => !found.includes(key)).slice(0, BESIDE_ASKED);
}

/** More verses than this share the words by chance: they do not tell where the phrase comes from. */
const TELLING_HITS = 12;
/** With none of its own, the line is read beside so many verses like it. */
const LIKE_ASKED = 3;
/**
 * Where a line typed most likely comes from: the few verses with all its words, else those like it. A bare line the model only finds
 * again; read in its verse, it knows the thought (measured 2026-12-25).
 */
export function comesFrom(index: BibleSearchIndex, query: SearchQuery, books: BookGroups, bible: BibleId): string[] {
  // Over the whole Bible, whatever place the line names: the answer is one for every place the phrase is searched in.
  const { hits, kin } = answerSearch(index, { ...query, scope: null }, books);
  const exact = hits.slice(0, kin?.own);
  const verses = exact.length && exact.length <= TELLING_HITS ? exact.slice(0, FOUND_ASKED) : similarTo(index, query.text, BIBLES[bible].language).hits.slice(0, LIKE_ASKED);
  return verses.map((hit) => `${hit.book} ${hit.chapter}:${hit.verse}`);
}

/** A line as it is searched: its Bible, and whether its first word was searched as a word. One thought may answer several lines. */
export const lineOf = (bible: BibleId, line: string, asWords: boolean): string => `${bible}|${asWords ? 1 : 0}|${lineKey(line)}`;
/** Whether the line was last searched by its thought: so it comes back from the history and from a verse opened. */
export const isByMeaning = (line: string): boolean => kept.read().lines.includes(line);
export function setByMeaning(line: string, on: boolean): void {
  const lines = kept.readFresh().lines.filter((one) => one !== line);
  kept.save({ lines: on ? [line, ...lines].slice(0, KEPT) : lines });
}

/** Past the server's own wall no answer comes: a sign-in that hangs must not leave the line waiting for ever. */
const ANSWERED_WITHIN_MS = 65_000;

/** What is known of a phrase now, for a line read before the screen is drawn again. */
export const thoughtNow = (asked: ThoughtPhrase): ThoughtState => stateOf(thoughtKey(asked));

/**
 * THE DICTIONARY OF SYNONYMS (the owner, 2026-12-25: «так бы получался и словарь синонимов, и оно бы все лучше и лучше работало»). It is
 * nothing kept apart: the entries of every phrase searched so far, his own words in them, and those of the words taken from verses. For
 * a new phrase the entries of its words are shown to the model with the sense each had, and it takes what fits: so a sense of one phrase
 * never passes into another by itself.
 */
export function dictionaryFor(bible: BibleId, phrase: string, knows: (word: string) => boolean = () => true): DictionaryEntry[] {
  const terms = wordsOfText(phrase).filter((word) => word.length > 2);
  const isAsked = (of: string) => terms.some((term) => sameRoot(term, normalizeWord(of), bible));
  const entries = [...byKey].filter(([key]) => key.startsWith(`${bible}|`)).flatMap(([, parts]) => (knownFrom(parts)?.ideas ?? []).flatMap(({ of, sense, words }) =>
    (of && sense && isAsked(of) ? [{ of, sense, words: words.filter(({ out, word }) => !out && knows(word)).sort((a, b) => Number(b.own) - Number(a.own)).map(({ word }) => word).slice(0, WORDS_MOST), out: words.filter(({ out }) => out).map(({ word }) => word).slice(0, WORDS_MOST) }] : [])));
  const fromVerses = readSenses().filter((one) => one.bible === bible && one.close.length && isAsked(one.term)).map(({ term, sense, close }) => ({ of: term, sense: sense.slice(0, LONGEST_PHRASE), words: close, out: [] }));
  // The latest first: what he searches now is nearest to what he searched last.
  return [...entries.reverse(), ...fromVerses].slice(0, ENTRIES_MOST);
}

/**
 * A phrase as his dictionary alone understands it, for when the AI cannot be asked: each word of it with the synonyms it had in earlier
 * searches, in every sense, and the verses that have them together. Null when no word of it was searched before.
 */
export function fromDictionary(bible: BibleId, phrase: string, knows?: (word: string) => boolean): BibleThought | null {
  const entries = dictionaryFor(bible, phrase, knows);
  const terms = [...new Set(wordsOfText(phrase).filter((word) => word.length > (BIBLES[bible].language === 'en' ? 2 : 3)))];
  if (!entries.length || !terms.length) return null;
  const ideas = terms.map((term) => ({ name: term, words: [...new Set([term, ...entries.filter(({ of }) => sameRoot(term, normalizeWord(of), bible)).flatMap(({ words }) => words)])] }));
  return thoughtOf([{ kind: 'answer', thought: '', ideas, sets: [terms.slice(0, 3)], shades: [] }]);
}

type Found = () => readonly string[] | Promise<readonly string[]>;
/** `found` — the verses the line comes from; `knows` — whether this Bible has a word; `companions` — the words it sets beside those of the phrase. */
type Sources = { found: Found; knows?: (word: string) => boolean; companions?: () => Promise<{ of: string; words: string[] }[]> };
/** All of it within the deadline, what is looked up before the question too: none of it may leave the line waiting for ever. */
const answerOf = (asked: ThoughtPhrase, { found, knows, companions }: Sources, by: string | null, known?: BibleThought) => {
  const until = performance.now() + ANSWERED_WITHIN_MS;
  return withinDeadline(async () => {
  const verses = (await found()).slice(0, FOUND_ASKED);
  const [beside, near] = await Promise.all([linkedWith(verses, asked.bible), companions?.()]);
  const had = known && { ideas: known.ideas.slice(0, IDEAS_MOST).map(({ name, words }) => ({ name, words: words.slice(0, WORDS_MOST).map(({ word }) => word) })), places: placesOfThought(known).slice(0, PLACES_MOST) };
  // His question is not to be asked on another's account, nor when nobody waits for it, nor when its answer has come meanwhile.
  if (by !== owner || performance.now() > until) throw new Error('The question is no longer his to ask');
  if (!known && thoughtNow(asked).known) throw new Error('Known meanwhile');
  return fetchBibleThought({ bible: asked.bible, phrase: keptLine(asked.phrase), found: [...verses], beside, dictionary: dictionaryFor(asked.bible, asked.phrase, knows), ...(near && { companions: near }), ...(had && { known: had }) }, by);
  }, until, () => new Error('The thought was not answered in time'));
};

const READ_WITHIN_MS = 4_000;
/** Pressed on a cold start: what he knew on another day is still being read, and is not to be asked again. */
async function partsRead(): Promise<void> {
  const until = performance.now() + READ_WITHIN_MS;
  while (!ready && performance.now() < until) await new Promise((done) => { setTimeout(done, 50); });
}

/** Asks the thought of a phrase unless it is known, on its way, or was refused; `again` — the person's own press after a refusal. */
export function askThought(asked: ThoughtPhrase, sources: Sources, { again = false }: { again?: boolean } = {}): Promise<BibleThought | null> {
  const key = thoughtKey(asked);
  const { known } = thoughtNow(asked);
  if (known || (refused.has(key) && !again)) return Promise.resolve(known);
  const by = owner;
  return errand(key, async () => {
    await partsRead();
    const kept = thoughtNow(asked).known;
    if (kept) return kept;
    const answer = await answerOf(asked, sources, by).catch((error: unknown) => { if (thoughtNow(asked).known) return null; throw error; });
    // Known meanwhile from the store or another device: what is there stays the one answer.
    if (answer && !thoughtNow(asked).known) addPart(key, { kind: 'answer', ...answer }, by);
    return thoughtNow(asked).known;
  });
}

/** «Найти ещё»: the model is shown what is known and asked for what is not; what was there stays. */
export async function askMoreOfThought(asked: ThoughtPhrase, sources: Sources): Promise<BibleThought | null> {
  const key = thoughtKey(asked);
  const { known } = thoughtNow(asked);
  if (!known) return null;
  nothingMore.delete(key);
  const size = (one: BibleThought) => one.sets.length + placesOfThought(one).length + one.ideas.reduce((sum, { words }) => sum + words.length, 0);
  const by = owner;
  return errand(moreKey(key), async () => {
    const answer = await answerOf(asked, sources, by, known);
    // An answer with nothing new is not kept: it would only weigh on every device.
    const joined = thoughtOf([...(byKey.get(key) ?? []), { kind: 'answer', ...answer }]);
    if (joined && size(joined) > size(thoughtNow(asked).known ?? known)) addPart(key, { kind: 'answer', ...answer }, by);
    const now = thoughtNow(asked).known;
    if (!now || size(now) === size(known)) nothingMore.add(key);
    return now;
  });
}

/** The list waits for this answer no longer: then it shows what the words found. */
const JUDGED_WITHIN_MS = 45_000;
/**
 * Has verses found by the words of a thought read for it: words alone bring those that say it of another, or the other way round.
 * Those not read yet are counted on the screen, never dropped in silence (BUG-20261225-meaning-search-drops-verses-past-hundred).
 */
export function askWhichSay(asked: ThoughtPhrase, verses: readonly string[]): Promise<unknown> {
  const key = thoughtKey(asked);
  const { known, judging } = thoughtNow(asked);
  if (!known || judging === 'asking' || !verses.length) return Promise.resolve();
  const by = owner;
  return errand(judgeKey(key), async () => {
    const judged = await withinDeadline(() => fetchVersesSaying({ bible: asked.bible, phrase: keptLine(asked.phrase), thought: known.thought, verses: verses.slice(0, JUDGED_MOST) }, by), performance.now() + JUDGED_WITHIN_MS, () => new Error('The verses were not read in time'));
    addPart(key, { kind: 'judged', ...judged }, by);
  });
}

/** A word of an idea added by the person, put out of the search, or back in it. */
export function changeWord(asked: ThoughtPhrase, idea: string, word: string, is: 'own' | 'out' | 'in'): void {
  addPart(thoughtKey(asked), { kind: 'word', idea, word, is });
}

/** What is known of a phrase's thought, and whether it is being asked; null asks about nothing. */
export function useThought(asked: ThoughtPhrase | null): ThoughtState | null {
  useSyncExternalStore((listener) => { listeners.add(listener); return () => { listeners.delete(listener); }; }, () => stirred, () => 0);
  return asked ? stateOf(thoughtKey(asked)) : null;
}

/** The verses the words searched were taken from, each once. */
export const versesOf = ({ terms, offered }: FoundWordsSearch): string[] => [...new Set(terms.flatMap((term) => offered.find((word) => word.term === term)?.verse ?? []))];

/**
 * Several words of a verse as the phrase they make there, in the order of the verse; one word has no thought of its own, its sense is
 * asked; nor has a whole long verse. */
export function wordsPhrase(words: FoundWordsSearch, bible: BibleId): ThoughtPhrase | null {
  if (words.terms.length < 2) return null;
  const phrase = words.offered.filter(({ term }, at) => words.terms.includes(term) && words.offered.findIndex((word) => word.term === term) === at).map(({ shown }) => shown).join(' ');
  return phrase.length <= LONGEST_PHRASE ? { bible, phrase, verse: versesOf(words).join(', ') } : null;
}

/** The thought of the words taken from a verse, asked once by the person's own search; `again` after a refusal. */
export function useWordsThought(words: FoundWordsSearch | null, bible: BibleId): (ThoughtState & { again: () => void }) | null {
  const phrase = useMemo(() => (words ? wordsPhrase(words, bible) : null), [words, bible]);
  const state = useThought(phrase);
  useThoughtParts(phrase !== null);
  const waits = state?.waits;
  useEffect(() => { if (phrase && words && !waits) void askThought(phrase, { found: () => versesOf(words) }); }, [phrase, words, waits]);
  return state && phrase && words ? { ...state, again: () => { void askThought(phrase, { found: () => versesOf(words) }, { again: true }); } } : null;
}

/** Draws the screen again when what is known of any phrase changes. */
export const useThoughtsRead = (): number => useSyncExternalStore((listener) => { listeners.add(listener); return () => { listeners.delete(listener); }; }, () => stirred, () => 0);

export function resetThoughtsForTests(): void {
  owner = null;
  forget();
  kept.resetForTests();
}
