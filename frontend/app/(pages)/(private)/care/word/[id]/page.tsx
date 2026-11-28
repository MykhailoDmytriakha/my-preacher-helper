'use client';

import { ArrowLeft, Pencil, Plus, Trash2 } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useMemo, useRef, useState, type FormEvent } from 'react';
import { toast } from 'sonner';

import { PlaceCard, placeWords as wordsOf } from '@/components/bible/PlaceCard';
import { readTranslation } from '@/components/bible/translation';
import { useBookTextsState } from '@/components/bible/useBookTexts';
import { useVerseWindow } from '@/components/bible/VerseWindow';
import { usePublishShellTitle } from '@/components/navigation/shellTitles';
import hoverActions from '@/components/ui/HoverActions.module.css';
import { DataCollectionStatus } from '@/data-engine/DataCollectionStatus';
import { useAppLocale } from '@/hooks/useAppLocale';
import { useConfirm } from '@/hooks/useConfirm';
import { ownPlaceKey, useOccasionPlaces, type OwnPlace, type OwnPlaceRef } from '@/hooks/useOccasionPlaces';
import { OWN_TOPIC_NAME_LIMIT, useOccasionTopics, type OwnTopic } from '@/hooks/useOccasionTopics';
import { useRouteId } from '@/hooks/useRouteId';
import { namesAPlace } from '@/utils/bibleLink';
import { BIBLES, type BibleId } from '@/utils/bibles';
import { canGoBackToPage } from '@/utils/modalHistory.client';
import { placeShown } from '@/utils/placeText';
import { awaitWriteOperation } from '@/utils/recoverableWrite';
import { referenceBibleFor } from '@/utils/scriptureReferenceNumbering';
import { parseReferenceText } from '@/utils/scriptureReferenceParser';
import { EMERALD_ACTION } from '@/utils/themeColors';
import { occasionById, occasionNameKey, type Occasion } from '@/utils/wordForOccasion';
import { useTranslation } from '@locales/useTranslation';

import type { AppLocale } from '@/utils/appLocale';
import type { ScriptureRefShape } from '@/utils/scriptureReference';

import '@locales/i18n';

