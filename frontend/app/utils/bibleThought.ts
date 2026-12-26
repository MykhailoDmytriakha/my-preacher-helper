import { getBookIds } from './bibleBooks';
import { asksSomething } from './bibleSearch/asking';
import { normalizeWord } from './bibleSearch/words';

/**
 * A PHRASE SEARCHED BY ITS THOUGHT (the owner, 2026-12-25). What finds the verses is WORDS: «есть как бы граф похожих слов или мыслей…
 * набор слов, по которым нужно посмотреть всю остальную Библию… при сочетании определенных слов будет выстраиваться группа стихов. А
 * стихи, которые возвращаются, — как подсказка». A model tells the parts of the thought with the words this Bible has for each
 * (`ideas`) and which words make the thought together (`sets`); the app looks through the whole Bible by them (`wordSets.ts`). The
 * verses the model remembers itself (`shades`) stand apart: some say the thought with none of its words.
 */
/**
 * An entry of the dictionary that grows with every search (the owner, 2026-12-25: «ключом является слово, которое мы отправили, а value —
 * это синонимы»): `of` — the word of the phrase, none when the part is about no single one; `sense` — what it means there. The sense is
 * kept with the words, for «ревность» of a husband and zeal for God have other synonyms.
 */
export type DictionaryEntry = { of: string; sense: string; words: string[]; /** Those he put out of the search. */ out: string[] };
export type ThoughtIdea = { name: string; of?: string; sense?: string; words: string[] };
/** One side of the thought, in a few words, with the verses a model remembers for it. */
export type ThoughtShade = { says: string; places: string[] };
/**
 * `about` — what a question asks about, his words without those that only ask: «Сион» of «что такое Сион»; empty when he asks nothing, none in
 * answers made before questions were told apart. `meant` — the verse he most likely has in mind: dictated from memory, some words are its own and some are not.
 */
export type ThoughtAnswer = { thought: string; about?: string; /** The phrase as he most likely said it, when dictation wrote other words: «скиния Молоха» of «Скинь я Молоха». */ heard?: string; meant?: string; /** The last verse of it, when he has a passage in mind: «обетование евнухам», Isaiah 56:3–5. */ meantTo?: number; ideas: ThoughtIdea[]; sets: string[][]; shades: ThoughtShade[] };

/**
 * What is known of a phrase is a list of parts, each made once and never changed: another answer, a judgement of verses, a word the
 * person added to an idea or put out of the search. So nothing asked again can write over what was there.
 */
export type ThoughtPart =
  | ({ kind: 'answer' } & ThoughtAnswer)
  /** Verses found by the words, read for the thought: those that say it, and those that say something else. */
  | { kind: 'judged'; yes: string[]; no: string[] }
  | { kind: 'word'; idea: string; word: string; is: 'own' | 'out' | 'in' };

export type MapWord = { word: string; own: boolean; out: boolean };
export type BibleThought = {
  thought: string;
  about?: string;
  heard?: string;
  meant?: string; /** The last verse of it, when he has a passage in mind: «обетование евнухам», Isaiah 56:3–5. */ meantTo?: number;
  ideas: { name: string; of?: string; sense?: string; words: MapWord[] }[];
  sets: string[][];
  shades: ThoughtShade[];
  judged: ReadonlyMap<string, boolean>;
  /** How many answers it is made of: «Найти ещё» asked again. */
  answers: number;
};

export const LONGEST_PHRASE = 200;
/** And a line may be a thought told aloud: two or three minutes of dictation (the owner, 2026-12-26: «запрос надиктовать, даже большой»). */
export const LONGEST_LINE = 2_000;
/** So many verses the words of the phrase were found in a question may hold. */
export const FOUND_ASKED = 5;
/** And so many the cross references link with those. */
export const BESIDE_ASKED = 60;
/** So many verses found by the words are read for the thought at once, the nearest by their words first. */
export const JUDGED_MOST = 100;
export const LONGEST_THOUGHT = 600;
export const IDEAS_MOST = 12;
export const WORDS_MOST = 60;
export const PLACES_MOST = 200;
/** So many entries of his dictionary a question may hold. */
export const ENTRIES_MOST = 24;
/** The longest passage shown as the one he has in mind. */
export const MEANT_MOST = 6;
export const WORDS_OF_SET = 3;
export const SETS_MOST = 50;

const areTexts = (value: unknown): value is string[] => Array.isArray(value) && value.every((one) => typeof one === 'string');
const BOOKS = new Set(getBookIds());
/** «1 Corinthians 3:15», of a book there is. */
const isPlace = (value: unknown): boolean => { const at = typeof value === 'string' ? /^(.+) [1-9]\d{0,2}:[1-9]\d{0,2}$/.exec(value) : null; return Boolean(at && BOOKS.has(at[1])); };
const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null;

