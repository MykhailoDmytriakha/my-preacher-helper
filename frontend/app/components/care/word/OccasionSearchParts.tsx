'use client';

import { Check, Loader2, Sparkles, X } from 'lucide-react';
import Link from 'next/link';

import { piecesOfText } from '@/utils/bibleSearch/words';
import { buildChipClasses, CHIP_WRAPPED_LABEL_CLASSES } from '@/utils/chipClasses';
import { useTranslation } from '@locales/useTranslation';

import type { MeaningState, OccasionTopic } from '@/hooks/useOccasionSearch';

/**
 * The pieces the word for the occasion's search draws wherever it is used — the index page and the Bible's
 * "to the word for the occasion" window: a topic's chip (a link in the whole index, a switch over the lines of
 * the found topics), the typed line with the words that found something marked, and "find by meaning" with
 * what it answered.
 */

/** A topic's name with its marks: found by meaning, the pastor's own. */
export function OccasionTopicLabel({ topic, byMeaning = false }: { topic: OccasionTopic; byMeaning?: boolean }) {
  const { t } = useTranslation();
  return (
    <>
      {byMeaning && <Sparkles className="h-3.5 w-3.5 shrink-0 text-emerald-600 dark:text-emerald-400" strokeWidth={2} aria-label={t('careWord.meaning.mark')} />}
      {/* His names go up to 120 letters, one word among them maybe: it breaks inside, never past a phone's edge. */}
      <span className={CHIP_WRAPPED_LABEL_CLASSES}>{topic.name}</span>
      {topic.kind === 'own' && <span className="text-[11px] font-semibold text-emerald-700 dark:text-emerald-300">{t('careWord.ownMark')}</span>}
    </>
  );
}

export function OccasionTopicChip({ topic, byMeaning = false }: { topic: OccasionTopic; byMeaning?: boolean }) {
  return (
    <Link href={`/care/word/${topic.id}`} className={`max-w-full ${buildChipClasses({ tone: 'neutral', size: 'lg', interactive: true })}`}>
      <OccasionTopicLabel topic={topic} byMeaning={byMeaning} />
      {topic.count !== null && <span className="text-xs text-gray-500 dark:text-gray-400">{topic.count}</span>}
    </Link>
  );
}

/**
 * A found topic as a switch over the lines below (`OccasionLines`): pressed, only the picked topics stay as
 * lines; pressed again, it lets go. Its own page is reached from its line («the whole topic»).
 */
export function OccasionTopicToggle({ topic, byMeaning = false, on, onToggle }: {
  topic: OccasionTopic; byMeaning?: boolean; on: boolean; onToggle: () => void;
}) {
  return (
    <button
      type="button"
      aria-pressed={on}
      onClick={onToggle}
      data-topic-id={topic.id}
      className={`max-w-full ${buildChipClasses({ tone: on ? 'emerald' : 'neutral', size: 'lg', selected: on, interactive: true })}`}
    >
      {on && <Check className="h-3.5 w-3.5 shrink-0" strokeWidth={2.5} aria-hidden="true" />}
      <OccasionTopicLabel topic={topic} byMeaning={byMeaning} />
      {topic.count !== null && <span className={on ? 'text-xs text-emerald-800 dark:text-emerald-200' : 'text-xs text-gray-500 dark:text-gray-400'}>{topic.count}</span>}
    </button>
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

/**
 * The search field's own «×» (the owner, 2026-11-28: «нету кнопки отмены для поиска»): shown while something is
 * typed, it clears the line and leaves the caret in the field — the way the sermons' search clears.
 */
export function OccasionSearchClear({ shown, onClear }: { shown: boolean; onClear: () => void }) {
  const { t } = useTranslation();
  if (!shown) return null;
  return (
    <button
      type="button"
      onClick={onClear}
      aria-label={t('careWord.clearSearch')}
      title={t('careWord.clearSearch')}
      className="absolute right-0.5 top-1/2 flex h-10 w-10 -translate-y-1/2 items-center justify-center rounded-full text-gray-400 transition hover:bg-gray-100 hover:text-gray-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/40 dark:text-gray-500 dark:hover:bg-gray-800 dark:hover:text-gray-200"
    >
      <X className="h-4 w-4" strokeWidth={2} aria-hidden="true" />
    </button>
  );
}

/** What the status line says before a question: the plain hint, or that this line's answer is kept — with its topics or none. */
const rememberedKey = (remembered: 'topics' | 'none' | null) =>
  remembered === 'topics' ? 'careWord.meaning.remembered' : remembered === 'none' ? 'careWord.meaning.rememberedNone' : 'careWord.meaning.hint';

/**
 * "Find by meaning": one quiet action under the results, and what it answered. A line the AI has answered
 * before — this visit or another, on any device (`remembered`) — is asked again, not asked: the answer kept
 * for it is among the topics found, and asking replaces it (the owner, 2026-11-28).
 */
export function OccasionMeaningRow({ asked, remembered = null, onAsk }: { asked: MeaningState | null; remembered?: 'topics' | 'none' | null; onAsk: () => void }) {
  const { t } = useTranslation();
  const asking = asked?.status === 'asking';
  const again = asked?.status === 'answered' || remembered !== null;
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
          {t(asking ? 'careWord.meaning.asking' : again ? 'careWord.meaning.again' : 'careWord.meaning.button')}
        </button>
        <p role="status" className="min-w-0 flex-[1_1_240px] text-sm leading-snug text-gray-600 dark:text-gray-300">
          {asked?.status === 'answered'
            ? (!asked.topics.length ? t('careWord.meaning.none')
              : asked.kept ? t('careWord.meaning.answered', { count: asked.topics.length }) : t('careWord.meaning.notKept', { count: asked.topics.length }))
            : asked?.status === 'failed' ? t('careWord.meaning.failed')
              : asking ? null : t(rememberedKey(remembered))}
        </p>
      </div>
    </div>
  );
}
