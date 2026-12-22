'use client';

import { ChevronRight, Plus } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useMemo, useRef, useState, type MouseEvent } from 'react';

import { openedPlaceWords } from '@/components/bible/PlaceCard';
import { useBookTextsState } from '@/components/bible/useBookTexts';
import { useDeviceReadingBible } from '@/components/bible/useDeviceReadingBible';
import { useVerseWindow } from '@/components/bible/VerseWindow';
import { AddPlaceForm } from '@/components/care/word/AddPlaceForm';
import { OccasionTopicLabel } from '@/components/care/word/OccasionSearchParts';
import { PlaceChainCopy, PlaceChainLabel, PlaceChainSteps } from '@/components/care/word/PlaceChain';
import { CountChip } from '@/components/ui/CountChip';
import hoverActions from '@/components/ui/HoverActions.module.css';
import { useAppLocale } from '@/hooks/useAppLocale';
import { chainKey, ownPlaceKey, type OwnPlace, type OwnPlaceRef } from '@/hooks/useOccasionPlaces';
import { BIBLES, type BibleId } from '@/utils/bibles';
import { BOX_IN_CARD } from '@/utils/phoneWidth';
import { placeShown } from '@/utils/placeText';
import { referenceBibleFor } from '@/utils/scriptureReferenceNumbering';
import { occasionById } from '@/utils/wordForOccasion';
import { useTranslation } from '@locales/useTranslation';

import type { OccasionTopic } from '@/hooks/useOccasionSearch';
import type { ScriptureRefShape } from '@/utils/scriptureReference';

type Place = ScriptureRefShape & { bible: BibleId; chapter: number; sources?: number };
/** A place on a line: `place` its first passage, `chain` all of them in order (one for a plain place). */
type Line = { topic: OccasionTopic; places: { key: string; place: Place; chain: Place[] }[] };

const PLACE_BUTTON = 'inline-flex min-h-11 items-center rounded-xl border px-3 text-sm font-semibold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/40';
const PLACE_CLOSED = 'border-gray-200 bg-white text-emerald-700 hover:border-emerald-300 hover:bg-emerald-50 dark:border-gray-700 dark:bg-gray-900 dark:text-emerald-300 dark:hover:border-emerald-800 dark:hover:bg-emerald-950/30';
const PLACE_OPEN = 'border-emerald-400 bg-emerald-50 text-emerald-800 dark:border-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-200';
const QUIET_ACTION = 'text-sm font-semibold text-emerald-700 hover:text-emerald-800 dark:text-emerald-300 dark:hover:text-emerald-200';
/**
 * The longest a press on «whole topic» waits for the page's address writes to land (`beforeLeave`). A write lands
 * within a frame or two, Safari's rate limit stretches it past 100 ms; this is only the net for a write that never
 * answers.
 */
const LEAVE_WAIT_MS = 2000;

/**
 * THE FOUND TOPICS AS LINES OF AN INDEX — the way the Gideons print theirs (the owner chose it from three
 * variants, 2026-11-28, board N4gStShcTHwMS2fGKCHP4U): one line per topic, its places as short labels, the
 * whole result on a screen or two. A press on a place opens its words under the line, so a pastor preparing
 * a funeral reads without leaving the search; "open all" opens every place of the topics shown; "the whole
 * topic" leads to the topic's own page, where his places are added and his topics renamed.
 *
 * Which topics are lines is the page's choice (`topics`): every found one, or only those he picked above.
 * Places are named and read in the Bible this device reads (`readTranslation`) — the one the verse window
 * opens them in, so a line's «Пс.23» and its window never disagree. Words are fetched for opened places
 * only; a book that did not come says so, and comes by itself when the server is in reach (`useBookTextsState`).
 * An opened place shows up to eight verses (`openedPlaceWords`); the verse window holds the rest.
 *
 * A place is opened by its own key: the Gideons' by its verses, his by its document — a place of his that
 * repeats one of theirs is a label of its own, and a place removed and added again opens closed.
 */
