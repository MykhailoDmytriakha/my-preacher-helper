'use client';

import { Loader2, Sparkles } from 'lucide-react';
import Link from 'next/link';

import { piecesOfText } from '@/utils/bibleSearch/words';
import { buildChipClasses } from '@/utils/chipClasses';
import { useTranslation } from '@locales/useTranslation';

import type { MeaningState, OccasionTopic } from '@/hooks/useOccasionSearch';

/**
 * The pieces the word for the occasion's search draws wherever it is used — the index page and the Bible's
 * "to the word for the occasion" window: a topic's chip, the typed line with the words that found something
 * marked, and "find by meaning" with what it answered.
 */

/** A topic's name with its marks: found by meaning, the pastor's own. */
export function OccasionTopicLabel({ topic, byMeaning = false }: { topic: OccasionTopic; byMeaning?: boolean }) {
  const { t } = useTranslation();
  return (
    <>
      {byMeaning && <Sparkles className="h-3.5 w-3.5 shrink-0 text-emerald-600 dark:text-emerald-400" strokeWidth={2} aria-label={t('careWord.meaning.mark')} />}
      <span>{topic.name}</span>
      {topic.kind === 'own' && <span className="text-[11px] font-semibold text-emerald-700 dark:text-emerald-300">{t('careWord.ownMark')}</span>}
    </>
  );
}

export function OccasionTopicChip({ topic, byMeaning = false }: { topic: OccasionTopic; byMeaning?: boolean }) {
  return (
    <Link href={`/care/word/${topic.id}`} className={buildChipClasses({ tone: 'neutral', size: 'lg', interactive: true })}>
      <OccasionTopicLabel topic={topic} byMeaning={byMeaning} />
      {topic.count !== null && <span className="text-xs text-gray-500 dark:text-gray-400">{topic.count}</span>}
    </Link>
  );
}

/** The typed line again, its words that found a topic marked — so a situation shows what answered it. */
export function OccasionWordsLine({ typed, words, found }: { typed: string; words: readonly string[]; found: ReadonlySet<string> }) {
  const { t } = useTranslation();
  const searching = new Set(words);
  return (
    <p className="text-sm text-gray-500 dark:text-gray-400" data-testid="word-for-occasion-words">
      <span className="mr-1.5">{t('careWord.byWords')}</span>
      {piecesOfText(typed.trim()).map((piece, index) => (
        piece.word && found.has(piece.word)
          ? <mark key={index} className="rounded bg-emerald-50 px-0.5 font-semibold text-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-200">{piece.text}</mark>
          : <span key={index} className={piece.word && searching.has(piece.word) ? 'text-gray-700 dark:text-gray-300' : undefined}>{piece.text}</span>
      ))}
    </p>
  );
}

/** "Find by meaning": one quiet action under the results, and what it answered. */
export function OccasionMeaningRow({ asked, onAsk }: { asked: MeaningState | null; onAsk: () => void }) {
  const { t } = useTranslation();
  const asking = asked?.status === 'asking';
  return (
    <div className="mt-5 rounded-2xl border border-gray-200 px-4 py-3 dark:border-gray-800">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <button
          type="button"
          onClick={onAsk}
          disabled={asking}
          className="inline-flex min-h-11 items-center gap-2 rounded-full border border-emerald-700 px-[18px] text-sm font-bold text-emerald-700 transition hover:bg-emerald-50 disabled:opacity-60 dark:border-emerald-500 dark:text-emerald-300 dark:hover:bg-emerald-950/40"
        >
          {asking
            ? <Loader2 className="h-4 w-4 animate-spin" strokeWidth={2} aria-hidden="true" />
            : <Sparkles className="h-4 w-4" strokeWidth={2} aria-hidden="true" />}
          {t(asking ? 'careWord.meaning.asking' : asked?.status === 'answered' ? 'careWord.meaning.again' : 'careWord.meaning.button')}
        </button>
        <p role="status" className="min-w-0 flex-[1_1_240px] text-sm leading-snug text-gray-600 dark:text-gray-300">
          {asked?.status === 'answered'
            ? (!asked.topics.length ? t('careWord.meaning.none')
              : asked.kept ? t('careWord.meaning.answered', { count: asked.topics.length }) : t('careWord.meaning.notKept', { count: asked.topics.length }))
            : asked?.status === 'failed' ? t('careWord.meaning.failed')
              : asking ? null : t('careWord.meaning.hint')}
        </p>
      </div>
    </div>
  );
}
