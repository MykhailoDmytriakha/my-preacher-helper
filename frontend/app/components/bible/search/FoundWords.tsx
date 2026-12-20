'use client';

import { PlusIcon, XMarkIcon } from '@heroicons/react/20/solid';
import { memo, useRef, useState } from 'react';

import { foundWordTone } from '@/utils/themeColors';
import { TOUCH_AREA } from '@/utils/touchTarget';
import { useTranslation } from '@locales/useTranslation';

import { changeFoundWords, type FoundWordsSearch } from './foundInBible';

import type { FoundOrder } from './foundOrder';
import type { FoundVerses } from './useFoundVerses';
import type { VerseWordSense } from '../wordPick/useVerseWordSenses';

const FOCUS = 'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500';
const CHIP = `inline-flex h-7 items-center gap-1 rounded-full px-2.5 text-[13px] font-semibold leading-none ${FOCUS}`;

/**
 * THE WORDS SEARCHED, in place of the list's title: each in its own colour, the one it is underlined with in the verses. With
 * several a press lets a word go; «+» opens the other words of the verse they came from. They take one line of the list, the
 * verses the rest (the owner, 2026-12-20, of the head that held a third of the column: «эта штука много места забирает»).
 */
export function FoundWordChips({ words }: { words: FoundWordsSearch }) {
  const { t } = useTranslation();
  const [adding, setAdding] = useState(false);
  const several = words.terms.length > 1;
  const row = useRef<HTMLDivElement | null>(null);
  // The button pressed goes away with its word: the keyboard stays among the words.
  const change = (terms: readonly string[]) => {
    changeFoundWords({ terms });
    requestAnimationFrame(() => { if (document.activeElement === document.body) row.current?.querySelector<HTMLElement>('button')?.focus({ preventScroll: true }); });
  };
  const shownOf = (term: string) => words.offered.find((word) => word.term === term)?.shown ?? term;
  const rest = words.offered.filter(({ term }) => !words.terms.includes(term));
  return (
    <div ref={row} data-found-words="" className="flex min-w-0 flex-1 flex-wrap items-center gap-1.5">
      {words.terms.map((term, at) => (several ? (
        <button key={term} type="button" onClick={() => change(words.terms.filter((one) => one !== term))}
          aria-label={t('bible.wordPick.drop', { word: shownOf(term) })} className={`${CHIP} pr-1.5 ${foundWordTone(at).chip}`}>
          {shownOf(term)}<XMarkIcon className="h-3.5 w-3.5 opacity-70" aria-hidden="true" />
        </button>
      ) : <span key={term} className={`${CHIP} ${foundWordTone(at).chip}`}>{shownOf(term)}</span>))}
      {rest.length ? (
        <button type="button" aria-expanded={adding} onClick={() => setAdding(!adding)} aria-label={t('bible.wordPick.addWord')} title={t('bible.wordPick.addWord')}
          className={`${TOUCH_AREA.compact} inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-indigo-700 hover:bg-indigo-50 dark:text-indigo-300 dark:hover:bg-indigo-950/60 ${FOCUS}`}>
          <PlusIcon className={`h-4 w-4 transition-transform motion-reduce:transition-none ${adding ? 'rotate-45' : ''}`} aria-hidden="true" />
        </button>
      ) : null}
      {adding ? rest.map(({ term, shown }) => (
        <button key={term} type="button" onClick={() => { setAdding(false); change([...words.terms, term]); }}
          aria-label={t('bible.wordPick.add', { word: shown })} className={`${CHIP} border border-gray-300 text-gray-700 hover:border-indigo-400 dark:border-gray-600 dark:text-gray-200`}>
          {shown}
        </button>
      )) : null}
    </div>
  );
}

