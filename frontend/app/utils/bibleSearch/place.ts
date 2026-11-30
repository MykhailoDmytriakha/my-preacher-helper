import type { BibleId } from '@/utils/bibles';
import type { ScriptureRefShape } from '@/utils/scriptureReference';

export type BibleSearchPlace = {
  chapter: number;
  /** Also the arrival point (verse 1) when selecting whole chapters. */
  verse: number;
  toVerse?: number;
  /** Ending chapter of a verse range; `toVerse` is its verse. */
  endChapter?: number;
  /** Ending chapter of a range of whole chapters. */
  toChapter?: number;
};

/** The picker, quote and reader all interpret a search selection the same way. */
export function referenceForSearchPlace(bible: BibleId, book: string, { chapter, verse, toVerse, endChapter, toChapter }: BibleSearchPlace): ScriptureRefShape & { bible: BibleId; chapter: number } {
  if (toVerse === undefined) return { bible, book, chapter, ...(toChapter !== undefined && { toChapter }) };
  return {
    bible, book, chapter, fromVerse: verse,
    ...(endChapter !== undefined && { endChapter }),
    ...(endChapter !== undefined || toVerse !== verse ? { toVerse } : {}),
  };
}
