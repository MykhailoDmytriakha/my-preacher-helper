'use client';

import { MagnifyingGlassIcon } from '@heroicons/react/24/outline';
import { Check, Plus } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useMemo, useRef, useState, type RefObject } from 'react';
import { toast } from 'sonner';

import { openScreen } from '@/components/bible/beside/frame';
import FormDialog from '@/components/ui/FormDialog';
import { ownPlaceKey, type OwnPlaceRef } from '@/hooks/useOccasionPlaces';
import { useOccasionSearch, type OccasionTopic } from '@/hooks/useOccasionSearch';
import { OWN_TOPIC_NAME_LIMIT, OwnTopicNameTooLong, ownTopicName } from '@/hooks/useOccasionTopics';
import { awaitWriteOperation } from '@/utils/recoverableWrite';
import { formatScriptureReference } from '@/utils/scriptureReference';
import { scriptureReferencesOverlapInOriginal } from '@/utils/scriptureReferenceNumbering';
import { occasionById, occasionsHolding } from '@/utils/wordForOccasion';
import { useTranslation } from '@locales/useTranslation';

import { OccasionMeaningRow, OccasionSearchClear, OccasionTopicLabel, OccasionWordsLine } from './OccasionSearchParts';

import type { AppLocale } from '@/utils/appLocale';
import type { BibleId } from '@/utils/bibles';
import type { PickedPassage } from '@/utils/passagePick';

/** The verses chosen in the reader as a place of the word for the occasion, in the Bible they were read in. */
export function placeOfPassage(passage: PickedPassage, book: string, bible: BibleId): OwnPlaceRef {
  const run = passage.toChapter !== passage.chapter
    ? { endChapter: passage.toChapter, toVerse: passage.toVerse }
    : passage.toVerse !== passage.fromVerse ? { toVerse: passage.toVerse } : {};
  return { bible, book, chapter: passage.chapter, fromVerse: passage.fromVerse, ...run };
}

/**
 * THE BIBLE'S DOOR INTO THE WORD FOR THE OCCASION. The pastor reads, finds a place for an occasion — Heb 9:27
 * for a funeral — chooses its verses and presses «На случай»; this window puts the place into a topic
 * (the owner, 2026-11-28: «читаю, хочу добавить, пишу тему — он предлагает: вот такие темы уже есть —
 * выбрал и добавил; нету — создал новую»).
 *
 * - It says first where the place already stands: the Gideons' topics that hold any of its verses
 *   (`occasionsHolding`) and his own topics — so a place is not added twice without seeing it.
 * - The topic is found by the one search of the section (`useOccasionSearch`): by words in their forms,
 *   by references, by meaning on a press. A topic that already holds exactly this place says so and
 *   cannot take it again.
 * - Under what the words found stands always the whole index; a topic chosen there for the typed words is
 *   remembered as his reference (`learnChoice`), so that line finds it next time — the search learns from
 *   his choice, with no AI.
 * - Once the AI has answered or failed, a topic of his own can be made and the place put into it at once.
 *
 * The place is kept as it was read — in the reader's Bible, with its numbers (`placeOfPassage`) — and added
 * through the engine, offline as well.
 */
