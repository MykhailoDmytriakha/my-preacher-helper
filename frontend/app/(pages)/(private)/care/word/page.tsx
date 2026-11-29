'use client';

import { BookOpenIcon, MagnifyingGlassIcon } from '@heroicons/react/24/outline';
import { ArrowLeft, Plus, X } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useQueryState } from 'nuqs';
import { useRef, useState } from 'react';
import { toast } from 'sonner';

import { CareSectionHeader } from '@/components/care/CareSectionHeader';
import { OccasionLines } from '@/components/care/word/OccasionLines';
import { OccasionMeaningRow, OccasionSearchClear, OccasionTopicChip, OccasionTopicToggle, OccasionWordsLine } from '@/components/care/word/OccasionSearchParts';
import hoverActions from '@/components/ui/HoverActions.module.css';
import { useOccasionSearch, type TopicKind } from '@/hooks/useOccasionSearch';
import { OWN_TOPIC_NAME_LIMIT, OwnTopicNameTooLong } from '@/hooks/useOccasionTopics';
import { useSearchInputQuery } from '@/hooks/useSearchInputQuery';
import { buildChipClasses } from '@/utils/chipClasses';
import { awaitWriteOperation } from '@/utils/recoverableWrite';
import { NEUTRAL_CAPTION } from '@/utils/themeColors';
import { OCCASION_KINDS } from '@/utils/wordForOccasion';
import { useTranslation } from '@locales/useTranslation';

import type { OccasionHit } from '@/utils/wordForOccasionSearch';

import '@locales/i18n';

/**
 * A WORD FOR THE OCCASION — the index (`utils/wordForOccasion.ts`): every topic the Gideons' indexes
 * name and the pastor's own, one chip each. Empty, the search shows the whole index in groups —
 * his topics, life situations, virtues, foundations of faith — so it is seen at a glance before a
 * visit and "where is it written about Christ's birth?" is found by eye.
 *
 * Typed, it answers the way a pastor asks (`useOccasionSearch` → `utils/wordForOccasionSearch.ts`):
 * "похороны", "трагедия после аварии" — by the words of the line in any of their forms, by the names and
 * by the references the app ships and the ones his search learned. The words that found something stand
 * marked under the field. "Find by meaning" asks the AI once for a line the words did not answer well;
 * the answer is kept as his reference, so the next time those words find the topics at once, offline and
 * on his other devices. Only after it has answered does the page offer to make a topic of his own: the
 * owner's measure, 2026-11-28 — with 231 topics a missing one is rare, a weak search certain.
 *
 * Under the found topics their places stand as lines of an index (`OccasionLines`; the owner's choice of
 * three, 2026-11-28): a funeral's verses are read on this page, not topic by topic behind a door. The
 * found topics' chips are switches over those lines: none picked — every found topic is a line; picked —
 * only those. A new search lets the picks go: they belonged to the line typed before.
 *
 * The search and the picks are kept in the address (`useSearchInputQuery`, `t`), so coming back from a
 * topic finds the same letters typed and the same topics picked.
 */
