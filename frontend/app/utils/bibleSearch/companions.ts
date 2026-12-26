import { familyMatcher } from './wordFamilies';
import { lexemeIdOf } from './wordFormLexicon';
import { matcherOf, type SearchLanguage } from './wordForms';
import { normalizeWord } from './words';

import type { BibleSearchIndex } from './searchIndex';

/** So many verses must have them together, and so much of all the verses of the word be among them. */
const FEWEST = 4;
const SHARE = 0.25;
const COMPANIONS = 12;
/** Forms a dictionary does not know («сикера», «сикеры») are one word by their beginning. */
const STEM = 5;

/** Each word of the Bible as the word it is a form of, worked out once for one state of it. */
let forms: { of: string; wordOf: string[] } = { of: '', wordOf: [] };
function wordsOf(index: BibleSearchIndex, language: SearchLanguage): string[] {
  const of = `${index.id} ${index.bookCount} ${language}`;
  if (forms.of !== of) forms = { of, wordOf: index.words.map((word) => (word.length < STEM ? '' : String(language === 'en' ? word : lexemeIdOf(word, language) ?? word.slice(0, STEM)))) };
  return forms.wordOf;
}

/**
 * THE WORDS THIS BIBLE SETS BESIDE A WORD (the owner, 2026-12-25: «когда идёт поиск про вино, там и сикера появляется»). No dictionary
 * and no model names «сикера» for «вино», but in sixteen verses of sixteen they stand together. Read off the text itself.
 */
export function companionsOf(index: BibleSearchIndex, term: string, language: SearchLanguage): string[] {
  const own = matcherOf(normalizeWord(term), language);
  const kin = familyMatcher(own, language);
  const isIt = Uint8Array.from(index.words, (word) => (own.test(word) || kin?.test(word) ? 1 : 0));
  const wordOf = wordsOf(index, language);
  const together = new Map<string, number>();
  const whole = new Map<string, number>();
  const shown = new Map<string, Map<string, number>>();
  index.weigh([new Float32Array(index.words.length).fill(1)], (verse) => {
    const here = verse.words.some((id) => isIt[id] === 1);
    const words = new Map<string, number>();
    verse.words.forEach((id) => { if (wordOf[id] && !isIt[id]) words.set(wordOf[id], id); });
    words.forEach((id, word) => {
      whole.set(word, (whole.get(word) ?? 0) + 1);
      if (!here) return;
      together.set(word, (together.get(word) ?? 0) + 1);
      const forms = shown.get(word) ?? new Map<string, number>();
      forms.set(index.words[id], (forms.get(index.words[id]) ?? 0) + 1);
      shown.set(word, forms);
    });
  });
  return [...together].map(([word, count]) => ({ word, count, share: count / (whole.get(word) as number) }))
    .filter(({ count, share }) => count >= FEWEST && share >= SHARE)
    .sort((a, b) => b.count * b.share - a.count * a.share).slice(0, COMPANIONS)
    .map(({ word }) => [...(shown.get(word) as Map<string, number>)].sort((a, b) => b[1] - a[1])[0][0]);
}