export function AddToOccasionDialog({ place, locale, onClose, onAdded, returnFocusTo }: {
  place: OwnPlaceRef;
  locale: AppLocale;
  onClose: () => void;
  /** The place is in a topic: the reader lets its chosen verses go. */
  onAdded?: () => void;
  /** Where the keyboard returns once the window is gone and its opener with it — the verse itself. */
  returnFocusTo?: RefObject<HTMLElement | null>;
}) {
  const { t } = useTranslation();
  const router = useRouter();
  const [typed, setTyped] = useState('');
  const [saving, setSaving] = useState(false);
  // A press is taken once: the state flag arrives a render late, so a second click would pass it.
  const busy = useRef(false);
  const searchRef = useRef<HTMLInputElement>(null);
  // A topic made for this place and not yet holding it: a retry puts the place there instead of making another.
  const made = useRef<{ name: string; id: string } | null>(null);
  const word = useOccasionSearch(typed);
  const label = formatScriptureReference(place, { style: 'short', locale, bible: place.bible });

  // Where the place stands already: the Gideons' topics holding any of its verses, his own holding it.
  const key = ownPlaceKey(place);
  const gideonsHolding = useMemo(() => occasionsHolding(place), [place]);
  // His places that share a verse with it, under any topic — his own or one of the Gideons'; a chain by any of its places.
  const ownHolding = useMemo(
    () => [...word.places.byTopic].filter(([, held]) => held.some((own) => own.refs.some((ref) => scriptureReferencesOverlapInOriginal(ref, place)))).map(([id]) => id),
    [word.places.byTopic, place],
  );
  const holdsExactly = (topicId: string) => Boolean(
    occasionById(topicId)?.places.some((held) => ownPlaceKey(held) === key)
    || word.places.byTopic.get(topicId)?.some((own) => own.refs.some((ref) => ownPlaceKey(ref) === key)),
  );
  const namesOf = (ids: readonly string[]) => ids.map((id) => word.byId.get(id)?.name).filter(Boolean).join(', ');
  const ownNames = namesOf(ownHolding);

  // What the words found, best first; under it always the whole index, his own topics first — the topic he
  // means may be one the words missed («проводы в последний путь» meets only «Выбор пути»).
  const found: { topic: OccasionTopic; byMeaning: boolean }[] = word.line ? word.hits.flatMap((hit) => {
    const topic = word.byId.get(hit.id);
    return topic ? [{ topic, byMeaning: !hit.fixed && hit.via === 'meaning' }] : [];
  }) : [];
  const foundIds = new Set(found.map(({ topic }) => topic.id));
  const rest = [...word.topics].filter((topic) => !foundIds.has(topic.id))
    .sort((a, b) => Number(b.kind === 'own') - Number(a.kind === 'own'))
    .map((topic) => ({ topic, byMeaning: false }));

  // The place into a topic; for words that did not find the topic he chose from the index, the words are learned.
  const putInto = async (topicId: string, name: string) => {
    await awaitWriteOperation(word.places.addTo(topicId, place), () => undefined);
    if (word.line && !foundIds.has(topicId)) {
      const kept = word.learnChoice(typed, topicId);
      if (kept) void awaitWriteOperation(kept.write, () => undefined).catch((error) => console.warn('The chosen topic was not remembered', error));
    }
    toast.success(t('careWord.door.added', { place: label, topic: name }), {
      action: { label: t('careWord.door.open'), onClick: () => openScreen(`/care/word/${topicId}`, router.push) },
    });
    onAdded?.();
    onClose();
  };

  const run = async (action: () => Promise<void>, failure: string) => {
    if (busy.current) return;
    busy.current = true;
    setSaving(true);
    try {
      await action();
    } catch (error) {
      toast.error(t(error instanceof OwnTopicNameTooLong ? 'careWord.create.tooLong' : failure, { count: OWN_TOPIC_NAME_LIMIT }));
    } finally {
      busy.current = false;
      setSaving(false);
    }
  };
  const put = (topicId: string, name: string) => run(() => putInto(topicId, name), 'careWord.door.failed');
  const createAndPut = () => run(async () => {
    const name = ownTopicName(typed);
    const id = made.current?.name === name ? made.current.id : await word.createOwn();
    made.current = { name, id };
    await putInto(id, name);
    made.current = null;
  }, 'careWord.door.failed');

  return (
    // Above the reader's bar of chosen verses (z-[110]), which stays under it: closing returns there.
    <FormDialog title={t('careWord.door.title')} description={label} tone="emerald" size="standard" onClose={onClose} closeDisabled={saving} showCloseButton dismissOnBackdrop layerClassName="z-[115]" returnFocusTo={returnFocusTo}>
      {(gideonsHolding.length > 0 || ownNames) && (
        <div className="mb-4 space-y-1 rounded-xl bg-gray-50 px-3.5 py-2.5 text-sm text-gray-700 dark:bg-gray-800/60 dark:text-gray-200" data-testid="occasion-place-already">
          {gideonsHolding.length > 0 && <p>{t('careWord.door.already', { topics: namesOf(gideonsHolding) })}</p>}
          {ownNames && <p>{t('careWord.door.alreadyOwn', { topics: ownNames })}</p>}
        </div>
      )}

      <div className="relative">
        <label htmlFor="occasion-door-search" className="sr-only">{t('careWord.door.searchLabel')}</label>
        <MagnifyingGlassIcon className="pointer-events-none absolute left-3.5 top-1/2 h-[18px] w-[18px] -translate-y-1/2 text-gray-500 dark:text-gray-400" aria-hidden="true" />
        <input
          id="occasion-door-search"
          ref={searchRef}
          autoFocus
          type="search"
          value={typed}
          onChange={(event) => setTyped(event.target.value)}
          readOnly={saving}
          placeholder={t('careWord.door.searchPlaceholder')}
          autoComplete="off"
          className="h-11 w-full rounded-xl border border-gray-300 bg-white pl-11 pr-12 text-[15px] text-gray-900 placeholder:text-gray-400 focus:border-emerald-600 focus:outline-none focus:ring-2 focus:ring-emerald-500/30 dark:border-gray-700 dark:bg-gray-900 dark:text-gray-100 dark:placeholder:text-gray-500"
        />
        <OccasionSearchClear shown={Boolean(typed) && !saving} onClear={() => { setTyped(''); searchRef.current?.focus(); }} />
      </div>

      {word.line && (
        <div className="mt-3">
          {word.found.words.length > 1 && <OccasionWordsLine typed={typed} words={word.found.words} found={word.found.found} />}
          {word.hits.length === 0 && word.asked?.status !== 'asking' && (
            <p className="mt-2 text-sm text-gray-600 dark:text-gray-300">{t('careWord.door.browse')}</p>
          )}
          <OccasionMeaningRow asked={word.asked} remembered={word.remembered} onAsk={() => { void word.ask(); }} />
          {word.offerOwn && (
            <button
              type="button"
              onClick={() => { void createAndPut(); }}
              disabled={saving}
              className="mt-3 inline-flex min-h-11 items-center gap-2 rounded-full border border-gray-300 px-4 text-sm font-semibold text-gray-700 transition hover:bg-gray-50 disabled:opacity-60 dark:border-gray-700 dark:text-gray-200 dark:hover:bg-gray-800"
            >
              <Plus className="h-4 w-4" strokeWidth={2} aria-hidden="true" />
              {t('careWord.door.create', { name: typed.trim() })}
            </button>
          )}
        </div>
      )}

      {found.length > 0 && (
        <TopicRows label={t('careWord.door.topicsLabel')} rows={found} holdsExactly={holdsExactly} disabled={saving} onPut={(topic) => { void put(topic.id, topic.name); }} />
      )}
      <h3 className="mt-5 text-xs font-semibold uppercase tracking-wider text-gray-500 dark:text-gray-400">
        {t(word.line ? 'careWord.door.otherTopics' : 'careWord.door.allTopics')}
      </h3>
      <TopicRows label={t('careWord.door.allTopics')} rows={rest} holdsExactly={holdsExactly} disabled={saving} onPut={(topic) => { void put(topic.id, topic.name); }} />
    </FormDialog>
  );
}