export function isThoughtAnswer(value: unknown): value is ThoughtAnswer {
  return isRecord(value) && typeof value.thought === 'string' && (value.meant === undefined || isPlace(value.meant)) && (value.meantTo === undefined || Number.isInteger(value.meantTo)) && [value.heard, value.about].every((one) => one === undefined || typeof one === 'string')
    && Array.isArray(value.ideas) && value.ideas.every((idea) => isRecord(idea) && typeof idea.name === 'string' && areTexts(idea.words) && [idea.of, idea.sense].every((one) => one === undefined || typeof one === 'string'))
    && Array.isArray(value.sets) && value.sets.length <= SETS_MOST && value.sets.every((set) => areTexts(set) && set.length > 0 && set.length <= WORDS_OF_SET)
    && Array.isArray(value.shades) && value.shades.every((shade) => isRecord(shade) && typeof shade.says === 'string' && areTexts(shade.places) && shade.places.every(isPlace));
}

export function isThoughtPart(value: unknown): value is ThoughtPart {
  if (!isRecord(value)) return false;
  if (value.kind === 'answer') return isThoughtAnswer(value);
  if (value.kind === 'judged') return areTexts(value.yes) && areTexts(value.no);
  return value.kind === 'word' && typeof value.idea === 'string' && typeof value.word === 'string' && ['own', 'out', 'in'].includes(value.is as string);
}

/**
 * The parts of a phrase worth keeping. A question answered before questions were told apart was searched by «что» and «скажи» too
 * (the owner, 2026-12-26: «что такое Сион»): such an answer is not known, and the phrase is asked anew.
 */
export function partsThatHold(phrase: string, parts: readonly ThoughtPart[]): readonly ThoughtPart[] {
  if (!asksSomething(phrase)) return parts;
  const from = parts.findIndex((part) => part.kind === 'answer' && part.about !== undefined);
  return from < 0 ? [] : parts.slice(from);
}

const same = (text: string) => normalizeWord(text.trim());

/** The parts put together, the earlier first; null until there is an answer. */
export function thoughtOf(parts: readonly ThoughtPart[]): BibleThought | null {
  const answers = parts.filter((part) => part.kind === 'answer');
  if (!answers.length) return null;
  const ideas: BibleThought['ideas'] = [];
  const sets = new Map<string, string[]>();
  const shades: ThoughtShade[] = [];
  const named = new Set<string>();
  const ideaOf = (name: string) => ideas.find((idea) => same(idea.name) === same(name));
  const wordOf = (idea: BibleThought['ideas'][number], word: string) => idea.words.find((one) => same(one.word) === same(word));
  for (const answer of answers) {
    for (const { name, of, sense, words } of answer.ideas) {
      const idea = ideaOf(name) ?? ideas[ideas.push({ name, of, sense, words: [] }) - 1];
      words.forEach((word) => { if (!wordOf(idea, word)) idea.words.push({ word, own: false, out: false }); });
    }
    answer.sets.forEach((set) => { const key = set.map(same).sort().join('+'); if (!sets.has(key)) sets.set(key, set); });
    answer.shades.forEach(({ says, places }) => {
      const fresh = places.filter((place) => !named.has(place) && named.add(place));
      if (!fresh.length) return;
      const shade = shades.find((one) => same(one.says) === same(says));
      if (shade) shade.places = [...shade.places, ...fresh];
      else shades.push({ says, places: fresh });
    });
  }
  const judged = new Map<string, boolean>();
  for (const part of parts) {
    if (part.kind === 'judged') { part.no.forEach((place) => judged.set(place, false)); part.yes.forEach((place) => judged.set(place, true)); }
    if (part.kind !== 'word') continue;
    const idea = ideaOf(part.idea);
    if (!idea) continue;
    const known = wordOf(idea, part.word);
    // His own stands first: it is what he looks for.
    if (part.is === 'own') idea.words = [{ word: known?.word ?? part.word, own: true, out: false }, ...idea.words.filter((one) => one !== known)];
    else if (known) known.out = part.is === 'out';
  }
  return { thought: answers[0].thought, about: answers[0].about, heard: answers[0].heard, meant: answers.find(({ meant }) => meant)?.meant, meantTo: answers.find(({ meant }) => meant)?.meantTo, ideas, sets: [...sets.values()], shades, judged, answers: answers.length };
}

/** Every verse the model remembered, side by side, each once. */
/** The verses he has in mind, one by one. */
export function versesMeant({ meant, meantTo }: Pick<BibleThought, 'meant' | 'meantTo'>): string[] {
  const at = /^(.+:)(\d+)$/.exec(meant ?? '');
  if (!at) return [];
  const first = Number(at[2]);
  return Array.from({ length: Math.min(MEANT_MOST, Math.max(1, (meantTo ?? first) - first + 1)) }, (_, n) => `${at[1]}${first + n}`);
}

export const placesOfThought = ({ shades, meant, meantTo }: Pick<BibleThought, 'shades' | 'meant' | 'meantTo'>): string[] => [...new Set([...versesMeant({ meant, meantTo }), ...shades.flatMap(({ places }) => places)])];