export default function WordForOccasionPage() {
  const { t } = useTranslation();
  const router = useRouter();
  const search = useSearchInputQuery('q');
  const word = useOccasionSearch(search.value);
  const [creating, setCreating] = useState(false);
  const [pickedParam, setPickedParam] = useQueryState('t', { defaultValue: '', throttleMs: 0 });
  const picked = pickedParam ? pickedParam.split(',') : [];
  // Only a pick among the topics found now narrows the lines. The others stay in the address untouched: a topic
  // of his may still be on its way when the page comes back, and unpicking another must not drop it.
  const chosen = word.hits.filter((hit) => picked.includes(hit.id));
  const lineTopics = (chosen.length ? chosen : word.hits).flatMap((hit) => word.byId.get(hit.id) ?? []);
  // The last write of the picks: leaving for a topic's page waits for it and for the letters' (`search.written`),
  // so Back finds both in the address.
  const pickWrite = useRef<Promise<unknown>>(Promise.resolve());
  const setPicked = (ids: readonly string[]) => {
    if (ids.length === picked.length && ids.every((id, index) => id === picked[index])) return;
    pickWrite.current = setPickedParam(ids.length ? ids.join(',') : null);
  };
  const togglePick = (id: string) => setPicked(picked.includes(id) ? picked.filter((other) => other !== id) : [...picked, id]);
  // A new line, a new question by meaning: the picks belonged to the results before.
  const typeSearch = (typed: string) => {
    search.setValue(typed);
    setPicked([]);
  };
  const askByMeaning = () => {
    setPicked([]);
    void word.ask();
  };

  const removeFromSearch = (hit: OccasionHit, name: string) => {
    // The chip goes with its ×: the focus goes back to the field, and the topic leaves the picks — a later answer
    // that finds it again must not narrow the lines to it by itself.
    search.inputRef.current?.focus();
    setPicked(picked.filter((id) => id !== hit.id));
    word.remove(hit).catch(() => toast.error(t('careWord.meaning.removeFailed', { topic: name })));
  };

  const createOwn = async () => {
    if (creating) return;
    setCreating(true);
    try {
      router.push(`/care/word/${await word.createOwn()}`);
    } catch (error) {
      // A name over the limit is said as such; the typed words stay in the field.
      toast.error(t(error instanceof OwnTopicNameTooLong ? 'careWord.create.tooLong' : 'careWord.create.failed', { count: OWN_TOPIC_NAME_LIMIT }));
    } finally {
      setCreating(false);
    }
  };

  // Empty: the whole index in groups, his own first. A group with nothing in it steps aside.
  const groups = (['own', ...OCCASION_KINDS] as TopicKind[])
    .map((kind) => ({ kind, shown: word.topics.filter((topic) => topic.kind === kind) }))
    .filter((group) => group.shown.length > 0);

  return (
    <div className="mx-auto w-full max-w-4xl">
      <Link
        href="/care"
        className="inline-flex items-center gap-1.5 text-sm font-semibold text-emerald-700 transition hover:text-emerald-800 dark:text-emerald-300 dark:hover:text-emerald-200"
      >
        <ArrowLeft className="h-4 w-4" strokeWidth={2} aria-hidden="true" />
        {t('careWord.backToCare')}
      </Link>

      <CareSectionHeader
        title={t('care.sections.word.title')}
        titleClassName="text-emerald-700 dark:text-emerald-300"
        icon={<BookOpenIcon className="h-7 w-7 shrink-0" strokeWidth={1.5} aria-hidden="true" />}
        description={t('careWord.subtitle')}
      />

      <div className="relative mt-6">
        <label htmlFor="word-for-occasion-search" className="sr-only">{t('careWord.searchLabel')}</label>
        <MagnifyingGlassIcon
          className="pointer-events-none absolute left-3.5 top-1/2 h-[18px] w-[18px] -translate-y-1/2 text-gray-500 dark:text-gray-400"
          aria-hidden="true"
        />
        <input
          id="word-for-occasion-search"
          ref={search.inputRef}
          type="search"
          value={search.value}
          onChange={(event) => typeSearch(event.target.value)}
          onKeyDown={(event) => { if (event.key === 'Escape' && search.value) { event.preventDefault(); typeSearch(''); } }}
          placeholder={t('careWord.searchPlaceholder')}
          autoComplete="off"
          className="h-11 w-full rounded-xl border border-gray-300 bg-white pl-11 pr-12 text-[15px] text-gray-900 placeholder:text-gray-400 focus:border-emerald-600 focus:outline-none focus:ring-2 focus:ring-emerald-500/30 dark:border-gray-700 dark:bg-gray-900 dark:text-gray-100 dark:placeholder:text-gray-500"
        />
        <OccasionSearchClear shown={Boolean(search.value)} onClear={() => { typeSearch(''); search.inputRef.current?.focus(); }} />
      </div>

      {!word.line && word.orphans.length > 0 && (
        // His places whose topic is gone: shown so that nothing he added is lost (`useOccasionSearch` orphans).
        <section aria-labelledby="word-kind-orphans" className="mt-6">
          <h2 id="word-kind-orphans" className="text-xs font-semibold uppercase tracking-wider text-gray-500 dark:text-gray-400">{t('careWord.orphans.group')}</h2>
          <ul className="mt-3 flex flex-wrap gap-2">
            {word.orphans.map((orphan) => (
              <li key={orphan.id}>
                <Link href={`/care/word/${orphan.id}`} className={buildChipClasses({ tone: 'neutral', size: 'lg', interactive: true })}>
                  {t('careWord.orphans.chip', { count: orphan.count })}
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}

      {!word.line ? groups.map((group) => (
        <section key={group.kind} aria-labelledby={`word-kind-${group.kind}`} className="mt-6">
          <div className="flex items-baseline justify-between gap-3">
            <h2 id={`word-kind-${group.kind}`} className="text-xs font-semibold uppercase tracking-wider text-gray-500 dark:text-gray-400">
              {t(`careWord.kinds.${group.kind}`)}
            </h2>
            <span className="text-xs text-gray-500 dark:text-gray-400">{t('careWord.count', { count: group.shown.length })}</span>
          </div>
          <ul className="mt-3 flex flex-wrap gap-2">
            {group.shown.map((topic) => (
              <li key={topic.id} className="max-w-full"><OccasionTopicChip topic={topic} /></li>
            ))}
          </ul>
        </section>
      )) : (
        <section aria-label={t('careWord.resultsLabel')} className="mt-4">
          {word.found.words.length > 1 && <OccasionWordsLine typed={search.value} words={word.found.words} found={word.found.found} />}
          {word.hits.length > 0 ? (
            <ul className="mt-3 flex flex-wrap gap-2">
              {word.hits.map((hit) => {
                const topic = word.byId.get(hit.id);
                if (!topic) return null;
                // Only what his own references alone found is his to take back; a topic the base or its name finds stays.
                const removable = !hit.fixed && (hit.via === 'meaning' || hit.via === 'choice') && hit.references.length > 0;
                return (
                  <li key={hit.id} className={removable ? `relative max-w-full ${hoverActions.row}` : 'max-w-full'}>
                    <OccasionTopicToggle
                      topic={topic}
                      byMeaning={!hit.fixed && hit.via === 'meaning'}
                      on={chosen.includes(hit)}
                      onToggle={() => togglePick(hit.id)}
                    />
                    {removable && (
                      // On the chip's corner, taking no room of its own: hidden, it leaves no gap in the row.
                      <span className={`absolute -right-1.5 -top-1.5 z-10 ${hoverActions.actions}`}>
                        <button
                          type="button"
                          onClick={() => removeFromSearch(hit, topic.name)}
                          aria-label={t('careWord.meaning.remove', { topic: topic.name })}
                          title={t('careWord.meaning.remove', { topic: topic.name })}
                          className="flex h-[26px] w-[26px] items-center justify-center rounded-full border border-gray-200 bg-white text-gray-500 shadow-sm transition hover:border-gray-300 hover:text-gray-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/40 dark:border-gray-700 dark:bg-gray-900 dark:text-gray-400 dark:hover:text-gray-100"
                        >
                          <X className="h-3.5 w-3.5" strokeWidth={2} aria-hidden="true" />
                        </button>
                      </span>
                    )}
                  </li>
                );
              })}
            </ul>
          ) : word.asked?.status !== 'asking' && (
            <p className="mt-3 text-sm text-gray-600 dark:text-gray-300">{t('careWord.noMatch')}</p>
          )}

          <OccasionMeaningRow asked={word.asked} remembered={word.remembered} onAsk={askByMeaning} />

          {word.offerOwn && (
            <button
              type="button"
              onClick={() => { void createOwn(); }}
              disabled={creating}
              className="mt-4 inline-flex min-h-11 items-center gap-2 rounded-full border border-gray-300 px-4 text-sm font-semibold text-gray-700 transition hover:bg-gray-50 disabled:opacity-60 dark:border-gray-700 dark:text-gray-200 dark:hover:bg-gray-800"
            >
              <Plus className="h-4 w-4" strokeWidth={2} aria-hidden="true" />
              {t('careWord.create.button', { name: search.value.trim() })}
            </button>
          )}

          {lineTopics.length > 0 && (
            <OccasionLines
              topics={lineTopics}
              ownByTopic={word.places.byTopic}
              ownComplete={word.places.complete}
              filtered={chosen.length > 0}
              onShowAll={() => setPicked([])}
              beforeLeave={() => Promise.all([search.written(), pickWrite.current])}
              onAddPlaces={word.places.canAddAnywhere
                ? (topicId, places) => awaitWriteOperation(word.places.addTo(topicId, places), () => undefined).then(() => undefined)
                : undefined}
            />
          )}
        </section>
      )}

      <p className={`mt-7 text-xs leading-relaxed ${NEUTRAL_CAPTION}`}>{t('careWord.sources')}</p>
    </div>
  );
}