/** Topics to put the place into, one row each; a topic that already holds exactly this place says so and is not pressable. */
function TopicRows({ label, rows, holdsExactly, disabled, onPut }: {
  label: string;
  rows: readonly { topic: OccasionTopic; byMeaning: boolean }[];
  holdsExactly: (topicId: string) => boolean;
  disabled: boolean;
  onPut: (topic: OccasionTopic) => void;
}) {
  const { t } = useTranslation();
  return (
    <ul className="mt-2 divide-y divide-gray-100 dark:divide-gray-800" aria-label={label}>
      {rows.map(({ topic, byMeaning }) => {
        const here = holdsExactly(topic.id);
        return (
          <li key={topic.id}>
            <button
              type="button"
              disabled={here || disabled}
              onClick={() => onPut(topic)}
              className="flex min-h-11 w-full items-center gap-2 px-1 py-2 text-left text-[15px] text-gray-800 transition hover:bg-emerald-50 disabled:cursor-default disabled:text-gray-400 disabled:hover:bg-transparent dark:text-gray-100 dark:hover:bg-emerald-950/30 dark:disabled:text-gray-500"
            >
              <span className="flex min-w-0 flex-1 items-center gap-1.5"><OccasionTopicLabel topic={topic} byMeaning={byMeaning} /></span>
              {here
                ? <span className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-700 dark:text-emerald-300"><Check className="h-3.5 w-3.5" strokeWidth={2} aria-hidden="true" />{t('careWord.door.here')}</span>
                : topic.count !== null && <span className="text-xs text-gray-500 dark:text-gray-400">{topic.count}</span>}
            </button>
          </li>
        );
      })}
    </ul>
  );
}
