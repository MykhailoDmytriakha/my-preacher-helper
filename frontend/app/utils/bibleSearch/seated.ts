import { matchesSurface, type WordMatcher } from './wordForms';
import { piecesOfText, wordsOfText } from './words';

/**
 * The words seated in the verse, each at a place of its own: one «Бог» is not both «Бог» and «Божию» (Codex review, 2026-12-19: it
 * was, and the pair found every verse with one of them). `ranks[word][place]` — what the place is for the word, -1 — nothing. The
 * nearest places are given out first; `rank` — what the seats are worth together, less is nearer.
 */
export function seated(ranks: readonly Int8Array[], otherRank: number): { together: number; rank: number } {
  const holder = new Map<number, number>();
  const sitting = new Set<number>();
  let rank = 0;
  for (let reach = 0; reach < otherRank; reach += 1) {
    const seat = (word: number, tried: Set<number>): boolean => ranks[word].some((at, place) => {
      if (at < 0 || at > reach || tried.has(place)) return false;
      tried.add(place);
      const other = holder.get(place);
      if (other !== undefined && !seat(other, tried)) return false;
      holder.set(place, word);
      return true;
    });
    for (let word = 0; word < ranks.length; word += 1) if (!sitting.has(word) && seat(word, new Set())) { sitting.add(word); rank += reach; }
  }
  return sitting.size ? { together: sitting.size, rank } : { together: 0, rank: otherRank };
}

/** The typed line uses the same places as a verse search, without grading their closeness. */
export function fitsText(text: string, matchers: readonly WordMatcher[]): boolean {
  if (!matchers.length) return true;
  const printed = matchers.some(matcher => matcher.testSurface);
  const pieces = printed ? piecesOfText(text).filter(piece => piece.word !== null) : null;
  const words = pieces ? pieces.map(piece => piece.word!) : wordsOfText(text);
  if (matchers.length > words.length) return false;
  const fits = (matcher: WordMatcher, word: string, place: number) =>
    pieces ? matchesSurface(matcher, word, pieces[place].text) : matcher.test(word);
  if (matchers.length === 1) return words.some((word, place) => fits(matchers[0], word, place));
  const ranks = matchers.map(matcher => Int8Array.from(words, (word, place) => fits(matcher, word, place) ? 0 : -1));
  return seated(ranks, 1).together === matchers.length;
}

/** Use vocabulary flags until the spelling actually matters. In the common two-word case
 * two nonempty sets of places fail only if both are the very same singleton. */
export function fitsIndexed(words: Uint32Array, flags: readonly Uint8Array[]): boolean {
  if (flags.length > words.length) return false;
  if (flags.length === 2) {
    let seenFirst = false, seenSecond = false;
    for (let i = 0; i < words.length; i += 1) {
      const id = words[i];
      // Check both against earlier positions before recording this one.
      if ((seenFirst && flags[1][id]) || (seenSecond && flags[0][id])) return true;
      seenFirst ||= flags[0][id] === 1;
      seenSecond ||= flags[1][id] === 1;
    }
    return false;
  }
  if (!flags.every(each => words.some(id => each[id] === 1))) return false;
  if (flags.length < 2) return true;
  const ranks = flags.map(each => Int8Array.from(words, id => each[id] ? 0 : -1));
  return seated(ranks, 1).together === flags.length;
}
