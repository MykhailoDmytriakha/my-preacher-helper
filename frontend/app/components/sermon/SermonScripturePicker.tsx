'use client';

import { BookOpenIcon } from '@heroicons/react/24/outline';
import { useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';

import { BookNavigator } from '@/components/bible/BiblePicker';
import { readTranslation } from '@/components/bible/translation';
import { copyNamesOf } from '@/components/bible/verseCopy/useVerseCopy';
import { useRoomyHeader } from '@/hooks/useWideViewport';
import { resolveAppLocale } from '@/utils/appLocale';
import { referenceForSearchPlace, type BibleSearchPlace } from '@/utils/bibleSearch/place';
import { fetchBookText } from '@/utils/bibleText';
import { passagesIn, versesHeldIn } from '@/utils/scriptureReferenceNumbering';
import { copiedPassageLine, passageCopyText } from '@/utils/verseCopy';
import { useTranslation } from '@locales/useTranslation';

import type { BibleId } from '@/utils/bibles';

export function SermonScripturePicker({ disabled, onPick }: { disabled: boolean; onPick: (verse: string) => void }) {
  const { t, language } = useTranslation();
  const locale = resolveAppLocale(language);
  const wide = useRoomyHeader();
  const trigger = useRef<HTMLButtonElement>(null);
  const selection = useRef<symbol | null>(null);
  const [bible, setBible] = useState<BibleId | null>(null);
  const [pending, setPending] = useState(false);

  useEffect(() => () => { selection.current = null; }, []);

  const close = () => {
    selection.current = null;
    setPending(false);
    setBible(null);
  };

  const pick = async (book: string, place: BibleSearchPlace) => {
    if (!bible || disabled) return;
    const reference = referenceForSearchPlace(bible, book, place);
    const [passage] = passagesIn(reference, bible);
    if (!passage) return;
    const request = Symbol();
    selection.current = request;
    setPending(true);
    const names = copyNamesOf(bible, book, language, t);
    const line = copiedPassageLine(passage, names);
    const bookText = await fetchBookText(book, bible).catch(() => null);
    if (selection.current !== request) return;

    const verses = versesHeldIn(reference, bible);
    const complete = bookText && verses.length > 0
      && verses.every(({ chapter, verse }) => typeof bookText.chapters[chapter - 1]?.[verse - 1] === 'string');
    const quote = complete ? passageCopyText(bookText.chapters, passage, names, line) : '';
    if (quote) {
      onPick(quote);
    } else {
      onPick(line);
      toast.info(t('addSermon.referenceOnly'));
    }
    close();
  };

  return <>
    <button
      ref={trigger}
      type="button"
      aria-haspopup="dialog"
      aria-expanded={bible !== null}
      disabled={disabled}
      onClick={(event) => {
        // Touch browsers can leave the previous text field focused when a button is tapped.
        event.currentTarget.focus({ preventScroll: true });
        setBible(readTranslation(locale));
      }}
      className="mt-1 inline-flex min-h-11 max-w-full items-center gap-2 rounded-lg px-2 text-left text-sm font-medium text-blue-700 hover:bg-blue-50 disabled:opacity-50 dark:text-blue-300 dark:hover:bg-blue-950/40"
    >
      <BookOpenIcon className="h-4 w-4 shrink-0" aria-hidden="true" />
      {t('addSermon.chooseFromBible')}
    </button>
    {bible && <BookNavigator
      start="books" bookId="Genesis" bible={bible} currentChapter={1} currentVerse={1} text={null}
      locale={locale} wide={wide} anchorRef={trigger} choosing="verse" centered layerClassName="z-[140]"
      actionLabel={t('addSermon.usePassage')} autoFocusSearch={false} selectionPending={pending} onClose={close}
      onOpen={(book, place) => { void pick(book, place); }}
    />}
  </>;
}
