import { referencesInText } from '@/utils/bibleLink';
import { markdownHeadingRanges } from '@/utils/markdownHeadings';
import { placeAsWritten } from '@/utils/passageQuote';
import { sameScriptureReference } from '@/utils/scriptureReferenceNumbering';

import type { ScriptureReference } from '@/models/models';
import type { AppLocale } from '@/utils/appLocale';

/**
 * A NOTE'S PLACES WHERE THE NOTE PUTS THEM: by its sections, in the order the text names them.
 *
 * A note can hold ninety places («Путь Павла в Рим», 2026-12-05): a flat list of ninety is read by
 * number, while the preacher remembers a verse by the thought it stood under. So each attached place
 * is found where the text first names it (`referencesInText`, the reader every other text of the app
 * uses) and goes under the section that holds that spot — the note's shallowest headings, `##` there.
 * A place the text never writes (attached by hand) goes last, in a group of its own.
 */
export type NotePlace = { ref: ScriptureReference; heading: string | null };
export type NotePlaceGroup = { heading: string | null; places: NotePlace[]; unwritten?: true };

const sameStart = (ref: ScriptureReference, found: { book: string; chapter?: number; fromVerse?: number }) =>
  ref.book === found.book && ref.chapter === found.chapter && ref.fromVerse === found.fromVerse;

export function notePlacesBySection(content: string, refs: readonly ScriptureReference[], locale: AppLocale): NotePlaceGroup[] {
  if (!refs.length) return [];
  const headings = content ? markdownHeadingRanges(content).filter((heading) => heading.text) : [];
  // The sections are the shallowest headings that come more than once: a lone `#` title over `##` sections is the
  // note's name, not its one section.
  const levels = [...new Set(headings.map((heading) => heading.level))].sort((a, b) => a - b);
  const top = levels.find((level) => headings.filter((heading) => heading.level === level).length > 1) ?? levels[0] ?? 0;
  const sections = headings.filter((heading) => heading.level === top);
  const sectionAt = (offset: number) => {
    let heading: string | null = null;
    for (const section of sections) {
      if (section.start > offset) break;
      heading = section.text;
    }
    return heading;
  };

  const written = content ? referencesByParagraph(content, locale) : [];
  const placed: Array<{ place: NotePlace; at: number; order: number }> = [];
  const unwritten: NotePlace[] = [];
  refs.forEach((ref, order) => {
    // The place itself where the text writes it (John 3:16-18 is not John 3:16 a section earlier); else where it starts.
    const asWritten = placeAsWritten(ref);
    const found = written.find((each) => sameScriptureReference(asWritten, each.reference))
      ?? written.find((each) => sameStart(asWritten, each.reference));
    if (found) placed.push({ place: { ref, heading: sectionAt(found.start) }, at: found.start, order });
    else unwritten.push({ ref, heading: null });
  });
  placed.sort((a, b) => a.at - b.at || a.order - b.order);

  const groups: NotePlaceGroup[] = [];
  for (const { place } of placed) {
    const last = groups[groups.length - 1];
    if (last && last.heading === place.heading) last.places.push(place);
    else groups.push({ heading: place.heading, places: [place] });
  }
  if (unwritten.length) groups.push({ heading: null, places: unwritten, unwritten: true });
  return groups;
}

/**
 * The words a place is found by — its name, its book's full name, its verses — cut where a reader
 * cuts words, so a search can match a word from its start: «рим» finds Рим, Римлянам and «в Риме»,
 * never «п-рим-еру». A colon stays inside «19:21», so «19:21» and «19» both find it.
 */
/**
 * The text's places read a paragraph at a time, at their offsets in the whole: read whole, a heading's last number
 * and the next paragraph's book joined into one place — «## Section 1» over «John 3:16» became 1 John 3:16.
 */
function referencesByParagraph(content: string, locale: AppLocale) {
  const found: ReturnType<typeof referencesInText> = [];
  const paragraph = /[ \t]*#[^\n]*|[^\n]+(?:\n(?![ \t\r]*(?:\n|$)|[ \t]*#)[^\n]*)*/gu;
  for (const block of content.matchAll(paragraph)) {
    for (const each of referencesInText(block[0], locale)) {
      found.push({ ...each, start: each.start + (block.index ?? 0), end: each.end + (block.index ?? 0) });
    }
  }
  return found;
}

export function searchWords(text: string): string[] {
  return normalizeSearch(text).split(/[\s"«»„“”'(),.;!?…]+/u).filter(Boolean);
}

/**
 * Lower case, dashes made one, and the diaeresis taken off (a decomposed letter loses its combining U+0308), so
 * a word typed without it still finds the word written with it — the same on both sides of the search.
 */
export function normalizeSearch(text: string): string {
  return text.toLocaleLowerCase('ru').normalize('NFD').replace(/\u0308/g, '').normalize('NFC').replace(/[‐‑‒–—−]/g, '-');
}

/** Every typed word starts some word of the place. An empty query matches everything. */
export function matchesSearch(words: readonly string[], query: string): boolean {
  // The query is cut as the words are: "Jon.1:2-4" is "jon" and "1:2-4".
  const tokens = searchWords(query);
  return tokens.every((token) => words.some((word) => word.startsWith(token)));
}