/** By meaning, or as the Bible goes; and how many verses there are. */
export function FoundOrderRow({ by, count, onOrder }: { by: FoundOrder; count: number; onOrder: (by: FoundOrder) => void }) {
  const { t } = useTranslation();
  return (
    <div className="flex h-10 shrink-0 items-center justify-between gap-2 border-b border-gray-100 px-2.5 dark:border-gray-800">
      <div role="group" aria-label={t('bible.wordPick.order')} className="inline-flex rounded-lg bg-gray-100 p-0.5 dark:bg-gray-800">
        {(['meaning', 'books'] as const).map((one) => (
          <button key={one} type="button" aria-pressed={by === one} onClick={() => onOrder(one)}
            className={`${TOUCH_AREA.short} h-6 whitespace-nowrap rounded-md px-2 text-xs font-semibold ${FOCUS} ${by === one
              ? 'bg-white text-gray-900 shadow-sm dark:bg-gray-600 dark:text-white'
              : 'text-gray-600 hover:text-gray-900 dark:text-gray-300 dark:hover:text-white'}`}>
            {t(`bible.wordPick.orders.${one}`)}
          </button>
        ))}
      </div>
      <span className="shrink-0 text-xs font-semibold tabular-nums text-gray-500 dark:text-gray-400">{count}</span>
    </div>
  );
}

/**
 * What stands over the first verse and goes away with it when the list is scrolled: how each word is understood in its verse, the
 * order's own measure, with the close words it can be asked for too — none is searched until pressed, for a close word is found in
 * every sense it has («забота» of Colossians 4:13 brings the cares of this life).
 */
export const FoundWordsLead = memo(function FoundWordsLead({ words, senses, found, by }: {
  words: FoundWordsSearch; senses: readonly VerseWordSense[]; found: Pick<FoundVerses, 'close' | 'part' | 'together'>; by: FoundOrder;
  /** Drawn as it was: the person reads further down, and the list waits for him (`FoundPanel`). */
  still: boolean;
}) {
  const { t } = useTranslation();
  const { close = [], part, together } = found;
  const refused = senses.filter((sense) => sense.refused);
  const asking = senses.some((sense) => sense.asking);
  return (
    <div role="status" className="space-y-1.5 px-2.5 pb-1 pt-1 text-xs leading-snug text-gray-500 empty:hidden dark:text-gray-400">
      {senses.map(({ word, known }) => {
        const at = words.terms.indexOf(word.term);
        const near = close.filter((one) => one.of === word.term);
        if (!known) return null;
        return (
          <div key={word.term} className="space-y-1.5">
            <p className="flex items-baseline gap-1.5">
              <span aria-hidden="true" className={`h-2 w-2 shrink-0 rounded-full ${foundWordTone(at).dot}`} />
              <span><span className="sr-only">{word.shown}: </span>{known.sense}</span>
            </p>
            {near.length ? (
              <div className="flex flex-wrap gap-2">
                {near.map(({ word: name, count }) => {
                  const on = words.close.includes(name);
                  return (
                    <button key={name} type="button" aria-pressed={on} onClick={() => changeFoundWords({ close: on ? words.close.filter((one) => one !== name) : [...words.close, name] })}
                      className={`relative inline-flex h-7 items-center gap-1 rounded-full border after:absolute after:-inset-1 px-2 font-semibold text-gray-700 dark:text-gray-200 ${FOCUS} ${foundWordTone(at).near} ${on ? 'bg-gray-100 dark:bg-gray-700' : 'border-dashed'}`}>
                      <span aria-hidden="true">{on ? '✓' : '+'}</span>{name}<span className="tabular-nums text-gray-500 dark:text-gray-400">{count}</span>
                    </button>
                  );
                })}
              </div>
            ) : null}
          </div>
        );
      })}
      {asking ? <p className="motion-safe:animate-pulse">{t('bible.wordPick.asking')}</p> : null}
      {refused.length ? (
        <p>
          {t('bible.wordPick.refused', { words: refused.map(({ word }) => `«${word.shown}»`).join(', ') })}{' '}
          <button type="button" onClick={() => refused.forEach((sense) => sense.askAgain())} className={`inline-flex min-h-8 items-center rounded-lg px-1.5 font-semibold text-indigo-700 hover:bg-indigo-50 dark:text-indigo-300 dark:hover:bg-indigo-950/60 ${FOCUS}`}>{t('bible.wordPick.again')}</button>
        </p>
      ) : null}
      {by === 'meaning' && together !== undefined && !part ? <p>{t(together ? 'bible.wordPick.togetherFirst' : 'bible.wordPick.togetherNone', { count: together })}</p> : null}
      {part ? <p>{part.loading ? t('bible.search.stillLoading', { done: part.done, total: part.total }) : t('bible.search.onlySaved')}</p> : null}
    </div>
  );
}, (_, next) => next.still);
