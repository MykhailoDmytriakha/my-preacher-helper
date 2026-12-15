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
import { formatScriptureReference } from '@/utils/scriptureReference';
import { passagesIn } from '@/utils/scriptureReferenceNumbering';
import { useTranslation } from '@locales/useTranslation';

import type { BibleId } from '@/utils/bibles';
import type { Dispatch, SetStateAction } from 'react';

/** The place last put into a verse field, in the Bible it was read in, with the text it put. */
export type PutPlace = { bookId: string; place: BibleSearchPlace; bible: BibleId; text: string; name: string };
/** Held by a field whose picker moves in its tree (a note's verse field draws it in two places): the place outlives the move. */
export type PutPlaceMemory = [PutPlace | null, Dispatch<SetStateAction<PutPlace | null>>];

/**
 * «Выбрать из Библии» under a sermon's verse. After a place was put in, and while the field still holds exactly what was put
 * in, the button says «Сменить место · Притчи 21:13» and opens that chapter with the place chosen (the owner's board,
 * 2026-12-14): a neighbour is one press away. Typed over, the field is the person's again and the button chooses anew.
 * Only a place inside one chapter, and only in the Bible it was read in: a run over chapters has no chapter to show it in,
 * and another Bible numbers its verses its own way (Codex review, 2026-12-14).
 */
export function SermonScripturePicker({ disabled, onPick, current, memory }: {
  disabled: boolean;
  onPick: (verse: string, retry?: PassageSelection) => void;
  /** What the verse field holds now. */
  current?: string;
  /** The place put in, held by the field when the picker moves in its tree. */
  memory?: PutPlaceMemory;
}) {
  const { t, language } = useTranslation();
  const locale = resolveAppLocale(language);
  const wide = useRoomyHeader();
  const trigger = useRef<HTMLButtonElement>(null);
  const selection = useRef<symbol | null>(null);
  const [bible, setBible] = useState<BibleId | null>(null);
  const [pending, setPending] = useState(false);
  // Where this opening starts, decided at the press: the Bible read then, not the one the button was drawn for.
  const [startAt, setStartAt] = useState<{ bookId: string; place: BibleSearchPlace } | null>(null);
  // The place last put in and the text it put: the button changes it while the field still holds that text.
  const own = useState<PutPlace | null>(null);
  const [put, setPut] = memory ?? own;
  const changeable = (reading: BibleId) => (put && current !== undefined && current === put.text
    && put.place.endChapter === undefined && put.place.toChapter === undefined && reading === put.bible ? put : null);
  const again = changeable(readTranslation(locale));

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
    setPut({ bookId: book, place, bible, text: quote.text, name: formatScriptureReference(reference, { locale, bible, style: 'long' }).replace(/(\d)-(?=\d)/g, '$1–') });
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
        const reading = readTranslation(locale);
        const place = changeable(reading);
        setStartAt(place ? { bookId: place.bookId, place: place.place } : null);
        setBible(reading);
      }}
      className="mt-1 inline-flex min-h-11 max-w-full items-center gap-2 rounded-lg px-2 text-left text-sm font-medium text-blue-700 hover:bg-blue-50 disabled:opacity-50 dark:text-blue-300 dark:hover:bg-blue-950/40"
    >
      <BookOpenIcon className="h-4 w-4 shrink-0" aria-hidden="true" />
      {again ? t('addSermon.changePlace', { place: again.name }) : t('addSermon.chooseFromBible')}
    </button>
    {bible && <BookNavigator
      start="books" bookId="Genesis" bible={bible} currentChapter={1} currentVerse={1} text={null}
      locale={locale} wide={wide} anchorRef={trigger} choosing="verse" centered layerClassName="z-[140]"
      actionLabel={t('addSermon.usePassage')} autoFocusSearch={false} selectionPending={pending} onClose={close}
      startPlace={startAt}
      onOpen={(book, place) => { void pick(book, place); }}
    />}
  </>;
}
