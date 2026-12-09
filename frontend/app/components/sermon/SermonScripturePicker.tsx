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
import { quotePassage, type PassageSelection } from '@/utils/passageQuote';
import { passagesIn } from '@/utils/scriptureReferenceNumbering';
import { useTranslation } from '@locales/useTranslation';

import type { BibleId } from '@/utils/bibles';

export function SermonScripturePicker({ disabled, onPick }: { disabled: boolean; onPick: (verse: string, retry?: PassageSelection) => void }) {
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
    if (!passagesIn(reference, bible).length) return;
    const request = Symbol();
    selection.current = request;
    setPending(true);
    const quote = await quotePassage(reference, bible, copyNamesOf(bible, book, language, t));
    if (selection.current !== request || !quote) return;

    if (quote.quoted) onPick(quote.text);
    else {
      onPick(quote.text, { reference, bible });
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
