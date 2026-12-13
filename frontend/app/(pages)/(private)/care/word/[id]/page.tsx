'use client';

import { ArrowLeft, Link2, Pencil, Plus, Trash2 } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { toast } from 'sonner';

import { PlaceCard, placeWords as wordsOf } from '@/components/bible/PlaceCard';
import { useBookTextsState } from '@/components/bible/useBookTexts';
import { useDeviceReadingBible } from '@/components/bible/useDeviceReadingBible';
import { useVerseWindow } from '@/components/bible/VerseWindow';
import { AddPlaceForm } from '@/components/care/word/AddPlaceForm';
import { PlaceChainCopy, PlaceChainLabel, PlaceChainSteps } from '@/components/care/word/PlaceChain';
import { chainDraftOf, PlaceChainEditor, type ChainDraft } from '@/components/care/word/PlaceChainEditor';
import { usePublishShellTitle } from '@/components/navigation/shellTitles';
import hoverActions from '@/components/ui/HoverActions.module.css';
import { DataCollectionStatus } from '@/data-engine/DataCollectionStatus';
import { isOccasionTopicPlaceSetChanged } from '@/data-engine/react.client';
import { useAppLocale } from '@/hooks/useAppLocale';
import { useConfirm } from '@/hooks/useConfirm';
import { chainKey, useOccasionPlaces, type OwnPlace, type OwnPlaceRef } from '@/hooks/useOccasionPlaces';
import { OWN_TOPIC_NAME_LIMIT, useOccasionTopics, type OwnTopic } from '@/hooks/useOccasionTopics';
import { useRouteId } from '@/hooks/useRouteId';
import { BIBLES, type BibleId } from '@/utils/bibles';
import { canGoBackToPage } from '@/utils/modalHistory.client';
import { placeShown } from '@/utils/placeText';
import { awaitWriteOperation } from '@/utils/recoverableWrite';
import { referenceBibleFor } from '@/utils/scriptureReferenceNumbering';
import { EMERALD_ACTION } from '@/utils/themeColors';
import { occasionById, occasionNameKey, type Occasion, type OccasionPlace } from '@/utils/wordForOccasion';
import { useTranslation } from '@locales/useTranslation';

import type { OccasionPlaceDeletionTarget } from '@/data-engine/types';
import type { ScriptureRefShape } from '@/utils/scriptureReference';

import '@locales/i18n';

type Place = ScriptureRefShape & { bible: BibleId; chapter: number };
/** A place being changed by hand: one of his (`place`), or a new chain begun from a Gideons' place (`place` null). */
type Editing = { key: string; place: OwnPlace | null; start: OwnPlaceRef[]; draft: ChainDraft; session: number };
let editingSessions = 0;
const editingOf = (key: string, place: OwnPlace | null, start: OwnPlaceRef[]): Editing => ({ key, place, start, draft: chainDraftOf(start), session: ++editingSessions });

/** A Gideons' place as a passage of his own chain: its reference only, in the indexes' numbering. */
const gideonsRef = ({ bible, book, chapter, fromVerse, toVerse, endChapter }: OccasionPlace & { bible: 'kjv' }): OwnPlaceRef => ({
  bible, book, chapter: chapter ?? 1,
  ...(fromVerse !== undefined ? { fromVerse } : {}), ...(toVerse !== undefined ? { toVerse } : {}), ...(endChapter !== undefined ? { endChapter } : {}),
});

/**
 * ONE TOPIC of the word for the occasion: its places, each with its words in the reader's Bible,
 * so the pastor reads them here and keeps the one he needs. A press opens the place over the page
 * (`useVerseWindow`), with the way on into the Bible — as a service order's step does.
 *
 * Under the Gideons' places stand the pastor's own (`useOccasionPlaces`), shown the same way, with
 * their words: he adds a place by typing it as he writes it ("Пс 22:4"), in his Bible's numbering.
 *
 * The Gideons' places are in the King James numbering the indexes print (`utils/wordForOccasion.ts`);
 * every label and every word on this page are the reader's Bible's, through the numbering module.
 *
 * A topic of the pastor's own (`useOccasionTopics`) opens here too: its name, and only his places. Its
 * name is renamed in place; removing it removes its places with it, after saying how many. Until his
 * list of topics is known whole, an unknown address is "loading", not "no such topic".
 */