type Place = ScriptureRefShape & { bible: BibleId; chapter: number };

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
  const ownTopic = !occasion && id ? topics.byId(id) : undefined;
  const { t } = useTranslation();
  const { locale } = useAppLocale();
  const router = useRouter();
  const verseWindow = useVerseWindow();
  const { confirm, confirmDialog } = useConfirm();
  // An address that is neither the Gideons' topic nor his own, once his topics are known whole, may still hold his
  // places — a topic removed on one device while a place went into it on another: they are shown, not lost.
  const orphanId = !occasion && !ownTopic && id && topics.complete ? id : null;
  const own = useOccasionPlaces(occasion?.id ?? ownTopic?.id ?? orphanId);
  const orphaned = Boolean(orphanId) && own.complete && own.places.length > 0;
  // The places as they are at the moment of removal, not as they were when the question opened.
  const latestPlaces = useRef(own.places);
  latestPlaces.current = own.places;
  usePublishShellTitle('occasionTopics', ownTopic?.id, ownTopic ? { title: ownTopic.name } : null);
  // The Bible this device reads — the one the verse window opens a place in, so a card and its window agree.
  const bible = useMemo(() => readTranslation(locale), [locale]);
  const books = useMemo(
    () => [...new Set([...(occasion?.places ?? []), ...own.places.map((place) => place.ref)].map((place) => place.book))],
    [occasion, own.places],
  );
  const { texts, refused } = useBookTextsState(books, bible);

  // Back keeps the index's search: the index is in history whenever a chip led here.
  const back = () => (canGoBackToPage() ? router.back() : router.push('/care/word'));
  // Each place's name and words from the one Bible this page reads them in (`placeShown`).
  const shownOf = (place: Place) => placeShown(place, bible, { text: texts.get(place.book), locale });
  const known = new Set([...(occasion?.places ?? []), ...own.places.map((place) => place.ref)].map(ownPlaceKey));
  // Confirm removing a place he added by hand. The engine owns the removal through delivery.
  const removeOwn = async (place: OwnPlace, label: string) => {
    if (!(await confirm({ title: { key: 'careWord.own.removeTitle', values: { place: label } }, description: { key: view.removePlace }, confirmText: { key: 'careWord.own.removeConfirm' } }))) return;
    await own.remove(place).catch(() => { toast.error(t('careWord.own.removeFailed', { place: label })); });
  };
  const view = topicView(t, occasion, ownTopic, own.places.length);
  const removeTopic = (topic: OwnTopic) => {
    if (!own.complete) return;
    removeOwnTopic(topic, () => latestPlaces.current, { confirm, removePlace: own.remove, removeTopic: topics.remove })
      .then((removed) => { if (removed) router.push('/care/word'); })
      .catch(() => toast.error(t('careWord.ownTopic.removeFailed', { topic: topic.name })));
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
        <section className="mt-16 flex flex-col items-center px-6 text-center">
          {/* His topics not known whole yet: an address not among the Gideons' may still be his. */}
          <p className="text-sm text-gray-600 dark:text-gray-300">{t(id && (!topics.complete || (orphanId && !own.complete)) ? 'careWord.ownTopic.loading' : 'careWord.notFound')}</p>
          <Link href="/care/word" className="mt-4 text-sm font-semibold text-emerald-700 underline-offset-4 hover:underline dark:text-emerald-300">
            {t('care.sections.word.title')}
          </Link>
        </section>
      ) : (
        <>
          <TopicHeader
            title={view.title}
            summary={view.summary}
            own={ownTopic ? { onRename: (name) => topics.rename(ownTopic.id, name), onRemove: () => removeTopic(ownTopic), canRemove: own.complete } : null}
          />

          <ul className="mt-5 flex flex-col gap-2.5">
            {(occasion?.places ?? []).map((place) => {
              const shown = shownOf(place);
              const label = shown.name;
              return (
                <li key={label}>
                  <PlaceCard
                    label={label}
                    note={place.sources > 1 ? t('careWord.inIndexes', { count: place.sources }) : null}
                    words={wordsOf(shown.verses, place)}
                    loadingWords={t(refused.has(place.book) ? 'bible.placeTextFailed' : 'careWord.textLoading')}
                    lang={BIBLES[bible].language}
                    openLabel={t('careWord.openPlace', { place: label })}
                    onOpen={() => verseWindow.open(place)}
                  />
                </li>
              );
            })}
          </ul>

          <section aria-labelledby="own-places-title" className="mt-8">
            <h2 id="own-places-title" className="text-xs font-semibold uppercase tracking-wider text-gray-500 dark:text-gray-400">
              {t(view.placesTitle)}
            </h2>
            <div className="mt-3"><DataCollectionStatus state={own.state} /></div>
            {own.places.length > 0 ? (
              <ul className="flex flex-col gap-2.5">
                {own.places.map((place) => {
                  const shown = shownOf(place.ref);
                  const label = shown.name;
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
                          <span className={`relative z-10 ${hoverActions.actions}`}>
                          <button
                            type="button"
                            onClick={() => { void removeOwn(place, label); }}
                            aria-label={t('careWord.own.remove', { place: label })}
                            title={t('careWord.own.remove', { place: label })}
                            className="-my-2.5 flex h-11 w-11 shrink-0 items-center justify-center rounded-xl text-gray-400 transition hover:bg-red-50 hover:text-red-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-red-500/40 dark:text-gray-500 dark:hover:bg-red-950/40 dark:hover:text-red-400"
                          >
                            <Trash2 className="h-4 w-4" strokeWidth={2} aria-hidden="true" />
                          </button>
                          </span>
                        )}
                      />
                    </li>
                  );
                })}
              </ul>
            ) : (
              // "No places" only when the list is known whole: an unread list is not an empty one.
              <p className="text-sm leading-relaxed text-gray-600 dark:text-gray-300">{t(own.complete ? view.empty : 'careWord.own.loading')}</p>
            )}
            {own.canAdd && !orphaned && (
              <AddPlace
                // A typed place is read in the Bible he writes in — the interface's — not the one he reads (`referenceBibleFor`).
                bible={referenceBibleFor(locale)}
                locale={locale}
                isKnown={(place) => known.has(ownPlaceKey(place))}
                onAdd={(place) => awaitWriteOperation(own.add(place), () => undefined).then(() => undefined)}
              />
            )}
          </section>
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
      placesTitle: 'careWord.ownTopic.placesTitle', empty: 'careWord.ownTopic.empty', removePlace: 'careWord.ownTopic.removePlaceDescription',
    };
  }
  if (occasion) {
    return {
      title: t(occasionNameKey(occasion.id)), summary: t('careWord.places', { count: occasion.places.length }),
      placesTitle: 'careWord.own.title', empty: 'careWord.own.empty', removePlace: 'careWord.own.removeDescription',
    };
  }
  return {
    title: ownTopic?.name ?? '', summary: t('careWord.ownTopic.summary', { count: ownCount }),
    placesTitle: 'careWord.ownTopic.placesTitle', empty: 'careWord.ownTopic.empty', removePlace: 'careWord.ownTopic.removePlaceDescription',
  };
}

