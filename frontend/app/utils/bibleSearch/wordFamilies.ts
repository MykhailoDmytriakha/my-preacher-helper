import { formsOfLexeme, isLexicalWord, lemmaOfLexeme, lexicalIdsOf, lexemeIdOf } from './wordFormLexicon';
import { matcherOf, type SearchLanguage, type WordMatcher } from './wordForms';
import data from './wordFormsData/families.json';
import read from './wordFormsData/readFamilies.json';

/** `links` — the words linked with a word; `family` — which read family it is of. */
type FamilyIndex = { links: ReadonlyMap<number, ReadonlySet<number>>; family: ReadonlyMap<number, number> };

/**
 * Families read over the Bible's own words, beside the links of the dictionaries (`families.json`): those leave a root in pieces
 * («ревность – ревностный», «ревновать – возревновать», «ревнитель» alone), so Zechariah 1:14 had «ревностью» lit and
 * «возревновал» not (the owner, 2026-12-20). `apart` — words a dictionary links and this Bible does not: «спасти», «пасти». Written as words in `scripts/bible-read-families`.
 */
const READ: Partial<Record<SearchLanguage, { families: readonly (readonly number[])[]; apart: readonly (readonly (readonly number[])[])[] }>> = read;

const indexes = new Map<SearchLanguage, FamilyIndex>();

function indexOf(language: SearchLanguage): FamilyIndex {
  const existing = indexes.get(language);
  if (existing) return existing;
  const result = new Map<number, Set<number>>();
  const add = (from: number, to: number) => {
    const neighbors = result.get(from);
    if (neighbors) neighbors.add(to);
    else result.set(from, new Set([to]));
  };
  for (const [a, b] of data[language].edges) {
    add(a, b);
    add(b, a);
  }
  const family = new Map<number, number>();
  (READ[language]?.families ?? []).forEach((ids, number) => {
    ids.forEach(from => { family.set(from, number); ids.forEach(to => { if (from !== to) add(from, to); }); });
  });
  for (const [some, others] of READ[language]?.apart ?? []) {
    some.forEach(a => others.forEach(b => { result.get(a)?.delete(b); result.get(b)?.delete(a); }));
  }
  const index = { links: result, family };
  indexes.set(language, index);
  return index;
}

const lemmaOf = (id: number, language: SearchLanguage): string => (language === 'en' ? data.en.lexemes[id] : lemmaOfLexeme(id, language)) ?? '';

const beginsAs = (word: string, base: string): boolean => word.slice(0, Math.min(4, base.length)) === base.slice(0, 4);
/** The other word stands inside this one behind a prefix: «дать» in «предать», «мирить» in «смирить». */
const prefixed = (word: string, base: string): boolean => word.indexOf(base.slice(0, 3)) > 0;

/**
 * The words of one root with the word: those linked with it, and those linked with them. One step was not enough: a dictionary
 * links a word with what it is made from, so «искушение» knew «искусить» and not «искушать», «наказывать» not «наказание». The
 * second step keeps the sense: it goes about a family read over the Bible, and else neither takes the word's prefix off («предал»
 * is not «дал») nor puts another in its place («проповедовать» – «ведать» – «исповедать»). A third step leaves the sense altogether.
 */
function relatedTo(id: number, language: SearchLanguage, { links, family }: FamilyIndex): ReadonlySet<number> {
  const near = links.get(id) ?? new Set<number>();
  const related = new Set(near);
  const own = lemmaOf(id, language);
  // English has no families read, and its links join by letters too («adder» – «add» – «addition», «tend» – «tender» –
  // «tenderness»): one step there.
  if (language === 'en') return near;
  for (const middle of near) {
    const base = lemmaOf(middle, language);
    const home = family.get(middle);
    for (const far of links.get(middle) ?? []) {
      if (far === id) continue;
      const other = lemmaOf(far, language);
      if ((home !== undefined && family.get(far) === home) || (!prefixed(own, other) && (beginsAs(own, base) || beginsAs(other, base)))) related.add(far);
    }
  }
  return related;
}

type EnglishIndex = {
  byLemma: ReadonlyMap<string, number>;
  byForm: ReadonlyMap<string, readonly number[]>;
};
let english: EnglishIndex | undefined;

