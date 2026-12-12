import { verseReferences } from '@/utils/bibleLink';

import type { AppLocale } from '@/utils/appLocale';

export interface VersePlace {
  /** The place as the preacher typed it: «Деян 19:21», or a list read as one: «Притч. 1:23; 3:11–12». */
  reference: string;
  /** The words written after it, without the colon and quotes around them; may be empty. */
  words: string;
}

export interface SermonVerseParts {
  /** Text before the first place, or the whole field when it names no place («Бытие», «Рождество»). */
  lead: string;
  places: VersePlace[];
}

const OPENING = /^[\s:;,.\-–—"«“„']+/u;
const CLOSING = /[\s;,"»”']+$/u;
const clean = (text: string): string => text.replace(OPENING, '').replace(CLOSING, '').trim();

/**
 * A SERMON'S VERSE FIELD AS ITS PLACES — each place with the words written after it.
 *
 * The places are found by `verseReferences`, the same reading that links them on the plan page and in
 * the sermon header, so a card never disagrees with the sermon about which places it names. A list
 * written as one («Притч. 1:23; 3:11–12», nothing between) stays one place, the way it was typed.
 */
export function sermonVersePlaces(text: string, options: { locale: AppLocale; written?: AppLocale | null }): SermonVerseParts {
  const found = verseReferences(text, { locale: options.locale, written: options.written ?? undefined });
  if (found.length === 0) return { lead: clean(text), places: [] };
  const places: VersePlace[] = [];
  let pending: { start: number; end: number } | null = null;
  found.forEach((place, index) => {
    const nextStart = found[index + 1]?.start ?? text.length;
    const words = clean(text.slice(place.end, nextStart));
    const span = pending ? { start: pending.start, end: place.end } : { start: place.start, end: place.end };
    if (!words && index < found.length - 1) { pending = span; return; }
    places.push({ reference: text.slice(span.start, span.end).trim(), words });
    pending = null;
  });
  return { lead: clean(text.slice(0, found[0].start)), places };
}
