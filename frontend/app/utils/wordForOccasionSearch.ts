import { isFormOnBase, withoutEnding, type SearchLanguage } from '@/utils/bibleSearch/wordForms';
import { normalizeWord, piecesOfText, wordsOfText } from '@/utils/bibleSearch/words';

import seed from './wordForOccasionWords.json';

/**
 * THE SEARCH OF THE WORD FOR THE OCCASION — from what a pastor types to the topics that answer it.
 *
 * A pastor types his own words — "похороны", "трагедия после аварии", "больница" — and the index's
 * headings are the Gideons' — "Утрата близкого", "Перед лицом смерти". Printed indexes have met this
 * gap for centuries with cross-references, "Funeral, see Death; Bereavement" (ISO 25964 calls them
 * entry terms: a word a person uses, pointing to the headings the index uses). This module is that:
 *
 * - a topic is found by its own name — any word of the name meeting a typed word, or the name
 *   containing the typed text as it did before;
 * - and by REFERENCES, a word pointing to topics. They come from three places: the common base the
 *   app ships (`wordForOccasionWords.json`, the songbook everyone has), what the AI answered when the
 *   pastor pressed "find by meaning", and his own choice of a topic for words that found nothing.
 *   The last two are his (`useOccasionWords`); a reference learned once is found at once and offline.
 *
 * A typed line is cut into words; words of two letters and service words ("после", "для", "the") do
 * not search. A word meets another in any of its forms: both are compared by the word without its
 * ending, as the Bible search builds forms (`withoutEnding`), so "аварии" meets "авария" and
 * "похоронах" meets "похороны"; a word being typed meets the words it begins.
 *
 * The order: topics that more typed words found come first; then, for one typed word, a topic found
 * by its name, then by a reference of the pastor's own, then by the common base (for a line of several
 * words the references come before the names — `PHRASE_VIA_RANK`); then the place a reference gives
 * it — a reference lists its topics most helpful first; then the name.
 */

export type OccasionReferenceSource = 'seed' | 'meaning' | 'choice';

export type OccasionReference = {
  /** The pastor's reference document; the common base has none. */
  id: string | null;
  words: readonly string[];
  /** Most helpful first. */
  topics: readonly string[];
  source: OccasionReferenceSource;
  /** An AI answer's: which line it answered (`lineIdentity`) — asking that line again replaces it. */
  asked?: string;
};

export type SearchableTopic = { id: string; name: string };

export type OccasionHit = {
  id: string;
  /** The typed words (as compared) that found the topic; every typed word when its name holds the whole line. */
  words: string[];
  /** The strongest way it was found. */
  via: 'name' | OccasionReferenceSource;
  /** The pastor's references that point to it for these words — the ones a "remove" changes. */
  references: string[];
  /**
   * Found by its name or by the common base too: a "remove" from his references would leave it standing,
   * so it is neither marked "by meaning" nor removable.
   */
  fixed: boolean;
};

export type OccasionSearch = {
  /** The words of the line that search, as compared. */
  words: string[];
  /** Those of them that found a topic. */
  found: ReadonlySet<string>;
  hits: OccasionHit[];
};

// Service words of the three languages ("после", "для", "the"): they say nothing of a situation (the data file holds them).
const STOP_WORDS = new Set([...seed.serviceWords.ru, ...seed.serviceWords.uk, ...seed.serviceWords.en].map(normalizeWord));

/** The words of a typed line that search: three letters and more, service words left out, each once. */
export function queryWords(typed: string): string[] {
  return [...new Set(wordsOfText(typed).filter((word) => word.length >= 3 && !STOP_WORDS.has(word)))];
}

/** The languages a word may be in, by its alphabet: Latin is English, «і ї є ґ» Ukrainian, other Cyrillic either. */
function languagesOf(word: string): SearchLanguage[] {
  if (/^[a-z0-9]+$/.test(word)) return ['en'];
  if (/[іїєґ]/.test(word)) return ['uk'];
  return ['ru', 'uk'];
}

/**
 * How a typed word meets the words of a name or a reference: as one of its forms — its base and a
 * regular ending (`isFormOnBase`: «аварии» meets «авария», «муж» does not meet «мужество»); a word still
 * being typed — the last one, no space after it — also meets every word it begins («похор» → «похороны»).
 */
