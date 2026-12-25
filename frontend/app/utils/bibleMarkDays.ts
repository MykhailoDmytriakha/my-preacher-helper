import { readVerseLayerSpans, type VerseMarkLayer } from './bibleMarkLayers';

/*
 * WHEN A VERSE WAS LAST MARKED (the owner, 2026-12-25: «я вспомнил, я вот это читал, вот эти вот я заметил») — beside a
 * book's marks its document keeps `markedAt`: the moment of the last stroke that added colour to a verse, under the verse's
 * own field name ("v8_1"). It stands apart from the marks themselves, so the marks' one way of writing and their
 * word-by-word merge never see it, and an app from before it carries it through untouched. It says when for a list of recent
 * places, never which of two marks wins: that order is the engine's (`data-engine/bibleMarkStroke.ts`).
 *
 * A verse marked before 2026-12-25 has no moment, and none is invented. A moment left by a verse whose marks an older app
 * erased means nothing: a reader takes moments only for verses that are marked.
 */
export type MarkedAt = Record<string, string>;
type StoredVerses = Record<string, { m?: unknown; p?: unknown }>;

const LAYERS: readonly VerseMarkLayer[] = ['m', 'p'];
const VERSE_FIELD = /^v\d+_\d+$/;

/** The stored moments that read as moments; anything else is left out. */
export function readMarkedAt(value: unknown): MarkedAt {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
  return Object.fromEntries(Object.entries(value).filter((entry): entry is [string, string] =>
    VERSE_FIELD.test(entry[0]) && typeof entry[1] === 'string' && !Number.isNaN(Date.parse(entry[1]))));
}

/** The later of two moments; one that is absent or no moment gives way. */
export function laterMoment<A, B>(a: A, b: B): A | B {
  const [first, second] = [a, b].map((value) => (typeof value === 'string' ? Date.parse(value) : Number.NaN));
  if (Number.isNaN(second)) return a;
  return Number.isNaN(first) || second > first ? b : a;
}

/** Two copies of a book's moments as one: each verse's later. */
export function mergeMarkedAt(a: unknown, b: unknown): MarkedAt {
  const merged = readMarkedAt(a);
  for (const [verse, at] of Object.entries(readMarkedAt(b))) merged[verse] = laterMoment(merged[verse], at) as string;
  return merged;
}

/** Whether a stroke laid colour on a word of the verse that did not have it; an eraser only takes away. */
function gainedColour(before: StoredVerses[string] | undefined, after: StoredVerses[string]): boolean {
  return LAYERS.some((layer) => {
    if (before?.[layer] === after[layer]) return false;
    const spans = readVerseLayerSpans(layer, [before?.[layer], after[layer]]);
    // A layer that does not read back whole was changed all the same.
    return spans === null || [...spans].some(({ colours: [was, is] }) => is !== undefined && is !== was);
  });
}

/**
 * The moments a stored book keeps once a command is merged into it, judged by the marks that came of it: a verse that gained
 * colour takes the moment its command claims, or the stroke's own time (`strokeAt`) where it claims none — sent by an app from
 * before moments, or built on a copy that already held a later one; a stroke that lost to a later one, or an eraser, moves
 * nothing; a verse left without marks keeps none.
 */
export function settledMarkedAt(stored: unknown, claimed: unknown, strokeAt: string | undefined, before: StoredVerses, after: StoredVerses): MarkedAt {
  const kept = readMarkedAt(stored), claims = readMarkedAt(claimed);
  return Object.fromEntries(Object.keys(after).flatMap((verse) => {
    const gained = gainedColour(before[verse], after[verse]);
    const at = gained ? laterMoment(kept[verse], claims[verse] ?? strokeAt) : kept[verse];
    return at ? [[verse, at]] : [];
  }));
}

/** Only the verses whose moment changed: a stroke's command does not carry the whole book's moments. */
export function changedMoments(before: unknown, after: unknown): { before: MarkedAt; after: MarkedAt } {
  const [was, is] = [readMarkedAt(before), readMarkedAt(after)];
  const changed = (map: MarkedAt) => Object.fromEntries(Object.entries(map).filter(([verse]) => was[verse] !== is[verse]));
  return { before: changed(was), after: changed(is) };
}

/** The book's moments after a stroke: now for a verse that gained colour, none for a verse left without marks. */
export function markedAtAfter(stored: unknown, before: StoredVerses, after: StoredVerses, now: string): MarkedAt {
  const kept = Object.entries(readMarkedAt(stored)).filter(([verse]) => verse in after);
  const gained = Object.keys(after).filter((verse) => gainedColour(before[verse], after[verse]));
  return { ...Object.fromEntries(kept), ...Object.fromEntries(gained.map((verse) => [verse, now])) };
}
