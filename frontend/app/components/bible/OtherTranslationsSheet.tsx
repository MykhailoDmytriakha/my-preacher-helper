'use client';

import { useId, useMemo } from 'react';

import { BIBLE_IDS, BIBLES, type BibleId } from '@/utils/bibles';
import { verseWords, type BookText } from '@/utils/bibleText';
import { versesThere } from '@/utils/scriptureReferenceNumbering';
import { copiedPlace, verseCopyText } from '@/utils/verseCopy';
import { useTranslation } from '@locales/useTranslation';

import { CopyVerseButton } from './CopyVerseButton';
import { ReaderSheet, SheetCloseButton } from './ReaderSheet';
import { useOtherTexts } from './useOtherBibleTexts';
import { copyNamesOf } from './verseCopy/useVerseCopy';

import type { VerseAt } from './verseCopy/selectedVerses';

/*
 * THE SAME PLACE IN THE OTHER BIBLES (the owner, 2026-12-19: a preacher compares wording while preparing, and copies from it).
 * The verses of the menu — one, or the ones chosen, gaps kept — each Bible but the one read gives as it numbers them
 * (`versesThere`: Synodal Ps 22:1 is Ps 23:1 in the King James), under its own name and place, with a sign that copies
 * that Bible's quote. The texts come through the hook of the window of marks elsewhere (`useOtherTexts`).
 */
type Place = { chapter: number; verse: number };

const wordsAt = (text: BookText, { chapter, verse }: Place) => verseWords(text.chapters[chapter - 1]?.[verse - 1] ?? '');

/** The verses' words in one Bible, each under its number when there are several — with its chapter when they cross one. */
function Verses({ verses, text }: { verses: readonly Place[]; text: BookText }) {
  const several = verses.length > 1;
  const across = new Set(verses.map((one) => one.chapter)).size > 1;
  return verses.map((one, index) => (
    <span key={`${one.chapter}:${one.verse}`}>
      {index > 0 ? ' ' : null}
      {several ? <sup className="mr-0.5 font-sans text-xs text-gray-500 dark:text-gray-400">{across ? `${one.chapter}:${one.verse}` : one.verse}</sup> : null}
      {wordsAt(text, one)}
    </span>
  ));
}

export function OtherTranslationsSheet({ verses, place, bookId, bible, text, onClose }: {
  verses: readonly VerseAt[];
  /** The place as the menu names it, in the interface's language. */
  place: string;
  bookId: string;
  bible: BibleId;
  /** The book of the Bible being read: the verses' own words under the title. */
  text: BookText | null;
  onClose: () => void;
}) {
  const { t, language } = useTranslation();
  const titleId = useId();
  const sections = useMemo(() => BIBLE_IDS.filter((id) => id !== bible).map((id) => ({
    id,
    verses: versesThere(id, bible, verses.map((one) => ({ book: bookId, chapter: one.chapter, verse: one.verse }))),
  })).filter((section) => section.verses.length > 0), [bible, bookId, verses]);
  const texts = useOtherTexts(bookId, sections.map((section) => section.id));

  return (
    <ReaderSheet titleId={titleId} onClose={onClose} grow>
      <div className="flex shrink-0 items-center justify-between gap-2">
        <h2 id={titleId} className="text-lg font-bold text-gray-900 dark:text-white">{t('bible.otherTranslations.title', { place })}</h2>
        <SheetCloseButton onClose={onClose} />
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto">
        {/* Six lines at the most: a long passage is read in the reader under the window, which is opened for the others. */}
        {text ? (
          <p lang={BIBLES[bible].language} className="line-clamp-6 font-serif text-[15px] leading-snug text-gray-600 dark:text-gray-400">
            <Verses verses={verses} text={text} />
          </p>
        ) : null}
        {sections.map(({ id, verses: there }) => {
          const other = texts.get(id);
          const names = copyNamesOf(id, bookId, language, t);
          const placeThere = copiedPlace(names.book, there);
          return (
            <section key={id} data-testid={`translation-${id}`} className="mt-3 border-t border-gray-100 pt-3 dark:border-gray-800">
              <h3 className="text-xs font-bold uppercase tracking-wide text-gray-500 dark:text-gray-400">
                {t(`bible.translations.${id}.name`)} · <span className="normal-case">{placeThere}</span>
              </h3>
              {other === 'failed' ? (
                <p className="mt-1.5 text-sm text-gray-600 dark:text-gray-300">{t('bible.placeTextFailed')}</p>
              ) : (
                <p lang={BIBLES[id].language} className="mt-1.5 min-h-[1.65em] font-serif text-lg leading-[1.65] text-gray-800 dark:text-gray-100">
                  {other
                    ? (
                      <>
                        <Verses verses={there} text={other} />
                        <CopyVerseButton
                          text={verseCopyText(there.map((one) => ({ chapter: one.chapter, verse: one.verse, words: wordsAt(other, one) })), 'quote', names, (chapter) => other.chapters[chapter - 1]?.length)}
                          place={placeThere}
                        />
                      </>
                    )
                    : <span aria-hidden="true" className="inline-block h-4 w-3/4 animate-pulse rounded bg-gray-200 align-middle dark:bg-gray-700" />}
                </p>
              )}
            </section>
          );
        })}
      </div>
    </ReaderSheet>
  );
}
