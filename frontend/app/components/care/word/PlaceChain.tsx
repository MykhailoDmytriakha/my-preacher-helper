'use client';

import { Copy, Link2 } from 'lucide-react';
import { toast } from 'sonner';

import { openedPlaceWords } from '@/components/bible/PlaceCard';
import { copyNamesOf } from '@/components/bible/verseCopy/useVerseCopy';
import { BIBLES, type BibleId } from '@/utils/bibles';
import { copyPlainText } from '@/utils/clipboard';
import { chainLabelParts } from '@/utils/occasionChain';
import { placeShown } from '@/utils/placeText';
import { verseCopyText } from '@/utils/verseCopy';
import { useTranslation } from '@locales/useTranslation';

import type { AppLocale } from '@/utils/appLocale';
import type { BookText } from '@/utils/bibleText';
import type { ScriptureRefShape } from '@/utils/scriptureReference';

export type ChainPlace = ScriptureRefShape & { bible: BibleId; chapter: number };
type Reading = { bible: BibleId; locale: AppLocale; texts: ReadonlyMap<string, BookText>; refused: ReadonlySet<string> };

/**
 * A CHAIN OF PLACES ON A SCREEN — the owner's pick from the boards (2026-11-28, canvas AFZzz8N2WU9x1dCxejVsue,
 * variant 6): its label is the chain sign and its places' names, the first two and «… ещё N» when it is long
 * (`chainLabelParts`); opened, it is a path — a numbered circle per place, a line down to the next, the
 * place's name and its words, «open the place» for its verse window. «Copy» gives every place as the app
 * copies a verse — «Евр 9:27: "…"» — one under another. The word for the occasion's lines and its topic
 * page draw a chain only through these pieces.
 */

/** The chain's label: its sign and its names as `chainLabelParts` cuts them — or every name (`full`, the topic page). */
export function PlaceChainLabel({ names, full = false }: { names: readonly string[]; full?: boolean }) {
  const { t } = useTranslation();
  const { shown, more } = full ? { shown: names.join('; '), more: 0 } : chainLabelParts(names);
  return (
    <>
      <Link2 className="mr-1.5 mt-0.5 h-4 w-4 shrink-0" strokeWidth={2} aria-hidden="true" />
      <span className="sr-only">{t('careWord.chain.sign')} </span>
      <span>{more ? t('careWord.chain.more', { shown, count: more }) : shown}</span>
    </>
  );
}

/** The chain as a path of steps, each place with its words, read in `reading.bible`. */
export function PlaceChainSteps({ places, reading, onOpen }: { places: readonly ChainPlace[]; reading: Reading; onOpen: (place: ChainPlace) => void }) {
  const { t } = useTranslation();
  return (
    <ol className="mt-3">
      {places.map((place, index) => {
        const shown = placeShown(place, reading.bible, { text: reading.texts.get(place.book), locale: reading.locale });
        const words = openedPlaceWords(shown.verses);
        const more = index < places.length - 1;
        return (
          <li key={`${index}:${shown.name}`} className="grid grid-cols-[28px_minmax(0,1fr)] gap-x-3">
            <div className="flex flex-col items-center" aria-hidden="true">
              <span className="flex h-[26px] w-[26px] items-center justify-center rounded-full bg-emerald-700 text-xs font-bold text-white dark:bg-emerald-600">{index + 1}</span>
              {more && <span className="my-1 min-h-4 w-0.5 flex-1 bg-emerald-200 dark:bg-emerald-800" />}
            </div>
            <div className={more ? 'pb-4' : ''}>
              <div className="flex items-baseline justify-between gap-3">
                <span className="text-sm font-bold text-emerald-700 dark:text-emerald-300">{shown.name}</span>
                <button
                  type="button"
                  onClick={() => onOpen(place)}
                  className="-my-3 inline-flex min-h-11 shrink-0 items-center text-xs font-semibold text-gray-500 hover:text-gray-800 dark:text-gray-400 dark:hover:text-gray-100"
                >
                  {t('careWord.lines.open')}
                  <span className="sr-only"> {shown.name}</span>
                </button>
              </div>
              <p lang={words ? BIBLES[reading.bible].language : undefined} className="mt-1 font-serif text-[17px] leading-relaxed text-gray-800 dark:text-gray-200">
                {words ? `"${words}"` : (
                  <span className="font-sans text-sm text-gray-500 dark:text-gray-400">
                    {t(reading.refused.has(place.book) ? 'bible.placeTextFailed' : 'careWord.textLoading')}
                  </span>
                )}
              </p>
            </div>
          </li>
        );
      })}
    </ol>
  );
}

/** Every place of the chain as the app copies a verse, one under another; null while a text is still on its way. */
export function chainCopyText(places: readonly ChainPlace[], reading: Reading, names: (book: string) => ReturnType<typeof copyNamesOf>): string | null {
  const lines: string[] = [];
  for (const place of places) {
    const text = reading.texts.get(place.book);
    const verses = placeShown(place, reading.bible, { text, locale: reading.locale }).verses;
    if (!verses.length) return null;
    // The chapter lengths, as the reader's copy has them: a passage across a chapter's end reads on, with no «…».
    lines.push(verseCopyText(verses, 'quote', names(place.book), (chapter) => text?.chapters[chapter - 1]?.length));
  }
  return lines.join('\n');
}

/** «Copy» for a chain: enabled once every text has come, said in a toast when done. */
export function PlaceChainCopy({ places, reading }: { places: readonly ChainPlace[]; reading: Reading }) {
  const { t, language } = useTranslation();
  const text = chainCopyText(places, reading, (book) => copyNamesOf(reading.bible, book, language, t));
  return (
    <button
      type="button"
      disabled={!text}
      onClick={() => {
        if (!text) return;
        copyPlainText(text).then(() => toast.success(t('careWord.chain.copied')), () => toast.error(t('careWord.chain.copyFailed')));
      }}
      className="inline-flex min-h-11 items-center gap-1.5 text-sm font-semibold text-emerald-700 hover:text-emerald-800 disabled:opacity-50 dark:text-emerald-300 dark:hover:text-emerald-200"
    >
      <Copy className="h-4 w-4" strokeWidth={2} aria-hidden="true" />
      {t('careWord.chain.copy')}
    </button>
  );
}