/**
 * His own topic goes with its places: the question says how many, the places leave first, then the topic.
 * Resolves whether it went; rejects when a removal was refused.
 */
async function removeOwnTopic(topic: OwnTopic, placesNow: () => readonly OwnPlace[], { confirm, removePlace, removeTopic }: {
  confirm: ReturnType<typeof useConfirm>['confirm'];
  removePlace: (place: OwnPlace) => Promise<void>;
  removeTopic: (id: string) => Promise<void>;
}): Promise<boolean> {
  // The yes holds only for the places the question named: if they changed while it was open, it asks again.
  const idsOf = (places: readonly OwnPlace[]) => places.flatMap((place) => place.ids).sort().join(' ');
  let shown = placesNow();
  for (;;) {
    const count = shown.length;
    const asked = await confirm({
      title: { key: 'careWord.ownTopic.removeTitle', values: { topic: topic.name } },
      description: count ? { key: 'careWord.ownTopic.removeDescription', values: { count: String(count) } } : { key: 'careWord.ownTopic.removeEmpty' },
      confirmText: { key: 'careWord.ownTopic.removeConfirm' },
    });
    if (!asked) return false;
    const now = placesNow();
    if (idsOf(now) === idsOf(shown)) break;
    shown = now;
  }
  for (const place of shown) await removePlace(place);
  await removeTopic(topic.id);
  return true;
}

/**
 * The topic's name and what it holds; a topic of the pastor's own adds its page's own actions, in sight —
 * they are not an item's (`HoverActions.module.css`) — and renames in place.
 */