export default function WordForOccasionSituationPage() {
  const id = useRouteId(2);
  const occasion = id ? occasionById(id) : undefined;
  const topics = useOccasionTopics();
  const liveTopic = !occasion && id ? topics.byId(id) : undefined;
  const [adding, setAdding] = useState(false);
  const [renamingOpen, setRenamingOpen] = useState(false);
  // A window open on his topic when it goes (removed on another device) stays open on the topic it was opened on: the place or the name
  // typed in it lives only there, and a page that stops drawing the topic takes it away without a word.
  const lastTopic = useRef(liveTopic);
  if (liveTopic) lastTopic.current = liveTopic;
  // Only the topic of THIS address is held; «removed» is said only when the server's tombstone says so.
  const ownTopic = liveTopic ?? (adding || renamingOpen ? (lastTopic.current?.id === id ? lastTopic.current : undefined) : undefined);
  // The topic is gone: nothing is written into it, the window refuses in its own words and keeps what was typed.
  const goneRefusal = () => Promise.reject(new Error('The topic was removed'));
  const topicGoneWhileOpen = !liveTopic && Boolean(ownTopic) && Boolean(id) && topics.removedOnServer(id as string);
  const { t } = useTranslation();
  const { locale } = useAppLocale();
  const router = useRouter();
  const verseWindow = useVerseWindow();
  const { confirm, confirmDialog } = useConfirm();
  const [editing, setEditing] = useState<Editing | null>(null);
  const [removalRequested, setRemovalRequested] = useState<string | null>(null);
  const confirmingRemoval = useRef(false);
  const removed = Boolean(id && !ownTopic && removalRequested === id && topics.removedOnServer(id));
  const deletionPending = ownTopic?.deletion?.phase === 'pending';
  useEffect(() => {
    if (!removed) return;
    router.push('/care/word');
  }, [removed, router]);

  // An address that is neither the Gideons' topic nor his own, once his topics are known whole, may still hold his
  // places — a topic removed on one device while a place went into it on another: they are shown, not lost.
  const orphanId = !removed && !occasion && !ownTopic && id && topics.complete ? id : null;
  const own = useOccasionPlaces(occasion?.id ?? ownTopic?.id ?? orphanId);
  const orphaned = Boolean(orphanId) && own.complete && own.places.length > 0;
  const latestRemoval = useRef<{ topic: OwnTopic; scope: RemovalScope } | null>(null);
  latestRemoval.current = ownTopic && own.complete
    ? { topic: ownTopic, scope: { count: own.places.length, places: own.deletionTargets } } : null;
  usePublishShellTitle('occasionTopics', ownTopic?.id, ownTopic ? { title: ownTopic.name } : null);
  // The Bible this device reads — the one the verse window opens a place in, so a card and its window agree.
  const bible = useDeviceReadingBible(locale);
  const books = useMemo(
    () => [...new Set([...(occasion?.places ?? []), ...own.places.flatMap((place) => place.refs)].map((place) => place.book))],
    [occasion, own.places],
  );
  const { texts, refused } = useBookTextsState(books, bible);

  // Back keeps the index's search: the index is in history whenever a chip led here.
  const back = () => (canGoBackToPage() ? router.back() : router.push('/care/word'));
  // Each place's name and words from the one Bible this page reads them in (`placeShown`).
  const shownOf = (place: Place) => placeShown(place, bible, { text: texts.get(place.book), locale });
  // Every place the page holds, as a whole: a typed place or chain that repeats one is said, not kept twice.
  const known = new Set([...(occasion?.places ?? []).map((place) => chainKey([place])), ...own.places.map((place) => chainKey(place.refs))]);
  const reading = { bible, locale, texts, refused };
  // Confirm removing a place he added by hand. The engine owns the removal through delivery.
  const removeOwn = async (place: OwnPlace, label: string) => {
    if (!(await confirm({ title: { key: 'careWord.own.removeTitle', values: { place: label } }, description: { key: view.removePlace }, confirmText: { key: 'careWord.own.removeConfirm' } }))) return;
    await own.remove(place).catch(() => { toast.error(t('careWord.own.removeFailed', { place: label })); });
  };
  const view = topicView(t, occasion, ownTopic, own.places.length);
  // «Готово» of the chain editor: a new chain goes in, a changed place replaces its writing, an emptied one is
  // removed after the same question as the bin. Stays open when the question is declined or the write is refused.
  const finishEditing = async (refs: OwnPlaceRef[]) => {
    if (!editing) return;
    const { place, start, session } = editing;
    if (!place) {
      // A chain begun from a Gideons' place and left as it was — or matching a place already here — adds nothing twice.
      if (refs.length && !known.has(chainKey(refs))) await awaitWriteOperation(own.add(refs), () => undefined);
    } else if ((await own.replace(place, refs, start)) === 'apart') {
      // Changed or removed on another device while he worked: his version stands beside it, said once.
      toast.info(t('careWord.chain.keptApart'));
    }
    // Only the editor this «Готово» came from closes: one opened meanwhile keeps its draft (Codex review, 2026-11-29).
    setEditing((now) => (now?.session === session ? null : now));
  };
  // The place being changed, while it still stands in the list; gone (removed on another device) — the editor stays,
  // above the list, so what he did is not dropped with the card (Codex review, 2026-11-29).
  const editingGone = Boolean(editing?.place) && !own.places.some((place) => place.ids[0] === editing?.key);
  const editorFor = (current: Editing) => (
    <PlaceChainEditor
      start={current.start}
      draft={current.draft}
      onDraft={(change) => setEditing((now) => (now ? { ...now, draft: change(now.draft) } : now))}
      readingBible={bible}
      typedBible={referenceBibleFor(locale)}
      locale={locale}
      onDone={finishEditing}
      onCancel={() => setEditing(null)}
    />
  );
  const removeTopic = async (topic: OwnTopic) => {
    if (!latestRemoval.current || deletionPending || confirmingRemoval.current) return;
    confirmingRemoval.current = true;
    try {
      const currentScope = () => {
        const latest = latestRemoval.current;
        return latest?.topic.id === topic.id && latest.topic.name === topic.name ? latest.scope : null;
      };
      if (await removeOwnTopic(topic, currentScope, { confirm, removeTopic: topics.remove })) {
        setRemovalRequested(topic.id);
      }
    } catch {
      toast.error(t('careWord.ownTopic.removeFailed', { topic: topic.name }));
    } finally {
      confirmingRemoval.current = false;
    }
  };

  return (
    <div className="mx-auto w-full max-w-4xl">
      <button
        type="button"
        onClick={back}
        className="inline-flex items-center gap-1.5 text-sm font-semibold text-emerald-700 transition hover:text-emerald-800 dark:text-emerald-300 dark:hover:text-emerald-200"
      >
        <ArrowLeft className="h-4 w-4" strokeWidth={2} aria-hidden="true" />
        {t('care.sections.word.title')}
      </button>

      {!occasion && !ownTopic && !orphaned ? (
        editing ? (
          // His topic went on another device while he changed a place of it: the editor stays, so nothing he did is
          // lost; «Готово» keeps his version under this address, where the page shows it (Codex review, 2026-11-29).
          <div className={`mt-6 rounded-2xl border bg-white p-4 dark:bg-gray-900 ${EDITING_BORDER}`}>
            <p className="mb-2 text-sm text-gray-600 dark:text-gray-300">{t('careWord.chain.goneWhileEditing')}</p>
            {editorFor(editing)}
          </div>
        ) : (
        <section className="mt-16 flex flex-col items-center px-6 text-center">
          {/* His topics not known whole yet: an address not among the Gideons' may still be his. */}
          <p className="text-sm text-gray-600 dark:text-gray-300">{t(missingTopicKey(id, topics.complete, orphanId, own.complete))}</p>
          <Link href="/care/word" className="mt-4 text-sm font-semibold text-emerald-700 underline-offset-4 hover:underline dark:text-emerald-300">
            {t('care.sections.word.title')}
          </Link>
        </section>
        )
      ) : (
        <>
          <TopicHeader
            title={view.title}
            summary={view.summary}
            own={ownTopic ? { onRename: (name) => topicGoneWhileOpen ? goneRefusal() : topics.rename(ownTopic.id, name), onRemove: () => { void removeTopic(ownTopic); }, canRemove: own.complete && !deletionPending && !topicGoneWhileOpen } : null}
            onAdd={own.canAdd && !orphaned ? () => setAdding(true) : undefined}
            onRenaming={setRenamingOpen}
          />
          {topicGoneWhileOpen && <p role="status" className="mt-3 text-sm text-gray-700 dark:text-gray-300">{t('careWord.ownTopic.goneWhileTyping')}</p>}
          {ownTopic?.deletion && (
            <p role={deletionPending ? 'status' : 'alert'} className="mt-3 text-sm text-gray-600 dark:text-gray-300">
              {deletionPending ? t('careWord.ownTopic.removePending')
                : isOccasionTopicPlaceSetChanged(ownTopic.deletion.code) ? t('careWord.ownTopic.removeChanged')
                  : t('careWord.ownTopic.removeFailed', { topic: ownTopic.name })}
            </p>
          )}
          {adding && own.canAdd && !orphaned && (
            <AddPlaceForm
              // A typed place is read in the Bible he writes in — the interface's — not the one he reads (`referenceBibleFor`).
              bible={referenceBibleFor(locale)}
              readingBible={bible}
              locale={locale}
              isKnown={(places) => known.has(chainKey(places))}
              onAdd={(places) => topicGoneWhileOpen ? goneRefusal() : awaitWriteOperation(own.add(places), () => undefined).then(() => undefined)}
              onClose={() => setAdding(false)}
            />
          )}

          {/* A list that cannot be read says so; an empty one says nothing — «add a place» is in the header. */}
          <div className="mt-3"><DataCollectionStatus state={own.state} /></div>
          {editingGone && editing && (
            <div className={`mt-5 rounded-2xl border bg-white p-4 dark:bg-gray-900 ${EDITING_BORDER}`}>
              <p className="mb-2 text-sm text-gray-600 dark:text-gray-300">{t('careWord.chain.goneWhileEditing')}</p>
              {editorFor(editing)}
            </div>
          )}
          {own.places.length > 0 && (
          <section aria-labelledby="own-places-title" className="mt-5">
            <h2 id="own-places-title" className="text-xs font-semibold uppercase tracking-wider text-gray-500 dark:text-gray-400">
              {t(view.placesTitle)}
            </h2>
              <ul className="mt-3 flex flex-col gap-2.5">
                {own.places.map((place) => {
                  if (place.refs.length > 1) {
                    // A chain of his: one card, its places as a path (`PlaceChain.tsx`); removed as a whole.
                    const names = place.refs.map((link) => shownOf(link).name);
                    const chainName = names.join('; ');
                    const changing = editing?.key === place.ids[0];
                    return (
                      <li key={place.ids[0]} className={hoverActions.row}>
                        {/* While it changes, the card is the editor: its steps name every place, the saved label would not match. */}
                        {changing && editing ? <div className={`rounded-2xl border bg-white p-4 dark:bg-gray-900 ${EDITING_BORDER}`}>{editorFor(editing)}</div> : (
                        <div className="rounded-2xl border border-gray-200 bg-white p-4 dark:border-gray-800 dark:bg-gray-900">
                          <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-1">
                            <span className="inline-flex min-w-0 items-start text-sm font-bold text-emerald-700 [overflow-wrap:anywhere] dark:text-emerald-300">
                              <PlaceChainLabel names={names} full />
                            </span>
                            <span className="flex items-center gap-3">
                              <span className="text-xs text-gray-500 dark:text-gray-400">{t('careWord.chain.count', { count: place.refs.length })}</span>
                              <PlaceChainCopy places={place.refs} reading={reading} />
                              <span className={`flex items-center ${hoverActions.actions}`}>
                                {!editing && <EditOwnPlace name={chainName} onEdit={() => setEditing(editingOf(place.ids[0], place, place.refs))} />}
                                <RemoveOwnPlace name={chainName} onRemove={() => { void removeOwn(place, chainName); }} />
                              </span>
                            </span>
                          </div>
                          <PlaceChainSteps places={place.refs} reading={reading} onOpen={(link) => verseWindow.open(link)} />
                        </div>
                        )}
                      </li>
                    );
                  }
                  const shown = shownOf(place.ref);
                  const label = shown.name;
                  if (editing?.key === place.ids[0]) {
                    // A single place made a chain: the same editor, the place its first step and the field open for the next.
                    return (
                      <li key={place.ids[0]}>
                        <div className={`rounded-2xl border bg-white p-4 dark:bg-gray-900 ${EDITING_BORDER}`}>{editorFor(editing)}</div>
                      </li>
                    );
                  }
                  return (
                    <li key={place.ids[0]} className={hoverActions.row}>
                      <PlaceCard
                        label={label}
                        note={null}
                        words={wordsOf(shown.verses, place.ref)}
                        loadingWords={t(refused.has(place.ref.book) ? 'bible.placeTextFailed' : 'careWord.textLoading')}
                        lang={BIBLES[bible].language}
                        openLabel={t('careWord.openPlace', { place: label })}
                        onOpen={() => verseWindow.open(place.ref)}
                        action={(
                          // Shown on hover and on keyboard focus, and not pressable while hidden; a touch screen has no
                          // hover, so there it always stands (`HoverActions.module.css`).
                          <span className={`relative z-10 flex items-center ${hoverActions.actions}`}>
                          {!editing && <EditOwnPlace name={label} onEdit={() => setEditing(editingOf(place.ids[0], place, [place.ref]))} />}
                          <RemoveOwnPlace name={label} onRemove={() => { void removeOwn(place, label); }} />
                          </span>
                        )}
                      />
                    </li>
                  );
                })}
              </ul>
          </section>
          )}

          {own.places.length > 0 && (occasion?.places.length ?? 0) > 0 && (
            <h2 className="mt-8 text-xs font-semibold uppercase tracking-wider text-gray-500 dark:text-gray-400">{t('careWord.gideonsTitle')}</h2>
          )}
          <ul className={`${own.places.length > 0 ? 'mt-3' : 'mt-5'} flex flex-col gap-2.5`}>
            {(occasion?.places ?? []).map((place) => {
              const shown = shownOf(place);
              const label = shown.name;
              const key = `gideons:${chainKey([place])}`;
              // The Gideons' place itself never changes; «начать свою цепочку» begins a chain of his with it first.
              const canStart = own.canAdd && !orphaned;
              return (
                <li key={key} className={hoverActions.row}>
                  <PlaceCard
                    label={label}
                    note={place.sources > 1 ? t('careWord.inIndexes', { count: place.sources }) : null}
                    words={wordsOf(shown.verses, place)}
                    loadingWords={t(refused.has(place.book) ? 'bible.placeTextFailed' : 'careWord.textLoading')}
                    lang={BIBLES[bible].language}
                    openLabel={t('careWord.openPlace', { place: label })}
                    onOpen={() => verseWindow.open(place)}
                    action={canStart && !editing ? (
                      <span className={`relative z-10 ${hoverActions.actions}`}>
                        <StartChain name={label} onStart={() => setEditing(editingOf(key, null, [gideonsRef(place)]))} />
                      </span>
                    ) : undefined}
                  />
                  {editing?.key === key && (
                    <div className={`mt-2 rounded-2xl border bg-white p-4 dark:bg-gray-900 ${EDITING_BORDER}`}>{editorFor(editing)}</div>
                  )}
                </li>
              );
            })}
          </ul>
        </>
      )}
      {verseWindow.sheet}
      {confirmDialog}
    </div>
  );
}

