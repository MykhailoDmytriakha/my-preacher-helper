/**
 * Words as they compare, in any case: the Ukrainian Bible prints stress marks and Russian puts the two dots over «е» at
 * will. The dots of the Ukrainian «ї» and the breve of «й» are letters and stay.
 */
export const wordKey = (text: string): string =>
  text.toLowerCase().normalize('NFD').replace(/\u0301|(?<=\u0435)\u0308/gu, '').normalize('NFC');

export const wordCount = (text: string): number => text.match(/[\p{L}\p{N}]+/gu)?.length ?? 0;

const words = (text: string): string[] => wordKey(text).match(/[\p{L}\p{M}\p{N}]+/gu) ?? [];
/** The same words in the same order: only then are two lines one. */
export const sameWords = (a: string, b: string): boolean => words(a).join(' ') === words(b).join(' ');
/** Whether a run of words stands in a text whole and in its order. */
export const holdsWords = (text: string, run: string): boolean => ` ${words(text).join(' ')} `.includes(` ${words(run).join(' ')} `);

type Stem = { text: string; whole: boolean };
/** A word cut short enough for its ending to fall off; a short word has none to lose: «что» is only «что». */
const stems = (text: string): Stem[] => words(text).filter((word) => word.length > 2)
  .map((word) => (word.length < 5 ? { text: word, whole: true } : { text: word.slice(0, Math.min(5, word.length - 2)), whole: false }));
const sameStem = (a: Stem, b: Stem): boolean => (a.whole && b.whole ? a.text === b.text : a.text.startsWith(b.text) || b.text.startsWith(a.text));

/** Which share of a cue stands in a sentence: enough to tell which of his sentences it points at, never to tell what it says. */
export function shareFrom(sentence: string, cue: string): number {
  const pointing = stems(cue);
  const said = stems(sentence);
  return pointing.length ? pointing.filter((stem) => said.some((other) => sameStem(stem, other))).length / pointing.length : 0;
}
