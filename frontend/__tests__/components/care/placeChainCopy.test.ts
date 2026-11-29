/**
 * Copying a chain of places (`components/care/word/PlaceChain.tsx`): every place as the app copies a verse.
 * A passage across a chapter's end reads on, as the reader's own copy has it (Codex acceptance, 2026-11-28).
 */
import { chainCopyText } from '@/components/care/word/PlaceChain';

import type { BookText } from '@/utils/bibleText';

jest.mock('@/components/bible/verseCopy/useVerseCopy', () => ({ copyNamesOf: jest.fn() }));
jest.mock('@/components/bible/PlaceCard', () => ({ openedPlaceWords: jest.fn() }));

const genesis = (): BookText => {
  const first = Array.from({ length: 31 }, (_, index) => (index === 30 ? 'First.' : `One ${index + 1}.`));
  return { chapters: [first, ['Second.', 'Two 2.']] } as unknown as BookText;
};

it('copies a passage that crosses a chapter\'s end as one run — no «…» between its two verses', () => {
  const reading = { bible: 'kjv' as const, locale: 'en' as const, texts: new Map([['Genesis', genesis()]]), refused: new Set<string>() };
  const place = { bible: 'kjv' as const, book: 'Genesis', chapter: 1, fromVerse: 31, endChapter: 2, toVerse: 1 };
  const text = chainCopyText([place], reading, () => ({ book: 'Gen.' }));
  expect(text).toContain('"First. Second."');
  expect(text).not.toContain('…');
});