function TopicHeader({ title, summary, own }: {
  title: string;
  summary: string;
  /** `canRemove` — its places are known whole: a list still loading would leave unseen places without their topic. */
  own: { onRename: (name: string) => Promise<void>; onRemove: () => void; canRemove: boolean } | null;
}) {
  const { t } = useTranslation();
  const [renaming, setRenaming] = useState(false);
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
        <h1 className="text-2xl font-extrabold tracking-tight text-gray-900 dark:text-gray-100 sm:text-3xl">{title}</h1>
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

/**
 * «Add a place»: one quiet button; pressed, a field where the pastor types the place as he writes
 * it. It is read in his interface's language and kept in his Bible's numbering; a place the page
 * already holds, or one his Bible does not have, is said plainly instead of being kept.
 */
function AddPlace({ bible, locale, isKnown, onAdd }: {
  bible: BibleId;
  locale: AppLocale;
  isKnown: (place: OwnPlaceRef) => boolean;
  onAdd: (place: OwnPlaceRef) => Promise<void>;
}) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const [typed, setTyped] = useState('');
  const [problem, setProblem] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const close = () => { setOpen(false); setTyped(''); setProblem(null); };
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (saving) return;
    const parsed = parseReferenceText(typed, { locale });
    const place = parsed?.book && parsed.chapter ? { ...parsed, bible, chapter: parsed.chapter } as OwnPlaceRef : null;
    // A place this Bible has, every end of it: "Ин 3:16-999" names no place (`namesAPlace`, the reader's own rule).
    if (!place || !namesAPlace(place)) { setProblem(t('careWord.own.invalid')); return; }
    if (isKnown(place)) { setProblem(t('careWord.own.duplicate')); return; }
    const kept: OwnPlaceRef = {
      bible, book: place.book, chapter: place.chapter,
      ...(place.fromVerse !== undefined && { fromVerse: place.fromVerse }),
      ...(place.toVerse !== undefined && { toVerse: place.toVerse }),
      ...(place.endChapter !== undefined && { endChapter: place.endChapter }),
      // "Мф 5-7": a run of whole chapters keeps its end (Codex review, 2026-11-10).
      ...(place.toChapter !== undefined && place.toChapter !== place.chapter && { toChapter: place.toChapter }),
    };
    setSaving(true);
    onAdd(kept).then(close, () => setProblem(t('careWord.own.failed'))).finally(() => setSaving(false));
  };

  if (!open) {
    return (
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="mt-3 inline-flex min-h-11 items-center gap-2 rounded-full border border-emerald-700 px-[18px] text-sm font-bold text-emerald-700 transition hover:bg-emerald-50 dark:border-emerald-500 dark:text-emerald-300 dark:hover:bg-emerald-950/40"
      >
        <Plus className="h-4 w-4" strokeWidth={2} aria-hidden="true" />
        {t('careWord.own.add')}
      </button>
    );
  }
  return (
    <form onSubmit={submit} className="mt-3">
      <div className="flex flex-wrap items-center gap-2">
        <label htmlFor="own-place" className="sr-only">{t('careWord.own.fieldLabel')}</label>
        <input
          id="own-place"
          autoFocus
          value={typed}
          onChange={(event) => { setTyped(event.target.value); setProblem(null); }}
          onKeyDown={(event) => { if (event.key === 'Escape') close(); }}
          placeholder={t('careWord.own.placeholder')}
          autoComplete="off"
          aria-invalid={problem ? true : undefined}
          aria-describedby={problem ? 'own-place-problem' : undefined}
          className="h-11 min-w-0 flex-[1_1_220px] rounded-xl border border-gray-300 bg-white px-3.5 text-[15px] text-gray-900 placeholder:text-gray-400 focus:border-emerald-600 focus:outline-none focus:ring-2 focus:ring-emerald-500/30 dark:border-gray-700 dark:bg-gray-900 dark:text-gray-100"
        />
        <button
          type="submit"
          disabled={saving || !typed.trim()}
          className={`${EMERALD_ACTION} inline-flex min-h-11 items-center rounded-full px-5 text-sm font-bold transition disabled:opacity-60`}
        >
          {t('careWord.own.save')}
        </button>
        <button
          type="button"
          onClick={close}
          className="min-h-11 rounded-full px-3 text-sm font-semibold text-gray-600 transition hover:bg-gray-100 dark:text-gray-300 dark:hover:bg-gray-800"
        >
          {t('careWord.own.cancel')}
        </button>
      </div>
      {problem && <p id="own-place-problem" role="alert" className="mt-2 text-sm text-red-700 dark:text-red-400">{problem}</p>}
    </form>
  );
}
