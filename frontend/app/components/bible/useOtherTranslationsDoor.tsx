'use client';

import { useCallback, useEffect, useState, type ReactNode } from 'react';

import { getLocalizedAbbrev } from '@/utils/bibleBooks';
import { copiedPlace } from '@/utils/verseCopy';

import { OtherTranslationsSheet } from './OtherTranslationsSheet';

import type { VerseAt } from './verseCopy/selectedVerses';
import type { AppLocale } from '@/utils/appLocale';
import type { BibleId } from '@/utils/bibles';
import type { BookText } from '@/utils/bibleText';

/**
 * THE READER'S DOOR INTO THE OTHER BIBLES' WORDS for the verses of a menu (one verse, or the ones chosen, gaps kept). The
 * verses stay chosen under the window, so closing it returns to them. They are kept in the order they were pressed and read
 * here in the Bible's. What is open is dropped when the book or the Bible
 * changes: its verses are no longer the ones on the page.
 */
export function useOtherTranslationsDoor({ bookId, bible, locale, text }: {
  bookId: string;
  bible: BibleId;
  locale: AppLocale;
  text: BookText | null;
}): { open: (verses: readonly VerseAt[]) => void; dialog: ReactNode } {
  const [opened, setOpened] = useState<VerseAt[] | null>(null);
  useEffect(() => { setOpened(null); }, [bookId, bible]);
  const open = useCallback((verses: readonly VerseAt[]) => setOpened(
    verses.map(({ chapter, verse }) => ({ chapter, verse })).sort((a, b) => a.chapter - b.chapter || a.verse - b.verse),
  ), []);
  const close = useCallback(() => setOpened(null), []);
  const dialog = opened ? (
    <OtherTranslationsSheet
      verses={opened}
      place={copiedPlace(getLocalizedAbbrev(bookId, locale), opened)}
      bookId={bookId}
      bible={bible}
      text={text}
      onClose={close}
    />
  ) : null;
  return { open, dialog };
}
