'use client';

import { CheckIcon, PlusIcon, SparklesIcon, XMarkIcon } from '@heroicons/react/20/solid';
import { useEffect, useRef, useState } from 'react';

import { BusyCircle } from '@/components/ui/BusyCircle';
import hover from '@/components/ui/HoverActions.module.css';
import { foundWordTone } from '@/utils/themeColors';
import { TOUCH_AREA } from '@/utils/touchTarget';
import { useTranslation } from '@locales/useTranslation';

import { changeFoundWords, type FoundWordsSearch } from './foundInBible';

import type { FoundVerses } from './useFoundVerses';
import type { VerseWordSense } from '../wordPick/useVerseWordSenses';

const FOCUS = 'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500';
const QUIET = `inline-flex h-8 items-center gap-1 rounded-lg px-1.5 font-semibold text-indigo-700 hover:bg-indigo-50 disabled:opacity-50 dark:text-indigo-300 dark:hover:bg-indigo-950/60 ${FOCUS}`;
/** Words as they are written, dictated or copied in one go: «наставлять, обличать», «Архипа́стир» with its stress. */
const wordsOfLine = (line: string): string[] => line.normalize('NFC').replace(/\u0301/g, '').toLocaleLowerCase().match(/\p{L}[\p{L}'’ʼ-]{0,39}/gu) ?? [];

type Near = NonNullable<FoundVerses['close']>[number];
/** The model's words in sight before «ещё N»: asked again and again it gives a dozen, and the verses would begin below them. */
const FEW = 6;

/**
 * ONE WORD OF THE SEARCH AND WHAT IS NEAR IT, over the list: how it is understood in its verse, its close words, and «+» after the
 * last of them (the owner, 2026-12-20: «я бы хотел сам иметь возможность добавлять слова»). Close words are offered by a model and
 * written by the person; none is searched until pressed, for a close word is found in every sense it has. «+» is the one place to
 * have more of them: a field for his own, and a button that asks the model once more, which takes nothing away. Only his own can be
 * removed for good: the others are the map's, for everyone.
 */
export function FoundWordGroup({ sense, at, close: offered, words }: {
  sense: VerseWordSense; at: number;
  /** The close words of every word searched: one near two of them stands by the first. */
  close: readonly Near[];
  words: FoundWordsSearch;
}) {
  const { t } = useTranslation();
  const { word, known, own, language } = sense;
  const [adding, setAdding] = useState(false);
  const [typed, setTyped] = useState('');
  const [said, setSaid] = useState<string[]>([]);
  /** Written before the whole Bible was here, which tells whether it has the word: taken when it is. */
  const [waits, setWaits] = useState(false);
  /** The words it had when the person asked for others: none new after the answer is said. */
  const [askedWith, setAskedWith] = useState<readonly string[] | null>(null);
  const group = useRef<HTMLDivElement | null>(null);
  const plus = useRef<HTMLButtonElement | null>(null);
  const tone = foundWordTone(at);
  const near = offered.filter((one) => one.of === word.term);
  const ownOf = (name: string) => own.filter((one) => one.word === name);
  // The person's own stand where he added them: after the model's.
  const inOrder = [...near.filter((one) => !ownOf(one.word).length), ...near.filter((one) => ownOf(one.word).length)];
  const [unfolded, setUnfolded] = useState(false);
  // What is searched and what is his is always in sight; one word is not worth a button of its own.
  const few = inOrder.filter(({ word: name }, n) => n < FEW || words.close.includes(name) || ownOf(name).length > 0);
  const chips = unfolded || inOrder.length - few.length < 2 ? inOrder : few;
  const names = near.map((one) => one.word);
  const nothingNew = askedWith !== null && !sense.asking && !sense.refused && names.every((name) => askedWith.includes(name));
  const search = (close: readonly string[]) => changeFoundWords({ close: [...new Set(close)] });
  /** The keyboard stays in the group when it was there: what it stood on goes away. */
  const backToPlus = () => { const on = document.activeElement; if (on === document.body || group.current?.contains(on)) plus.current?.focus({ preventScroll: true }); };
  const close = () => { setAdding(false); setTyped(''); setWaits(false); backToPlus(); };

  const add = () => {
    const { brings, addOwn } = sense;
    const written = wordsOfLine(typed);
    setWaits(!brings && written.length > 0);
    if (!brings || !addOwn || !written.length) return;
    const taken: string[] = [];
    const fresh: string[] = [];
    const left: { name: string; why: string }[] = [];
    new Set(written).forEach((name) => {
      const brought = brings(name, [...offered.map((one) => one.word), ...fresh]);
      if (brought.is === 'here') taken.push(brought.word);
      else if (brought.is === 'new') { taken.push(name); fresh.push(name); }
      // «и» of a dictated «живой и деятельный» joins the words; alone, it is answered.
      else if (brought.is !== 'short' || written.length === 1) left.push({ name, why: t(`bible.wordPick.near.${brought.is}`, { name, word: word.shown }) });
    });
    setSaid(left.map(({ why }) => why));
    setAskedWith(null);
    if (taken.length) search([...words.close, ...taken]);
    if (left.length) setTyped(left.map(({ name }) => name).join(' '));
    else close();
    // A word the device did not take is in the field again.
    void Promise.all(fresh.map((name) => addOwn(name).then(() => null, () => name))).then((all) => {
      const lost = all.filter((name) => name !== null);
      if (!lost.length) return;
      setTyped((now) => [...lost, now].join(' ').trim());
      setSaid((now) => [...now, t('bible.wordPick.near.failed')]);
      setAdding(true);
    });
  };
  const { brings } = sense;
  // eslint-disable-next-line react-hooks/exhaustive-deps -- once, when the Bible is here: what is written then is what is taken
  useEffect(() => { if (!waits || !brings) return; const soon = setTimeout(add, 0); return () => clearTimeout(soon); }, [waits, Boolean(brings)]);
  const askOnceMore = () => { setSaid([]); setAskedWith(names); setUnfolded(true); close(); sense.askAgain?.(); };
  const remove = (name: string) => {
    search(words.close.filter((one) => one !== name));
    backToPlus();
    sense.removeOwn(ownOf(name)).catch(() => setSaid([t('bible.wordPick.near.failed')]));
  };

  return (
    <div ref={group} className="space-y-1.5">
      <p className="flex items-baseline gap-1.5">
        <span aria-hidden="true" className={`h-2 w-2 shrink-0 rounded-full ${tone.dot}`} />
        <span lang={language}><span className="font-semibold text-gray-900 dark:text-gray-100">{word.shown}</span>{known?.sense ? <>: <span>{known.sense}</span></> : null}</span>
      </p>
      <div className="flex flex-wrap items-center gap-2">
        {chips.map(({ word: name, count }) => {
          const on = words.close.includes(name);
          const mine = ownOf(name).length > 0;
          return (
            <span key={name} className={`inline-flex h-7 items-center rounded-full border font-semibold text-gray-700 dark:text-gray-200 ${hover.row} ${tone.near} ${on ? 'bg-gray-100 dark:bg-gray-700' : 'border-dashed'}`}>
              <button type="button" aria-pressed={on} onClick={() => search(on ? words.close.filter((one) => one !== name) : [...words.close, name])}
                className={`relative inline-flex h-full items-center gap-1 rounded-full pl-2 after:absolute after:-inset-y-1 after:-left-1 after:right-0 ${mine ? 'pr-1' : 'pr-2'} ${FOCUS}`}>
                <span aria-hidden="true">{on ? '✓' : '+'}</span><span lang={language}>{name}</span><span className="tabular-nums text-gray-500 dark:text-gray-400">{count}</span>
              </button>
              {mine ? (
                <span className={hover.actions}>
                  <button type="button" onClick={() => remove(name)} aria-label={t('bible.wordPick.drop', { word: name })} title={t('bible.wordPick.drop', { word: name })}
                    className={`relative inline-flex h-7 w-6 items-center justify-center rounded-full text-gray-500 after:absolute after:-inset-y-1 after:-right-1 after:left-0 hover:text-gray-900 dark:text-gray-400 dark:hover:text-white ${FOCUS}`}>
                    <XMarkIcon className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>
                </span>
              ) : null}
            </span>
          );
        })}
        {chips.length < inOrder.length ? (
          <button type="button" aria-expanded={false} onClick={() => { setUnfolded(true); plus.current?.focus({ preventScroll: true }); }} className={`${TOUCH_AREA.short} ${QUIET} h-7`}>
            {t('bible.wordPick.near.more', { count: inOrder.length - chips.length })}
          </button>
        ) : null}
        <button ref={plus} type="button" aria-expanded={adding} onClick={() => (adding ? close() : setAdding(true))}
          aria-label={t('bible.wordPick.near.add', { word: word.shown })} title={t('bible.wordPick.near.add', { word: word.shown })}
          className={`${TOUCH_AREA.compact} inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-indigo-700 hover:bg-indigo-50 dark:text-indigo-300 dark:hover:bg-indigo-950/60 ${adding ? 'bg-indigo-100 dark:bg-indigo-900' : ''} ${FOCUS}`}>
          {/* Open, it is lit and does not turn into «×»: beside his own word that would read as removing it. */}
          <PlusIcon className="h-4 w-4" aria-hidden="true" />
        </button>
      </div>
      {adding ? (
        <div className="space-y-1">
          {sense.addOwn ? (
            <form onSubmit={(event) => { event.preventDefault(); add(); }} className="flex items-center gap-1">
              <input lang={language} value={typed} onChange={(event) => { setTyped(event.target.value); setSaid([]); setWaits(false); }} autoFocus
                onKeyDown={(event) => { if (event.key === 'Escape') { event.stopPropagation(); close(); } }}
                aria-label={t('bible.wordPick.near.own')} placeholder={t('bible.wordPick.near.own')} enterKeyHint="done" autoComplete="off" autoCapitalize="off"
                // 16px: a smaller field makes iOS zoom the page in on focus.
                className={`h-9 min-w-0 flex-1 rounded-lg border border-gray-300 bg-white px-2 text-base text-gray-900 placeholder:text-gray-400 dark:border-gray-600 dark:bg-gray-800 dark:text-white dark:placeholder:text-gray-500 ${FOCUS}`} />
              <button type="submit" disabled={!typed.trim()} aria-label={t('bible.wordPick.near.save')} title={t('bible.wordPick.near.save')}
                className={`inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-indigo-600 text-white hover:bg-indigo-700 disabled:opacity-40 ${FOCUS}`}>
                <CheckIcon className="h-5 w-5" aria-hidden="true" />
              </button>
            </form>
          ) : null}
          <button type="button" onClick={askOnceMore} disabled={!sense.askAgain || sense.asking} className={QUIET}>
            {sense.asking ? <BusyCircle /> : <SparklesIcon className="h-4 w-4" aria-hidden="true" />}{t('bible.wordPick.near.ask')}
          </button>
        </div>
      ) : null}
      <div role="status" className="space-y-1 empty:hidden">
        {waits ? <p className="motion-safe:animate-pulse">{t('bible.wordPick.near.waits')}</p> : null}
        {said.map((one) => <p key={one}>{one}</p>)}
        {nothingNew ? <p>{t('bible.wordPick.near.nothing')}</p> : null}
      </div>
    </div>
  );
}
