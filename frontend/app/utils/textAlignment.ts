/**
 * TWO SEQUENCES LAID SIDE BY SIDE — the one alignment behind every comparison the app draws: lines against lines in a
 * review of a copy (`data-engine/legacyCopyChanges.ts`), blocks against blocks and words against words in a plan
 * (`utils/planComparison.ts`). Pure: it says what stayed, what went and what came, and draws nothing.
 */

/** `[item, item]` — the two stand for each other; `[item, null]` — it left; `[null, item]` — it came. */
export type Pair<T> = readonly [T, T] | readonly [T, null] | readonly [null, T];

/** Above this many comparisons the two sides are shown whole: still correct, only less compact. */
const MAX_COMPARISONS = 250_000;

/**
 * The alignment whose pairs weigh the most (a weighted longest common subsequence). `alike` returns 0 for two items that
 * do not stand for each other. Of two equal answers what left comes first, as git shows a replacement.
 */
export function alignSequences<T>(before: readonly T[], after: readonly T[], alike: (left: T, right: T) => number): Pair<T>[] {
  if (before.length * after.length > MAX_COMPARISONS) {
    return [...before.map((item): Pair<T> => [item, null]), ...after.map((item): Pair<T> => [null, item])];
  }
  const width = after.length + 1;
  const weight = new Float64Array(before.length * after.length);
  const best = new Float64Array((before.length + 1) * width);
  for (let i = before.length - 1; i >= 0; i -= 1) {
    for (let j = after.length - 1; j >= 0; j -= 1) {
      const pair = alike(before[i], after[j]);
      weight[i * after.length + j] = pair;
      best[i * width + j] = Math.max(best[(i + 1) * width + j], best[i * width + j + 1],
        pair > 0 ? best[(i + 1) * width + j + 1] + pair : 0);
    }
  }
  const pairs: Pair<T>[] = [];
  let i = 0, j = 0;
  while (i < before.length || j < after.length) {
    const pair = i < before.length && j < after.length ? weight[i * after.length + j] : 0;
    if (pair > 0 && best[i * width + j] === best[(i + 1) * width + j + 1] + pair) pairs.push([before[i++], after[j++]]);
    else if (i < before.length && (j === after.length || best[(i + 1) * width + j] >= best[i * width + j + 1])) pairs.push([before[i++], null]);
    else pairs.push([null, after[j++]]);
  }
  return pairs;
}
