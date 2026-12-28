'use client';

import { CheckIcon, ChevronDownIcon, PlusIcon } from '@heroicons/react/20/solid';
import { useState } from 'react';

import { BusyCircle } from '@/components/ui/BusyCircle';
import { HelpMark } from '@/components/ui/HelpMark';
import { TOUCH_AREA } from '@/utils/touchTarget';
import { useTranslation } from '@locales/useTranslation';

import { openInPlace } from './openInPlace';

import type { Intent, ModelRow } from './searchModel';

type Map = Extract<ModelRow, { type: 'map' }>;
type Idea = Map['ideas'][number];
type Props = { row: Map; touch: boolean; textLang: string; onRun: (intent: Intent) => void };

const FOCUS = 'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500';
/** So many words of an idea are named while its map is folded: those that found the most. */
const NAMED = 4;
const byCount = (words: Idea['words']) => [...words].sort((a, b) => Number(b.own) - Number(a.own) || b.shown - a.shown || b.count - a.count);

/** One idea unfolded: every word a chip, pressed out of the search and back into it, and a field for his own. */
function IdeaWords({ idea, touch, textLang, onRun }: Omit<Props, 'row'> & { idea: Idea }) {
  const { t } = useTranslation();
  const [adding, setAdding] = useState(false);
  const [typed, setTyped] = useState('');
  const height = touch ? 'h-9' : 'h-7';
  const add = () => {
    const word = typed.trim().toLocaleLowerCase();
    if (!word) return;
    onRun({ kind: 'mapWord', idea: idea.name, word, is: 'own' });
    setTyped('');
    setAdding(false);
  };
  return (
    <div>
      <p className="text-[13px] font-semibold text-gray-900 dark:text-gray-100">{idea.name}{idea.sense ? <span className="font-normal text-gray-500 dark:text-gray-400"> · {idea.sense}</span> : null}</p>
      <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
        {byCount(idea.words).map(({ word, out, count }) => (
          <button key={word} type="button" aria-pressed={!out} onClick={() => onRun({ kind: 'mapWord', idea: idea.name, word, is: out ? 'in' : 'out' })}
            className={`inline-flex items-center gap-1 rounded-full border px-2.5 text-[13px] ${height} ${FOCUS} ${out
              ? 'border-dashed border-gray-300 text-gray-500 line-through dark:border-gray-600 dark:text-gray-400'
              : 'border-gray-300 bg-gray-50 font-medium text-gray-800 dark:border-gray-600 dark:bg-gray-800 dark:text-gray-100'}`}>
            <span lang={textLang}>{word}</span>
            {count && !out ? <span className="tabular-nums text-gray-500 dark:text-gray-400">{count}</span> : null}
          </button>
        ))}
        {adding ? (
          <form onSubmit={(event) => { event.preventDefault(); add(); }} className="flex items-center gap-1">
            <input lang={textLang} value={typed} autoFocus onChange={(event) => setTyped(event.target.value)}
              onKeyDown={(event) => { event.stopPropagation(); if (event.key === 'Escape') { setTyped(''); setAdding(false); } }}
              aria-label={t('bible.wordPick.near.own')} placeholder={t('bible.wordPick.near.own')} enterKeyHint="done" autoComplete="off" autoCapitalize="off"
              // 16px: a smaller field makes iOS zoom the page in on focus.
              className={`h-9 w-40 rounded-lg border border-gray-300 bg-white px-2 text-base text-gray-900 placeholder:text-gray-400 dark:border-gray-600 dark:bg-gray-800 dark:text-white dark:placeholder:text-gray-500 ${FOCUS}`} />
            <button type="submit" disabled={!typed.trim()} aria-label={t('bible.wordPick.near.save')}
              className={`inline-flex h-9 w-9 items-center justify-center rounded-lg bg-indigo-600 text-white hover:bg-indigo-700 disabled:opacity-40 ${FOCUS}`}>
              <CheckIcon className="h-5 w-5" aria-hidden="true" />
            </button>
          </form>
        ) : (
          <button type="button" onClick={() => setAdding(true)} aria-label={t('bible.search.meaning.addWord', { idea: idea.name })} title={t('bible.search.meaning.addWord', { idea: idea.name })}
            className={`${TOUCH_AREA.compact} inline-flex h-7 w-7 items-center justify-center rounded-full text-indigo-700 hover:bg-indigo-50 dark:text-indigo-300 dark:hover:bg-indigo-950/60 ${FOCUS}`}>
            <PlusIcon className="h-4 w-4" aria-hidden="true" />
          </button>
        )}
      </div>
    </div>
  );
}