/** What the page says differs for the Gideons' topic and the pastor's own: one place decides it. */
function topicView(t: (key: string, options?: Record<string, unknown>) => string, occasion: Occasion | undefined, ownTopic: OwnTopic | undefined, ownCount: number) {
  if (!occasion && !ownTopic) {
    return {
      title: t('careWord.orphans.title'), summary: t('careWord.orphans.note', { count: ownCount }),
      placesTitle: 'careWord.ownTopic.placesTitle', removePlace: 'careWord.ownTopic.removePlaceDescription',
    };
  }
  if (occasion) {
    return {
      title: t(occasionNameKey(occasion.id)), summary: t('careWord.places', { count: occasion.places.length }),
      placesTitle: 'careWord.own.title', removePlace: 'careWord.own.removeDescription',
    };
  }
  return {
    title: ownTopic?.name ?? '', summary: t('careWord.ownTopic.summary', { count: ownCount }),
    placesTitle: 'careWord.ownTopic.placesTitle', removePlace: 'careWord.ownTopic.removePlaceDescription',
  };
}

type RemovalScope = { count: number; places: readonly OccasionPlaceDeletionTarget[] };

/** The question names the cards and pins every underlying document, including folded duplicates. */
async function removeOwnTopic(topic: OwnTopic, scopeNow: () => RemovalScope | null, { confirm, removeTopic }: {
  confirm: ReturnType<typeof useConfirm>['confirm'];
  removeTopic: (id: string, shownName: string, places: readonly OccasionPlaceDeletionTarget[]) => Promise<void>;
}): Promise<boolean> {
  const scopeKey = ({ count, places }: RemovalScope) => JSON.stringify([count, [...places].sort((a, b) => a.id.localeCompare(b.id))]);
  let shown = scopeNow();
  while (shown) {
    const { count, places } = shown;
    const asked = await confirm({
      title: { key: 'careWord.ownTopic.removeTitle', values: { topic: topic.name } },
      description: count ? { key: 'careWord.ownTopic.removeDescription', values: { count: String(count) } } : { key: 'careWord.ownTopic.removeEmpty' },
      confirmText: { key: 'careWord.ownTopic.removeConfirm' },
    });
    if (!asked) return false;
    const now = scopeNow();
    if (now && scopeKey(now) === scopeKey(shown)) {
      await removeTopic(topic.id, topic.name, places);
      return true;
    }
    shown = now;
  }
  return false;
}