function meeter(word: string, typing: boolean): (target: string) => boolean {
  const forms = languagesOf(word).map((language) => ({ language, base: withoutEnding(word, language) }));
  return (target) => (typing && target.startsWith(word)) || forms.some(({ language, base }) => isFormOnBase(target, base, language));
}

type Prepared = { reference: OccasionReference; words: string[] };
const prepared = new WeakMap<OccasionReference, Prepared>();
const prepare = (reference: OccasionReference): Prepared => {
  let ready = prepared.get(reference);
  if (!ready) {
    ready = { reference, words: [...new Set(reference.words.flatMap((word) => wordsOfText(word)))] };
    prepared.set(reference, ready);
  }
  return ready;
};

/**
 * The words of a typed line that an AI answer repeated in some form — kept beside the answer's words, so
 * the same line finds what it learned. The AI gives words in their dictionary form ("паллиатив") while
 * the line has its own ("паллиативная"), and the forms rule rightly does not join an adjective to its
 * noun. Only words the answer echoed are taken: a name in the line ("бабушке Вале") the AI is told never
 * to return, so it is never kept. Two words echo when they share all but their last two letters, four
 * letters at least.
 */
export function wordsEchoing(typed: string, answered: readonly string[]): string[] {
  const answer = answered.flatMap((word) => wordsOfText(word));
  const echo = (a: string, b: string) => {
    let common = 0;
    while (common < a.length && common < b.length && a[common] === b[common]) common += 1;
    return common >= 4 && common >= Math.min(a.length, b.length) - 2;
  };
  return queryWords(typed).filter((word) => answer.some((other) => echo(word, other)));
}

/**
 * Words as a reference keeps them: as the search compares them, each once, at most 24 (the document's limit), none
 * longer than a word can be — a pasted run of letters is not a word, and would exceed what the engine accepts.
 */
export const keptWords = (words: readonly string[]): string[] =>
  [...new Set(words.map((word) => normalizeWord(word.trim())).filter((word) => word.length > 0 && word.length <= 40))].slice(0, 24);

/** A test for a word's forms — the base and a regular ending (`isFormOnBase`): «иван» is a form of «ивану». */
export function formsOf(word: string): (target: string) => boolean {
  return meeter(word, false);
}

/**
 * The words of a typed line that may be kept as his reference: the searching words, but not one written
 * with a capital letter — a person's name («похороны Ивана», «Avery Example»). Only the line's first word
 * may be capitalized for being first; it is kept when the base or a topic's name knows it («Похороны
 * бабушки» keeps «похороны»). A name typed in lower case cannot be told from a word; the screen says
 * what it keeps.
 */
export function learnableWords(typed: string, known: (word: string) => boolean): string[] {
  const names = namedWords(typed, known);
  return queryWords(typed).filter((word) => !names.has(word));
}

/** The words of a line written as names: with a capital, but for a first word the base or an index name knows. */
export function namedWords(typed: string, known: (word: string) => boolean): Set<string> {
  const pieces = piecesOfText(typed.trim()).filter((piece) => piece.word);
  return new Set(pieces.filter((piece, index) => {
    const letter = piece.text.match(/\p{L}/u)?.[0] ?? '';
    const capital = letter !== letter.toLocaleLowerCase();
    return capital && !(index === 0 && known(piece.word as string));
  }).map((piece) => piece.word as string));
}

/**
 * Which typed line an AI answer answered, as an identity and not as text: asking the same line again
 * replaces exactly that answer, and nothing of the line is readable in his data. A short hash (cyrb53),
 * not a secret — it tells lines apart; it does not lock them.
 */
export function lineIdentity(typed: string): string {
  // The line as the model gets it — spaces folded, every other sign and the case kept (HIV+ is not HIV-, we'll is not
  // well, Job the book is not a job, and the two Russian words for "all" and "everything" stay two lines).
  const line = typed.trim().replace(/\s+/g, ' ');
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let i = 0; i < line.length; i += 1) {
    const code = line.charCodeAt(i);
    h1 = Math.imul(h1 ^ code, 2654435761);
    h2 = Math.imul(h2 ^ code, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36);
}

/**
 * Every word the common base and the given names hold — what a line's first, capitalized word may be. Pass the
 * index's names, never the pastor's own titles: a title «У Avery дома» would vouch for a name.
 */
export function knownWords(names: readonly string[]): (word: string) => boolean {
  const vocabulary = new Set([...SEED_REFERENCES.flatMap((reference) => prepare(reference).words), ...names.flatMap((name) => wordsOfText(name))]);
  return (word) => vocabulary.has(word);
}