export function OccasionLines({ topics, ownByTopic, ownComplete, filtered, onShowAll, beforeLeave, onAddPlaces }: {
  topics: readonly OccasionTopic[];
  ownByTopic: ReadonlyMap<string, readonly OwnPlace[]>;
  /** His places are known whole: until then a topic with none of them is «loading», not «no places». */
  ownComplete: boolean;
  /** Only the topics he picked are shown: say which, and offer all of them again. */
  filtered: boolean;
  onShowAll: () => void;
  /** Resolves when what the page last wrote to the address has landed — waited for before leaving. */
  beforeLeave?: () => Promise<unknown>;
  /** Puts a place or chain he typed under a line into its topic; none — no «+» on the lines. */
  onAddPlaces?: (topicId: string, places: readonly OwnPlaceRef[]) => Promise<void>;
}) {
  const { t } = useTranslation();
  const { locale } = useAppLocale();
  const router = useRouter();
  const bible = useDeviceReadingBible(locale);
  // A typed place is read in the Bible he writes in — the interface's (`referenceBibleFor`).
  const writingBible = referenceBibleFor(locale);
  const [adding, setAdding] = useState<string | null>(null);
  // What is typed into a line's field, by topic, until it is kept or closed: a new search or an answer arriving may hide
  // the line for a moment, and the field comes back with it as it was (Codex acceptance, 2026-11-28).
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const closeAdding = (topicId: string) => {
    setAdding((now) => (now === topicId ? null : now));
    setDrafts(({ [topicId]: _closed, ...rest }) => rest);
  };
  const verseWindow = useVerseWindow();
  const [open, setOpen] = useState<ReadonlySet<string>>(() => new Set());
  const openAllRef = useRef<HTMLButtonElement>(null);
  const summaryRef = useRef<HTMLParagraphElement>(null);
  // A press on «whole topic» that waits is this page's only as long as the page is: the latest press, with the page
  // still mounted and not left by Back meanwhile.
  const leaving = useRef(0);
  useEffect(() => {
    const leftByHistory = () => { leaving.current += 1; };
    window.addEventListener('popstate', leftByHistory);
    return () => {
      window.removeEventListener('popstate', leftByHistory);
      leaving.current += 1;
    };
  }, []);

  // A topic's places as its page lists them: his own first, then the Gideons' (the owner, 2026-11-28: «как внутри темы»).
  const lines = useMemo<Line[]>(() => topics.map((topic) => ({
    topic,
    places: [
      ...(ownByTopic.get(topic.id) ?? []).map((own) => ({ key: `${topic.id}|own|${own.ids[0]}`, place: own.ref as Place, chain: own.refs as Place[] })),
      ...(occasionById(topic.id)?.places ?? []).map((place) => ({ key: `${topic.id}|gideons|${ownPlaceKey(place)}`, place: place as Place, chain: [place as Place] })),
    ],
  })), [topics, ownByTopic]);

  const keys = lines.flatMap((line) => line.places.map((entry) => entry.key));
  const allOpen = keys.length > 0 && keys.every((key) => open.has(key));
  const opened = lines.flatMap((line) => line.places.filter((entry) => open.has(entry.key)).flatMap((entry) => entry.chain));
  const { texts, refused } = useBookTextsState(opened.map((place) => place.book), bible);
  const reading = { bible, locale, texts, refused };
  const shownOf = (place: Place) => placeShown(place, bible, { text: texts.get(place.book), locale });

  const flip = (key: string) => setOpen((now) => {
    const next = new Set(now);
    if (!next.delete(key)) next.add(key);
    return next;
  });
  const flipAll = () => setOpen((now) => {
    const next = new Set(now);
    keys.forEach((key) => (allOpen ? next.delete(key) : next.add(key)));
    return next;
  });
  // «Show all» leaves with its own press: the focus stays in the lines — on «open all texts» as the lines stand
  // after it, or on the summary when they have no place to open. Placed after the render that shows them.
  const refocus = useRef(false);
  const showAll = () => {
    refocus.current = true;
    onShowAll();
  };
  useEffect(() => {
    if (!refocus.current) return;
    refocus.current = false;
    (openAllRef.current ?? summaryRef.current)?.focus();
  });
  // A plain press waits for the page's address writes to land (Codex, 2026-11-28: a pick or a letter a moment before
  // the press was missing when Back came), then goes — unless the person went elsewhere meanwhile: Back, a press on
  // anything else (another link, the way back to the section), the page gone. A browser that refuses to write its
  // history is not waited out: the picks have nowhere to be kept, and holding the person on the page would be worse.
  // A press that opens a new tab or window is the browser's.
  const leaveFor = (href: string) => (event: MouseEvent<HTMLAnchorElement>) => {
    if (!beforeLeave || event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    const press = ++leaving.current;
    // Added while this press is being dispatched, it hears only the presses after it.
    const elsewhere = () => { if (press === leaving.current) leaving.current += 1; };
    document.addEventListener('click', elsewhere, true);
    const landed = Promise.race([beforeLeave().catch(() => undefined), new Promise((resolve) => setTimeout(resolve, LEAVE_WAIT_MS))]);
    void landed.then(() => {
      document.removeEventListener('click', elsewhere, true);
      if (press === leaving.current) router.push(href);
    });
  };

  const total = keys.length;
  const places = t('careWord.lines.places', { count: total });
  const summary = filtered
    ? t('careWord.lines.picked', { names: topics.map((topic) => topic.name).join(', '), places })
    : t('careWord.lines.summary', { topics: t('careWord.count', { count: topics.length }), places });

  return (
    <section aria-label={t('careWord.lines.label')} className="mt-10">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <p ref={summaryRef} tabIndex={-1} className="min-w-0 text-sm text-gray-600 [overflow-wrap:anywhere] focus:outline-none dark:text-gray-300">{summary}</p>
        <div className="flex items-baseline gap-4">
          {filtered && (
            <button type="button" onClick={showAll} className={QUIET_ACTION}>{t('careWord.lines.showAll')}</button>
          )}
          {total > 0 && (
            <button ref={openAllRef} type="button" onClick={flipAll} className={QUIET_ACTION}>
              {t(allOpen ? 'careWord.lines.collapseAll' : 'careWord.lines.expandAll')}
            </button>
          )}
        </div>
      </div>

      <div className="mt-3 rounded-2xl border border-gray-200 bg-white dark:border-gray-800 dark:bg-gray-900">
        {lines.map((line, index) => {
          const shownPlaces = line.places.filter((entry) => open.has(entry.key));
          const href = `/care/word/${line.topic.id}`;
          return (
            <div key={line.topic.id} className={`${hoverActions.row} px-4 py-3.5 ${index ? 'border-t border-gray-200 dark:border-gray-800' : ''}`}>
              <div className="flex min-h-9 items-center justify-between gap-3">
                <div className="min-w-0">
                  <h2 className="inline-flex min-w-0 max-w-full items-center gap-1.5 text-[15px] font-bold leading-snug text-gray-900 [overflow-wrap:anywhere] dark:text-gray-50">
                    <OccasionTopicLabel topic={line.topic} />
                  </h2>
                  <CountChip count={line.topic.count} label={t('careWord.lines.places', { count: line.topic.count ?? 0 })} className="ml-2 align-middle" />
                </div>
                <Link
                  href={href}
                  onClick={leaveFor(href)}
                  aria-label={t('careWord.lines.wholeTopicOf', { topic: line.topic.name })}
                  className={`inline-flex min-h-11 shrink-0 items-center gap-1 ${QUIET_ACTION}`}
                >
                  {t('careWord.lines.wholeTopic')}
                  <ChevronRight className="h-4 w-4" strokeWidth={2} aria-hidden="true" />
                </Link>
              </div>

              {line.places.length === 0 && (
                // A Gideons' topic always has places; one of his may have none yet — said only when his list is whole.
                <p className="mt-1 text-sm text-gray-500 dark:text-gray-400">{t(ownComplete ? 'careWord.lines.empty' : 'careWord.own.loading')}</p>
              )}
              {(line.places.length > 0 || onAddPlaces) && (
                <div className="mt-1 flex flex-wrap gap-1.5">
                  {line.places.map(({ key, place, chain }) => {
                    const isOpen = open.has(key);
                    return (
                      <button
                        key={key}
                        type="button"
                        aria-expanded={isOpen}
                        onClick={() => flip(key)}
                        className={`${PLACE_BUTTON} ${chain.length > 1 ? 'max-w-full py-2 text-left' : ''} ${isOpen ? PLACE_OPEN : PLACE_CLOSED}`}
                      >
                        {chain.length > 1 ? <PlaceChainLabel names={chain.map((link) => shownOf(link).name)} /> : shownOf(place).name}
                      </button>
                    );
                  })}
                  {onAddPlaces && (
                    // «+» after the places (the owner, 2026-11-28): a place goes into this topic from the line he looks at.
                    // An item's action — with a pointer it waits for the line to be pointed at (`HoverActions.module.css`).
                    <span className={adding === line.topic.id ? undefined : hoverActions.actions}>
                      <button
                        type="button"
                        onClick={() => (adding === line.topic.id ? closeAdding(line.topic.id) : setAdding(line.topic.id))}
                        aria-label={t('careWord.lines.addTo', { topic: line.topic.name })}
                        title={t('careWord.lines.addTo', { topic: line.topic.name })}
                        className={`${PLACE_BUTTON} w-11 justify-center px-0 ${adding === line.topic.id ? PLACE_OPEN : `border-dashed ${PLACE_CLOSED}`}`}
                      >
                        <Plus className="h-4 w-4" strokeWidth={2} aria-hidden="true" />
                      </button>
                    </span>
                  )}
                </div>
              )}
              {onAddPlaces && adding === line.topic.id && (
                <AddPlaceForm
                  bible={writingBible}
                  readingBible={bible}
                  locale={locale}
                  isKnown={(places) => line.places.some((entry) => chainKey(entry.chain) === chainKey(places))}
                  onAdd={(places) => onAddPlaces(line.topic.id, places)}
                  onClose={() => closeAdding(line.topic.id)}
                  draft={drafts[line.topic.id] ?? ''}
                  onDraft={(typed) => setDrafts((now) => ({ ...now, [line.topic.id]: typed }))}
                />
              )}

              {shownPlaces.length > 0 && (
                <ul className="mt-3 flex flex-col gap-2">
                  {shownPlaces.map(({ key, place, chain }) => {
                    if (chain.length > 1) {
                      // A chain opens as a path: its places one under another, each with its words (`PlaceChain.tsx`).
                      return (
                        <li key={key} className={`rounded-xl bg-gray-50 ${BOX_IN_CARD[4]} py-3 dark:bg-gray-800/60`}>
                          <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
                            <span className="min-w-0 text-sm font-bold text-emerald-700 [overflow-wrap:anywhere] dark:text-emerald-300">{chain.map((link) => shownOf(link).name).join('; ')}</span>
                            <span className="flex items-center gap-3">
                              <span className="text-xs text-gray-500 dark:text-gray-400">{t('careWord.chain.count', { count: chain.length })}</span>
                              <PlaceChainCopy places={chain} reading={reading} />
                            </span>
                          </div>
                          <PlaceChainSteps places={chain} reading={reading} onOpen={(link) => verseWindow.open(link)} />
                        </li>
                      );
                    }
                    const shown = shownOf(place);
                    const words = openedPlaceWords(shown.verses);
                    return (
                      <li key={key} className={`rounded-xl bg-gray-50 ${BOX_IN_CARD[4]} py-3 dark:bg-gray-800/60`}>
                        <div className="flex items-baseline justify-between gap-3">
                          <span className="flex flex-wrap items-baseline gap-x-2.5">
                            <span className="text-sm font-bold text-emerald-700 dark:text-emerald-300">{shown.name}</span>
                            {(place.sources ?? 0) > 1 && <span className="text-xs text-gray-500 dark:text-gray-400">{t('careWord.inIndexes', { count: place.sources })}</span>}
                          </span>
                          <button
                            type="button"
                            onClick={() => verseWindow.open(place)}
                            className="-my-3 inline-flex min-h-11 shrink-0 items-center text-xs font-semibold text-gray-500 hover:text-gray-800 dark:text-gray-400 dark:hover:text-gray-100"
                          >
                            {t('careWord.lines.open')}
                            <span className="sr-only"> {shown.name}</span>
                          </button>
                        </div>
                        <p lang={words ? BIBLES[bible].language : undefined} className="mt-1 font-serif text-[17px] leading-relaxed text-gray-800 dark:text-gray-200">
                          {words ?? (
                            <span className="font-sans text-sm text-gray-500 dark:text-gray-400">
                              {t(refused.has(place.book) ? 'bible.placeTextFailed' : 'careWord.textLoading')}
                            </span>
                          )}
                        </p>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
          );
        })}
      </div>
      {verseWindow.sheet}
    </section>
  );
}