/**
 * The topic's name and what it holds; a topic of the pastor's own adds its page's own actions, in sight —
 * they are not an item's (`HoverActions.module.css`) — and renames in place.
 */
/** An address with no topic: "loading" while his topics, or the places of a gone topic, are not known whole. */
function missingTopicKey(id: string | null, topicsComplete: boolean, orphanId: string | null, placesComplete: boolean): string {
  return id && (!topicsComplete || (orphanId && !placesComplete)) ? 'careWord.ownTopic.loading' : 'careWord.notFound';
}

/** The card of a place being changed stands out from the rest while its editor is open. */
const EDITING_BORDER = 'border-emerald-600 dark:border-emerald-600';
const ICON_ACTION = '-my-2.5 flex h-11 w-11 shrink-0 items-center justify-center rounded-xl text-gray-400 transition hover:bg-gray-100 hover:text-gray-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/40 dark:text-gray-500 dark:hover:bg-gray-800 dark:hover:text-gray-200';

/** The pencil of one of his places: opens it as a chain to change (`PlaceChainEditor`). */
function EditOwnPlace({ name, onEdit }: { name: string; onEdit: () => void }) {
  const { t } = useTranslation();
  const label = t('careWord.chain.edit', { place: name });
  return (
    <button type="button" onClick={onEdit} aria-label={label} title={label} className={ICON_ACTION}>
      <Pencil className="h-4 w-4" strokeWidth={2} aria-hidden="true" />
    </button>
  );
}