function englishIndex(): EnglishIndex {
  if (english) return english;
  const byLemma = new Map<string, number>();
  const byForm = new Map<string, number[]>();
  data.en.lexemes.forEach((lemma, id) => {
    byLemma.set(lemma, id);
    const key = matcherOf(lemma, 'en').key;
    const ids = byForm.get(key);
    if (ids) ids.push(id);
    else byForm.set(key, [id]);
  });
  english = { byLemma, byForm };
  return english;
}

// Only a recognized adjective may lend its family to a missing adverb.
const adjectiveOf = (word: string) => /(?:ous|ful|less|ive|ent|ant)ly$/.test(word) ? word.slice(0, -2) : word;

function matchingIds(own: WordMatcher, language: SearchLanguage, index: FamilyIndex): readonly number[] {
  if (language === 'en') {
    const { byLemma, byForm } = englishIndex();
    const exact = byLemma.get(own.lemma ?? own.term) ?? byLemma.get(adjectiveOf(own.term));
    return exact === undefined ? (byForm.get(own.key) ?? []) : [exact];
  }
  const exact = lexemeIdOf(own.lemma ?? own.term, language);
  if (exact !== undefined && (own.lemma || index.links.has(exact))) return [exact];
  const ids = lexicalIdsOf(own.term, language);
  if (!ids.length && language === 'ru') {
    const noun = /^(.+[ое]ва)н(?:ие|ия|ию|ии|ием|ий|иям|иями|иях)$/u.exec(own.term);
    const verb = noun && lexemeIdOf(noun[1] + 'ть', language);
    if (verb != null && index.links.has(verb)) return [verb];
  }
  return ids.filter(id => index.links.has(id));
}

/** A relation belongs to a lexical reading. Common letters and unrelated senses do not establish it. */
export function familyMatcher(own: WordMatcher, language: SearchLanguage): WordMatcher | null {
  if (own.pattern) return null;
  const index = indexOf(language);
  const linked = matchingIds(own, language, index);
  // A word linked with no other has forms of its own that its ending does not give: «воссияет» of «воссиял» (the owner, 2026-12-25).
  const alone = !linked.length && language !== 'en' && !own.lemma ? lexicalIdsOf(own.term, language) : [];
  const readings = linked.length ? linked : alone.length === 1 ? alone : [];
  if (!readings.length) return null;
  const families = readings.map(reading => relatedTo(reading, language, index));
  const related = [...families[0]].filter(id => families.every(family => family.has(id)));
  if (!related.length && !alone.length) return null;
  const key = `family:${language}:${readings.join('|')}`;
  const relatedIds = new Set(related);
  if (language === 'en') {
    const { byLemma } = englishIndex();
    const forms = related.map(id => matcherOf(data.en.lexemes[id], language));
    return { ...own, key, testSurface: undefined, test: word => {
      const exact = byLemma.get(word);
      if (exact !== undefined) return relatedIds.has(exact) || readings.includes(exact);
      const adjective = adjectiveOf(word);
      if (adjective !== word) {
        const id = byLemma.get(adjective);
        if (id !== undefined) return relatedIds.has(id) || readings.includes(id);
      }
      return forms.some(matcher => matcher.test(word));
    } };
  }
  // A word read one way brings the forms of its own that its ending does not give: «возревную» of «возревновал».
  if (readings.length === 1) relatedIds.add(readings[0]);
  const words = new Set([...relatedIds].flatMap(id => formsOfLexeme(id, language)).filter(word => {
    const exact = lexemeIdOf(word, language);
    return exact === undefined || relatedIds.has(exact);
  }));
  // «ревновать» → «ревнован-ия». Only supply missing forms, never override another lexical reading.
  if (language === 'ru') for (const id of relatedIds) {
    const verb = lemmaOf(id, language);
    if (!/[ое]вать$/u.test(verb)) continue;
    for (const ending of ['ие', 'ия', 'ию', 'ии', 'ием', 'ий', 'иям', 'иями', 'иях']) {
      const form = verb.slice(0, -2) + 'н' + ending;
      if (!isLexicalWord(form, language)) words.add(form);
    }
  }
  return words.size ? { ...own, key, testSurface: undefined, test: word => words.has(word) } : null;
}
