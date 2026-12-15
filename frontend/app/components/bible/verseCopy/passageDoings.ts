import type { PickedPassage } from '@/utils/passagePick';

/** What verses in a row may become, besides a copy: a comment or a paragraph on them, or their analysis. */
export type VerseWriting = 'comment' | 'paragraph';

/**
 * WHAT VERSES IN A ROW MAY BECOME — the reader's doors, built once in `BibleBookReader` and offered by the menu of the
 * verses chosen (`VerseMenu`). Each takes the passage the verses make (`VerseCopy.runOf`).
 */
export type PassageDoings = {
  /** A comment or a paragraph on the verses (the reader's comment window). */
  onWrite?: (kind: VerseWriting, passage: PickedPassage) => void;
  /** The verses analysed (the reader's analysis screen). */
  onAnalyse?: (passage: PickedPassage) => void;
  /** The verses put into a topic of the word for the occasion (`components/care/word/AddToOccasionDialog`). */
  onToOccasion?: (passage: PickedPassage) => void;
};