/** A chain of his own begun from a Gideons' place. */
function StartChain({ name, onStart }: { name: string; onStart: () => void }) {
  const { t } = useTranslation();
  const label = t('careWord.chain.start', { place: name });
  return (
    <button type="button" onClick={onStart} aria-label={label} title={label} className={ICON_ACTION}>
      <Link2 className="h-4 w-4" strokeWidth={2} aria-hidden="true" />
    </button>
  );
}

/** Removing one of his places — a chain or a single one — named for the person who hears it, not only seen. */
function RemoveOwnPlace({ name, onRemove }: { name: string; onRemove: () => void }) {
  const { t } = useTranslation();
  const label = t('careWord.own.remove', { place: name });
  return (
    <button
      type="button"
      onClick={onRemove}
      aria-label={label}
      title={label}
      className="-my-2.5 flex h-11 w-11 shrink-0 items-center justify-center rounded-xl text-gray-400 transition hover:bg-red-50 hover:text-red-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-red-500/40 dark:text-gray-500 dark:hover:bg-red-950/40 dark:hover:text-red-400"
    >
      <Trash2 className="h-4 w-4" strokeWidth={2} aria-hidden="true" />
    </button>
  );
}

function TopicHeader({ title, summary, own, onAdd, onRenaming }: {
  title: string;
  summary: string;
  /** `canRemove` — its places are known whole: a list still loading would leave unseen places without their topic. */
  own: { onRename: (name: string) => Promise<void>; onRemove: () => void; canRemove: boolean } | null;
  /** «Add a place», at the right of the title (the owner, 2026-11-28: not at the bottom, under every place). */
  onAdd?: () => void;
  /** Tells the page that the name is being typed, so the page keeps the topic while it is. */
  onRenaming?: (open: boolean) => void;
}) {
  const { t } = useTranslation();
  const [renaming, setRenaming] = useState(false);
  useEffect(() => { onRenaming?.(renaming); }, [renaming, onRenaming]);
  // Each opening of the editor is a session: a save finishing late closes only the session it was made in.
  const session = useRef(0);
  const open = () => { session.current += 1; setRenaming(true); };
  const save = (name: string) => {
    const mine = session.current;
    return own!.onRename(name).then(() => { if (session.current === mine) setRenaming(false); });
  };
  const action = 'inline-flex min-h-10 items-center gap-1.5 rounded-full border border-gray-300 px-3.5 text-sm font-semibold text-gray-700 transition dark:border-gray-700 dark:text-gray-200';
  return (
    <header className="mt-4">
      {own && renaming ? (
        <RenameTopic name={title} onCancel={() => { session.current += 1; setRenaming(false); }} onSave={save} />
      ) : (
        <div className="flex flex-wrap items-start justify-between gap-3">
          <h1 className="min-w-0 text-2xl font-extrabold tracking-tight text-gray-900 [overflow-wrap:anywhere] dark:text-gray-100 sm:text-3xl">{title}</h1>
          {onAdd && (
            <button
              type="button"
              onClick={onAdd}
              className="inline-flex min-h-11 shrink-0 items-center gap-2 rounded-full border border-emerald-700 px-[18px] text-sm font-bold text-emerald-700 transition hover:bg-emerald-50 dark:border-emerald-500 dark:text-emerald-300 dark:hover:bg-emerald-950/40"
            >
              <Plus className="h-4 w-4" strokeWidth={2} aria-hidden="true" />
              {t('careWord.own.add')}
            </button>
          )}
        </div>
      )}
      <p className="mt-1.5 text-sm text-gray-600 dark:text-gray-400">{summary}</p>
      {own && !renaming && (
        <div className="mt-3 flex flex-wrap gap-2">
          <button type="button" onClick={open} className={`${action} hover:bg-gray-50 dark:hover:bg-gray-800`}>
            <Pencil className="h-3.5 w-3.5" strokeWidth={2} aria-hidden="true" />
            {t('careWord.ownTopic.rename')}
          </button>
          <button type="button" onClick={own.onRemove} disabled={!own.canRemove} className={`${action} disabled:opacity-50 hover:border-red-300 hover:bg-red-50 hover:text-red-700 dark:hover:bg-red-950/40 dark:hover:text-red-300`}>
            <Trash2 className="h-3.5 w-3.5" strokeWidth={2} aria-hidden="true" />
            {t('careWord.ownTopic.remove')}
          </button>
        </div>
      )}
    </header>
  );
}