/** The common base the app ships: every situation's words in the three languages, pointing to the topics for it. */
export const SEED_REFERENCES: readonly OccasionReference[] = seed.entries.map((entry) => ({
  id: null,
  words: [...entry.words.ru, ...entry.words.uk, ...entry.words.en],
  topics: entry.topics,
  source: 'seed' as const,
}));

const VIA_RANK: Record<OccasionHit['via'], number> = { name: 0, choice: 1, meaning: 1, seed: 2 };
/**
 * A line of several words is a situation ("сын разбился на машине"), and references are written for
 * situations: at an equal count of words, they stand before a name one incidental word met («Сын Божий»).
 * A single word is most often a heading's own word ("смерть"): there the name stands first.
 */
const PHRASE_VIA_RANK: Record<OccasionHit['via'], number> = { choice: 0, meaning: 0, seed: 1, name: 2 };

type Gathered = { id: string; words: Set<string>; via: OccasionHit['via']; order: number; references: Set<string>; fixed: boolean };

/**
 * Topics for a typed line, best first. `topics` — every topic the pastor has, with its name as he sees
 * it; `references` — his own and the common base. A reference to a topic he no longer has is skipped.
 */
export function searchOccasions(
  typed: string,
  topics: readonly SearchableTopic[],
  references: readonly OccasionReference[],
): OccasionSearch {
  const whole = normalizeWord(typed.trim());
  const words = queryWords(typed);
  // The last word is still being typed while nothing follows it.
  const typingLast = /[\p{L}\p{N}]$/u.test(typed);
  const last = wordsOfText(typed).at(-1);
  const meetsOf = new Map(words.map((word) => [word, meeter(word, typingLast && word === last)]));
  const matchedIn = (targets: readonly string[]) => words.filter((word) => targets.some(meetsOf.get(word)!));
  const known = new Map(topics.map((topic) => [topic.id, topic]));
  const gathered = new Map<string, Gathered>();
  const found = new Set<string>();

  // One table for both steps: which way a hit was found is chosen by the rank the final order uses.
  const rank = words.length > 1 ? PHRASE_VIA_RANK : VIA_RANK;
  const gather = (id: string, matched: readonly string[], via: OccasionHit['via'], order: number, reference: string | null) => {
    const hit = gathered.get(id) ?? { id, words: new Set<string>(), via, order, references: new Set<string>(), fixed: false };
    matched.forEach((word) => { hit.words.add(word); found.add(word); });
    if (via === 'name' || via === 'seed') hit.fixed = true;
    if (rank[via] < rank[hit.via] || (rank[via] === rank[hit.via] && order < hit.order)) {
      hit.via = via;
      hit.order = order;
    }
    if (reference) hit.references.add(reference);
    gathered.set(id, hit);
  };

  if (!whole) return { words, found, hits: [] };

  for (const topic of topics) {
    const name = normalizeWord(topic.name);
    const at = name.indexOf(whole);
    const matched = matchedIn(wordsOfText(topic.name));
    // The whole line, still being typed, at the start of a word of the name ("стра", "страх пер") answers with every typed word.
    if (typingLast && (at === 0 || (at > 0 && !/[\p{L}\p{N}]/u.test(name[at - 1])))) gather(topic.id, words, 'name', 0, null);
    else if (matched.length) gather(topic.id, matched, 'name', 0, null);
    // Elsewhere in the name ("рак" in «Брак»): kept as the index always found it, but after everything a word found.
    else if (at >= 0) gather(topic.id, [], 'name', 1, null);
  }

  for (const reference of references) {
    if (!reference.topics.length) continue;
    const matched = matchedIn(prepare(reference).words);
    if (!matched.length) continue;
    reference.topics.forEach((id, order) => {
      if (known.has(id)) gather(id, matched, reference.source, order, reference.id);
    });
  }

  const hits = [...gathered.values()]
    .map((hit) => ({ hit, name: known.get(hit.id)?.name ?? hit.id }))
    .sort((a, b) => (b.hit.words.size - a.hit.words.size)
      || (rank[a.hit.via] - rank[b.hit.via])
      || (a.hit.order - b.hit.order)
      || a.name.localeCompare(b.name))
    .map(({ hit }) => ({ id: hit.id, words: [...hit.words], via: hit.via, references: [...hit.references], fixed: hit.fixed }));
  return { words, found, hits };
}