/**
 * THE WORDS A THOUGHT IS SEARCHED BY (the owner, 2026-12-25: «есть как бы граф похожих слов или мыслей»). Folded, a line for each idea,
 * so the verses stand near; unfolded, every word can be put out of the search or joined by his own; under them more words are asked for. Then the
 * circles of the search, each to be seen whole.
 */
export function ThoughtMap({ row, touch, textLang, onRun }: Props) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  return (
    <div data-thought-map="" className="border-b border-gray-100 px-4 pb-3 dark:border-gray-800">
      {row.ideas.length ? (
        <button type="button" aria-expanded={open} onClick={(event) => {
            const map = event.currentTarget.closest('[data-thought-map]');
            openInPlace(map?.parentElement ?? null, () => setOpen(!open), { pressed: map });
          }}
          className={`-mx-1 flex w-full items-start gap-2 rounded-lg px-1 py-1 text-left hover:bg-gray-50 dark:hover:bg-gray-800/60 ${FOCUS}`}>
          <span className="min-w-0 flex-1 text-[13px] leading-relaxed text-gray-600 dark:text-gray-300">
            {open ? <span className="text-gray-500 dark:text-gray-400">{t('bible.search.meaning.wordsMap')}</span> : row.ideas.map((idea) => {
              const used = byCount(idea.words.filter(({ out }) => !out));
              const rest = used.length - NAMED;
              return (
                <span key={idea.name} className="block">
                  <span className="font-semibold text-gray-900 dark:text-gray-100">{idea.name}:</span>{' '}
                  <span lang={textLang}>{used.slice(0, NAMED).map(({ word }) => word).join(', ')}</span>{rest > 0 ? ` +${rest}` : ''}
                </span>
              );
            })}
          </span>
          <ChevronDownIcon className={`mt-0.5 h-5 w-5 shrink-0 text-gray-400 transition-transform motion-reduce:transition-none ${open ? 'rotate-180' : ''}`} aria-hidden="true" />
        </button>
      ) : null}
      {open ? <div className="mt-2 space-y-3">{row.ideas.map((idea) => <IdeaWords key={idea.name} idea={idea} touch={touch} textLang={textLang} onRun={onRun} />)}</div> : null}
      {row.more ? (
        <div className="mt-1.5 flex flex-wrap items-center gap-x-1 gap-y-1">
          <button type="button" disabled={row.more.disabled} aria-busy={row.more.busy} onClick={() => onRun({ kind: 'findMore' })}
            className={`-ml-2 inline-flex items-center gap-1.5 rounded-lg px-2 text-[13px] font-semibold text-indigo-700 hover:bg-indigo-50 dark:text-indigo-300 dark:hover:bg-indigo-500/15 ${row.more.busy ? '' : 'disabled:opacity-50'} ${touch ? 'h-11' : 'h-8'} ${FOCUS}`}>
            {row.more.busy ? <BusyCircle /> : <PlusIcon className="h-4 w-4" aria-hidden="true" />}
            {t('bible.search.meaning.findMore')}
          </button>
          <HelpMark label={t('bible.search.meaning.whatIs', { name: t('bible.search.meaning.findMore') })} text={t('bible.search.meaning.findMoreHelp')} />
          <p role="status" className="min-w-0 text-[13px] text-gray-500 empty:hidden dark:text-gray-400">{row.more.note}</p>
        </div>
      ) : null}
      {row.circles.length > 1 || row.circle || row.verses.size > (row.circles[0]?.count ?? row.verses.size) ? (
        <div role="group" aria-label={t('bible.search.meaning.lists')} className="mt-2.5 flex flex-wrap items-center gap-1.5">
          {[{ circle: null, count: row.verses.size }, ...row.circles].map(({ circle, count }) => (
            <button key={circle ?? 'all'} type="button" aria-pressed={row.circle === circle} onClick={() => onRun({ kind: 'circle', circle })}
              className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-full px-3 text-[13px] font-semibold ${touch ? 'h-9' : 'h-7'} ${FOCUS} ${row.circle === circle
                ? 'bg-indigo-600 text-white dark:bg-indigo-500'
                : 'bg-gray-100 text-gray-700 hover:bg-gray-200 dark:bg-gray-800 dark:text-gray-200 dark:hover:bg-gray-700'}`}>
              {t(`bible.search.meaning.circles.${circle ?? 'all'}`)}
              <span className={`tabular-nums ${row.circle === circle ? 'text-indigo-100' : 'text-gray-500 dark:text-gray-400'}`}>{count}</span>
            </button>
          ))}
          <HelpMark label={t('bible.search.meaning.whatIs', { name: t('bible.search.meaning.lists') })} text={<span className="block space-y-1">{row.circles.map(({ circle }) => <span key={circle} className="block"><b>{t(`bible.search.meaning.circles.${circle}`)}</b> — {t(`bible.search.meaning.circlesHelp.${circle}`)}</span>)}</span>} />
        </div>
      ) : null}
    </div>
  );
}

/** Under the last verse: more of them, a hundred with near words read at a press; those that say the thought stand right above it. */
export function ReadMoreRow({ row, touch, onRun }: { row: Extract<ModelRow, { type: 'readMore' }>; touch: boolean; onRun: (intent: Intent) => void }) {
  const { t } = useTranslation();
  const { run, all } = row;
  const button = `inline-flex shrink-0 items-center gap-2 rounded-lg border border-gray-300 px-3 text-sm font-semibold text-gray-800 hover:bg-gray-50 dark:border-gray-600 dark:text-gray-100 dark:hover:bg-gray-800 ${touch ? 'h-11' : 'h-9'} ${FOCUS}`;
  return (
    <div data-read-more="" className="space-y-2 border-t border-gray-100 px-4 py-3 dark:border-gray-800">
      <p role="status" className="text-[13px] font-medium text-gray-900 empty:hidden dark:text-gray-100">{row.note}</p>
      {run ? (
        <>
          <p className="text-[13px] text-gray-500 dark:text-gray-400">{row.text}</p>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5">
            <span className="inline-flex items-center gap-1">
              <button type="button" disabled={row.disabled} aria-busy={row.busy} onClick={() => onRun(run)} className={`${button} ${row.busy ? '' : 'disabled:opacity-50'}`}>
                {row.busy ? <BusyCircle className="h-4 w-4 text-indigo-600 dark:text-indigo-300" /> : null}
                {row.label}
              </button>
              <HelpMark label={t('bible.search.meaning.whatIs', { name: row.label })} text={t('bible.search.meaning.readMoreHelp')} />
            </span>
            {all ? (
              <span className="inline-flex items-center gap-1">
                <button type="button" aria-expanded={all.open} onClick={() => onRun(all.run)} className={button}>{all.label}</button>
                <HelpMark label={t('bible.search.meaning.whatIs', { name: all.label })} text={t('bible.search.meaning.showUnreadHelp')} />
              </span>
            ) : null}
          </div>
        </>
      ) : null}
    </div>
  );
}