/** The pastor's own topic renamed in place: the title becomes a field; Enter keeps it, Escape leaves it as it was. */
function RenameTopic({ name, onSave, onCancel }: { name: string; onSave: (name: string) => Promise<void>; onCancel: () => void }) {
  const { t } = useTranslation();
  const [typed, setTyped] = useState(name);
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (saving || !typed.trim()) return;
    setSaving(true);
    onSave(typed).catch(() => setFailed(true)).finally(() => setSaving(false));
    // (A name over the limit is refused by the hook, the words stay in the field.)
  };
  return (
    <form onSubmit={submit} className="flex flex-wrap items-center gap-2">
      <label htmlFor="own-topic-name" className="sr-only">{t('careWord.ownTopic.nameLabel')}</label>
      <input
        id="own-topic-name"
        autoFocus
        value={typed}
        maxLength={OWN_TOPIC_NAME_LIMIT}
        onChange={(event) => { setTyped(event.target.value); setFailed(false); }}
        readOnly={saving}
        onKeyDown={(event) => { if (event.key === 'Escape') onCancel(); }}
        className="h-11 min-w-0 flex-[1_1_260px] rounded-xl border border-gray-300 bg-white px-3.5 text-lg font-bold text-gray-900 focus:border-emerald-600 focus:outline-none focus:ring-2 focus:ring-emerald-500/30 dark:border-gray-700 dark:bg-gray-900 dark:text-gray-100"
      />
      <button type="submit" disabled={saving || !typed.trim()} className={`${EMERALD_ACTION} inline-flex min-h-11 items-center rounded-full px-5 text-sm font-bold transition disabled:opacity-60`}>
        {t('careWord.ownTopic.save')}
      </button>
      <button type="button" onClick={onCancel} className="min-h-11 rounded-full px-3 text-sm font-semibold text-gray-600 transition hover:bg-gray-100 dark:text-gray-300 dark:hover:bg-gray-800">
        {t('careWord.own.cancel')}
      </button>
      {failed && <p role="alert" className="w-full text-sm text-red-700 dark:text-red-400">{t('careWord.ownTopic.renameFailed')}</p>}
    </form>
  );
}
